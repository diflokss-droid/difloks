import { MODEL_VERSION, type MarketChoice, type ParlayTicket, type PickItem, type PickOutcome } from '../types/bola';
import { getMarketLabel } from './parsers';

export type ChartGranularity = 'weekly' | 'monthly';
export type ChartDataScope = 'single_all' | 'single_archive' | 'parlay';

export interface WinRatePeriodPoint {
  key: string;
  label: string;
  fullLabel: string;
  winCount: number;
  loseCount: number;
  voidCount: number;
  pendingCount: number;
  settledCount: number;
  totalCount: number;
  winRate: number | null;
  cumulativeWinRate: number | null;
  unitProfit: number;
  avgAngineScore: number | null;
}

export interface AngineTierBreakdown {
  id: 'STRONG' | 'MEDIUM' | 'OTHER';
  label: string;
  settled: number;
  wins: number;
  losses: number;
  winRate: number;
  unitProfit: number;
}

const SHORT_MONTHS_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

const FULL_MONTHS_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function extractIsoDate(primary?: string, fallback?: string): string | null {
  const candidates = [primary, fallback];
  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      const iso = trimmed.slice(0, 10);
      const [y, m, d] = iso.split('-').map(Number);
      if (y >= 2000 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return iso;
      }
    }
  }
  return null;
}

function getBucketInfo(
  isoDate: string,
  granularity: ChartGranularity
): { key: string; label: string; fullLabel: string } {
  const [y, m, d] = isoDate.split('-').map(Number);

  if (granularity === 'monthly') {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    const shortM = SHORT_MONTHS_ID[m - 1] ?? String(m);
    const fullM = FULL_MONTHS_ID[m - 1] ?? String(m);
    return {
      key,
      label: `${shortM} ${y}`,
      fullLabel: `${fullM} ${y}`,
    };
  }

  // Weekly grouping: Monday - Sunday using UTC to avoid local timezone drift
  const utc = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = utc.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = (dayOfWeek + 6) % 7;
  const monday = new Date(utc.getTime() - diffToMonday * 86400000);
  const sunday = new Date(monday.getTime() + 6 * 86400000);

  const monY = monday.getUTCFullYear();
  const monM = monday.getUTCMonth();
  const monD = monday.getUTCDate();

  const sunY = sunday.getUTCFullYear();
  const sunM = sunday.getUTCMonth();
  const sunD = sunday.getUTCDate();

  const key = `${monY}-${String(monM + 1).padStart(2, '0')}-${String(monD).padStart(2, '0')}`;
  const monMonthLabel = SHORT_MONTHS_ID[monM] ?? '';
  const sunMonthLabel = SHORT_MONTHS_ID[sunM] ?? '';

  const label =
    monM === sunM
      ? `${monD}–${sunD} ${monMonthLabel}`
      : `${monD} ${monMonthLabel}–${sunD} ${sunMonthLabel}`;

  const fullLabel =
    monY === sunY
      ? monM === sunM
        ? `${monD}–${sunD} ${monMonthLabel} ${sunY}`
        : `${monD} ${monMonthLabel} – ${sunD} ${sunMonthLabel} ${sunY}`
      : `${monD} ${monMonthLabel} ${monY} – ${sunD} ${sunMonthLabel} ${sunY}`;

  return { key, label, fullLabel };
}

export function isWinOutcome(outcome: PickOutcome): boolean {
  return outcome === 'WIN' || outcome === 'HALF_WIN';
}

export function isLoseOutcome(outcome: PickOutcome): boolean {
  return outcome === 'LOSE' || outcome === 'HALF_LOSE';
}

export function calcSingleUnitProfit(outcome: PickOutcome, decimalOdds: number): number {
  const safeOdds = Number.isFinite(decimalOdds) && decimalOdds > 1 ? decimalOdds : 1.9;
  if (outcome === 'WIN') return safeOdds - 1;
  if (outcome === 'HALF_WIN') return (safeOdds - 1) / 2;
  if (outcome === 'HALF_LOSE') return -0.5;
  if (outcome === 'LOSE') return -1;
  return 0;
}

export function mergeSinglePickSources(
  historyPicks: PickItem[],
  activePicks: PickItem[]
): PickItem[] {
  const seenIds = new Set<string>();
  const merged: PickItem[] = [];

  for (const p of historyPicks) {
    if (!p?.id || p.isSample || seenIds.has(p.id)) continue;
    seenIds.add(p.id);
    merged.push(p);
  }
  for (const p of activePicks) {
    if (!p?.id || p.isSample || seenIds.has(p.id)) continue;
    seenIds.add(p.id);
    merged.push(p);
  }
  return merged;
}

interface MutableBucket {
  key: string;
  label: string;
  fullLabel: string;
  winCount: number;
  loseCount: number;
  voidCount: number;
  pendingCount: number;
  totalCount: number;
  unitProfit: number;
  angineScoreSum: number;
  angineScoreCount: number;
}

function finalizeBuckets(buckets: Map<string, MutableBucket>): WinRatePeriodPoint[] {
  const sorted = Array.from(buckets.values())
    .filter((b) => b.winCount + b.loseCount > 0)
    .sort((a, b) => a.key.localeCompare(b.key));

  let runningWins = 0;
  let runningSettled = 0;

  return sorted.map((b) => {
    const settledCount = b.winCount + b.loseCount;
    runningWins += b.winCount;
    runningSettled += settledCount;

    const winRate =
      settledCount > 0 ? Number(((b.winCount / settledCount) * 100).toFixed(1)) : null;
    const cumulativeWinRate =
      runningSettled > 0 ? Number(((runningWins / runningSettled) * 100).toFixed(1)) : null;

    return {
      key: b.key,
      label: b.label,
      fullLabel: b.fullLabel,
      winCount: b.winCount,
      loseCount: b.loseCount,
      voidCount: b.voidCount,
      pendingCount: b.pendingCount,
      settledCount,
      totalCount: b.totalCount,
      winRate,
      cumulativeWinRate,
      unitProfit: Number(b.unitProfit.toFixed(2)),
      avgAngineScore:
        b.angineScoreCount > 0
          ? Number((b.angineScoreSum / b.angineScoreCount).toFixed(1))
          : null,
    };
  });
}

export function buildPickWinRateSeries(
  picks: PickItem[],
  granularity: ChartGranularity
): WinRatePeriodPoint[] {
  const buckets = new Map<string, MutableBucket>();

  for (const pick of picks) {
    if (pick.isSample) continue;
    const iso = extractIsoDate(pick.date, pick.createdAt);
    if (!iso) continue;

    const info = getBucketInfo(iso, granularity);
    let bucket = buckets.get(info.key);
    if (!bucket) {
      bucket = {
        key: info.key,
        label: info.label,
        fullLabel: info.fullLabel,
        winCount: 0,
        loseCount: 0,
        voidCount: 0,
        pendingCount: 0,
        totalCount: 0,
        unitProfit: 0,
        angineScoreSum: 0,
        angineScoreCount: 0,
      };
      buckets.set(info.key, bucket);
    }

    bucket.totalCount += 1;

    if (isWinOutcome(pick.outcome)) {
      bucket.winCount += 1;
      bucket.unitProfit += calcSingleUnitProfit(pick.outcome, pick.analysis.decimalOdds);
    } else if (isLoseOutcome(pick.outcome)) {
      bucket.loseCount += 1;
      bucket.unitProfit += calcSingleUnitProfit(pick.outcome, pick.analysis.decimalOdds);
    } else if (pick.outcome === 'VOID') {
      bucket.voidCount += 1;
    } else {
      bucket.pendingCount += 1;
    }

    if (
      typeof pick.analysis?.skorAngine === 'number' &&
      Number.isFinite(pick.analysis.skorAngine) &&
      (isWinOutcome(pick.outcome) || isLoseOutcome(pick.outcome))
    ) {
      bucket.angineScoreSum += pick.analysis.skorAngine;
      bucket.angineScoreCount += 1;
    }
  }

  return finalizeBuckets(buckets);
}

export function buildParlayWinRateSeries(
  parlays: ParlayTicket[],
  granularity: ChartGranularity
): WinRatePeriodPoint[] {
  const buckets = new Map<string, MutableBucket>();

  for (const ticket of parlays) {
    const legDates = ticket.legs
      .map((l) => extractIsoDate(l.date))
      .filter((x): x is string => Boolean(x))
      .sort();
    const iso = legDates[legDates.length - 1] ?? extractIsoDate(ticket.createdAt);
    if (!iso) continue;

    const info = getBucketInfo(iso, granularity);
    let bucket = buckets.get(info.key);
    if (!bucket) {
      bucket = {
        key: info.key,
        label: info.label,
        fullLabel: info.fullLabel,
        winCount: 0,
        loseCount: 0,
        voidCount: 0,
        pendingCount: 0,
        totalCount: 0,
        unitProfit: 0,
        angineScoreSum: 0,
        angineScoreCount: 0,
      };
      buckets.set(info.key, bucket);
    }

    bucket.totalCount += 1;

    if (isWinOutcome(ticket.overallOutcome)) {
      bucket.winCount += 1;
      const profit =
        ticket.actualReturnUnits !== null
          ? ticket.actualReturnUnits - ticket.stakeUnits
          : ticket.potentialReturnUnits - ticket.stakeUnits;
      bucket.unitProfit += profit;
    } else if (isLoseOutcome(ticket.overallOutcome)) {
      bucket.loseCount += 1;
      const profit =
        ticket.actualReturnUnits !== null
          ? ticket.actualReturnUnits - ticket.stakeUnits
          : -ticket.stakeUnits;
      bucket.unitProfit += profit;
    } else if (ticket.overallOutcome === 'VOID') {
      bucket.voidCount += 1;
    } else {
      bucket.pendingCount += 1;
    }
  }

  return finalizeBuckets(buckets);
}

export function buildAngineTierBreakdown(picks: PickItem[]): AngineTierBreakdown[] {
  const groups: Record<'STRONG' | 'MEDIUM' | 'OTHER', { wins: number; losses: number; profit: number }> = {
    STRONG: { wins: 0, losses: 0, profit: 0 },
    MEDIUM: { wins: 0, losses: 0, profit: 0 },
    OTHER: { wins: 0, losses: 0, profit: 0 },
  };

  for (const pick of picks) {
    if (pick.isSample) continue;
    if (!isWinOutcome(pick.outcome) && !isLoseOutcome(pick.outcome)) continue;

    const score = pick.analysis?.skorAngine;
    const band = pick.analysis?.angineBand;

    let key: 'STRONG' | 'MEDIUM' | 'OTHER' = 'OTHER';
    if (band === 'STRONG' || (typeof score === 'number' && score >= 5)) {
      key = 'STRONG';
    } else if (band === 'MEDIUM' || (typeof score === 'number' && score >= 2)) {
      key = 'MEDIUM';
    }

    if (isWinOutcome(pick.outcome)) groups[key].wins += 1;
    else groups[key].losses += 1;

    groups[key].profit += calcSingleUnitProfit(pick.outcome, pick.analysis.decimalOdds);
  }

  const definitions: { id: 'STRONG' | 'MEDIUM' | 'OTHER'; label: string }[] = [
    { id: 'STRONG', label: 'STRONG (Skor ≥ +5.0)' },
    { id: 'MEDIUM', label: 'MEDIUM (Skor +2.0–4.9)' },
    { id: 'OTHER', label: 'Manual / Skor < +2.0' },
  ];

  return definitions.map((def) => {
    const g = groups[def.id];
    const settled = g.wins + g.losses;
    return {
      id: def.id,
      label: def.label,
      settled,
      wins: g.wins,
      losses: g.losses,
      winRate: settled > 0 ? Number(((g.wins / settled) * 100).toFixed(1)) : 0,
      unitProfit: Number(g.profit.toFixed(2)),
    };
  });
}

export interface SegmentPerformanceRow {
  key: string;
  label: string;
  settledCount: number;
  wins: number;
  losses: number;
  voids: number;
  winRate: number;
  netUnitProfit: number;
  roiPct: number;
}

export interface PerformanceLabSummary {
  totalNonSample: number;
  pendingCount: number;
  settledTotalCount: number; // excludes PENDING (includes WIN, HALF_WIN, VOID, HALF_LOSE, LOSE)
  gradedCount: number; // excludes PENDING and VOID
  winCount: number;
  halfWinCount: number;
  voidCount: number;
  halfLoseCount: number;
  loseCount: number;
  winRatePct: number | null;
  totalStakeSettledUnits: number;
  netUnitProfit: number;
  roiPct: number | null;
  roiDefinition: string;
  clvSampleCount: number;
  avgClvPct: number | null;
  clvPositiveRatePct: number | null;
  clvDefinition: string;
  dateRangeLabel: string;
  byLeague: SegmentPerformanceRow[];
  byMarket: SegmentPerformanceRow[];
  byModelVersion: SegmentPerformanceRow[];
}

function accumulateSegment(
  map: Map<string, { label: string; settled: number; wins: number; losses: number; voids: number; profit: number }>,
  key: string,
  label: string,
  outcome: PickOutcome,
  decimalOdds: number
) {
  let entry = map.get(key);
  if (!entry) {
    entry = { label, settled: 0, wins: 0, losses: 0, voids: 0, profit: 0 };
    map.set(key, entry);
  }
  entry.settled += 1;
  if (isWinOutcome(outcome)) entry.wins += 1;
  else if (isLoseOutcome(outcome)) entry.losses += 1;
  else if (outcome === 'VOID') entry.voids += 1;
  entry.profit += calcSingleUnitProfit(outcome, decimalOdds);
}

function finalizeSegmentMap(
  map: Map<string, { label: string; settled: number; wins: number; losses: number; voids: number; profit: number }>
): SegmentPerformanceRow[] {
  return Array.from(map.entries())
    .map(([key, v]) => {
      const graded = v.wins + v.losses;
      return {
        key,
        label: v.label,
        settledCount: v.settled,
        wins: v.wins,
        losses: v.losses,
        voids: v.voids,
        winRate: graded > 0 ? Number(((v.wins / graded) * 100).toFixed(1)) : 0,
        netUnitProfit: Number(v.profit.toFixed(2)),
        roiPct: v.settled > 0 ? Number(((v.profit / v.settled) * 100).toFixed(1)) : 0,
      };
    })
    .sort((a, b) => b.settledCount - a.settledCount || b.netUnitProfit - a.netUnitProfit);
}

export function buildPerformanceLabSummary(picks: PickItem[]): PerformanceLabSummary {
  const nonSample = picks.filter((p) => !p.isSample);
  let pendingCount = 0;
  let winCount = 0;
  let halfWinCount = 0;
  let voidCount = 0;
  let halfLoseCount = 0;
  let loseCount = 0;
  let netUnitProfit = 0;

  let clvSampleCount = 0;
  let clvSumPct = 0;
  let clvPositiveCount = 0;
  const dates: string[] = [];

  const leagueMap = new Map<string, { label: string; settled: number; wins: number; losses: number; voids: number; profit: number }>();
  const marketMap = new Map<string, { label: string; settled: number; wins: number; losses: number; voids: number; profit: number }>();
  const versionMap = new Map<string, { label: string; settled: number; wins: number; losses: number; voids: number; profit: number }>();

  for (const p of nonSample) {
    const iso = extractIsoDate(p.date, p.createdAt);
    if (iso) dates.push(iso);

    if (p.outcome === 'PENDING') {
      pendingCount += 1;
      continue;
    }

    if (p.outcome === 'WIN') winCount += 1;
    else if (p.outcome === 'HALF_WIN') halfWinCount += 1;
    else if (p.outcome === 'VOID') voidCount += 1;
    else if (p.outcome === 'HALF_LOSE') halfLoseCount += 1;
    else if (p.outcome === 'LOSE') loseCount += 1;

    const unitProfit = calcSingleUnitProfit(p.outcome, p.analysis.decimalOdds);
    netUnitProfit += unitProfit;

    const leagueName = (p.league || 'Lainnya').trim();
    accumulateSegment(leagueMap, leagueName, leagueName, p.outcome, p.analysis.decimalOdds);

    const mKey = p.analysis.market;
    accumulateSegment(
      marketMap,
      mKey,
      getMarketLabel(mKey as MarketChoice),
      p.outcome,
      p.analysis.decimalOdds
    );

    const modelVer = p.modelVersion || p.analysis.modelVersion || MODEL_VERSION;
    accumulateSegment(versionMap, modelVer, modelVer, p.outcome, p.analysis.decimalOdds);

    const pickOdds = Number(p.analysis.decimalOdds);
    const closingOddsRaw = Number(p.analysis.oddsTutup);
    if (
      Number.isFinite(pickOdds) &&
      pickOdds > 1 &&
      Number.isFinite(closingOddsRaw) &&
      closingOddsRaw > 1
    ) {
      const clvPct = ((pickOdds / closingOddsRaw) - 1) * 100;
      clvSampleCount += 1;
      clvSumPct += clvPct;
      if (clvPct > 0) clvPositiveCount += 1;
    }
  }

  const settledTotalCount = winCount + halfWinCount + voidCount + halfLoseCount + loseCount;
  const gradedCount = winCount + halfWinCount + halfLoseCount + loseCount;
  const winsAll = winCount + halfWinCount;

  const sortedDates = [...dates].sort();
  const dateRangeLabel =
    sortedDates.length === 0
      ? '-'
      : sortedDates[0] === sortedDates[sortedDates.length - 1]
        ? sortedDates[0]
        : `${sortedDates[0]} s.d. ${sortedDates[sortedDates.length - 1]}`;

  return {
    totalNonSample: nonSample.length,
    pendingCount,
    settledTotalCount,
    gradedCount,
    winCount,
    halfWinCount,
    voidCount,
    halfLoseCount,
    loseCount,
    winRatePct: gradedCount > 0 ? Number(((winsAll / gradedCount) * 100).toFixed(1)) : null,
    totalStakeSettledUnits: settledTotalCount,
    netUnitProfit: Number(netUnitProfit.toFixed(2)),
    roiPct:
      settledTotalCount > 0
        ? Number(((netUnitProfit / settledTotalCount) * 100).toFixed(1))
        : null,
    roiDefinition:
      'ROI = (Net Return Unit / Total Stake Settled) × 100% pada flat 1u per pick; seluruh pick Pending dikeluarkan.',
    clvSampleCount,
    avgClvPct: clvSampleCount > 0 ? Number((clvSumPct / clvSampleCount).toFixed(2)) : null,
    clvPositiveRatePct:
      clvSampleCount > 0 ? Number(((clvPositiveCount / clvSampleCount) * 100).toFixed(1)) : null,
    clvDefinition:
      'CLV = (Odds Saat Pick / Closing Line Tercatat − 1) × 100% pada pasar & bookmaker snapshot yang sama.',
    dateRangeLabel,
    byLeague: finalizeSegmentMap(leagueMap),
    byMarket: finalizeSegmentMap(marketMap),
    byModelVersion: finalizeSegmentMap(versionMap),
  };
}
