import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  History,
  Layers,
  Settings,
  X,
  AlertCircle,
} from 'lucide-react';
import {
  MODEL_VERSION,
  RULE_VERSION,
  type AngineAnalysis,
  type ApiSettings,
  type FixtureIntelData,
  type LeagueStandingsData,
  type MatchItem,
  type NavTabId,
  type ParlayLeg,
  type ParlayTicket,
  type PickItem,
  type PickOutcome,
} from './types/bola';
import {
  fetchServerWorkspaceStore,
  loadHistoryParlays,
  loadHistoryPicks,
  loadLastAutoScoreSyncAt,
  loadMatches,
  loadParlaySlip,
  loadPicks,
  loadSettings,
  loadStandings,
  mergeRecordsById,
  pushServerWorkspaceStore,
  saveHistoryParlays,
  saveHistoryPicks,
  saveLastAutoScoreSyncAt,
  saveMatches,
  saveParlaySlip,
  savePicks,
  saveSettings,
  saveStandings,
} from './utils/storage';
import { buildAutoAngineAnalysis, buildMatchInputFingerprint } from './utils/autoStats';
import type { AngineCalculationResult, AngineFormulaInputs } from './utils/angineEngine';
import { getOutcomeLabel, settleMarketOutcome } from './utils/parsers';
import { fetchScoresForDates, findFinishedScoreMatch } from './utils/scoreSync';
import {
  appendPickVersion,
  createInitialVersionFields,
  isPickKickoffReached,
  lockPickAtKickoff,
} from './utils/predictionVersioning';
import { computeProbabilityModel } from './utils/probabilityEngine';
import { evaluateMarketAndRisk } from './utils/marketRiskEngine';
import { MatchesWorkspace } from './components/MatchesWorkspace';
import { ParlayBuilder } from './components/ParlayBuilder';
import { PicksView } from './components/PicksView';
import { HistoryView } from './components/HistoryView';
import { SettingsView } from './components/SettingsView';
import { GuideView } from './components/GuideView';

interface ToastState {
  message: string;
  tone: 'info' | 'success' | 'error';
}

const NAV_ITEMS: { id: NavTabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'matches', label: 'Semua Match', icon: CalendarDays },
  { id: 'picks', label: 'Hasil Analisa', icon: ClipboardList },
  { id: 'parlay', label: 'Slip Parlay', icon: Layers },
  { id: 'history', label: 'History', icon: History },
  { id: 'settings', label: 'Setting / API', icon: Settings },
  { id: 'guide', label: 'Cara Pakai', icon: BookOpen },
];

const VIEW_TITLES: Record<NavTabId, string> = {
  matches: 'Jadwal & Analisa Otomatis',
  parlay: 'Analisa & Slip Parlay',
  picks: 'Hasil Analisa Kita',
  history: 'Arsip & Evaluasi FT',
  settings: 'Konfigurasi & Diagnostik 2 API',
  guide: 'Panduan Metode ANGINE',
};

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTabId>('matches');
  const [todayIso, setTodayIso] = useState<string>(() => getLocalTodayIso());
  const [selectedDate, setSelectedDate] = useState<string>(() => getLocalTodayIso());

  const [settings, setSettings] = useState<ApiSettings>(() => loadSettings());
  const [matches, setMatches] = useState<MatchItem[]>(() => loadMatches());
  const [picks, setPicks] = useState<PickItem[]>(() => loadPicks());
  const [parlayLegs, setParlayLegs] = useState<ParlayLeg[]>(() => loadParlaySlip());
  const [historyPicks, setHistoryPicks] = useState<PickItem[]>(() => loadHistoryPicks());
  const [historyParlays, setHistoryParlays] = useState<ParlayTicket[]>(() => loadHistoryParlays());
  const [standingsByLeague, setStandingsByLeague] = useState<Record<string, LeagueStandingsData>>(
    () => loadStandings()
  );

  const [toast, setToast] = useState<ToastState | null>(null);
  const autoScoreCheckedRef = useRef(false);
  const storeHydratedRef = useRef(false);
  const storeSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    fetchServerWorkspaceStore()
      .then((serverData) => {
        if (!active) return;
        if (serverData) {
          if (Array.isArray(serverData.historyPicks) && serverData.historyPicks.length > 0) {
            setHistoryPicks((prev) => mergeRecordsById(prev, serverData.historyPicks || []));
          }
          if (Array.isArray(serverData.historyParlays) && serverData.historyParlays.length > 0) {
            setHistoryParlays((prev) => mergeRecordsById(prev, serverData.historyParlays || []));
          }
          if (Array.isArray(serverData.picks) && serverData.picks.length > 0) {
            setPicks((prev) => (prev.length === 0 ? serverData.picks || [] : prev));
          }
          if (Array.isArray(serverData.parlayLegs) && serverData.parlayLegs.length > 0) {
            setParlayLegs((prev) => (prev.length === 0 ? serverData.parlayLegs || [] : prev));
          }
          if (
            serverData.standingsByLeague &&
            typeof serverData.standingsByLeague === 'object'
          ) {
            setStandingsByLeague((prev) => ({
              ...serverData.standingsByLeague,
              ...prev,
            }));
          }
        }
      })
      .finally(() => {
        if (active) {
          storeHydratedRef.current = true;
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    saveMatches(matches);
  }, [matches]);

  useEffect(() => {
    savePicks(picks);
  }, [picks]);

  useEffect(() => {
    saveParlaySlip(parlayLegs);
  }, [parlayLegs]);

  useEffect(() => {
    saveHistoryPicks(historyPicks);
  }, [historyPicks]);

  useEffect(() => {
    saveHistoryParlays(historyParlays);
  }, [historyParlays]);

  useEffect(() => {
    saveStandings(standingsByLeague);
  }, [standingsByLeague]);

  useEffect(() => {
    if (!storeHydratedRef.current) return;
    if (storeSyncTimerRef.current) clearTimeout(storeSyncTimerRef.current);
    storeSyncTimerRef.current = setTimeout(() => {
      void pushServerWorkspaceStore({
        settings,
        picks,
        parlayLegs,
        historyPicks,
        historyParlays,
        standingsByLeague,
      });
    }, 900);
    return () => {
      if (storeSyncTimerRef.current) clearTimeout(storeSyncTimerRef.current);
    };
  }, [settings, picks, parlayLegs, historyPicks, historyParlays, standingsByLeague]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  // Deteksi pergantian hari otomatis (lewat tengah malam) agar selalu ada update setiap hari
  useEffect(() => {
    const timer = setInterval(() => {
      const current = getLocalTodayIso();
      if (current !== todayIso) {
        setTodayIso(current);
        setSelectedDate(current);
        autoScoreCheckedRef.current = false;
        setToast({
          message: `Hari baru (${current}) dimulai — jadwal hari ini ditarik otomatis.`,
          tone: 'info',
        });
      }
    }, 60 * 1000);
    return () => clearInterval(timer);
  }, [todayIso]);

  // Sinkronkan konfigurasi Worker ke penjadwal harian server
  useEffect(() => {
    if (!settings.footballWorkerUrl.trim()) return;
    fetch('/api/daily-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        footballWorkerUrl: settings.footballWorkerUrl,
        footballProvider: settings.footballProvider,
        oddsWorkerUrl: settings.oddsWorkerUrl,
      }),
    }).catch(() => {
      // silent
    });
  }, [settings.footballWorkerUrl, settings.footballProvider, settings.oddsWorkerUrl]);

  // Kunci snapshot prediksi otomatis saat jam kick-off terlewati atau sudah settled
  useEffect(() => {
    const enforceKickoffLocks = () => {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      setPicks((prev) => {
        let changed = false;
        const next = prev.map((p) => {
          if (p.outcome === 'PENDING' && !p.lockedAt && isPickKickoffReached(p, nowMs)) {
            changed = true;
            return lockPickAtKickoff(p, 'kickoff', nowIso);
          }
          if (p.outcome !== 'PENDING' && !p.lockedAt) {
            changed = true;
            return lockPickAtKickoff(p, 'settled', nowIso);
          }
          return p;
        });
        return changed ? next : prev;
      });
    };

    enforceKickoffLocks();
    const timer = setInterval(enforceKickoffLocks, 60 * 1000);
    return () => clearInterval(timer);
  }, [picks]);

  // Sinkronkan otomatis skor FT pick pending (maksimal 1x tiap 30 menit)
  useEffect(() => {
    if (autoScoreCheckedRef.current) return;
    if (!settings.footballWorkerUrl.trim()) return;
    const pendingDates = Array.from(
      new Set(
        picks
          .filter(
            (p) =>
              p.outcome === 'PENDING' &&
              /^\d{4}-\d{2}-\d{2}$/.test(p.date) &&
              p.date <= todayIso
          )
          .map((p) => p.date)
      )
    );
    if (pendingDates.length === 0) return;

    const lastSyncAt = loadLastAutoScoreSyncAt();
    if (Date.now() - lastSyncAt < 1000 * 60 * 30) {
      autoScoreCheckedRef.current = true;
      return;
    }

    autoScoreCheckedRef.current = true;
    saveLastAutoScoreSyncAt(Date.now());

    fetchScoresForDates(settings, pendingDates, false)
      .then((remoteMatches) => {
        if (!remoteMatches.length) return;
        let updatedCount = 0;
        setPicks((prev) =>
          prev.map((p) => {
            if (p.outcome !== 'PENDING') return p;
            const matched = findFinishedScoreMatch(p, remoteMatches);
            if (!matched || matched.scoreHome === null || matched.scoreAway === null) return p;
            const settled = settleMarketOutcome(
              p.analysis.market,
              p.analysis.marketLine,
              matched.scoreHome,
              matched.scoreAway
            );
            updatedCount += 1;
            return lockPickAtKickoff(
              {
                ...p,
                utcDate: p.utcDate || matched.utcDate,
                finalScoreHome: matched.scoreHome,
                finalScoreAway: matched.scoreAway,
                outcome: settled,
                evaluationNote:
                  p.evaluationNote && !p.evaluationNote.startsWith('Auto FT')
                    ? p.evaluationNote
                    : `Auto FT ${matched.scoreHome}-${matched.scoreAway} (${getOutcomeLabel(settled)})`,
              },
              'settled'
            );
          })
        );
        if (updatedCount > 0) {
          setToast({
            message: `${updatedCount} hasil analisa selesai FT diperbarui otomatis.`,
            tone: 'success',
          });
        }
      })
      .catch(() => {
        // non-fatal
      });
  }, [picks, settings, todayIso]);

  const notify = (message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setToast({ message, tone });
  };

  const handleSaveSettings = (next: ApiSettings) => {
    setSettings(next);
    saveSettings(next);
  };

  const savedMatchIds = useMemo(() => new Set(picks.map((p) => p.matchId)), [picks]);

  const buildPickRecord = (match: MatchItem, analysis: AngineAnalysis, idx = 0): PickItem => {
    const nowIso = new Date().toISOString();
    const versionFields = createInitialVersionFields(match, analysis, nowIso);
    const stampedAnalysis = versionFields.initialAnalysis ?? {
      ...analysis,
      modelVersion: analysis.modelVersion || MODEL_VERSION,
      ruleVersion: analysis.ruleVersion || RULE_VERSION,
      analyzedAt: analysis.analyzedAt || nowIso,
    };

    return {
      id: `pick-${match.id}-${Date.now()}-${idx}`,
      matchId: match.id,
      date: match.date,
      kickoffTime: match.kickoffTime,
      league: match.league,
      home: match.home,
      away: match.away,
      statusAtPick: match.status,
      finalScoreHome: match.scoreHome,
      finalScoreAway: match.scoreAway,
      analysis: stampedAnalysis,
      oddsSnapshot: match.odds ?? null,
      outcome: 'PENDING',
      evaluationNote: '',
      createdAt: nowIso,
      isSample: Boolean(match.isSample || match.source === 'sample'),
      modelVersion: stampedAnalysis.modelVersion || MODEL_VERSION,
      ruleVersion: stampedAnalysis.ruleVersion || RULE_VERSION,
      dataProvenance: match.provenance,
      ...versionFields,
    };
  };

  const handleSavePick = (match: MatchItem, analysis: AngineAnalysis) => {
    const existing = picks.find((p) => p.matchId === match.id);
    if (!existing) {
      const newPick = buildPickRecord(match, analysis);
      setPicks((prev) => [newPick, ...prev]);
      notify(
        `Pick ${match.home} vs ${match.away} disimpan ke Hasil Analisa (Snapshot v1).`,
        'success'
      );
      return;
    }

    const { updatedPick, added, blockedByLock } = appendPickVersion(
      existing,
      analysis,
      match.odds,
      'manual_edit',
      'Re-analisa dari panel match'
    );

    if (blockedByLock) {
      setPicks((prev) => prev.map((p) => (p.id === existing.id ? updatedPick : p)));
      notify('Prediksi sudah terkunci saat kick-off — versi awal tidak dapat diubah.', 'error');
      return;
    }

    if (added) {
      setPicks((prev) => prev.map((p) => (p.id === existing.id ? updatedPick : p)));
      notify(
        `Versi prediksi baru (v${updatedPick.currentVersion}) untuk ${match.home} vs ${match.away} disimpan — snapshot awal v1 tetap terjaga.`,
        'success'
      );
      return;
    }

    notify(
      `Belum ada perubahan baru dibanding versi terakhir (v${updatedPick.currentVersion ?? 1}) untuk ${match.home} vs ${match.away}.`,
      'info'
    );
  };

  const handleSaveManyPicks = (items: { match: MatchItem; analysis: AngineAnalysis }[]) => {
    if (items.length === 0) return;
    const existingIds = new Set(picks.map((p) => p.matchId));
    const additions: PickItem[] = [];
    items.forEach(({ match, analysis }, idx) => {
      if (existingIds.has(match.id)) return;
      existingIds.add(match.id);
      additions.push(buildPickRecord(match, analysis, idx));
    });
    if (additions.length === 0) {
      notify('Semua pertandingan tersebut sudah tersimpan di Hasil Analisa.', 'info');
      return;
    }
    setPicks((prev) => {
      const prevIds = new Set(prev.map((p) => p.matchId));
      const uniqueAdditions = additions.filter((a) => !prevIds.has(a.matchId));
      return uniqueAdditions.length > 0 ? [...uniqueAdditions, ...prev] : prev;
    });
    notify(`${additions.length} hasil analisa berhasil disimpan ke Hasil Analisa.`, 'success');
  };

  const handleImportPlayableMatches = () => {
    const candidates: { match: MatchItem; analysis: AngineAnalysis }[] = [];
    matches.forEach((m) => {
      if (savedMatchIds.has(m.id)) return;
      const dec = m.autoResult?.decision;
      if (dec !== 'GAS' && dec !== 'GANTI') return;
      const analysis = buildAutoAngineAnalysis(m);
      if (analysis) candidates.push({ match: m, analysis });
    });
    if (candidates.length === 0) {
      notify('Tidak ada match GAS / GANTI baru untuk dimuat.', 'info');
      return;
    }
    handleSaveManyPicks(candidates);
  };

  const handleUpdateMatchAnalysis = (
    matchId: string,
    autoInputs: AngineFormulaInputs,
    autoResult: AngineCalculationResult,
    intel?: FixtureIntelData | null
  ) => {
    setMatches((prev) =>
      prev.map((m) => {
        if (m.id !== matchId) return m;
        const nextMatch: MatchItem = {
          ...m,
          autoInputs,
          autoResult,
          intel: intel !== undefined ? intel : m.intel,
        };
        const probModel = computeProbabilityModel(nextMatch, autoInputs, {
          market: autoInputs.market,
          line: autoInputs.marketLine,
          decimalOdds: autoInputs.decimalOdds,
        });
        const riskReport = evaluateMarketAndRisk(nextMatch, autoInputs, autoResult, probModel);
        const fingerprint = buildMatchInputFingerprint(
          nextMatch,
          autoInputs,
          m.homeStanding ?? null,
          m.awayStanding ?? null
        );
        return {
          ...nextMatch,
          autoResult: {
            ...autoResult,
            decision: riskReport.finalDecision,
            gantiSuggestion: riskReport.decisionReason,
          },
          probabilityModel: probModel,
          riskReport,
          changeFingerprint: fingerprint,
          lastEventTrigger: 'manual_edit',
          lastEvaluatedAt: new Date().toISOString(),
        };
      })
    );
  };

  const handleAddToParlayFromMatch = (match: MatchItem, analysis: AngineAnalysis) => {
    const missingData =
      !match.odds || (!analysis.playersOutHome.trim() && !analysis.playersOutAway.trim());
    const pm = analysis.probabilityModel ?? match.probabilityModel;
    const rr = analysis.riskReport ?? match.riskReport;
    const matchedCand = rr?.candidates?.find((c) => c.market === analysis.market);
    const modelWinProb =
      matchedCand?.winProb ??
      (pm?.selectedMarketEval?.market === analysis.market ? pm.selectedMarketEval.winProb : null);
    const modelPushProb =
      matchedCand?.pushProb ??
      (pm?.selectedMarketEval?.market === analysis.market ? pm.selectedMarketEval.pushProb : 0);
    const fairOdds =
      matchedCand?.fairOdds ??
      (pm?.selectedMarketEval?.market === analysis.market ? pm.selectedMarketEval.fairOdds : null);

    const newLeg: ParlayLeg = {
      id: `leg-${match.id}-${Date.now()}`,
      matchId: match.id,
      date: match.date,
      utcDate: match.utcDate,
      kickoffTime: match.kickoffTime,
      league: match.league,
      home: match.home,
      away: match.away,
      market: analysis.market,
      marketLine: analysis.marketLine,
      decimalOdds: analysis.decimalOdds,
      xBursa: analysis.xBursa,
      alasan: analysis.alasan,
      outcome: 'PENDING',
      hasMissingData: missingData,
      modelWinProb: modelWinProb ?? null,
      modelPushProb: modelPushProb ?? 0,
      fairOdds: fairOdds ?? null,
      isOddsStale: match.oddsProvenance?.freshnessStatus === 'stale',
      angineDecision: rr?.finalDecision ?? analysis.angineDecision ?? match.autoResult?.decision,
      hasBlockingRisk: Boolean(rr?.hasBlockingRisk || rr?.finalDecision === 'NO BET'),
      oddsBookmaker: match.odds?.bookmaker,
    };
    setParlayLegs((prev) => [...prev, newLeg]);
    notify(`${match.home} vs ${match.away} ditambahkan ke Slip Parlay.`, 'success');
  };

  const handleAddPickToParlay = (pick: PickItem) => {
    const missingData =
      !pick.oddsSnapshot ||
      (!pick.analysis.playersOutHome.trim() && !pick.analysis.playersOutAway.trim());
    const pm = pick.analysis.probabilityModel;
    const rr = pick.analysis.riskReport;
    const matchedCand = rr?.candidates?.find((c) => c.market === pick.analysis.market);
    const modelWinProb =
      matchedCand?.winProb ??
      (pm?.selectedMarketEval?.market === pick.analysis.market ? pm.selectedMarketEval.winProb : null);
    const modelPushProb =
      matchedCand?.pushProb ??
      (pm?.selectedMarketEval?.market === pick.analysis.market ? pm.selectedMarketEval.pushProb : 0);
    const fairOdds =
      matchedCand?.fairOdds ??
      (pm?.selectedMarketEval?.market === pick.analysis.market ? pm.selectedMarketEval.fairOdds : null);

    const newLeg: ParlayLeg = {
      id: `leg-${pick.id}-${Date.now()}`,
      matchId: pick.matchId,
      date: pick.date,
      utcDate: pick.utcDate,
      kickoffTime: pick.kickoffTime,
      league: pick.league,
      home: pick.home,
      away: pick.away,
      market: pick.analysis.market,
      marketLine: pick.analysis.marketLine,
      decimalOdds: pick.analysis.decimalOdds,
      xBursa: pick.analysis.xBursa,
      alasan: pick.analysis.alasan,
      outcome: pick.outcome,
      hasMissingData: missingData,
      modelWinProb: modelWinProb ?? null,
      modelPushProb: modelPushProb ?? 0,
      fairOdds: fairOdds ?? null,
      angineDecision: rr?.finalDecision ?? pick.analysis.angineDecision,
      hasBlockingRisk: Boolean(rr?.hasBlockingRisk || rr?.finalDecision === 'NO BET'),
      oddsBookmaker: pick.oddsSnapshot?.bookmaker,
    };
    setParlayLegs((prev) => [...prev, newLeg]);
    notify(`${pick.home} vs ${pick.away} masuk ke Slip Parlay.`, 'success');
  };

  const handleArchivePick = (pick: PickItem) => {
    const now = new Date().toISOString();
    const locked = lockPickAtKickoff(
      pick,
      pick.outcome !== 'PENDING' ? 'settled' : 'manual',
      now
    );
    const archived: PickItem = {
      ...locked,
      archivedAt: now,
    };
    setHistoryPicks((prev) => [archived, ...prev]);
    setPicks((prev) => prev.filter((p) => p.id !== pick.id));
    notify(`Pick ${pick.home} vs ${pick.away} diarsipkan ke History.`, 'success');
  };

  const handleArchiveManyPicks = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const now = new Date().toISOString();
    const toArchive = picks
      .filter((p) => idSet.has(p.id))
      .map((p) => ({
        ...lockPickAtKickoff(p, p.outcome !== 'PENDING' ? 'settled' : 'manual', now),
        archivedAt: now,
      }));
    if (toArchive.length === 0) return;
    setHistoryPicks((prev) => [...toArchive, ...prev]);
    setPicks((prev) => prev.filter((p) => !idSet.has(p.id)));
    notify(`${toArchive.length} hasil analisa selesai diarsipkan ke History.`, 'success');
  };

  const handleArchiveParlayTicket = (ticket: ParlayTicket) => {
    setHistoryParlays((prev) => [ticket, ...prev]);
    notify(`Tiket Parlay "${ticket.title}" diarsipkan ke History.`, 'success');
    setActiveTab('history');
  };

  const handleUpdateHistoryPickOutcome = (id: string, outcome: PickOutcome) => {
    setHistoryPicks((prev) => prev.map((p) => (p.id === id ? { ...p, outcome } : p)));
    notify('Status hasil arsip diperbarui.', 'info');
  };

  const handleImportBackup = (importedPicks: PickItem[], importedParlays: ParlayTicket[]) => {
    setHistoryPicks((prev) => {
      const ids = new Set(prev.map((x) => x.id));
      const merged = [...prev];
      importedPicks.forEach((p) => {
        if (p?.id && !ids.has(p.id)) merged.push(p);
      });
      return merged;
    });
    setHistoryParlays((prev) => {
      const ids = new Set(prev.map((x) => x.id));
      const merged = [...prev];
      importedParlays.forEach((t) => {
        if (t?.id && !ids.has(t.id)) merged.push(t);
      });
      return merged;
    });
  };

  return (
    <div className="min-h-screen bg-[#090D11] text-slate-100 flex flex-col md:flex-row">
      <aside className="hidden md:flex md:w-60 md:shrink-0 flex-col bg-[#0D1218] border-r border-slate-800/90 sticky top-0 h-screen">
        <div className="px-5 py-5 border-b border-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab('matches')}
            className="text-left block"
          >
            <span className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap">
              BOLA OM SAUDI
            </span>
          </button>
        </div>

        <nav aria-label="Navigasi Utama" className="flex-1 p-3 flex flex-col gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const countBadge =
              item.id === 'parlay' && parlayLegs.length > 0
                ? parlayLegs.length
                : item.id === 'picks' && picks.length > 0
                  ? picks.length
                  : null;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-[#D4AF37] text-[#090D11] font-semibold'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {countBadge !== null && (
                  <span
                    className={`font-mono-tabular text-xs ${
                      isActive ? 'text-[#090D11]' : 'text-slate-400'
                    }`}
                  >
                    {countBadge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 text-xs text-slate-400 leading-relaxed">
          <div className="text-slate-200 font-medium">Analisa Only · Bukan Judi</div>
          <div className="mt-0.5">Metode ANGINE · Data asli tanpa tebak-tebakan</div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col pb-16 md:pb-0">
        <header className="bg-[#0D1218] border-b border-slate-800 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-8 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <span className="md:hidden font-display text-base font-bold text-white whitespace-nowrap shrink-0">
              BOLA OM SAUDI
            </span>
            <span className="hidden md:inline text-xs text-slate-400 whitespace-nowrap shrink-0">
              Workspace Analisa
            </span>
            <span className="hidden md:inline text-slate-600" aria-hidden="true">
              /
            </span>
            <h1 className="text-sm sm:text-base font-semibold text-white truncate">
              {VIEW_TITLES[activeTab]}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab(activeTab === 'parlay' ? 'matches' : 'parlay')}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[#D4AF37] hover:bg-[#E0BE4A] text-[#090D11] transition-colors whitespace-nowrap shrink-0 font-mono-tabular"
            >
              {activeTab === 'parlay'
                ? 'Kembali ke Match'
                : `Slip Parlay (${parlayLegs.length})`}
            </button>
          </div>
        </header>

        {toast && (
          <div className="px-4 sm:px-6 pt-4">
            <div
              role="status"
              className={`max-w-6xl mx-auto rounded-md border px-4 py-2.5 text-xs flex items-center justify-between gap-3 ${
                toast.tone === 'success'
                  ? 'bg-emerald-950/50 border-emerald-800/70 text-emerald-100'
                  : toast.tone === 'error'
                    ? 'bg-red-950/50 border-red-800/70 text-red-100'
                    : 'bg-slate-900 border-slate-700 text-slate-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {toast.tone === 'error' ? (
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                )}
                <span>{toast.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Tutup notifikasi"
                className="text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 w-full max-w-6xl mx-auto p-4 sm:p-6">
          {activeTab === 'matches' && (
            <MatchesWorkspace
              matches={matches}
              setMatches={setMatches}
              settings={settings}
              todayIso={todayIso}
              selectedDate={selectedDate}
              setSelectedDate={setSelectedDate}
              standingsByLeague={standingsByLeague}
              setStandingsByLeague={setStandingsByLeague}
              savedMatchIds={savedMatchIds}
              onSavePick={handleSavePick}
              onSaveManyPicks={handleSaveManyPicks}
              onAddToParlay={handleAddToParlayFromMatch}
              onUpdateMatchAnalysis={handleUpdateMatchAnalysis}
              onNotify={notify}
              onOpenSettings={() => setActiveTab('settings')}
            />
          )}

          {activeTab === 'parlay' && (
            <ParlayBuilder
              legs={parlayLegs}
              setLegs={setParlayLegs}
              matches={matches}
              onArchiveTicket={handleArchiveParlayTicket}
              onGoMatches={() => setActiveTab('matches')}
            />
          )}

          {activeTab === 'picks' && (
            <PicksView
              picks={picks}
              setPicks={setPicks}
              matches={matches}
              settings={settings}
              onAddPickToParlay={handleAddPickToParlay}
              onArchivePick={handleArchivePick}
              onArchiveManyPicks={handleArchiveManyPicks}
              onImportPlayableMatches={handleImportPlayableMatches}
              onGoMatches={() => setActiveTab('matches')}
              onNotify={notify}
            />
          )}

          {activeTab === 'history' && (
            <HistoryView
              historyPicks={historyPicks}
              activePicks={picks}
              historyParlays={historyParlays}
              onUpdateHistoryPickOutcome={handleUpdateHistoryPickOutcome}
              onImportBackup={handleImportBackup}
              onNotify={notify}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              settings={settings}
              onSaveSettings={handleSaveSettings}
              selectedDate={selectedDate}
              onNotify={notify}
            />
          )}

          {activeTab === 'guide' && <GuideView />}
        </main>
      </div>

      <nav
        aria-label="Navigasi Mobile"
        className="md:hidden fixed bottom-0 inset-x-0 bg-[#0D1218] border-t border-slate-800 grid grid-cols-6 z-30"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`py-2 px-1 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                isActive ? 'text-[#D4AF37]' : 'text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-full">{item.label.split(' ')[0]}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
