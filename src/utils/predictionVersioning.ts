import {
  MODEL_VERSION,
  RULE_VERSION,
  type AngineAnalysis,
  type MatchItem,
  type OddsLineSnapshot,
  type PickItem,
  type PredictionVersion,
  type PredictionVersionReason,
} from '../types/bola';

const LIVE_OR_FINISHED_STATUSES = new Set([
  'IN_PLAY',
  'PAUSED',
  'HALFTIME',
  'FINISHED',
  'FT',
  'AET',
  'PEN',
  '1H',
  '2H',
  'HT',
  'ET',
  'LIVE',
]);

export function isPickKickoffReached(pick: PickItem, nowMs = Date.now()): boolean {
  if (pick.utcDate) {
    const koMs = Date.parse(pick.utcDate);
    if (!Number.isNaN(koMs) && nowMs >= koMs) {
      return true;
    }
  }
  const st = String(pick.statusAtPick || '').toUpperCase().trim();
  if (LIVE_OR_FINISHED_STATUSES.has(st)) {
    return true;
  }
  return false;
}

export function isPickLocked(pick: PickItem, nowMs = Date.now()): boolean {
  if (pick.lockedAt) return true;
  if (pick.outcome !== 'PENDING') return true;
  return isPickKickoffReached(pick, nowMs);
}

export function getVersionReasonLabel(reason: PredictionVersionReason): string {
  switch (reason) {
    case 'initial':
      return 'Snapshot Awal';
    case 'lineup_h1':
      return 'Update Lineup H-1j';
    case 'odds_update':
      return 'Update Pergerakan Odds';
    case 'manual_edit':
      return 'Re-Analisa Manual';
    case 'kickoff_lock':
      return 'Kunci Kick-off';
  }
}

export function ensurePickVersions(pick: PickItem): PredictionVersion[] {
  if (Array.isArray(pick.versions) && pick.versions.length > 0) {
    return pick.versions;
  }
  const v1Analysis = pick.initialAnalysis ?? pick.analysis;
  const v1Odds =
    pick.initialOddsSnapshot !== undefined
      ? pick.initialOddsSnapshot
      : (pick.oddsSnapshot ?? null);

  return [
    {
      version: 1,
      createdAt: v1Analysis.analyzedAt || pick.createdAt,
      reason: 'initial',
      analysis: v1Analysis,
      oddsSnapshot: v1Odds,
      modelVersion: pick.modelVersion || v1Analysis.modelVersion || MODEL_VERSION,
      ruleVersion: pick.ruleVersion || v1Analysis.ruleVersion || RULE_VERSION,
      locked: Boolean(pick.lockedAt),
    },
  ];
}

export function createInitialVersionFields(
  match: MatchItem,
  analysis: AngineAnalysis,
  createdAt = new Date().toISOString()
): Pick<
  PickItem,
  | 'utcDate'
  | 'initialAnalysis'
  | 'initialOddsSnapshot'
  | 'versions'
  | 'currentVersion'
  | 'lockedAt'
  | 'lockReason'
> {
  const stampedAnalysis: AngineAnalysis = {
    ...analysis,
    modelVersion: analysis.modelVersion || MODEL_VERSION,
    ruleVersion: analysis.ruleVersion || RULE_VERSION,
    analyzedAt: analysis.analyzedAt || createdAt,
  };
  const oddsSnap = match.odds ?? null;
  const koReached = match.utcDate ? Date.parse(match.utcDate) <= Date.now() : false;
  const statusLocked = LIVE_OR_FINISHED_STATUSES.has(
    String(match.status || '').toUpperCase().trim()
  );
  const locked = koReached || statusLocked;

  const v1: PredictionVersion = {
    version: 1,
    createdAt,
    reason: 'initial',
    analysis: stampedAnalysis,
    oddsSnapshot: oddsSnap,
    modelVersion: stampedAnalysis.modelVersion,
    ruleVersion: stampedAnalysis.ruleVersion,
    locked,
  };

  return {
    utcDate: match.utcDate,
    initialAnalysis: stampedAnalysis,
    initialOddsSnapshot: oddsSnap,
    versions: [v1],
    currentVersion: 1,
    lockedAt: locked ? createdAt : undefined,
    lockReason: locked ? 'kickoff' : undefined,
  };
}

function areAnalysesEquivalent(
  a: AngineAnalysis,
  oddsA: OddsLineSnapshot | null | undefined,
  b: AngineAnalysis,
  oddsB: OddsLineSnapshot | null | undefined
): boolean {
  const pmA = a.probabilityModel;
  const pmB = b.probabilityModel;
  const probSame =
    (pmA?.status ?? null) === (pmB?.status ?? null) &&
    Number((pmA?.lambdaHome ?? 0).toFixed(2)) === Number((pmB?.lambdaHome ?? 0).toFixed(2)) &&
    Number((pmA?.lambdaAway ?? 0).toFixed(2)) === Number((pmB?.lambdaAway ?? 0).toFixed(2));

  return (
    probSame &&
    a.market === b.market &&
    a.marketLine === b.marketLine &&
    Number(a.decimalOdds.toFixed(2)) === Number(b.decimalOdds.toFixed(2)) &&
    a.angineDecision === b.angineDecision &&
    a.skorAngine === b.skorAngine &&
    a.predictedScore === b.predictedScore &&
    a.lineupHomeNote === b.lineupHomeNote &&
    a.playersOutHome === b.playersOutHome &&
    a.playersOutAway === b.playersOutAway &&
    (oddsA?.ahLine ?? null) === (oddsB?.ahLine ?? null) &&
    (oddsA?.ahHomeOdds ?? null) === (oddsB?.ahHomeOdds ?? null) &&
    (oddsA?.home1x2 ?? null) === (oddsB?.home1x2 ?? null)
  );
}

export function lockPickAtKickoff(
  pick: PickItem,
  reason: 'kickoff' | 'manual' | 'settled' = 'kickoff',
  nowIso = new Date().toISOString()
): PickItem {
  const existingVersions = ensurePickVersions(pick);
  const lastIdx = existingVersions.length - 1;
  const updatedVersions = existingVersions.map((v, idx) =>
    idx === lastIdx ? { ...v, locked: true } : v
  );

  return {
    ...pick,
    initialAnalysis: pick.initialAnalysis ?? updatedVersions[0].analysis,
    initialOddsSnapshot:
      pick.initialOddsSnapshot !== undefined
        ? pick.initialOddsSnapshot
        : updatedVersions[0].oddsSnapshot ?? null,
    versions: updatedVersions,
    currentVersion: pick.currentVersion ?? updatedVersions[lastIdx].version,
    lockedAt: pick.lockedAt || nowIso,
    lockReason: pick.lockReason || reason,
  };
}

export function appendPickVersion(
  pick: PickItem,
  nextAnalysis: AngineAnalysis,
  nextOdds: OddsLineSnapshot | null | undefined,
  reason: PredictionVersionReason,
  note?: string,
  nowIso = new Date().toISOString()
): {
  updatedPick: PickItem;
  added: boolean;
  blockedByLock: boolean;
} {
  if (isPickLocked(pick)) {
    const lockedPick = pick.lockedAt ? pick : lockPickAtKickoff(pick, 'kickoff', nowIso);
    return {
      updatedPick: lockedPick,
      added: false,
      blockedByLock: true,
    };
  }

  const baseVersions = ensurePickVersions(pick);
  const latestVersion = baseVersions[baseVersions.length - 1];
  const resolvedOdds = nextOdds !== undefined ? nextOdds : pick.oddsSnapshot ?? null;

  const stampedAnalysis: AngineAnalysis = {
    ...nextAnalysis,
    modelVersion: nextAnalysis.modelVersion || MODEL_VERSION,
    ruleVersion: nextAnalysis.ruleVersion || RULE_VERSION,
    analyzedAt: nowIso,
  };

  if (
    areAnalysesEquivalent(
      latestVersion.analysis,
      latestVersion.oddsSnapshot,
      stampedAnalysis,
      resolvedOdds
    )
  ) {
    return {
      updatedPick: {
        ...pick,
        initialAnalysis: pick.initialAnalysis ?? baseVersions[0].analysis,
        initialOddsSnapshot:
          pick.initialOddsSnapshot !== undefined
            ? pick.initialOddsSnapshot
            : baseVersions[0].oddsSnapshot ?? null,
        versions: baseVersions,
        currentVersion: latestVersion.version,
      },
      added: false,
      blockedByLock: false,
    };
  }

  const nextVerNumber = latestVersion.version + 1;
  const newVersion: PredictionVersion = {
    version: nextVerNumber,
    parentVersion: latestVersion.version,
    createdAt: nowIso,
    reason,
    note,
    analysis: stampedAnalysis,
    oddsSnapshot: resolvedOdds,
    modelVersion: stampedAnalysis.modelVersion,
    ruleVersion: stampedAnalysis.ruleVersion,
    locked: false,
  };

  const nextVersions = [...baseVersions, newVersion];

  return {
    updatedPick: {
      ...pick,
      initialAnalysis: pick.initialAnalysis ?? baseVersions[0].analysis,
      initialOddsSnapshot:
        pick.initialOddsSnapshot !== undefined
          ? pick.initialOddsSnapshot
          : baseVersions[0].oddsSnapshot ?? null,
      versions: nextVersions,
      currentVersion: nextVerNumber,
      analysis: stampedAnalysis,
      oddsSnapshot: resolvedOdds,
      modelVersion: stampedAnalysis.modelVersion,
      ruleVersion: stampedAnalysis.ruleVersion,
    },
    added: true,
    blockedByLock: false,
  };
}

export function didPickChangeFromInitial(pick: PickItem): boolean {
  const initial = pick.initialAnalysis;
  if (!initial) return false;
  return (
    initial.angineDecision !== pick.analysis.angineDecision ||
    initial.market !== pick.analysis.market ||
    initial.marketLine !== pick.analysis.marketLine ||
    initial.skorAngine !== pick.analysis.skorAngine ||
    Number(initial.decimalOdds.toFixed(2)) !== Number(pick.analysis.decimalOdds.toFixed(2))
  );
}
