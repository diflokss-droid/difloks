import React, { useMemo, useState } from 'react';
import { Download, History, Lock, Upload } from 'lucide-react';
import type { ParlayTicket, PickItem, PickOutcome } from '../types/bola';
import {
  formatIndonesianDate,
  getMarketLabel,
  getOutcomeLabel,
} from '../utils/parsers';
import {
  didPickChangeFromInitial,
  ensurePickVersions,
  getVersionReasonLabel,
  isPickLocked,
} from '../utils/predictionVersioning';
import { buildPerformanceLabSummary, mergeSinglePickSources } from '../utils/historyAnalytics';
import { evaluateOutOfSampleProbabilityBacktest } from '../utils/probabilityBacktest';
import { WinRateChartPanel } from './WinRateChartPanel';

interface HistoryViewProps {
  historyPicks: PickItem[];
  activePicks?: PickItem[];
  historyParlays: ParlayTicket[];
  onUpdateHistoryPickOutcome: (id: string, outcome: PickOutcome) => void;
  onImportBackup: (picks: PickItem[], parlays: ParlayTicket[]) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  historyPicks,
  activePicks = [],
  historyParlays,
  onUpdateHistoryPickOutcome,
  onImportBackup,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<'single' | 'parlay'>('single');
  const [filterOutcome, setFilterOutcome] = useState<'ALL' | 'WIN' | 'LOSE' | 'PENDING'>('ALL');
  const [segmentTab, setSegmentTab] = useState<'league' | 'market' | 'model'>('league');

  const combinedSingles = useMemo(
    () => mergeSinglePickSources(historyPicks, activePicks),
    [historyPicks, activePicks]
  );

  const perfLab = useMemo(
    () => buildPerformanceLabSummary(combinedSingles),
    [combinedSingles]
  );

  const stats = useMemo(() => {
    const nonSampleHistory = historyPicks.filter((p) => !p.isSample);
    const settledSingles = nonSampleHistory.filter(
      (p) => p.outcome !== 'PENDING' && p.outcome !== 'VOID'
    );
    const wonSingles = settledSingles.filter(
      (p) => p.outcome === 'WIN' || p.outcome === 'HALF_WIN'
    );
    const winRate =
      settledSingles.length > 0 ? (wonSingles.length / settledSingles.length) * 100 : 0;

    const settledParlays = historyParlays.filter(
      (t) => t.overallOutcome !== 'PENDING' && t.overallOutcome !== 'VOID'
    );
    const wonParlays = settledParlays.filter(
      (t) => t.overallOutcome === 'WIN' || t.overallOutcome === 'HALF_WIN'
    );

    return {
      totalSingles: nonSampleHistory.length,
      winRate,
      totalParlays: historyParlays.length,
      wonParlays: wonParlays.length,
    };
  }, [historyPicks, historyParlays]);

  const probBacktest = useMemo(
    () => evaluateOutOfSampleProbabilityBacktest(combinedSingles),
    [combinedSingles]
  );

  const filteredSingles = useMemo(() => {
    return historyPicks.filter((p) => {
      if (filterOutcome === 'ALL') return true;
      if (filterOutcome === 'WIN') return p.outcome === 'WIN' || p.outcome === 'HALF_WIN';
      if (filterOutcome === 'LOSE') return p.outcome === 'LOSE' || p.outcome === 'HALF_LOSE';
      return p.outcome === 'PENDING';
    });
  }, [historyPicks, filterOutcome]);

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      historyPicks,
      historyParlays,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bola-om-saudi-history-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Arsip History berhasil diekspor ke file JSON.', 'success');
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const picks = Array.isArray(parsed.historyPicks) ? parsed.historyPicks : [];
        const parlays = Array.isArray(parsed.historyParlays) ? parsed.historyParlays : [];
        onImportBackup(picks, parlays);
        onNotify(`Berhasil memulihkan ${picks.length} single pick dan ${parlays.length} parlay.`, 'success');
      } catch {
        onNotify('File JSON backup tidak valid.', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="bg-[#11171D] border border-slate-800 rounded-lg p-5 grid grid-cols-2 lg:grid-cols-4 gap-5">
        <div>
          <div className="text-xs text-slate-400">Total Arsip Single Pick</div>
          <div className="text-2xl font-semibold font-mono-tabular text-white mt-1">
            {stats.totalSingles}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-400">Win Rate Single (Selesai FT)</div>
          <div className="text-2xl font-semibold font-mono-tabular text-emerald-400 mt-1">
            {stats.winRate.toFixed(1)}%
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-400">Total Arsip Parlay</div>
          <div className="text-2xl font-semibold font-mono-tabular text-[#D4AF37] mt-1">
            {stats.totalParlays}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-400">Parlay Tembus</div>
          <div className="text-2xl font-semibold font-mono-tabular text-white mt-1">
            {stats.wonParlays}
          </div>
        </div>
      </div>

      <WinRateChartPanel
        historyPicks={historyPicks}
        activePicks={activePicks}
        historyParlays={historyParlays}
      />

      {/* Evaluasi Out-of-Sample Model Probabilitas (Poisson vs Dixon-Coles) */}
      <div className="bg-[#11171D] border border-slate-800 rounded-lg p-5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Kalibrasi &amp; Backtest Model Probabilitas (Out-of-Sample)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Menguji snapshot awal v1 sebelum kick-off terhadap hasil FT aktual (Poisson baseline vs Dixon-Coles).
            </p>
          </div>
          <span className="text-xs font-mono-tabular text-slate-300">
            Sampel Teruji: {probBacktest.evaluatedCount} laga
          </span>
        </div>

        {probBacktest.evaluatedCount === 0 ? (
          <div className="bg-[#090D11] border border-slate-800/80 rounded px-3.5 py-2.5 text-xs text-slate-400">
            Belum ada pick selesai FT yang menyimpan snapshot Probability Engine. Pick baru dari jadwal otomatis akan direkam probabilitas pra-laga-nya untuk diuji setelah FT.
          </div>
        ) : (
          <>
            {!probBacktest.hasSufficientSample && (
              <div className="bg-amber-950/30 border border-amber-800/60 rounded px-3 py-2 text-xs text-amber-200">
                Sampel uji baru {probBacktest.evaluatedCount} laga (minimum 10 laga selesai FT diperlukan sebelum menarik kesimpulan kalibrasi).
              </div>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
                <div className="text-slate-400">Brier 1X2 · Poisson</div>
                <div className="text-base font-semibold font-mono-tabular text-slate-100 mt-0.5">
                  {probBacktest.poissonBrier1x2?.toFixed(4) ?? '-'}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">Lebih rendah lebih baik</div>
              </div>
              <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
                <div className="text-slate-400">Brier 1X2 · Dixon-Coles</div>
                <div className="text-base font-semibold font-mono-tabular text-[#D4AF37] mt-0.5">
                  {probBacktest.dixonColesBrier1x2?.toFixed(4) ?? '-'}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {probBacktest.dixonColesImprovesBaseline === true
                    ? 'Mengungguli baseline Poisson'
                    : probBacktest.dixonColesImprovesBaseline === false
                      ? 'Belum mengungguli Poisson'
                      : '-'}
                </div>
              </div>
              <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
                <div className="text-slate-400">Log Loss 1X2 (P vs DC)</div>
                <div className="text-base font-semibold font-mono-tabular text-slate-100 mt-0.5">
                  {probBacktest.poissonLogLoss1x2?.toFixed(3) ?? '-'} /{' '}
                  <span className="text-[#D4AF37]">
                    {probBacktest.dixonColesLogLoss1x2?.toFixed(3) ?? '-'}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">Penalti keyakinan keliru</div>
              </div>
              <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
                <div className="text-slate-400">Brier Market Pilihan</div>
                <div className="text-base font-semibold font-mono-tabular text-slate-100 mt-0.5">
                  {probBacktest.marketBrierSelected?.toFixed(4) ?? '-'}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                  Log Loss {probBacktest.marketLogLossSelected?.toFixed(3) ?? '-'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              {probBacktest.calibrationBuckets.map((b) => (
                <div
                  key={b.id}
                  className="bg-[#090D11] border border-slate-800/80 rounded px-3 py-2 font-mono-tabular"
                >
                  <div className="text-slate-400 text-[11px]">Bucket {b.label}</div>
                  <div className="text-slate-200 mt-0.5">
                    Pred {b.avgPredictedProb !== null ? `${b.avgPredictedProb}%` : '-'} → Aktual{' '}
                    <span className="text-[#D4AF37]">
                      {b.actualWinRate !== null ? `${b.actualWinRate}%` : '-'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">n={b.count}</div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Performance Lab · ROI, Settlement Separation, CLV & Segment Breakdown */}
      <div className="bg-[#11171D] border border-slate-800 rounded-lg p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Performance Lab · ROI, Settlement &amp; Closing Line Value (CLV)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Rentang {perfLab.dateRangeLabel} · Memisahkan Pending dari Settled serta menampilkan ukuran sampel n.
            </p>
          </div>
          <div className="text-xs font-mono-tabular text-slate-300">
            Settled: {perfLab.settledTotalCount} · Pending: {perfLab.pendingCount}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
            <div className="text-slate-400">ROI Flat 1u (Non-Pending)</div>
            <div
              className={`text-lg font-semibold font-mono-tabular mt-0.5 ${
                (perfLab.roiPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {perfLab.roiPct !== null
                ? `${perfLab.roiPct >= 0 ? '+' : ''}${perfLab.roiPct.toFixed(1)}%`
                : 'Unavailable'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
              Net: {perfLab.netUnitProfit >= 0 ? '+' : ''}
              {perfLab.netUnitProfit.toFixed(2)}u / {perfLab.totalStakeSettledUnits}u
            </div>
          </div>

          <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
            <div className="text-slate-400">Rincian Settlement (n={perfLab.settledTotalCount})</div>
            <div className="text-sm font-semibold font-mono-tabular text-slate-100 mt-1">
              W {perfLab.winCount} · HW {perfLab.halfWinCount} · V {perfLab.voidCount} · HL {perfLab.halfLoseCount} · L {perfLab.loseCount}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Pending ({perfLab.pendingCount}) tidak dihitung
            </div>
          </div>

          <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
            <div className="text-slate-400">Rata-rata CLV vs Closing</div>
            <div className="text-lg font-semibold font-mono-tabular text-[#D4AF37] mt-0.5">
              {perfLab.avgClvPct !== null
                ? `${perfLab.avgClvPct >= 0 ? '+' : ''}${perfLab.avgClvPct.toFixed(2)}%`
                : 'Unavailable'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
              {perfLab.clvSampleCount > 0
                ? `Beat Close: ${perfLab.clvPositiveRatePct}% (n=${perfLab.clvSampleCount})`
                : 'Belum ada closing odds tercatat'}
            </div>
          </div>

          <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
            <div className="text-slate-400">Win Rate Graded (n={perfLab.gradedCount})</div>
            <div className="text-lg font-semibold font-mono-tabular text-white mt-0.5">
              {perfLab.winRatePct !== null ? `${perfLab.winRatePct.toFixed(1)}%` : '-'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Void/Push dikeluarkan dari penyebut
            </div>
          </div>
        </div>

        <div className="text-[11px] text-slate-500 space-y-0.5">
          <div>· {perfLab.roiDefinition}</div>
          <div>· {perfLab.clvDefinition}</div>
        </div>

        {perfLab.settledTotalCount > 0 && (
          <div className="flex flex-col gap-2.5 pt-1">
            <div className="flex items-center gap-1 p-1 bg-[#090D11] border border-slate-800 rounded-md w-fit">
              {(
                [
                  { id: 'league', label: 'Per Liga' },
                  { id: 'market', label: 'Per Market' },
                  { id: 'model', label: 'Versi Model' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSegmentTab(t.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                    segmentTab === t.id
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="overflow-x-auto bg-[#090D11] border border-slate-800/80 rounded">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2 px-3 font-medium">Segmen</th>
                    <th className="py-2 px-3 font-medium text-right">Sampel (n)</th>
                    <th className="py-2 px-3 font-medium text-right">W / V / L</th>
                    <th className="py-2 px-3 font-medium text-right">Win Rate</th>
                    <th className="py-2 px-3 font-medium text-right">Net Unit</th>
                    <th className="py-2 px-3 font-medium text-right">ROI %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono-tabular">
                  {(segmentTab === 'league'
                    ? perfLab.byLeague
                    : segmentTab === 'market'
                      ? perfLab.byMarket
                      : perfLab.byModelVersion
                  )
                    .slice(0, 10)
                    .map((row) => (
                      <tr key={row.key}>
                        <td className="py-2 px-3 font-sans text-slate-200">{row.label}</td>
                        <td className="py-2 px-3 text-right text-slate-300">n={row.settledCount}</td>
                        <td className="py-2 px-3 text-right text-slate-300">
                          {row.wins}/{row.voids}/{row.losses}
                        </td>
                        <td className="py-2 px-3 text-right text-slate-200">
                          {row.winRate.toFixed(1)}%
                        </td>
                        <td
                          className={`py-2 px-3 text-right ${
                            row.netUnitProfit >= 0 ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {row.netUnitProfit >= 0 ? '+' : ''}
                          {row.netUnitProfit.toFixed(2)}u
                        </td>
                        <td
                          className={`py-2 px-3 text-right ${
                            row.roiPct >= 0 ? 'text-[#D4AF37]' : 'text-red-400'
                          }`}
                        >
                          {row.roiPct >= 0 ? '+' : ''}
                          {row.roiPct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <div className="bg-[#11171D] border border-slate-800 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#090D11] border border-slate-800 rounded-md">
            <button
              type="button"
              onClick={() => setActiveTab('single')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'single' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Arsip Single ({historyPicks.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('parlay')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'parlay' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Arsip Parlay ({historyParlays.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {activeTab === 'single' && (
              <select
                aria-label="Filter Hasil Arsip"
                value={filterOutcome}
                onChange={(e) => setFilterOutcome(e.target.value as any)}
                className="px-2.5 py-1.5 text-xs bg-[#090D11] border border-slate-800 rounded-md text-slate-200"
              >
                <option value="ALL">Semua Hasil</option>
                <option value="WIN">Menang</option>
                <option value="LOSE">Kalah</option>
                <option value="PENDING">Menunggu FT</option>
              </select>
            )}

            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Ekspor Backup
            </button>

            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer transition-colors whitespace-nowrap shrink-0">
              <Upload className="w-3.5 h-3.5" />
              Impor Backup
              <input
                type="file"
                accept="application/json"
                onChange={handleImportFile}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {activeTab === 'single' ? (
          filteredSingles.length === 0 ? (
            <div className="py-14 px-6 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
              <History className="w-7 h-7 text-slate-600" />
              <p>Belum ada arsip Single Pick. History tidak dihapus, hanya diarsipkan dari Hasil Analisa Kita.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-800/80">
              {filteredSingles.map((item) => {
                const versions = ensurePickVersions(item);
                const currentVer =
                  item.currentVersion ?? versions[versions.length - 1]?.version ?? 1;
                const locked = isPickLocked(item);
                const changedFromInitial = didPickChangeFromInitial(item);
                const initialVer = versions[0];

                return (
                  <div
                    key={item.id}
                    className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <span>{item.league}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular">{formatIndonesianDate(item.date)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular">
                          Skor FT: {item.finalScoreHome ?? '?'} - {item.finalScoreAway ?? '?'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-mono-tabular ${
                            changedFromInitial ? 'text-amber-300' : 'text-slate-400'
                          }`}
                        >
                          v{currentVer}
                          {versions.length > 1 ? ` (${versions.length} versi)` : ''}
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
                      <div className="text-sm font-semibold text-white mt-1">
                        {item.home} vs {item.away}
                      </div>
                      <div className="text-xs text-slate-300 mt-0.5">
                        <span className="text-[#D4AF37] font-medium">
                          {getMarketLabel(item.analysis.market)}
                          {item.analysis.marketLine ? ` (${item.analysis.marketLine})` : ''}
                        </span>{' '}
                        · Odds <span className="font-mono-tabular">{item.analysis.decimalOdds.toFixed(2)}</span>
                        {item.analysis.angineDecision ? (
                          <span className="text-slate-400"> · {item.analysis.angineDecision}</span>
                        ) : null}
                      </div>
                      {changedFromInitial && initialVer && (
                        <div className="text-[11px] text-amber-300 mt-0.5 font-mono-tabular">
                          Awal v1: {initialVer.analysis.angineDecision || '-'}{' '}
                          {getMarketLabel(initialVer.analysis.market)}
                          {initialVer.analysis.marketLine
                            ? ` (${initialVer.analysis.marketLine})`
                            : ''}{' '}
                          @{initialVer.analysis.decimalOdds.toFixed(2)}
                        </div>
                      )}
                      {versions.length > 1 && (
                        <div className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                          Jejak:{' '}
                          {versions
                            .map((v) => `v${v.version} ${getVersionReasonLabel(v.reason)}`)
                            .join(' -> ')}
                        </div>
                      )}
                      {item.evaluationNote && (
                        <p className="text-xs text-slate-400 mt-1">Evaluasi: {item.evaluationNote}</p>
                      )}
                    </div>

                    <div className="shrink-0">
                      <select
                        aria-label="Ubah status arsip"
                        value={item.outcome}
                        onChange={(e) =>
                          onUpdateHistoryPickOutcome(item.id, e.target.value as PickOutcome)
                        }
                        className="px-2.5 py-1.5 text-xs bg-[#090D11] border border-slate-800 rounded-md text-slate-100"
                      >
                        <option value="PENDING">Menunggu FT</option>
                        <option value="WIN">Menang Penuh</option>
                        <option value="HALF_WIN">Menang Setengah</option>
                        <option value="VOID">Seri / Void</option>
                        <option value="HALF_LOSE">Kalah Setengah</option>
                        <option value="LOSE">Kalah Penuh</option>
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : historyParlays.length === 0 ? (
          <div className="py-14 px-6 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
            <History className="w-7 h-7 text-slate-600" />
            <p>Belum ada arsip Tiket Parlay.</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {historyParlays.map((ticket) => (
              <div key={ticket.id} className="p-4 flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-white">{ticket.title}</h4>
                    <div className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
                      {ticket.legs.length} Leg · Total Odds {ticket.totalOdds.toFixed(2)}x ·{' '}
                      {ticket.stakeUnits} unit →{' '}
                      {ticket.actualReturnUnits !== null
                        ? `${ticket.actualReturnUnits.toFixed(2)} unit`
                        : `Proyeksi ${ticket.potentialReturnUnits.toFixed(2)} unit`}
                    </div>
                  </div>
                  <span className="text-xs font-medium text-slate-200">
                    {getOutcomeLabel(ticket.overallOutcome)}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                  {ticket.legs.map((leg) => (
                    <div
                      key={leg.id}
                      className="px-3 py-2 rounded bg-[#090D11] border border-slate-800/80 text-xs"
                    >
                      <div className="font-medium text-slate-200 truncate">
                        {leg.home} vs {leg.away}
                      </div>
                      <div className="text-slate-400 mt-0.5 flex items-center justify-between gap-2">
                        <span>
                          {getMarketLabel(leg.market)} ({leg.decimalOdds.toFixed(2)})
                        </span>
                        <span className="text-slate-300">{getOutcomeLabel(leg.outcome)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
