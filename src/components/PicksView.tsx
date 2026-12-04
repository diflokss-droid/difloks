import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Copy,
  Download,
  FileText,
  LayoutGrid,
  List,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type { ApiSettings, MatchItem, PickItem, PickOutcome } from '../types/bola';
import {
  formatIndonesianDate,
  getMarketLabel,
  getOutcomeLabel,
  getXBursaLabel,
  settleMarketOutcome,
} from '../utils/parsers';
import { buildAutoAngineAnalysis } from '../utils/autoStats';
import { fetchScoresForDates, findFinishedScoreMatch } from '../utils/scoreSync';
import {
  appendPickVersion,
  didPickChangeFromInitial,
  ensurePickVersions,
  getVersionReasonLabel,
  isPickLocked,
  lockPickAtKickoff,
} from '../utils/predictionVersioning';

interface PicksViewProps {
  picks: PickItem[];
  setPicks: React.Dispatch<React.SetStateAction<PickItem[]>>;
  matches: MatchItem[];
  settings: ApiSettings;
  onAddPickToParlay: (pick: PickItem) => void;
  onArchivePick: (pick: PickItem) => void;
  onArchiveManyPicks: (ids: string[]) => void;
  onImportPlayableMatches: () => void;
  onGoMatches: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type SortMode = 'SCORE_DESC' | 'KICKOFF_ASC' | 'RECENT';
type ViewMode = 'table' | 'cards';

const OUTCOMES: PickOutcome[] = [
  'PENDING',
  'WIN',
  'HALF_WIN',
  'VOID',
  'HALF_LOSE',
  'LOSE',
];

function getOutcomeTextColor(outcome: PickOutcome): string {
  switch (outcome) {
    case 'WIN':
    case 'HALF_WIN':
      return 'text-emerald-400';
    case 'LOSE':
      return 'text-red-400';
    case 'HALF_LOSE':
      return 'text-amber-300';
    case 'VOID':
      return 'text-slate-300';
    case 'PENDING':
      return 'text-slate-400';
  }
}

function getDecisionStyle(decision?: string) {
  if (decision === 'GAS') {
    return {
      text: 'text-emerald-400',
      borderLeft: 'border-l-emerald-500',
    };
  }
  if (decision === 'GANTI') {
    return {
      text: 'text-amber-300',
      borderLeft: 'border-l-amber-400',
    };
  }
  if (decision === 'NO BET') {
    return {
      text: 'text-red-400',
      borderLeft: 'border-l-red-500',
    };
  }
  return {
    text: 'text-slate-300',
    borderLeft: 'border-l-slate-700',
  };
}

function isLineupPending(pick: PickItem): boolean {
  const h = (pick.analysis.lineupHomeNote || '').toLowerCase();
  const o = (pick.analysis.playersOutHome || '').toLowerCase();
  return h.includes('belum') || o.includes('belum');
}

export const PicksView: React.FC<PicksViewProps> = ({
  picks,
  setPicks,
  matches,
  settings,
  onAddPickToParlay,
  onArchivePick,
  onArchiveManyPicks,
  onImportPlayableMatches,
  onGoMatches,
  onNotify,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [sortMode, setSortMode] = useState<SortMode>('SCORE_DESC');
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expandedReportId, setExpandedReportId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState<'short' | 'full' | null>(null);
  const [filterMode, setFilterMode] = useState<'ALL' | 'GAS' | 'GANTI' | 'PENDING' | 'SETTLED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);

  const matchById = useMemo(() => {
    const map = new Map<string, MatchItem>();
    matches.forEach((m) => map.set(m.id, m));
    return map;
  }, [matches]);

  const unsavedPlayableCount = useMemo(() => {
    const existingMatchIds = new Set(picks.map((p) => p.matchId));
    return matches.filter(
      (m) =>
        !existingMatchIds.has(m.id) &&
        m.autoResult &&
        (m.autoResult.decision === 'GAS' || m.autoResult.decision === 'GANTI') &&
        Boolean(buildAutoAngineAnalysis(m))
    ).length;
  }, [matches, picks]);

  const lineupUpdatesAvailable = useMemo(() => {
    let count = 0;
    picks.forEach((p) => {
      if (isPickLocked(p)) return;
      const m = matchById.get(p.matchId);
      if (!m) return;
      if (isLineupPending(p) && m.autoInputs?.lineupChecked1Jam) {
        count += 1;
      }
    });
    return count;
  }, [picks, matchById]);

  const stats = useMemo(() => {
    let gasCount = 0;
    let gantiCount = 0;
    let pendingCount = 0;
    let wonCount = 0;
    let lostCount = 0;
    let settledCount = 0;
    let gasWon = 0;
    let gasSettled = 0;
    let gantiWon = 0;
    let gantiSettled = 0;
    let oddsSum = 0;
    let scoreSum = 0;
    let scoreCount = 0;

    picks.forEach((p) => {
      if (p.isSample) return;
      if (p.analysis.angineDecision === 'GAS') gasCount += 1;
      else if (p.analysis.angineDecision === 'GANTI') gantiCount += 1;

      oddsSum += Number(p.analysis.decimalOdds || 0);
      if (typeof p.analysis.skorAngine === 'number') {
        scoreSum += p.analysis.skorAngine;
        scoreCount += 1;
      }

      if (p.outcome === 'PENDING') {
        pendingCount += 1;
      } else {
        settledCount += 1;
        const isWin = p.outcome === 'WIN' || p.outcome === 'HALF_WIN';
        const isLoss = p.outcome === 'LOSE' || p.outcome === 'HALF_LOSE';
        if (isWin) wonCount += 1;
        if (isLoss) lostCount += 1;

        if (p.analysis.angineDecision === 'GAS') {
          gasSettled += 1;
          if (isWin) gasWon += 1;
        } else if (p.analysis.angineDecision === 'GANTI') {
          gantiSettled += 1;
          if (isWin) gantiWon += 1;
        }
      }
    });

    const nonSampleCount = picks.filter((p) => !p.isSample).length;
    const accuracyPct = settledCount > 0 ? Math.round((wonCount / settledCount) * 100) : null;
    const avgOdds = nonSampleCount > 0 ? oddsSum / nonSampleCount : 0;
    const avgScore = scoreCount > 0 ? scoreSum / scoreCount : null;

    return {
      total: picks.length,
      gasCount,
      gantiCount,
      pendingCount,
      wonCount,
      lostCount,
      settledCount,
      accuracyPct,
      avgOdds,
      avgScore,
      gasWon,
      gasSettled,
      gantiWon,
      gantiSettled,
    };
  }, [picks]);

  const filteredPicks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = picks.filter((p) => {
      if (filterMode === 'PENDING' && p.outcome !== 'PENDING') return false;
      if (filterMode === 'SETTLED' && p.outcome === 'PENDING') return false;
      if (filterMode === 'GAS' && p.analysis.angineDecision !== 'GAS') return false;
      if (filterMode === 'GANTI' && p.analysis.angineDecision !== 'GANTI') return false;
      if (q) {
        const hay = `${p.home} ${p.away} ${p.league} ${p.analysis.alasan}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortMode === 'SCORE_DESC') {
      sorted.sort((a, b) => {
        const rankDecision = (d?: string) => (d === 'GAS' ? 2 : d === 'GANTI' ? 1 : 0);
        const rDiff =
          rankDecision(b.analysis.angineDecision) - rankDecision(a.analysis.angineDecision);
        if (rDiff !== 0) return rDiff;
        return (b.analysis.skorAngine ?? -99) - (a.analysis.skorAngine ?? -99);
      });
    } else if (sortMode === 'KICKOFF_ASC') {
      sorted.sort((a, b) =>
        `${a.date} ${a.kickoffTime || '99:99'}`.localeCompare(
          `${b.date} ${b.kickoffTime || '99:99'}`
        )
      );
    }
    return sorted;
  }, [picks, filterMode, searchQuery, sortMode]);

  const updatePick = (id: string, patch: Partial<PickItem>) => {
    setPicks((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const handleManualScoreChange = (
    pick: PickItem,
    side: 'home' | 'away',
    rawVal: string
  ) => {
    const parsed = rawVal === '' ? null : Math.max(0, Number(rawVal));
    const nextHome = side === 'home' ? parsed : pick.finalScoreHome;
    const nextAway = side === 'away' ? parsed : pick.finalScoreAway;

    const patch: Partial<PickItem> = {
      finalScoreHome: nextHome,
      finalScoreAway: nextAway,
    };

    const isCompleteScore =
      nextHome !== null &&
      nextAway !== null &&
      Number.isFinite(nextHome) &&
      Number.isFinite(nextAway);

    if (isCompleteScore) {
      const autoOutcome = settleMarketOutcome(
        pick.analysis.market,
        pick.analysis.marketLine,
        nextHome,
        nextAway
      );
      patch.outcome = autoOutcome;
      if (!pick.evaluationNote || pick.evaluationNote.startsWith('Auto FT')) {
        patch.evaluationNote = `Auto FT ${nextHome}-${nextAway} (${getOutcomeLabel(autoOutcome)})`;
      }
    }

    setPicks((prev) =>
      prev.map((p) => {
        if (p.id !== pick.id) return p;
        const merged = { ...p, ...patch };
        return isCompleteScore && merged.outcome !== 'PENDING'
          ? lockPickAtKickoff(merged, 'settled')
          : merged;
      })
    );
  };

  const handleDeletePick = (id: string) => {
    setPicks((prev) => prev.filter((p) => p.id !== id));
    onNotify('Pick dihapus dari Hasil Analisa.', 'info');
  };

  const handleManualLockPick = (pick: PickItem) => {
    if (isPickLocked(pick)) {
      onNotify('Snapshot prediksi sudah terkunci.', 'info');
      return;
    }
    const locked = lockPickAtKickoff(pick, 'manual');
    setPicks((prev) => prev.map((p) => (p.id === pick.id ? locked : p)));
    onNotify(
      `Snapshot ${pick.home} vs ${pick.away} (v${locked.currentVersion ?? 1}) dikunci manual.`,
      'success'
    );
  };

  const handleSyncLineupFromMatches = () => {
    let synced = 0;
    let lockedSkipped = 0;
    const nextPicks = picks.map((p) => {
      const m = matchById.get(p.matchId);
      if (!m || !m.autoInputs?.lineupChecked1Jam) return p;
      const fresh = buildAutoAngineAnalysis(m);
      if (!fresh) return p;
      const { updatedPick, added, blockedByLock } = appendPickVersion(
        p,
        fresh,
        m.odds ?? p.oddsSnapshot,
        'lineup_h1',
        'Update Lineup H-1j'
      );
      if (blockedByLock) {
        lockedSkipped += 1;
        return updatedPick;
      }
      if (added) {
        synced += 1;
        return updatedPick;
      }
      return p;
    });

    if (synced > 0 || lockedSkipped > 0) {
      setPicks(nextPicks);
    }

    if (synced > 0 && lockedSkipped > 0) {
      onNotify(
        `${synced} pick membuat versi baru Lineup H-1j; ${lockedSkipped} pick terkunci kick-off dilewati.`,
        'success'
      );
    } else if (synced > 0) {
      onNotify(
        `${synced} pick diperbarui dengan versi Lineup H-1j (snapshot v1 tetap terjaga).`,
        'success'
      );
    } else if (lockedSkipped > 0) {
      onNotify(`${lockedSkipped} pick sudah melewati kick-off dan terkunci permanen.`, 'info');
    } else {
      onNotify('Belum ada perubahan lineup baru dibanding versi terakhir.', 'info');
    }
  };

  const copyPickSummary = async (pick: PickItem) => {
    const text =
      pick.analysis.reportText ||
      `${pick.home} vs ${pick.away} (${pick.league})\nPilihan: ${getMarketLabel(pick.analysis.market)} ${pick.analysis.marketLine} @${pick.analysis.decimalOdds.toFixed(2)}\nSkor ANGINE: ${pick.analysis.skorAngine ?? '-'} (${pick.analysis.angineDecision ?? '-'})\nAlasan: ${pick.analysis.alasan}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(pick.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      onNotify('Gagal menyalin otomatis.', 'error');
    }
  };

  const copyAllFilteredPicks = async (mode: 'short' | 'full') => {
    if (filteredPicks.length === 0) return;
    const lines = filteredPicks.map((p, idx) => {
      const dec = p.analysis.angineDecision || 'PICK';
      const skor =
        p.analysis.skorAngine !== undefined
          ? `${p.analysis.skorAngine >= 0 ? '+' : ''}${p.analysis.skorAngine}`
          : '-';
      const pred = p.analysis.predictedScore ? `Pred ${p.analysis.predictedScore}` : '';
      const ft =
        p.finalScoreHome !== null && p.finalScoreAway !== null
          ? ` | FT ${p.finalScoreHome}-${p.finalScoreAway} (${getOutcomeLabel(p.outcome)})`
          : '';
      if (mode === 'short') {
        return `${idx + 1}. [${dec} ${skor}] ${p.home} vs ${p.away} (${p.kickoffTime || '-'} WIB)\n   Pick: ${getMarketLabel(p.analysis.market)} ${p.analysis.marketLine} @${p.analysis.decimalOdds.toFixed(2)}${pred ? ` · ${pred}` : ''}${ft}`;
      }
      return `${idx + 1}. [${dec} ${skor}] ${p.home} vs ${p.away} (${p.league}, ${formatIndonesianDate(p.date)} ${p.kickoffTime || '-'} WIB)\n   Pick: ${getMarketLabel(p.analysis.market)} ${p.analysis.marketLine} @${p.analysis.decimalOdds.toFixed(2)}${pred ? ` · ${pred}` : ''}${ft}\n   Alasan: ${p.analysis.alasan}`;
    });
    const header =
      mode === 'short'
        ? `SHORTLIST ANGINE V4.2 (${filteredPicks.length} Match)`
        : `HASIL ANALISA ANGINE V4.2 (${filteredPicks.length} Match)`;
    const text = `${header}\n\n${lines.join(mode === 'short' ? '\n' : '\n\n')}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAll(mode);
      setTimeout(() => setCopiedAll(null), 1800);
      onNotify(
        `${filteredPicks.length} hasil analisa disalin (${mode === 'short' ? 'Format Ringkas WA' : 'Lengkap'}).`,
        'success'
      );
    } catch {
      onNotify('Gagal menyalin otomatis.', 'error');
    }
  };

  const handleSyncScores = async () => {
    const dates = Array.from(
      new Set(picks.map((p) => p.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))
    );
    if (dates.length === 0) {
      onNotify('Tidak ada tanggal pick valid untuk disinkronkan.', 'info');
      return;
    }
    setIsSyncing(true);
    try {
      const remoteMatches = await fetchScoresForDates(settings, dates, true);
      let updatedCount = 0;
      setPicks((prev) =>
        prev.map((p) => {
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
      onNotify(
        updatedCount > 0
          ? `${updatedCount} pick berhasil diperbarui skor FT & hasil otomatis.`
          : 'Belum ada pertandingan berstatus FINISHED untuk pick yang tersimpan.',
        updatedCount > 0 ? 'success' : 'info'
      );
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyinkronkan skor FT.', 'error');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleArchiveSettled = () => {
    const settledIds = picks.filter((p) => p.outcome !== 'PENDING').map((p) => p.id);
    if (settledIds.length === 0) {
      onNotify('Belum ada pick selesai FT untuk diarsipkan.', 'info');
      return;
    }
    onArchiveManyPicks(settledIds);
  };

  const renderDetailBreakdown = (pick: PickItem, isInlinePanel = false) => {
    const isEditing = editingId === pick.id;
    const isReportOpen = expandedReportId === pick.id;
    const lineupUnknown = isLineupPending(pick);
    const versions = ensurePickVersions(pick);
    const locked = isPickLocked(pick);
    const changedFromInitial = didPickChangeFromInitial(pick);
    const initialVer = versions[0];

    return (
      <div className={isInlinePanel ? 'flex flex-col gap-3.5' : 'flex flex-col gap-4'}>
        <div
          className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs ${
            isInlinePanel ? '' : 'pt-3 border-t border-slate-800/80'
          }`}
        >
          <div>
            <div className="text-slate-400">Alasan Analisa</div>
            <div className="text-slate-200 mt-0.5 leading-relaxed">{pick.analysis.alasan}</div>
          </div>
          <div>
            <div className="text-slate-400">Lapis 1 &amp; 6 · X Bursa &amp; Pompa</div>
            <div className="text-slate-200 mt-0.5 font-mono-tabular">
              {getXBursaLabel(pick.analysis.xBursa)}
              {pick.analysis.pompaNote ? ` · ${pick.analysis.pompaNote}` : ''}
            </div>
            {pick.oddsSnapshot && (
              <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
                1X2 {pick.oddsSnapshot.home1x2?.toFixed(2) ?? '-'} /{' '}
                {pick.oddsSnapshot.draw1x2?.toFixed(2) ?? '-'} /{' '}
                {pick.oddsSnapshot.away1x2?.toFixed(2) ?? '-'}
                {pick.oddsSnapshot.bookmaker ? ` · ${pick.oddsSnapshot.bookmaker}` : ''}
              </div>
            )}
            {(pick.modelVersion || pick.analysis.modelVersion) && (
              <div className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                Model: {pick.modelVersion || pick.analysis.modelVersion}
                {pick.analysis.probabilityModel
                  ? ` + ${pick.analysis.probabilityModel.modelVersion}`
                  : ''}
              </div>
            )}
          </div>
          <div>
            <div className="text-slate-400">Lapis 4 · Proyeksi &amp; Kamar Gol</div>
            <div className="text-slate-200 mt-0.5">
              {pick.analysis.kamarGol || 'Kuning (Statistik gol belum lengkap)'}
            </div>
            {pick.analysis.homeStreakNote && (
              <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
                Streak: {pick.analysis.homeStreakNote}
              </div>
            )}
          </div>
          <div>
            <div className="text-slate-400">Lapis 5 · Lineup &amp; OUT</div>
            <div className={`mt-0.5 ${lineupUnknown ? 'text-amber-300' : 'text-emerald-300'}`}>
              {lineupUnknown
                ? 'Kuning — cek lineup 1j sebelum KO'
                : pick.analysis.lineupHomeNote || 'Lineup sudah dicek'}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
              Selisih OUT:{' '}
              {pick.analysis.selisihOut !== undefined
                ? `${pick.analysis.selisihOut >= 0 ? '+' : ''}${pick.analysis.selisihOut.toFixed(2)}`
                : '0.00'}
            </div>
          </div>
        </div>

        {pick.analysis.probabilityModel && (
          <div className="bg-[#090D11] border border-slate-800/80 rounded px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 font-mono-tabular">
            {pick.analysis.probabilityModel.status === 'unavailable' ||
            !pick.analysis.probabilityModel.probs1x2 ? (
              <span className="text-amber-300 font-sans">
                Probability Engine: {pick.analysis.probabilityModel.unavailableReason}
              </span>
            ) : (
              <>
                <span className="text-slate-300">
                  DC 1X2:{' '}
                  {(pick.analysis.probabilityModel.probs1x2.home * 100).toFixed(1)}%/
                  {(pick.analysis.probabilityModel.probs1x2.draw * 100).toFixed(1)}%/
                  {(pick.analysis.probabilityModel.probs1x2.away * 100).toFixed(1)}% · λ{' '}
                  {pick.analysis.probabilityModel.lambdaHome?.toFixed(2)}-
                  {pick.analysis.probabilityModel.lambdaAway?.toFixed(2)}
                </span>
                {pick.analysis.probabilityModel.selectedMarketEval && (
                  <span className="text-slate-200">
                    Win Prob{' '}
                    {(pick.analysis.probabilityModel.selectedMarketEval.winProb * 100).toFixed(1)}%
                    {' · '}Fair @{pick.analysis.probabilityModel.selectedMarketEval.fairOdds?.toFixed(2) ?? '-'}
                    {' · '}±{((pick.analysis.probabilityModel.uncertaintyMargin ?? 0) * 100).toFixed(1)}%
                    {pick.analysis.probabilityModel.selectedMarketEval.expectedValue !== null && (
                      <span
                        className={
                          pick.analysis.probabilityModel.selectedMarketEval.expectedValue >= 0
                            ? ' text-emerald-400'
                            : ' text-red-400'
                        }
                      >
                        {' · '}Est. EV{' '}
                        {pick.analysis.probabilityModel.selectedMarketEval.expectedValue >= 0
                          ? '+'
                          : ''}
                        {(pick.analysis.probabilityModel.selectedMarketEval.expectedValue * 100).toFixed(1)}%
                      </span>
                    )}
                  </span>
                )}
              </>
            )}
          </div>
        )}

        {pick.analysis.riskReport && (
          <div className="bg-[#090D11] border border-slate-800/80 rounded px-3 py-2 text-[11px] flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-slate-400 font-medium">Filter Risiko:</span>
            {pick.analysis.riskReport.riskFlags.map((rf) => (
              <span
                key={rf.id}
                className={
                  rf.severity === 'block'
                    ? 'text-red-400'
                    : rf.severity === 'warn'
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                }
              >
                {rf.label.replace(' Filter', '')}:{' '}
                {rf.severity === 'block' ? 'BLOCK' : rf.severity === 'warn' ? 'WARN' : 'PASS'}
              </span>
            ))}
          </div>
        )}

        {/* Riwayat Versi Prediksi (Immutable Audit Trail) */}
        <div className="bg-[#090D11] border border-slate-800/80 rounded px-3 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <span className="font-medium text-slate-200">
              Riwayat Versi Prediksi ({versions.length})
            </span>
            <span
              className={`inline-flex items-center gap-1 font-mono-tabular text-[11px] ${
                locked ? 'text-amber-300' : 'text-slate-400'
              }`}
            >
              {locked && <Lock className="w-3 h-3" />}
              {locked
                ? `Terkunci (${
                    pick.lockReason === 'settled'
                      ? 'FT'
                      : pick.lockReason === 'manual'
                        ? 'Manual'
                        : 'Kick-off'
                  })`
                : 'Terbuka sebelum Kick-off'}
            </span>
          </div>

          {changedFromInitial && initialVer && (
            <div className="text-[11px] text-amber-300 mb-1.5 font-mono-tabular">
              Berubah dari v1: Awal {initialVer.analysis.angineDecision || '-'} ·{' '}
              {getMarketLabel(initialVer.analysis.market)}{' '}
              {initialVer.analysis.marketLine || ''} @{initialVer.analysis.decimalOdds.toFixed(2)}
            </div>
          )}

          <div className="flex flex-col gap-1 divide-y divide-slate-800/60">
            {versions.map((ver) => {
              const verTime = ver.createdAt
                ? new Date(ver.createdAt).toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '-';
              const skorText =
                ver.analysis.skorAngine !== undefined
                  ? ` (${ver.analysis.skorAngine >= 0 ? '+' : ''}${ver.analysis.skorAngine})`
                  : '';
              return (
                <div
                  key={ver.version}
                  className="pt-1 first:pt-0 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular"
                >
                  <div className="text-slate-300">
                    <span className="text-[#D4AF37] font-semibold">v{ver.version}</span>{' '}
                    <span className="text-slate-400">· {getVersionReasonLabel(ver.reason)}</span>
                    <span className="text-slate-500"> · {verTime} WIB</span>
                  </div>
                  <div className="text-slate-200">
                    {ver.analysis.angineDecision || '-'}
                    {skorText} · {getMarketLabel(ver.analysis.market)}{' '}
                    {ver.analysis.marketLine || ''} @{ver.analysis.decimalOdds.toFixed(2)}
                    {ver.oddsSnapshot?.bookmaker ? ` (${ver.oddsSnapshot.bookmaker})` : ''}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {pick.evaluationNote && (
          <div className="text-xs text-slate-300 bg-[#090D11] border border-slate-800/80 rounded px-3 py-2">
            <span className="text-slate-400">Evaluasi FT:</span> {pick.evaluationNote}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            {pick.analysis.reportText && (
              <button
                type="button"
                onClick={() => setExpandedReportId(isReportOpen ? null : pick.id)}
                className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-[#D4AF37] transition-colors"
              >
                <FileText className="w-3.5 h-3.5" />
                {isReportOpen ? 'Sembunyikan Rincian 11 Lapis' : 'Lihat Rincian 11 Lapis'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setEditingId(isEditing ? null : pick.id)}
              className="text-xs text-[#D4AF37] hover:underline"
            >
              {isEditing ? 'Tutup Form FT' : 'Input / Edit Skor FT'}
            </button>
            {!locked && pick.outcome === 'PENDING' && (
              <button
                type="button"
                onClick={() => handleManualLockPick(pick)}
                className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-amber-300 transition-colors"
              >
                <Lock className="w-3 h-3" />
                Kunci Snapshot
              </button>
            )}
          </div>

          {isInlinePanel && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onArchivePick(pick)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors"
              >
                <Archive className="w-3 h-3" />
                Arsipkan
              </button>
              <button
                type="button"
                onClick={() => handleDeletePick(pick.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-red-950/40 hover:bg-red-900/50 text-red-300 transition-colors"
              >
                <Trash2 className="w-3 h-3" />
                Hapus
              </button>
            </div>
          )}
        </div>

        {isReportOpen && pick.analysis.reportText && (
          <pre className="bg-[#090D11] border border-slate-800 rounded-md p-3 text-xs font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap">
            {pick.analysis.reportText}
          </pre>
        )}

        {isEditing && (
          <div className="pt-3 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Skor FT Home</label>
              <input
                type="number"
                min="0"
                value={pick.finalScoreHome ?? ''}
                onChange={(e) => handleManualScoreChange(pick, 'home', e.target.value)}
                className="w-full px-2.5 py-1.5 text-sm font-mono-tabular bg-[#090D11] border border-slate-800 rounded-md text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Skor FT Away</label>
              <input
                type="number"
                min="0"
                value={pick.finalScoreAway ?? ''}
                onChange={(e) => handleManualScoreChange(pick, 'away', e.target.value)}
                className="w-full px-2.5 py-1.5 text-sm font-mono-tabular bg-[#090D11] border border-slate-800 rounded-md text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Hasil Pick (Otomatis)
              </label>
              <select
                value={pick.outcome}
                onChange={(e) => updatePick(pick.id, { outcome: e.target.value as PickOutcome })}
                className="w-full px-2.5 py-1.5 text-xs bg-[#090D11] border border-slate-800 rounded-md text-slate-100"
              >
                {OUTCOMES.map((o) => (
                  <option key={o} value={o}>
                    {getOutcomeLabel(o)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Catatan Evaluasi FT</label>
              <input
                type="text"
                value={pick.evaluationNote}
                onChange={(e) => updatePick(pick.id, { evaluationNote: e.target.value })}
                placeholder="Sesuai bacaan / meleset di..."
                className="w-full px-2.5 py-1.5 text-xs bg-[#090D11] border border-slate-800 rounded-md text-slate-100"
              />
            </div>
          </div>
        )}
      </div>
    );
  };

  if (picks.length === 0) {
    return (
      <div className="bg-[#11171D] border border-slate-800 rounded-lg py-16 px-6 text-center flex flex-col items-center gap-3">
        <ClipboardList className="w-8 h-8 text-slate-600" />
        <h3 className="text-base font-semibold text-slate-100">
          Belum ada hasil analisa tersimpan
        </h3>
        <p className="text-xs text-slate-400 max-w-md">
          Simpan kandidat GAS / GANTI dari daftar jadwal untuk memantau skor FT, akurasi rumus
          ANGINE V4.2, serta menyalin shortlist harian siap kirim.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2.5 mt-1">
          {unsavedPlayableCount > 0 && (
            <button
              type="button"
              onClick={onImportPlayableMatches}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#D4AF37] hover:bg-[#E0BE4A] text-[#090D11] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Muat Semua GAS &amp; GANTI ({unsavedPlayableCount})
            </button>
          )}
          <button
            type="button"
            onClick={onGoMatches}
            className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              unsavedPlayableCount > 0
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                : 'bg-[#D4AF37] hover:bg-[#E0BE4A] text-[#090D11]'
            }`}
          >
            Ke Halaman Semua Match
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 1. KPI Ringkasan Performa & Akurasi ANGINE (Lapis 11) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#11171D] border border-slate-800 rounded-lg px-4 py-3">
          <div className="text-xs text-slate-400">Total Pick Analisa</div>
          <div className="text-xl font-semibold font-mono-tabular text-white mt-0.5">
            {stats.total}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
            GAS {stats.gasCount} · GANTI {stats.gantiCount}
          </div>
        </div>

        <div className="bg-[#11171D] border border-slate-800 rounded-lg px-4 py-3">
          <div className="text-xs text-slate-400">Akurasi ANGINE</div>
          <div className="text-xl font-semibold font-mono-tabular text-[#D4AF37] mt-0.5">
            {stats.accuracyPct !== null ? `${stats.accuracyPct}%` : '-'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
            {stats.settledCount > 0
              ? `${stats.wonCount} benar dari ${stats.settledCount} FT`
              : 'Menunggu hasil FT'}
          </div>
        </div>

        <div className="bg-[#11171D] border border-slate-800 rounded-lg px-4 py-3">
          <div className="text-xs text-slate-400">Status Pick</div>
          <div className="text-xl font-semibold font-mono-tabular text-emerald-400 mt-0.5">
            {stats.wonCount}W <span className="text-slate-500">/</span>{' '}
            <span className="text-red-400">{stats.lostCount}L</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
            {stats.pendingCount} Menunggu FT
          </div>
        </div>

        <div className="bg-[#11171D] border border-slate-800 rounded-lg px-4 py-3">
          <div className="text-xs text-slate-400">Rata-rata Skor &amp; Odds</div>
          <div className="text-xl font-semibold font-mono-tabular text-slate-100 mt-0.5">
            {stats.avgScore !== null
              ? `${stats.avgScore >= 0 ? '+' : ''}${stats.avgScore.toFixed(1)}`
              : '-'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
            Odds rata-rata @{stats.avgOdds.toFixed(2)}
          </div>
        </div>
      </div>

      {/* 2. Bar Kontrol: Filter, Urutan, Mode Tampilan & Aksi Massal */}
      <div className="bg-[#11171D] border border-slate-800 rounded-lg p-3.5 flex flex-col gap-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari tim atau liga..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#090D11] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#090D11] border border-slate-800 rounded-md overflow-x-auto">
              {(
                [
                  { id: 'ALL', label: `Semua (${picks.length})` },
                  { id: 'GAS', label: `GAS (${stats.gasCount})` },
                  { id: 'GANTI', label: `GANTI (${stats.gantiCount})` },
                  { id: 'PENDING', label: `Pending (${stats.pendingCount})` },
                  { id: 'SETTLED', label: `Selesai (${stats.settledCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    filterMode === tab.id
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#090D11] border border-slate-800 rounded-md">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
              <select
                aria-label="Urutkan Hasil Analisa"
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                className="text-xs bg-transparent text-slate-200 focus:outline-none"
              >
                <option value="SCORE_DESC" className="bg-[#090D11]">
                  Skor ANGINE Tertinggi
                </option>
                <option value="KICKOFF_ASC" className="bg-[#090D11]">
                  Jam Kick-off Terdekat
                </option>
                <option value="RECENT" className="bg-[#090D11]">
                  Terbaru Disimpan
                </option>
              </select>
            </div>

            <div
              role="group"
              aria-label="Mode Tampilan Hasil Analisa"
              className="flex items-center gap-1 p-1 bg-[#090D11] border border-slate-800 rounded-md"
            >
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                  viewMode === 'table'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                Ringkas
              </button>
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                  viewMode === 'cards'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Kartu Detail
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-800/70">
          <div className="flex flex-wrap items-center gap-2">
            {unsavedPlayableCount > 0 && (
              <button
                type="button"
                onClick={onImportPlayableMatches}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-emerald-900/60 hover:bg-emerald-800/70 text-emerald-200 border border-emerald-700/60 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Muat GAS/GANTI ({unsavedPlayableCount})
              </button>
            )}
            {lineupUpdatesAvailable > 0 && (
              <button
                type="button"
                onClick={handleSyncLineupFromMatches}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-amber-950/60 hover:bg-amber-900/60 text-amber-200 border border-amber-700/60 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Sinkron Update Lineup ({lineupUpdatesAvailable})
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => copyAllFilteredPicks('short')}
              disabled={filteredPicks.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {copiedAll === 'short' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedAll === 'short' ? 'Tersalin' : 'Salin Ringkas WA'}
            </button>

            <button
              type="button"
              onClick={() => copyAllFilteredPicks('full')}
              disabled={filteredPicks.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {copiedAll === 'full' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <FileText className="w-3.5 h-3.5" />
              )}
              {copiedAll === 'full' ? 'Tersalin' : 'Salin Lengkap'}
            </button>

            <button
              type="button"
              disabled={isSyncing}
              onClick={handleSyncScores}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              {isSyncing ? 'Sinkron...' : 'Sinkron FT'}
            </button>

            {stats.settledCount > 0 && (
              <button
                type="button"
                onClick={handleArchiveSettled}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#D4AF37] hover:bg-[#E0BE4A] text-[#090D11] transition-colors whitespace-nowrap shrink-0"
              >
                <Archive className="w-3.5 h-3.5" />
                Arsipkan Selesai ({stats.settledCount})
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Ringkasan Lapis 11 (Hanya jika ada pick yang sudah selesai FT) */}
      {stats.settledCount > 0 && (
        <div className="bg-[#0D1218] border border-slate-800 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
          <span className="font-medium text-slate-200">Evaluasi Lapis 11 · Performa Keputusan:</span>
          <div className="flex flex-wrap items-center gap-4 font-mono-tabular">
            <span>
              GAS:{' '}
              {stats.gasSettled > 0
                ? `${stats.gasWon}/${stats.gasSettled} (${Math.round((stats.gasWon / stats.gasSettled) * 100)}%)`
                : '0 FT'}
            </span>
            <span>
              GANTI:{' '}
              {stats.gantiSettled > 0
                ? `${stats.gantiWon}/${stats.gantiSettled} (${Math.round((stats.gantiWon / stats.gantiSettled) * 100)}%)`
                : '0 FT'}
            </span>
          </div>
        </div>
      )}

      {filteredPicks.length === 0 ? (
        <div className="bg-[#11171D] border border-slate-800 rounded-lg py-10 px-6 text-center text-xs text-slate-400">
          Tidak ada pick yang cocok dengan filter atau pencarian saat ini.
        </div>
      ) : viewMode === 'table' ? (
        /* MODEL PAPAN SINYAL RINGKAS (1 BARIS PER MATCH + DETAIL EXPANDABLE) */
        <div className="bg-[#11171D] border border-slate-800 rounded-lg overflow-hidden divide-y divide-slate-800/80">
          {filteredPicks.map((pick) => {
            const isExpanded = expandedRowId === pick.id;
            const dec = pick.analysis.angineDecision;
            const style = getDecisionStyle(dec);
            const outcomeColor = getOutcomeTextColor(pick.outcome);
            const hasScore = pick.finalScoreHome !== null && pick.finalScoreAway !== null;
            const lineupUnknown = isLineupPending(pick);
            const versions = ensurePickVersions(pick);
            const currentVer =
              pick.currentVersion ?? versions[versions.length - 1]?.version ?? 1;
            const locked = isPickLocked(pick);
            const changedFromInitial = didPickChangeFromInitial(pick);

            return (
              <div key={pick.id} className={`border-l-2 ${style.borderLeft}`}>
                <div className="px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-800/25 transition-colors">
                  {/* Kiri: Waktu, Pertandingan & Verdict */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                      <span className={`font-semibold ${style.text}`}>
                        {dec || pick.analysis.angineBand || 'PICK'}
                      </span>
                      {pick.analysis.skorAngine !== undefined && (
                        <span className="font-mono-tabular text-slate-200 font-semibold">
                          Skor {pick.analysis.skorAngine >= 0 ? '+' : ''}
                          {pick.analysis.skorAngine}
                        </span>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        {formatIndonesianDate(pick.date)} {pick.kickoffTime || '-'} WIB
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{pick.league}</span>
                      <span aria-hidden="true">·</span>
                      <span className={lineupUnknown ? 'text-amber-300' : 'text-emerald-300'}>
                        {lineupUnknown ? 'Lineup Kuning' : 'Lineup Siap'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-mono-tabular ${
                          changedFromInitial ? 'text-amber-300' : 'text-slate-400'
                        }`}
                      >
                        v{currentVer}
                        {changedFromInitial ? ' (Berubah dr v1)' : ''}
                      </span>
                      {locked && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-amber-300">
                            <Lock className="w-3 h-3" />
                            Terkunci
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 mt-0.5">
                      <span className="text-sm sm:text-base font-semibold text-white">
                        {pick.home} <span className="text-slate-500 font-normal">vs</span>{' '}
                        {pick.away}
                      </span>
                      <span className="text-xs font-semibold text-[#D4AF37]">
                        {getMarketLabel(pick.analysis.market)}
                        {pick.analysis.marketLine ? ` (${pick.analysis.marketLine})` : ''}
                      </span>
                      <span className="text-xs font-mono-tabular text-slate-200">
                        @{pick.analysis.decimalOdds.toFixed(2)}
                      </span>
                      {pick.analysis.predictedScore && (
                        <span className="text-xs font-mono-tabular text-slate-400">
                          Pred {pick.analysis.predictedScore}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Kanan: Status FT & Aksi Cepat */}
                  <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2.5 shrink-0">
                    <div className="text-left lg:text-right min-w-[115px] mr-1">
                      <div className={`text-xs font-semibold ${outcomeColor}`}>
                        {getOutcomeLabel(pick.outcome)}
                      </div>
                      <div className="text-[11px] font-mono-tabular text-slate-400">
                        {hasScore
                          ? `FT ${pick.finalScoreHome} - ${pick.finalScoreAway}`
                          : `Tier ${pick.analysis.confidence}`}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => copyPickSummary(pick)}
                        aria-label={`Salin analisa ${pick.home} vs ${pick.away}`}
                        className="p-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors"
                      >
                        {copiedId === pick.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onAddPickToParlay(pick)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-[#D4AF37] hover:bg-[#E0BE4A] text-[#090D11] transition-colors whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Parlay
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedRowId(isExpanded ? null : pick.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 transition-colors whitespace-nowrap"
                      >
                        <span>Detail</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {isExpanded && (
                  <div className="px-4 py-3.5 bg-[#0D1218] border-t border-slate-800/80">
                    {renderDetailBreakdown(pick, true)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* MODEL KARTU DETAIL LENGKAP */
        filteredPicks.map((pick) => {
          const dec = pick.analysis.angineDecision;
          const style = getDecisionStyle(dec);
          const outcomeColor = getOutcomeTextColor(pick.outcome);
          const hasScore = pick.finalScoreHome !== null && pick.finalScoreAway !== null;
          const versions = ensurePickVersions(pick);
          const currentVer =
            pick.currentVersion ?? versions[versions.length - 1]?.version ?? 1;
          const locked = isPickLocked(pick);
          const changedFromInitial = didPickChangeFromInitial(pick);

          return (
            <article
              key={pick.id}
              className={`bg-[#11171D] border border-slate-800 border-l-2 ${style.borderLeft} rounded-lg p-5 flex flex-col gap-4`}
            >
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span>{pick.league}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{formatIndonesianDate(pick.date)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{pick.kickoffTime || '-'} WIB</span>
                    <span aria-hidden="true">·</span>
                    <span className={`font-semibold ${outcomeColor}`}>
                      {getOutcomeLabel(pick.outcome)}
                    </span>
                    {hasScore && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular font-semibold text-white">
                          FT {pick.finalScoreHome} - {pick.finalScoreAway}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span
                      className={`font-mono-tabular ${
                        changedFromInitial ? 'text-amber-300' : 'text-slate-400'
                      }`}
                    >
                      v{currentVer}
                      {changedFromInitial ? ' (Berubah dr v1)' : ''}
                    </span>
                    {locked && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-amber-300">
                          <Lock className="w-3 h-3" />
                          Terkunci
                        </span>
                      </>
                    )}
                  </div>

                  <h3 className="text-base sm:text-lg font-semibold text-white mt-1">
                    {pick.home} <span className="text-slate-500 font-normal">vs</span> {pick.away}
                  </h3>

                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 mt-1.5 text-sm">
                    <span className="font-semibold text-[#D4AF37]">
                      {getMarketLabel(pick.analysis.market)}
                      {pick.analysis.marketLine ? ` (${pick.analysis.marketLine})` : ''}
                    </span>
                    <span className="font-mono-tabular text-slate-200">
                      Odds {pick.analysis.decimalOdds.toFixed(2)}
                    </span>
                    {pick.analysis.skorAngine !== undefined && (
                      <span className={`font-mono-tabular text-xs font-semibold ${style.text}`}>
                        {dec || pick.analysis.angineBand} · Skor{' '}
                        {pick.analysis.skorAngine >= 0 ? '+' : ''}
                        {pick.analysis.skorAngine}
                      </span>
                    )}
                    {pick.analysis.predictedScore && (
                      <span className="font-mono-tabular text-xs text-slate-400">
                        Prediksi: {pick.analysis.predictedScore}
                      </span>
                    )}
                    <span className="text-[11px] text-slate-400">
                      Tier {pick.analysis.confidence}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => copyPickSummary(pick)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors whitespace-nowrap"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedId === pick.id ? 'Tersalin' : 'Salin'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onAddPickToParlay(pick)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Parlay
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingId(editingId === pick.id ? null : pick.id)}
                    className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors whitespace-nowrap"
                  >
                    {editingId === pick.id ? 'Tutup FT' : 'Input FT'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onArchivePick(pick)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#D4AF37] hover:bg-[#E0BE4A] text-[#090D11] transition-colors whitespace-nowrap"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    Arsipkan
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeletePick(pick.id)}
                    aria-label={`Hapus pick ${pick.home} vs ${pick.away}`}
                    className="p-1.5 text-slate-400 hover:text-red-400 rounded-md hover:bg-slate-800 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {renderDetailBreakdown(pick, false)}
            </article>
          );
        })
      )}
    </div>
  );
};
