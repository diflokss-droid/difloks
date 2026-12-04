import type {
  ApiSettings,
  LeagueStandingsData,
  MatchItem,
  ParlayLeg,
  ParlayTicket,
  PickItem,
} from '../types/bola';

const KEYS = {
  MATCHES: 'bola_saudi_matches_v2',
  LEGACY_MATCHES: 'bola_matches',
  PICKS: 'bola_saudi_picks_v2',
  LEGACY_PICKS: 'bola_picks',
  PARLAY_SLIP: 'bola_saudi_parlay_slip_v2',
  HISTORY_PICKS: 'bola_saudi_history_picks_v2',
  HISTORY_PARLAYS: 'bola_saudi_history_parlays_v2',
  SETTINGS: 'bola_saudi_settings_v2',
  STANDINGS: 'bola_saudi_standings_v1',
  DAILY_SYNC_DATE: 'bola_saudi_daily_sync_date_v1',
  AUTO_DAILY_ENABLED: 'bola_saudi_auto_daily_enabled_v1',
  LAST_SCORE_SYNC_AT: 'bola_saudi_last_score_sync_v1',
  LEGACY_FB: 'urlFB',
  LEGACY_OD: 'urlOD',
};

export const DEFAULT_SETTINGS: ApiSettings = {
  footballWorkerUrl: 'https://proud-queen-302d.diflokss.workers.dev',
  footballProvider: 'football-data',
  footballCustomPath: '',
  apiFootballWorkerUrl: 'https://solitary-sea-9b9g.diflokss.workers.dev',
  oddsWorkerUrl: 'https://calm-king-e985.diflokss.workers.dev',
  sportmonksWorkerUrl: 'https://soft-union-31bb.diflokss.workers.dev',
  bsdWorkerUrl: 'https://little-cherry-dc24.diflokss.workers.dev',
  oddsSportKey: 'soccer_epl',
  oddsRegions: 'eu,uk',
  oddsMarkets: 'h2h,spreads,totals',
  oddsPathMode: 'auto',
};

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function loadSettings(): ApiSettings {
  const saved = safeParse<Partial<ApiSettings>>(localStorage.getItem(KEYS.SETTINGS), {});
  const legacyFb = localStorage.getItem(KEYS.LEGACY_FB);
  const legacyOd = localStorage.getItem(KEYS.LEGACY_OD);
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    footballWorkerUrl: saved.footballWorkerUrl || legacyFb || DEFAULT_SETTINGS.footballWorkerUrl,
    apiFootballWorkerUrl:
      saved.apiFootballWorkerUrl !== undefined
        ? saved.apiFootballWorkerUrl
        : DEFAULT_SETTINGS.apiFootballWorkerUrl,
    oddsWorkerUrl: saved.oddsWorkerUrl || legacyOd || DEFAULT_SETTINGS.oddsWorkerUrl,
    sportmonksWorkerUrl:
      saved.sportmonksWorkerUrl !== undefined
        ? saved.sportmonksWorkerUrl
        : DEFAULT_SETTINGS.sportmonksWorkerUrl,
    bsdWorkerUrl:
      saved.bsdWorkerUrl !== undefined
        ? saved.bsdWorkerUrl
        : DEFAULT_SETTINGS.bsdWorkerUrl,
  };
}

export function saveSettings(settings: ApiSettings): void {
  localStorage.setItem(KEYS.SETTINGS, JSON.stringify(settings));
  localStorage.setItem(KEYS.LEGACY_FB, settings.footballWorkerUrl);
  localStorage.setItem(KEYS.LEGACY_OD, settings.oddsWorkerUrl);
}

export function loadMatches(): MatchItem[] {
  const v2 = safeParse<MatchItem[]>(localStorage.getItem(KEYS.MATCHES), []);
  if (v2.length > 0) return v2;
  const legacy = safeParse<any[]>(localStorage.getItem(KEYS.LEGACY_MATCHES), []);
  if (legacy.length > 0) {
    return legacy.map((m, idx) => ({
      id: String(m.id ?? `legacy-${idx}`),
      date: m.date || '-',
      home: m.home || '-',
      away: m.away || '-',
      league: m.league || '-',
      leagueCode: m.code || '',
      status: m.status || 'UNKNOWN',
      scoreHome: m.sh ?? null,
      scoreAway: m.sa ?? null,
      source: 'manual',
      odds: null,
    }));
  }
  return [];
}

export function saveMatches(matches: MatchItem[]): void {
  localStorage.setItem(KEYS.MATCHES, JSON.stringify(matches));
}

export function loadPicks(): PickItem[] {
  const v2 = safeParse<PickItem[]>(localStorage.getItem(KEYS.PICKS), []);
  if (v2.length > 0) return v2;
  return [];
}

export function savePicks(picks: PickItem[]): void {
  localStorage.setItem(KEYS.PICKS, JSON.stringify(picks));
}

export function loadParlaySlip(): ParlayLeg[] {
  return safeParse<ParlayLeg[]>(localStorage.getItem(KEYS.PARLAY_SLIP), []);
}

export function saveParlaySlip(legs: ParlayLeg[]): void {
  localStorage.setItem(KEYS.PARLAY_SLIP, JSON.stringify(legs));
}

export function loadHistoryPicks(): PickItem[] {
  return safeParse<PickItem[]>(localStorage.getItem(KEYS.HISTORY_PICKS), []);
}

export function saveHistoryPicks(items: PickItem[]): void {
  localStorage.setItem(KEYS.HISTORY_PICKS, JSON.stringify(items));
}

export function loadHistoryParlays(): ParlayTicket[] {
  return safeParse<ParlayTicket[]>(localStorage.getItem(KEYS.HISTORY_PARLAYS), []);
}

export function saveHistoryParlays(tickets: ParlayTicket[]): void {
  localStorage.setItem(KEYS.HISTORY_PARLAYS, JSON.stringify(tickets));
}

export function loadStandings(): Record<string, LeagueStandingsData> {
  return safeParse<Record<string, LeagueStandingsData>>(
    localStorage.getItem(KEYS.STANDINGS),
    {}
  );
}

export function saveStandings(standings: Record<string, LeagueStandingsData>): void {
  localStorage.setItem(KEYS.STANDINGS, JSON.stringify(standings));
}

export interface ServerWorkspacePayload {
  settings?: ApiSettings;
  picks?: PickItem[];
  parlayLegs?: ParlayLeg[];
  historyPicks?: PickItem[];
  historyParlays?: ParlayTicket[];
  standingsByLeague?: Record<string, LeagueStandingsData>;
}

export async function fetchServerWorkspaceStore(): Promise<ServerWorkspacePayload | null> {
  try {
    const res = await fetch('/api/store');
    if (!res.ok) return null;
    const json = await res.json();
    if (json?.ok && json.data && typeof json.data === 'object') {
      return json.data as ServerWorkspacePayload;
    }
    return null;
  } catch {
    return null;
  }
}

export function loadLastDailySyncDate(): string {
  return localStorage.getItem(KEYS.DAILY_SYNC_DATE) || '';
}

export function saveLastDailySyncDate(date: string): void {
  localStorage.setItem(KEYS.DAILY_SYNC_DATE, date);
}

export function loadAutoDailyEnabled(): boolean {
  const raw = localStorage.getItem(KEYS.AUTO_DAILY_ENABLED);
  return raw === null ? true : raw === 'true';
}

export function saveAutoDailyEnabled(enabled: boolean): void {
  localStorage.setItem(KEYS.AUTO_DAILY_ENABLED, enabled ? 'true' : 'false');
}

export function loadLastAutoScoreSyncAt(): number {
  const raw = Number(localStorage.getItem(KEYS.LAST_SCORE_SYNC_AT) || '0');
  return Number.isFinite(raw) ? raw : 0;
}

export function saveLastAutoScoreSyncAt(ts: number): void {
  localStorage.setItem(KEYS.LAST_SCORE_SYNC_AT, String(ts));
}

export function mergeRecordsById<T extends { id: string }>(
  primary: T[],
  secondary: T[]
): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];
  for (const item of primary) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  for (const item of secondary) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

export async function pushServerWorkspaceStore(payload: ServerWorkspacePayload): Promise<void> {
  try {
    await fetch('/api/store', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // non-fatal fallback to localStorage
  }
}
