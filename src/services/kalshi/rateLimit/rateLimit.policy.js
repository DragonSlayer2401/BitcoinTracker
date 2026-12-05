import { assertKalshiTicker, KalshiDataError } from '../kalshi.validation';

const POLICY_LIFETIME_MS = 5 * 60_000;
const MAXIMUM_READ_TOKENS = 100;
const MARKET_QUERY_NAMES = new Set([
  'series_ticker',
  'status',
  'limit',
  'exchange_index',
  'max_close_ts',
  'cursor',
]);
const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const DISCOVERY_PATHS = ['/account/limits', '/account/endpoint_costs'];
const MARKET_RESOURCE_GROUPS = new Set(['markets', 'historical', 'series']);

function rejectResource() {
  throw new KalshiDataError('This Kalshi read resource is not supported.', 400);
}

function rejectPolicy() {
  throw new KalshiDataError('Kalshi returned invalid API limits or endpoint costs.');
}

function isInteger(value, minimum = 0) {
  return Number.isSafeInteger(value) && value >= minimum;
}

function isQueryInteger(value, minimum, maximum = Number.MAX_SAFE_INTEGER) {
  return (
    typeof value === 'string' &&
    /^(?:0|[1-9]\d*)$/.test(value) &&
    isInteger(Number(value), minimum) &&
    Number(value) <= maximum
  );
}

// This is the complete outbound resource allowlist, not a general signing proxy.
// Reject encoded or normalized aliases before URL parsing can hide their original path.
export function getKalshiReadResource(path) {
  if (
    typeof path !== 'string' ||
    path.length > 512 ||
    !path.startsWith('/') ||
    path.includes('//')
  ) {
    rejectResource();
  }
  const [pathname, query, extraQuery] = path.split('?');
  if (/[^A-Za-z0-9/_-]/.test(pathname) || extraQuery !== undefined || query === '') {
    rejectResource();
  }
  const parameters = new Map();
  if (query !== undefined) {
    for (const pair of query.split('&')) {
      const [name, value, extraValue] = pair.split('=');
      if (
        !name ||
        !value ||
        /[^A-Za-z0-9_-]/.test(name) ||
        extraValue !== undefined ||
        parameters.has(name) ||
        (pathname === '/markets' && name === 'cursor'
          ? value.length > 384 || !/^(?:[A-Za-z0-9_.~-]|%[A-Fa-f0-9]{2})+$/.test(value)
          : /[^A-Za-z0-9_-]/.test(value))
      ) {
        rejectResource();
      }
      parameters.set(name, value);
    }
  }

  const isDiscovery = DISCOVERY_PATHS.includes(pathname);
  const roundCandles = /^\/(?:series\/KXBTC15M|historical)\/markets\/([^/]+)\/candlesticks$/.exec(
    pathname,
  );
  if (roundCandles) {
    assertKalshiTicker(roundCandles[1]);
    const start = Number(parameters.get('start_ts'));
    const end = Number(parameters.get('end_ts'));
    if (
      parameters.size !== 3 ||
      parameters.get('period_interval') !== '1' ||
      !isQueryInteger(parameters.get('start_ts'), 1) ||
      !isQueryInteger(parameters.get('end_ts'), 1) ||
      start % 900 !== 0 ||
      end % 60 !== 0 ||
      end <= start ||
      end > start + 900
    )
      rejectResource();
  } else if (/^\/markets\/[^/]+\/orderbook$/.test(pathname)) {
    assertKalshiTicker(pathname.split('/')[2]);
    if (parameters.size !== 1 || parameters.get('depth') !== '100') rejectResource();
  } else if (pathname === '/markets') {
    if (
      parameters.get('series_ticker') !== 'KXBTC15M' ||
      [...parameters.keys()].some((name) => !MARKET_QUERY_NAMES.has(name)) ||
      (parameters.has('status') && !['open', 'unopened'].includes(parameters.get('status'))) ||
      (parameters.has('limit') && !isQueryInteger(parameters.get('limit'), 1, 100)) ||
      (parameters.has('exchange_index') &&
        !isQueryInteger(parameters.get('exchange_index'), 0, 100)) ||
      (parameters.has('max_close_ts') && !isQueryInteger(parameters.get('max_close_ts'), 1))
    ) {
      rejectResource();
    }
  } else {
    if (parameters.size) rejectResource();
    if (!isDiscovery && pathname !== '/series/KXBTC15M') {
      const marketMatch = /^\/(?:historical\/)?markets\/([^/]+)$/.exec(pathname);
      if (!marketMatch) rejectResource();
      assertKalshiTicker(marketMatch[1]);
    }
  }
  return { path: pathname, isDiscovery };
}

function getEndpointPattern(path) {
  if (
    typeof path !== 'string' ||
    path.length > 512 ||
    !path.startsWith('/') ||
    /[^A-Za-z0-9_./:{}*-]/.test(path) ||
    path.includes('//')
  ) {
    rejectPolicy();
  }
  const relativePath = path.startsWith('/trade-api/v2/')
    ? path.slice('/trade-api/v2'.length)
    : path;
  const segments = relativePath.slice(1).split('/');
  const pattern = segments.map((segment, index) => {
    if (
      segment === '*' ||
      /^\*[A-Za-z_][A-Za-z0-9_]*$/.test(segment) ||
      /^\{\*[A-Za-z_][A-Za-z0-9_]*\}$/.test(segment)
    ) {
      if (index !== segments.length - 1) rejectPolicy();
      return '.*';
    }
    if (/^\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(segment) || /^:[A-Za-z_][A-Za-z0-9_]*$/.test(segment)) {
      return '[^/]+';
    }
    if (!/^[A-Za-z0-9_.-]+$/.test(segment) || ['.', '..'].includes(segment)) rejectPolicy();
    return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });
  return new RegExp(`^/${pattern.join('/')}$`);
}

function getReportedBucket(bucket, minimum) {
  if (!isInteger(bucket?.refill_rate, minimum) || !isInteger(bucket?.bucket_capacity, minimum)) {
    rejectPolicy();
  }
  return { refill_rate: bucket.refill_rate, bucket_capacity: bucket.bucket_capacity };
}

export function createKalshiRatePolicy(
  limits,
  costs,
  { credentialFingerprint, now = Date.now() } = {},
) {
  const reportedRead = getReportedBucket(limits?.read, 1);
  const reportedWrite = getReportedBucket(limits?.write, 0);
  if (
    !isInteger(now) ||
    !isInteger(now + POLICY_LIFETIME_MS) ||
    !isInteger(costs?.default_cost) ||
    !Array.isArray(costs?.endpoint_costs) ||
    costs.endpoint_costs.length > 2_048
  ) {
    rejectPolicy();
  }
  const endpointCosts = [];
  for (const endpoint of costs.endpoint_costs) {
    if (!HTTP_METHODS.has(endpoint?.method) || !isInteger(endpoint?.cost)) rejectPolicy();
    const pattern = getEndpointPattern(endpoint.path);
    const [group] = endpoint.path.replace(/^\/(?:trade-api\/v2\/)?/, '').split('/');
    // A parameter or wildcard in the first segment can cover a supported read.
    if (
      endpoint.method === 'GET' &&
      (MARKET_RESOURCE_GROUPS.has(group) ||
        /^[{*:]/.test(group) ||
        DISCOVERY_PATHS.some((path) => pattern.test(path)))
    ) {
      endpointCosts.push({ method: endpoint.method, path: endpoint.path, cost: endpoint.cost });
    }
  }
  return {
    credentialFingerprint,
    checkedAt: now,
    expiresAt: now + POLICY_LIFETIME_MS,
    refillRate: Math.min(MAXIMUM_READ_TOKENS, reportedRead.refill_rate * 0.5),
    bucketCapacity: Math.min(MAXIMUM_READ_TOKENS, reportedRead.bucket_capacity * 0.5),
    defaultCost: costs.default_cost,
    endpointCosts,
    reportedRead,
    reportedWrite,
  };
}

export function getKalshiReadCost(policy, path) {
  const resource = getKalshiReadResource(path);
  if (!isInteger(policy?.defaultCost) || !Array.isArray(policy?.endpointCosts)) rejectPolicy();
  // Keep the documented floors even if discovery reports a lower cost. When
  // multiple routes match, reserve the largest cost rather than guessing priority.
  let cost = Math.max(10, policy.defaultCost);
  for (const endpoint of policy.endpointCosts) {
    if (!HTTP_METHODS.has(endpoint?.method) || !isInteger(endpoint?.cost)) rejectPolicy();
    const pattern = getEndpointPattern(endpoint.path);
    if (endpoint.method === 'GET' && pattern.test(resource.path)) {
      cost = Math.max(cost, endpoint.cost);
    }
  }
  return cost;
}
