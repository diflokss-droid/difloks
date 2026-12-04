import {
  RULE_VERSION,
  type ConfidenceTier,
  type MarketChoice,
  type MarketRiskReport,
  type MarketTranslationCandidate,
  type MatchItem,
  type OddsLineSnapshot,
  type ProbabilityModelOutput,
  type RiskFilterFlag,
} from '../types/bola';
import type { AngineCalculationResult, AngineFormulaInputs } from './angineEngine';
import { getMarketLabel } from './parsers';
import {
  buildPoissonAndDixonColesMatrices,
  evaluateMarketOnMatrix,
} from './probabilityEngine';

function getBookmakerOddsForCandidate(
  market: MarketChoice,
  odds: OddsLineSnapshot | null | undefined,
  inputs: AngineFormulaInputs
): number | null {
  if (odds) {
    switch (market) {
      case '1X2_HOME':
        return odds.home1x2 ?? null;
      case '1X2_DRAW':
        return odds.draw1x2 ?? null;
      case '1X2_AWAY':
        return odds.away1x2 ?? null;
      case 'AH_HOME':
        return odds.ahHomeOdds ?? null;
      case 'AH_AWAY':
        return odds.ahAwayOdds ?? null;
      case 'OVER':
        return odds.overOdds ?? null;
      case 'UNDER':
        return odds.underOdds ?? null;
      default:
        break;
    }
  }
  if (market === inputs.market && Number.isFinite(inputs.decimalOdds) && inputs.decimalOdds > 1.01) {
    return inputs.decimalOdds;
  }
  return null;
}

export function evaluateMarketAndRisk(
  match: MatchItem,
  inputs: AngineFormulaInputs,
  angine: AngineCalculationResult,
  probModel: ProbabilityModelOutput
): MarketRiskReport {
  const riskFlags: RiskFilterFlag[] = [];

  // 1. Data Quality Filter
  const oddsMissing = !match.odds;
  const oddsStale = match.oddsProvenance?.freshnessStatus === 'stale';
  const matchSample = Boolean(match.isSample || match.source === 'sample');
  if (probModel.status === 'unavailable' && oddsMissing) {
    riskFlags.push({
      id: 'DATA_QUALITY',
      label: 'Data Quality Filter',
      severity: 'block',
      reason: 'Statistik gol historis & odds bursa sama-sama belum tersedia.',
    });
  } else if (matchSample || oddsMissing || oddsStale || probModel.status === 'partial') {
    const reasons: string[] = [];
    if (matchSample) reasons.push('data sampel');
    if (oddsMissing) reasons.push('odds API belum ada');
    if (oddsStale) reasons.push('odds stale (>60m)');
    if (probModel.status === 'partial') reasons.push('sampel gol parsial');
    riskFlags.push({
      id: 'DATA_QUALITY',
      label: 'Data Quality Filter',
      severity: 'warn',
      reason: `Kualitas data parsial: ${reasons.join(', ')}.`,
    });
  } else {
    riskFlags.push({
      id: 'DATA_QUALITY',
      label: 'Data Quality Filter',
      severity: 'pass',
      reason: 'Data jadwal, statistik, dan odds segar & tervalidasi.',
    });
  }

  // 2. Lineup Uncertainty Filter
  if (inputs.rotasi4Plus) {
    riskFlags.push({
      id: 'LINEUP_UNCERTAINTY',
      label: 'Lineup Uncertainty Filter',
      severity: 'block',
      reason: 'Rotasi 4+ pemain dikonfirmasi — volatilitas taktis terlalu tinggi.',
    });
  } else if (!inputs.lineupChecked1Jam || angine.selisihOut <= -2.0 || inputs.bekAtauGkDebut) {
    const parts: string[] = [];
    if (!inputs.lineupChecked1Jam) parts.push('Starting XI H-1j belum dikonfirmasi');
    if (angine.selisihOut <= -2.0) parts.push(`Home pincang OUT ${angine.selisihOut.toFixed(2)}`);
    if (inputs.bekAtauGkDebut) parts.push('ada Bek/GK debut');
    riskFlags.push({
      id: 'LINEUP_UNCERTAINTY',
      label: 'Lineup Uncertainty Filter',
      severity: 'warn',
      reason: parts.join(' · '),
    });
  } else {
    riskFlags.push({
      id: 'LINEUP_UNCERTAINTY',
      label: 'Lineup Uncertainty Filter',
      severity: 'pass',
      reason: 'Lineup H-1j sudah dicek dan komposisi pemain stabil.',
    });
  }

  // 3. Market Volatility Filter
  if (inputs.anomaliTurun020 || match.oddsHistory?.anomaliDrop1h) {
    riskFlags.push({
      id: 'MARKET_VOLATILITY',
      label: 'Market Volatility Filter',
      severity: 'block',
      reason: 'Anomali penurunan odds ≥ 0.20 tanpa dukungan lineup jelas.',
    });
  } else if (
    (angine.pompaPct !== null && Math.abs(angine.pompaPct) >= 8) ||
    (angine.ahShift !== null && angine.ahShift >= 1.0)
  ) {
    riskFlags.push({
      id: 'MARKET_VOLATILITY',
      label: 'Market Volatility Filter',
      severity: 'warn',
      reason: `Pergerakan pasar tajam (Pompa ${angine.pompaPct ?? 0}%${angine.ahShift != null ? `, geser AH ${angine.ahShift}` : ''}).`,
    });
  } else {
    riskFlags.push({
      id: 'MARKET_VOLATILITY',
      label: 'Market Volatility Filter',
      severity: 'pass',
      reason: 'Pergerakan odds dan handicap berada dalam batas normal.',
    });
  }

  // 4. Defensive Collapse / Goal Explosion Filter
  const homeCollapse = inputs.homeLast5.conceded3PlusMatches || 0;
  const awayCollapse = inputs.awayLast5.conceded3PlusMatches || 0;
  if (homeCollapse >= 2 || awayCollapse >= 2) {
    riskFlags.push({
      id: 'DEFENSIVE_COLLAPSE',
      label: 'Defensive Collapse / Goal Explosion',
      severity: 'warn',
      reason: `Kebobolan 3+ gol berulang di 5 laga terakhir (H:${homeCollapse}x, A:${awayCollapse}x) — hindari handicap besar.`,
    });
  } else {
    riskFlags.push({
      id: 'DEFENSIVE_COLLAPSE',
      label: 'Defensive Collapse / Goal Explosion',
      severity: 'pass',
      reason: 'Tidak terdeteksi pola kebobolan ekstrem 3+ gol berulang.',
    });
  }

  // 5. Model Uncertainty Filter
  if (probModel.status === 'unavailable' && angine.unknownCount >= 4) {
    riskFlags.push({
      id: 'MODEL_UNCERTAINTY',
      label: 'Model Uncertainty Filter',
      severity: 'block',
      reason: 'Terlalu banyak parameter kosong dan model probabilitas tidak tersedia.',
    });
  } else if (
    probModel.status === 'unavailable' ||
    probModel.sampleQuality === 'thin' ||
    (probModel.uncertaintyMargin ?? 0) >= 0.11
  ) {
    riskFlags.push({
      id: 'MODEL_UNCERTAINTY',
      label: 'Model Uncertainty Filter',
      severity: 'warn',
      reason:
        probModel.status === 'unavailable'
          ? 'Baseline probabilitas Poisson/Dixon-Coles tidak tersedia.'
          : `Rentang ketidakpastian model lebar (±${((probModel.uncertaintyMargin ?? 0) * 100).toFixed(1)}%).`,
    });
  } else {
    riskFlags.push({
      id: 'MODEL_UNCERTAINTY',
      label: 'Model Uncertainty Filter',
      severity: 'pass',
      reason: `Ketidakpastian model terkendali (±${((probModel.uncertaintyMargin ?? 0) * 100).toFixed(1)}%).`,
    });
  }

  // 6. Multi-Market Translation from SINGLE score matrix
  const candidates: MarketTranslationCandidate[] = [];
  if (
    probModel.status !== 'unavailable' &&
    probModel.lambdaHome !== null &&
    probModel.lambdaAway !== null
  ) {
    const { dcMatrix } = buildPoissonAndDixonColesMatrices(
      probModel.lambdaHome,
      probModel.lambdaAway,
      probModel.dixonColesRho
    );
    const margin = probModel.uncertaintyMargin ?? 0.08;
    const ahLineStr =
      match.odds?.ahLine != null
        ? String(match.odds.ahLine)
        : inputs.ahKunci || inputs.marketLine || '0';
    const ahAwayLineNum = Number(ahLineStr.replace(',', '.'));
    const ahAwayLineStr = Number.isFinite(ahAwayLineNum) ? String(-ahAwayLineNum) : ahLineStr;
    const ouLineStr =
      match.odds?.ouLine != null ? String(match.odds.ouLine) : inputs.ouLine || '2.5';

    const specs: { market: MarketChoice; line: string }[] = [
      { market: '1X2_HOME', line: '' },
      { market: '1X2_DRAW', line: '' },
      { market: '1X2_AWAY', line: '' },
      { market: 'DC_1X', line: '' },
      { market: 'DC_X2', line: '' },
      { market: 'DC_12', line: '' },
      { market: 'DNB_HOME', line: '0' },
      { market: 'DNB_AWAY', line: '0' },
      { market: 'AH_HOME', line: ahLineStr },
      { market: 'AH_AWAY', line: ahAwayLineStr },
      { market: 'OVER', line: ouLineStr },
      { market: 'UNDER', line: ouLineStr },
      { market: 'BTTS_YES', line: '' },
      { market: 'BTTS_NO', line: '' },
      { market: 'TEAM_HOME_O15', line: '1.5' },
      { market: 'TEAM_AWAY_O15', line: '1.5' },
    ];

    for (const spec of specs) {
      const bmOdds = getBookmakerOddsForCandidate(spec.market, match.odds, inputs);
      const ev = evaluateMarketOnMatrix(
        dcMatrix,
        spec.market,
        spec.line,
        bmOdds ?? 0,
        match.odds,
        margin
      );
      const condWin =
        ev.winProb + ev.lossProb > 0 ? ev.winProb / (ev.winProb + ev.lossProb) : ev.winProb;
      const marketRefProb = ev.deviggedMarketProb ?? ev.rawImpliedProb;
      const valueGapPct =
        marketRefProb !== null ? Number(((condWin - marketRefProb) * 100).toFixed(1)) : null;

      candidates.push({
        market: spec.market,
        label: getMarketLabel(spec.market),
        line: spec.line,
        winProb: ev.winProb,
        pushProb: ev.pushProb,
        lossProb: ev.lossProb,
        fairOdds: ev.fairOdds,
        bookmakerOdds: bmOdds,
        deviggedMarketProb: ev.deviggedMarketProb,
        valueGapPct,
        expectedValue: ev.expectedValue,
        recommended:
          ev.expectedValue !== null &&
          ev.expectedValue >= 0.01 &&
          ev.winProb >= 0.45 &&
          spec.market !== '1X2_DRAW',
      });
    }
  }

  const activeCandidate =
    candidates.find((c) => c.market === angine.recommendedMarket) ||
    candidates.find((c) => c.market === inputs.market) ||
    null;

  const positiveAltCandidates = candidates
    .filter(
      (c) =>
        c.bookmakerOdds !== null &&
        c.expectedValue !== null &&
        c.expectedValue >= 0.015 &&
        c.winProb >= 0.46 &&
        c.market !== (activeCandidate?.market ?? inputs.market)
    )
    .sort((a, b) => (b.expectedValue ?? -99) - (a.expectedValue ?? -99));

  const bestAlternative = positiveAltCandidates[0] ?? null;

  const blockingFlags = riskFlags.filter((f) => f.severity === 'block');
  const warnFlags = riskFlags.filter((f) => f.severity === 'warn');
  const hasBlockingRisk = blockingFlags.length > 0;

  let finalDecision: MarketRiskReport['finalDecision'] = angine.decision;
  let decisionReason = angine.gantiSuggestion;

  const activeEv =
    activeCandidate?.expectedValue ?? probModel.selectedMarketEval?.expectedValue ?? null;

  if (hasBlockingRisk) {
    const onlyRotationBlock =
      blockingFlags.length === 1 && blockingFlags[0].id === 'LINEUP_UNCERTAINTY';
    const underAlt = candidates.find(
      (c) => c.market === 'UNDER' && c.expectedValue !== null && c.expectedValue >= 0.01
    );
    if (onlyRotationBlock && angine.ouRecommendation === 'UNDER KUAT' && underAlt) {
      finalDecision = 'GANTI';
      decisionReason = `GANTI ke UNDER ${underAlt.line} (EV +${(underAlt.expectedValue! * 100).toFixed(1)}%) — ${blockingFlags[0].reason}`;
    } else {
      finalDecision = 'NO BET';
      decisionReason = `NO BET — ${blockingFlags[0].reason}`;
    }
  } else if (angine.decision === 'GAS' || angine.decision === 'GANTI') {
    if (activeEv !== null && activeEv < -0.04) {
      if (bestAlternative) {
        finalDecision = 'GANTI';
        decisionReason = `GANTI ke ${bestAlternative.label}${bestAlternative.line ? ` (${bestAlternative.line})` : ''} @${bestAlternative.bookmakerOdds?.toFixed(2)} (Est. EV +${(bestAlternative.expectedValue! * 100).toFixed(1)}%) — market awal bernilai negatif (${(activeEv * 100).toFixed(1)}% EV).`;
      } else {
        finalDecision = 'NO BET';
        decisionReason = `NO BET — market aktif bernilai negatif (${(activeEv * 100).toFixed(1)}% EV) dan belum ada alternatif dengan value positif.`;
      }
    } else if (angine.decision === 'GAS' && warnFlags.length >= 2) {
      finalDecision = 'GANTI';
      decisionReason = `GANTI / Turunkan risiko — ada ${warnFlags.length} peringatan risiko (${warnFlags.map((w) => w.label.replace(' Filter', '')).join(', ')}).`;
    } else {
      finalDecision = angine.decision;
    }
  } else {
    // ANGINE was SKIP
    if (
      probModel.status === 'unavailable' ||
      probModel.sampleQuality === 'thin' ||
      oddsMissing
    ) {
      finalDecision = 'NO BET';
      decisionReason = `NO BET — data atau kepastian model belum mencukupi (${warnFlags[0]?.reason || 'skor netral'}).`;
    } else {
      finalDecision = 'SKIP';
      decisionReason = `SKIP — ${angine.gantiSuggestion}`;
    }
  }

  const confidenceLabel: ConfidenceTier =
    finalDecision === 'GAS' && angine.band === 'STRONG' && warnFlags.length === 0
      ? 'UTAMA'
      : finalDecision === 'GAS' || finalDecision === 'GANTI'
        ? 'PENDUKUNG'
        : 'PANTAU';

  return {
    ruleVersion: RULE_VERSION,
    finalDecision,
    decisionReason,
    confidenceLabel,
    confidenceDefinition:
      'Tingkat keutuhan data & keselarasan aturan (terpisah dari probabilitas menang model).',
    riskFlags,
    hasBlockingRisk,
    candidates,
    bestAlternative,
    firstHalfStatus: {
      available: false,
      note: 'Model babak pertama terpisah belum tersedia — tidak diturunkan dari Full-Time tanpa dasar.',
    },
  };
}
