import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Layers,
  Plus,
  Radio,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import type {
  AngineAnalysis,
  ApiSettings,
  FixtureIntelData,
  LeagueStandingsData,
  MatchItem,
  OddsHistoryEntry,
  QuotaInfo,
} from '../types/bola';
import {
  formatIndonesianDate,
  getMarketLabel,
  getMinutesUntilKickoff,
  mapLeagueToOddsSportKey,
  mergeOddsIntoMatches,
  parseMatchesPayload,
  parseStandingsPayload,
  SAMPLE_FOOTBALL_DATA,
  SAMPLE_ODDS_DATA,
} from '../utils/parsers';
import {
  applyFixtureIntelToInputs,
  buildAutoAngineAnalysis,
  buildMatchInputFingerprint,
  enrichMatchesWithAutoAngine,
  enrichMatchesWithAutoAngineWithStats,
  getMatchDataStatuses,
  type EnrichRunStats,
} from '../utils/autoStats';
import {
  loadAutoDailyEnabled,
  loadLastDailySyncDate,
  saveAutoDailyEnabled,
  saveLastDailySyncDate,
} from '../utils/storage';
import {
  calculateAngineKesatuan,
  createDefaultFormulaInputs,
  type AngineCalculationResult,
  type AngineFormulaInputs,
} from '../utils/angineEngine';
import { computeProbabilityModel } from '../utils/probabilityEngine';
import { evaluateMarketAndRisk } from '../utils/marketRiskEngine';
import { BedahMatchPanel } from './BedahMatchPanel';

const ODDS_LEAGUE_OPTIONS = [
  { value: 'AUTO_TABLE', label: 'Otomatis Semua Liga di Tabel' },
  { value: 'soccer_epl', label: 'Premier League (soccer_epl)' },
  { value: 'soccer_spain_la_liga', label: 'La Liga (soccer_spain_la_liga)' },
  { value: 'soccer_italy_serie_a', label: 'Serie A (soccer_italy_serie_a)' },
  { value: 'soccer_germany_bundesliga', label: 'Bundesliga (soccer_germany_bundesliga)' },
  { value: 'soccer_france_ligue_one', label: 'Ligue 1 (soccer_france_ligue_one)' },
  { value: 'soccer_uefa_champs_league', label: 'Champions League (soccer_uefa_champs_league)' },
  { value: 'soccer_brazil_campeonato', label: 'Brasileirão Série A (soccer_brazil_campeonato)' },
  { value: 'upcoming', label: 'Semua Liga Terdekat (upcoming)' },
];

interface MatchesWorkspaceProps {
  matches: MatchItem[];
  setMatches: React.Dispatch<React.SetStateAction<MatchItem[]>>;
  settings: ApiSettings;
  todayIso: string;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  standingsByLeague: Record<string, LeagueStandingsData>;
  setStandingsByLeague: React.Dispatch<React.SetStateAction<Record<string, LeagueStandingsData>>>;
  savedMatchIds: Set<string>;
  onSavePick: (match: MatchItem, analysis: AngineAnalysis) => void;
  onSaveManyPicks: (items: { match: MatchItem; analysis: AngineAnalysis }[]) => void;
  onAddToParlay: (match: MatchItem, analysis: AngineAnalysis) => void;
  onUpdateMatchAnalysis?: (
    matchId: string,
    autoInputs: AngineFormulaInputs,
    autoResult: AngineCalculationResult,
    intel?: FixtureIntelData | null
  ) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onOpenSettings: () => void;
}

function addDaysIso(yyyyMmDd: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd)) return yyyyMmDd;
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export const MatchesWorkspace: React.FC<MatchesWorkspaceProps> = ({
  matches,
  setMatches,
  settings,
  todayIso,
  selectedDate,
  setSelectedDate,
  standingsByLeague,
  setStandingsByLeague,
  savedMatchIds,
  onSavePick,
  onSaveManyPicks,
  onAddToParlay,
  onUpdateMatchAnalysis,
  onNotify,
  onOpenSettings,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [leagueFilter, setLeagueFilter] = useState('ALL');
  const [dayFilter, setDayFilter] = useState<'ALL' | 'DAY1' | 'DAY2'>('ALL');
  const [decisionFilter, setDecisionFilter] = useState<'ALL' | 'PLAYABLE' | 'SKIP' | 'H1'>('ALL');
  const [rangeDays, setRangeDays] = useState<1 | 2 | 3>(2);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [selectedOddsSport, setSelectedOddsSport] = useState<string>('AUTO_TABLE');

  const [isFetchingMatches, setIsFetchingMatches] = useState(false);
  const [forceBypassCache, setForceBypassCache] = useState(false);
  const [autoDailyEnabled, setAutoDailyEnabled] = useState<boolean>(() => loadAutoDailyEnabled());
  const [lastDailyDate, setLastDailyDate] = useState<string>(() => loadLastDailySyncDate());
  const [fetchError, setFetchError] = useState<{ message: string; hint?: string } | null>(null);
  const [cacheInfo, setCacheInfo] = useState<string>('');
  const [recalcStats, setRecalcStats] = useState<EnrichRunStats | null>(null);
  const [quotaInfo, setQuotaInfo] = useState<QuotaInfo | null>(null);

  const [trackerEnabled, setTrackerEnabled] = useState(false);
  const [trackerStatus, setTrackerStatus] = useState('');
  const [togglingTracker, setTogglingTracker] = useState(false);
  const [checkingRadarH1, setCheckingRadarH1] = useState(false);

  const [toolsOpen, setToolsOpen] = useState(false);
  const [manualJson, setManualJson] = useState('');
  const autoDailyTriggeredKeyRef = useRef<string>('');

  useEffect(() => {
    let active = true;
    fetch('/api/odds-tracker/status')
      .then((r) => r.json())
      .then((json) => {
        if (!active || !json?.ok || !json.tracker) return;
        setTrackerEnabled(Boolean(json.tracker.enabled));
        setTrackerStatus(String(json.tracker.lastStatus || ''));
      })
      .catch(() => {
        // silent
      });
    return () => {
      active = false;
    };
  }, []);

  const tomorrowDate = useMemo(() => addDaysIso(selectedDate, 1), [selectedDate]);

  const hasMultipleDays = useMemo(() => {
    const dates = new Set(matches.map((m) => m.date).filter((d) => d && d !== '-'));
    return dates.size > 1;
  }, [matches]);

  const leagues = useMemo(() => {
    const set = new Set<string>();
    matches.forEach((m) => {
      if (m.league && m.league !== '-') set.add(m.league);
    });
    return Array.from(set).sort();
  }, [matches]);

  const summary = useMemo(() => {
    let playable = 0;
    let skipped = 0;
    let radarH1 = 0;
    matches.forEach((m) => {
      const dec = m.autoResult?.decision;
      if (dec === 'GAS' || dec === 'GANTI') playable += 1;
      else skipped += 1;
      const mins = getMinutesUntilKickoff(m.utcDate);
      if (mins !== null && mins > -10 && mins <= 90) radarH1 += 1;
    });
    return { total: matches.length, playable, skipped, radarH1 };
  }, [matches]);

  const filteredMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return matches.filter((m) => {
      if (leagueFilter !== 'ALL' && m.league !== leagueFilter) return false;
      if (dayFilter === 'DAY1' && m.date !== selectedDate) return false;
      if (dayFilter === 'DAY2' && m.date !== tomorrowDate) return false;
      if (decisionFilter === 'PLAYABLE') {
        const d = m.autoResult?.decision;
        if (d !== 'GAS' && d !== 'GANTI') return false;
      } else if (decisionFilter === 'SKIP') {
        if (m.autoResult?.decision === 'GAS' || m.autoResult?.decision === 'GANTI') return false;
      } else if (decisionFilter === 'H1') {
        const mins = getMinutesUntilKickoff(m.utcDate);
        if (mins === null || mins < -10 || mins > 90) return false;
      }
      if (q) {
        const hay = `${m.home} ${m.away} ${m.league}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [matches, leagueFilter, dayFilter, selectedDate, tomorrowDate, decisionFilter, searchQuery]);

  const selectedMatch = useMemo(
    () => matches.find((m) => m.id === selectedMatchId) || null,
    [matches, selectedMatchId]
  );

  const fetchOddsForMatches = async (
    baseMatches: MatchItem[],
    bypassCache: boolean
  ): Promise<{
    updated: MatchItem[];
    matchedCount: number;
    lastQuota?: QuotaInfo;
    oddsHistoryMap: Record<string, OddsHistoryEntry>;
    oddsError?: { message: string; hint?: string };
  }> => {
    let sportKeys: string[] = [];
    if (selectedOddsSport === 'AUTO_TABLE' && baseMatches.length > 0) {
      const detected = new Set<string>();
      baseMatches.forEach((m) => {
        const mapped = mapLeagueToOddsSportKey(m.leagueCode, m.league);
        if (mapped) detected.add(mapped);
      });
      sportKeys = Array.from(detected).slice(0, 6);
      if (sportKeys.length === 0) sportKeys = [settings.oddsSportKey || 'soccer_epl'];
    } else {
      sportKeys = [
        selectedOddsSport === 'AUTO_TABLE'
          ? settings.oddsSportKey || 'soccer_epl'
          : selectedOddsSport,
      ];
    }

    let currentMatches = baseMatches;
    let totalMatched = 0;
    let lastQuota: QuotaInfo | undefined;
    let combinedHistory: Record<string, OddsHistoryEntry> = {};
    let succeededAny = false;
    let firstError: { message: string; hint?: string } | undefined;

    if (settings.oddsWorkerUrl.trim()) {
      for (const sk of sportKeys) {
        try {
          const res = await fetch('/api/proxy/odds', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              workerUrl: settings.oddsWorkerUrl,
              sportKey: sk,
              regions: settings.oddsRegions,
              markets: settings.oddsMarkets,
              pathMode: settings.oddsPathMode,
              forceRefresh: bypassCache,
            }),
          });
          const json = await res.json();
          if (!res.ok || !json.ok) {
            if (!firstError) {
              firstError = {
                message: json.errorMessage || `Gagal menarik Odds API (${sk}).`,
                hint: json.hint,
              };
            }
            continue;
          }
          succeededAny = true;
          if (json.quota) lastQuota = json.quota;
          if (json.oddsHistory && typeof json.oddsHistory === 'object') {
            combinedHistory = { ...combinedHistory, ...(json.oddsHistory as Record<string, OddsHistoryEntry>) };
          }

          const oddsMeta = {
            fetchedAt: typeof json.cachedAt === 'string' ? json.cachedAt : undefined,
            fromCache: Boolean(json.fromCache),
          };
          if (currentMatches.length === 0) {
            const parsedOddsOnly = parseMatchesPayload(json.data, oddsMeta);
            currentMatches = parsedOddsOnly.matches;
            totalMatched = parsedOddsOnly.matches.length;
          } else {
            const merged = mergeOddsIntoMatches(currentMatches, json.data, oddsMeta);
            currentMatches = merged.updatedMatches;
            totalMatched += merged.matchedCount;
          }
        } catch (err: unknown) {
          if (!firstError) {
            firstError = {
              message: err instanceof Error ? err.message : `Gagal menarik Odds API (${sk}).`,
            };
          }
        }
      }
    }

    // Worker 5 (BSD V3) Odds Cadangan — ONLY for matches still missing Worker 2 odds
    const bsdUrl = (settings.bsdWorkerUrl || '').trim();
    const missingOddsMatches = currentMatches.filter((m) => !m.odds).slice(0, 6);
    if (bsdUrl && missingOddsMatches.length > 0) {
      try {
        const res = await fetch('/api/proxy/bsd-odds', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bsdWorkerUrl: bsdUrl,
            date: selectedDate,
            targets: missingOddsMatches.map((m) => ({
              matchId: m.id,
              home: m.homeFullName || m.home,
              away: m.awayFullName || m.away,
            })),
            forceRefresh: bypassCache,
          }),
        });
        const json = await res.json();
        if (res.ok && json.ok && json.oddsByMatchId && typeof json.oddsByMatchId === 'object') {
          const map = json.oddsByMatchId as Record<string, MatchItem['odds']>;
          const nowIso = new Date().toISOString();
          let bsdMatched = 0;
          currentMatches = currentMatches.map((m) => {
            if (m.odds) return m;
            const fallbackOdds = map[m.id];
            if (!fallbackOdds) return m;
            bsdMatched += 1;
            return {
              ...m,
              odds: fallbackOdds,
              oddsProvenance: {
                sourceName: 'bsd-v3 (BSD Multi-Bookmaker)',
                fetchedAt: nowIso,
                eventTime: fallbackOdds.lastUpdate || nowIso,
                freshnessStatus: 'fresh',
                validationStatus: 'partial',
                coverage: '1X2 & O/U 2.5 cadangan',
              },
            };
          });
          if (bsdMatched > 0) {
            succeededAny = true;
            totalMatched += bsdMatched;
          }
        }
      } catch {
        // non-fatal if BSD odds backup unreachable
      }
    }

    return {
      updated: currentMatches,
      matchedCount: totalMatched,
      lastQuota,
      oddsHistoryMap: combinedHistory,
      oddsError: !succeededAny ? firstError : undefined,
    };
  };

  const fetchStandingsForMatches = async (
    baseMatches: MatchItem[],
    bypassCache: boolean
  ): Promise<Record<string, LeagueStandingsData>> => {
    if (
      !settings.footballWorkerUrl.trim() ||
      settings.footballProvider === 'api-football' ||
      baseMatches.length === 0
    ) {
      return standingsByLeague;
    }

    const codes = Array.from(
      new Set(baseMatches.map((m) => (m.leagueCode || '').trim().toUpperCase()).filter(Boolean))
    ).slice(0, 4);

    if (codes.length === 0) return standingsByLeague;

    const missingOrRefresh = bypassCache
      ? codes
      : codes.filter((c) => !standingsByLeague[c]);

    if (missingOrRefresh.length === 0) return standingsByLeague;

    try {
      const res = await fetch('/api/proxy/standings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workerUrl: settings.footballWorkerUrl,
          provider: settings.footballProvider,
          leagueCodes: missingOrRefresh,
          forceRefresh: bypassCache,
        }),
      });
      const json = await res.json();
      if (res.ok && json.ok && json.standingsByLeague) {
        const nextMap = { ...standingsByLeague };
        Object.entries(json.standingsByLeague as Record<string, unknown>).forEach(([code, raw]) => {
          const parsed = parseStandingsPayload(code, raw);
          if (parsed && parsed.rows.length > 0) {
            nextMap[code] = parsed;
          }
        });
        setStandingsByLeague(nextMap);
        return nextMap;
      }
    } catch {
      // non-fatal
    }
    return standingsByLeague;
  };

  const enrichWithTeamHistory = async (
    baseMatches: MatchItem[],
    bypassCache: boolean,
    latestStandings: Record<string, LeagueStandingsData>,
    oddsHistoryMap: Record<string, OddsHistoryEntry>,
    targetDateOverride?: string
  ): Promise<{ matches: MatchItem[]; stats: EnrichRunStats }> => {
    if (!settings.footballWorkerUrl.trim() || baseMatches.length === 0) {
      return enrichMatchesWithAutoAngineWithStats(
        baseMatches,
        [],
        [],
        latestStandings,
        oddsHistoryMap
      );
    }
    const leagueCodes = Array.from(
      new Set(baseMatches.map((m) => m.leagueCode || '').filter(Boolean))
    );
    try {
      const res = await fetch('/api/proxy/team-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workerUrl: settings.footballWorkerUrl,
          provider: settings.footballProvider,
          leagueCodes,
          date: targetDateOverride || selectedDate,
          forceRefresh: bypassCache,
        }),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        return enrichMatchesWithAutoAngineWithStats(
          baseMatches,
          Array.isArray(json.finishedMatches) ? json.finishedMatches : [],
          Array.isArray(json.recentMatches) ? json.recentMatches : [],
          latestStandings,
          oddsHistoryMap
        );
      }
    } catch {
      // fallback gracefully
    }
    return enrichMatchesWithAutoAngineWithStats(
      baseMatches,
      [],
      [],
      latestStandings,
      oddsHistoryMap
    );
  };

  const runFetchAndAnalyze = async (opts?: {
    targetDate?: string;
    targetRangeDays?: 1 | 2 | 3;
    silent?: boolean;
  }) => {
    if (!settings.footballWorkerUrl.trim()) {
      if (!opts?.silent) {
        setFetchError({
          message: 'URL Worker API-Football / football-data.org belum diisi.',
          hint: 'Buka menu Setting / API untuk mengisi URL Worker pertama.',
        });
      }
      return;
    }

    const usedDate = opts?.targetDate || selectedDate;
    const usedRange = opts?.targetRangeDays ?? rangeDays;
    const usedTomorrow = addDaysIso(usedDate, 1);

    setIsFetchingMatches(true);
    setFetchError(null);
    const bypass = forceBypassCache;

    try {
      const fetchMatchesForRange = async (rDays: number) => {
        const res = await fetch('/api/proxy/matches', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workerUrl: settings.footballWorkerUrl,
            provider: settings.footballProvider,
            customPath: settings.footballCustomPath,
            date: usedDate,
            rangeDays: rDays,
            forceRefresh: bypass,
          }),
        });
        const json = await res.json();
        return { res, json };
      };

      let effectiveRange = usedRange;
      let { res, json } = await fetchMatchesForRange(effectiveRange);
      if (!res.ok || !json.ok) {
        setFetchError({
          message: json.errorMessage || 'Gagal menarik jadwal dari Worker.',
          hint: json.hint,
        });
        return;
      }

      let parsed = parseMatchesPayload(json.data, {
        fetchedAt: typeof json.cachedAt === 'string' ? json.cachedAt : undefined,
        fromCache: Boolean(json.fromCache),
      });
      if (
        parsed.matches.length === 0 &&
        effectiveRange === 2 &&
        settings.footballProvider === 'football-data'
      ) {
        const retry = await fetchMatchesForRange(3);
        if (retry.res.ok && retry.json.ok) {
          const retryParsed = parseMatchesPayload(retry.json.data, {
            fetchedAt: typeof retry.json.cachedAt === 'string' ? retry.json.cachedAt : undefined,
            fromCache: Boolean(retry.json.fromCache),
          });
          if (retryParsed.matches.length > 0) {
            parsed = retryParsed;
            json = retry.json;
            effectiveRange = 3;
            setRangeDays(3);
          }
        }
      }

      if (parsed.matches.length === 0) {
        setCacheInfo(
          effectiveRange > 1
            ? `Tidak ada pertandingan pada ${formatIndonesianDate(usedDate)} – ${formatIndonesianDate(addDaysIso(usedDate, effectiveRange - 1))}.`
            : `Tidak ada pertandingan pada ${formatIndonesianDate(usedDate)}.`
        );
        setMatches([]);
      } else {
        const previousById = new Map(matches.map((prev) => [prev.id, prev]));
        let workingMatches = [...parsed.matches]
          .map((fresh) => {
            const prev = previousById.get(fresh.id);
            if (!prev) return fresh;
            return {
              ...fresh,
              odds: fresh.odds ?? prev.odds,
              oddsProvenance: fresh.oddsProvenance ?? prev.oddsProvenance,
              oddsHistory: fresh.oddsHistory ?? prev.oddsHistory,
              intel: prev.intel,
              autoInputs: prev.autoInputs,
              autoResult: prev.autoResult,
              probabilityModel: prev.probabilityModel,
              riskReport: prev.riskReport,
              changeFingerprint: prev.changeFingerprint,
              lastEvaluatedAt: prev.lastEvaluatedAt,
            };
          })
          .sort((a, b) => (a.utcDate || a.date).localeCompare(b.utcDate || b.date));
        let matchedOddsCount = 0;
        let oddsHistoryMap: Record<string, OddsHistoryEntry> = {};

        if (settings.oddsWorkerUrl.trim() || (settings.bsdWorkerUrl || '').trim()) {
          const oddsResult = await fetchOddsForMatches(workingMatches, bypass);
          workingMatches = oddsResult.updated;
          matchedOddsCount = oddsResult.matchedCount;
          oddsHistoryMap = oddsResult.oddsHistoryMap;
          if (oddsResult.lastQuota) setQuotaInfo(oddsResult.lastQuota);
          if (oddsResult.oddsError && settings.oddsWorkerUrl.trim()) {
            setFetchError(oddsResult.oddsError);
          }
        } else if (!opts?.silent) {
          setFetchError({
            message: 'URL Worker The Odds API (API 2) atau BSD V3 (Worker 5) belum diisi.',
            hint: 'Buka Setting / API → Section 2 atau 3 untuk mengisi URL Worker Odds.',
          });
        }

        const latestStandings = await fetchStandingsForMatches(workingMatches, bypass);
        const enrichedResult = await enrichWithTeamHistory(
          workingMatches,
          bypass,
          latestStandings,
          oddsHistoryMap,
          usedDate
        );
        const analyzedMatches = enrichedResult.matches;
        setDayFilter('ALL');
        setMatches(analyzedMatches);
        setRecalcStats(enrichedResult.stats);

        if (usedDate === todayIso) {
          saveLastDailySyncDate(todayIso);
          setLastDailyDate(todayIso);
        }

        const day1Count = analyzedMatches.filter((m) => m.date === usedDate).length;
        const day2Count = analyzedMatches.filter((m) => m.date === usedTomorrow).length;
        const rangeLabel =
          effectiveRange >= 2 ? `Hari Ini ${day1Count} · Besok ${day2Count} · ` : '';
        const eventSummary = `Event-driven: ${enrichedResult.stats.recalculatedCount} dihitung ulang, ${enrichedResult.stats.reusedCount} cache stabil`;
        setCacheInfo(
          `${analyzedMatches.length} pertandingan dimuat (${rangeLabel}${json.fromCache ? 'cache' : 'baru'}) · ${matchedOddsCount} terpasang bursa Odds API · ${eventSummary}.`
        );
        onNotify(
          `${analyzedMatches.length} match ${formatIndonesianDate(usedDate)} diproses (${enrichedResult.stats.recalculatedCount} update, ${enrichedResult.stats.reusedCount} cache stabil).`,
          'success'
        );
      }
      if (json.quota && !quotaInfo) setQuotaInfo(json.quota);
      setForceBypassCache(false);
    } catch (err: unknown) {
      setFetchError({
        message: err instanceof Error ? err.message : 'Koneksi ke backend proxy terputus.',
      });
    } finally {
      setIsFetchingMatches(false);
    }
  };

  const handleFetchAndAnalyze = () => {
    void runFetchAndAnalyze();
  };

  useEffect(() => {
    if (!autoDailyEnabled) return;
    if (!settings.footballWorkerUrl.trim()) return;
    const triggerKey = `${todayIso}::${settings.footballWorkerUrl}::${settings.footballProvider}`;
    if (autoDailyTriggeredKeyRef.current === triggerKey) return;

    const alreadySyncedToday = lastDailyDate === todayIso;
    const hasTodayOrTomorrowMatch = matches.some(
      (m) =>
        m.source !== 'sample' &&
        (m.date === todayIso || m.date === addDaysIso(todayIso, 1))
    );

    if (!alreadySyncedToday || !hasTodayOrTomorrowMatch) {
      autoDailyTriggeredKeyRef.current = triggerKey;
      if (selectedDate !== todayIso) {
        setSelectedDate(todayIso);
      }
      void runFetchAndAnalyze({ targetDate: todayIso, targetRangeDays: rangeDays, silent: true });
    } else {
      autoDailyTriggeredKeyRef.current = triggerKey;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todayIso, autoDailyEnabled, settings.footballWorkerUrl, settings.footballProvider]);

  const handleQuickAddParlay = (m: MatchItem) => {
    const analysis = buildAutoAngineAnalysis(m);
    if (!analysis) {
      setSelectedMatchId(m.id);
      return;
    }
    onAddToParlay(m, analysis);
  };

  const handleQuickSavePick = (m: MatchItem) => {
    if (savedMatchIds.has(m.id)) {
      onNotify(`${m.home} vs ${m.away} sudah ada di Hasil Analisa.`, 'info');
      return;
    }
    const analysis = buildAutoAngineAnalysis(m);
    if (!analysis) {
      setSelectedMatchId(m.id);
      return;
    }
    onSavePick(m, analysis);
  };

  const handleSaveAllPlayable = () => {
    const items: { match: MatchItem; analysis: AngineAnalysis }[] = [];
    matches.forEach((m) => {
      if (savedMatchIds.has(m.id)) return;
      const dec = m.autoResult?.decision;
      if (dec !== 'GAS' && dec !== 'GANTI') return;
      const analysis = buildAutoAngineAnalysis(m);
      if (analysis) items.push({ match: m, analysis });
    });

    if (items.length === 0) {
      onNotify(
        'Semua match berstatus GAS / GANTI sudah tersimpan di Hasil Analisa atau belum ada kandidat.',
        'info'
      );
      return;
    }
    onSaveManyPicks(items);
  };

  const handleToggleOddsTracker = async () => {
    if (!settings.oddsWorkerUrl.trim()) {
      onNotify('Isi URL Worker The Odds API di Setting / API terlebih dahulu.', 'error');
      return;
    }
    setTogglingTracker(true);
    try {
      const detected = new Set<string>();
      matches.forEach((m) => {
        const sk = mapLeagueToOddsSportKey(m.leagueCode, m.league);
        if (sk) detected.add(sk);
      });
      const sportKeys =
        detected.size > 0
          ? Array.from(detected).slice(0, 3)
          : [settings.oddsSportKey || 'soccer_epl'];

      const nextEnabled = !trackerEnabled;
      const res = await fetch('/api/odds-tracker/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: nextEnabled,
          workerUrl: settings.oddsWorkerUrl,
          sportKeys,
          regions: settings.oddsRegions,
          markets: settings.oddsMarkets,
          pathMode: settings.oddsPathMode,
          intervalMinutes: 25,
        }),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        setTrackerEnabled(Boolean(json.tracker?.enabled));
        setTrackerStatus(String(json.tracker?.lastStatus || ''));
        onNotify(
          nextEnabled
            ? `Auto-Pantau Odds aktif tiap 25 menit untuk ${sportKeys.length} liga.`
            : 'Auto-Pantau Odds dimatikan.',
          'success'
        );
      } else {
        onNotify(json.errorMessage || 'Gagal mengatur Auto-Pantau Odds.', 'error');
      }
    } catch {
      onNotify('Gagal terhubung ke server Auto-Pantau Odds.', 'error');
    } finally {
      setTogglingTracker(false);
    }
  };

  const handleSyncServerOddsTimeline = async () => {
    if (matches.length === 0) return;
    try {
      const res = await fetch('/api/odds-tracker/status');
      const json = await res.json();
      if (!res.ok || !json.ok || !json.timeline) return;
      const updated = enrichMatchesWithAutoAngineWithStats(
        matches,
        [],
        [],
        standingsByLeague,
        json.timeline as Record<string, OddsHistoryEntry>
      );
      setMatches(updated.matches);
      setRecalcStats(updated.stats);
      setTrackerStatus(String(json.tracker?.lastStatus || trackerStatus));
      onNotify(
        `Snapshot odds server disinkronkan (${updated.stats.recalculatedCount} match berubah dihitung ulang, ${updated.stats.reusedCount} stabil).`,
        'success'
      );
    } catch {
      onNotify('Gagal menyinkronkan snapshot odds server.', 'error');
    }
  };

  const handleCheckRadarH1Intel = async () => {
    const intelWorker =
      settings.apiFootballWorkerUrl.trim() ||
      (settings.footballProvider === 'api-football' ? settings.footballWorkerUrl.trim() : '');
    const smWorker = (settings.sportmonksWorkerUrl || '').trim();
    const bsdWorker = (settings.bsdWorkerUrl || '').trim();
    if (!intelWorker && !smWorker && !bsdWorker) {
      onNotify(
        'Minimal satu Worker intel (API-Football, Sportmonks V2, atau BSD V3) harus diisi di Setting / API.',
        'error'
      );
      return;
    }
    const targets = matches
      .filter((m) => {
        const mins = getMinutesUntilKickoff(m.utcDate);
        return mins !== null && mins > -10 && mins <= 90;
      })
      .slice(0, 6);

    if (targets.length === 0) {
      onNotify('Belum ada pertandingan yang masuk Radar H-1 jam (<= 90 menit sebelum KO).', 'info');
      return;
    }

    setCheckingRadarH1(true);
    let updatedCount = 0;
    let lineupReadyCount = 0;
    const intelMap = new Map<string, FixtureIntelData>();

    try {
      for (const m of targets) {
        const res = await fetch('/api/proxy/fixture-intel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            intelWorkerUrl: intelWorker || undefined,
            sportmonksWorkerUrl: smWorker || undefined,
            bsdWorkerUrl: bsdWorker || undefined,
            date: m.date,
            home: m.homeFullName || m.home,
            away: m.awayFullName || m.away,
            includeStats: false,
          }),
        });
        const json = await res.json();
        if (res.ok && json.ok && json.intel) {
          const intel = json.intel as FixtureIntelData;
          intelMap.set(m.id, intel);
          updatedCount += 1;
          if (intel.lineupAvailable) lineupReadyCount += 1;
        }
      }

      if (intelMap.size > 0) {
        setMatches((prev) =>
          prev.map((m) => {
            const intel = intelMap.get(m.id);
            if (!intel) return m;
            const baseInputs = m.autoInputs || createDefaultFormulaInputs(m);
            const nextInputs = applyFixtureIntelToInputs(baseInputs, intel);
            const nextRes = calculateAngineKesatuan(m, nextInputs);
            const nextMatchBase: MatchItem = {
              ...m,
              intel,
              autoInputs: nextInputs,
              autoResult: nextRes,
            };
            const probModel = computeProbabilityModel(nextMatchBase, nextInputs, {
              market: nextRes.recommendedMarket,
              line: nextInputs.marketLine,
              decimalOdds: nextInputs.decimalOdds,
            });
            const riskReport = evaluateMarketAndRisk(
              nextMatchBase,
              nextInputs,
              nextRes,
              probModel
            );
            const fp = buildMatchInputFingerprint(
              nextMatchBase,
              nextInputs,
              m.homeStanding ?? null,
              m.awayStanding ?? null
            );
            return {
              ...nextMatchBase,
              autoResult: {
                ...nextRes,
                decision: riskReport.finalDecision,
                gantiSuggestion: riskReport.decisionReason,
              },
              probabilityModel: probModel,
              riskReport,
              changeFingerprint: fp,
              lastEventTrigger: 'lineup_announced',
              lastEvaluatedAt: new Date().toISOString(),
            };
          })
        );
        onNotify(
          `Radar H-1j selesai: ${updatedCount} match dicek (${lineupReadyCount} lineup resmi rilis).`,
          'success'
        );
      } else {
        onNotify('Belum ada data lineup/cedera yang cocok di API-Football untuk match H-1j.', 'info');
      }
    } catch {
      onNotify('Gagal menghubungi server saat memeriksa Radar H-1j.', 'error');
    } finally {
      setCheckingRadarH1(false);
    }
  };

  const handleAutoBuildParlay = () => {
    const candidates = matches
      .filter(
        (m) =>
          m.autoResult &&
          m.autoInputs &&
          (m.autoResult.decision === 'GAS' || m.autoResult.decision === 'GANTI') &&
          !m.riskReport?.hasBlockingRisk &&
          m.riskReport?.finalDecision !== 'NO BET' &&
          m.autoResult.xBursaDetected !== 'jebak'
      )
      .sort((a, b) => (b.autoResult?.skorAngine ?? -99) - (a.autoResult?.skorAngine ?? -99))
      .slice(0, 3);

    if (candidates.length === 0) {
      onNotify(
        'Belum ada match berstatus GAS / GANTI yang lolos Risk Filter. Klik Tarik & Analisa Otomatis terlebih dahulu.',
        'info'
      );
      return;
    }

    candidates.forEach(handleQuickAddParlay);
    onNotify(
      `${candidates.length} match terbaik (lolos Risk Filter) otomatis masuk ke Slip Parlay.`,
      'success'
    );
  };

  const handleProcessManualJson = async () => {
    const trimmed = manualJson.trim();
    if (!trimmed) {
      onNotify('Tempel JSON dari Worker terlebih dahulu.', 'error');
      return;
    }
    try {
      const raw = JSON.parse(trimmed);
      if (Array.isArray(raw) && matches.length > 0) {
        const merged = mergeOddsIntoMatches(matches, raw);
        if (merged.matchedCount > 0) {
          const analyzed = enrichMatchesWithAutoAngine(merged.updatedMatches, [], []);
          setMatches(analyzed);
          onNotify(
            `Berhasil memasangkan Odds API manual ke ${merged.matchedCount} match.`,
            'success'
          );
          return;
        }
      }
      const parsed = parseMatchesPayload(raw);
      if (parsed.matches.length === 0) {
        onNotify('Format JSON tidak dikenali.', 'error');
        return;
      }
      const analyzed = enrichMatchesWithAutoAngine(parsed.matches, [], []);
      setMatches(analyzed);
      setCacheInfo(`Memuat ${analyzed.length} match dari JSON manual.`);
      onNotify(`Berhasil memproses ${analyzed.length} pertandingan.`, 'success');
    } catch (err: unknown) {
      onNotify(
        `JSON tidak valid: ${err instanceof Error ? err.message : 'periksa format'}`,
        'error'
      );
    }
  };

  const handleLoadSample = () => {
    const parsed = parseMatchesPayload(SAMPLE_FOOTBALL_DATA, { isSample: true });
    const merged = mergeOddsIntoMatches(parsed.matches, SAMPLE_ODDS_DATA, { isSample: true });
    const analyzed = enrichMatchesWithAutoAngine(merged.updatedMatches, [], []);
    setMatches(analyzed);
    setCacheInfo(
      `Contoh data dimuat (${analyzed.length} pertandingan sampel, ${merged.matchedCount} dengan Odds sampel).`
    );
    onNotify('Contoh data berhasil dimuat (ditandai sebagai sampel uji).', 'success');
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Bar Kontrol Utama yang Sederhana */}
      <div className="bg-[#11171D] border border-slate-800 rounded-lg p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1 max-w-2xl">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="match-date-input"
                  className="text-xs font-medium text-slate-400"
                >
                  Mulai Tanggal
                </label>
                {selectedDate !== todayIso && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDate(todayIso);
                      void runFetchAndAnalyze({ targetDate: todayIso });
                    }}
                    className="text-[11px] font-medium text-[#D4AF37] hover:underline"
                  >
                    Hari Ini
                  </button>
                )}
              </div>
              <input
                id="match-date-input"
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setSelectedDate(nextDate);
                  if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
                    void runFetchAndAnalyze({ targetDate: nextDate });
                  }
                }}
                className="w-full px-3 py-2 text-sm font-mono-tabular bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div>
              <label
                htmlFor="match-range-select"
                className="block text-xs font-medium text-slate-400 mb-1.5"
              >
                Rentang Jadwal
              </label>
              <select
                id="match-range-select"
                value={String(rangeDays)}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  const nextRange: 1 | 2 | 3 = v === 1 ? 1 : v === 3 ? 3 : 2;
                  setRangeDays(nextRange);
                  void runFetchAndAnalyze({ targetRangeDays: nextRange });
                }}
                className="w-full px-3 py-2 text-sm bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
              >
                <option value="2">Hari Ini &amp; Besok (2 Hari)</option>
                <option value="3">3 Hari ke Depan</option>
                <option value="1">1 Hari Saja</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="odds-sport-select"
                className="block text-xs font-medium text-slate-400 mb-1.5"
              >
                Cakupan Liga Odds
              </label>
              <select
                id="odds-sport-select"
                value={selectedOddsSport}
                onChange={(e) => setSelectedOddsSport(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
              >
                {ODDS_LEAGUE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleFetchAndAnalyze}
              disabled={isFetchingMatches}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-md bg-[#D4AF37] hover:bg-[#E0BE4A] text-[#090D11] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${isFetchingMatches ? 'animate-spin' : ''}`} />
              {isFetchingMatches ? 'Memproses...' : 'Tarik & Analisa Otomatis'}
            </button>

            <button
              type="button"
              onClick={() => setToolsOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium rounded-md text-slate-300 hover:text-white bg-[#090D11] border border-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Opsi Lanjutan</span>
              {toolsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 pt-2 border-t border-slate-800/70">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-300">
              <input
                type="checkbox"
                checked={autoDailyEnabled}
                onChange={(e) => {
                  const next = e.target.checked;
                  setAutoDailyEnabled(next);
                  saveAutoDailyEnabled(next);
                  onNotify(
                    next
                      ? 'Update otomatis harian diaktifkan.'
                      : 'Update otomatis harian dimatikan.',
                    'info'
                  );
                }}
                className="accent-[#D4AF37]"
              />
              <span>Auto-Update Harian</span>
            </label>
            {lastDailyDate && (
              <span className="font-mono-tabular text-[11px] text-emerald-300">
                Sinkron: {formatIndonesianDate(lastDailyDate)}
              </span>
            )}
            {cacheInfo && <span>· {cacheInfo}</span>}
            {recalcStats && !cacheInfo && (
              <span className="font-mono-tabular text-[11px] text-slate-300">
                · Event-driven: {recalcStats.recalculatedCount} dihitung ulang, {recalcStats.reusedCount} cache
              </span>
            )}
            {trackerEnabled && (
              <span className="inline-flex items-center gap-1 text-emerald-300">
                <Radio className="w-3.5 h-3.5" />
                Auto-Pantau Odds Aktif ({trackerStatus || 'tiap 25m'})
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            {matches.length > 0 && (
              <button
                type="button"
                onClick={handleToggleOddsTracker}
                disabled={togglingTracker}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-medium transition-colors ${
                  trackerEnabled
                    ? 'bg-emerald-950/50 border-emerald-700/70 text-emerald-200'
                    : 'bg-[#090D11] border-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                <Activity className="w-3 h-3" />
                {trackerEnabled ? 'Matikan Pantau Odds' : 'Auto-Pantau Odds (25m)'}
              </button>
            )}
            {matches.length > 0 && (
              <button
                type="button"
                onClick={handleSyncServerOddsTimeline}
                className="text-[11px] text-[#D4AF37] hover:underline"
              >
                Sinkron Snapshot Odds
              </button>
            )}
            {quotaInfo?.remaining && (
              <span className="font-mono-tabular text-slate-300">
                Sisa Kuota: {quotaInfo.remaining}
              </span>
            )}
          </div>
        </div>

        {fetchError && (
          <div className="bg-red-950/35 border border-red-800/60 rounded-md p-3.5 flex flex-col gap-1 text-xs">
            <div className="flex items-start gap-2 text-red-300 font-medium">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{fetchError.message}</span>
            </div>
            {fetchError.hint && <p className="text-red-200/80 pl-6">{fetchError.hint}</p>}
            <div className="pl-6 pt-1">
              <button
                type="button"
                onClick={onOpenSettings}
                className="font-medium text-[#D4AF37] hover:underline"
              >
                Periksa Setting / API →
              </button>
            </div>
          </div>
        )}

        {toolsOpen && (
          <div className="pt-3 border-t border-slate-800 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={forceBypassCache}
                  onChange={(e) => setForceBypassCache(e.target.checked)}
                  className="accent-[#D4AF37]"
                />
                <span>Lewati Cache 30 menit (Tarik Ulang dari Server API)</span>
              </label>

              <button
                type="button"
                onClick={handleLoadSample}
                className="text-xs text-slate-300 hover:text-white underline"
              >
                Muat Contoh Data + Odds
              </button>
            </div>

            <textarea
              rows={3}
              value={manualJson}
              onChange={(e) => setManualJson(e.target.value)}
              placeholder='Mode Cadangan: tempel JSON manual dari Worker di sini... contoh: {"matches":[...]}'
              className="w-full px-3 py-2 text-xs font-mono bg-[#090D11] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-500"
            />
            <div>
              <button
                type="button"
                onClick={handleProcessManualJson}
                className="px-3.5 py-1.5 text-xs font-medium rounded bg-slate-800 hover:bg-slate-700 text-slate-100"
              >
                Proses JSON Manual
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Ringkasan Angka Singkat */}
      {matches.length > 0 && (
        <div className="grid grid-cols-3 gap-3 sm:gap-4">
          <div className="bg-[#11171D] border border-slate-800 rounded-lg px-4 py-3">
            <div className="text-xs text-slate-400">Total Match</div>
            <div className="text-xl font-semibold font-mono-tabular text-white mt-0.5">
              {summary.total}
            </div>
          </div>
          <div className="bg-[#11171D] border border-slate-800 rounded-lg px-4 py-3">
            <div className="text-xs text-slate-400">Layak GAS / GANTI</div>
            <div className="text-xl font-semibold font-mono-tabular text-emerald-400 mt-0.5">
              {summary.playable}
            </div>
          </div>
          <div className="bg-[#11171D] border border-slate-800 rounded-lg px-4 py-3">
            <div className="text-xs text-slate-400">SKIP / Tunggu Data</div>
            <div className="text-xl font-semibold font-mono-tabular text-slate-300 mt-0.5">
              {summary.skipped}
            </div>
          </div>
        </div>
      )}

      {/* Tabel Match & Hasil Analisa */}
      <div className="bg-[#11171D] border border-slate-800 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari tim..."
                className="w-full pl-9 pr-3 py-1.5 text-sm bg-[#090D11] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
              <select
                aria-label="Filter Liga"
                value={leagueFilter}
                onChange={(e) => setLeagueFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-[#090D11] border border-slate-800 rounded-md text-slate-200"
              >
                <option value="ALL">Semua Liga</option>
                {leagues.map((lg) => (
                  <option key={lg} value={lg}>
                    {lg}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {hasMultipleDays && (
              <div className="flex items-center gap-1 p-1 bg-[#090D11] border border-slate-800 rounded-md overflow-x-auto">
                {(
                  [
                    { id: 'ALL', label: 'Semua Hari' },
                    { id: 'DAY1', label: 'Hari Ini' },
                    { id: 'DAY2', label: 'Besok' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDayFilter(tab.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      dayFilter === tab.id
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center gap-1 p-1 bg-[#090D11] border border-slate-800 rounded-md overflow-x-auto">
              {(
                [
                  { id: 'ALL', label: 'Semua' },
                  { id: 'PLAYABLE', label: 'GAS & GANTI' },
                  { id: 'H1', label: `Radar H-1j (${summary.radarH1})` },
                  { id: 'SKIP', label: 'SKIP / NO BET' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDecisionFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    decisionFilter === tab.id
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {summary.radarH1 > 0 && (
              <button
                type="button"
                onClick={handleCheckRadarH1Intel}
                disabled={checkingRadarH1}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-amber-950/60 hover:bg-amber-900/60 text-amber-200 border border-amber-700/60 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {checkingRadarH1 ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Users className="w-3.5 h-3.5" />
                )}
                {checkingRadarH1 ? 'Cek H-1j...' : `Cek Lineup H-1j (${summary.radarH1})`}
              </button>
            )}

            {summary.playable > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleSaveAllPlayable}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 transition-colors whitespace-nowrap shrink-0"
                >
                  <Bookmark className="w-3.5 h-3.5 text-[#D4AF37]" />
                  Simpan GAS &amp; GANTI
                </button>
                <button
                  type="button"
                  onClick={handleAutoBuildParlay}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-emerald-900/60 hover:bg-emerald-800/70 text-emerald-200 border border-emerald-700/60 transition-colors whitespace-nowrap shrink-0"
                >
                  <Layers className="w-3.5 h-3.5" />
                  Auto-Susun Parlay
                </button>
              </>
            )}
          </div>
        </div>

        {filteredMatches.length === 0 ? (
          <div className="py-14 px-6 text-center flex flex-col items-center gap-3">
            <p className="text-sm font-medium text-slate-200">
              {matches.length === 0
                ? 'Belum ada pertandingan yang dimuat.'
                : 'Tidak ada pertandingan sesuai filter saat ini.'}
            </p>
            <p className="text-xs text-slate-400 max-w-md">
              {matches.length === 0
                ? 'Tekan tombol Tarik & Analisa Otomatis di atas untuk menarik jadwal, Odds API, dan menghitung rumus ANGINE sekaligus.'
                : 'Ubah filter menjadi Semua untuk melihat seluruh jadwal.'}
            </p>
            {matches.length === 0 && (
              <button
                type="button"
                onClick={handleFetchAndAnalyze}
                className="px-4 py-2 text-xs font-semibold rounded-md bg-[#D4AF37] hover:bg-[#E0BE4A] text-[#090D11] transition-colors"
              >
                Tarik &amp; Analisa Otomatis
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {filteredMatches.map((m) => {
              const ar = m.autoResult;
              const decisionColor =
                ar?.decision === 'GAS'
                  ? 'text-emerald-400'
                  : ar?.decision === 'GANTI'
                    ? 'text-amber-300'
                    : ar?.decision === 'NO BET'
                      ? 'text-red-400'
                      : 'text-slate-400';

              return (
                <div
                  key={m.id}
                  className="px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-800/30 transition-colors"
                >
                  {/* Kolom 1: Pertandingan & Bursa */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <span
                        className={`font-medium ${
                          m.date === selectedDate
                            ? 'text-emerald-300'
                            : m.date === tomorrowDate
                              ? 'text-sky-300'
                              : 'text-slate-300'
                        }`}
                      >
                        {m.date === selectedDate
                          ? 'Hari Ini'
                          : m.date === tomorrowDate
                            ? 'Besok'
                            : formatIndonesianDate(m.date)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular text-slate-300">
                        {m.kickoffTime || '-'} WIB
                      </span>
                      {(() => {
                        const mins = getMinutesUntilKickoff(m.utcDate);
                        if (mins !== null && mins > 0 && mins <= 90) {
                          return (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 text-amber-300 font-medium font-mono-tabular">
                                <Clock className="w-3 h-3" />
                                KO {mins}m lagi (Cek Lineup!)
                              </span>
                            </>
                          );
                        }
                        return null;
                      })()}
                      <span aria-hidden="true">·</span>
                      <span>{m.league}</span>
                      <span aria-hidden="true">·</span>
                      <span>{m.status}</span>
                      {(m.isSample || m.source === 'sample') && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-300 font-medium">Data Sampel</span>
                        </>
                      )}
                      {m.statsSampleSize &&
                        ((m.statsSampleSize.homeLast5 > 0 && m.statsSampleSize.homeLast5 < 5) ||
                          (m.statsSampleSize.awayLast5 > 0 && m.statsSampleSize.awayLast5 < 5)) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-300 font-mono-tabular">
                              Sampel H:{m.statsSampleSize.homeLast5}/5 A:{m.statsSampleSize.awayLast5}/5
                            </span>
                          </>
                        )}
                      {(m.scoreHome !== null || m.scoreAway !== null) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular text-white font-semibold">
                            FT {m.scoreHome ?? '?'} - {m.scoreAway ?? '?'}
                            {m.isExtraTimeScore ? ' (ET/PEN)' : ''}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="text-sm sm:text-base font-semibold text-white mt-0.5">
                      {m.home}
                      {m.homeStanding ? (
                        <span className="text-xs font-mono-tabular text-slate-400 ml-1">
                          #{m.homeStanding.position}
                        </span>
                      ) : null}{' '}
                      <span className="text-slate-500 font-normal">vs</span> {m.away}
                      {m.awayStanding ? (
                        <span className="text-xs font-mono-tabular text-slate-400 ml-1">
                          #{m.awayStanding.position}
                        </span>
                      ) : null}
                    </div>

                    <div className="text-xs font-mono-tabular text-slate-400 mt-1">
                      {m.odds ? (
                        <span>
                          1X2: {m.odds.home1x2?.toFixed(2) ?? '-'} /{' '}
                          {m.odds.draw1x2?.toFixed(2) ?? '-'} /{' '}
                          {m.odds.away1x2?.toFixed(2) ?? '-'}
                          {m.odds.ahLine != null &&
                            ` · AH ${m.odds.ahLine} (${m.odds.ahHomeOdds?.toFixed(2) ?? '-'})`}
                          {m.odds.ouLine != null && ` · O/U ${m.odds.ouLine}`}
                          {m.odds.bookmaker && (
                            <span className="text-slate-500 ml-1.5">
                              · {m.odds.bookmaker}
                            </span>
                          )}
                          {m.oddsHistory &&
                            m.oddsHistory.opening.home1x2 &&
                            m.oddsHistory.latest.home1x2 &&
                            m.oddsHistory.opening.home1x2 !== m.oddsHistory.latest.home1x2 && (
                              <span className="text-amber-300 ml-1.5">
                                (Gerak 1: {m.oddsHistory.opening.home1x2.toFixed(2)}→
                                {m.oddsHistory.latest.home1x2.toFixed(2)})
                              </span>
                            )}
                          {m.oddsHistory?.anomaliDrop1h && (
                            <span className="text-red-400 font-semibold ml-1.5">
                              · Anomali Drop 1j ≥0.20
                            </span>
                          )}
                          {m.intel?.lineupAvailable && (
                            <span className="text-emerald-300 ml-1.5">
                              · XI Rilis ({m.intel.injuries.length} OUT)
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-amber-400">Odds API belum terpasang (Kuning)</span>
                      )}
                    </div>
                    {(() => {
                      const st = getMatchDataStatuses(m);
                      return (
                        <div className="text-[11px] font-mono-tabular text-slate-500 mt-1 flex flex-wrap items-center gap-1.5">
                          <span
                            className={
                              st.freshnessLabel === 'Fresh'
                                ? 'text-emerald-400'
                                : st.freshnessLabel === 'Stale'
                                  ? 'text-amber-300'
                                  : 'text-slate-500'
                            }
                          >
                            {st.freshnessLabel}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              st.lineupLabel === 'XI Rilis' ? 'text-emerald-300' : 'text-slate-400'
                            }
                          >
                            {st.lineupLabel}
                          </span>
                          {st.oddsChanged && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-amber-300">Odds Changed</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              st.lifecycleLabel === 'FT Verified'
                                ? 'text-emerald-300'
                                : st.lifecycleLabel === 'Locked'
                                  ? 'text-amber-300'
                                  : 'text-slate-400'
                            }
                          >
                            {st.lifecycleLabel}
                          </span>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Kolom 2: Ringkasan Hasil ANGINE */}
                  <div className="flex flex-wrap sm:flex-nowrap items-center justify-between lg:justify-end gap-4 shrink-0">
                    {ar ? (
                      <div className="text-left lg:text-right min-w-[205px]">
                        <div className={`text-sm font-semibold ${decisionColor}`}>
                          {ar.decision} · Skor{' '}
                          <span className="font-mono-tabular">
                            {ar.skorAngine >= 0 ? '+' : ''}
                            {ar.skorAngine}
                          </span>
                        </div>
                        <div className="text-xs text-slate-200 mt-0.5">
                          {getMarketLabel(ar.recommendedMarket)} · Prediksi{' '}
                          <span className="font-mono-tabular font-medium">
                            {ar.predictedScore}
                          </span>
                        </div>
                        {m.probabilityModel?.status !== 'unavailable' && m.probabilityModel?.probs1x2 && (
                          <div className="text-[11px] font-mono-tabular text-slate-400 mt-0.5">
                            DC {(m.probabilityModel.probs1x2.home * 100).toFixed(0)}/
                            {(m.probabilityModel.probs1x2.draw * 100).toFixed(0)}/
                            {(m.probabilityModel.probs1x2.away * 100).toFixed(0)}%
                            {m.probabilityModel.selectedMarketEval?.fairOdds
                              ? ` · Fair @${m.probabilityModel.selectedMarketEval.fairOdds.toFixed(2)}`
                              : ''}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-xs text-amber-400">Belum dihitung</div>
                    )}

                    {/* Kolom 3: Aksi */}
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSelectedMatchId(m.id)}
                        className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 transition-colors whitespace-nowrap"
                      >
                        Lihat Hasil
                      </button>
                      <button
                        type="button"
                        onClick={() => handleQuickSavePick(m)}
                        aria-label={`Simpan ${m.home} vs ${m.away} ke Hasil Analisa`}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                          savedMatchIds.has(m.id)
                            ? 'bg-emerald-950/50 border-emerald-800/70 text-emerald-300'
                            : 'bg-[#090D11] border-slate-700 hover:border-[#D4AF37] text-slate-200 hover:text-white'
                        }`}
                      >
                        {savedMatchIds.has(m.id) ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            Tersimpan
                          </>
                        ) : (
                          <>
                            <Bookmark className="w-3.5 h-3.5 text-[#D4AF37]" />
                            Simpan
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleQuickAddParlay(m)}
                        aria-label={`Tambah ${m.home} vs ${m.away} ke Parlay`}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#D4AF37] hover:bg-[#E0BE4A] text-[#090D11] transition-colors whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Parlay
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {selectedMatch && (
        <BedahMatchPanel
          match={selectedMatch}
          settings={settings}
          onClose={() => setSelectedMatchId(null)}
          onSavePick={onSavePick}
          onAddToParlay={onAddToParlay}
          onUpdateMatchAnalysis={onUpdateMatchAnalysis}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
