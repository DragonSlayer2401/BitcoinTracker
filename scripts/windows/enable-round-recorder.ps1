[CmdletBinding()]
param([ValidateSet('Enable', 'Status', 'Disable', 'Restart', 'Run')][string]$Action = 'Enable')

$ErrorActionPreference = 'Stop'
$project = (Get-Item -LiteralPath (Join-Path $PSScriptRoot '..\..')).FullName
$worker = Join-Path $project 'scripts\record-rounds.mjs'
$user = [Security.Principal.WindowsIdentity]::GetCurrent()
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $bytes = [Text.Encoding]::UTF8.GetBytes($user.User.Value + '|' + $project.ToUpperInvariant())
    $key = ([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '').Substring(0, 12).ToLowerInvariant()
} finally { $sha.Dispose() }

$name = "BitcoinTracker Round Recorder ($key)"
$folder = Join-Path $env:LOCALAPPDATA "BitcoinTracker\RoundRecorder\$key"
$config = Join-Path $folder 'enabled.txt'
$restartConfig = Join-Path $folder 'enabled.restarting'
$stateFile = Join-Path $folder 'processes.json'
$launcher = Join-Path $folder 'launch.vbs'
$wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
$powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$arguments = "//B //NoLogo ""$launcher"""
$linkPath = Join-Path ([Environment]::GetFolderPath('Startup')) ($name + '.lnk')
$utf8 = [Text.UTF8Encoding]::new($false)

function Read-RunningProcesses {
    if (!(Test-Path -LiteralPath $stateFile)) { return }
    try {
        $record = [IO.File]::ReadAllText($stateFile) | ConvertFrom-Json
        $supervisor = Get-Process -Id $record.supervisor -ErrorAction Stop
        $child = Get-Process -Id $record.worker -ErrorAction Stop
        if ($supervisor.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.supervisorStart -and
            $child.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.workerStart) { $record }
    } catch { return }
}

function Invoke-Recorder {
    if (![IO.File]::Exists($config) -and ![IO.File]::Exists($restartConfig)) { return }
    try {
        # A previous supervisor has drained before this lock becomes available.
        # Recover an interrupted restart when Windows launches the task again.
        if (![IO.File]::Exists($config) -and [IO.File]::Exists($restartConfig)) {
            [IO.File]::Move($restartConfig, $config)
        }
        $lock = [IO.File]::Open((Join-Path $folder 'supervisor.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    } catch [IO.IOException] {
        if (($_.Exception.HResult -band 0xffff) -in 32, 33) { return }
        throw
    }
    try {
        $node = [IO.File]::ReadAllText($config).Trim()
        $supervisorStart = (Get-Process -Id $PID).StartTime.ToUniversalTime().Ticks.ToString()
        while (Test-Path -LiteralPath $config) {
            $info = [Diagnostics.ProcessStartInfo]::new()
            $info.FileName = $node
            $info.Arguments = "--conditions=react-server ""$worker"""
            $info.WorkingDirectory = $project
            $info.UseShellExecute = $false
            $info.CreateNoWindow = $true
            $info.RedirectStandardInput = $true
            $info.EnvironmentVariables['BITCOIN_TRACKER_MANAGED_RECORDER'] = '1'
            $child = [Diagnostics.Process]::Start($info)
            try {
                $record = [ordered]@{
                    supervisor = $PID; supervisorStart = $supervisorStart
                    worker = $child.Id; workerStart = $child.StartTime.ToUniversalTime().Ticks.ToString()
                }
                [IO.File]::WriteAllText($stateFile, ($record | ConvertTo-Json -Compress), $utf8)
                while ((Test-Path -LiteralPath $config) -and !$child.WaitForExit(1000)) { }
            } finally {
                if (!$child.HasExited) {
                    try { $child.StandardInput.WriteLine('stop'); $child.StandardInput.Close() } catch [IO.IOException] { }
                    if (!$child.WaitForExit(30000)) { $child.Kill(); $child.WaitForExit() }
                }
                $child.Dispose()
                if ([IO.File]::Exists($stateFile)) { [IO.File]::Delete($stateFile) }
            }
            # A clean exit can also be unexpected if the user still has the recorder enabled.
            for ($i = 0; $i -lt 10 -and [IO.File]::Exists($config); $i++) { Start-Sleep -Seconds 1 }
        }
    } finally { $lock.Dispose() }
}

if ($Action -eq 'Run') { Invoke-Recorder; return }

function Read-RecorderTask {
    $task = Get-ScheduledTask -TaskPath '\' -TaskName $name -ErrorAction SilentlyContinue
    if ($task -and ($task.Actions.Count -ne 1 -or $task.Actions[0].Execute -ne $wscript -or
        $task.Actions[0].Arguments -ne $arguments)) {
        throw "A different scheduled task already uses $name."
    }
    $task
}

function Read-StartupLink {
    if (!(Test-Path -LiteralPath $linkPath)) { return }
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($linkPath)
    if ($link.TargetPath -ne $wscript -or $link.Arguments -ne $arguments) {
        throw "A different startup shortcut already uses $linkPath."
    }
    $link
}

function Show-Status {
    $task = Read-RecorderTask
    $link = Read-StartupLink
    $running = Read-RunningProcesses
    $method = if ($task) { 'Scheduled task' } elseif ($link) { 'Startup shortcut' } else { 'None' }
    [pscustomobject]@{
        Name = $name; Enabled = [IO.File]::Exists($config); Startup = $method
        SupervisorPid = $running.supervisor; WorkerPid = $running.worker
    }
}

if ($Action -eq 'Status') { Show-Status; return }
$task = Read-RecorderTask
$link = Read-StartupLink
if ($Action -eq 'Restart') {
    if ((!$task -and !$link) -or ($task -and $task.State -eq 'Disabled') -or
        (![IO.File]::Exists($config) -and ![IO.File]::Exists($restartConfig))) {
        throw 'Restart requires an enabled recorder and its existing startup entry.'
    }
    $running = Read-RunningProcesses
    if ($running) {
        $child = Get-Process -Id $running.worker -ErrorAction Stop
        $supervisor = Get-Process -Id $running.supervisor -ErrorAction Stop
        # The installed supervisor observes this marker and sends its worker "stop".
        # Retain the exact configuration file, scheduled task, and startup shortcut.
        if ([IO.File]::Exists($config)) { [IO.File]::Move($config, $restartConfig) }
        try {
            if (!$child.WaitForExit(35000) -or !$supervisor.WaitForExit(15000)) {
                throw 'Recorder shutdown is still pending. Check Status before retrying.'
            }
        } finally {
            if ([IO.File]::Exists($restartConfig)) { [IO.File]::Move($restartConfig, $config) }
        }
    } elseif ([IO.File]::Exists($restartConfig)) {
        [IO.File]::Move($restartConfig, $config)
    }
    if (!$task) {
        Start-Process -FilePath $wscript -ArgumentList $arguments -WorkingDirectory $project -WindowStyle Hidden
    }
    for ($i = 0; $i -lt 30; $i++) {
        $replacement = Read-RunningProcesses
        if ($replacement -and (!$running -or $replacement.workerStart -ne $running.workerStart)) {
            Show-Status
            return
        }
        if ($task -and (Read-RecorderTask).State -ne 'Running') { Start-ScheduledTask -InputObject $task }
        Start-Sleep -Milliseconds 500
    }
    throw 'Startup configuration was retained. The replacement process is not running yet. Check Status.'
}
if ($Action -eq 'Disable') {
    if ([IO.File]::Exists($config)) { [IO.File]::Delete($config) }
    if ([IO.File]::Exists($restartConfig)) { [IO.File]::Delete($restartConfig) }
    if ($link) { [IO.File]::Delete($linkPath) }
    if ($task) { Disable-ScheduledTask -InputObject $task | Out-Null }
    for ($i = 0; $i -lt 35 -and (Read-RunningProcesses); $i++) { Start-Sleep -Seconds 1 }
    if (Read-RunningProcesses) { throw 'The recorder is still stopping. Check its status again.' }
    if ($task) { Unregister-ScheduledTask -InputObject $task -Confirm:$false }
    Show-Status
    return
}

if (!(Test-Path -LiteralPath $worker -PathType Leaf)) { throw "Recorder entry point is missing: $worker" }
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
[IO.Directory]::CreateDirectory($folder) | Out-Null
# Windows Script Host launches the supervisor without creating a console window. It also
# retries a failed supervisor when the account uses the Startup folder instead of a task.
$command = """$powerShell"" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File ""$PSCommandPath"" -Action Run"
$escapedCommand = $command.Replace('"', '""')
$escapedConfig = $config.Replace('"', '""')
$vb = @"
Option Explicit
Dim shell, files, result
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
Do While files.FileExists("$escapedConfig")
    result = shell.Run("$escapedCommand", 0, True)
    If result = 0 Then WScript.Quit 0
    WScript.Sleep 10000
Loop
"@
[IO.File]::WriteAllText($launcher, $vb, [Text.Encoding]::Unicode)
if (![IO.File]::Exists($config)) { [IO.File]::WriteAllText($config, $node, $utf8) }

if (!$task -and !$link) {
    try {
        $exec = New-ScheduledTaskAction -Execute $wscript -Argument $arguments -WorkingDirectory $project
        $logon = New-ScheduledTaskTrigger -AtLogOn -User $user.Name
        $retry = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes 5)
        $principal = New-ScheduledTaskPrincipal -UserId $user.User.Value -LogonType Interactive -RunLevel Limited
        $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Hidden
        $task = Register-ScheduledTask -TaskName $name -Action $exec -Trigger @($logon, $retry) -Principal $principal -Settings $settings -Description 'Records BitcoinTracker round predictions and their results.'
    } catch {
        # A nonadministrator may have a policy denying task registration. Re-read any
        # existing task before creating a shortcut so a naming collision stays untouched.
        $task = Read-RecorderTask
        if (!$task) {
            Write-Warning ("Task Scheduler registration failed; using this user's Startup folder. " + $_.Exception.Message)
            $link = (New-Object -ComObject WScript.Shell).CreateShortcut($linkPath)
            $link.TargetPath = $wscript
            $link.Arguments = $arguments
            $link.WorkingDirectory = $project
            $link.Description = 'Starts the BitcoinTracker round recorder at sign-in.'
            $link.Save()
        }
    }
}
if ($task) {
    if ($task.State -eq 'Disabled') { Enable-ScheduledTask -InputObject $task | Out-Null }
    Start-ScheduledTask -InputObject $task
} elseif (!(Read-RunningProcesses)) {
    Start-Process -FilePath $wscript -ArgumentList $arguments -WorkingDirectory $project -WindowStyle Hidden
}
for ($i = 0; $i -lt 20 -and !(Read-RunningProcesses); $i++) { Start-Sleep -Milliseconds 500 }
if (!(Read-RunningProcesses)) { throw 'The startup entry is enabled, but no recorder process has been verified yet. Check Status.' }
Show-Status
