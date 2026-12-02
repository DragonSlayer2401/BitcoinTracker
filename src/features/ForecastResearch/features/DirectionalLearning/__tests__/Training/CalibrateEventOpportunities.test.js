import {
  directionalFeatureGroups,
  directionalFeatureVersion,
} from '../../../../../Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils.js';
import {
  scoreDirectionalEventHeads,
  validateDirectionalEventHeads,
} from '../../../../../Forecasting/features/TechnicalForecast/utils/directionalEventScoring.utils.js';
import { fitDirectionalEventHeads } from '../../utils/directionalEventModels.utils.js';

const makeRow = (index) => {
  const decisionAt = Date.UTC(2025, 0, 1) + index * 4 * 3600000;
  const side = index % 2 ? 'bullish' : 'bearish';
  const occurred = index % 4 >= 2;
  const seconds = 5 + (index % 24);
  const opportunity = {
    type: 'objectiveTouch',
    id: 'formation-' + index,
    side,
    intervalSeconds: 15,
    deadline: decisionAt + 30000,
    level: side === 'bullish' ? 101 : 99,
  };
  const series = {
    sourceId: 'cf-brti',
    instrument: 'BRTI',
    currency: 'USD',
    provenance: 'synthetic-fixture',
  };
  return {
    ...series,
    decisionAt,
    intervalSeconds: 15,
    lookbackMs: 3600000,
    horizonSeconds: 60,
    construction: 'index-seconds',
    featureVersion: directionalFeatureVersion,
    conflictReasons: [],
    anchor: {
      ...series,
      id: 'anchor-' + index,
      recordingId: 'fixture',
      eventAt: decisionAt,
      receivedAt: decisionAt,
      availableAt: decisionAt,
      price: 100,
    },
    featureValues: {
      ...Object.fromEntries(
        Object.values(directionalFeatureGroups)
          .flat()
          .map((name) => [name, null]),
      ),
      rsi: 40 + (index % 20),
    },
    eventOpportunities: [opportunity],
    labelAvailableAt: decisionAt + 660000,
    events: [
      {
        ...opportunity,
        status: 'observed',
        occurred,
        eventAt: occurred ? decisionAt + seconds * 1000 : null,
        timeToEventMs: occurred ? seconds * 1000 : null,
      },
    ],
  };
};

describe('Calibrate the timing and probability of independently issued event scenarios', () => {
  const development = Array.from({ length: 36 }, (_, i) => makeRow(i));
  const calibration = Array.from({ length: 28 }, (_, i) => makeRow(i + 36));
  const row = makeRow(70);
  const bearish = row.eventOpportunities[0];
  const bullish = { ...bearish, side: 'bullish', level: 101 };
  const multi = { ...row, eventOpportunities: [bearish, bullish] };
  const fit = fitDirectionalEventHeads({ development, calibration });

  it('returns separate frozen forecasts for each side and withholds unsupported opportunities', () => {
    expect(validateDirectionalEventHeads(JSON.parse(JSON.stringify(fit)))).toBe(true);
    const head = scoreDirectionalEventHeads(multi, fit).objectiveTouch;
    expect(head).toMatchObject({
      status: 'per-opportunity',
      probability: null,
      expectedTimeSeconds: null,
    });
    expect(head.opportunities.map(({ side }) => side)).toEqual(['bearish', 'bullish']);
    for (const prediction of head.opportunities) {
      expect(prediction.status).toBe('issued');
      expect(prediction.probability).toBeGreaterThan(0);
      expect(prediction.probability).toBeLessThan(1);
      expect(prediction.expectedTimeSeconds).toBeGreaterThanOrEqual(1);
      expect(prediction.expectedTimeSeconds).toBeLessThanOrEqual(30);
    }
    const unseen = { ...row, featureValues: { ...row.featureValues, regimeBias: 1, rsi: null } };
    expect(scoreDirectionalEventHeads(unseen, fit).objectiveTouch).toMatchObject({
      probability: null,
      expectedTimeSeconds: null,
      reason: 'unsupported_event_feature_coverage',
    });
    const duplicates = {
      ...row,
      eventOpportunities: [bearish, bearish, { ...bullish, level: 99 }],
    };
    expect(scoreDirectionalEventHeads(duplicates, fit).objectiveTouch.opportunities).toEqual([]);
  });

  it.each([
    ['a censored path', (item) => ({ ...item, status: 'censored', occurred: null })],
    [
      'a hit after expiry',
      (item) => ({ ...item, occurred: true, timeToEventMs: 31000, eventAt: item.deadline + 1000 }),
    ],
    ['a mismatched target', (item) => ({ ...item, level: item.level + 1 })],
    ['a duplicate label', (item) => [item, item]],
  ])('withholds both estimates for a calibration side containing %s', (_, change) => {
    const later = calibration.map((sample, i) =>
      i ? sample : { ...sample, events: sample.events.flatMap(change) },
    );
    const changed = fitDirectionalEventHeads({ development, calibration: later });
    const head = scoreDirectionalEventHeads(multi, changed).objectiveTouch;
    expect(head.opportunities[0]).toMatchObject({
      status: 'unsupported',
      probability: null,
      expectedTimeSeconds: null,
    });
    expect(head.opportunities[1]).toEqual(
      scoreDirectionalEventHeads(multi, fit).objectiveTouch.opportunities[1],
    );
  });

  it('rejects inconsistent timing calibration, counts and model versions from persisted JSON', () => {
    const corrupt = JSON.parse(JSON.stringify(fit));
    const cell = Object.values(corrupt.heads.objectiveTouch.byMask)[0];
    cell.calibration.unresolved++;
    expect(validateDirectionalEventHeads(corrupt)).toBe(false);
    cell.calibration.unresolved--;
    cell.timeAdjustment = 2;
    expect(validateDirectionalEventHeads(corrupt)).toBe(false);
    expect(validateDirectionalEventHeads({ ...fit, calibrationVersion: 'old' })).toBe(false);
  });

  it('withholds conflicting touch and hold probabilities only for the affected barrier', () => {
    const model = JSON.parse(JSON.stringify(fit));
    const touch = model.heads.objectiveTouch;
    const hold = JSON.parse(JSON.stringify(touch));
    model.heads.objectiveHold = hold;
    hold.occurrence.fill(0);
    touch.occurrence.fill(0);
    hold.occurrence[0] = 10;
    touch.occurrence[0] = -10;
    expect(validateDirectionalEventHeads(model)).toBe(true);
    const forecasts = scoreDirectionalEventHeads(
      {
        ...multi,
        eventOpportunities: [bearish, bullish, { ...bearish, type: 'objectiveHold' }],
      },
      model,
    );
    for (const prediction of [forecasts.objectiveTouch.opportunities[0], forecasts.objectiveHold]) {
      expect(prediction).toMatchObject({
        probability: null,
        baselineProbability: null,
        probabilityReason: 'inconsistent_touch_hold_probabilities',
      });
      expect(prediction.expectedTimeSeconds).toBeGreaterThan(0);
    }
    expect(forecasts.objectiveTouch.opportunities[1].probability).toBeGreaterThan(0);
  });
});
