import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

interface CacheEntry {
  cachedAt: string;
  expiresAt: number;
  data: unknown;
  quota: Record<string, string | null>;
  targetUrl: string;
}

const responseCache = new Map<string, CacheEntry>();
const DEFAULT_CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes to protect API quotas
const STANDINGS_CACHE_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours
const SQUAD_CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const SCORES_CACHE_TTL_MS = 1000 * 60 * 5; // 5 minutes
const INTEL_DAY_CACHE_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours
const LINEUP_CACHE_TTL_MS = 1000 * 60 * 15; // 15 minutes
const INJURY_CACHE_TTL_MS = 1000 * 60 * 60; // 60 minutes

const DATA_DIR = path.resolve(__dirname, 'data');
const RUNTIME_STORE_PATH = path.join(DATA_DIR, 'angine-runtime.json');

const oddsTimelineStore = new Map<string, Record<string, any>>();
let serverWorkspaceStore: Record<string, unknown> = {};

interface ServerProviderLogEntry {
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

const MAX_PROVIDER_LOGS = 60;
const providerHealthLogs: ServerProviderLogEntry[] = [];
const providerStats = {
  totalRequests: 0,
  successCount: 0,
  failureCount: 0,
  cacheHitCount: 0,
  latencySumMs: 0,
};

function sanitizeTargetForLog(targetUrl: string): {
  provider: ServerProviderLogEntry['provider'];
  endpointType: string;
  targetPath: string;
} {
  try {
    const u = new URL(targetUrl);
    const p = u.pathname || '/';
    const lowerHost = u.host.toLowerCase();
    const provider: ServerProviderLogEntry['provider'] =
      lowerHost.includes('soft-union') ||
      lowerHost.includes('sportmonks') ||
      u.searchParams.has('fixture_id') ||
      u.searchParams.has('season_id') ||
      p.includes('/teams')
        ? 'sportmonks'
        : lowerHost.includes('little-cherry') ||
            lowerHost.includes('bzzoiro') ||
            u.searchParams.has('match_id') ||
            u.searchParams.has('date_from')
          ? 'bsd'
          : p.includes('/odds') || lowerHost.includes('calm-king') || u.searchParams.has('sport')
            ? 'the-odds-api'
            : p.includes('/fixtures') || p.includes('/injuries') || lowerHost.includes('solitary-sea')
              ? 'api-football'
              : p.includes('/matches') || p.includes('/competitions') || lowerHost.includes('proud-queen')
                ? 'football-data'
                : 'worker';

    const endpointType = p.includes('/xg')
      ? 'xg'
      : p.includes('/odds')
        ? 'odds'
        : p.includes('/lineups')
          ? 'lineups'
          : p.includes('/injuries')
            ? 'injuries'
            : p.includes('/standings')
              ? 'standings'
              : p.includes('/headtohead')
                ? 'h2h'
                : p.includes('/statistics')
                  ? 'stats'
                  : p.includes('/teams')
                    ? 'teams'
                    : p.includes('/fixtures') || p.includes('/fixture') || p.includes('/matches')
                      ? 'matches'
                      : 'proxy';

    return {
      provider,
      endpointType,
      targetPath: `${u.host}${p}`,
    };
  } catch {
    return { provider: 'worker', endpointType: 'proxy', targetPath: 'unknown' };
  }
}

function recordProviderLog(entry: Omit<ServerProviderLogEntry, 'id' | 'timestamp'>): void {
  providerStats.totalRequests += 1;
  if (entry.fromCache) {
    providerStats.cacheHitCount += 1;
  } else {
    providerStats.latencySumMs += Math.max(0, entry.latencyMs);
  }
  if (entry.ok) providerStats.successCount += 1;
  else providerStats.failureCount += 1;

  providerHealthLogs.unshift({
    ...entry,
    id: `plog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
  });
  if (providerHealthLogs.length > MAX_PROVIDER_LOGS) {
    providerHealthLogs.length = MAX_PROVIDER_LOGS;
  }
}

interface OddsTrackerState {
  enabled: boolean;
  workerUrl: string;
  sportKeys: string[];
  regions: string;
  markets: string;
  pathMode: string;
  intervalMinutes: number;
  lastRunAt: string | null;
  lastStatus: string;
  lastQuotaRemaining: string | null;
  runsCount: number;
}

interface DailySyncState {
  enabled: boolean;
  footballWorkerUrl: string;
  footballProvider: string;
  oddsWorkerUrl: string;
  lastSyncedDate: string | null;
  lastSyncedAt: string | null;
  lastMatchCount: number;
  lastStatus: string;
}

function getJakartaTodayIso(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

let oddsTrackerState: OddsTrackerState = {
  enabled: false,
  workerUrl: '',
  sportKeys: ['soccer_epl'],
  regions: 'eu,uk',
  markets: 'h2h,spreads,totals',
  pathMode: 'auto',
  intervalMinutes: 25,
  lastRunAt: null,
  lastStatus: 'Nonaktif',
  lastQuotaRemaining: null,
  runsCount: 0,
};

let dailySyncState: DailySyncState = {
  enabled: true,
  footballWorkerUrl: 'https://proud-queen-302d.diflokss.workers.dev',
  footballProvider: 'football-data',
  oddsWorkerUrl: 'https://calm-king-e985.diflokss.workers.dev',
  lastSyncedDate: null,
  lastSyncedAt: null,
  lastMatchCount: 0,
  lastStatus: 'Siap sinkron otomatis harian',
};

let oddsTrackerTimer: ReturnType<typeof setInterval> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function loadRuntimeStoreFromDisk(): void {
  try {
    if (!fs.existsSync(RUNTIME_STORE_PATH)) return;
    const raw = fs.readFileSync(RUNTIME_STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as {
      oddsTimeline?: Record<string, Record<string, any>>;
      workspaceStore?: Record<string, unknown>;
      dailySync?: Partial<DailySyncState>;
      oddsTracker?: Partial<OddsTrackerState>;
    };
    if (parsed.oddsTimeline && typeof parsed.oddsTimeline === 'object') {
      Object.entries(parsed.oddsTimeline).forEach(([k, v]) => {
        if (v && typeof v === 'object') oddsTimelineStore.set(k, v);
      });
    }
    if (parsed.workspaceStore && typeof parsed.workspaceStore === 'object') {
      serverWorkspaceStore = parsed.workspaceStore;
    }
    if (parsed.dailySync && typeof parsed.dailySync === 'object') {
      dailySyncState = { ...dailySyncState, ...parsed.dailySync };
    }
    if (parsed.oddsTracker && typeof parsed.oddsTracker === 'object') {
      oddsTrackerState = { ...oddsTrackerState, ...parsed.oddsTracker };
    }
  } catch {
    // non-fatal if disk store missing or corrupt
  }
}

function schedulePersistRuntimeStore(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(async () => {
    persistTimer = null;
    try {
      await fs.promises.mkdir(DATA_DIR, { recursive: true });
      const timelineObj: Record<string, Record<string, any>> = {};
      const entries = Array.from(oddsTimelineStore.entries()).slice(-300);
      entries.forEach(([k, v]) => {
        timelineObj[k] = v;
      });
      const tmpPath = `${RUNTIME_STORE_PATH}.tmp`;
      await fs.promises.writeFile(
        tmpPath,
        JSON.stringify({
          oddsTimeline: timelineObj,
          workspaceStore: serverWorkspaceStore,
          dailySync: dailySyncState,
          oddsTracker: oddsTrackerState,
        }),
        'utf-8'
      );
      await fs.promises.rename(tmpPath, RUNTIME_STORE_PATH);
    } catch {
      // ignore disk write failure
    }
  }, 1500);
}

loadRuntimeStoreFromDisk();

const PREFERRED_BOOKMAKER_ORDER = [
  'pinnacle',
  'bet365',
  'onexbet',
  'marathonbet',
  'williamhill',
  'unibet',
];

function recordOddsTimeline(eventsRaw: unknown, sportKey: string): Record<string, any> {
  if (!Array.isArray(eventsRaw)) return {};
  const result: Record<string, any> = {};
  const nowIso = new Date().toISOString();

  for (const ev of eventsRaw) {
    if (!ev || typeof ev !== 'object') continue;
    const e = ev as Record<string, any>;
    const eventId = String(e.id || '');
    const homeTeam = String(e.home_team || '');
    const awayTeam = String(e.away_team || '');
    if (!eventId && (!homeTeam || !awayTeam)) continue;

    const key = eventId || `${sportKey}::${homeTeam}::${awayTeam}`.toLowerCase();
    const bookmakers = Array.isArray(e.bookmakers) ? e.bookmakers : [];
    if (bookmakers.length === 0) continue;

    const sortedBookmakers = [...bookmakers].sort((a, b) => {
      const ia = PREFERRED_BOOKMAKER_ORDER.indexOf(String(a?.key || '').toLowerCase());
      const ib = PREFERRED_BOOKMAKER_ORDER.indexOf(String(b?.key || '').toLowerCase());
      const scoreA = ia === -1 ? 99 : ia;
      const scoreB = ib === -1 ? 99 : ib;
      return scoreA - scoreB;
    });

    const primary = sortedBookmakers[0];
    if (!primary) continue;
    const primaryKey = String(primary.key || primary.title || 'odds_api').toLowerCase();

    let home1x2: number | null = null;
    let draw1x2: number | null = null;
    let away1x2: number | null = null;
    let ahLine: number | null = null;
    let ahHomeOdds: number | null = null;
    let ahAwayOdds: number | null = null;
    let ouLine: number | null = null;
    let overOdds: number | null = null;
    let underOdds: number | null = null;

    for (const bm of sortedBookmakers) {
      for (const mk of Array.isArray(bm.markets) ? bm.markets : []) {
        const outcomes = Array.isArray(mk.outcomes) ? mk.outcomes : [];
        if (mk.key === 'h2h' && home1x2 === null) {
          for (const oc of outcomes) {
            const n = String(oc.name || '');
            if (n.toLowerCase() === 'draw') {
              draw1x2 = typeof oc.price === 'number' ? oc.price : null;
            } else if (serverTeamsMatch(n, homeTeam)) {
              home1x2 = typeof oc.price === 'number' ? oc.price : null;
            } else if (serverTeamsMatch(n, awayTeam)) {
              away1x2 = typeof oc.price === 'number' ? oc.price : null;
            }
          }
        } else if (mk.key === 'spreads' && ahHomeOdds === null) {
          for (const oc of outcomes) {
            const n = String(oc.name || '');
            if (serverTeamsMatch(n, homeTeam)) {
              ahLine = typeof oc.point === 'number' ? oc.point : null;
              ahHomeOdds = typeof oc.price === 'number' ? oc.price : null;
            } else if (serverTeamsMatch(n, awayTeam)) {
              ahAwayOdds = typeof oc.price === 'number' ? oc.price : null;
            }
          }
        } else if (mk.key === 'totals' && overOdds === null) {
          for (const oc of outcomes) {
            const n = String(oc.name || '').toLowerCase();
            if (n === 'over') {
              ouLine = typeof oc.point === 'number' ? oc.point : null;
              overOdds = typeof oc.price === 'number' ? oc.price : null;
            } else if (n === 'under') {
              underOdds = typeof oc.price === 'number' ? oc.price : null;
            }
          }
        }
      }
    }

    const pt = {
      capturedAt: nowIso,
      bookmaker: String(primary.title || primary.key || 'Odds API'),
      bookmakerKey: primaryKey,
      sourceUpdatedAt: typeof primary.last_update === 'string' ? primary.last_update : undefined,
      home1x2,
      draw1x2,
      away1x2,
      ahLine,
      ahHomeOdds,
      ahAwayOdds,
      ouLine,
      overOdds,
      underOdds,
    };

    const computeDrop1h = (snaps: any[], latestPt: any) => {
      const latestMs = Date.parse(String(latestPt.capturedAt || ''));
      const latestBmKey = String(latestPt.bookmakerKey || latestPt.bookmaker || '').toLowerCase();
      let maxDrop = 0;
      let detail = '';
      for (const s of snaps) {
        const snapBmKey = String(s.bookmakerKey || s.bookmaker || '').toLowerCase();
        if (latestBmKey && snapBmKey && latestBmKey !== snapBmKey) continue;
        const sMs = Date.parse(String(s.capturedAt || ''));
        if (!Number.isNaN(latestMs) && !Number.isNaN(sMs)) {
          const diffMin = (latestMs - sMs) / (1000 * 60);
          if (diffMin < 0 || diffMin > 75) continue;
        }
        if (typeof s.home1x2 === 'number' && typeof latestPt.home1x2 === 'number') {
          const d = Number((s.home1x2 - latestPt.home1x2).toFixed(2));
          if (d > maxDrop) {
            maxDrop = d;
            detail = `1X2 Home (${latestPt.bookmaker}) ${s.home1x2.toFixed(2)}→${latestPt.home1x2.toFixed(2)}`;
          }
        }
        if (typeof s.ahHomeOdds === 'number' && typeof latestPt.ahHomeOdds === 'number') {
          const d = Number((s.ahHomeOdds - latestPt.ahHomeOdds).toFixed(2));
          if (d > maxDrop) {
            maxDrop = d;
            detail = `AH Home (${latestPt.bookmaker}) ${s.ahHomeOdds.toFixed(2)}→${latestPt.ahHomeOdds.toFixed(2)}`;
          }
        }
      }
      return {
        anomaliDrop1h: maxDrop >= 0.2,
        dropAmount1h: maxDrop,
        dropDetail: detail,
      };
    };

    const existing = oddsTimelineStore.get(key);
    if (!existing) {
      const entry = {
        key,
        eventId,
        sportKey: String(e.sport_key || sportKey),
        homeTeam,
        awayTeam,
        commenceTime: String(e.commence_time || ''),
        opening: pt,
        latest: pt,
        snapshots: [pt],
        anomaliDrop1h: false,
        dropAmount1h: 0,
        dropDetail: '',
      };
      oddsTimelineStore.set(key, entry);
      result[key] = entry;
    } else {
      const prevSnaps = Array.isArray(existing.snapshots) ? existing.snapshots : [existing.opening];
      const lastSnap = prevSnaps[prevSnaps.length - 1];
      const sameBookmaker =
        String(lastSnap?.bookmakerKey || lastSnap?.bookmaker || '').toLowerCase() === primaryKey;
      const unchanged =
        lastSnap &&
        sameBookmaker &&
        lastSnap.home1x2 === pt.home1x2 &&
        lastSnap.draw1x2 === pt.draw1x2 &&
        lastSnap.ahLine === pt.ahLine &&
        lastSnap.ahHomeOdds === pt.ahHomeOdds &&
        lastSnap.ouLine === pt.ouLine;
      const snaps = unchanged ? prevSnaps : [...prevSnaps.slice(-23), pt];
      const dropInfo = computeDrop1h(snaps, pt);
      const updated = {
        ...existing,
        latest: pt,
        snapshots: snaps,
        ...dropInfo,
      };
      oddsTimelineStore.set(key, updated);
      result[key] = updated;
    }
  }
  schedulePersistRuntimeStore();
  return result;
}

function normalizeServerTeamName(name: string): string {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fc|cf|sc|afc|ac|as|ss|ud|rc|sd|cd|ca|sv|vfb|tsg|rb|fk|sk|de|futbol|club)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\bman\b/g, 'manchester')
    .replace(/\bbarca\b/g, 'barcelona')
    .replace(/\batleti\b/g, 'atletico madrid')
    .replace(/\bwolves\b/g, 'wolverhampton')
    .replace(/\bspurs\b/g, 'tottenham')
    .replace(/\bnottm\b/g, 'nottingham')
    .replace(/\bpsg\b/g, 'paris saint germain')
    .replace(/\s+/g, ' ')
    .trim();
}

function serverTeamsMatch(aRaw: string, bRaw: string): boolean {
  const a = normalizeServerTeamName(aRaw);
  const b = normalizeServerTeamName(bRaw);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const tokensA = a.split(' ').filter((w) => w.length >= 3);
  const tokensB = b.split(' ').filter((w) => w.length >= 3);
  if (!tokensA.length || !tokensB.length) return false;
  const overlap = tokensA.filter((t) => tokensB.includes(t));
  return overlap.length >= Math.min(tokensA.length, tokensB.length) && overlap.length >= 1;
}

function mapApiFootballPosToRole(pos: string):
  | 'gkUtama'
  | 'bekTengahPilar'
  | 'bekSayapUtama'
  | 'gelandangKunci'
  | 'strikerTopSkor'
  | 'wingerUtama' {
  const p = String(pos || '').toLowerCase();
  if (p.includes('goal') || p === 'g') return 'gkUtama';
  if (p.includes('def') || p === 'd' || p.includes('back')) return 'bekTengahPilar';
  if (p.includes('mid') || p === 'm') return 'gelandangKunci';
  if (p.includes('wing')) return 'wingerUtama';
  return 'strikerTopSkor';
}

function mapSportmonksPositionId(posId: unknown): string {
  const n = Number(posId);
  if (n === 24) return 'G';
  if (n === 25) return 'D';
  if (n === 26) return 'M';
  if (n === 27) return 'F';
  return '';
}

function toFiniteNumberOrNull(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.startsWith('::ffff:') ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function validateWorkerBaseUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('URL Worker tidak boleh kosong.');
  }
  let normalized = rawUrl.trim();
  if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }
  const parsed = new URL(normalized);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Protokol URL harus https:// atau http://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL Worker tidak boleh berisi kredensial.');
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new Error('URL lokal atau jaringan privat tidak diizinkan.');
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

function extractQuotaHeaders(headers: Headers): Record<string, string | null> {
  return {
    remaining:
      headers.get('x-requests-remaining') ||
      headers.get('x-ratelimit-requests-remaining') ||
      headers.get('x-requestcounter-remaining'),
    used:
      headers.get('x-requests-used') ||
      headers.get('x-ratelimit-requests-used'),
    limit:
      headers.get('x-ratelimit-requests-limit') ||
      headers.get('x-requests-limit'),
    reset:
      headers.get('x-requests-reset') ||
      headers.get('x-ratelimit-requests-reset'),
  };
}

function detectPayloadFormat(parsed: unknown): string {
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return 'Array kosong (tidak ada event/match)';
    const first = parsed[0] as Record<string, unknown>;
    if (first && ('bookmakers' in first || 'sport_key' in first || 'home_team' in first)) {
      return 'The Odds API (events[])';
    }
    if (first && ('key' in first && 'group' in first && 'title' in first)) {
      return 'The Odds API (sports list[])';
    }
    return 'JSON Array umum';
  }
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.matches)) return 'football-data.org (matches[])';
    if (Array.isArray(obj.response)) return 'API-Football (response[])';
    if (Array.isArray(obj.results) && ('count' in obj || 'next' in obj)) {
      return `BSD V3 (results[], total ${String(obj.count ?? obj.results.length)})`;
    }
    if ('event_id' in obj && obj.odds && typeof obj.odds === 'object') {
      return 'BSD V3 (odds multi-bookmaker)';
    }
    if ('has_xg' in obj) {
      return `BSD V3 (xG / detail, has_xg=${String(Boolean(obj.has_xg))})`;
    }
    if (Array.isArray(obj.data)) return 'Sportmonks V2 (data[])';
    if (obj.data && typeof obj.data === 'object') return 'Sportmonks V2 (data object)';
    if (typeof obj.message === 'string' || typeof obj.error === 'string') {
      return `Pesan error API: ${String(obj.message || obj.error)}`;
    }
  }
  return 'Format JSON belum dikenali';
}

type WorkerFetchResult = {
  ok: boolean;
  status: number;
  latencyMs: number;
  contentType: string;
  quota: Record<string, string | null>;
  parsed: unknown;
  rawText: string;
  errorMessage?: string;
};

const inFlightWorkerFetches = new Map<string, Promise<WorkerFetchResult>>();

async function fetchWorkerJson(targetUrl: string): Promise<WorkerFetchResult> {
  const existing = inFlightWorkerFetches.get(targetUrl);
  if (existing) {
    return existing;
  }

  const run = (async (): Promise<WorkerFetchResult> => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 14000);
    const start = Date.now();

  try {
    const res = await fetch(targetUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'BolaOmSaudi-Proxy/1.0',
      },
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;
    const contentType = res.headers.get('content-type') || 'unknown';
    const quota = extractQuotaHeaders(res.headers);
    const rawText = await res.text();

    let parsed: unknown = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      let errMsg = `HTTP ${res.status} ${res.statusText}`;
      if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        const apiMsg = obj.message || obj.error || obj.errors;
        if (apiMsg) {
          errMsg = `HTTP ${res.status}: ${typeof apiMsg === 'string' ? apiMsg : JSON.stringify(apiMsg)}`;
        }
      } else if (rawText.trim().startsWith('<')) {
        errMsg = `HTTP ${res.status}: Worker mengembalikan halaman HTML, bukan JSON.`;
      }
      return {
        ok: false,
        status: res.status,
        latencyMs,
        contentType,
        quota,
        parsed,
        rawText,
        errorMessage: errMsg,
      };
    }

    if (parsed === null) {
      return {
        ok: false,
        status: res.status,
        latencyMs,
        contentType,
        quota,
        parsed: null,
        rawText,
        errorMessage: rawText.trim().startsWith('<')
          ? 'Worker merespons HTML, bukan JSON. Cek routing Worker Cloudflare.'
          : 'Respons dari Worker bukan format JSON yang valid.',
      };
    }

    if (typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      const errs = obj.errors;
      const hasArrayErr = Array.isArray(errs) && errs.length > 0;
      const hasObjectErr =
        errs !== null &&
        typeof errs === 'object' &&
        !Array.isArray(errs) &&
        Object.keys(errs as Record<string, unknown>).length > 0;

      if (hasArrayErr || hasObjectErr) {
        const errText = JSON.stringify(errs);
        const lower = errText.toLowerCase();
        const derivedStatus = lower.includes('ratelimit') || lower.includes('too many')
          ? 429
          : lower.includes('token') || lower.includes('key') || lower.includes('access')
            ? 401
            : lower.includes('endpoint')
              ? 404
              : 400;
        return {
          ok: false,
          status: derivedStatus,
          latencyMs,
          contentType,
          quota,
          parsed,
          rawText,
          errorMessage: `API mengembalikan error: ${errText}`,
        };
      }
    }

    return {
      ok: true,
      status: res.status,
      latencyMs,
      contentType,
      quota,
      parsed,
      rawText,
    };
  } catch (err: unknown) {
    const latencyMs = Date.now() - start;
    const message =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'Timeout (>14 detik) menghubungi Cloudflare Worker.'
          : err.message
        : 'Gagal menghubungi Worker.';
    return {
      ok: false,
      status: 0,
      latencyMs,
      contentType: 'none',
      quota: {},
      parsed: null,
      rawText: '',
      errorMessage: message,
    };
  } finally {
    clearTimeout(timeoutId);
  }
  })();

  inFlightWorkerFetches.set(targetUrl, run);
  try {
    const res = await run;
    const meta = sanitizeTargetForLog(targetUrl);
    recordProviderLog({
      provider: meta.provider,
      endpointType: meta.endpointType,
      targetPath: meta.targetPath,
      status: res.status,
      ok: res.ok,
      latencyMs: res.latencyMs,
      fromCache: false,
      errorMessage: res.errorMessage ? res.errorMessage.slice(0, 180) : undefined,
    });
    return res;
  } finally {
    inFlightWorkerFetches.delete(targetUrl);
  }
}

function buildDiagnosticHint(
  status: number,
  rawText: string,
  type: 'football' | 'odds' | 'sportmonks' | 'bsd'
): string | undefined {
  if (status === 401 || status === 403) {
    if (type === 'sportmonks') {
      return 'Secret SPORTMONKS_API_KEY di Cloudflare Worker 4 belum terpasang atau tidak valid.';
    }
    if (type === 'bsd') {
      return 'Secret BSD_API_KEY di Cloudflare Worker 5 (header Authorization: Token XXX) belum terpasang atau tidak valid.';
    }
    return type === 'football'
      ? 'Secret token di Cloudflare Worker (FD_TOKEN atau API_KEY) belum terpasang, salah, atau header Auth upstream belum dikirim Worker.'
      : 'Secret ODDS_API_KEY di Cloudflare Worker ke-2 belum terpasang atau tidak valid.';
  }
  if (status === 404) {
    if (type === 'sportmonks') {
      return 'Endpoint tidak ditemukan. Worker 4 Sportmonks hanya memakai /fixtures, /fixture, /lineups, /standings, dan /teams.';
    }
    if (type === 'bsd') {
      return 'Endpoint atau match_id tidak ditemukan di BSD V3 (BSD memakai ID 6 angka sendiri, bukan ID Sportmonks 8 angka).';
    }
    return type === 'football'
      ? 'Path endpoint tidak cocok dengan Worker. Jika Worker memakai API-Football (seperti solitary-sea-9b9g), ubah Format Upstream Worker 1 ke "API-Football v3 (/fixtures?date=...)".'
      : 'Path endpoint tidak ditemukan di Worker Odds. Coba mode Auto atau cek apakah Worker meneruskan /v4/sports/... atau /sports/...';
  }
  if (status === 429) {
    return 'Limit request API tercapai (429 Too Many Requests). Tunggu sebentar lalu coba lagi.';
  }
  if (status === 500 || status === 502 || status === 503 || status === 1101) {
    return 'Cloudflare Worker error di sisi server Worker. Cek log Worker atau gunakan template Worker siap pakai di bawah.';
  }
  if (rawText.trim().startsWith('<')) {
    return 'Worker mengembalikan HTML (biasanya halaman error Cloudflare 1101/404). Cek kode index.js Worker Anda.';
  }
  return undefined;
}

function addDays(yyyyMmDd: string, days: number): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function buildFootballUrl(
  baseUrl: string,
  provider: string,
  date: string,
  customPath?: string,
  rangeDays = 1
): string {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().slice(0, 10);
  const safeRange = Math.max(1, Math.min(3, Math.floor(rangeDays) || 1));
  const nextDate = addDays(safeDate, safeRange);
  if (customPath && customPath.trim()) {
    const replaced = customPath
      .trim()
      .replace(/\{date\}/g, safeDate)
      .replace(/\{nextDate\}/g, nextDate);
    return `${baseUrl}${replaced.startsWith('/') ? replaced : `/${replaced}`}`;
  }
  if (provider === 'api-football') {
    return `${baseUrl}/fixtures?date=${encodeURIComponent(safeDate)}`;
  }
  return `${baseUrl}/matches?dateFrom=${encodeURIComponent(safeDate)}&dateTo=${encodeURIComponent(nextDate)}`;
}

function buildOddsCandidateUrls(
  baseUrl: string,
  sportKey: string,
  regions: string,
  markets: string,
  pathMode: string
): string[] {
  const sport = encodeURIComponent(sportKey || 'soccer_epl');
  const qs = `regions=${encodeURIComponent(regions || 'eu,uk')}&markets=${encodeURIComponent(markets || 'h2h,spreads,totals')}&oddsFormat=decimal`;

  if (pathMode === 'sports_odds') {
    return [`${baseUrl}/sports/${sport}/odds?${qs}`];
  }
  if (pathMode === 'v4_sports_odds') {
    return [`${baseUrl}/v4/sports/${sport}/odds?${qs}`];
  }
  if (pathMode === 'root') {
    return [`${baseUrl}/?sport=${sport}&${qs}`];
  }
  return [
    `${baseUrl}/v4/sports/${sport}/odds?${qs}`,
    `${baseUrl}/sports/${sport}/odds?${qs}`,
    `${baseUrl}/?sport=${sport}&${qs}`,
  ];
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, cacheEntries: responseCache.size });
  });

  app.post('/api/proxy/test', async (req: Request, res: Response) => {
    try {
      const { type, workerUrl, provider, customPath, date, sportKey, regions, markets, pathMode } =
        req.body as Record<string, string>;

      const baseUrl = validateWorkerBaseUrl(workerUrl);
      const testDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().slice(0, 10);

      if (type === 'odds') {
        const candidates = buildOddsCandidateUrls(
          baseUrl,
          sportKey || 'soccer_epl',
          regions || 'eu,uk',
          markets || 'h2h,spreads,totals',
          pathMode || 'auto'
        );

        let lastResult = await fetchWorkerJson(candidates[0]);
        let usedUrl = candidates[0];

        if (!lastResult.ok && candidates.length > 1) {
          for (let i = 1; i < candidates.length; i += 1) {
            if (lastResult.status === 401 || lastResult.status === 403 || lastResult.status === 429) {
              break;
            }
            const nextRes = await fetchWorkerJson(candidates[i]);
            usedUrl = candidates[i];
            lastResult = nextRes;
            if (nextRes.ok) break;
          }
        }

        return res.json({
          ok: lastResult.ok,
          targetUrl: usedUrl,
          status: lastResult.status,
          latencyMs: lastResult.latencyMs,
          contentType: lastResult.contentType,
          detectedFormat: lastResult.parsed ? detectPayloadFormat(lastResult.parsed) : 'Tidak ada JSON',
          quota: lastResult.quota,
          samplePreview: lastResult.rawText.slice(0, 420),
          errorMessage: lastResult.errorMessage,
          hint: !lastResult.ok ? buildDiagnosticHint(lastResult.status, lastResult.rawText, 'odds') : undefined,
        });
      }

      if (type === 'sportmonks') {
        const targetUrl = `${baseUrl}/fixtures?date=${encodeURIComponent(testDate)}`;
        const result = await fetchWorkerJson(targetUrl);
        return res.json({
          ok: result.ok,
          targetUrl,
          status: result.status,
          latencyMs: result.latencyMs,
          contentType: result.contentType,
          detectedFormat: result.parsed ? detectPayloadFormat(result.parsed) : 'Tidak ada JSON',
          quota: result.quota,
          samplePreview: result.rawText.slice(0, 420),
          errorMessage: result.errorMessage,
          hint: !result.ok ? buildDiagnosticHint(result.status, result.rawText, 'sportmonks') : undefined,
        });
      }

      if (type === 'bsd') {
        const nextDate = addDays(testDate, 1);
        const targetUrl = `${baseUrl}/fixtures?date_from=${encodeURIComponent(testDate)}&date_to=${encodeURIComponent(nextDate)}`;
        const result = await fetchWorkerJson(targetUrl);
        return res.json({
          ok: result.ok,
          targetUrl,
          status: result.status,
          latencyMs: result.latencyMs,
          contentType: result.contentType,
          detectedFormat: result.parsed ? detectPayloadFormat(result.parsed) : 'Tidak ada JSON',
          quota: result.quota,
          samplePreview: result.rawText.slice(0, 420),
          errorMessage: result.errorMessage,
          hint: !result.ok ? buildDiagnosticHint(result.status, result.rawText, 'bsd') : undefined,
        });
      }

      const targetUrl = buildFootballUrl(baseUrl, provider || 'football-data', testDate, customPath);
      const result = await fetchWorkerJson(targetUrl);

      return res.json({
        ok: result.ok,
        targetUrl,
        status: result.status,
        latencyMs: result.latencyMs,
        contentType: result.contentType,
        detectedFormat: result.parsed ? detectPayloadFormat(result.parsed) : 'Tidak ada JSON',
        quota: result.quota,
        samplePreview: result.rawText.slice(0, 420),
        errorMessage: result.errorMessage,
        hint: !result.ok ? buildDiagnosticHint(result.status, result.rawText, 'football') : undefined,
      });
    } catch (err: unknown) {
      return res.status(400).json({
        ok: false,
        targetUrl: '',
        status: 0,
        latencyMs: 0,
        contentType: 'none',
        detectedFormat: 'Error',
        quota: {},
        samplePreview: '',
        errorMessage: err instanceof Error ? err.message : 'Permintaan tidak valid.',
      });
    }
  });

  app.post('/api/proxy/matches', async (req: Request, res: Response) => {
    try {
      const { workerUrl, provider, date, customPath, forceRefresh, rangeDays } = req.body as {
        workerUrl?: string;
        provider?: string;
        date?: string;
        customPath?: string;
        forceRefresh?: boolean;
        rangeDays?: number;
      };

      const baseUrl = validateWorkerBaseUrl(workerUrl);
      const safeDate =
        typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
          ? date
          : new Date().toISOString().slice(0, 10);
      const safeRangeDays = Math.max(1, Math.min(3, Number(rangeDays) || 1));

      if (provider === 'api-football' && safeRangeDays > 1 && !customPath?.trim()) {
        const combinedResponse: unknown[] = [];
        let basePayload: Record<string, unknown> | null = null;
        let lastQuota: Record<string, string | null> = {};
        let anyFresh = false;
        let firstTargetUrl = '';

        for (let offset = 0; offset < safeRangeDays; offset += 1) {
          const dayDate = addDays(safeDate, offset);
          const dayUrl = buildFootballUrl(baseUrl, 'api-football', dayDate, undefined, 1);
          if (offset === 0) firstTargetUrl = dayUrl;
          const dayCacheKey = `matches::${dayUrl}`;

          let dayData: unknown = null;
          if (!forceRefresh) {
            const cached = responseCache.get(dayCacheKey);
            if (cached && cached.expiresAt > Date.now()) {
              dayData = cached.data;
              lastQuota = cached.quota;
            }
          }

          if (!dayData) {
            const result = await fetchWorkerJson(dayUrl);
            if (!result.ok) {
              if (offset === 0) {
                return res.status(result.status >= 400 && result.status < 600 ? result.status : 502).json({
                  ok: false,
                  targetUrl: dayUrl,
                  status: result.status,
                  errorMessage: result.errorMessage || 'Gagal menarik data match dari Worker.',
                  hint: buildDiagnosticHint(result.status, result.rawText, 'football'),
                  quota: result.quota,
                });
              }
              break;
            }
            anyFresh = true;
            lastQuota = result.quota;
            dayData = result.parsed;
            responseCache.set(dayCacheKey, {
              cachedAt: new Date().toISOString(),
              expiresAt: Date.now() + DEFAULT_CACHE_TTL_MS,
              data: result.parsed,
              quota: result.quota,
              targetUrl: dayUrl,
            });
          }

          if (dayData && typeof dayData === 'object') {
            const obj = dayData as Record<string, unknown>;
            if (!basePayload) basePayload = { ...obj };
            if (Array.isArray(obj.response)) {
              combinedResponse.push(...obj.response);
            }
          }
        }

        return res.json({
          ok: true,
          fromCache: !anyFresh,
          cachedAt: new Date().toISOString(),
          targetUrl: firstTargetUrl,
          quota: lastQuota,
          data: {
            ...(basePayload || {}),
            results: combinedResponse.length,
            response: combinedResponse,
          },
        });
      }

      const targetUrl = buildFootballUrl(
        baseUrl,
        provider || 'football-data',
        safeDate,
        customPath,
        safeRangeDays
      );
      const cacheKey = `matches::${targetUrl}`;

      if (!forceRefresh) {
        const cached = responseCache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) {
          const meta = sanitizeTargetForLog(cached.targetUrl);
          recordProviderLog({
            provider: meta.provider,
            endpointType: meta.endpointType,
            targetPath: meta.targetPath,
            status: 200,
            ok: true,
            latencyMs: 0,
            fromCache: true,
          });
          return res.json({
            ok: true,
            fromCache: true,
            cachedAt: cached.cachedAt,
            targetUrl: cached.targetUrl,
            quota: cached.quota,
            data: cached.data,
          });
        }
      }

      const result = await fetchWorkerJson(targetUrl);
      if (!result.ok) {
        return res.status(result.status >= 400 && result.status < 600 ? result.status : 502).json({
          ok: false,
          targetUrl,
          status: result.status,
          errorMessage: result.errorMessage || 'Gagal menarik data match dari Worker.',
          hint: buildDiagnosticHint(result.status, result.rawText, 'football'),
          quota: result.quota,
        });
      }

      const cachedAt = new Date().toISOString();
      responseCache.set(cacheKey, {
        cachedAt,
        expiresAt: Date.now() + DEFAULT_CACHE_TTL_MS,
        data: result.parsed,
        quota: result.quota,
        targetUrl,
      });

      const parsedMatches = Array.isArray((result.parsed as any)?.matches)
        ? (result.parsed as any).matches.length
        : Array.isArray((result.parsed as any)?.response)
          ? (result.parsed as any).response.length
          : 0;
      dailySyncState = {
        ...dailySyncState,
        footballWorkerUrl: baseUrl,
        footballProvider: provider || 'football-data',
        lastSyncedDate: safeDate,
        lastSyncedAt: cachedAt,
        lastMatchCount: parsedMatches,
        lastStatus: `Terbaru (${parsedMatches} match untuk ${safeDate})`,
      };
      schedulePersistRuntimeStore();

      return res.json({
        ok: true,
        fromCache: false,
        cachedAt,
        targetUrl,
        quota: result.quota,
        data: result.parsed,
      });
    } catch (err: unknown) {
      return res.status(400).json({
        ok: false,
        errorMessage: err instanceof Error ? err.message : 'Parameter tidak valid.',
      });
    }
  });

  app.post('/api/proxy/odds', async (req: Request, res: Response) => {
    try {
      const { workerUrl, sportKey, regions, markets, pathMode, forceRefresh } = req.body as {
        workerUrl?: string;
        sportKey?: string;
        regions?: string;
        markets?: string;
        pathMode?: string;
        forceRefresh?: boolean;
      };

      const baseUrl = validateWorkerBaseUrl(workerUrl);
      const candidates = buildOddsCandidateUrls(
        baseUrl,
        sportKey || 'soccer_epl',
        regions || 'eu,uk',
        markets || 'h2h,spreads,totals',
        pathMode || 'auto'
      );

      const cacheKey = `odds::${baseUrl}::${sportKey || 'soccer_epl'}::${regions || 'eu,uk'}::${markets || 'h2h,spreads,totals'}`;

      if (!forceRefresh) {
        const cached = responseCache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) {
          const meta = sanitizeTargetForLog(cached.targetUrl);
          recordProviderLog({
            provider: meta.provider,
            endpointType: meta.endpointType,
            targetPath: meta.targetPath,
            status: 200,
            ok: true,
            latencyMs: 0,
            fromCache: true,
          });
          const oddsHistory = recordOddsTimeline(cached.data, sportKey || 'soccer_epl');
          return res.json({
            ok: true,
            fromCache: true,
            cachedAt: cached.cachedAt,
            targetUrl: cached.targetUrl,
            quota: cached.quota,
            data: cached.data,
            oddsHistory,
          });
        }
      }

      let lastResult = await fetchWorkerJson(candidates[0]);
      let usedUrl = candidates[0];

      if (!lastResult.ok && candidates.length > 1) {
        for (let i = 1; i < candidates.length; i += 1) {
          if (lastResult.status === 401 || lastResult.status === 403 || lastResult.status === 429) {
            break;
          }
          const nextRes = await fetchWorkerJson(candidates[i]);
          usedUrl = candidates[i];
          lastResult = nextRes;
          if (nextRes.ok) break;
        }
      }

      if (!lastResult.ok) {
        return res.status(lastResult.status >= 400 && lastResult.status < 600 ? lastResult.status : 502).json({
          ok: false,
          targetUrl: usedUrl,
          status: lastResult.status,
          errorMessage: lastResult.errorMessage || 'Gagal menarik Odds API dari Worker.',
          hint: buildDiagnosticHint(lastResult.status, lastResult.rawText, 'odds'),
          quota: lastResult.quota,
        });
      }

      const cachedAt = new Date().toISOString();
      responseCache.set(cacheKey, {
        cachedAt,
        expiresAt: Date.now() + DEFAULT_CACHE_TTL_MS,
        data: lastResult.parsed,
        quota: lastResult.quota,
        targetUrl: usedUrl,
      });

      const oddsHistory = recordOddsTimeline(lastResult.parsed, sportKey || 'soccer_epl');

      return res.json({
        ok: true,
        fromCache: false,
        cachedAt,
        targetUrl: usedUrl,
        quota: lastResult.quota,
        data: lastResult.parsed,
        oddsHistory,
      });
    } catch (err: unknown) {
      return res.status(400).json({
        ok: false,
        errorMessage: err instanceof Error ? err.message : 'Parameter Odds API tidak valid.',
      });
    }
  });

  app.post('/api/proxy/team-history', async (req: Request, res: Response) => {
    try {
      const { workerUrl, provider, leagueCodes, date, forceRefresh } = req.body as {
        workerUrl?: string;
        provider?: string;
        leagueCodes?: string[];
        date?: string;
        forceRefresh?: boolean;
      };

      const baseUrl = validateWorkerBaseUrl(workerUrl);
      if (provider === 'api-football') {
        return res.json({
          ok: true,
          finishedMatches: [],
          recentMatches: [],
          note: 'Histori otomatis lintas musim saat ini dioptimalkan untuk football-data.org.',
        });
      }

      const safeDate =
        typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
          ? date
          : new Date().toISOString().slice(0, 10);
      const fourDaysAgo = addDays(safeDate, -4);
      const tomorrowDate = addDays(safeDate, 1);

      const safeCodes = Array.isArray(leagueCodes)
        ? Array.from(
            new Set(
              leagueCodes
                .map((c) => String(c || '').trim().toUpperCase())
                .filter((c) => /^[A-Z0-9]{2,6}$/.test(c))
            )
          ).slice(0, 5)
        : [];

      const historyTtlMs = 1000 * 60 * 60; // 60 minutes
      const finishedMatches: unknown[] = [];
      let recentMatches: unknown[] = [];
      let cacheHits = 0;

      const fetchCached = async (targetUrl: string) => {
        const key = `hist::${targetUrl}`;
        if (!forceRefresh) {
          const hit = responseCache.get(key);
          if (hit && hit.expiresAt > Date.now()) {
            cacheHits += 1;
            return hit.data;
          }
        }
        const r = await fetchWorkerJson(targetUrl);
        if (r.ok && r.parsed) {
          responseCache.set(key, {
            cachedAt: new Date().toISOString(),
            expiresAt: Date.now() + historyTtlMs,
            data: r.parsed,
            quota: r.quota,
            targetUrl,
          });
          return r.parsed;
        }
        return null;
      };

      const recentUrl = `${baseUrl}/matches?dateFrom=${encodeURIComponent(fourDaysAgo)}&dateTo=${encodeURIComponent(tomorrowDate)}`;
      const recentData = (await fetchCached(recentUrl)) as Record<string, unknown> | null;
      if (recentData && Array.isArray(recentData.matches)) {
        recentMatches = recentData.matches;
      }

      for (const code of safeCodes) {
        const compUrl = `${baseUrl}/competitions/${encodeURIComponent(code)}/matches?status=FINISHED`;
        const compData = (await fetchCached(compUrl)) as Record<string, unknown> | null;
        if (compData && Array.isArray(compData.matches)) {
          finishedMatches.push(...compData.matches);
        }
      }

      return res.json({
        ok: true,
        finishedMatches,
        recentMatches,
        leaguesLoaded: safeCodes,
        cacheHits,
      });
    } catch (err: unknown) {
      return res.status(400).json({
        ok: false,
        errorMessage: err instanceof Error ? err.message : 'Gagal menarik riwayat tim.',
      });
    }
  });

  app.post('/api/proxy/standings', async (req: Request, res: Response) => {
    try {
      const { workerUrl, provider, leagueCodes, leagueCode, forceRefresh } = req.body as {
        workerUrl?: string;
        provider?: string;
        leagueCodes?: string[];
        leagueCode?: string;
        forceRefresh?: boolean;
      };

      const baseUrl = validateWorkerBaseUrl(workerUrl);
      if (provider === 'api-football') {
        return res.json({ ok: true, standingsByLeague: {} });
      }

      const inputCodes = Array.isArray(leagueCodes)
        ? leagueCodes
        : leagueCode
          ? [leagueCode]
          : [];
      const safeCodes = Array.from(
        new Set(
          inputCodes
            .map((c) => String(c || '').trim().toUpperCase())
            .filter((c) => /^[A-Z0-9]{2,6}$/.test(c))
        )
      ).slice(0, 5);

      const standingsByLeague: Record<string, unknown> = {};
      let fromCache = true;

      for (const code of safeCodes) {
        const targetUrl = `${baseUrl}/competitions/${encodeURIComponent(code)}/standings`;
        const cacheKey = `standings::${targetUrl}`;
        if (!forceRefresh) {
          const hit = responseCache.get(cacheKey);
          if (hit && hit.expiresAt > Date.now()) {
            standingsByLeague[code] = hit.data;
            continue;
          }
        }
        const r = await fetchWorkerJson(targetUrl);
        if (r.ok && r.parsed) {
          fromCache = false;
          responseCache.set(cacheKey, {
            cachedAt: new Date().toISOString(),
            expiresAt: Date.now() + STANDINGS_CACHE_TTL_MS,
            data: r.parsed,
            quota: r.quota,
            targetUrl,
          });
          standingsByLeague[code] = r.parsed;
        }
      }

      return res.json({ ok: true, fromCache, standingsByLeague });
    } catch (err: unknown) {
      return res.status(400).json({
        ok: false,
        errorMessage: err instanceof Error ? err.message : 'Gagal memuat klasemen.',
      });
    }
  });

  app.post('/api/proxy/team-squad', async (req: Request, res: Response) => {
    try {
      const { workerUrl, teamId, forceRefresh } = req.body as {
        workerUrl?: string;
        teamId?: number;
        forceRefresh?: boolean;
      };

      const baseUrl = validateWorkerBaseUrl(workerUrl);
      const idNum = Number(teamId);
      if (!Number.isInteger(idNum) || idNum <= 0) {
        return res.status(400).json({ ok: false, errorMessage: 'Team ID tidak valid.' });
      }

      const targetUrl = `${baseUrl}/teams/${idNum}`;
      const cacheKey = `squad::${targetUrl}`;

      let rawData: Record<string, any> | null = null;
      if (!forceRefresh) {
        const hit = responseCache.get(cacheKey);
        if (hit && hit.expiresAt > Date.now()) {
          rawData = hit.data as Record<string, any>;
        }
      }

      if (!rawData) {
        const r = await fetchWorkerJson(targetUrl);
        if (!r.ok || !r.parsed || typeof r.parsed !== 'object') {
          return res.status(r.status >= 400 && r.status < 600 ? r.status : 502).json({
            ok: false,
            errorMessage: r.errorMessage || 'Gagal menarik skuad tim.',
          });
        }
        rawData = r.parsed as Record<string, any>;
        responseCache.set(cacheKey, {
          cachedAt: new Date().toISOString(),
          expiresAt: Date.now() + SQUAD_CACHE_TTL_MS,
          data: rawData,
          quota: r.quota,
          targetUrl,
        });
      }

      const squad = Array.isArray(rawData.squad)
        ? rawData.squad.map((p: any) => ({
            id: Number(p.id || 0),
            name: String(p.name || '-'),
            position: String(p.position || 'Midfield'),
            nationality: p.nationality ? String(p.nationality) : undefined,
          }))
        : [];

      return res.json({
        ok: true,
        team: {
          id: Number(rawData.id || idNum),
          name: String(rawData.name || '-'),
          shortName: String(rawData.shortName || rawData.name || '-'),
          tla: rawData.tla ? String(rawData.tla) : undefined,
          venue: rawData.venue ? String(rawData.venue) : undefined,
          coach: rawData.coach?.name ? String(rawData.coach.name) : undefined,
          squad,
        },
      });
    } catch (err: unknown) {
      return res.status(400).json({
        ok: false,
        errorMessage: err instanceof Error ? err.message : 'Gagal menarik skuad tim.',
      });
    }
  });

  app.post('/api/proxy/sync-scores', async (req: Request, res: Response) => {
    try {
      const { workerUrl, provider, dates, forceRefresh } = req.body as {
        workerUrl?: string;
        provider?: string;
        dates?: string[];
        forceRefresh?: boolean;
      };

      const baseUrl = validateWorkerBaseUrl(workerUrl);
      const safeDates = Array.isArray(dates)
        ? Array.from(new Set(dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))).slice(0, 5)
        : [];

      if (safeDates.length === 0) {
        return res.json({ ok: true, data: { matches: [] } });
      }

      if (provider === 'api-football') {
        const rawList: unknown[] = [];
        for (const d of safeDates) {
          const url = buildFootballUrl(baseUrl, 'api-football', d, undefined, 1);
          const cacheKey = `sync::${url}`;
          let payload: any = null;
          if (!forceRefresh) {
            const hit = responseCache.get(cacheKey);
            if (hit && hit.expiresAt > Date.now()) payload = hit.data;
          }
          if (!payload) {
            const r = await fetchWorkerJson(url);
            if (r.ok && r.parsed) {
              payload = r.parsed;
              responseCache.set(cacheKey, {
                cachedAt: new Date().toISOString(),
                expiresAt: Date.now() + SCORES_CACHE_TTL_MS,
                data: payload,
                quota: r.quota,
                targetUrl: url,
              });
            }
          }
          if (payload && Array.isArray(payload.response)) {
            rawList.push(...payload.response);
          }
        }
        return res.json({ ok: true, rawList });
      }

      const sortedDates = [...safeDates].sort();
      const dateFrom = sortedDates[0];
      const dateTo = addDays(sortedDates[sortedDates.length - 1], 1);
      const targetUrl = `${baseUrl}/matches?dateFrom=${encodeURIComponent(dateFrom)}&dateTo=${encodeURIComponent(dateTo)}`;
      const cacheKey = `sync::${targetUrl}`;

      if (!forceRefresh) {
        const hit = responseCache.get(cacheKey);
        if (hit && hit.expiresAt > Date.now()) {
          return res.json({ ok: true, data: hit.data });
        }
      }

      const r = await fetchWorkerJson(targetUrl);
      if (!r.ok) {
        return res.status(r.status >= 400 && r.status < 600 ? r.status : 502).json({
          ok: false,
          errorMessage: r.errorMessage || 'Gagal menyinkronkan skor FT.',
        });
      }

      responseCache.set(cacheKey, {
        cachedAt: new Date().toISOString(),
        expiresAt: Date.now() + SCORES_CACHE_TTL_MS,
        data: r.parsed,
        quota: r.quota,
        targetUrl,
      });

      return res.json({ ok: true, data: r.parsed });
    } catch (err: unknown) {
      return res.status(400).json({
        ok: false,
        errorMessage: err instanceof Error ? err.message : 'Gagal menyinkronkan skor FT.',
      });
    }
  });

  app.post('/api/proxy/fixture-intel', async (req: Request, res: Response) => {
    try {
      const {
        intelWorkerUrl,
        sportmonksWorkerUrl,
        bsdWorkerUrl,
        date,
        home,
        away,
        includeStats,
        forceRefresh,
      } = req.body as {
        intelWorkerUrl?: string;
        sportmonksWorkerUrl?: string;
        bsdWorkerUrl?: string;
        date?: string;
        home?: string;
        away?: string;
        includeStats?: boolean;
        forceRefresh?: boolean;
      };

      const afBase =
        typeof intelWorkerUrl === 'string' && intelWorkerUrl.trim()
          ? validateWorkerBaseUrl(intelWorkerUrl)
          : '';
      const smBase =
        typeof sportmonksWorkerUrl === 'string' && sportmonksWorkerUrl.trim()
          ? validateWorkerBaseUrl(sportmonksWorkerUrl)
          : '';
      const bsdBase =
        typeof bsdWorkerUrl === 'string' && bsdWorkerUrl.trim()
          ? validateWorkerBaseUrl(bsdWorkerUrl)
          : '';

      if (!afBase && !smBase && !bsdBase) {
        return res.status(400).json({
          ok: false,
          errorMessage:
            'Minimal satu Worker intel (API-Football, Sportmonks V2, atau BSD V3) harus diisi di Setting / API.',
        });
      }

      const safeDate =
        typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
          ? date
          : new Date().toISOString().slice(0, 10);

      if (!home || !away) {
        return res.status(400).json({ ok: false, errorMessage: 'Nama tim Home dan Away wajib diisi.' });
      }

      let requestsUsed = 0;
      let lastQuota: Record<string, string | null> = {};

      const fetchIntelCached = async (targetUrl: string, ttlMs: number, bypass = false) => {
        const key = `intel::${targetUrl}`;
        if (!bypass) {
          const hit = responseCache.get(key);
          if (hit && hit.expiresAt > Date.now()) {
            const meta = sanitizeTargetForLog(targetUrl);
            recordProviderLog({
              provider: meta.provider,
              endpointType: meta.endpointType,
              targetPath: meta.targetPath,
              status: 200,
              ok: true,
              latencyMs: 0,
              fromCache: true,
            });
            return { ok: true, data: hit.data, quota: hit.quota, fromCache: true };
          }
        }
        requestsUsed += 1;
        const r = await fetchWorkerJson(targetUrl);
        if (r.quota && (r.quota.remaining || r.quota.limit)) lastQuota = r.quota;
        if (r.ok && r.parsed) {
          responseCache.set(key, {
            cachedAt: new Date().toISOString(),
            expiresAt: Date.now() + ttlMs,
            data: r.parsed,
            quota: r.quota,
            targetUrl,
          });
          return { ok: true, data: r.parsed, quota: r.quota, fromCache: false };
        }
        return { ok: false, errorMessage: r.errorMessage, status: r.status, rawText: r.rawText };
      };

      const sourcesUsed: string[] = [];
      let primaryFixtureId = 0;
      let homeLineup: any = null;
      let awayLineup: any = null;
      let injuries: Array<{
        side: 'home' | 'away';
        teamName: string;
        playerName: string;
        reason: string;
        type: string;
        role: ReturnType<typeof mapApiFootballPosToRole>;
      }> = [];
      let h2hSummary = '';
      let statsSummary: any = null;
      let hasXgData = false;

      // 1. Worker 1 (API-Football Primary)
      if (afBase) {
        const fixturesUrl = `${afBase}/fixtures?date=${encodeURIComponent(safeDate)}`;
        const dayFixturesRes = await fetchIntelCached(
          fixturesUrl,
          INTEL_DAY_CACHE_TTL_MS,
          Boolean(forceRefresh)
        );
        if (!dayFixturesRes.ok && !smBase && !bsdBase) {
          return res.status(502).json({
            ok: false,
            errorMessage: dayFixturesRes.errorMessage || 'Gagal mencari jadwal di Worker API-Football.',
            hint: buildDiagnosticHint(dayFixturesRes.status || 0, dayFixturesRes.rawText || '', 'football'),
          });
        }

        const fixtureList = Array.isArray((dayFixturesRes.data as any)?.response)
          ? ((dayFixturesRes.data as any).response as any[])
          : [];
        const matched = fixtureList.find((fx) => {
          const fh = String(fx?.teams?.home?.name || '');
          const fa = String(fx?.teams?.away?.name || '');
          return serverTeamsMatch(fh, home) && serverTeamsMatch(fa, away);
        });

        if (!matched?.fixture?.id && !smBase && !bsdBase) {
          return res.status(404).json({
            ok: false,
            errorMessage: `Pertandingan ${home} vs ${away} (${safeDate}) tidak ditemukan di API-Football.`,
          });
        }

        if (matched?.fixture?.id) {
          sourcesUsed.push('API-Football');
          const fixtureId = Number(matched.fixture.id);
          primaryFixtureId = fixtureId;
          const homeId = Number(matched.teams?.home?.id || 0);
          const awayId = Number(matched.teams?.away?.id || 0);

          const [lineupRes, injuryRes, h2hRes] = await Promise.all([
            fetchIntelCached(
              `${afBase}/fixtures/lineups?fixture=${fixtureId}`,
              LINEUP_CACHE_TTL_MS,
              Boolean(forceRefresh)
            ),
            fetchIntelCached(
              `${afBase}/injuries?fixture=${fixtureId}`,
              INJURY_CACHE_TTL_MS,
              Boolean(forceRefresh)
            ),
            homeId && awayId
              ? fetchIntelCached(
                  `${afBase}/fixtures/headtohead?h2h=${homeId}-${awayId}&last=5`,
                  INTEL_DAY_CACHE_TTL_MS,
                  Boolean(forceRefresh)
                )
              : Promise.resolve({ ok: false, data: null }),
          ]);

          const lineupArr = Array.isArray((lineupRes.data as any)?.response)
            ? ((lineupRes.data as any).response as any[])
            : [];

          const mapLineupTeam = (entry: any) => {
            if (!entry) return null;
            return {
              teamName: String(entry.team?.name || '-'),
              formation: String(entry.formation || '-'),
              coach: String(entry.coach?.name || '-'),
              starters: Array.isArray(entry.startXI)
                ? entry.startXI.map((x: any) => ({
                    id: Number(x?.player?.id || 0),
                    name: String(x?.player?.name || '-'),
                    pos: String(x?.player?.pos || ''),
                    number: typeof x?.player?.number === 'number' ? x.player.number : undefined,
                  }))
                : [],
              substitutes: Array.isArray(entry.substitutes)
                ? entry.substitutes.map((x: any) => ({
                    id: Number(x?.player?.id || 0),
                    name: String(x?.player?.name || '-'),
                    pos: String(x?.player?.pos || ''),
                    number: typeof x?.player?.number === 'number' ? x.player.number : undefined,
                  }))
                : [],
            };
          };

          const homeLineupRaw =
            lineupArr.find(
              (l) => Number(l?.team?.id) === homeId || serverTeamsMatch(l?.team?.name || '', home)
            ) || null;
          const awayLineupRaw =
            lineupArr.find(
              (l) => Number(l?.team?.id) === awayId || serverTeamsMatch(l?.team?.name || '', away)
            ) || null;

          homeLineup = mapLineupTeam(homeLineupRaw);
          awayLineup = mapLineupTeam(awayLineupRaw);

          const injuryArr = Array.isArray((injuryRes.data as any)?.response)
            ? ((injuryRes.data as any).response as any[])
            : [];
          injuries = injuryArr.map((inj) => {
            const injTeamId = Number(inj?.team?.id || 0);
            const injTeamName = String(inj?.team?.name || '-');
            const isHomeSide = injTeamId === homeId || serverTeamsMatch(injTeamName, home);
            return {
              side: (isHomeSide ? 'home' : 'away') as 'home' | 'away',
              teamName: injTeamName,
              playerName: String(inj?.player?.name || '-'),
              reason: String(inj?.player?.reason || 'Cedera/Absen'),
              type: String(inj?.player?.type || 'Missing'),
              role: mapApiFootballPosToRole(String(inj?.player?.type || inj?.player?.pos || '')),
            };
          });

          const h2hArr = Array.isArray((h2hRes.data as any)?.response)
            ? ((h2hRes.data as any).response as any[])
            : [];
          if (h2hArr.length > 0) {
            let hw = 0;
            let dr = 0;
            let aw = 0;
            let totalGoals = 0;
            h2hArr.forEach((m) => {
              const hg = m?.goals?.home;
              const ag = m?.goals?.away;
              if (typeof hg !== 'number' || typeof ag !== 'number') return;
              totalGoals += hg + ag;
              const fxHomeId = Number(m?.teams?.home?.id || 0);
              const homeScored = fxHomeId === homeId ? hg : ag;
              const awayScored = fxHomeId === homeId ? ag : hg;
              if (homeScored > awayScored) hw += 1;
              else if (homeScored === awayScored) dr += 1;
              else aw += 1;
            });
            const played = hw + dr + aw;
            if (played > 0) {
              h2hSummary = `${played} H2H terakhir: Home ${hw}W ${dr}D ${aw}L · Rata gol ${(totalGoals / played).toFixed(1)}`;
            }
          }

          if (includeStats && homeId && awayId) {
            const extractStatVal = (statsArr: any[], label: string): number | null => {
              const found = statsArr.find((s) =>
                String(s?.type || '').toLowerCase().includes(label.toLowerCase())
              );
              if (!found || found.value === null || found.value === undefined) return null;
              const num = Number(String(found.value).replace('%', '').trim());
              return Number.isFinite(num) ? num : null;
            };

            const getTeamLatestMatchStats = async (tId: number) => {
              const listRes = await fetchIntelCached(
                `${afBase}/fixtures?team=${tId}&last=2&status=FT`,
                INTEL_DAY_CACHE_TTL_MS
              );
              const list = Array.isArray((listRes.data as any)?.response)
                ? ((listRes.data as any).response as any[])
                : [];
              if (list.length === 0) return null;

              const corners: number[] = [];
              const cards: number[] = [];
              const shotsOn: number[] = [];
              const xgs: number[] = [];

              for (const fx of list.slice(0, 2)) {
                const fId = Number(fx?.fixture?.id || 0);
                if (!fId) continue;
                const stRes = await fetchIntelCached(
                  `${afBase}/fixtures/statistics?fixture=${fId}`,
                  INTEL_DAY_CACHE_TTL_MS
                );
                const stArr = Array.isArray((stRes.data as any)?.response)
                  ? ((stRes.data as any).response as any[])
                  : [];
                const teamBlock = stArr.find((b) => Number(b?.team?.id) === tId);
                const metrics = Array.isArray(teamBlock?.statistics) ? teamBlock.statistics : [];
                const c = extractStatVal(metrics, 'Corner Kicks');
                const yc = extractStatVal(metrics, 'Yellow Cards') ?? 0;
                const rc = extractStatVal(metrics, 'Red Cards') ?? 0;
                const sot = extractStatVal(metrics, 'Shots on Goal');
                const xg = extractStatVal(metrics, 'expected_goals');
                if (c !== null) corners.push(c);
                cards.push(yc + rc);
                if (sot !== null) shotsOn.push(sot);
                if (xg !== null) xgs.push(xg);
              }

              const avg = (arr: number[]) =>
                arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null;

              return {
                avgCorners: avg(corners),
                avgCards: avg(cards),
                avgShotsOnGoal: avg(shotsOn),
                avgXg: avg(xgs),
              };
            };

            const [hSt, aSt] = await Promise.all([
              getTeamLatestMatchStats(homeId),
              getTeamLatestMatchStats(awayId),
            ]);

            if (hSt || aSt) {
              const xgDiff =
                hSt?.avgXg != null && aSt?.avgXg != null
                  ? Number((hSt.avgXg - aSt.avgXg).toFixed(2))
                  : null;
              if (xgDiff !== null) hasXgData = true;
              statsSummary = {
                homeAvgCorners: hSt?.avgCorners ?? null,
                awayAvgCorners: aSt?.avgCorners ?? null,
                homeAvgCards: hSt?.avgCards ?? null,
                awayAvgCards: aSt?.avgCards ?? null,
                homeAvgShotsOnGoal: hSt?.avgShotsOnGoal ?? null,
                awayAvgShotsOnGoal: aSt?.avgShotsOnGoal ?? null,
                xgDiff,
              };
            }
          }
        }
      }

      // 2. Worker 4 (Sportmonks V2 Cadangan Lineup — ONLY if lineups still missing; NEVER calls /xg, /injuries, /odds)
      if (smBase && !homeLineup && !awayLineup) {
        const smFixturesRes = await fetchIntelCached(
          `${smBase}/fixtures?date=${encodeURIComponent(safeDate)}`,
          INTEL_DAY_CACHE_TTL_MS,
          Boolean(forceRefresh)
        );
        const smList = Array.isArray((smFixturesRes.data as any)?.data)
          ? ((smFixturesRes.data as any).data as any[])
          : [];
        const smMatched = smList.find((fx) => {
          const parts = Array.isArray(fx?.participants) ? (fx.participants as any[]) : [];
          const homePart = parts.find((p) => p?.meta?.location === 'home');
          const awayPart = parts.find((p) => p?.meta?.location === 'away');
          if (homePart?.name && awayPart?.name) {
            return (
              serverTeamsMatch(String(homePart.name), home) &&
              serverTeamsMatch(String(awayPart.name), away)
            );
          }
          const rawName = String(fx?.name || '');
          const vsSplit = rawName.split(/\s+vs\.?\s+/i);
          if (vsSplit.length === 2) {
            return serverTeamsMatch(vsSplit[0], home) && serverTeamsMatch(vsSplit[1], away);
          }
          return false;
        });

        if (smMatched?.id) {
          const smId = Number(smMatched.id);
          if (!primaryFixtureId) primaryFixtureId = smId;
          const smLineupRes = await fetchIntelCached(
            `${smBase}/lineups?fixture_id=${smId}`,
            LINEUP_CACHE_TTL_MS,
            Boolean(forceRefresh)
          );
          const smData = (smLineupRes.data as any)?.data;
          const smLineups = Array.isArray(smData?.lineups) ? (smData.lineups as any[]) : [];
          const smParts = Array.isArray(smData?.participants)
            ? (smData.participants as any[])
            : Array.isArray(smMatched?.participants)
              ? (smMatched.participants as any[])
              : [];
          const smHomePart =
            smParts.find((p) => p?.meta?.location === 'home') ||
            smParts.find((p) => serverTeamsMatch(String(p?.name || ''), home));
          const smAwayPart =
            smParts.find((p) => p?.meta?.location === 'away') ||
            smParts.find((p) => serverTeamsMatch(String(p?.name || ''), away));

          const buildSmLineup = (part: any, fallbackName: string) => {
            if (!part?.id) return null;
            const tId = Number(part.id);
            const teamPlayers = smLineups.filter((l) => Number(l?.team_id) === tId);
            if (teamPlayers.length === 0) return null;
            const startersRaw = teamPlayers.filter((l) => Number(l?.type_id) === 11);
            const subsRaw = teamPlayers.filter((l) => Number(l?.type_id) === 12);
            const mapPlayer = (p: any) => ({
              id: Number(p?.player_id || 0),
              name: String(p?.player_name || '-'),
              pos: mapSportmonksPositionId(p?.position_id),
              number: typeof p?.jersey_number === 'number' ? p.jersey_number : undefined,
            });
            return {
              teamName: String(part?.name || fallbackName),
              formation: '-',
              coach: '-',
              starters: (startersRaw.length > 0 ? startersRaw : teamPlayers.slice(0, 11)).map(mapPlayer),
              substitutes: subsRaw.map(mapPlayer),
            };
          };

          const smHomeL = buildSmLineup(smHomePart, home);
          const smAwayL = buildSmLineup(smAwayPart, away);
          if (smHomeL || smAwayL) {
            homeLineup = smHomeL;
            awayLineup = smAwayL;
            sourcesUsed.push('Sportmonks V2 (Lineup Cadangan)');
          }
        }
      }

      // 3. Worker 5 (BSD V3 Cadangan xG Lapis 4 + Injuries Lapis 2 — ONLY using BSD 6-digit match_id)
      const needsBsdInjuries = Boolean(bsdBase && injuries.length === 0);
      const needsBsdXg = Boolean(bsdBase && includeStats && statsSummary?.xgDiff == null);
      if (bsdBase && (needsBsdInjuries || needsBsdXg)) {
        const nextDay = addDays(safeDate, 1);
        const bsdFixturesRes = await fetchIntelCached(
          `${bsdBase}/fixtures?date_from=${encodeURIComponent(safeDate)}&date_to=${encodeURIComponent(nextDay)}&limit=100`,
          INTEL_DAY_CACHE_TTL_MS,
          Boolean(forceRefresh)
        );
        let bsdResults = Array.isArray((bsdFixturesRes.data as any)?.results)
          ? ((bsdFixturesRes.data as any).results as any[])
          : [];
        let bsdMatched = bsdResults.find(
          (fx) =>
            serverTeamsMatch(String(fx?.home_team || ''), home) &&
            serverTeamsMatch(String(fx?.away_team || ''), away)
        );

        // If paginated beyond first 100 and not matched yet, fetch page 2 once
        if (!bsdMatched && typeof (bsdFixturesRes.data as any)?.next === 'string') {
          const bsdPage2Res = await fetchIntelCached(
            `${bsdBase}/fixtures?date_from=${encodeURIComponent(safeDate)}&date_to=${encodeURIComponent(nextDay)}&limit=100&offset=100`,
            INTEL_DAY_CACHE_TTL_MS,
            Boolean(forceRefresh)
          );
          const page2List = Array.isArray((bsdPage2Res.data as any)?.results)
            ? ((bsdPage2Res.data as any).results as any[])
            : [];
          bsdMatched = page2List.find(
            (fx) =>
              serverTeamsMatch(String(fx?.home_team || ''), home) &&
              serverTeamsMatch(String(fx?.away_team || ''), away)
          );
        }

        if (bsdMatched?.id) {
          const bsdId = Number(bsdMatched.id);
          if (!primaryFixtureId) primaryFixtureId = bsdId;

          const [bsdInjRes, bsdXgRes] = await Promise.all([
            needsBsdInjuries
              ? fetchIntelCached(
                  `${bsdBase}/injuries?match_id=${bsdId}`,
                  INJURY_CACHE_TTL_MS,
                  Boolean(forceRefresh)
                )
              : Promise.resolve(null),
            needsBsdXg
              ? fetchIntelCached(
                  `${bsdBase}/xg?match_id=${bsdId}`,
                  INTEL_DAY_CACHE_TTL_MS,
                  Boolean(forceRefresh)
                )
              : Promise.resolve(null),
          ]);

          if (bsdInjRes && bsdInjRes.ok && bsdInjRes.data && injuries.length === 0) {
            const d = bsdInjRes.data as any;
            const rawInj = Array.isArray(d.injuries)
              ? d.injuries
              : Array.isArray(d.unavailable_players)
                ? d.unavailable_players
                : Array.isArray(d.absences)
                  ? d.absences
                  : Array.isArray(d.results)
                    ? d.results
                    : [];
            if (rawInj.length > 0) {
              injuries = rawInj.map((item: any) => {
                const tName = String(item?.team_name || item?.team || '-');
                const sideVal = String(item?.side || '').toLowerCase();
                const isHomeSide =
                  sideVal === 'home' ||
                  (sideVal !== 'away' && serverTeamsMatch(tName, home));
                return {
                  side: (isHomeSide ? 'home' : 'away') as 'home' | 'away',
                  teamName: tName !== '-' ? tName : isHomeSide ? home : away,
                  playerName: String(item?.player_name || item?.player || item?.name || '-'),
                  reason: String(item?.reason || item?.status || 'Absen/Cedera'),
                  type: String(item?.type || 'Missing'),
                  role: mapApiFootballPosToRole(String(item?.position || item?.pos || '')),
                };
              });
              sourcesUsed.push('BSD V3 (Injuries)');
            }
          }

          if (bsdXgRes && bsdXgRes.ok && bsdXgRes.data) {
            const xObj = bsdXgRes.data as any;
            // has_xg=false when pre-match or non-major league is normal -> stay with Goals M1/M2
            if (xObj.has_xg === true) {
              const homeXg =
                toFiniteNumberOrNull(xObj.home_xg) ??
                toFiniteNumberOrNull(xObj.xg_home) ??
                toFiniteNumberOrNull(xObj.home?.xg) ??
                toFiniteNumberOrNull(bsdMatched.home_xg);
              const awayXg =
                toFiniteNumberOrNull(xObj.away_xg) ??
                toFiniteNumberOrNull(xObj.xg_away) ??
                toFiniteNumberOrNull(xObj.away?.xg) ??
                toFiniteNumberOrNull(bsdMatched.away_xg);

              if (homeXg !== null && awayXg !== null) {
                hasXgData = true;
                const xgDiff = Number((homeXg - awayXg).toFixed(2));
                statsSummary = {
                  homeAvgCorners: statsSummary?.homeAvgCorners ?? null,
                  awayAvgCorners: statsSummary?.awayAvgCorners ?? null,
                  homeAvgCards: statsSummary?.homeAvgCards ?? null,
                  awayAvgCards: statsSummary?.awayAvgCards ?? null,
                  homeAvgShotsOnGoal: statsSummary?.homeAvgShotsOnGoal ?? null,
                  awayAvgShotsOnGoal: statsSummary?.awayAvgShotsOnGoal ?? null,
                  xgDiff,
                };
                sourcesUsed.push('BSD V3 (xG)');
              }
            }
          }
        }
      }

      if (sourcesUsed.length === 0 && !homeLineup && !awayLineup && injuries.length === 0 && !statsSummary) {
        return res.status(404).json({
          ok: false,
          errorMessage: `Pertandingan ${home} vs ${away} (${safeDate}) belum ditemukan atau intel belum tersedia di Worker aktif.`,
        });
      }

      return res.json({
        ok: true,
        requestsUsed,
        quota: lastQuota,
        intel: {
          fixtureId: primaryFixtureId,
          fetchedAt: new Date().toISOString(),
          sourcesUsed: Array.from(new Set(sourcesUsed)),
          hasXgData,
          lineupAvailable: Boolean(homeLineup || awayLineup),
          homeLineup,
          awayLineup,
          injuries,
          h2hSummary,
          statsSummary,
        },
      });
    } catch (err: unknown) {
      return res.status(400).json({
        ok: false,
        errorMessage: err instanceof Error ? err.message : 'Gagal menarik intel pertandingan.',
      });
    }
  });

  // Worker 5 (BSD V3) Odds Cadangan — ONLY called for matches still missing Worker 2 Odds
  app.post('/api/proxy/bsd-odds', async (req: Request, res: Response) => {
    try {
      const { bsdWorkerUrl, date, targets, forceRefresh } = req.body as {
        bsdWorkerUrl?: string;
        date?: string;
        targets?: Array<{ matchId: string; home: string; away: string }>;
        forceRefresh?: boolean;
      };

      const bsdBase = validateWorkerBaseUrl(bsdWorkerUrl);
      const safeDate =
        typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
          ? date
          : new Date().toISOString().slice(0, 10);
      const safeTargets = Array.isArray(targets) ? targets.slice(0, 6) : [];
      if (safeTargets.length === 0) {
        return res.json({ ok: true, oddsByMatchId: {}, matchedCount: 0 });
      }

      const fetchBsdCached = async (targetUrl: string, ttlMs: number) => {
        const key = `bsd::${targetUrl}`;
        if (!forceRefresh) {
          const hit = responseCache.get(key);
          if (hit && hit.expiresAt > Date.now()) {
            const meta = sanitizeTargetForLog(targetUrl);
            recordProviderLog({
              provider: meta.provider,
              endpointType: meta.endpointType,
              targetPath: meta.targetPath,
              status: 200,
              ok: true,
              latencyMs: 0,
              fromCache: true,
            });
            return { ok: true, data: hit.data };
          }
        }
        const r = await fetchWorkerJson(targetUrl);
        if (r.ok && r.parsed) {
          responseCache.set(key, {
            cachedAt: new Date().toISOString(),
            expiresAt: Date.now() + ttlMs,
            data: r.parsed,
            quota: r.quota,
            targetUrl,
          });
          return { ok: true, data: r.parsed };
        }
        return { ok: false, data: null };
      };

      const nextDay = addDays(safeDate, 1);
      const fixturesRes = await fetchBsdCached(
        `${bsdBase}/fixtures?date_from=${encodeURIComponent(safeDate)}&date_to=${encodeURIComponent(nextDay)}&limit=100`,
        INTEL_DAY_CACHE_TTL_MS
      );
      const bsdFixtures = Array.isArray((fixturesRes.data as any)?.results)
        ? ((fixturesRes.data as any).results as any[])
        : [];

      const oddsByMatchId: Record<string, Record<string, unknown>> = {};
      let matchedCount = 0;

      for (const t of safeTargets) {
        if (!t?.matchId || !t?.home || !t?.away) continue;
        const found = bsdFixtures.find(
          (fx) =>
            serverTeamsMatch(String(fx?.home_team || ''), t.home) &&
            serverTeamsMatch(String(fx?.away_team || ''), t.away)
        );
        if (!found?.id) continue;

        const bsdId = Number(found.id);
        const oddRes = await fetchBsdCached(
          `${bsdBase}/odds?match_id=${bsdId}`,
          DEFAULT_CACHE_TTL_MS
        );
        const oddPayload = oddRes.ok ? (oddRes.data as any) : null;
        const o = oddPayload?.odds;
        if (!o || typeof o !== 'object') continue;

        const home1x2 = toFiniteNumberOrNull(o.home_win);
        const draw1x2 = toFiniteNumberOrNull(o.draw);
        const away1x2 = toFiniteNumberOrNull(o.away_win);
        const overOdds = toFiniteNumberOrNull(o.over_25_goals);
        const underOdds = toFiniteNumberOrNull(o.under_25_goals);

        if (home1x2 == null && draw1x2 == null && away1x2 == null && overOdds == null) {
          continue;
        }

        matchedCount += 1;
        oddsByMatchId[t.matchId] = {
          eventId: `bsd-${bsdId}`,
          bookmaker: 'BSD Multi-Bookmaker',
          bookmakerKey: 'bsd-v3',
          lastUpdate: typeof oddPayload?.last_update_at === 'string' ? oddPayload.last_update_at : new Date().toISOString(),
          fetchedAt: new Date().toISOString(),
          home1x2,
          draw1x2,
          away1x2,
          ouLine: overOdds != null || underOdds != null ? 2.5 : null,
          overOdds,
          underOdds,
        };
      }

      return res.json({
        ok: true,
        matchedCount,
        oddsByMatchId,
      });
    } catch (err: unknown) {
      return res.status(400).json({
        ok: false,
        errorMessage: err instanceof Error ? err.message : 'Gagal menarik odds cadangan BSD V3.',
      });
    }
  });

  const runOddsTrackerCycle = async () => {
    if (!oddsTrackerState.enabled || !oddsTrackerState.workerUrl) return;
    for (const sk of oddsTrackerState.sportKeys.slice(0, 3)) {
      const urls = buildOddsCandidateUrls(
        oddsTrackerState.workerUrl,
        sk,
        oddsTrackerState.regions,
        oddsTrackerState.markets,
        oddsTrackerState.pathMode
      );
      let r = await fetchWorkerJson(urls[0]);
      for (let i = 1; i < urls.length && !r.ok; i += 1) {
        if (r.status === 401 || r.status === 403 || r.status === 429) break;
        r = await fetchWorkerJson(urls[i]);
      }
      oddsTrackerState.lastRunAt = new Date().toISOString();
      oddsTrackerState.runsCount += 1;
      if (r.quota?.remaining) {
        oddsTrackerState.lastQuotaRemaining = r.quota.remaining;
        if (Number(r.quota.remaining) < 20) {
          oddsTrackerState.enabled = false;
          oddsTrackerState.lastStatus = 'Dijeda otomatis (sisa kuota Odds < 20)';
          if (oddsTrackerTimer) {
            clearInterval(oddsTrackerTimer);
            oddsTrackerTimer = null;
          }
          schedulePersistRuntimeStore();
          return;
        }
      }
      if (r.ok && r.parsed) {
        recordOddsTimeline(r.parsed, sk);
        oddsTrackerState.lastStatus = `Sukses memantau ${sk}`;
      } else {
        oddsTrackerState.lastStatus = r.errorMessage || `Gagal memantau ${sk}`;
      }
    }
    schedulePersistRuntimeStore();
  };

  const syncOddsTrackerSchedule = () => {
    if (oddsTrackerTimer) {
      clearInterval(oddsTrackerTimer);
      oddsTrackerTimer = null;
    }
    if (oddsTrackerState.enabled && oddsTrackerState.workerUrl) {
      oddsTrackerTimer = setInterval(
        runOddsTrackerCycle,
        Math.max(15, Math.min(60, Number(oddsTrackerState.intervalMinutes) || 25)) * 60 * 1000
      );
    }
  };

  syncOddsTrackerSchedule();

  app.get('/api/odds-tracker/status', (_req: Request, res: Response) => {
    const timeline: Record<string, any> = {};
    oddsTimelineStore.forEach((val, key) => {
      timeline[key] = val;
    });
    res.json({
      ok: true,
      tracker: oddsTrackerState,
      trackedEventsCount: oddsTimelineStore.size,
      timeline,
    });
  });

  app.post('/api/odds-tracker/config', async (req: Request, res: Response) => {
    try {
      const { enabled, workerUrl, sportKeys, regions, markets, pathMode, intervalMinutes } =
        req.body as Partial<OddsTrackerState>;

      if (enabled) {
        const validUrl = validateWorkerBaseUrl(workerUrl || oddsTrackerState.workerUrl);
        oddsTrackerState = {
          ...oddsTrackerState,
          enabled: true,
          workerUrl: validUrl,
          sportKeys:
            Array.isArray(sportKeys) && sportKeys.length > 0
              ? sportKeys.slice(0, 3)
              : oddsTrackerState.sportKeys,
          regions: regions || oddsTrackerState.regions,
          markets: markets || oddsTrackerState.markets,
          pathMode: pathMode || oddsTrackerState.pathMode,
          intervalMinutes: Math.max(15, Math.min(60, Number(intervalMinutes) || 25)),
          lastStatus: 'Aktif memantau pergerakan odds',
        };
      } else {
        oddsTrackerState = {
          ...oddsTrackerState,
          enabled: false,
          lastStatus: 'Nonaktif',
        };
      }

      syncOddsTrackerSchedule();
      schedulePersistRuntimeStore();
      return res.json({ ok: true, tracker: oddsTrackerState });
    } catch (err: unknown) {
      return res.status(400).json({
        ok: false,
        errorMessage: err instanceof Error ? err.message : 'Gagal mengatur pelacak odds.',
      });
    }
  });

  const runDailyScheduleWarmup = async (force = false) => {
    if (!dailySyncState.enabled || !dailySyncState.footballWorkerUrl) return;
    const todayWib = getJakartaTodayIso();
    const lastMs = dailySyncState.lastSyncedAt ? Date.parse(dailySyncState.lastSyncedAt) : 0;
    const stale = !lastMs || Date.now() - lastMs > 1000 * 60 * 60 * 4;
    if (!force && dailySyncState.lastSyncedDate === todayWib && !stale) return;

    try {
      const baseUrl = validateWorkerBaseUrl(dailySyncState.footballWorkerUrl);
      const targetUrl = buildFootballUrl(
        baseUrl,
        dailySyncState.footballProvider || 'football-data',
        todayWib,
        undefined,
        2
      );
      const r = await fetchWorkerJson(targetUrl);
      if (r.ok && r.parsed) {
        const nowIso = new Date().toISOString();
        responseCache.set(`matches::${targetUrl}`, {
          cachedAt: nowIso,
          expiresAt: Date.now() + DEFAULT_CACHE_TTL_MS,
          data: r.parsed,
          quota: r.quota,
          targetUrl,
        });
        const count = Array.isArray((r.parsed as any)?.matches)
          ? (r.parsed as any).matches.length
          : Array.isArray((r.parsed as any)?.response)
            ? (r.parsed as any).response.length
            : 0;
        dailySyncState = {
          ...dailySyncState,
          lastSyncedDate: todayWib,
          lastSyncedAt: nowIso,
          lastMatchCount: count,
          lastStatus: `Auto-update harian sukses (${count} match)`,
        };
        schedulePersistRuntimeStore();
      } else {
        dailySyncState.lastStatus = r.errorMessage || 'Menunggu jadwal berikutnya';
        schedulePersistRuntimeStore();
      }
    } catch {
      // non-fatal
    }
  };

  setTimeout(() => {
    void runDailyScheduleWarmup(false);
  }, 4000);
  setInterval(() => {
    void runDailyScheduleWarmup(false);
  }, 1000 * 60 * 15);

  app.get('/api/daily-status', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      jakartaToday: getJakartaTodayIso(),
      daily: dailySyncState,
    });
  });

  app.post('/api/daily-config', async (req: Request, res: Response) => {
    try {
      const { enabled, footballWorkerUrl, footballProvider, oddsWorkerUrl, triggerNow } =
        req.body as Partial<DailySyncState> & { triggerNow?: boolean };

      dailySyncState = {
        ...dailySyncState,
        enabled: enabled !== undefined ? Boolean(enabled) : dailySyncState.enabled,
        footballWorkerUrl: footballWorkerUrl
          ? validateWorkerBaseUrl(footballWorkerUrl)
          : dailySyncState.footballWorkerUrl,
        footballProvider: footballProvider || dailySyncState.footballProvider,
        oddsWorkerUrl: oddsWorkerUrl
          ? validateWorkerBaseUrl(oddsWorkerUrl)
          : dailySyncState.oddsWorkerUrl,
      };
      schedulePersistRuntimeStore();
      if (triggerNow) {
        await runDailyScheduleWarmup(true);
      }
      return res.json({
        ok: true,
        jakartaToday: getJakartaTodayIso(),
        daily: dailySyncState,
      });
    } catch (err: unknown) {
      return res.status(400).json({
        ok: false,
        errorMessage: err instanceof Error ? err.message : 'Gagal memperbarui pengaturan harian.',
      });
    }
  });

  app.get('/api/data-center', (_req: Request, res: Response) => {
    const liveReqCount = Math.max(0, providerStats.totalRequests - providerStats.cacheHitCount);
    res.json({
      ok: true,
      dataCenter: {
        generatedAt: new Date().toISOString(),
        freshnessPolicies: [
          { dataType: 'Jadwal & Fixture', ttlLabel: '30 menit cache', maxStaleMinutes: 120 },
          { dataType: 'Bursa Odds API', ttlLabel: '30 menit cache · Fresh ≤60m', maxStaleMinutes: 60 },
          { dataType: 'Lineup H-1 Jam', ttlLabel: '15 menit cache · Fresh ≤15m', maxStaleMinutes: 15 },
          { dataType: 'Klasemen Liga', ttlLabel: '6 jam cache · Fresh ≤360m', maxStaleMinutes: 360 },
          { dataType: 'Skor FT Live/Sync', ttlLabel: '5 menit cache · Fresh ≤10m', maxStaleMinutes: 10 },
        ],
        cacheEntriesCount: responseCache.size,
        trackedOddsEventsCount: oddsTimelineStore.size,
        dailySync: {
          enabled: dailySyncState.enabled,
          lastSyncedDate: dailySyncState.lastSyncedDate,
          lastSyncedAt: dailySyncState.lastSyncedAt,
          lastMatchCount: dailySyncState.lastMatchCount,
          lastStatus: dailySyncState.lastStatus,
        },
        oddsTracker: {
          enabled: oddsTrackerState.enabled,
          lastRunAt: oddsTrackerState.lastRunAt,
          lastStatus: oddsTrackerState.lastStatus,
          lastQuotaRemaining: oddsTrackerState.lastQuotaRemaining,
          runsCount: oddsTrackerState.runsCount,
        },
        providerHealthSummary: {
          totalRequests: providerStats.totalRequests,
          successCount: providerStats.successCount,
          failureCount: providerStats.failureCount,
          cacheHitCount: providerStats.cacheHitCount,
          avgLatencyMs:
            liveReqCount > 0 ? Math.round(providerStats.latencySumMs / liveReqCount) : 0,
        },
        logs: providerHealthLogs.slice(0, 25),
      },
    });
  });

  app.get('/api/store', (_req: Request, res: Response) => {
    res.json({ ok: true, data: serverWorkspaceStore });
  });

  app.get('/api/store/backup', (_req: Request, res: Response) => {
    const timelineObj: Record<string, Record<string, any>> = {};
    oddsTimelineStore.forEach((v, k) => {
      timelineObj[k] = v;
    });
    res.json({
      ok: true,
      exportedAt: new Date().toISOString(),
      workspaceStore: serverWorkspaceStore,
      dailySync: dailySyncState,
      oddsTracker: oddsTrackerState,
      oddsTimelineCount: oddsTimelineStore.size,
      oddsTimeline: timelineObj,
    });
  });

  app.post('/api/store', (req: Request, res: Response) => {
    if (req.body && typeof req.body === 'object') {
      const incoming = req.body as Record<string, unknown>;
      const mergeArrayById = (existingVal: unknown, incomingVal: unknown) => {
        if (!Array.isArray(incomingVal)) return existingVal;
        if (!Array.isArray(existingVal) || existingVal.length === 0) return incomingVal;
        const map = new Map<string, any>();
        existingVal.forEach((item: any) => {
          if (item && typeof item === 'object' && item.id) map.set(String(item.id), item);
        });
        incomingVal.forEach((item: any) => {
          if (item && typeof item === 'object' && item.id) {
            const id = String(item.id);
            const prev = map.get(id);
            map.set(id, prev ? { ...prev, ...item } : item);
          }
        });
        return Array.from(map.values());
      };

      serverWorkspaceStore = {
        ...serverWorkspaceStore,
        ...incoming,
        // Never allow accidental wipe of archived history arrays during store sync
        historyPicks: mergeArrayById(serverWorkspaceStore.historyPicks, incoming.historyPicks),
        historyParlays: mergeArrayById(serverWorkspaceStore.historyParlays, incoming.historyParlays),
      };
      schedulePersistRuntimeStore();
    }
    res.json({ ok: true });
  });


  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BOLA OM SAUDI server running on port ${PORT}`);
  });
}

startServer();
