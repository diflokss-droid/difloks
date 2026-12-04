import React, { useMemo, useState } from 'react';
import { AlertTriangle, Archive, Layers, ShieldAlert, Trash2 } from 'lucide-react';
import type { MatchItem, ParlayLeg, ParlayTicket, PickOutcome } from '../types/bola';
import {
  calculateParlaySettledFactor,
  deriveTicketOutcome,
  getMarketLabel,
  getOutcomeLabel,
  getXBursaLabel,
} from '../utils/parsers';
import { evaluateParlaySlip } from '../utils/parlayAnalytics';

interface ParlayBuilderProps {
  legs: ParlayLeg[];
  setLegs: React.Dispatch<React.SetStateAction<ParlayLeg[]>>;
  matches?: MatchItem[];
  onArchiveTicket: (ticket: ParlayTicket) => void;
  onGoMatches: () => void;
}

const OUTCOMES: PickOutcome[] = [
  'PENDING',
  'WIN',
  'HALF_WIN',
  'VOID',
  'HALF_LOSE',
  'LOSE',
];

export const ParlayBuilder: React.FC<ParlayBuilderProps> = ({
  legs,
  setLegs,
  matches = [],
  onArchiveTicket,
  onGoMatches,
}) => {
  const [ticketTitle, setTicketTitle] = useState('Parlay Analisa Utama');
  const [stakeUnits, setStakeUnits] = useState(1);
  const [evaluationNote, setEvaluationNote] = useState('');

  const parlayEval = useMemo(() => evaluateParlaySlip(legs, matches), [legs, matches]);
  const projectedOdds = parlayEval.projectedOdds;
  const settledFactor = useMemo(() => calculateParlaySettledFactor(legs), [legs]);
  const impliedProbability = parlayEval.impliedBookmakerProb * 100;

  const updateLegOdds = (id: string, odds: number) => {
    setLegs((prev) =>
      prev.map((l) => (l.id === id ? { ...l, decimalOdds: odds } : l))
    );
  };

  const updateLegOutcome = (id: string, outcome: PickOutcome) => {
    setLegs((prev) =>
      prev.map((l) => (l.id === id ? { ...l, outcome } : l))
    );
  };

  const removeLeg = (id: string) => {
    setLegs((prev) => prev.filter((l) => l.id !== id));
  };

  const handleArchive = () => {
    if (legs.length < 2) return;
    const overallOutcome = deriveTicketOutcome(legs);
    const hasPending = legs.some((l) => l.outcome === 'PENDING');
    const actualReturn = hasPending
      ? null
      : Number((stakeUnits * settledFactor).toFixed(2));

    const ticket: ParlayTicket = {
      id: `parlay-${Date.now()}`,
      title: ticketTitle.trim() || `Parlay ${legs.length} Leg`,
      legs: [...legs],
      stakeUnits,
      totalOdds: Number(projectedOdds.toFixed(2)),
      potentialReturnUnits: Number((stakeUnits * projectedOdds).toFixed(2)),
      actualReturnUnits: actualReturn,
      overallOutcome,
      evaluationNote: evaluationNote.trim(),
      createdAt: new Date().toISOString(),
      archivedAt: new Date().toISOString(),
    };
    onArchiveTicket(ticket);
    setLegs([]);
    setEvaluationNote('');
  };

  const riskProfileColor =
    parlayEval.riskProfile === 'CORE'
      ? 'text-emerald-400'
      : parlayEval.riskProfile === 'BALANCED'
        ? 'text-[#D4AF37]'
        : 'text-red-400';

  return (
    <div className="flex flex-col gap-6">
      <div className="bg-[#11171D] border border-slate-800 rounded-lg p-5 grid grid-cols-2 lg:grid-cols-4 gap-5">
        <div>
          <div className="text-xs text-slate-400">Jumlah Leg Aktif</div>
          <div className="text-2xl font-semibold font-mono-tabular text-white mt-1">
            {legs.length}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {legs.length < 2
              ? 'Minimal 2 leg untuk parlay'
              : legs.length <= 4
                ? 'Zona ideal 2–4 leg'
                : 'Risiko tinggi >4 leg'}
          </div>
        </div>

        <div>
          <div className="text-xs text-slate-400">Total Odds &amp; Implied</div>
          <div className="text-2xl font-semibold font-mono-tabular text-[#D4AF37] mt-1">
            {legs.length > 0 ? projectedOdds.toFixed(2) : '0.00'}x
          </div>
          <div className="text-xs text-slate-500 mt-0.5 font-mono-tabular">
            Implied Pasar: {impliedProbability.toFixed(1)}%
          </div>
        </div>

        <div>
          <div className="text-xs text-slate-400">Joint Prob (Disesuaikan Korelasi)</div>
          <div className="text-2xl font-semibold font-mono-tabular text-white mt-1">
            {parlayEval.adjustedJointProb !== null
              ? `${(parlayEval.adjustedJointProb * 100).toFixed(1)}%`
              : 'Unavailable'}
          </div>
          <div className="text-xs text-slate-500 mt-0.5 font-mono-tabular">
            {parlayEval.adjustedJointProb !== null
              ? `Indep: ${((parlayEval.independentJointProb ?? 0) * 100).toFixed(1)}% · Fair @${parlayEval.jointFairOdds?.toFixed(2) ?? '-'}`
              : `Cakupan model ${parlayEval.modelCoverageCount}/${legs.length} leg`}
          </div>
        </div>

        <div>
          <div className="text-xs text-slate-400">Simulasi Hasil &amp; EV Slip</div>
          <div className="text-2xl font-semibold font-mono-tabular text-emerald-400 mt-1">
            {legs.length > 0 ? (stakeUnits * settledFactor).toFixed(2) : '0.00'} u
          </div>
          <div className="text-xs text-slate-500 mt-0.5 font-mono-tabular">
            {parlayEval.expectedValuePct !== null
              ? `Est. EV: ${parlayEval.expectedValuePct >= 0 ? '+' : ''}${parlayEval.expectedValuePct.toFixed(1)}%`
              : `Status: ${getOutcomeLabel(deriveTicketOutcome(legs))}`}
          </div>
        </div>
      </div>

      {/* Profil Risiko, Weakest Leg & Korelasi */}
      {legs.length > 0 && (
        <div className="bg-[#11171D] border border-slate-800 rounded-lg p-5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
            <div>
              <div className="text-xs text-slate-400">Profil Varians Slip</div>
              <div className={`text-sm font-semibold mt-0.5 ${riskProfileColor}`}>
                {parlayEval.riskProfileLabel}
              </div>
            </div>
            <div className="text-[11px] text-slate-400 max-w-md lg:text-right">
              {parlayEval.riskProfileDisclaimer}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
              <div className="text-slate-400 font-medium">
                Weakest Leg (Kontribusi Risiko Gagal Terbesar)
              </div>
              {parlayEval.weakestLeg ? (
                <>
                  <div className="text-slate-100 font-semibold mt-1">
                    {parlayEval.weakestLeg.matchLabel}
                  </div>
                  <div className="text-slate-300 font-mono-tabular mt-0.5">
                    {parlayEval.weakestLeg.marketLabel} · P(Menang) Model:{' '}
                    <span className="text-amber-300">
                      {((parlayEval.weakestLeg.modelWinProb ?? 0) * 100).toFixed(1)}%
                    </span>{' '}
                    · Odds @{parlayEval.weakestLeg.decimalOdds.toFixed(2)}
                  </div>
                  {parlayEval.weakestDiffersFromLowestOdds && parlayEval.lowestOddsLeg && (
                    <div className="text-[11px] text-amber-300/90 mt-1">
                      Catatan: Leg dengan odds terendah ({parlayEval.lowestOddsLeg.matchLabel} @
                      {parlayEval.lowestOddsLeg.decimalOdds.toFixed(2)}) bukan leg paling berisiko menurut probabilitas model.
                    </div>
                  )}
                </>
              ) : (
                <div className="text-slate-400 mt-1">
                  Probabilitas model belum tersedia lengkap untuk menentukan kontribusi risiko tiap leg.
                </div>
              )}
            </div>

            <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
              <div className="text-slate-400 font-medium">
                Uji Korelasi &amp; Overlap Skenario
              </div>
              {parlayEval.correlationFlags.length === 0 ? (
                <div className="text-emerald-300/90 mt-1">
                  Tidak ada duplikasi match atau overlap skenario ekstrem terdeteksi (faktor korelasi 1.00x).
                </div>
              ) : (
                <div className="mt-1 space-y-1.5">
                  <div className="text-amber-300 font-mono-tabular">
                    Faktor Penyesuaian Korelasi: {parlayEval.correlationMultiplier.toFixed(2)}x
                  </div>
                  {parlayEval.correlationFlags.map((f) => (
                    <div
                      key={f.id}
                      className={f.severity === 'critical' ? 'text-red-300' : 'text-amber-200'}
                    >
                      · {f.description}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Validasi Slip & Peringatan */}
      {parlayEval.validationIssues.length > 0 && (
        <div
          className={`rounded-lg border p-4 flex flex-col gap-1.5 text-xs ${
            parlayEval.hasBlockingValidation
              ? 'bg-red-950/35 border-red-800/60 text-red-100'
              : 'bg-amber-950/35 border-amber-700/50 text-amber-200'
          }`}
        >
          <div
            className={`flex items-center gap-2 font-semibold ${
              parlayEval.hasBlockingValidation ? 'text-red-300' : 'text-amber-300'
            }`}
          >
            {parlayEval.hasBlockingValidation ? (
              <ShieldAlert className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>
              {parlayEval.hasBlockingValidation
                ? 'Validasi Slip: Ada Leg Terblokir / Kick-off Terlewati'
                : 'Validasi & Peringatan Komposisi Parlay'}
            </span>
          </div>
          <ul className="list-disc pl-6 space-y-1">
            {parlayEval.validationIssues.map((v) => (
              <li
                key={v.id}
                className={v.severity === 'block' ? 'text-red-200 font-medium' : undefined}
              >
                {v.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="bg-[#11171D] border border-slate-800 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-white">Daftar Leg Parlay</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Setiap leg wajib berasal dari analisa ANGINE. Mendukung Menang Penuh, Setengah, Void, dan Kalah Setengah.
            </p>
          </div>
          {legs.length > 0 && (
            <button
              type="button"
              onClick={() => setLegs([])}
              className="px-3 py-1.5 text-xs font-medium rounded-md text-slate-300 hover:text-red-300 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              Kosongkan Slip
            </button>
          )}
        </div>

        {legs.length === 0 ? (
          <div className="py-14 px-6 text-center flex flex-col items-center gap-3">
            <Layers className="w-8 h-8 text-slate-600" />
            <p className="text-sm font-medium text-slate-200">
              Slip Parlay masih kosong.
            </p>
            <p className="text-xs text-slate-400 max-w-md">
              Pilih pertandingan di halaman Semua Match, klik &ldquo;Bedah&rdquo;, isi parameter ANGINE &amp; alasan, lalu tekan &ldquo;Tambah ke Slip Parlay&rdquo;.
            </p>
            <button
              type="button"
              onClick={onGoMatches}
              className="px-4 py-2 text-xs font-semibold rounded-md bg-[#D4AF37] hover:bg-[#E0BE4A] text-[#090D11] transition-colors whitespace-nowrap shrink-0"
            >
              Pilih Match untuk Dibedah
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {legs.map((leg, index) => {
              const ev = parlayEval.legs[index];
              const isWeakest = parlayEval.weakestLeg?.legId === leg.id;

              return (
                <div
                  key={leg.id}
                  className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-800/25 transition-colors"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <span className="font-mono-tabular text-slate-300">Leg #{index + 1}</span>
                      <span aria-hidden="true">·</span>
                      <span>{leg.league}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{leg.date}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          leg.xBursa === 'jebak'
                            ? 'text-red-400 font-medium'
                            : leg.xBursa === 'belum'
                              ? 'text-amber-400'
                              : 'text-slate-300'
                        }
                      >
                        X Bursa: {getXBursaLabel(leg.xBursa)}
                      </span>
                      {isWeakest && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-300 font-medium">Weakest Leg</span>
                        </>
                      )}
                      {ev?.isRiskBlocked && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-red-400 font-semibold">NO BET / Terblokir</span>
                        </>
                      )}
                      {ev?.isKickoffPassed && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-red-400 font-semibold">Kick-off Lewat</span>
                        </>
                      )}
                      {ev?.isOddsStale && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-300">Odds Stale</span>
                        </>
                      )}
                    </div>
                    <div className="text-sm font-semibold text-white mt-1">
                      {leg.home} vs {leg.away}
                    </div>
                    <div className="text-xs text-[#D4AF37] mt-0.5 font-medium flex flex-wrap items-center gap-2">
                      <span>
                        {getMarketLabel(leg.market)}
                        {leg.marketLine ? ` (${leg.marketLine})` : ''}
                      </span>
                      {ev?.modelWinProb !== null && ev?.modelWinProb !== undefined && (
                        <span className="text-slate-300 font-mono-tabular font-normal">
                          · P(Model) {(ev.modelWinProb * 100).toFixed(1)}% · Fair @{ev.fairOdds?.toFixed(2) ?? '-'}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-1.5 line-clamp-2">
                      Alasan: {leg.alasan}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Odds</label>
                      <input
                        type="number"
                        step="0.01"
                        min="1.01"
                        value={leg.decimalOdds}
                        onChange={(e) => updateLegOdds(leg.id, Number(e.target.value))}
                        className="w-24 px-2.5 py-1.5 text-sm font-mono-tabular bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Simulasi FT</label>
                      <select
                        value={leg.outcome}
                        onChange={(e) => updateLegOutcome(leg.id, e.target.value as PickOutcome)}
                        className="px-2.5 py-1.5 text-xs bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
                      >
                        {OUTCOMES.map((o) => (
                          <option key={o} value={o}>
                            {getOutcomeLabel(o)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={() => removeLeg(leg.id)}
                      aria-label="Hapus leg parlay"
                      className="p-2 mt-4 rounded-md text-slate-400 hover:text-red-400 hover:bg-slate-800 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {legs.length > 0 && (
        <div className="bg-[#11171D] border border-slate-800 rounded-lg p-5 flex flex-col gap-4">
          <h3 className="text-sm font-semibold text-white">Simpan &amp; Arsipkan Tiket Parlay</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Nama Tiket Parlay
              </label>
              <input
                type="text"
                value={ticketTitle}
                onChange={(e) => setTicketTitle(e.target.value)}
                placeholder="Contoh: Parlay EPL Malam Ini"
                className="w-full px-3 py-2 text-sm bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Unit Simulasi (Analisa)
              </label>
              <input
                type="number"
                min="1"
                step="1"
                value={stakeUnits}
                onChange={(e) => setStakeUnits(Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-3 py-2 text-sm font-mono-tabular bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Catatan Evaluasi Awal
              </label>
              <input
                type="text"
                value={evaluationNote}
                onChange={(e) => setEvaluationNote(e.target.value)}
                placeholder="Catatan sebelum/sesudah FT"
                className="w-full px-3 py-2 text-sm bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 pt-2 border-t border-slate-800">
            <span className="text-xs text-slate-400">
              {legs.length < 2
                ? 'Tambahkan minimal 1 leg lagi agar bisa diarsipkan sebagai Parlay.'
                : 'Tiket akan masuk ke History agar bisa dievaluasi setelah FT tanpa dihapus.'}
            </span>
            <button
              type="button"
              disabled={legs.length < 2}
              onClick={handleArchive}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-md bg-[#D4AF37] hover:bg-[#E0BE4A] text-[#090D11] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              <Archive className="w-4 h-4" />
              Arsipkan ke History
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
