# Round review evidence

The recorder’s background review scores the immutable pre-open call against official settlement. It applies the same review to wins and losses. A warning can identify risk on a call that ultimately wins. Such a warning counts as a false warning for the direction task.

## When a change was observable

An opening chart conflict is known by the decision cutoff. A later structural break has both a price-event time and a local availability time. The review uses the availability of the first recorded break of the opening invalidation level or defending support or resistance. Otherwise it uses the first qualifying monitor observation. Warning lead time starts at **publication** of the first weakening or confirmed-reversal assessment and ends at expiry. Price packets or assessments received after expiry cannot earn warning credit.

Warning absence is scored only with usable original checks spanning the round, allowing at most 60 seconds between checks, including the open and expiry. A gap leaves the warning score unknown unless an issued warning was observed. A supported assessment followed by weakening before a loss marks a possible later reversal. A confirmed structural reversal earns a distinct label. A regularly monitored loss without a recorded reversal, exceptional move or data failure supports an ordinary-mistake explanation. Incomplete tape leaves an exceptional move possible. Data failures describe the observation that failed. They cannot identify the cause of settlement. When evidence is thin or several explanations apply, the review says so.

The recorder saves the first warning, the time remaining before settlement and whether the original call settled correctly. The visible journal grades the call on observed contract trades. [Forecast journal scoring](ARCHITECTURE.md#forecast-journal)

## Exceptional move definition

Version `coinbase-15s-rms12-4x-5bp-v1` uses the Coinbase BTC-USD tape. Each sample compares the last verified execution at the two boundaries of a 15-second UTC interval. Boundary prices must be at most five seconds old. Trade IDs, heartbeat confirmation and local receipt times come from the recording feed.

- Measure the signed move as 10,000 times the natural log of ending price divided by starting price.
- Measure recent volatility as the root mean square of the preceding twelve consecutive completed 15-second returns on that tape. A missing baseline interval leaves the classification unknown.
- An exceptional move requires an absolute change of at least five basis points and at least four times that prior volatility over 15 seconds.
- Describe exceptional buying or selling pressure only when at least two-thirds of executed BTC volume in that interval has the matching aggressor side. Otherwise describe the price move alone. Trader identity is unknown.
- The recording feed classifies an unusually large execution using the threshold available when it arrived. Its size must reach the largest of the prior reference 95th-percentile size, four times the median size and 5% of the relevant displayed depth within ten basis points. The reference uses at least 100 observed trades in the preceding three minutes and requires usable depth. The recorder retains classified counts, the largest qualifying trade and its threshold per interval, and timestamped bid and ask depth when observed.

The review distinguishes pressure recorded by the prediction cutoff, moves entirely after it, intervals spanning it, and earlier moves learned of later. An outcome receipt can preserve already recorded price windows through the close. These windows cannot supply an earlier warning. Zero detected events means no observed shock across the whole round only when all 60 intervals qualify. Missing historical tape, gaps, warmup, or an unavailable venue leave incomplete coverage visible. An observed exceptional move remains in overall accuracy and does not establish the cause of a win or loss.
