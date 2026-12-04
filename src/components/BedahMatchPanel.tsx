import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  Plus,
  RefreshCw,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  MODEL_VERSION,
  RULE_VERSION,
  type AngineAnalysis,
  type ApiSettings,
  type ConfidenceTier,
  type FixtureIntelData,
  type MarketChoice,
  type MatchItem,
  type SquadPlayer,
  type TeamSquadInfo,
  type XBursaType,
} from '../types/bola';
import { formatIndonesianDate, getMarketLabel } from '../utils/parsers';
import { applyFixtureIntelToInputs } from '../utils/autoStats';
import {
  calculateAngineKesatuan,
  createDefaultFormulaInputs,
  formatAngineReport,
  type AngineCalculationResult,
  type AngineFormulaInputs,
  type RoleOutFlags,
  type TeamLast5Input,
} from '../utils/angineEngine';
import { computeProbabilityModel } from '../utils/probabilityEngine';
import { evaluateMarketAndRisk } from '../utils/marketRiskEngine';

interface BedahMatchPanelProps {
  match: MatchItem;
  settings: ApiSettings;
  onClose: () => void;
  onSavePick: (match: MatchItem, analysis: AngineAnalysis) => void;
  onAddToParlay: (match: MatchItem, analysis: AngineAnalysis) => void;
  onUpdateMatchAnalysis?: (
    matchId: string,
    inputs: AngineFormulaInputs,
    result: AngineCalculationResult,
    intel?: FixtureIntelData | null
  ) => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const MARKET_OPTIONS: MarketChoice[] = [
  'AH_HOME',
  'AH_AWAY',
  '1X2_HOME',
  '1X2_DRAW',
  '1X2_AWAY',
  'DC_1X',
  'DC_X2',
  'DC_12',
  'DNB_HOME',
  'DNB_AWAY',
  'OVER',
  'UNDER',
  'BTTS_YES',
  'BTTS_NO',
  'TEAM_HOME_O15',
  'TEAM_AWAY_O15',
];

const OUT_ROLE_ITEMS: {
  key: keyof Omit<RoleOutFlags, 'cadanganCount'>;
  label: string;
  weight: string;
}[] = [
  { key: 'gkUtama', label: 'GK Utama', weight: '-2.0' },
  { key: 'bekTengahPilar', label: 'Bek Tengah', weight: '-1.5' },
  { key: 'bekSayapUtama', label: 'Bek Sayap', weight: '-1.0' },
  { key: 'gelandangKunci', label: 'Gelandang Kunci', weight: '-1.5' },
  { key: 'strikerTopSkor', label: 'Striker Utama', weight: '-2.0' },
  { key: 'wingerUtama', label: 'Winger Utama', weight: '-1.0' },
];

function mapPositionToRole(position: string): keyof Omit<RoleOutFlags, 'cadanganCount'> {
  const p = position.toLowerCase();
  if (p.includes('goalkeeper') || p.includes('keeper')) return 'gkUtama';
  if (p.includes('back') || p.includes('defence') || p.includes('defender')) {
    return p.includes('left-back') || p.includes('right-back') || p.includes('wing-back')
      ? 'bekSayapUtama'
      : 'bekTengahPilar';
  }
  if (p.includes('midfield')) return 'gelandangKunci';
  if (p.includes('winger')) return 'wingerUtama';
  return 'strikerTopSkor';
}

export const BedahMatchPanel: React.FC<BedahMatchPanelProps> = ({
  match,
  settings,
  onClose,
  onSavePick,
  onAddToParlay,
  onUpdateMatchAnalysis,
  onNotify,
}) => {
  const [inputs, setInputs] = useState<AngineFormulaInputs>(
    () => match.autoInputs || createDefaultFormulaInputs(match)
  );
  const [customAlasan, setCustomAlasan] = useState<string>('');
  const [alasanEditedManually, setAlasanEditedManually] = useState(false);
  const [showFullReport, setShowFullReport] = useState(false);
  const [showManualNumbers, setShowManualNumbers] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [validationError, setValidationError] = useState('');

  const [homeSquad, setHomeSquad] = useState<TeamSquadInfo | null>(null);
  const [awaySquad, setAwaySquad] = useState<TeamSquadInfo | null>(null);
  const [loadingSquads, setLoadingSquads] = useState(false);
  const [squadError, setSquadError] = useState('');

  const [intel, setIntel] = useState<FixtureIntelData | null>(() => match.intel ?? null);
  const [loadingIntel, setLoadingIntel] = useState(false);
  const [intelError, setIntelError] = useState('');

  useEffect(() => {
    setInputs(match.autoInputs || createDefaultFormulaInputs(match));
    setCustomAlasan('');
    setAlasanEditedManually(false);
    setValidationError('');
    setHomeSquad(null);
    setAwaySquad(null);
    setSquadError('');
    setIntel(match.intel ?? null);
    setIntelError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const result = useMemo(
    () => calculateAngineKesatuan(match, inputs),
    [match, inputs]
  );

  const probModel = useMemo(
    () =>
      computeProbabilityModel(match, inputs, {
        market: inputs.market,
        line: inputs.marketLine,
        decimalOdds: inputs.decimalOdds,
      }),
    [match, inputs]
  );

  const riskReport = useMemo(
    () => evaluateMarketAndRisk(match, inputs, result, probModel),
    [match, inputs, result, probModel]
  );

  const effectiveAlasan = alasanEditedManually
    ? customAlasan
    : riskReport.finalDecision === 'NO BET'
      ? riskReport.decisionReason
      : result.alasan1Kalimat;

  const fullReportText = useMemo(
    () => formatAngineReport(match, inputs, result),
    [match, inputs, result]
  );

  const setField = <K extends keyof AngineFormulaInputs>(
    key: K,
    val: AngineFormulaInputs[K]
  ) => {
    setInputs((prev) => ({ ...prev, [key]: val }));
    setValidationError('');
  };

  const setTeam5 = (
    side: 'homeLast5' | 'awayLast5',
    key: keyof TeamLast5Input,
    raw: string
  ) => {
    const val = raw === '' ? null : Number(raw);
    setInputs((prev) => ({
      ...prev,
      [side]: {
        ...prev[side],
        [key]: key === 'conceded3PlusMatches' ? (val ?? 0) : val,
      },
    }));
  };

  const toggleOutRole = (
    side: 'outHome' | 'outAway',
    role: keyof Omit<RoleOutFlags, 'cadanganCount'>
  ) => {
    setInputs((prev) => ({
      ...prev,
      [side]: {
        ...prev[side],
        [role]: !prev[side][role],
      },
    }));
  };

  const handleLoadSquads = async () => {
    if (!settings.footballWorkerUrl.trim()) {
      setSquadError('URL Worker Data Bola belum diisi di Setting.');
      return;
    }
    if (!match.homeTeamId && !match.awayTeamId) {
      setSquadError('ID tim tidak tersedia dari provider ini.');
      return;
    }
    setLoadingSquads(true);
    setSquadError('');
    try {
      const fetchOne = async (teamId?: number): Promise<TeamSquadInfo | null> => {
        if (!teamId) return null;
        const r = await fetch('/api/proxy/team-squad', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workerUrl: settings.footballWorkerUrl,
            teamId,
          }),
        });
        const j = await r.json();
        return r.ok && j.ok ? (j.team as TeamSquadInfo) : null;
      };

      const [h, a] = await Promise.all([
        fetchOne(match.homeTeamId),
        fetchOne(match.awayTeamId),
      ]);
      setHomeSquad(h);
      setAwaySquad(a);
      if (!h && !a) {
        setSquadError('Gagal memuat skuad tim. Cek kuota API atau coba lagi.');
      } else {
        onNotify?.('Daftar skuad asli tim berhasil dimuat (cache 7 hari).', 'success');
      }
    } catch {
      setSquadError('Gagal terhubung ke server untuk memuat skuad.');
    } finally {
      setLoadingSquads(false);
    }
  };

  const handleLoadFixtureIntel = async () => {
    const intelWorker =
      settings.apiFootballWorkerUrl.trim() ||
      (settings.footballProvider === 'api-football' ? settings.footballWorkerUrl.trim() : '');
    const smWorker = (settings.sportmonksWorkerUrl || '').trim();
    const bsdWorker = (settings.bsdWorkerUrl || '').trim();
    if (!intelWorker && !smWorker && !bsdWorker) {
      setIntelError(
        'Minimal satu Worker intel (API-Football, Sportmonks V2, atau BSD V3) harus diisi di Setting / API.'
      );
      return;
    }
    setLoadingIntel(true);
    setIntelError('');
    try {
      const res = await fetch('/api/proxy/fixture-intel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          intelWorkerUrl: intelWorker || undefined,
          sportmonksWorkerUrl: smWorker || undefined,
          bsdWorkerUrl: bsdWorker || undefined,
          date: match.date,
          home: match.homeFullName || match.home,
          away: match.awayFullName || match.away,
          includeStats: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok || !json.intel) {
        setIntelError(json.errorMessage || 'Gagal menarik lineup/cedera/xG dari Worker intel.');
        return;
      }
      const nextIntel = json.intel as FixtureIntelData;
      setIntel(nextIntel);
      const nextInputs = applyFixtureIntelToInputs(inputs, nextIntel);
      setInputs(nextInputs);
      const nextRes = calculateAngineKesatuan(match, nextInputs);
      onUpdateMatchAnalysis?.(match.id, nextInputs, nextRes, nextIntel);
      onNotify?.(
        `Intel resmi dimuat (${nextIntel.lineupAvailable ? 'Lineup XI tersedia' : 'Lineup belum rilis'} · ${nextIntel.injuries.length} pemain absen).`,
        'success'
      );
    } catch {
      setIntelError('Gagal terhubung ke server untuk menarik data Worker intel.');
    } finally {
      setLoadingIntel(false);
    }
  };

  const toggleRealPlayerOut = (side: 'home' | 'away', player: SquadPlayer) => {
    const listKey = side === 'home' ? 'selectedOutPlayersHome' : 'selectedOutPlayersAway';
    const outKey = side === 'home' ? 'outHome' : 'outAway';
    const squadPlayers = side === 'home' ? homeSquad?.squad || [] : awaySquad?.squad || [];

    setInputs((prev) => {
      const currentList = prev[listKey] || [];
      const exists = currentList.includes(player.name);
      const nextList = exists
        ? currentList.filter((n) => n !== player.name)
        : [...currentList, player.name];

      const roleFlags: RoleOutFlags = {
        gkUtama: false,
        bekTengahPilar: false,
        bekSayapUtama: false,
        gelandangKunci: false,
        strikerTopSkor: false,
        wingerUtama: false,
        cadanganCount: 0,
      };
      nextList.forEach((name) => {
        const found = squadPlayers.find((p) => p.name === name);
        const role = mapPositionToRole(found?.position || '');
        if (roleFlags[role]) {
          roleFlags.cadanganCount += 1;
        } else {
          roleFlags[role] = true;
        }
      });

      return {
        ...prev,
        lineupChecked1Jam: true,
        [listKey]: nextList,
        [outKey]: roleFlags,
      };
    });
  };

  const applyRecommendedMarket = () => {
    const rec = result.recommendedMarket;
    let nextOdds = inputs.decimalOdds;
    let nextLine = inputs.marketLine;
    if (rec === 'OVER' && match.odds?.overOdds) {
      nextOdds = match.odds.overOdds;
      nextLine = match.odds.ouLine != null ? String(match.odds.ouLine) : inputs.ouLine;
    } else if (rec === 'UNDER' && match.odds?.underOdds) {
      nextOdds = match.odds.underOdds;
      nextLine = match.odds.ouLine != null ? String(match.odds.ouLine) : inputs.ouLine;
    } else if (rec === 'AH_AWAY' && match.odds?.ahAwayOdds) {
      nextOdds = match.odds.ahAwayOdds;
      nextLine =
        match.odds.ahLine != null ? String(-mValue(match.odds.ahLine)) : inputs.marketLine;
    }
    setInputs((prev) => ({
      ...prev,
      market: rec,
      marketLine: nextLine,
      decimalOdds: Number(nextOdds.toFixed(2)),
    }));
  };

  const mValue = (n: number) => n;

  const applyCandidateMarket = (
    market: MarketChoice,
    line: string,
    oddsVal: number | null
  ) => {
    setInputs((prev) => ({
      ...prev,
      market,
      marketLine: line,
      decimalOdds: oddsVal && oddsVal > 1.01 ? Number(oddsVal.toFixed(2)) : prev.decimalOdds,
    }));
  };

  const buildAnalysisPayload = (): AngineAnalysis => {
    const confidence: ConfidenceTier =
      riskReport.finalDecision === 'NO BET' || riskReport.finalDecision === 'SKIP'
        ? 'PANTAU'
        : riskReport.confidenceLabel;

    const outHomeList = inputs.selectedOutPlayersHome?.length
      ? inputs.selectedOutPlayersHome
      : OUT_ROLE_ITEMS.filter((r) => inputs.outHome[r.key]).map((r) => r.label);
    const outAwayList = inputs.selectedOutPlayersAway?.length
      ? inputs.selectedOutPlayersAway
      : OUT_ROLE_ITEMS.filter((r) => inputs.outAway[r.key]).map((r) => r.label);

    return {
      lineupHomeNote: inputs.lineupNote,
      lineupAwayNote: inputs.rotasi4Plus ? 'Rotasi 4+ pemain' : '',
      playersOutHome: outHomeList.length
        ? `${outHomeList.join(', ')} (${result.totalOutHome.toFixed(2)})`
        : 'Tidak ada OUT utama',
      playersOutAway: outAwayList.length
        ? `${outAwayList.join(', ')} (${result.totalOutAway.toFixed(2)})`
        : 'Tidak ada OUT utama',
      homeStreakNote:
        inputs.homeStreakWins !== null
          ? `H=${inputs.homeStreakWins} (${result.homeStreakScore >= 0 ? '+' : ''}${result.homeStreakScore})`
          : '',
      xBursa: result.xBursaDetected,
      pompaNote:
        result.pompaPct !== null
          ? `Pompa ${result.pompaPct > 0 ? '+' : ''}${result.pompaPct}%`
          : inputs.pompaNote,
      kamarGol:
        result.proyeksiGol !== null
          ? `Proyeksi ${result.proyeksiGol} gol · ${result.ouRecommendation}`
          : inputs.kamarGol,
      oddsKunci: inputs.oddsKunci,
      oddsTutup: inputs.oddsTutup,
      market: inputs.market,
      marketLine: inputs.marketLine,
      decimalOdds: inputs.decimalOdds,
      confidence,
      alasan: effectiveAlasan.trim(),
      skorAngine: result.skorAngine,
      angineBand: result.band,
      angineDecision: riskReport.finalDecision,
      predictedScore: result.predictedScore,
      proyeksiGol: result.proyeksiGol,
      selisihOut: result.selisihOut,
      pompaPct: result.pompaPct,
      reportText: fullReportText,
      modelVersion: MODEL_VERSION,
      ruleVersion: RULE_VERSION,
      analyzedAt: new Date().toISOString(),
      probabilityModel: probModel,
      riskReport,
    };
  };

  const handleAction = (mode: 'pick' | 'parlay') => {
    if (!effectiveAlasan.trim()) {
      setValidationError('Alasan analisa wajib terisi sebelum disimpan.');
      return;
    }
    if (!Number.isFinite(inputs.decimalOdds) || inputs.decimalOdds < 1.01) {
      setValidationError('Odds desimal minimal 1.01.');
      return;
    }
    onUpdateMatchAnalysis?.(match.id, inputs, result, intel);
    const payload = buildAnalysisPayload();
    if (mode === 'pick') onSavePick(match, payload);
    else onAddToParlay(match, payload);
  };

  const handleClosePanel = () => {
    onUpdateMatchAnalysis?.(match.id, inputs, result, intel);
    onClose();
  };

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(fullReportText);
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2000);
    } catch {
      // silent fallback
    }
  };

  const decisionColor =
    riskReport.finalDecision === 'GAS'
      ? 'text-emerald-400'
      : riskReport.finalDecision === 'GANTI'
        ? 'text-amber-300'
        : 'text-red-400';

  const decisionBg =
    riskReport.finalDecision === 'GAS'
      ? 'bg-emerald-950/35 border-emerald-800/60'
      : riskReport.finalDecision === 'GANTI'
        ? 'bg-amber-950/35 border-amber-800/60'
        : 'bg-red-950/35 border-red-800/60';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-[2px]"
      onClick={handleClosePanel}
    >
      <aside
        aria-label="Hasil Analisa Match"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl h-full bg-[#0D1218] border-l border-slate-800 flex flex-col shadow-2xl"
      >
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>{match.league}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{formatIndonesianDate(match.date)}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{match.kickoffTime || '-'} WIB</span>
            </div>
            <h3 className="text-lg font-semibold text-white mt-0.5 truncate">
              {match.home}
              {match.homeStanding ? (
                <span className="text-xs font-mono-tabular text-[#D4AF37] ml-1.5">
                  #{match.homeStanding.position}
                </span>
              ) : null}{' '}
              <span className="text-slate-500 font-normal">vs</span> {match.away}
              {match.awayStanding ? (
                <span className="text-xs font-mono-tabular text-[#D4AF37] ml-1.5">
                  #{match.awayStanding.position}
                </span>
              ) : null}
            </h3>
            {inputs.h2hNote && (
              <p className="text-xs text-slate-400 mt-0.5 truncate">
                H2H: <span className="text-slate-200">{inputs.h2hNote}</span>
              </p>
            )}
            {match.oddsHistory && (
              <p className="text-xs font-mono-tabular text-slate-400 mt-0.5">
                Gerak Odds ({match.oddsHistory.snapshots.length} snapshot): 1X2{' '}
                {match.oddsHistory.opening.home1x2?.toFixed(2) ?? '-'} →{' '}
                <span className="text-slate-200">
                  {match.oddsHistory.latest.home1x2?.toFixed(2) ?? '-'}
                </span>
                {match.oddsHistory.opening.ahLine != null && (
                  <>
                    {' · '}AH {match.oddsHistory.opening.ahLine} →{' '}
                    <span className="text-slate-200">
                      {match.oddsHistory.latest.ahLine ?? '-'}
                    </span>
                  </>
                )}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleClosePanel}
            aria-label="Tutup panel analisa"
            className="p-2 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-5">
          {/* 1. Ringkasan Keputusan Utama */}
          <div className={`rounded-lg border p-4 flex flex-col gap-3 ${decisionBg}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-xs text-slate-300">
                  Keputusan Sistem · <span className="font-mono-tabular">{riskReport.ruleVersion}</span>
                </div>
                <div className="flex items-baseline gap-3 mt-0.5">
                  <span className={`text-2xl font-bold font-display ${decisionColor}`}>
                    {riskReport.finalDecision}
                  </span>
                  <span className="text-sm font-mono-tabular text-white font-semibold">
                    Skor {result.skorAngine >= 0 ? '+' : ''}
                    {result.skorAngine} ({result.band}) · Tier {riskReport.confidenceLabel}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {riskReport.confidenceDefinition}
                </div>
              </div>

              <div className="text-right font-mono-tabular">
                <div className="text-xs text-slate-400">Prediksi Skor</div>
                <div className="text-lg font-semibold text-white">{result.predictedScore}</div>
              </div>
            </div>

            <div className="text-xs text-slate-200 leading-relaxed border-t border-white/10 pt-2.5">
              {riskReport.decisionReason}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {riskReport.bestAlternative &&
                riskReport.bestAlternative.market !== inputs.market && (
                  <button
                    type="button"
                    onClick={() =>
                      applyCandidateMarket(
                        riskReport.bestAlternative!.market,
                        riskReport.bestAlternative!.line,
                        riskReport.bestAlternative!.bookmakerOdds
                      )
                    }
                    className="px-3 py-1.5 text-xs font-semibold rounded bg-[#D4AF37] text-[#090D11] hover:bg-[#E0BE4A] transition-colors"
                  >
                    Pakai Alternatif Value: {riskReport.bestAlternative.label}
                  </button>
                )}
              {result.recommendedMarket !== inputs.market && (
                <button
                  type="button"
                  onClick={applyRecommendedMarket}
                  className="px-3 py-1.5 text-xs font-semibold rounded bg-slate-800 text-[#D4AF37] hover:bg-slate-700 transition-colors"
                >
                  Pakai Saran ANGINE: {getMarketLabel(result.recommendedMarket)}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowFullReport((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-black/30 hover:bg-black/50 text-slate-200 transition-colors"
              >
                <FileText className="w-3.5 h-3.5" />
                {showFullReport ? 'Tutup Teks 11 Lapis' : 'Lihat Teks 11 Lapis'}
              </button>
              <button
                type="button"
                onClick={copyReport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-black/30 hover:bg-black/50 text-slate-200 transition-colors"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedReport ? 'Tersalin!' : 'Salin Laporan'}
              </button>
            </div>
          </div>

          {showFullReport && (
            <pre className="bg-[#090D11] border border-slate-800 rounded-md p-3.5 text-xs font-mono text-slate-200 overflow-x-auto whitespace-pre-wrap">
              {fullReportText}
            </pre>
          )}

          {/* 2. Probability Engine (Poisson Baseline + Dixon-Coles) */}
          <div className="bg-[#11171D] border border-slate-800 rounded-lg p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-semibold text-white">
                  Probability Engine · Poisson &amp; Dixon-Coles ({probModel.modelVersion})
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Terpisah dari Skor ANGINE · Status validasi:{' '}
                  <span className="text-amber-300">
                    {probModel.validationStatus === 'uncalibrated_baseline'
                      ? 'Baseline belum dikalibrasi penuh'
                      : 'Sampel statistik tidak mencukupi'}
                  </span>
                </p>
              </div>
              <span className="text-[11px] font-mono-tabular text-slate-400">
                Sampel H:{probModel.sampleSize.homeMatches}/5 (Klasemen{' '}
                {probModel.sampleSize.homeStandingGames}) · A:{probModel.sampleSize.awayMatches}/5
                (Klasemen {probModel.sampleSize.awayStandingGames})
              </span>
            </div>

            {probModel.status === 'unavailable' || !probModel.probs1x2 ? (
              <div className="bg-[#090D11] border border-slate-800/80 rounded px-3 py-2.5 text-xs text-amber-300">
                {probModel.unavailableReason ||
                  'Statistik gol historis belum tersedia untuk menghitung distribusi probabilitas.'}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="bg-[#090D11] border border-slate-800/80 rounded p-2.5">
                    <div className="text-[11px] text-slate-400">Ekspektasi Gol (λ)</div>
                    <div className="font-mono-tabular text-slate-100 font-semibold mt-0.5">
                      Home {probModel.lambdaHome?.toFixed(2)} · Away {probModel.lambdaAway?.toFixed(2)}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-slate-400 mt-0.5">
                      Total {probModel.expectedTotalGoals?.toFixed(2)} · DC ρ={probModel.dixonColesRho}
                    </div>
                  </div>

                  <div className="bg-[#090D11] border border-slate-800/80 rounded p-2.5">
                    <div className="text-[11px] text-slate-400">Dixon-Coles 1X2 &amp; Fair Odds</div>
                    <div className="font-mono-tabular text-slate-100 font-semibold mt-0.5">
                      {(probModel.probs1x2.home * 100).toFixed(1)}% /{' '}
                      {(probModel.probs1x2.draw * 100).toFixed(1)}% /{' '}
                      {(probModel.probs1x2.away * 100).toFixed(1)}%
                    </div>
                    <div className="text-[11px] font-mono-tabular text-slate-400 mt-0.5">
                      Fair @{probModel.fairOdds1x2?.home?.toFixed(2) ?? '-'} /{' '}
                      {probModel.fairOdds1x2?.draw?.toFixed(2) ?? '-'} /{' '}
                      {probModel.fairOdds1x2?.away?.toFixed(2) ?? '-'}
                    </div>
                  </div>

                  <div className="bg-[#090D11] border border-slate-800/80 rounded p-2.5">
                    <div className="text-[11px] text-slate-400">O/U 2.5, BTTS &amp; Top Skor</div>
                    <div className="font-mono-tabular text-slate-100 font-semibold mt-0.5">
                      O2.5 {((probModel.totals?.over25 ?? 0) * 100).toFixed(1)}% · BTTS{' '}
                      {((probModel.btts?.yes ?? 0) * 100).toFixed(1)}%
                    </div>
                    <div className="text-[11px] font-mono-tabular text-slate-400 mt-0.5">
                      {probModel.topScores
                        .slice(0, 3)
                        .map((s) => `${s.score} (${(s.probability * 100).toFixed(1)}%)`)
                        .join(' · ')}
                    </div>
                  </div>
                </div>

                {probModel.selectedMarketEval && (
                  <div className="bg-[#090D11] border border-slate-800/80 rounded px-3 py-2.5 text-xs flex flex-col gap-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-300 font-medium">
                        Evaluasi Market Aktif: {getMarketLabel(probModel.selectedMarketEval.market)}
                        {probModel.selectedMarketEval.line
                          ? ` (${probModel.selectedMarketEval.line})`
                          : ''}
                      </span>
                      <span className="font-mono-tabular text-slate-400">
                        Ketidakpastian ±{((probModel.uncertaintyMargin ?? 0) * 100).toFixed(1)}%
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-tabular text-[11px] text-slate-300">
                      <span>
                        Prob Menang Model:{' '}
                        <strong className="text-white">
                          {(probModel.selectedMarketEval.winProb * 100).toFixed(1)}%
                        </strong>{' '}
                        (Rentang {(probModel.selectedMarketEval.probRangeLow * 100).toFixed(1)}%–
                        {(probModel.selectedMarketEval.probRangeHigh * 100).toFixed(1)}%)
                      </span>
                      {probModel.selectedMarketEval.pushProb > 0.005 && (
                        <span>
                          Push {(probModel.selectedMarketEval.pushProb * 100).toFixed(1)}%
                        </span>
                      )}
                      <span>
                        Fair Odds:{' '}
                        <strong className="text-[#D4AF37]">
                          @{probModel.selectedMarketEval.fairOdds?.toFixed(2) ?? '-'}
                        </strong>
                      </span>
                      {probModel.selectedMarketEval.deviggedMarketProb !== null ? (
                        <span>
                          Pasar (De-vig):{' '}
                          {(probModel.selectedMarketEval.deviggedMarketProb * 100).toFixed(1)}%
                        </span>
                      ) : probModel.selectedMarketEval.rawImpliedProb !== null ? (
                        <span>
                          Implied Kasar:{' '}
                          {(probModel.selectedMarketEval.rawImpliedProb * 100).toFixed(1)}%
                        </span>
                      ) : null}
                      {probModel.selectedMarketEval.expectedValue !== null && (
                        <span
                          className={
                            probModel.selectedMarketEval.expectedValue >= 0
                              ? 'text-emerald-400'
                              : 'text-red-400'
                          }
                        >
                          Est. EV:{' '}
                          {probModel.selectedMarketEval.expectedValue >= 0 ? '+' : ''}
                          {(probModel.selectedMarketEval.expectedValue * 100).toFixed(1)}%
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* 2B. Risk Filters & Market Translation Table */}
          <div className="bg-[#11171D] border border-slate-800 rounded-lg p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-white">
                Risk Management · 5 Filter Terdokumentasi
              </h4>
              <span className="text-[11px] font-mono-tabular text-slate-400">
                {riskReport.hasBlockingRisk ? 'Ada Blokir Risiko -> NO BET' : 'Tidak ada blokir kritis'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {riskReport.riskFlags.map((rf) => (
                <div
                  key={rf.id}
                  className="bg-[#090D11] border border-slate-800/80 rounded px-3 py-2 flex flex-col gap-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-200">{rf.label}</span>
                    <span
                      className={`font-mono-tabular text-[11px] font-semibold ${
                        rf.severity === 'block'
                          ? 'text-red-400'
                          : rf.severity === 'warn'
                            ? 'text-amber-300'
                            : 'text-emerald-400'
                      }`}
                    >
                      {rf.severity === 'block' ? 'BLOCK' : rf.severity === 'warn' ? 'WARN' : 'PASS'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400">{rf.reason}</div>
                </div>
              ))}
            </div>

            {riskReport.candidates.length > 0 && (
              <div className="pt-2 border-t border-slate-800/80">
                <div className="text-xs font-medium text-slate-200 mb-2">
                  Market Translation (Dari Matriks Skor Dixon-Coles yang Sama)
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[11px] font-mono-tabular">
                    <thead>
                      <tr className="text-slate-500 border-b border-slate-800">
                        <th className="py-1.5 pr-2 font-medium font-sans">Market</th>
                        <th className="py-1.5 px-2 font-medium">Prob</th>
                        <th className="py-1.5 px-2 font-medium">Fair</th>
                        <th className="py-1.5 px-2 font-medium">Pasar</th>
                        <th className="py-1.5 px-2 font-medium">Value / EV</th>
                        <th className="py-1.5 pl-2 text-right font-sans">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {riskReport.candidates.map((cand) => {
                        const isSelected = cand.market === inputs.market;
                        return (
                          <tr
                            key={cand.market}
                            className={isSelected ? 'bg-[#D4AF37]/10' : ''}
                          >
                            <td className="py-1.5 pr-2 font-sans text-slate-200">
                              {cand.label}
                              {cand.line ? ` (${cand.line})` : ''}
                            </td>
                            <td className="py-1.5 px-2 text-slate-200">
                              {(cand.winProb * 100).toFixed(1)}%
                            </td>
                            <td className="py-1.5 px-2 text-[#D4AF37]">
                              @{cand.fairOdds?.toFixed(2) ?? '-'}
                            </td>
                            <td className="py-1.5 px-2 text-slate-300">
                              {cand.bookmakerOdds ? `@${cand.bookmakerOdds.toFixed(2)}` : '-'}
                            </td>
                            <td className="py-1.5 px-2">
                              {cand.expectedValue !== null ? (
                                <span
                                  className={
                                    cand.expectedValue >= 0
                                      ? 'text-emerald-400'
                                      : 'text-red-400'
                                  }
                                >
                                  {cand.expectedValue >= 0 ? '+' : ''}
                                  {(cand.expectedValue * 100).toFixed(1)}%
                                </span>
                              ) : (
                                <span className="text-slate-500">-</span>
                              )}
                            </td>
                            <td className="py-1.5 pl-2 text-right font-sans">
                              {isSelected ? (
                                <span className="text-[#D4AF37] font-medium">Aktif</span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    applyCandidateMarket(
                                      cand.market,
                                      cand.line,
                                      cand.bookmakerOdds
                                    )
                                  }
                                  className="text-slate-300 hover:text-[#D4AF37] transition-colors"
                                >
                                  Pilih
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="text-[11px] text-slate-500 mt-2">
                  First Half: <span className="text-amber-300">Unavailable</span> — {riskReport.firstHalfStatus.note}
                </div>
              </div>
            )}
          </div>

          {/* 3. Ringkasan 7 Lapis Rapi (1 Baris per Lapis) */}
          <div className="bg-[#11171D] border border-slate-800 rounded-lg divide-y divide-slate-800/80">
            <div className="px-4 py-2.5 text-xs font-semibold text-slate-300">
              Ringkasan Pemeriksaan Lapis 1 – 7
            </div>
            {result.lapisChecks.map((lc) => (
              <div
                key={lc.lapis}
                className="px-4 py-2.5 flex items-start justify-between gap-3 text-xs"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {lc.status === 'hijau' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  ) : lc.status === 'merah' ? (
                    <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-medium text-slate-100">
                      Lapis {lc.lapis} · {lc.title}
                    </div>
                    <div className="text-slate-400 mt-0.5">{lc.summary}</div>
                  </div>
                </div>
                <span
                  className={`font-mono-tabular text-[11px] font-semibold shrink-0 ${
                    lc.status === 'hijau'
                      ? 'text-emerald-400'
                      : lc.status === 'merah'
                        ? 'text-red-400'
                        : 'text-amber-400'
                  }`}
                >
                  {lc.status === 'hijau' ? 'AMAN' : lc.status === 'merah' ? 'MERAH' : 'KUNING'}
                </span>
              </div>
            ))}
          </div>

          {/* 3. Cek Cepat Lineup 1 Jam Sebelum KO (Lapis 5) */}
          <div className="bg-[#11171D] border border-slate-800 rounded-lg p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-white">
                Cek Lineup &amp; Pemain OUT (Lapis 5)
              </h4>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-mono-tabular text-slate-400 mr-1">
                  Selisih OUT: {result.selisihOut >= 0 ? '+' : ''}
                  {result.selisihOut.toFixed(2)}
                </span>
                <button
                  type="button"
                  disabled={loadingIntel}
                  onClick={handleLoadFixtureIntel}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded bg-[#D4AF37] hover:bg-[#E0BE4A] text-[#090D11] disabled:opacity-50 transition-colors"
                >
                  {loadingIntel ? (
                    <RefreshCw className="w-3 h-3 animate-spin" />
                  ) : (
                    <Users className="w-3 h-3" />
                  )}
                  {loadingIntel ? 'Menarik Intel...' : 'Tarik Lineup, Cedera & Stats H-1j'}
                </button>
                {(match.homeTeamId || match.awayTeamId) && (
                  <button
                    type="button"
                    disabled={loadingSquads}
                    onClick={handleLoadSquads}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-50 transition-colors"
                  >
                    {loadingSquads ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : (
                      <Users className="w-3 h-3" />
                    )}
                    {loadingSquads ? 'Memuat Skuad...' : 'Tarik Skuad Asli Tim'}
                  </button>
                )}
              </div>
            </div>

            {intelError && <p className="text-xs text-amber-400">{intelError}</p>}
            {squadError && <p className="text-xs text-amber-400">{squadError}</p>}

            {intel && (
              <div className="bg-[#090D11] border border-slate-800 rounded p-3 flex flex-col gap-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-emerald-300">
                    {intel.sourcesUsed && intel.sourcesUsed.length > 0
                      ? `Data Resmi (${intel.sourcesUsed.join(' + ')})`
                      : 'Data Resmi Worker Intel'}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {intel.lineupAvailable ? 'Starting XI Rilis' : 'Menunggu Starting XI (biasanya H-1j)'} ·{' '}
                    {intel.injuries.length} Cedera/Absen
                    {intel.hasXgData === false ? ' · xG kosong (pakai Goals M1/M2)' : ''}
                  </span>
                </div>
                {intel.injuries.length > 0 && (
                  <div className="text-[11px] text-red-300">
                    Pemain Absen: {intel.injuries.map((i) => `${i.playerName} (${i.teamName}: ${i.reason})`).join(', ')}
                  </div>
                )}
                {(intel.homeLineup || intel.awayLineup) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[11px]">
                    {intel.homeLineup && (
                      <div className="bg-[#11171D] border border-slate-800/80 rounded p-2">
                        <div className="font-medium text-white mb-1">
                          {intel.homeLineup.teamName} ({intel.homeLineup.formation})
                        </div>
                        <div className="text-slate-400 leading-relaxed">
                          {intel.homeLineup.starters.map((p) => p.name).join(', ')}
                        </div>
                      </div>
                    )}
                    {intel.awayLineup && (
                      <div className="bg-[#11171D] border border-slate-800/80 rounded p-2">
                        <div className="font-medium text-white mb-1">
                          {intel.awayLineup.teamName} ({intel.awayLineup.formation})
                        </div>
                        <div className="text-slate-400 leading-relaxed">
                          {intel.awayLineup.starters.map((p) => p.name).join(', ')}
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {inputs.cornerKartuNote && (
                  <div className="text-[11px] text-slate-300">
                    Lapis 8 Stats: {inputs.cornerKartuNote}
                    {inputs.xgDiff ? ` · xG diff ${inputs.xgDiff}` : ''}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-3 text-xs text-slate-200">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={inputs.lineupChecked1Jam}
                  onChange={(e) => setField('lineupChecked1Jam', e.target.checked)}
                  className="accent-[#D4AF37]"
                />
                <span>Lineup sudah dicek (1j sebelum KO)</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={inputs.rotasi4Plus}
                  onChange={(e) => setField('rotasi4Plus', e.target.checked)}
                  className="accent-[#D4AF37]"
                />
                <span>Rotasi 4+ pemain</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={inputs.anomaliTurun020}
                  onChange={(e) => setField('anomaliTurun020', e.target.checked)}
                  className="accent-[#D4AF37]"
                />
                <span>Anomali odds turun ≥ 0.20</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {(['outHome', 'outAway'] as const).map((side) => (
                <div key={side} className="bg-[#090D11] border border-slate-800/80 rounded p-2.5">
                  <div className="text-xs font-medium text-slate-300 mb-2 truncate">
                    {side === 'outHome' ? `${match.home} OUT` : `${match.away} OUT`}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    {OUT_ROLE_ITEMS.map((role) => (
                      <label
                        key={role.key}
                        className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={inputs[side][role.key]}
                          onChange={() => toggleOutRole(side, role.key)}
                          className="accent-[#D4AF37]"
                        />
                        <span className="truncate">
                          {role.label} ({role.weight})
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {(homeSquad || awaySquad) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {(
                  [
                    { side: 'home' as const, label: match.home, info: homeSquad, selected: inputs.selectedOutPlayersHome || [] },
                    { side: 'away' as const, label: match.away, info: awaySquad, selected: inputs.selectedOutPlayersAway || [] },
                  ]
                ).map((blk) => (
                  <div key={blk.side} className="bg-[#090D11] border border-slate-800/80 rounded p-2.5">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-xs font-medium text-slate-200 truncate">
                        Skuad {blk.label}
                      </span>
                      <span className="text-[11px] font-mono-tabular text-amber-400">
                        {blk.selected.length} OUT
                      </span>
                    </div>
                    {!blk.info || blk.info.squad.length === 0 ? (
                      <p className="text-[11px] text-slate-500">Daftar pemain tidak tersedia.</p>
                    ) : (
                      <div className="max-h-40 overflow-y-auto divide-y divide-slate-800/60 pr-1">
                        {blk.info.squad.map((p) => {
                          const isOut = blk.selected.includes(p.name);
                          return (
                            <label
                              key={p.id || p.name}
                              className="py-1 flex items-center justify-between gap-2 text-[11px] cursor-pointer hover:text-white"
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={isOut}
                                  onChange={() => toggleRealPlayerOut(blk.side, p)}
                                  className="accent-[#D4AF37]"
                                />
                                <span className={`truncate ${isOut ? 'text-red-400 font-medium' : 'text-slate-300'}`}>
                                  {p.name}
                                </span>
                              </span>
                              <span className="text-[10px] text-slate-500 shrink-0">
                                {p.position.replace('Central ', '').replace('Centre-', '')}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 4. Market Pilihan & Alasan */}
          <div className="bg-[#11171D] border border-slate-800 rounded-lg p-4 flex flex-col gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Market Pilihan</label>
                <select
                  value={inputs.market}
                  onChange={(e) => setField('market', e.target.value as MarketChoice)}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#090D11] border border-slate-800 rounded text-slate-100"
                >
                  {MARKET_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {getMarketLabel(opt)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Line / Pur (+/-)</label>
                <input
                  type="text"
                  value={inputs.marketLine}
                  onChange={(e) => setField('marketLine', e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-[#090D11] border border-slate-800 rounded text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Odds Desimal</label>
                <input
                  type="number"
                  step="0.01"
                  min="1.01"
                  value={inputs.decimalOdds}
                  onChange={(e) => setField('decimalOdds', Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-[#090D11] border border-slate-800 rounded text-slate-100"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] text-slate-400">Alasan 1 Kalimat</label>
                {alasanEditedManually && (
                  <button
                    type="button"
                    onClick={() => setAlasanEditedManually(false)}
                    className="text-[11px] text-[#D4AF37] hover:underline"
                  >
                    Pakai Alasan Otomatis
                  </button>
                )}
              </div>
              <textarea
                rows={2}
                value={effectiveAlasan}
                onChange={(e) => {
                  setAlasanEditedManually(true);
                  setCustomAlasan(e.target.value);
                }}
                className="w-full px-3 py-2 text-xs bg-[#090D11] border border-slate-800 rounded text-slate-100"
              />
              {validationError && (
                <p className="text-xs text-red-400 mt-1">{validationError}</p>
              )}
            </div>
          </div>

          {/* 5. Edit Angka Manual (Terlipat Rapi) */}
          <div className="bg-[#11171D] border border-slate-800 rounded-lg overflow-hidden">
            <button
              type="button"
              onClick={() => setShowManualNumbers((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between text-xs font-medium text-slate-300 hover:bg-slate-800/30 transition-colors"
            >
              <span>Ubah Angka Bursa &amp; Statistik 5 Laga Secara Manual</span>
              {showManualNumbers ? (
                <ChevronUp className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              )}
            </button>

            {showManualNumbers && (
              <div className="p-4 pt-2 border-t border-slate-800 flex flex-col gap-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">AH Awal</label>
                    <input
                      type="text"
                      value={inputs.ahAwal}
                      onChange={(e) => setField('ahAwal', e.target.value)}
                      className="w-full px-2 py-1 font-mono-tabular bg-[#090D11] border border-slate-800 rounded text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">AH Kunci</label>
                    <input
                      type="text"
                      value={inputs.ahKunci}
                      onChange={(e) => setField('ahKunci', e.target.value)}
                      className="w-full px-2 py-1 font-mono-tabular bg-[#090D11] border border-slate-800 rounded text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Odds Kunci</label>
                    <input
                      type="text"
                      value={inputs.oddsKunci}
                      onChange={(e) => setField('oddsKunci', e.target.value)}
                      className="w-full px-2 py-1 font-mono-tabular bg-[#090D11] border border-slate-800 rounded text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Odds Tutup</label>
                    <input
                      type="text"
                      value={inputs.oddsTutup}
                      onChange={(e) => setField('oddsTutup', e.target.value)}
                      className="w-full px-2 py-1 font-mono-tabular bg-[#090D11] border border-slate-800 rounded text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">1X2 Draw (X)</label>
                    <input
                      type="text"
                      value={inputs.oddsDraw1x2}
                      onChange={(e) => setField('oddsDraw1x2', e.target.value)}
                      className="w-full px-2 py-1 font-mono-tabular bg-[#090D11] border border-slate-800 rounded text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Home Streak (H)</label>
                    <input
                      type="number"
                      min="0"
                      max="5"
                      value={inputs.homeStreakWins ?? ''}
                      onChange={(e) =>
                        setField('homeStreakWins', e.target.value === '' ? null : Number(e.target.value))
                      }
                      className="w-full px-2 py-1 font-mono-tabular bg-[#090D11] border border-slate-800 rounded text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Away Tanpa Menang (A)</label>
                    <input
                      type="number"
                      min="0"
                      max="5"
                      value={inputs.awayNoWinStreak ?? ''}
                      onChange={(e) =>
                        setField('awayNoWinStreak', e.target.value === '' ? null : Number(e.target.value))
                      }
                      className="w-full px-2 py-1 font-mono-tabular bg-[#090D11] border border-slate-800 rounded text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">X Bursa</label>
                    <select
                      value={inputs.xBursaManual}
                      onChange={(e) => setField('xBursaManual', e.target.value as XBursaType)}
                      className="w-full px-2 py-1 bg-[#090D11] border border-slate-800 rounded text-slate-100"
                    >
                      <option value="belum">Auto</option>
                      <option value="ngepur">Ngepur (+2)</option>
                      <option value="nahan">Nahan (0)</option>
                      <option value="jebak">Jebak (-2)</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {(['homeLast5', 'awayLast5'] as const).map((side) => (
                    <div key={side} className="bg-[#090D11] border border-slate-800 rounded p-2.5">
                      <div className="font-medium text-slate-300 mb-1.5">
                        {side === 'homeLast5' ? `${match.home} (5 Laga)` : `${match.away} (5 Laga)`}
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        <div>
                          <label className="block text-[10px] text-slate-500">W</label>
                          <input
                            type="number"
                            value={inputs[side].wins ?? ''}
                            onChange={(e) => setTeam5(side, 'wins', e.target.value)}
                            className="w-full px-1.5 py-1 font-mono-tabular bg-[#11171D] border border-slate-800 rounded text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500">D</label>
                          <input
                            type="number"
                            value={inputs[side].draws ?? ''}
                            onChange={(e) => setTeam5(side, 'draws', e.target.value)}
                            className="w-full px-1.5 py-1 font-mono-tabular bg-[#11171D] border border-slate-800 rounded text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500">GF</label>
                          <input
                            type="number"
                            value={inputs[side].goalsFor ?? ''}
                            onChange={(e) => setTeam5(side, 'goalsFor', e.target.value)}
                            className="w-full px-1.5 py-1 font-mono-tabular bg-[#11171D] border border-slate-800 rounded text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500">GA</label>
                          <input
                            type="number"
                            value={inputs[side].goalsAgainst ?? ''}
                            onChange={(e) => setTeam5(side, 'goalsAgainst', e.target.value)}
                            className="w-full px-1.5 py-1 font-mono-tabular bg-[#11171D] border border-slate-800 rounded text-slate-100"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Drawer Footer */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-[#0D1218] flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={handleClosePanel}
            className="px-3.5 py-2 text-xs font-medium rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
          >
            Tutup
          </button>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => handleAction('pick')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 transition-colors whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              Simpan Pick
            </button>
            <button
              type="button"
              onClick={() => handleAction('parlay')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#D4AF37] hover:bg-[#E0BE4A] text-[#090D11] transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Masuk Parlay
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
};
