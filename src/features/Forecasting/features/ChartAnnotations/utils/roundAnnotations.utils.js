import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { isVerifiedKalshiOutcome } from '@/features/MarketData/utils/kalshi/contract.utils';
import { getRoundPositionContract } from '../../RoundForecast/utils/roundPosition.utils';
import { getOpeningRound } from '../../RoundForecast/utils/roundSchedule.utils';
import {
  isOpeningTechnicalKnown,
  isOpeningDecisionKnown,
} from '../../RoundForecast/utils/roundOpeningTiming.utils';
import { matchesAnnotationSeries } from './chartAnnotationContract.utils';
import { getForecastAnnotations } from './forecastAnnotations.utils';

const by = (time, cutoff) => isMarketTime(time) && time <= cutoff;
const words = (reason) => reason.replaceAll('_', ' ').replaceAll('-', ' ');

// A position event carries a contract time. An underlying price observation can
// have a different clock, and a contract fill is denominated in dollars per contract.
const event = (kind, entityId, time, availableAt, label, explanation, state, evidence, links) => ({
  entityId,
  groupId: links.positionId ?? links.roundKey,
  kind,
  detectedAt: time,
  availableAt,
  basis: 'observed',
  state,
  intervalSeconds: null,
  relevance: 'context',
  geometry: { type: 'time-marker', points: [{ time }] },
  label,
  explanation,
  evidence,
  links,
});

const openingForecasts = (opening, asOf) => {
  const { technical, technicalIssuedAt, round } = opening;
  const issue = {
    ...technical,
    schemaVersion: technical.chart?.schemaVersion,
    forecasts: technical.chart?.roundHorizon ? [technical.chart.roundHorizon] : [],
  };
  const paths = getForecastAnnotations({
    issue,
    pricePaths: technical.pricePaths,
    asOf,
    series: technical.series,
    provenance: technical.provenance,
  });
  return paths.map((annotation) => ({
    ...annotation,
    entityId: JSON.stringify([round.key, 'opening', annotation.entityId]),
    groupId: JSON.stringify([round.key, 'opening', annotation.groupId ?? annotation.entityId]),
    availableAt: technicalIssuedAt,
    links: {
      ...annotation.links,
      roundKey: round.key,
      openingIssuedAt: technicalIssuedAt,
      origin: 'round-opening',
    },
  }));
};

const getOpeningMarkers = (opening, contract, asOf) => {
  const { technical, round, technicalIssuedAt, decision } = opening;
  const preRound = decision?.schemaVersion === 'round-opening-decision-v2';
  const links = {
    roundKey: round.key,
    openingIssuedAt: technicalIssuedAt,
    pathIssueId: technical.pricePaths?.id ?? null,
  };
  const rows = [
    event(
      'opening-thesis',
      round.key,
      technicalIssuedAt,
      technicalIssuedAt,
      'Opening outlook · ' + technical.thesis.outlook,
      preRound
        ? 'The observer froze the price trend before the scheduled round began.'
        : 'The round observer saved the technical outlook using the scheduled opening price cutoff.',
      'issued',
      {
        outlook: technical.thesis.outlook,
        decisionAt: technical.decisionAt,
        anchor: technical.anchor,
        reason: technical.thesis.reason,
        scenario: technical.thesis.scenario,
      },
      links,
    ),
  ];
  if (!isOpeningDecisionKnown(opening, asOf) || (!contract && !preRound)) return rows;
  const decisionLinks = {
    ...links,
    decisionAt: decision.issuedAt,
    ...(!preRound && { ticker: contract.ticker }),
  };
  rows.push(
    event(
      'round-opening',
      round.key,
      decision.issuedAt,
      decision.issuedAt,
      (preRound ? 'Pre-round call · ' : 'Round start · ') + decision.side,
      preRound
        ? 'The observer issued this direction from the price evidence available before the round began.'
        : 'The observer issued this decision after evaluating the original technical outlook against the verified contract reference.',
      'issued',
      {
        side: decision.side,
        reason: decision.reason,
        expectedSettlement: decision.expectedSettlement,
        ...(!preRound && {
          target: contract.target,
          referenceAvailableAt: decision.reference.availableAt,
        }),
        openingAnchor: technical.anchor,
      },
      decisionLinks,
    ),
  );
  if (contract && technical.series.sourceId === 'cf-brti') {
    const referenceTime = preRound ? decision.reference.recordedAt : decision.issuedAt;
    rows.push({
      entityId: round.key,
      groupId: round.key,
      kind: 'contract-target',
      intervalSeconds: null,
      basis: 'observed',
      detectedAt: referenceTime,
      availableAt: referenceTime,
      state: 'issued',
      relevance: 'context',
      label: 'BRTI contract target',
      explanation:
        'This contract compares the official closing index average with its recorded target.',
      geometry: { type: 'point', points: [{ time: referenceTime, price: contract.target }] },
      evidence: {
        comparison: contract.comparison,
        closingWindow: decision.reference.closingWindow,
      },
      links: { ...decisionLinks, ticker: contract.ticker },
    });
  }
  return rows;
};

const belongsToOpening = (row, opening, asOf) => {
  const { round, technicalIssuedAt, technical, decision } = opening;
  const decisionAt = decision && decision.issuedAt <= row?.observedAt ? decision.issuedAt : null;
  const thesis = row?.thesis;
  return (
    row?.schemaVersion === 'round-monitoring-v1' &&
    row.round?.key === round.key &&
    row.round.startsAt === round.startsAt &&
    row.round.expiresAt === round.expiresAt &&
    row.id === round.key + '/assessment/' + row.observedAt &&
    row.openingIssuedAt === technicalIssuedAt &&
    row.openingDecisionAt === decisionAt &&
    by(row.issuedAt, asOf) &&
    by(row.observedAt, row.issuedAt) &&
    row.observedAt >= technicalIssuedAt &&
    thesis?.schemaVersion === 'round-thesis-v1' &&
    thesis.roundKey === round.key &&
    thesis.technicalDecisionAt === technical.decisionAt &&
    thesis.openingDecisionAt === decisionAt &&
    thesis.observedAt === row.observedAt &&
    thesis.sourceId === technical.series.sourceId
  );
};

const getRiskMarker = (assessment) => {
  const { round, thesis, observedAt, issuedAt } = assessment;
  if (
    observedAt >= round.expiresAt ||
    !thesis.status ||
    typeof thesis.reason !== 'string' ||
    thesis.status === thesis.previousStatus
  )
    return null;
  return event(
    'thesis-transition',
    assessment.id,
    issuedAt,
    issuedAt,
    'Thesis · ' + words(thesis.status),
    'The recorded thesis assessment reports ' + words(thesis.reason) + '.',
    thesis.status,
    {
      previousStatus: thesis.previousStatus,
      side: thesis.side,
      reason: thesis.reason,
      strongFailure: thesis.strongFailure,
      observedAt,
      anchorAt: thesis.evidence?.anchorAt ?? null,
      observedPrice: thesis.evidence?.price ?? null,
      recovery: thesis.recovery?.status ?? null,
    },
    {
      roundKey: round.key,
      openingIssuedAt: assessment.openingIssuedAt,
      assessmentId: assessment.id,
    },
  );
};

const getSaleMarker = (position, assessment) => {
  const { thesis, issuedAt, round } = assessment;
  const { economics } = position;
  if (
    !['UP', 'DOWN'].includes(position.side) ||
    position.side !== thesis.side ||
    position.action !== 'SELL ' + position.side ||
    !thesis.strongFailure ||
    typeof thesis.reason !== 'string' ||
    !position.recommendationId ||
    issuedAt >= round.expiresAt ||
    !isMarketTime(economics?.validUntil) ||
    issuedAt >= economics.validUntil ||
    ![economics.netExitProceeds, economics.holdValue, economics.requiredAdvantage].every(
      Number.isFinite,
    )
  )
    return null;
  return event(
    'exit-recommendation',
    position.recommendationId,
    issuedAt,
    issuedAt,
    position.action +
      ' · ' +
      (position.basis === 'simulated' ? 'simulated holding' : 'hypothetical'),
    'The recorded structural reason was ' +
      words(thesis.reason) +
      '. The quoted proceeds cleared the holding value and required margin at issuance.',
    'recommended',
    {
      side: position.side,
      basis: position.basis,
      quantity: position.quantity,
      structuralReason: thesis.reason,
      economicReason: position.reason,
      economics,
      quoteValidUntil: economics.validUntil,
    },
    {
      roundKey: round.key,
      assessmentId: assessment.id,
      recommendationId: position.recommendationId,
      positionId: position.positionId,
    },
  );
};

const getLedgerMarkers = (position, round, observedAt, contract) => {
  if (
    position.basis !== 'simulated' ||
    !['paper', 'advisor'].includes(position.account) ||
    !['held', 'exited', 'settled'].includes(position.holdingStatus) ||
    !position.positionId ||
    !['UP', 'DOWN'].includes(position.side) ||
    position.evidenceStatus !== 'available'
  )
    return [];
  const links = { roundKey: round.key, positionId: position.positionId, account: position.account };
  const rows = [];
  const add = (kind, id, at, label, explanation, state, extra) => {
    if (typeof id !== 'string' || !id || !by(at, observedAt) || at < round.startsAt) return;
    rows.push(
      event(
        kind,
        JSON.stringify([round.key, position.account, id]),
        at,
        at,
        label,
        explanation,
        state,
        { side: position.side, basis: position.basis, ...extra },
        { ...links, eventId: id },
      ),
    );
  };
  add(
    'entry-fill',
    position.fillId,
    position.fillAt,
    'Simulated entry · ' + position.side,
    'The simulated account recorded an entry fill at this time.',
    'filled',
    { quantity: position.entryQuantity },
  );
  add(
    'exit-fill',
    position.exitFillId,
    position.exitFillAt,
    'Simulated sale · ' + position.side,
    'The simulated account recorded an executed sale at this time.',
    'filled',
    {},
  );
  if (contract && isVerifiedKalshiOutcome(position.officialOutcome, contract, position.settledAt)) {
    add(
      'position-settlement',
      position.settlementId,
      position.settledAt,
      'Simulated position settled',
      'The simulated account posted settlement for this holding.',
      'settled',
      { result: position.officialOutcome.result },
    );
  }
  return rows;
};

const assessmentMarkers = (assessment, contract) => {
  const rows = [];
  const risk = getRiskMarker(assessment);
  if (risk) rows.push(risk);
  for (const position of assessment.positions ?? []) {
    if (
      position?.schemaVersion !== 'round-position-v1' ||
      position.observedAt !== assessment.observedAt ||
      !['simulated', 'hypothetical'].includes(position.basis)
    )
      continue;
    const sale = getSaleMarker(position, assessment);
    if (sale) rows.push(sale);
    rows.push(...getLedgerMarkers(position, assessment.round, assessment.observedAt, contract));
  }
  const outcome = assessment.outcome;
  if (contract && isVerifiedKalshiOutcome(outcome, contract, assessment.observedAt)) {
    const side = outcome.result === 'yes' ? 'UP' : 'DOWN';
    rows.push(
      event(
        'official-settlement',
        assessment.round.key,
        outcome.settledAt,
        outcome.confirmedThrough,
        'Official settlement · ' + side,
        'The exchange published this result for the recorded contract. The settlement price is its official closing average.',
        'settled',
        {
          result: outcome.result,
          settlementAverage: outcome.observedPrice,
          closingTime: outcome.observedAt,
          target: outcome.target,
        },
        { roundKey: assessment.round.key, ticker: outcome.marketTicker },
      ),
    );
  }
  return rows;
};

/** Each page can include the preceding assessment to suppress repeated ledger facts at its boundary. */
export const getRoundAnnotations = ({
  opening,
  assessments = [],
  previousAssessment = null,
  asOf,
  series,
  provenance,
}) => {
  const technical = opening?.technical;
  const round = getOpeningRound(opening?.round?.startsAt);
  if (
    !isMarketTime(asOf) ||
    !round ||
    round.key !== opening.round.key ||
    round.expiresAt !== opening.round.expiresAt ||
    !isOpeningTechnicalKnown(opening, asOf) ||
    !by(technical.anchor?.availableAt, technical.decisionAt) ||
    !by(technical.anchor?.eventAt, technical.anchor.availableAt) ||
    !Number.isFinite(technical.anchor.price) ||
    technical.anchor.price <= 0 ||
    !['bullish', 'bearish', 'neutral', 'uncertain'].includes(technical.thesis?.outlook) ||
    !matchesAnnotationSeries(series, technical.series) ||
    technical.provenance !== 'original-recording' ||
    provenance !== technical.provenance ||
    !by(opening.technicalIssuedAt, asOf) ||
    opening.technicalIssuedAt < technical.decisionAt
  )
    return [];
  const contract =
    opening.decision?.issuedAt >= opening.technicalIssuedAt &&
    ['UP', 'DOWN', 'PASS'].includes(opening.decision?.side)
      ? getRoundPositionContract(opening, asOf)
      : null;
  const rows = [...openingForecasts(opening, asOf), ...getOpeningMarkers(opening, contract, asOf)];
  const key = (item) => JSON.stringify([item.kind, item.entityId]);
  const seen = new Set();
  const history = assessments
    .filter((row) => belongsToOpening(row, opening, asOf))
    .sort((a, b) => a.observedAt - b.observedAt);
  if (
    history.length &&
    belongsToOpening(previousAssessment, opening, asOf) &&
    previousAssessment.observedAt < history[0].observedAt
  ) {
    for (const item of assessmentMarkers(previousAssessment, contract)) seen.add(key(item));
  }
  for (const assessment of history) {
    for (const item of assessmentMarkers(assessment, contract)) {
      const id = key(item);
      if (!seen.has(id)) rows.push(item);
      seen.add(id);
    }
  }
  return rows;
};
