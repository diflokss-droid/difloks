import type {
  AngineCalculationResult,
  AngineFormulaInputs,
} from '../utils/angineEngine';

export const MODEL_VERSION = 'angine-v4.2-heuristic';
export const RULE_VERSION = 'angine-rules-v4.4-risk';
export const PROBABILITY_MODEL_VERSION = 'poisson-dc-v1.0';

export type FootballProvider = 'football-data' | 'api-football';

export type FreshnessStatus = 'fresh' | 'stale' | 'unknown';

export type ValidationStatus = 'valid' | 'partial' | 'rejected' | 'unverified';

export interface DataProvenance {
  sourceName: string;
  fetchedAt: string;
  eventTime?: string;
  freshnessStatus: FreshnessStatus;
  validationStatus: ValidationStatus;
  coverage?: string;
  detail?: string;
}

export type XBursaType = 'belum' | 'ngepur' | 'nahan' | 'jebak';

export type MarketChoice =
  | '1X2_HOME'
  | '1X2_DRAW'
  | '1X2_AWAY'
  | 'DC_1X'
  | 'DC_X2'
  | 'DC_12'
  | 'DNB_HOME'
  | 'DNB_AWAY'
  | 'AH_HOME'
  | 'AH_AWAY'
  | 'OVER'
  | 'UNDER'
  | 'BTTS_YES'
  | 'BTTS_NO'
  | 'TEAM_HOME_O15'
  | 'TEAM_AWAY_O15';

export type PickOutcome =
  | 'PENDING'
  | 'WIN'
  | 'HALF_WIN'
  | 'VOID'
  | 'HALF_LOSE'
  | 'LOSE';

export type ConfidenceTier = 'UTAMA' | 'PENDUKUNG' | 'PANTAU';

export interface OddsLineSnapshot {
  eventId?: string;
  bookmaker: string;
  bookmakerKey?: string;
  lastUpdate?: string;
  fetchedAt?: string;
  home1x2?: number | null;
  draw1x2?: number | null;
  away1x2?: number | null;
  ahLine?: number | null;
  ahHomeOdds?: number | null;
  ahAwayOdds?: number | null;
  ouLine?: number | null;
  overOdds?: number | null;
  underOdds?: number | null;
  rawBookmakersCount?: number;
}

export interface OddsTimelinePoint {
  capturedAt: string;
  bookmaker: string;
  bookmakerKey?: string;
  sourceUpdatedAt?: string;
  home1x2: number | null;
  draw1x2: number | null;
  away1x2: number | null;
  ahLine: number | null;
  ahHomeOdds: number | null;
  ahAwayOdds: number | null;
  ouLine: number | null;
  overOdds: number | null;
  underOdds: number | null;
}

export interface OddsHistoryEntry {
  key: string;
  eventId: string;
  sportKey: string;
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  opening: OddsTimelinePoint;
  latest: OddsTimelinePoint;
  snapshots: OddsTimelinePoint[];
  anomaliDrop1h?: boolean;
  dropAmount1h?: number;
  dropDetail?: string;
}

export interface OfficialLineupTeam {
  teamName: string;
  formation: string;
  coach: string;
  starters: { id?: number; name: string; pos: string; number?: number }[];
  substitutes: { id?: number; name: string; pos: string; number?: number }[];
}

export interface OfficialInjuryItem {
  side: 'home' | 'away';
  teamName: string;
  playerName: string;
  reason: string;
  type: string;
  role: 'gkUtama' | 'bekTengahPilar' | 'bekSayapUtama' | 'gelandangKunci' | 'strikerTopSkor' | 'wingerUtama';
}

export interface FixtureIntelData {
  fixtureId: number;
  fetchedAt: string;
  sourcesUsed?: string[];
  hasXgData?: boolean;
  lineupAvailable: boolean;
  homeLineup?: OfficialLineupTeam | null;
  awayLineup?: OfficialLineupTeam | null;
  injuries: OfficialInjuryItem[];
  h2hSummary: string;
  statsSummary?: {
    homeAvgCorners: number | null;
    awayAvgCorners: number | null;
    homeAvgCards: number | null;
    awayAvgCards: number | null;
    homeAvgShotsOnGoal: number | null;
    awayAvgShotsOnGoal: number | null;
    xgDiff: number | null;
  } | null;
}

export interface StandingRow {
  position: number;
  teamId?: number;
  teamName: string;
  shortName: string;
  tla?: string;
  playedGames: number;
  won: number;
  draw: number;
  lost: number;
  points: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  form?: string;
}

export interface LeagueStandingsData {
  leagueCode: string;
  leagueName: string;
  seasonLabel?: string;
  updatedAt: string;
  rows: StandingRow[];
}

export interface SquadPlayer {
  id: number;
  name: string;
  position: string;
  nationality?: string;
}

export interface TeamSquadInfo {
  id: number;
  name: string;
  shortName: string;
  tla?: string;
  venue?: string;
  coach?: string;
  squad: SquadPlayer[];
}

export interface ProbabilityTriple {
  home: number;
  draw: number;
  away: number;
}

export interface ProbabilityMarketEval {
  market: MarketChoice;
  line: string;
  winProb: number;
  pushProb: number;
  lossProb: number;
  fairOdds: number | null;
  rawImpliedProb: number | null;
  deviggedMarketProb: number | null;
  devigMethod: string | null;
  expectedValue: number | null;
  probRangeLow: number;
  probRangeHigh: number;
}

export interface ProbabilityModelOutput {
  modelVersion: string;
  computedAt: string;
  status: 'ready' | 'partial' | 'unavailable';
  unavailableReason?: string;
  sampleQuality: 'sufficient' | 'partial' | 'thin' | 'none';
  sampleSize: {
    homeMatches: number;
    awayMatches: number;
    homeStandingGames: number;
    awayStandingGames: number;
  };
  lambdaHome: number | null;
  lambdaAway: number | null;
  dixonColesRho: number;
  expectedTotalGoals: number | null;
  poisson1x2: ProbabilityTriple | null;
  probs1x2: ProbabilityTriple | null;
  doubleChance: {
    homeDraw: number;
    awayDraw: number;
    homeAway: number;
  } | null;
  dnb: {
    home: number;
    away: number;
  } | null;
  totals: {
    over15: number;
    over25: number;
    under25: number;
    over35: number;
    under35: number;
  } | null;
  btts: {
    yes: number;
    no: number;
  } | null;
  topScores: {
    score: string;
    probability: number;
  }[];
  fairOdds1x2: {
    home: number | null;
    draw: number | null;
    away: number | null;
  } | null;
  uncertaintyMargin: number | null;
  validationStatus: 'uncalibrated_baseline' | 'insufficient_sample';
  selectedMarketEval?: ProbabilityMarketEval | null;
}

export type RiskFilterId =
  | 'DATA_QUALITY'
  | 'LINEUP_UNCERTAINTY'
  | 'MARKET_VOLATILITY'
  | 'DEFENSIVE_COLLAPSE'
  | 'MODEL_UNCERTAINTY';

export type RiskSeverity = 'pass' | 'warn' | 'block';

export interface RiskFilterFlag {
  id: RiskFilterId;
  label: string;
  severity: RiskSeverity;
  reason: string;
}

export interface MarketTranslationCandidate {
  market: MarketChoice;
  label: string;
  line: string;
  winProb: number;
  pushProb: number;
  lossProb: number;
  fairOdds: number | null;
  bookmakerOdds: number | null;
  deviggedMarketProb: number | null;
  valueGapPct: number | null;
  expectedValue: number | null;
  recommended: boolean;
}

export interface MarketRiskReport {
  ruleVersion: string;
  finalDecision: 'GAS' | 'GANTI' | 'SKIP' | 'NO BET';
  decisionReason: string;
  confidenceLabel: ConfidenceTier;
  confidenceDefinition: string;
  riskFlags: RiskFilterFlag[];
  hasBlockingRisk: boolean;
  candidates: MarketTranslationCandidate[];
  bestAlternative: MarketTranslationCandidate | null;
  firstHalfStatus: {
    available: false;
    note: string;
  };
}

export type MatchEventTrigger =
  | 'new_fixture'
  | 'stats_updated'
  | 'odds_changed'
  | 'lineup_announced'
  | 'kickoff_locked'
  | 'ft_verified'
  | 'manual_edit'
  | 'unchanged_cached';

export interface MatchItem {
  id: string;
  date: string;
  utcDate?: string;
  kickoffTime?: string;
  home: string;
  away: string;
  homeFullName?: string;
  awayFullName?: string;
  homeTeamId?: number;
  awayTeamId?: number;
  league: string;
  leagueCode?: string;
  status: string;
  scoreHome: number | null;
  scoreAway: number | null;
  isExtraTimeScore?: boolean;
  source: 'football-data' | 'api-football' | 'manual' | 'sample';
  isSample?: boolean;
  provenance?: DataProvenance;
  oddsProvenance?: DataProvenance;
  statsSampleSize?: {
    homeLast5: number;
    awayLast5: number;
    homeOnly: number;
    awayOnly: number;
  };
  odds?: OddsLineSnapshot | null;
  oddsHistory?: OddsHistoryEntry | null;
  homeStanding?: StandingRow | null;
  awayStanding?: StandingRow | null;
  intel?: FixtureIntelData | null;
  autoInputs?: AngineFormulaInputs;
  autoResult?: AngineCalculationResult;
  probabilityModel?: ProbabilityModelOutput;
  riskReport?: MarketRiskReport;
  changeFingerprint?: string;
  lastEventTrigger?: MatchEventTrigger;
  lastEvaluatedAt?: string;
}

export interface AngineAnalysis {
  lineupHomeNote: string;
  lineupAwayNote: string;
  playersOutHome: string;
  playersOutAway: string;
  homeStreakNote: string;
  xBursa: XBursaType;
  pompaNote: string;
  kamarGol: string;
  oddsKunci: string;
  oddsTutup: string;
  market: MarketChoice;
  marketLine: string;
  decimalOdds: number;
  confidence: ConfidenceTier;
  alasan: string;
  skorAngine?: number;
  angineBand?: 'STRONG' | 'MEDIUM' | 'SKIP' | 'LAWAN';
  angineDecision?: 'GAS' | 'GANTI' | 'SKIP' | 'NO BET';
  predictedScore?: string;
  proyeksiGol?: number | null;
  selisihOut?: number;
  pompaPct?: number | null;
  reportText?: string;
  modelVersion?: string;
  ruleVersion?: string;
  analyzedAt?: string;
  probabilityModel?: ProbabilityModelOutput;
  riskReport?: MarketRiskReport;
}

export type PredictionVersionReason =
  | 'initial'
  | 'lineup_h1'
  | 'odds_update'
  | 'manual_edit'
  | 'kickoff_lock';

export interface PredictionVersion {
  version: number;
  parentVersion?: number;
  createdAt: string;
  reason: PredictionVersionReason;
  note?: string;
  analysis: AngineAnalysis;
  oddsSnapshot?: OddsLineSnapshot | null;
  modelVersion?: string;
  ruleVersion?: string;
  locked?: boolean;
}

export interface PickItem {
  id: string;
  matchId: string;
  date: string;
  utcDate?: string;
  kickoffTime?: string;
  league: string;
  home: string;
  away: string;
  statusAtPick: string;
  finalScoreHome: number | null;
  finalScoreAway: number | null;
  analysis: AngineAnalysis;
  oddsSnapshot?: OddsLineSnapshot | null;
  initialAnalysis?: AngineAnalysis;
  initialOddsSnapshot?: OddsLineSnapshot | null;
  versions?: PredictionVersion[];
  currentVersion?: number;
  lockedAt?: string;
  lockReason?: 'kickoff' | 'manual' | 'settled';
  outcome: PickOutcome;
  evaluationNote: string;
  createdAt: string;
  archivedAt?: string;
  isSample?: boolean;
  modelVersion?: string;
  ruleVersion?: string;
  dataProvenance?: DataProvenance;
}

export interface ParlayLeg {
  id: string;
  matchId: string;
  date: string;
  utcDate?: string;
  kickoffTime?: string;
  league: string;
  home: string;
  away: string;
  market: MarketChoice;
  marketLine: string;
  decimalOdds: number;
  xBursa: XBursaType;
  alasan: string;
  outcome: PickOutcome;
  hasMissingData: boolean;
  scoreHome?: number | null;
  scoreAway?: number | null;
  modelWinProb?: number | null;
  modelPushProb?: number | null;
  fairOdds?: number | null;
  isOddsStale?: boolean;
  angineDecision?: 'GAS' | 'GANTI' | 'SKIP' | 'NO BET';
  hasBlockingRisk?: boolean;
  oddsBookmaker?: string;
}

export interface ParlayTicket {
  id: string;
  title: string;
  legs: ParlayLeg[];
  stakeUnits: number;
  totalOdds: number;
  potentialReturnUnits: number;
  actualReturnUnits: number | null;
  overallOutcome: PickOutcome;
  evaluationNote: string;
  createdAt: string;
  archivedAt?: string;
}

export interface ApiSettings {
  footballWorkerUrl: string;
  footballProvider: FootballProvider;
  footballCustomPath: string;
  apiFootballWorkerUrl: string;
  oddsWorkerUrl: string;
  sportmonksWorkerUrl?: string;
  bsdWorkerUrl?: string;
  oddsSportKey: string;
  oddsRegions: string;
  oddsMarkets: string;
  oddsPathMode: 'auto' | 'sports_odds' | 'v4_sports_odds' | 'root';
}

export interface QuotaInfo {
  remaining?: string | null;
  used?: string | null;
  limit?: string | null;
  reset?: string | null;
}

export interface ProxyDiagnosticResult {
  ok: boolean;
  targetUrl: string;
  status: number;
  latencyMs: number;
  contentType: string;
  detectedFormat: string;
  quota: QuotaInfo;
  samplePreview: string;
  errorMessage?: string;
  hint?: string;
}

export interface ProviderLogEntry {
  id: string;
  timestamp: string;
  provider: 'football-data' | 'api-football' | 'the-odds-api' | 'sportmonks' | 'bsd' | 'worker';
  endpointType: string;
  targetPath: string;
  status: number;
  ok: boolean;
  latencyMs: number;
  fromCache: boolean;
  errorMessage?: string;
}

export interface DataCenterSnapshot {
  generatedAt: string;
  freshnessPolicies: {
    dataType: string;
    ttlLabel: string;
    maxStaleMinutes: number;
  }[];
  cacheEntriesCount: number;
  trackedOddsEventsCount: number;
  dailySync: {
    enabled: boolean;
    lastSyncedDate: string | null;
    lastSyncedAt: string | null;
    lastMatchCount: number;
    lastStatus: string;
  };
  oddsTracker: {
    enabled: boolean;
    lastRunAt: string | null;
    lastStatus: string;
    lastQuotaRemaining: string | null;
    runsCount: number;
  };
  providerHealthSummary: {
    totalRequests: number;
    successCount: number;
    failureCount: number;
    cacheHitCount: number;
    avgLatencyMs: number;
  };
  logs: ProviderLogEntry[];
}

export type NavTabId =
  | 'matches'
  | 'parlay'
  | 'picks'
  | 'history'
  | 'settings'
  | 'guide';
