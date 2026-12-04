import {
  MODEL_VERSION,
  PROBABILITY_MODEL_VERSION,
  RULE_VERSION,
  type AngineAnalysis,
  type ConfidenceTier,
  type FixtureIntelData,
  type LeagueStandingsData,
  type MatchEventTrigger,
  type MatchItem,
  type OddsHistoryEntry,
  type OddsLineSnapshot,
  type StandingRow,
} from '../types/bola';
import {
  calculateAngineKesatuan,
  createDefaultFormulaInputs,
  createEmptyOutFlags,
  formatAngineReport,
  type AngineFormulaInputs,
  type RoleOutFlags,
  type TeamLast5Input,
} from './angineEngine';
import { findMatchingOddsHistory, teamsLikelySame } from './parsers';
import { computeProbabilityModel } from './probabilityEngine';
import { evaluateMarketAndRisk } from './marketRiskEngine';

const INITIAL_ODDS_KEY = 'bola_saudi_initial_odds_v1';

export type InitialOddsMemory = Record<
  string,
  {
    ahLine: number | null;
    home1x2: number | null;
    ahHomeOdds: number | null;
    ouLine: number | null;
    overOdds: number | null;
  }
>;

export function loadInitialOddsMemory(): InitialOddsMemory {
  try {
    const raw = localStorage.getItem(INITIAL_ODDS_KEY);
    return raw ? (JSON.parse(raw) as InitialOddsMemory) : {};
  } catch {
    return {};
  }
}

export function saveInitialOddsMemory(mem: InitialOddsMemory): void {
  try {
    localStorage.setItem(INITIAL_ODDS_KEY, JSON.stringify(mem));
  } catch {
    // ignore storage quota
  }
}

function getTeamStatsFromMatches(
  teamId: number | undefined,
  teamName: string,
  teamFullName: string | undefined,
  beforeDate: string,
  finishedRaw: any[]
): {
  last5: TeamLast5Input;
  homeStreakWins: number | null;
  awayNoWinStreak: number | null;
  homeAvgGoals: number | null;
  last5SampleCount: number;
  homeSampleCount: number;
  awaySampleCount: number;
} {
  const matchesForTeam = finishedRaw
    .filter((m) => {
      if (!m || typeof m !== 'object') return false;
      const utc = String(m.utcDate || '').slice(0, 10);
      if (beforeDate && utc && utc >= beforeDate) return false;
      const sh = m.score?.fullTime?.home;
      const sa = m.score?.fullTime?.away;
      if (typeof sh !== 'number' || typeof sa !== 'number') return false;

      const hId = m.homeTeam?.id;
      const aId = m.awayTeam?.id;
      if (teamId && (hId === teamId || aId === teamId)) return true;

      const hName = m.homeTeam?.shortName || m.homeTeam?.name || '';
      const aName = m.awayTeam?.shortName || m.awayTeam?.name || '';
      return (
        teamsLikelySame(teamName, hName) ||
        teamsLikelySame(teamName, aName) ||
        (teamFullName
          ? teamsLikelySame(teamFullName, hName) || teamsLikelySame(teamFullName, aName)
          : false)
      );
    })
    .sort((a, b) => String(b.utcDate || '').localeCompare(String(a.utcDate || '')));

  if (matchesForTeam.length === 0) {
    return {
      last5: {
        wins: null,
        draws: null,
        losses: null,
        goalsFor: null,
        goalsAgainst: null,
        conceded3PlusMatches: 0,
        matchesCount: 0,
      },
      homeStreakWins: null,
      awayNoWinStreak: null,
      homeAvgGoals: null,
      last5SampleCount: 0,
      homeSampleCount: 0,
      awaySampleCount: 0,
    };
  }

  const isHomeSide = (m: any): boolean => {
    if (teamId && m.homeTeam?.id === teamId) return true;
    if (teamId && m.awayTeam?.id === teamId) return false;
    const hName = m.homeTeam?.shortName || m.homeTeam?.name || '';
    return (
      teamsLikelySame(teamName, hName) ||
      (teamFullName ? teamsLikelySame(teamFullName, hName) : false)
    );
  };

  const recent5 = matchesForTeam.slice(0, 5);
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let goalsFor = 0;
  let goalsAgainst = 0;
  let conceded3PlusMatches = 0;

  for (const m of recent5) {
    const homeSide = isHomeSide(m);
    const gf = homeSide ? Number(m.score.fullTime.home) : Number(m.score.fullTime.away);
    const ga = homeSide ? Number(m.score.fullTime.away) : Number(m.score.fullTime.home);
    goalsFor += gf;
    goalsAgainst += ga;
    if (ga >= 3) conceded3PlusMatches += 1;
    if (gf > ga) wins += 1;
    else if (gf === ga) draws += 1;
    else losses += 1;
  }

  // Home consecutive wins (H) from last 5 home matches
  const homeOnly = matchesForTeam.filter((m) => isHomeSide(m)).slice(0, 5);
  let homeStreakWins = 0;
  let homeGoalsSum = 0;
  for (let i = 0; i < homeOnly.length; i += 1) {
    const m = homeOnly[i];
    const gf = Number(m.score.fullTime.home);
    homeGoalsSum += gf;
  }
  for (const m of homeOnly) {
    if (Number(m.score.fullTime.home) > Number(m.score.fullTime.away)) {
      homeStreakWins += 1;
    } else {
      break;
    }
  }

  // Away consecutive without win (A) from last 5 away matches
  const awayOnly = matchesForTeam.filter((m) => !isHomeSide(m)).slice(0, 5);
  let awayNoWinStreak = 0;
  for (const m of awayOnly) {
    if (Number(m.score.fullTime.away) <= Number(m.score.fullTime.home)) {
      awayNoWinStreak += 1;
    } else {
      break;
    }
  }

  return {
    last5: {
      wins,
      draws,
      losses,
      goalsFor,
      goalsAgainst,
      conceded3PlusMatches,
      matchesCount: recent5.length,
    },
    homeStreakWins: homeOnly.length > 0 ? homeStreakWins : null,
    awayNoWinStreak: awayOnly.length > 0 ? awayNoWinStreak : null,
    homeAvgGoals: homeOnly.length > 0 ? Number((homeGoalsSum / homeOnly.length).toFixed(2)) : null,
    last5SampleCount: recent5.length,
    homeSampleCount: homeOnly.length,
    awaySampleCount: awayOnly.length,
  };
}

function checkBusySchedule(
  match: MatchItem,
  recentRaw: any[]
): boolean {
  if (!match.date || recentRaw.length === 0) return false;
  const matchTs = new Date(`${match.date}T00:00:00Z`).getTime();
  if (Number.isNaN(matchTs)) return false;

  return recentRaw.some((r) => {
    const utc = String(r.utcDate || '').slice(0, 10);
    if (!utc || utc >= match.date) return false;
    const rTs = new Date(`${utc}T00:00:00Z`).getTime();
    const diffDays = (matchTs - rTs) / (1000 * 60 * 60 * 24);
    if (diffDays <= 0 || diffDays > 3.5) return false;

    const hId = r.homeTeam?.id;
    const aId = r.awayTeam?.id;
    const hName = r.homeTeam?.shortName || r.homeTeam?.name || '';
    const aName = r.awayTeam?.shortName || r.awayTeam?.name || '';

    const homePlayed =
      (match.homeTeamId && (hId === match.homeTeamId || aId === match.homeTeamId)) ||
      teamsLikelySame(match.home, hName) ||
      teamsLikelySame(match.home, aName);
    const awayPlayed =
      (match.awayTeamId && (hId === match.awayTeamId || aId === match.awayTeamId)) ||
      teamsLikelySame(match.away, hName) ||
      teamsLikelySame(match.away, aName);

    return homePlayed || awayPlayed;
  });
}

function findH2HNote(match: MatchItem, finishedRaw: any[]): string {
  const h2h = finishedRaw
    .filter((r) => {
      if (!r || typeof r !== 'object') return false;
      const sh = r.score?.fullTime?.home;
      const sa = r.score?.fullTime?.away;
      if (typeof sh !== 'number' || typeof sa !== 'number') return false;
      const hName = r.homeTeam?.shortName || r.homeTeam?.name || '';
      const aName = r.awayTeam?.shortName || r.awayTeam?.name || '';
      const sameOrder =
        (teamsLikelySame(match.home, hName) && teamsLikelySame(match.away, aName)) ||
        (match.homeTeamId && r.homeTeam?.id === match.homeTeamId && r.awayTeam?.id === match.awayTeamId);
      const revOrder =
        (teamsLikelySame(match.home, aName) && teamsLikelySame(match.away, hName)) ||
        (match.homeTeamId && r.homeTeam?.id === match.awayTeamId && r.awayTeam?.id === match.homeTeamId);
      return sameOrder || revOrder;
    })
    .sort((a, b) => String(b.utcDate || '').localeCompare(String(a.utcDate || '')))
    .slice(0, 3);

  if (h2h.length === 0) return '';
  return h2h
    .map((m) => `${m.homeTeam?.shortName || m.homeTeam?.name} ${m.score.fullTime.home}-${m.score.fullTime.away} ${m.awayTeam?.shortName || m.awayTeam?.name}`)
    .join(' · ');
}

function findStandingRow(
  match: MatchItem,
  side: 'home' | 'away',
  standingsByLeague?: Record<string, LeagueStandingsData>
): StandingRow | null {
  if (!standingsByLeague) return null;
  const code = (match.leagueCode || '').toUpperCase().trim();
  const table = code ? standingsByLeague[code] : undefined;
  const tablesToSearch = table ? [table] : Object.values(standingsByLeague);

  const teamId = side === 'home' ? match.homeTeamId : match.awayTeamId;
  const name = side === 'home' ? match.home : match.away;
  const fullName = side === 'home' ? match.homeFullName : match.awayFullName;

  for (const lg of tablesToSearch) {
    const found = lg.rows.find((r) => {
      if (teamId && r.teamId === teamId) return true;
      return (
        teamsLikelySame(name, r.shortName) ||
        teamsLikelySame(name, r.teamName) ||
        (fullName
          ? teamsLikelySame(fullName, r.shortName) || teamsLikelySame(fullName, r.teamName)
          : false)
      );
    });
    if (found) return found;
  }
  return null;
}

function deriveMotivasiFromStandings(
  homeStanding: StandingRow | null,
  awayStanding: StandingRow | null,
  totalTeams: number
): {
  tier: 'kejar_juara' | 'zona_eropa' | 'hindari_degradasi' | 'aman_santai' | 'unknown';
  note: string;
} {
  if (!homeStanding || !awayStanding) return { tier: 'unknown', note: '' };
  const hPos = homeStanding.position;
  const aPos = awayStanding.position;
  const relZone = Math.max(15, totalTeams - 2);

  if (hPos <= 2) {
    return {
      tier: 'kejar_juara',
      note: `${homeStanding.shortName} #${hPos} kejar juara/puncak`,
    };
  }
  if (hPos <= 6) {
    return {
      tier: 'zona_eropa',
      note: `${homeStanding.shortName} #${hPos} zona Eropa`,
    };
  }
  if (aPos >= relZone || hPos >= relZone) {
    return {
      tier: 'hindari_degradasi',
      note: `Zona merah degradasi (#${hPos} vs #${aPos})`,
    };
  }
  if (hPos >= 9 && hPos <= 14 && homeStanding.playedGames >= 28 && aPos >= 9 && aPos <= 14) {
    return {
      tier: 'aman_santai',
      note: `Papan tengah aman (#${hPos} vs #${aPos})`,
    };
  }
  return {
    tier: 'unknown',
    note: `Klasemen #${hPos} vs #${aPos} (selisih ${homeStanding.points - awayStanding.points} poin)`,
  };
}

function applyOddsToInputs(
  inputs: AngineFormulaInputs,
  odds: OddsLineSnapshot | null | undefined,
  initialSnapshot?: InitialOddsMemory[string],
  oddsHistory?: OddsHistoryEntry | null
): AngineFormulaInputs {
  if (!odds) return inputs;
  const openPt = oddsHistory?.opening;
  const latestPt = oddsHistory?.latest;

  const ahAwal = openPt?.ahLine ?? initialSnapshot?.ahLine ?? odds.ahLine;
  const ahKunci = latestPt?.ahLine ?? odds.ahLine;
  const homeAwal = openPt?.home1x2 ?? initialSnapshot?.home1x2 ?? odds.home1x2;
  const homeTutup = latestPt?.home1x2 ?? odds.home1x2;
  const oddsKunci =
    openPt?.ahHomeOdds ??
    openPt?.home1x2 ??
    initialSnapshot?.ahHomeOdds ??
    initialSnapshot?.home1x2 ??
    odds.ahHomeOdds ??
    odds.home1x2;
  const oddsTutup = latestPt?.ahHomeOdds ?? odds.ahHomeOdds ?? latestPt?.home1x2 ?? odds.home1x2;

  const refOpenOver = openPt?.overOdds ?? initialSnapshot?.overOdds;
  const refCurrOver = latestPt?.overOdds ?? odds.overOdds;
  let ouTrend = inputs.ouTrend;
  if (refOpenOver && refCurrOver) {
    if (refCurrOver <= refOpenOver - 0.05) ouTrend = 'naik';
    else if (refCurrOver >= refOpenOver + 0.08) ouTrend = 'turun';
    else ouTrend = 'stabil';
  }

  let autoAnomali = inputs.anomaliTurun020;
  if (!inputs.lineupChecked1Jam) {
    if (oddsHistory?.anomaliDrop1h) {
      autoAnomali = true;
    } else if (oddsKunci != null && oddsTutup != null && oddsKunci - oddsTutup >= 0.2) {
      autoAnomali = true;
    }
  }

  return {
    ...inputs,
    ahAwal: ahAwal != null ? String(ahAwal) : inputs.ahAwal,
    ahKunci: ahKunci != null ? String(ahKunci) : inputs.ahKunci,
    oddsHomeAwal: homeAwal != null ? homeAwal.toFixed(2) : inputs.oddsHomeAwal,
    oddsHomeTutup: homeTutup != null ? homeTutup.toFixed(2) : inputs.oddsHomeTutup,
    oddsDraw1x2: odds.draw1x2 != null ? odds.draw1x2.toFixed(2) : inputs.oddsDraw1x2,
    oddsAway1x2: odds.away1x2 != null ? odds.away1x2.toFixed(2) : inputs.oddsAway1x2,
    ouLine: odds.ouLine != null ? String(odds.ouLine) : inputs.ouLine,
    ouTrend,
    oddsKunci: oddsKunci != null ? oddsKunci.toFixed(2) : inputs.oddsKunci,
    oddsTutup: oddsTutup != null ? oddsTutup.toFixed(2) : inputs.oddsTutup,
    anomaliTurun020: autoAnomali,
    pompaNote: oddsHistory?.anomaliDrop1h && oddsHistory.dropDetail
      ? `Drop 1j: ${oddsHistory.dropDetail}`
      : inputs.pompaNote,
    market: odds.ahHomeOdds ? 'AH_HOME' : '1X2_HOME',
    marketLine: odds.ahLine != null ? String(odds.ahLine) : inputs.marketLine,
    decimalOdds: Number((odds.ahHomeOdds || odds.home1x2 || odds.overOdds || inputs.decimalOdds).toFixed(2)),
  };
}

export function applyFixtureIntelToInputs(
  inputs: AngineFormulaInputs,
  intel: FixtureIntelData | null | undefined
): AngineFormulaInputs {
  if (!intel) return inputs;

  const outHomeFlags: RoleOutFlags = createEmptyOutFlags();
  const outAwayFlags: RoleOutFlags = createEmptyOutFlags();
  const homeOutNames: string[] = [];
  const awayOutNames: string[] = [];

  for (const inj of intel.injuries || []) {
    const flags = inj.side === 'home' ? outHomeFlags : outAwayFlags;
    const names = inj.side === 'home' ? homeOutNames : awayOutNames;
    names.push(`${inj.playerName} (${inj.reason})`);
    if (flags[inj.role]) {
      flags.cadanganCount += 1;
    } else {
      flags[inj.role] = true;
    }
  }

  const lineupNotes: string[] = [];
  if (intel.homeLineup) {
    lineupNotes.push(`Home ${intel.homeLineup.formation} (${intel.homeLineup.starters.length} XI)`);
  }
  if (intel.awayLineup) {
    lineupNotes.push(`Away ${intel.awayLineup.formation} (${intel.awayLineup.starters.length} XI)`);
  }

  let cornerKartuNote = inputs.cornerKartuNote;
  let xgDiff = inputs.xgDiff;
  let tengahWingerTajam = inputs.tengahWingerTajam;

  if (intel.statsSummary) {
    const st = intel.statsSummary;
    const parts: string[] = [];
    if (st.homeAvgCorners != null && st.awayAvgCorners != null) {
      parts.push(`Corner rata: H ${st.homeAvgCorners} vs A ${st.awayAvgCorners}`);
    }
    if (st.homeAvgCards != null && st.awayAvgCards != null) {
      parts.push(`Kartu rata: H ${st.homeAvgCards} vs A ${st.awayAvgCards}`);
    }
    if (st.homeAvgShotsOnGoal != null && st.awayAvgShotsOnGoal != null) {
      parts.push(`SOT rata: H ${st.homeAvgShotsOnGoal} vs A ${st.awayAvgShotsOnGoal}`);
      if (st.homeAvgShotsOnGoal >= 4.8 || (st.homeAvgShotsOnGoal >= 4 && st.awayAvgShotsOnGoal >= 4)) {
        tengahWingerTajam = true;
      }
    }
    if (parts.length > 0) cornerKartuNote = parts.join(' · ');
    if (st.xgDiff != null) {
      xgDiff = `${st.xgDiff >= 0 ? '+' : ''}${st.xgDiff.toFixed(2)}`;
    }
  }

  const hasOfficialLineupOrInjuries = intel.lineupAvailable || (intel.injuries?.length ?? 0) > 0;

  return {
    ...inputs,
    lineupChecked1Jam: hasOfficialLineupOrInjuries ? true : inputs.lineupChecked1Jam,
    outHome: homeOutNames.length > 0 ? outHomeFlags : inputs.outHome,
    outAway: awayOutNames.length > 0 ? outAwayFlags : inputs.outAway,
    selectedOutPlayersHome:
      homeOutNames.length > 0 ? homeOutNames : inputs.selectedOutPlayersHome,
    selectedOutPlayersAway:
      awayOutNames.length > 0 ? awayOutNames : inputs.selectedOutPlayersAway,
    lineupNote: lineupNotes.length > 0 ? lineupNotes.join(' · ') : inputs.lineupNote,
    h2hNote: intel.h2hSummary || inputs.h2hNote,
    cornerKartuNote,
    xgDiff,
    tengahWingerTajam,
  };
}

export interface EnrichRunStats {
  total: number;
  recalculatedCount: number;
  reusedCount: number;
  triggers: Record<string, number>;
}

export interface MatchDataStatusBadges {
  freshnessLabel: 'Fresh' | 'Stale' | 'Unknown';
  lineupLabel: 'XI Rilis' | 'Lineup Pending';
  oddsChanged: boolean;
  lifecycleLabel: 'FT Verified' | 'Locked' | 'Analysis Updated' | 'Cached';
}

export function isMatchFinishedStatus(status: string | undefined): boolean {
  const s = String(status || '').toUpperCase();
  return s === 'FINISHED' || s === 'FT' || s === 'AET' || s === 'PEN';
}

export function isMatchLiveOrStarted(match: MatchItem, nowMs: number = Date.now()): boolean {
  const s = String(match.status || '').toUpperCase();
  if (s === 'IN_PLAY' || s === 'LIVE' || s === 'PAUSED' || s === 'HALFTIME') return true;
  if (match.utcDate) {
    const ko = Date.parse(match.utcDate);
    if (!Number.isNaN(ko) && nowMs >= ko) return true;
  }
  return false;
}

export function getMatchDataStatuses(match: MatchItem, nowMs: number = Date.now()): MatchDataStatusBadges {
  const oddsFresh = match.oddsProvenance?.freshnessStatus;
  const matchFresh = match.provenance?.freshnessStatus;
  const freshnessLabel: 'Fresh' | 'Stale' | 'Unknown' =
    oddsFresh === 'stale' || matchFresh === 'stale'
      ? 'Stale'
      : oddsFresh === 'fresh' || matchFresh === 'fresh'
        ? 'Fresh'
        : 'Unknown';

  const lineupLabel: 'XI Rilis' | 'Lineup Pending' =
    match.intel?.lineupAvailable || match.autoInputs?.lineupChecked1Jam
      ? 'XI Rilis'
      : 'Lineup Pending';

  const open = match.oddsHistory?.opening;
  const latest = match.oddsHistory?.latest;
  const oddsChanged = Boolean(
    open &&
      latest &&
      ((open.home1x2 !== null && latest.home1x2 !== null && open.home1x2 !== latest.home1x2) ||
        (open.ahHomeOdds !== null && latest.ahHomeOdds !== null && open.ahHomeOdds !== latest.ahHomeOdds) ||
        (open.ahLine !== null && latest.ahLine !== null && open.ahLine !== latest.ahLine))
  );

  const isFtVerified =
    isMatchFinishedStatus(match.status) &&
    match.scoreHome !== null &&
    match.scoreAway !== null;

  const lifecycleLabel: 'FT Verified' | 'Locked' | 'Analysis Updated' | 'Cached' = isFtVerified
    ? 'FT Verified'
    : isMatchLiveOrStarted(match, nowMs)
      ? 'Locked'
      : match.lastEventTrigger === 'unchanged_cached'
        ? 'Cached'
        : 'Analysis Updated';

  return {
    freshnessLabel,
    lineupLabel,
    oddsChanged,
    lifecycleLabel,
  };
}

export function buildMatchInputFingerprint(
  m: MatchItem,
  inputs: AngineFormulaInputs,
  homeStanding: StandingRow | null,
  awayStanding: StandingRow | null
): string {
  return JSON.stringify({
    v: `${MODEL_VERSION}|${PROBABILITY_MODEL_VERSION}|${RULE_VERSION}`,
    status: m.status,
    sh: m.scoreHome,
    sa: m.scoreAway,
    odds: m.odds
      ? [
          m.odds.home1x2 ?? null,
          m.odds.draw1x2 ?? null,
          m.odds.away1x2 ?? null,
          m.odds.ahLine ?? null,
          m.odds.ahHomeOdds ?? null,
          m.odds.ahAwayOdds ?? null,
          m.odds.ouLine ?? null,
          m.odds.overOdds ?? null,
          m.odds.underOdds ?? null,
        ]
      : null,
    oddsFresh: m.oddsProvenance?.freshnessStatus ?? 'unknown',
    anomali: Boolean(m.oddsHistory?.anomaliDrop1h),
    drop1h: m.oddsHistory?.dropAmount1h ?? 0,
    intelAt: m.intel?.fetchedAt ?? null,
    lineupOk: Boolean(m.intel?.lineupAvailable),
    injLen: m.intel?.injuries?.length ?? 0,
    st: [
      homeStanding?.position ?? null,
      homeStanding?.points ?? null,
      homeStanding?.goalsFor ?? null,
      homeStanding?.goalsAgainst ?? null,
      awayStanding?.position ?? null,
      awayStanding?.points ?? null,
      awayStanding?.goalsFor ?? null,
      awayStanding?.goalsAgainst ?? null,
    ],
    h5: inputs.homeLast5,
    a5: inputs.awayLast5,
    hs: inputs.homeStreakWins,
    as: inputs.awayNoWinStreak,
    padat: inputs.jadwalPadat,
    market: inputs.market,
    line: inputs.marketLine,
    dec: inputs.decimalOdds,
    outH: inputs.outHome,
    outA: inputs.outAway,
    xMan: inputs.xBursaManual,
    lineup1j: inputs.lineupChecked1Jam,
    rot4: inputs.rotasi4Plus,
    xg: inputs.xgDiff,
  });
}

function classifyEventTrigger(
  prevMatch: MatchItem,
  nextMatch: MatchItem,
  nextFingerprint: string
): MatchEventTrigger {
  if (!prevMatch.changeFingerprint) return 'new_fixture';
  if (
    prevMatch.changeFingerprint === nextFingerprint &&
    prevMatch.autoResult &&
    prevMatch.probabilityModel &&
    prevMatch.riskReport
  ) {
    return 'unchanged_cached';
  }
  if (
    isMatchFinishedStatus(nextMatch.status) &&
    nextMatch.scoreHome !== null &&
    nextMatch.scoreAway !== null &&
    (!isMatchFinishedStatus(prevMatch.status) ||
      prevMatch.scoreHome !== nextMatch.scoreHome ||
      prevMatch.scoreAway !== nextMatch.scoreAway)
  ) {
    return 'ft_verified';
  }
  if (isMatchLiveOrStarted(nextMatch) && !isMatchLiveOrStarted(prevMatch)) {
    return 'kickoff_locked';
  }
  if (
    nextMatch.intel?.fetchedAt !== prevMatch.intel?.fetchedAt ||
    (nextMatch.intel?.lineupAvailable && !prevMatch.intel?.lineupAvailable)
  ) {
    return 'lineup_announced';
  }
  const prevOddsStr = prevMatch.odds
    ? `${prevMatch.odds.home1x2}|${prevMatch.odds.ahLine}|${prevMatch.odds.ahHomeOdds}|${prevMatch.odds.overOdds}`
    : '';
  const nextOddsStr = nextMatch.odds
    ? `${nextMatch.odds.home1x2}|${nextMatch.odds.ahLine}|${nextMatch.odds.ahHomeOdds}|${nextMatch.odds.overOdds}`
    : '';
  if (prevOddsStr !== nextOddsStr) {
    return 'odds_changed';
  }
  return 'stats_updated';
}

export function enrichMatchesWithAutoAngine(
  matches: MatchItem[],
  finishedRaw: any[],
  recentRaw: any[],
  standingsByLeague?: Record<string, LeagueStandingsData>,
  oddsHistoryMap?: Record<string, OddsHistoryEntry> | null
): MatchItem[] {
  return enrichMatchesWithAutoAngineWithStats(
    matches,
    finishedRaw,
    recentRaw,
    standingsByLeague,
    oddsHistoryMap
  ).matches;
}

export function enrichMatchesWithAutoAngineWithStats(
  matches: MatchItem[],
  finishedRaw: any[],
  recentRaw: any[],
  standingsByLeague?: Record<string, LeagueStandingsData>,
  oddsHistoryMap?: Record<string, OddsHistoryEntry> | null
): { matches: MatchItem[]; stats: EnrichRunStats } {
  const initialMemory = loadInitialOddsMemory();
  let memoryUpdated = false;
  let recalculatedCount = 0;
  let reusedCount = 0;
  const triggers: Record<string, number> = {};

  const enriched: MatchItem[] = matches.map((m): MatchItem => {
    if (m.odds) {
      if (!initialMemory[m.id]) {
        initialMemory[m.id] = {
          ahLine: m.odds.ahLine ?? null,
          home1x2: m.odds.home1x2 ?? null,
          ahHomeOdds: m.odds.ahHomeOdds ?? null,
          ouLine: m.odds.ouLine ?? null,
          overOdds: m.odds.overOdds ?? null,
        };
        memoryUpdated = true;
      }
    }

    const baseInputs = m.autoInputs
      ? { ...m.autoInputs }
      : createDefaultFormulaInputs(m);

    const homeStats = getTeamStatsFromMatches(
      m.homeTeamId,
      m.home,
      m.homeFullName,
      m.date,
      finishedRaw
    );
    const awayStats = getTeamStatsFromMatches(
      m.awayTeamId,
      m.away,
      m.awayFullName,
      m.date,
      finishedRaw
    );

    const hasHomeStats = homeStats.last5.wins !== null;
    const hasAwayStats = awayStats.last5.wins !== null;

    let homeStyle = baseInputs.homeStyle;
    if (homeStats.homeAvgGoals !== null && homeStats.homeStreakWins !== null) {
      if (homeStats.homeAvgGoals >= 1.6 && homeStats.homeStreakWins >= 2) homeStyle = 'tajam';
      else if (homeStats.homeAvgGoals <= 0.8 && homeStats.homeStreakWins === 0) homeStyle = 'tumpul';
    }

    const homeStanding = findStandingRow(m, 'home', standingsByLeague) ?? m.homeStanding ?? null;
    const awayStanding = findStandingRow(m, 'away', standingsByLeague) ?? m.awayStanding ?? null;
    const leagueRowsCount =
      (m.leagueCode && standingsByLeague?.[m.leagueCode]?.rows.length) || 20;
    const motivasi = deriveMotivasiFromStandings(homeStanding, awayStanding, leagueRowsCount);

    const matchedOddsHist = findMatchingOddsHistory(m, oddsHistoryMap) ?? m.oddsHistory ?? null;

    let mergedInputs: AngineFormulaInputs = {
      ...baseInputs,
      homeStreakWins: hasHomeStats ? homeStats.homeStreakWins : baseInputs.homeStreakWins,
      awayNoWinStreak: hasAwayStats ? awayStats.awayNoWinStreak : baseInputs.awayNoWinStreak,
      homeStyle,
      homeRank: homeStanding?.position ?? baseInputs.homeRank ?? null,
      awayRank: awayStanding?.position ?? baseInputs.awayRank ?? null,
      homePoints: homeStanding?.points ?? baseInputs.homePoints ?? null,
      awayPoints: awayStanding?.points ?? baseInputs.awayPoints ?? null,
      homeGD: homeStanding?.goalDifference ?? baseInputs.homeGD ?? null,
      awayGD: awayStanding?.goalDifference ?? baseInputs.awayGD ?? null,
      motivasiTier: motivasi.tier !== 'unknown' ? motivasi.tier : baseInputs.motivasiTier || 'unknown',
      motivasiNote: motivasi.note || baseInputs.motivasiNote,
      homeLast5: hasHomeStats ? homeStats.last5 : baseInputs.homeLast5,
      awayLast5: hasAwayStats ? awayStats.last5 : baseInputs.awayLast5,
      jadwalPadat: checkBusySchedule(m, recentRaw) || baseInputs.jadwalPadat,
      h2hNote: findH2HNote(m, finishedRaw) || baseInputs.h2hNote,
    };

    mergedInputs = applyOddsToInputs(
      mergedInputs,
      m.odds,
      initialMemory[m.id],
      matchedOddsHist
    );

    if (m.intel) {
      mergedInputs = applyFixtureIntelToInputs(mergedInputs, m.intel);
    }

    const candidateMatchForTrigger: MatchItem = {
      ...m,
      homeStanding,
      awayStanding,
      oddsHistory: matchedOddsHist,
      statsSampleSize: {
        homeLast5: homeStats.last5SampleCount,
        awayLast5: awayStats.last5SampleCount,
        homeOnly: homeStats.homeSampleCount,
        awayOnly: awayStats.awaySampleCount,
      },
      autoInputs: mergedInputs,
    };

    const nextFingerprint = buildMatchInputFingerprint(
      candidateMatchForTrigger,
      mergedInputs,
      homeStanding,
      awayStanding
    );
    const trigger = classifyEventTrigger(m, candidateMatchForTrigger, nextFingerprint);
    triggers[trigger] = (triggers[trigger] || 0) + 1;

    if (
      trigger === 'unchanged_cached' &&
      m.autoResult &&
      m.probabilityModel &&
      m.riskReport
    ) {
      reusedCount += 1;
      return {
        ...candidateMatchForTrigger,
        autoResult: m.autoResult,
        probabilityModel: m.probabilityModel,
        riskReport: m.riskReport,
        changeFingerprint: nextFingerprint,
        lastEventTrigger: 'unchanged_cached',
        lastEvaluatedAt: m.lastEvaluatedAt || new Date().toISOString(),
      };
    }

    recalculatedCount += 1;
    const autoResult = calculateAngineKesatuan(m, mergedInputs);

    const recMarket = autoResult.recommendedMarket;
    let recOdds = mergedInputs.decimalOdds;
    let recLine = mergedInputs.marketLine;
    if (recMarket === 'OVER' && m.odds?.overOdds) {
      recOdds = m.odds.overOdds;
      recLine = m.odds.ouLine != null ? String(m.odds.ouLine) : mergedInputs.ouLine;
    } else if (recMarket === 'UNDER' && m.odds?.underOdds) {
      recOdds = m.odds.underOdds;
      recLine = m.odds.ouLine != null ? String(m.odds.ouLine) : mergedInputs.ouLine;
    } else if (recMarket === 'AH_AWAY' && m.odds?.ahAwayOdds) {
      recOdds = m.odds.ahAwayOdds;
      recLine = m.odds.ahLine != null ? String(-m.odds.ahLine) : mergedInputs.marketLine;
    }

    const enrichedMatchBase: MatchItem = {
      ...candidateMatchForTrigger,
      autoResult,
    };

    const probabilityModel = computeProbabilityModel(
      enrichedMatchBase,
      mergedInputs,
      {
        market: recMarket,
        line: recLine,
        decimalOdds: Number((recOdds || 0).toFixed(2)),
      }
    );

    const riskReport = evaluateMarketAndRisk(
      enrichedMatchBase,
      mergedInputs,
      autoResult,
      probabilityModel
    );

    const reconciledAutoResult = {
      ...autoResult,
      decision: riskReport.finalDecision,
      gantiSuggestion: riskReport.decisionReason,
      recommendedMarket:
        riskReport.finalDecision === 'GANTI' &&
        riskReport.bestAlternative &&
        probabilityModel.selectedMarketEval?.expectedValue != null &&
        probabilityModel.selectedMarketEval.expectedValue < -0.04
          ? riskReport.bestAlternative.market
          : autoResult.recommendedMarket,
    };

    return {
      ...enrichedMatchBase,
      autoResult: reconciledAutoResult,
      probabilityModel,
      riskReport,
      changeFingerprint: nextFingerprint,
      lastEventTrigger: trigger,
      lastEvaluatedAt: new Date().toISOString(),
    };
  });

  if (memoryUpdated) {
    saveInitialOddsMemory(initialMemory);
  }

  return {
    matches: enriched,
    stats: {
      total: enriched.length,
      recalculatedCount,
      reusedCount,
      triggers,
    },
  };
}

export function buildAutoAngineAnalysis(match: MatchItem): AngineAnalysis | null {
  const ar = match.autoResult;
  const ai = match.autoInputs;
  if (!ar || !ai) return null;

  const market = ar.recommendedMarket;
  let decimalOdds = ai.decimalOdds;
  let line = ai.marketLine;
  if (market === 'OVER' && match.odds?.overOdds) {
    decimalOdds = match.odds.overOdds;
    line = match.odds.ouLine != null ? String(match.odds.ouLine) : ai.ouLine;
  } else if (market === 'UNDER' && match.odds?.underOdds) {
    decimalOdds = match.odds.underOdds;
    line = match.odds.ouLine != null ? String(match.odds.ouLine) : ai.ouLine;
  } else if (market === 'AH_AWAY' && match.odds?.ahAwayOdds) {
    decimalOdds = match.odds.ahAwayOdds;
    line = match.odds.ahLine != null ? String(-match.odds.ahLine) : ai.marketLine;
  }

  const confidence: ConfidenceTier =
    ar.band === 'STRONG' && ar.decision === 'GAS'
      ? 'UTAMA'
      : ar.band === 'MEDIUM' || ar.decision === 'GANTI'
        ? 'PENDUKUNG'
        : 'PANTAU';

  const syncedInputs: AngineFormulaInputs = {
    ...ai,
    market,
    marketLine: line,
    decimalOdds: Number((decimalOdds || 1.9).toFixed(2)),
  };

  const outHomeNames = ai.selectedOutPlayersHome?.length
    ? ai.selectedOutPlayersHome.join(', ')
    : ai.lineupChecked1Jam
      ? 'Tidak ada OUT utama'
      : 'Belum dicek (Cek 1j sebelum KO)';
  const outAwayNames = ai.selectedOutPlayersAway?.length
    ? ai.selectedOutPlayersAway.join(', ')
    : ai.lineupChecked1Jam
      ? 'Tidak ada OUT utama'
      : 'Belum dicek (Cek 1j sebelum KO)';

  const probabilityModel = computeProbabilityModel(match, syncedInputs, {
    market,
    line,
    decimalOdds: syncedInputs.decimalOdds,
  });

  const riskReport = evaluateMarketAndRisk(match, syncedInputs, ar, probabilityModel);

  const resolvedConfidence: ConfidenceTier =
    riskReport.finalDecision === 'NO BET' || riskReport.finalDecision === 'SKIP'
      ? 'PANTAU'
      : riskReport.confidenceLabel;

  return {
    lineupHomeNote: ai.lineupChecked1Jam
      ? ai.lineupNote || 'Lineup sudah dicek (H-1j)'
      : 'Belum cek lineup 1j sebelum KO (Kuning)',
    lineupAwayNote: ai.rotasi4Plus ? 'Rotasi 4+ pemain' : '',
    playersOutHome: outHomeNames,
    playersOutAway: outAwayNames,
    homeStreakNote:
      ai.homeStreakWins !== null
        ? `H=${ai.homeStreakWins} (${ar.homeStreakScore >= 0 ? '+' : ''}${ar.homeStreakScore})`
        : '',
    xBursa: ar.xBursaDetected,
    pompaNote:
      ar.pompaPct !== null
        ? `Pompa ${ar.pompaPct > 0 ? '+' : ''}${ar.pompaPct}%`
        : ai.pompaNote,
    kamarGol:
      ar.proyeksiGol !== null
        ? `Proyeksi ${ar.proyeksiGol} gol · ${ar.ouRecommendation}`
        : ai.kamarGol,
    oddsKunci: ai.oddsKunci,
    oddsTutup: ai.oddsTutup,
    market,
    marketLine: line,
    decimalOdds: Number((decimalOdds || 1.9).toFixed(2)),
    confidence: resolvedConfidence || confidence,
    alasan:
      riskReport.finalDecision === 'NO BET' ? riskReport.decisionReason : ar.alasan1Kalimat,
    skorAngine: ar.skorAngine,
    angineBand: ar.band,
    angineDecision: riskReport.finalDecision,
    predictedScore: ar.predictedScore,
    proyeksiGol: ar.proyeksiGol,
    selisihOut: ar.selisihOut,
    pompaPct: ar.pompaPct,
    reportText: formatAngineReport(match, syncedInputs, ar),
    modelVersion: MODEL_VERSION,
    ruleVersion: RULE_VERSION,
    analyzedAt: new Date().toISOString(),
    probabilityModel,
    riskReport,
  };
}
