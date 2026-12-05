import { startOwnedRoundRecorder } from '@/services/research/openingRound/openingRoundOwnership.service';

let finishWork;
const stop = startOwnedRoundRecorder({
  keepAlive: true,
  start: () => {
    process.send('leading');
    return async () => {
      process.send('draining');
      if (process.argv[2] === 'slow')
        await new Promise((resolve) => {
          finishWork = resolve;
        });
    };
  },
});

process.on('message', async (command) => {
  if (command === 'finish') finishWork();
  if (command === 'stop') {
    await stop();
    process.send('stopped');
  }
});
// Only the production lock or retry timer should keep a standalone recorder alive.
process.channel.unref();
process.send('ready');
