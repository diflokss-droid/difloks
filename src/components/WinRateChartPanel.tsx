import React, { useMemo, useState } from 'react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, TrendingUp } from 'lucide-react';
import type { ParlayTicket, PickItem } from '../types/bola';
import {
  buildAngineTierBreakdown,
  buildParlayWinRateSeries,
  buildPickWinRateSeries,
  isLoseOutcome,
  isWinOutcome,
  mergeSinglePickSources,
  type ChartDataScope,
  type ChartGranularity,
  type WinRatePeriodPoint,
} from '../utils/historyAnalytics';

interface WinRateChartPanelProps {
  historyPicks: PickItem[];
  activePicks?: PickItem[];
  historyParlays: ParlayTicket[];
}

interface CustomTooltipPayloadItem {
  payload?: WinRatePeriodPoint;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
}

const WinRateTooltip: React.FC<CustomTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const wr = point.winRate ?? 0;
  const wrColor =
    wr >= 55 ? 'text-emerald-400' : wr >= 45 ? 'text-[#D4AF37]' : 'text-red-400';

  return (
    <div className="bg-[#090D11] border border-slate-700 rounded-md px-3.5 py-2.5 shadow-xl text-xs min-w-[215px]">
      <div className="font-semibold text-white border-b border-slate-800 pb-1.5 mb-2">
        {point.fullLabel}
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-400">Win Rate Periode</span>
          <span className={`font-semibold font-mono-tabular ${wrColor}`}>
            {point.winRate !== null ? `${point.winRate.toFixed(1)}%` : '-'}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-400">Win Rate Kumulatif</span>
          <span className="font-semibold font-mono-tabular text-[#D4AF37]">
            {point.cumulativeWinRate !== null ? `${point.cumulativeWinRate.toFixed(1)}%` : '-'}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-400">Hasil (Menang / Kalah)</span>
          <span className="font-mono-tabular text-slate-200">
            <span className="text-emerald-400">{point.winCount}W</span>
            {' · '}
            <span className="text-red-400">{point.loseCount}L</span>
            {point.voidCount > 0 ? ` · ${point.voidCount}V` : ''}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-400">Estimasi P/L</span>
          <span
            className={`font-semibold font-mono-tabular ${
              point.unitProfit >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {point.unitProfit >= 0 ? '+' : ''}
            {point.unitProfit.toFixed(2)}u
          </span>
        </div>

        {point.avgAngineScore !== null && (
          <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-800/80">
            <span className="text-slate-400">Rata-rata Skor ANGINE</span>
            <span className="font-mono-tabular text-slate-200">
              {point.avgAngineScore.toFixed(1)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

export const WinRateChartPanel: React.FC<WinRateChartPanelProps> = ({
  historyPicks,
  activePicks = [],
  historyParlays,
}) => {
  const [granularity, setGranularity] = useState<ChartGranularity>('weekly');

  const archivedSettledCount = useMemo(
    () =>
      historyPicks.filter((p) => isWinOutcome(p.outcome) || isLoseOutcome(p.outcome)).length,
    [historyPicks]
  );

  const combinedSingles = useMemo(
    () => mergeSinglePickSources(historyPicks, activePicks),
    [historyPicks, activePicks]
  );

  const [scope, setScope] = useState<ChartDataScope>(() =>
    archivedSettledCount > 0 ? 'single_archive' : 'single_all'
  );

  const series = useMemo(() => {
    if (scope === 'parlay') {
      return buildParlayWinRateSeries(historyParlays, granularity);
    }
    const source = scope === 'single_archive' ? historyPicks : combinedSingles;
    return buildPickWinRateSeries(source, granularity);
  }, [scope, granularity, historyPicks, combinedSingles, historyParlays]);

  const tierBreakdown = useMemo(() => {
    if (scope === 'parlay') return [];
    const source = scope === 'single_archive' ? historyPicks : combinedSingles;
    return buildAngineTierBreakdown(source);
  }, [scope, historyPicks, combinedSingles]);

  const summary = useMemo(() => {
    const totalWins = series.reduce((acc, p) => acc + p.winCount, 0);
    const totalLosses = series.reduce((acc, p) => acc + p.loseCount, 0);
    const totalSettled = totalWins + totalLosses;
    const overallWinRate = totalSettled > 0 ? (totalWins / totalSettled) * 100 : 0;
    const totalUnitProfit = series.reduce((acc, p) => acc + p.unitProfit, 0);

    let bestPeriod: WinRatePeriodPoint | null = null;
    for (const point of series) {
      if (point.winRate === null) continue;
      if (
        !bestPeriod ||
        bestPeriod.winRate === null ||
        point.winRate > bestPeriod.winRate ||
        (point.winRate === bestPeriod.winRate && point.settledCount > bestPeriod.settledCount)
      ) {
        bestPeriod = point;
      }
    }

    return {
      totalWins,
      totalLosses,
      totalSettled,
      overallWinRate,
      totalUnitProfit,
      bestPeriod,
    };
  }, [series]);

  return (
    <section
      aria-label="Visualisasi Tren Win Rate ANGINE"
      className="bg-[#11171D] border border-slate-800 rounded-lg p-5 flex flex-col gap-5"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[#D4AF37]" />
            <h3 className="text-sm font-semibold text-white">
              Tren Win Rate Metode ANGINE
            </h3>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Evaluasi persentase kemenangan jangka panjang per minggu atau per bulan berdasarkan hasil FT selesai.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="group"
            aria-label="Rentang Agregasi Grafik"
            className="flex items-center gap-1 p-1 bg-[#090D11] border border-slate-800 rounded-md"
          >
            <button
              type="button"
              onClick={() => setGranularity('weekly')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                granularity === 'weekly'
                  ? 'bg-[#D4AF37] text-[#090D11] font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Mingguan
            </button>
            <button
              type="button"
              onClick={() => setGranularity('monthly')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                granularity === 'monthly'
                  ? 'bg-[#D4AF37] text-[#090D11] font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Bulanan
            </button>
          </div>

          <div
            role="group"
            aria-label="Sumber Data Grafik"
            className="flex items-center gap-1 p-1 bg-[#090D11] border border-slate-800 rounded-md"
          >
            <button
              type="button"
              onClick={() => setScope('single_all')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                scope === 'single_all'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Semua Single
            </button>
            <button
              type="button"
              onClick={() => setScope('single_archive')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                scope === 'single_archive'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Arsip Single
            </button>
            <button
              type="button"
              onClick={() => setScope('parlay')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                scope === 'parlay'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Parlay
            </button>
          </div>
        </div>
      </div>

      {series.length === 0 ? (
        <div className="py-12 px-6 rounded-md bg-[#090D11] border border-slate-800/80 text-center flex flex-col items-center gap-2">
          <BarChart3 className="w-7 h-7 text-slate-600" />
          <div className="text-xs font-medium text-slate-300">
            Belum ada data hasil FT selesai untuk ditampilkan di grafik{' '}
            {granularity === 'weekly' ? 'mingguan' : 'bulanan'}.
          </div>
          <p className="text-xs text-slate-500 max-w-md">
            Simpan analisa dan setel status menang/kalah (atau tunggu sinkronisasi skor FT otomatis) untuk melihat kurva Win Rate metode ANGINE.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="px-3.5 py-2.5 rounded-md bg-[#090D11] border border-slate-800/90">
              <div className="text-[11px] text-slate-400">Win Rate Kumulatif</div>
              <div className="mt-0.5 flex items-baseline gap-2">
                <span className="text-lg font-semibold font-mono-tabular text-emerald-400">
                  {summary.overallWinRate.toFixed(1)}%
                </span>
                <span className="text-xs font-mono-tabular text-slate-400">
                  ({summary.totalWins}W / {summary.totalLosses}L)
                </span>
              </div>
            </div>

            <div className="px-3.5 py-2.5 rounded-md bg-[#090D11] border border-slate-800/90">
              <div className="text-[11px] text-slate-400">
                Estimasi P/L ({scope === 'parlay' ? 'Sesuai Unit Tiket' : 'Flat 1u/Pick'})
              </div>
              <div
                className={`mt-0.5 text-lg font-semibold font-mono-tabular ${
                  summary.totalUnitProfit >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {summary.totalUnitProfit >= 0 ? '+' : ''}
                {summary.totalUnitProfit.toFixed(2)} unit
              </div>
            </div>

            <div className="px-3.5 py-2.5 rounded-md bg-[#090D11] border border-slate-800/90">
              <div className="text-[11px] text-slate-400">
                Periode Terbaik ({granularity === 'weekly' ? 'Mingguan' : 'Bulanan'})
              </div>
              <div className="mt-0.5 flex items-baseline gap-2 truncate">
                <span className="text-sm font-semibold text-[#D4AF37] truncate">
                  {summary.bestPeriod?.label ?? '-'}
                </span>
                <span className="text-xs font-mono-tabular text-slate-300 shrink-0">
                  {summary.bestPeriod?.winRate !== null && summary.bestPeriod?.winRate !== undefined
                    ? `${summary.bestPeriod.winRate.toFixed(1)}% (${summary.bestPeriod.settledCount} match)`
                    : ''}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-[#090D11] border border-slate-800/90 rounded-md p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3 text-[11px] text-slate-400">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <span className="w-2.5 h-0.5 bg-emerald-400 inline-block" />
                  Win Rate Periode (%)
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <span className="w-2.5 h-0.5 border-t-2 border-dashed border-[#D4AF37] inline-block" />
                  Win Rate Kumulatif (%)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500/40 border border-emerald-500/60 inline-block" />
                  Menang
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-red-500/35 border border-red-500/60 inline-block" />
                  Kalah
                </span>
              </div>
              <span className="font-mono-tabular text-slate-500">
                {series.length} {granularity === 'weekly' ? 'minggu' : 'bulan'} tercatat
              </span>
            </div>

            <div className="w-full h-72 sm:h-80 min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={series}
                  margin={{ top: 10, right: 8, left: -12, bottom: 4 }}
                >
                  <defs>
                    <linearGradient id="angineWinRateFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10B981" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#10B981" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>

                  <CartesianGrid
                    stroke="#1E293B"
                    strokeDasharray="3 3"
                    vertical={false}
                  />

                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#94A3B8', fontSize: 11 }}
                    axisLine={{ stroke: '#1E293B' }}
                    tickLine={false}
                    minTickGap={16}
                  />

                  <YAxis
                    yAxisId="rate"
                    domain={[0, 100]}
                    ticks={[0, 25, 50, 75, 100]}
                    tickFormatter={(val) => `${val}%`}
                    tick={{ fill: '#94A3B8', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />

                  <YAxis
                    yAxisId="count"
                    orientation="right"
                    allowDecimals={false}
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={32}
                  />

                  <Tooltip
                    content={<WinRateTooltip />}
                    cursor={{ fill: 'rgba(148, 163, 184, 0.06)' }}
                  />

                  <ReferenceLine
                    yAxisId="rate"
                    y={55}
                    stroke="#475569"
                    strokeDasharray="4 4"
                    label={{
                      value: 'Target 55%',
                      position: 'insideTopRight',
                      fill: '#94A3B8',
                      fontSize: 10,
                    }}
                  />

                  <Bar
                    yAxisId="count"
                    dataKey="winCount"
                    name="Menang"
                    stackId="volume"
                    fill="#10B981"
                    fillOpacity={0.35}
                    maxBarSize={26}
                  />
                  <Bar
                    yAxisId="count"
                    dataKey="loseCount"
                    name="Kalah"
                    stackId="volume"
                    fill="#EF4444"
                    fillOpacity={0.32}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={26}
                  />

                  <Area
                    yAxisId="rate"
                    type="monotone"
                    dataKey="winRate"
                    name="Win Rate"
                    stroke="#10B981"
                    strokeWidth={2.5}
                    fill="url(#angineWinRateFill)"
                    connectNulls
                    dot={{
                      r: 4,
                      fill: '#10B981',
                      stroke: '#090D11',
                      strokeWidth: 2,
                    }}
                    activeDot={{
                      r: 6,
                      fill: '#10B981',
                      stroke: '#FFFFFF',
                      strokeWidth: 2,
                    }}
                  />

                  <Line
                    yAxisId="rate"
                    type="monotone"
                    dataKey="cumulativeWinRate"
                    name="Win Rate Kumulatif"
                    stroke="#D4AF37"
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    dot={false}
                    activeDot={{
                      r: 4,
                      fill: '#D4AF37',
                      stroke: '#090D11',
                      strokeWidth: 1.5,
                    }}
                    connectNulls
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {scope !== 'parlay' && tierBreakdown.some((t) => t.settled > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {tierBreakdown.map((tier) => (
                <div
                  key={tier.id}
                  className="px-3.5 py-2.5 rounded-md bg-[#090D11] border border-slate-800/80 flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="text-[11px] text-slate-400">{tier.label}</div>
                    <div className="text-xs font-mono-tabular text-slate-300 mt-0.5">
                      {tier.settled > 0
                        ? `${tier.wins}W - ${tier.losses}L`
                        : 'Belum ada hasil FT'}
                    </div>
                  </div>
                  <div className="text-right">
                    <div
                      className={`text-sm font-semibold font-mono-tabular ${
                        tier.settled === 0
                          ? 'text-slate-500'
                          : tier.winRate >= 55
                            ? 'text-emerald-400'
                            : tier.winRate >= 45
                              ? 'text-[#D4AF37]'
                              : 'text-red-400'
                      }`}
                    >
                      {tier.settled > 0 ? `${tier.winRate.toFixed(1)}%` : '-'}
                    </div>
                    {tier.settled > 0 && (
                      <div
                        className={`text-[11px] font-mono-tabular ${
                          tier.unitProfit >= 0 ? 'text-emerald-400/90' : 'text-red-400/90'
                        }`}
                      >
                        {tier.unitProfit >= 0 ? '+' : ''}
                        {tier.unitProfit.toFixed(2)}u
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
};
