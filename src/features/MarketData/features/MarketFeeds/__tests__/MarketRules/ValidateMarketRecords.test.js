import {
  createTradingDomainRecord,
  validateTradingDomainRecord,
} from '@/utils/tradingDomain.utils';
import { parseDecimalUnits } from '@/utils/fixedPoint.utils';
import { createSpecifiedMarket, marketNow } from '../helpers/marketRulesFixtures';

const createRecord = (kind, fields = {}, specification = createSpecifiedMarket().specification) =>
  createTradingDomainRecord(
    kind,
    {
      id: `synthetic-${kind}`,
      marketTicker: specification.marketTicker,
      specificationVersion: specification.version,
      source: { id: 'synthetic-fixture', kind: 'synthetic' },
      observedAt: marketNow,
      receivedAt: marketNow,
      ...fields,
    },
    specification,
  );

test('forecasts, quotes and observations use exact serializable units', () => {
  const specification = createSpecifiedMarket().specification;
  expect(validateTradingDomainRecord(specification).valid).toBe(true);
  const observation = createRecord('observation', {
    status: 'observed',
    value: '50000.125',
    unit: 'USD/BTC',
  });
  const forecast = createRecord('forecast', {
    probabilityYesUnits: '900000',
    probabilityScale: 6,
    modelVersion: 'synthetic-model-v1',
    inputObservedThroughAt: marketNow,
    validUntil: marketNow + 5000,
  });
  const quote = createRecord('quote', {
    side: 'YES',
    bookSide: 'ask',
    priceUnits: '4000',
    quantityUnits: '100',
    validUntil: marketNow + 5000,
  });
  for (const record of [observation, forecast, quote]) {
    expect(validateTradingDomainRecord(JSON.parse(JSON.stringify(record)), specification)).toEqual({
      valid: true,
      errors: [],
    });
    expect(record).toMatchObject({ currency: 'USD', timestampUnit: 'unix-ms' });
  }
});

test('missing observations and source-agency outages are distinct records, not settlement verdicts', () => {
  const missing = createRecord('observation', {
    status: 'locally-missing',
    value: null,
    unit: 'USD/BTC',
  });
  expect(missing.status).toBe('locally-missing');
  expect(() =>
    createRecord('observation', { status: 'source-agency-outage', value: null, unit: 'USD/BTC' }),
  ).toThrow();
  const outage = createRecord('observation', {
    status: 'source-agency-outage',
    value: null,
    unit: 'USD/BTC',
    sourceEvidence: {
      url: 'https://example.invalid/synthetic-source-notice',
      retrievedAt: marketNow,
    },
  });
  expect(outage.status).toBe('source-agency-outage');
  expect(missing.result).toBeUndefined();
  expect(outage.result).toBeUndefined();
});

test('serialized versions, units, chronology and venue increments are enforced at the boundary', () => {
  const specification = createSpecifiedMarket().specification;
  const quote = createRecord('quote', {
    side: 'YES',
    bookSide: 'ask',
    priceUnits: '4000',
    quantityUnits: '100',
    validUntil: marketNow + 5000,
  });
  for (const patch of [
    { version: 'market-quote-v999' },
    { currency: 'BTC' },
    { timestampUnit: 'seconds' },
    { observedAt: marketNow + 1 },
    { priceUnits: '4001' },
    { quantityUnits: '0.1' },
    { marketTicker: 'OTHER-MARKET' },
  ])
    expect(validateTradingDomainRecord({ ...quote, ...patch }, specification).valid).toBe(false);
  expect(parseDecimalUnits('0.1001', 4)).toBe(1001n);
  expect(parseDecimalUnits('0.10001', 4)).toBeNull();
  expect(parseDecimalUnits('1e-4', 4)).toBeNull();
  expect(parseDecimalUnits(0.1, 4)).toBeNull();
});
