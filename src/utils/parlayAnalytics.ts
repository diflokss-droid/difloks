import type { MarketChoice, MatchItem, ParlayLeg } from '../types/bola';
import { calculateParlayProjectedOdds, getMarketLabel } from './parsers';

export type ParlayRiskProfile = 'CORE' | 'BALANCED' | 'AGGRESSIVE';

export interface ParlayCorrelationFlag {
  id: string;
  type: 'same_match_conflict' | 'same_match_dependent' | 'scenario_overlap' | 'league_cluster';
  severity: 'warn' | 'critical';
  legIds: string[];
  description: string;
  penaltyFactor: number;
}

export interface ParlayValidationIssue {
  id: string;
  severity: 'warn' | 'block';
  legId?: string;
  message: string;
}

export interface ParlayLegEvaluation {
  legId: string;
  matchLabel: string;
  marketLabel: string;
  decimalOdds: number;
  modelWinProb: number | null;
  modelPushProb: number;
  modelLossProb: number | null;
  fairOdds: number | null;
  impliedMarketProb: number | null;
  isOddsStale: boolean;
  isKickoffPassed: boolean;
  isRiskBlocked: boolean;
  probSource: 'model' | 'unavailable';
}

export interface ParlayRiskEvaluation {
  legs: ParlayLegEvaluation[];
  projectedOdds: number;
  impliedBookmakerProb: number;
  modelCoverageCount: number;
  independentJointProb: number | null;
  adjustedJointProb: number | null;
  jointFairOdds: number | null;
  expectedValuePct: number | null;
  correlationMultiplier: number;
  correlationFlags: ParlayCorrelationFlag[];
  validationIssues: ParlayValidationIssue[];
  hasBlockingValidation: boolean;
  weakestLeg: ParlayLegEvaluation | null;
  lowestOddsLeg: ParlayLegEvaluation | null;
  weakestDiffersFromLowestOdds: boolean;
  riskProfile: ParlayRiskProfile;
  riskProfileLabel: string;
  riskProfileDisclaimer: string;
}

type ScenarioBucket = 'HOME_WIN' | 'AWAY_WIN' | 'DRAW' | 'HIGH_GOALS' | 'LOW_GOALS' | 'OTHER';

function classifyMarketScenario(market: MarketChoice): ScenarioBucket {
  if (market === '1X2_HOME' || market === 'AH_HOME' || market === 'DNB_HOME' || market === 'DC_1X') {
    return 'HOME_WIN';
  }
  if (market === '1X2_AWAY' || market === 'AH_AWAY' || market === 'DNB_AWAY' || market === 'DC_X2') {
    return 'AWAY_WIN';
  }
  if (market === '1X2_DRAW') return 'DRAW';
  if (
    market === 'OVER' ||
    market === 'BTTS_YES' ||
    market === 'TEAM_HOME_O15' ||
    market === 'TEAM_AWAY_O15'
  ) {
    return 'HIGH_GOALS';
  }
  if (market === 'UNDER' || market === 'BTTS_NO') return 'LOW_GOALS';
  return 'OTHER';
}

function areSameMatchConflicting(a: ParlayLeg, b: ParlayLeg): boolean {
  const mA = a.market;
  const mB = b.market;
  const homeGroup = new Set<MarketChoice>(['1X2_HOME', 'AH_HOME', 'DNB_HOME', 'DC_1X']);
  const awayGroup = new Set<MarketChoice>(['1X2_AWAY', 'AH_AWAY', 'DNB_AWAY', 'DC_X2']);
  if ((homeGroup.has(mA) && awayGroup.has(mB)) || (awayGroup.has(mA) && homeGroup.has(mB))) {
    return true;
  }
  if ((mA === 'OVER' && mB === 'UNDER') || (mA === 'UNDER' && mB === 'OVER')) return true;
  if ((mA === 'BTTS_YES' && mB === 'BTTS_NO') || (mA === 'BTTS_NO' && mB === 'BTTS_YES')) {
    return true;
  }
  if (mA === '1X2_DRAW' && (mB === 'DC_12' || mB === '1X2_HOME' || mB === '1X2_AWAY')) {
    return true;
  }
  if (mB === '1X2_DRAW' && (mA === 'DC_12' || mA === '1X2_HOME' || mA === '1X2_AWAY')) {
    return true;
  }
  return false;
}

function isMatchFinishedOrStarted(match: MatchItem | undefined, leg: ParlayLeg, nowMs: number): boolean {
  const status = (match?.status || '').toUpperCase();
  if (
    status === 'FINISHED' ||
    status === 'FT' ||
    status === 'AET' ||
    status === 'PEN' ||
    status === 'IN_PLAY' ||
    status === 'LIVE' ||
    status === 'PAUSED'
  ) {
    return true;
  }
  const iso = match?.utcDate || leg.utcDate;
  if (iso) {
    const ms = Date.parse(iso);
    if (!Number.isNaN(ms) && nowMs >= ms) {
      return true;
    }
  }
  return false;
}

function resolveLegModelProb(
  leg: ParlayLeg,
  match: MatchItem | undefined
): {
  winProb: number | null;
  pushProb: number;
  fairOdds: number | null;
} {
  if (typeof leg.modelWinProb === 'number' && Number.isFinite(leg.modelWinProb) && leg.modelWinProb > 0) {
    const pushProb =
      typeof leg.modelPushProb === 'number' && Number.isFinite(leg.modelPushProb)
        ? leg.modelPushProb
        : 0;
    return {
      winProb: Math.min(0.98, Math.max(0.02, leg.modelWinProb)),
      pushProb: Math.min(0.5, Math.max(0, pushProb)),
      fairOdds: leg.fairOdds ?? Number((1 / leg.modelWinProb).toFixed(2)),
    };
  }

  if (match?.riskReport?.candidates?.length) {
    const matchedCand = match.riskReport.candidates.find((c) => c.market === leg.market);
    if (matchedCand && Number.isFinite(matchedCand.winProb) && matchedCand.winProb > 0) {
      return {
        winProb: matchedCand.winProb,
        pushProb: matchedCand.pushProb ?? 0,
        fairOdds: matchedCand.fairOdds,
      };
    }
  }

  const pm = match?.probabilityModel;
  if (pm && pm.status !== 'unavailable' && pm.selectedMarketEval && pm.selectedMarketEval.market === leg.market) {
    return {
      winProb: pm.selectedMarketEval.winProb,
      pushProb: pm.selectedMarketEval.pushProb,
      fairOdds: pm.selectedMarketEval.fairOdds,
    };
  }

  return { winProb: null, pushProb: 0, fairOdds: null };
}

export function evaluateParlaySlip(
  legs: ParlayLeg[],
  matches: MatchItem[] = [],
  nowMs: number = Date.now()
): ParlayRiskEvaluation {
  const matchById = new Map<string, MatchItem>();
  matches.forEach((m) => matchById.set(m.id, m));

  const projectedOdds = calculateParlayProjectedOdds(legs);
  const impliedBookmakerProb = projectedOdds > 1 ? 1 / projectedOdds : 0;

  const legEvals: ParlayLegEvaluation[] = legs.map((leg) => {
    const match = matchById.get(leg.matchId);
    const resolved = resolveLegModelProb(leg, match);
    const isOddsStale =
      Boolean(leg.isOddsStale) || match?.oddsProvenance?.freshnessStatus === 'stale';
    const isKickoffPassed = isMatchFinishedOrStarted(match, leg, nowMs);
    const decision = match?.riskReport?.finalDecision ?? match?.autoResult?.decision ?? leg.angineDecision;
    const isRiskBlocked =
      Boolean(leg.hasBlockingRisk) ||
      Boolean(match?.riskReport?.hasBlockingRisk) ||
      decision === 'NO BET';

    const winProb = resolved.winProb;
    const pushProb = resolved.pushProb;
    const lossProb =
      winProb !== null ? Math.max(0, Number((1 - winProb - pushProb).toFixed(4))) : null;

    return {
      legId: leg.id,
      matchLabel: `${leg.home} vs ${leg.away}`,
      marketLabel: `${getMarketLabel(leg.market)}${leg.marketLine ? ` (${leg.marketLine})` : ''}`,
      decimalOdds: Number(leg.decimalOdds || 0),
      modelWinProb: winProb,
      modelPushProb: pushProb,
      modelLossProb: lossProb,
      fairOdds: resolved.fairOdds,
      impliedMarketProb: leg.decimalOdds > 1 ? 1 / leg.decimalOdds : null,
      isOddsStale,
      isKickoffPassed,
      isRiskBlocked,
      probSource: winProb !== null ? 'model' : 'unavailable',
    };
  });

  // Correlation & Scenario Overlap detection
  const correlationFlags: ParlayCorrelationFlag[] = [];
  const legsByMatch = new Map<string, ParlayLeg[]>();
  legs.forEach((leg) => {
    const key = leg.matchId || `${leg.home}::${leg.away}::${leg.date}`.toLowerCase();
    const list = legsByMatch.get(key) || [];
    list.push(leg);
    legsByMatch.set(key, list);
  });

  legsByMatch.forEach((group, key) => {
    if (group.length < 2) return;
    let hasConflict = false;
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        if (areSameMatchConflicting(group[i], group[j])) {
          hasConflict = true;
        }
      }
    }
    if (hasConflict) {
      correlationFlags.push({
        id: `corr-conflict-${key}`,
        type: 'same_match_conflict',
        severity: 'critical',
        legIds: group.map((l) => l.id),
        description: `Konflik pasar pada pertandingan sama (${group[0].home} vs ${group[0].away}): pilihan saling meniadakan sehingga probabilitas gabungan mendekati nol.`,
        penaltyFactor: 0.05,
      });
    } else {
      correlationFlags.push({
        id: `corr-dep-${key}`,
        type: 'same_match_dependent',
        severity: 'critical',
        legIds: group.map((l) => l.id),
        description: `${group.length} leg berasal dari pertandingan sama (${group[0].home} vs ${group[0].away}). Kejadian tidak independen — odds perkalian standar melebih-lebihkan peluang tembus.`,
        penaltyFactor: 0.82,
      });
    }
  });

  // Scenario overlap across legs (e.g., multiple high-goals or low-goals dependencies)
  const highGoalLegs = legs.filter((l) => classifyMarketScenario(l.market) === 'HIGH_GOALS');
  if (highGoalLegs.length >= 3) {
    correlationFlags.push({
      id: 'scenario-high-goals',
      type: 'scenario_overlap',
      severity: 'warn',
      legIds: highGoalLegs.map((l) => l.id),
      description: `Overlap skenario gol tinggi (${highGoalLegs.length} leg Over/BTTS Ya/Team O1.5): seluruh slip bergantung pada tempo laga terbuka secara bersamaan.`,
      penaltyFactor: 0.93,
    });
  }
  const lowGoalLegs = legs.filter((l) => classifyMarketScenario(l.market) === 'LOW_GOALS');
  if (lowGoalLegs.length >= 3) {
    correlationFlags.push({
      id: 'scenario-low-goals',
      type: 'scenario_overlap',
      severity: 'warn',
      legIds: lowGoalLegs.map((l) => l.id),
      description: `Overlap skenario gol rendah (${lowGoalLegs.length} leg Under/BTTS Tidak): rentan terhadap 1 gol cepat di salah satu laga.`,
      penaltyFactor: 0.93,
    });
  }

  // League concentration overlap (same league & same date with 3+ legs)
  const leagueDateGroups = new Map<string, ParlayLeg[]>();
  legs.forEach((l) => {
    const k = `${l.league}::${l.date}`;
    const arr = leagueDateGroups.get(k) || [];
    arr.push(l);
    leagueDateGroups.set(k, arr);
  });
  leagueDateGroups.forEach((group, key) => {
    if (group.length >= 3) {
      correlationFlags.push({
        id: `league-cluster-${key}`,
        type: 'league_cluster',
        severity: 'warn',
        legIds: group.map((l) => l.id),
        description: `${group.length} leg menumpuk di liga & tanggal yang sama (${group[0].league}). Risiko kejutan matchday terpusat.`,
        penaltyFactor: 0.95,
      });
    }
  });

  // Slip validation checks
  const validationIssues: ParlayValidationIssue[] = [];
  if (legs.length === 1) {
    validationIssues.push({
      id: 'val-min-legs',
      severity: 'warn',
      message: 'Minimal 2 leg diperlukan untuk membentuk simulasi Parlay.',
    });
  }
  if (legs.length > 5) {
    validationIssues.push({
      id: 'val-too-many-legs',
      severity: 'warn',
      message: `Slip memiliki ${legs.length} leg — varian sangat tinggi; disarankan 2–4 leg teruji.`,
    });
  }

  legEvals.forEach((ev, idx) => {
    const raw = legs[idx];
    if (ev.isKickoffPassed) {
      validationIssues.push({
        id: `val-ko-${ev.legId}`,
        severity: 'block',
        legId: ev.legId,
        message: `Leg #${idx + 1} (${ev.matchLabel}) sudah melewati jam kick-off atau berstatus Live/FT.`,
      });
    }
    if (ev.isRiskBlocked) {
      validationIssues.push({
        id: `val-nobet-${ev.legId}`,
        severity: 'block',
        legId: ev.legId,
        message: `Leg #${idx + 1} (${ev.matchLabel}) berstatus NO BET / terblokir Risk Filter.`,
      });
    }
    if (ev.isOddsStale) {
      validationIssues.push({
        id: `val-stale-${ev.legId}`,
        severity: 'warn',
        legId: ev.legId,
        message: `Leg #${idx + 1} (${ev.matchLabel}) memakai odds stale (>60 menit). Segarkan bursa terlebih dahulu.`,
      });
    }
    if (raw.xBursa === 'jebak') {
      validationIssues.push({
        id: `val-jebak-${ev.legId}`,
        severity: 'warn',
        legId: ev.legId,
        message: `Leg #${idx + 1} (${ev.matchLabel}) bertanda X Bursa Jebak.`,
      });
    }
    if (raw.hasMissingData) {
      validationIssues.push({
        id: `val-missing-${ev.legId}`,
        severity: 'warn',
        legId: ev.legId,
        message: `Leg #${idx + 1} (${ev.matchLabel}) masih memiliki data belum lengkap (lineup/odds).`,
      });
    }
    if (ev.modelWinProb === null) {
      validationIssues.push({
        id: `val-noprob-${ev.legId}`,
        severity: 'warn',
        legId: ev.legId,
        message: `Leg #${idx + 1} (${ev.matchLabel}) belum memiliki probabilitas model (data gol tidak tersedia).`,
      });
    }
  });

  const correlationMultiplier = Number(
    correlationFlags.reduce((acc, f) => acc * f.penaltyFactor, 1).toFixed(4)
  );

  const legsWithModel = legEvals.filter((e) => e.modelWinProb !== null);
  let independentJointProb: number | null = null;
  let adjustedJointProb: number | null = null;
  let jointFairOdds: number | null = null;
  let expectedValuePct: number | null = null;

  if (legs.length > 0 && legsWithModel.length === legs.length) {
    const rawIndep = legsWithModel.reduce((acc, e) => acc * (e.modelWinProb ?? 0), 1);
    independentJointProb = Number(rawIndep.toFixed(4));
    const adjusted = Math.max(0.0005, Math.min(0.95, rawIndep * correlationMultiplier));
    adjustedJointProb = Number(adjusted.toFixed(4));
    jointFairOdds = adjusted > 0 ? Number((1 / adjusted).toFixed(2)) : null;
    if (projectedOdds > 1) {
      expectedValuePct = Number(((adjusted * projectedOdds - 1) * 100).toFixed(1));
    }
  }

  // Weakest leg: highest failure probability (1 - modelWinProb), NEVER simply lowest odds!
  const sortedByRisk = [...legsWithModel].sort(
    (a, b) => (a.modelWinProb ?? 1) - (b.modelWinProb ?? 1)
  );
  const weakestLeg = sortedByRisk[0] ?? null;
  const lowestOddsLeg =
    [...legEvals].sort((a, b) => a.decimalOdds - b.decimalOdds)[0] ?? null;
  const weakestDiffersFromLowestOdds = Boolean(
    weakestLeg && lowestOddsLeg && weakestLeg.legId !== lowestOddsLeg.legId
  );

  const hasCriticalCorr = correlationFlags.some((f) => f.severity === 'critical');
  const hasBlockingValidation = validationIssues.some((v) => v.severity === 'block');

  let riskProfile: ParlayRiskProfile = 'BALANCED';
  if (
    hasBlockingValidation ||
    hasCriticalCorr ||
    legs.length >= 4 ||
    (adjustedJointProb !== null && adjustedJointProb < 0.16) ||
    projectedOdds >= 5
  ) {
    riskProfile = 'AGGRESSIVE';
  } else if (
    legs.length >= 2 &&
    legs.length <= 3 &&
    !hasCriticalCorr &&
    correlationFlags.length === 0 &&
    (adjustedJointProb === null || adjustedJointProb >= 0.25)
  ) {
    riskProfile = 'CORE';
  }

  const riskProfileLabel =
    riskProfile === 'CORE'
      ? 'CORE (Struktur Terkontrol 2–3 Leg)'
      : riskProfile === 'BALANCED'
        ? 'BALANCED (Risiko Menengah)'
        : 'AGGRESSIVE (Varian & Risiko Tinggi)';

  return {
    legs: legEvals,
    projectedOdds,
    impliedBookmakerProb,
    modelCoverageCount: legsWithModel.length,
    independentJointProb,
    adjustedJointProb,
    jointFairOdds,
    expectedValuePct,
    correlationMultiplier,
    correlationFlags,
    validationIssues,
    hasBlockingValidation,
    weakestLeg,
    lowestOddsLeg,
    weakestDiffersFromLowestOdds,
    riskProfile,
    riskProfileLabel,
    riskProfileDisclaimer:
      'Label CORE / BALANCED / AGGRESSIVE hanya menunjukkan profil varians slip, bukan jaminan kemenangan atau bebas risiko.',
  };
}
