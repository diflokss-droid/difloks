import type { MarketChoice, MatchItem, XBursaType } from '../types/bola';

export interface RoleOutFlags {
  gkUtama: boolean;
  bekTengahPilar: boolean;
  bekSayapUtama: boolean;
  gelandangKunci: boolean;
  strikerTopSkor: boolean;
  wingerUtama: boolean;
  cadanganCount: number;
}

export interface TeamLast5Input {
  wins: number | null;
  draws: number | null;
  losses: number | null;
  goalsFor: number | null;
  goalsAgainst: number | null;
  conceded3PlusMatches: number;
  matchesCount?: number | null;
}

export interface AngineFormulaInputs {
  // Lapis 1 - Handicap & X
  ahAwal: string;
  ahKunci: string;
  oddsHomeAwal: string;
  oddsHomeTutup: string;
  oddsDraw1x2: string;
  oddsAway1x2: string;
  ouLine: string;
  ouTrend: 'naik' | 'stabil' | 'turun' | 'unknown';
  xBursaManual: XBursaType;

  // Lapis 2 - Kekuatan, Klasemen, Motivasi & Home/Away Streak
  homeStreakWins: number | null; // H: 0..5
  awayNoWinStreak: number | null; // A: 0..5
  homeStyle: 'tajam' | 'tumpul' | 'unknown';
  homeRank?: number | null;
  awayRank?: number | null;
  homePoints?: number | null;
  awayPoints?: number | null;
  homeGD?: number | null;
  awayGD?: number | null;
  motivasiTier?: 'kejar_juara' | 'zona_eropa' | 'hindari_degradasi' | 'aman_santai' | 'unknown';
  motivasiNote: string;

  // Lapis 3 - Form, H2H, xG, Jadwal
  homeLast5: TeamLast5Input;
  awayLast5: TeamLast5Input;
  xgDiff: string; // Home xG - Away xG
  h2hNote: string;
  jadwalPadat: boolean;

  // Lapis 5 - Lineup & Bobot OUT
  lineupChecked1Jam: boolean;
  rotasi4Plus: boolean;
  bekAtauGkDebut: boolean;
  outHome: RoleOutFlags;
  outAway: RoleOutFlags;
  selectedOutPlayersHome?: string[];
  selectedOutPlayersAway?: string[];
  lineupNote: string;

  // Lapis 6 - Pompa & Anomali
  oddsKunci: string;
  oddsTutup: string;
  anomaliTurun020: boolean;
  pompaNote: string;

  // Lapis 4 & 7 - Attack/Defense & O/U
  tengahWingerTajam: boolean;
  bttsOnFire: boolean;
  kamarGol: string;

  // Lapis 8 & 9 - Opsional & Cek +/-
  cornerKartuNote: string;
  market: MarketChoice;
  marketLine: string;
  decimalOdds: number;
}

export type AngineBand = 'STRONG' | 'MEDIUM' | 'SKIP' | 'LAWAN';
export type AngineDecision = 'GAS' | 'GANTI' | 'SKIP' | 'NO BET';
export type LapisStatus = 'hijau' | 'kuning' | 'merah';

export interface LapisCheckItem {
  lapis: number;
  title: string;
  status: LapisStatus;
  summary: string;
}

export interface AngineCalculationResult {
  skorAngine: number;
  band: AngineBand;
  decision: AngineDecision;
  gantiSuggestion: string;
  recommendedMarket: MarketChoice;
  predictedScore: string;
  alasan1Kalimat: string;

  // Breakdown numbers
  xBursaDetected: XBursaType;
  xNormalRangeLabel: string;
  xBursaScore: number;
  homeStreakScore: number;
  momentumHome: number | null;
  momentumAway: number | null;
  momentumDiff: number | null;
  momentumScore: number;
  proyeksiGol: number | null;
  ouRecommendation: 'OVER KUAT' | 'UNDER KUAT' | 'SKIP O/U';
  totalOutHome: number;
  totalOutAway: number;
  selisihOut: number;
  pompaPct: number | null;
  ahShift: number | null;
  pompaScore: number;

  lapisChecks: LapisCheckItem[];
  unknownCount: number;
  redFlags: string[];
}

export function createEmptyOutFlags(): RoleOutFlags {
  return {
    gkUtama: false,
    bekTengahPilar: false,
    bekSayapUtama: false,
    gelandangKunci: false,
    strikerTopSkor: false,
    wingerUtama: false,
    cadanganCount: 0,
  };
}

export function createDefaultFormulaInputs(match: MatchItem): AngineFormulaInputs {
  const odds = match.odds;
  const ahStr = odds?.ahLine != null ? String(odds.ahLine) : '';
  const defaultOdds = odds?.ahHomeOdds || odds?.home1x2 || odds?.overOdds || 1.9;

  return {
    ahAwal: ahStr,
    ahKunci: ahStr,
    oddsHomeAwal: odds?.home1x2 ? String(odds.home1x2) : '',
    oddsHomeTutup: odds?.home1x2 ? String(odds.home1x2) : '',
    oddsDraw1x2: odds?.draw1x2 ? String(odds.draw1x2) : '',
    oddsAway1x2: odds?.away1x2 ? String(odds.away1x2) : '',
    ouLine: odds?.ouLine != null ? String(odds.ouLine) : '',
    ouTrend: 'unknown',
    xBursaManual: 'belum',

    homeStreakWins: null,
    awayNoWinStreak: null,
    homeStyle: 'unknown',
    homeRank: match.homeStanding?.position ?? null,
    awayRank: match.awayStanding?.position ?? null,
    homePoints: match.homeStanding?.points ?? null,
    awayPoints: match.awayStanding?.points ?? null,
    homeGD: match.homeStanding?.goalDifference ?? null,
    awayGD: match.awayStanding?.goalDifference ?? null,
    motivasiTier: 'unknown',
    motivasiNote: '',

    homeLast5: {
      wins: null,
      draws: null,
      losses: null,
      goalsFor: null,
      goalsAgainst: null,
      conceded3PlusMatches: 0,
    },
    awayLast5: {
      wins: null,
      draws: null,
      losses: null,
      goalsFor: null,
      goalsAgainst: null,
      conceded3PlusMatches: 0,
    },
    xgDiff: '',
    h2hNote: '',
    jadwalPadat: false,

    lineupChecked1Jam: false,
    rotasi4Plus: false,
    bekAtauGkDebut: false,
    outHome: createEmptyOutFlags(),
    outAway: createEmptyOutFlags(),
    selectedOutPlayersHome: [],
    selectedOutPlayersAway: [],
    lineupNote: '',

    oddsKunci: odds?.ahHomeOdds ? String(odds.ahHomeOdds) : odds?.home1x2 ? String(odds.home1x2) : '',
    oddsTutup: odds?.ahHomeOdds ? String(odds.ahHomeOdds) : odds?.home1x2 ? String(odds.home1x2) : '',
    anomaliTurun020: false,
    pompaNote: '',

    tengahWingerTajam: false,
    bttsOnFire: false,
    kamarGol: '',

    cornerKartuNote: '',
    market: odds?.ahHomeOdds ? 'AH_HOME' : '1X2_HOME',
    marketLine: ahStr,
    decimalOdds: Number(defaultOdds.toFixed(2)),
  };
}

export function calculateRoleOutWeight(flags: RoleOutFlags): number {
  let total = 0;
  if (flags.gkUtama) total -= 2.0;
  if (flags.bekTengahPilar) total -= 1.5;
  if (flags.bekSayapUtama) total -= 1.0;
  if (flags.gelandangKunci) total -= 1.5;
  if (flags.strikerTopSkor) total -= 2.0;
  if (flags.wingerUtama) total -= 1.0;
  if (flags.cadanganCount > 0) total -= flags.cadanganCount * 0.25;
  return Number(total.toFixed(2));
}

function getNormalDrawRange(absAh: number): { min: number; max: number; label: string } {
  if (absAh <= 0.3) return { min: 3.0, max: 3.2, label: '3.00–3.20 (AH 0.25)' };
  if (absAh <= 0.6) return { min: 3.3, max: 3.5, label: '3.30–3.50 (AH 0.50)' };
  if (absAh <= 0.85) return { min: 3.6, max: 3.8, label: '3.60–3.80 (AH 0.75)' };
  if (absAh <= 1.25) return { min: 3.9, max: 4.1, label: '3.90–4.10 (AH 1.00)' };
  return { min: 5.0, max: 99, label: '5.00+ (AH 1.50+)' };
}

function toNum(v: string): number | null {
  if (!v || !v.trim()) return null;
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function calcMomentum(t: TeamLast5Input): number | null {
  if (t.wins === null || t.draws === null) return null;
  return t.wins * 3 + t.draws * 1 - (t.conceded3PlusMatches || 0) * 1;
}

export function calculateAngineKesatuan(
  match: MatchItem,
  inputs: AngineFormulaInputs
): AngineCalculationResult {
  const redFlags: string[] = [];
  const lapisChecks: LapisCheckItem[] = [];
  let unknownCount = 0;

  // --- LAPIS 1: Handicap vs X & Ngepur ---
  const ahAwal = toNum(inputs.ahAwal);
  const ahKunci = toNum(inputs.ahKunci);
  const draw1x2 = toNum(inputs.oddsDraw1x2);
  const homeAwal = toNum(inputs.oddsHomeAwal);
  const homeTutup = toNum(inputs.oddsHomeTutup);
  const away1x2 = toNum(inputs.oddsAway1x2);

  let xBursaDetected: XBursaType = inputs.xBursaManual;
  let xNormalRangeLabel = 'Data AH/X belum lengkap';
  let lapis1Status: LapisStatus = 'kuning';
  let lapis1Summary = 'Odds AH / X belum lengkap (Kuning).';

  const refAh = ahKunci ?? ahAwal;
  if (refAh !== null && draw1x2 !== null) {
    const absAh = Math.abs(refAh);
    const norm = getNormalDrawRange(absAh);
    xNormalRangeLabel = norm.label;

    const ahTightened = ahAwal !== null && ahKunci !== null && Math.abs(ahKunci) > Math.abs(ahAwal);
    const homeOddsDropped = homeAwal !== null && homeTutup !== null && homeTutup < homeAwal;
    const ouNotDroppedDrastically = inputs.ouTrend !== 'turun';

    if (draw1x2 > norm.max || (ahTightened && homeOddsDropped && ouNotDroppedDrastically)) {
      if (xBursaDetected === 'belum') xBursaDetected = 'ngepur';
      lapis1Status = 'hijau';
      lapis1Summary = `X ${draw1x2.toFixed(2)} di atas normal ${norm.label}${ahTightened ? ' + AH ngepur' : ''}.`;
    } else if (draw1x2 >= norm.min && draw1x2 <= norm.max) {
      if (xBursaDetected === 'belum') xBursaDetected = 'nahan';
      lapis1Status = 'hijau';
      lapis1Summary = `X ${draw1x2.toFixed(2)} pas rentang normal ${norm.label}.`;
    } else {
      if (xBursaDetected === 'belum') xBursaDetected = 'jebak';
      lapis1Status = 'merah';
      lapis1Summary = `X ${draw1x2.toFixed(2)} di bawah normal (${norm.label}) — bandar takut draw.`;
      redFlags.push('Lapis 1: X di bawah normal (rawan draw/jebak)');
    }

    if (away1x2 !== null && away1x2 >= 3.0 && refAh < 0 && Math.abs(refAh) >= 0.75) {
      lapis1Summary += ` Waspada Away @${away1x2.toFixed(2)} (cek potensi +AH).`;
    }
  } else {
    unknownCount += 1;
  }

  if (inputs.xBursaManual === 'jebak') {
    xBursaDetected = 'jebak';
    lapis1Status = 'merah';
    if (!redFlags.some((r) => r.startsWith('Lapis 1'))) {
      redFlags.push('Lapis 1: Ditandai Jebak');
    }
  } else if (inputs.xBursaManual !== 'belum') {
    xBursaDetected = inputs.xBursaManual;
  }

  const xBursaScore =
    xBursaDetected === 'ngepur' ? 2 : xBursaDetected === 'jebak' ? -2 : 0;

  lapisChecks.push({
    lapis: 1,
    title: 'Handicap vs X',
    status: lapis1Status,
    summary: lapis1Summary,
  });

  // --- LAPIS 2: Kekuatan Dasar, Klasemen, Motivasi + Home Streak (H & A) ---
  let homeStreakScore = 0;
  let lapis2Status: LapisStatus = 'kuning';
  let lapis2Summary = 'Home Streak (H) & Away Tanpa Menang (A) belum diisi.';

  const rankLabel =
    inputs.homeRank != null && inputs.awayRank != null
      ? `Klasemen #${inputs.homeRank} (${inputs.homePoints ?? '-'}p) vs #${inputs.awayRank} (${inputs.awayPoints ?? '-'}p). `
      : '';
  const motivasiSuffix = inputs.motivasiNote ? ` ${inputs.motivasiNote}.` : '';

  if (inputs.homeStreakWins !== null) {
    const h = inputs.homeStreakWins;
    const a = inputs.awayNoWinStreak ?? 0;
    if (h >= 3) homeStreakScore = 2;
    else if (h === 2) homeStreakScore = 1;
    else homeStreakScore = h === 0 ? -1 : 0;

    if (inputs.homeStyle === 'tumpul') {
      homeStreakScore = Math.max(-1, homeStreakScore - 1);
      lapis2Status = 'merah';
      lapis2Summary = `${rankLabel}H=${h} kandang tumpul (${homeStreakScore >= 0 ? '+' : ''}${homeStreakScore}). A=${a}.${motivasiSuffix}`;
      redFlags.push('Lapis 2: Home tumpul (rawan jebak home bias)');
    } else {
      const aBonus = a >= 3 ? ' (+1 Away dingin)' : '';
      lapis2Status = homeStreakScore >= 1 ? 'hijau' : 'kuning';
      lapis2Summary = `${rankLabel}H=${h} (${homeStreakScore >= 0 ? '+' : ''}${homeStreakScore}), A=${a}${aBonus}.${motivasiSuffix}`;
    }

    if (inputs.motivasiTier === 'aman_santai') {
      redFlags.push('Lapis 2: Motivasi rendah (tim posisi aman/santai)');
      if (lapis2Status === 'hijau') lapis2Status = 'kuning';
    }
  } else {
    unknownCount += 1;
    if (rankLabel) {
      lapis2Summary = `${rankLabel}Streak H/A belum diisi.${motivasiSuffix}`;
    }
  }

  lapisChecks.push({
    lapis: 2,
    title: 'Klasemen, Motivasi & Home Streak',
    status: lapis2Status,
    summary: lapis2Summary,
  });

  // --- LAPIS 3: Form + H2H + xG + Momentum ---
  const momentumHome = calcMomentum(inputs.homeLast5);
  const momentumAway = calcMomentum(inputs.awayLast5);
  const momentumDiff =
    momentumHome !== null && momentumAway !== null ? momentumHome - momentumAway : null;

  let momentumScore = 0;
  let lapis3Status: LapisStatus = 'kuning';
  let lapis3Summary = 'Form 5 match terakhir belum diisi.';

  if (momentumDiff !== null) {
    if (momentumDiff >= 5) {
      momentumScore = 3;
      lapis3Status = 'hijau';
      lapis3Summary = `Selisih Momentum +${momentumDiff} (Home jauh lebih on-fire, +3).`;
    } else if (momentumDiff >= 2) {
      momentumScore = 2;
      lapis3Status = 'hijau';
      lapis3Summary = `Selisih Momentum +${momentumDiff} (Home lebih stabil, +2).`;
    } else if (momentumDiff >= -1) {
      momentumScore = 0;
      lapis3Status = 'kuning';
      lapis3Summary = `Selisih Momentum ${momentumDiff >= 0 ? '+' : ''}${momentumDiff} (Imbang/hati-hati, 0).`;
    } else {
      momentumScore = -2;
      lapis3Status = 'merah';
      lapis3Summary = `Selisih Momentum ${momentumDiff} (Away lebih on-fire, -2).`;
      redFlags.push('Lapis 3: Momentum Away lebih unggul');
    }
  } else {
    unknownCount += 1;
  }

  if (inputs.xgDiff && inputs.xgDiff.trim()) {
    lapis3Summary += ` xG diff: ${inputs.xgDiff.trim()}.`;
  }

  if (inputs.jadwalPadat) {
    lapis3Status = 'merah';
    lapis3Summary += ' Jadwal padat / pasca Eropa (rawan rotasi & 0-0).';
    redFlags.push('Lapis 3: Jadwal padat / rawan rotasi');
  }

  lapisChecks.push({
    lapis: 3,
    title: 'Form & Momentum',
    status: lapis3Status,
    summary: lapis3Summary,
  });

  // --- LAPIS 4: Attack vs Defense (Proyeksi Gol) ---
  let proyeksiGol: number | null = null;
  let lapis4Status: LapisStatus = 'kuning';
  let lapis4Summary = 'Statistik gol 5 match belum diisi.';

  if (
    inputs.homeLast5.goalsFor !== null &&
    inputs.homeLast5.goalsAgainst !== null &&
    inputs.awayLast5.goalsFor !== null &&
    inputs.awayLast5.goalsAgainst !== null
  ) {
    const hCount = Math.max(1, Math.min(5, inputs.homeLast5.matchesCount ?? 5));
    const aCount = Math.max(1, Math.min(5, inputs.awayLast5.matchesCount ?? 5));
    const gfH = inputs.homeLast5.goalsFor / hCount;
    const gaH = inputs.homeLast5.goalsAgainst / hCount;
    const gfA = inputs.awayLast5.goalsFor / aCount;
    const gaA = inputs.awayLast5.goalsAgainst / aCount;
    proyeksiGol = Number((((gfH + gaA) / 2) + ((gfA + gaH) / 2)).toFixed(2));
    const partialSample = hCount < 5 || aCount < 5;
    lapis4Status = partialSample ? 'kuning' : 'hijau';
    lapis4Summary = `Proyeksi Gol ${proyeksiGol.toFixed(2)} (${
      proyeksiGol >= 3.0
        ? 'OVER kuat'
        : proyeksiGol <= 2.0
          ? 'UNDER kuat'
          : 'Netral (cek sayap/pompa)'
    })${partialSample ? ` · Sampel parsial H:${hCount}/5 A:${aCount}/5` : ''}.`;
  } else {
    unknownCount += 1;
  }

  lapisChecks.push({
    lapis: 4,
    title: 'Attack vs Defense',
    status: lapis4Status,
    summary: lapis4Summary,
  });

  // --- LAPIS 5: Lineup + Bobot OUT ---
  const totalOutHome = calculateRoleOutWeight(inputs.outHome);
  const totalOutAway = calculateRoleOutWeight(inputs.outAway);
  const selisihOut = Number((totalOutHome - totalOutAway).toFixed(2));

  let lapis5Status: LapisStatus = inputs.lineupChecked1Jam ? 'hijau' : 'kuning';
  let lapis5Summary = `OUT Home ${totalOutHome.toFixed(2)} vs Away ${totalOutAway.toFixed(2)} (Selisih ${selisihOut >= 0 ? '+' : ''}${selisihOut.toFixed(2)}).`;

  if (!inputs.lineupChecked1Jam) {
    unknownCount += 1;
    lapis5Summary += ' Lineup 1 jam sebelum KO belum dicek.';
  }

  if (selisihOut <= -2.0) {
    lapis5Status = 'merah';
    redFlags.push(`Lapis 5: Home pincang (Selisih OUT ${selisihOut.toFixed(2)})`);
  }
  if (inputs.rotasi4Plus) {
    lapis5Status = 'merah';
    lapis5Summary += ' Rotasi 4+ pemain (rawan 0-0/draw).';
    redFlags.push('Lapis 5: Rotasi 4+ pemain');
  }
  if (inputs.bekAtauGkDebut) {
    lapis5Summary += ' Ada Bek/GK debut (defense rawan jebol).';
  }

  lapisChecks.push({
    lapis: 5,
    title: 'Lineup & Bobot OUT',
    status: lapis5Status,
    summary: lapis5Summary,
  });

  // --- LAPIS 6: Pompa % & Pergerakan AH ---
  const oddsKunci = toNum(inputs.oddsKunci);
  const oddsTutup = toNum(inputs.oddsTutup);
  let pompaPct: number | null = null;
  let ahShift: number | null = null;
  let pompaScore = 0;
  let lapis6Status: LapisStatus = 'kuning';
  let lapis6Summary = 'Odds Kunci vs Odds Tutup belum terisi.';

  if (ahAwal !== null && ahKunci !== null) {
    ahShift = Number(Math.abs(ahKunci - ahAwal).toFixed(2));
  }

  if (oddsKunci !== null && oddsTutup !== null && oddsKunci > 0) {
    pompaPct = Number((((oddsKunci - oddsTutup) / oddsKunci) * 100).toFixed(1));
    if (inputs.anomaliTurun020) {
      pompaScore = -1;
      lapis6Status = 'merah';
      lapis6Summary = `Anomali odds turun >= 0.20 tanpa berita lineup (Pompa ${pompaPct}%).`;
      redFlags.push('Lapis 6: Anomali turun 0.20 tanpa berita lineup');
    } else if ((ahShift !== null && ahShift >= 1.0) || pompaPct >= 8) {
      pompaScore = -1;
      lapis6Status = 'merah';
      lapis6Summary = `Pompa Kuat (${pompaPct > 0 ? '+' : ''}${pompaPct}%${ahShift !== null ? `, geser AH ${ahShift}` : ''}) — waspada jebak, pertimbangkan lawan.`;
      redFlags.push('Lapis 6: Pompa parah >= 1.00 / >= +8%');
    } else if (pompaPct >= 3) {
      pompaScore = 1;
      lapis6Status = 'hijau';
      lapis6Summary = `Pompa Ringan (+${pompaPct}%) — sinyal pendukung searah.`;
    } else if (pompaPct <= -8) {
      pompaScore = -1;
      lapis6Status = 'merah';
      lapis6Summary = `Pompa Negatif (${pompaPct}%) ke arah Away.`;
      redFlags.push('Lapis 6: Arus odds bergerak ke Away');
    } else {
      pompaScore = 0;
      lapis6Status = 'hijau';
      lapis6Summary = `Pergerakan stabil (${pompaPct > 0 ? '+' : ''}${pompaPct}%).`;
    }
  } else {
    unknownCount += 1;
  }

  lapisChecks.push({
    lapis: 6,
    title: 'Pompa % & Gerak Bursa',
    status: lapis6Status,
    summary: lapis6Summary,
  });

  // --- LAPIS 7: Over vs Win ---
  let ouRecommendation: 'OVER KUAT' | 'UNDER KUAT' | 'SKIP O/U' = 'SKIP O/U';
  if (
    proyeksiGol !== null &&
    (proyeksiGol >= 3.0 || (proyeksiGol >= 2.6 && (inputs.tengahWingerTajam || inputs.bttsOnFire || inputs.bekAtauGkDebut))) &&
    (inputs.ouTrend === 'naik' || inputs.bttsOnFire || proyeksiGol >= 3.0)
  ) {
    ouRecommendation = 'OVER KUAT';
  } else if (
    proyeksiGol !== null &&
    proyeksiGol <= 2.0 &&
    (inputs.outHome.strikerTopSkor || inputs.outAway.strikerTopSkor || inputs.rotasi4Plus)
  ) {
    ouRecommendation = 'UNDER KUAT';
  }

  lapisChecks.push({
    lapis: 7,
    title: 'Over vs Win',
    status: ouRecommendation === 'SKIP O/U' ? 'kuning' : 'hijau',
    summary:
      ouRecommendation === 'OVER KUAT'
        ? 'Sinyal OVER kuat (pertimbangkan Over daripada Win murni jika rawan draw).'
        : ouRecommendation === 'UNDER KUAT'
          ? 'Sinyal UNDER kuat (proyeksi gol rendah + striker kunci absen/rotasi).'
          : 'O/U belum memenuhi syarat ketat — fokus ke AH / Skip O/U.',
  });

  // --- LAPIS 10: Skor ANGINE KESATUAN ---
  const aBonus = inputs.awayNoWinStreak !== null && inputs.awayNoWinStreak >= 3 ? 1 : 0;
  const skorAngine = Number(
    (
      homeStreakScore +
      aBonus +
      selisihOut +
      momentumScore +
      xBursaScore +
      pompaScore
    ).toFixed(2)
  );

  let band: AngineBand = 'SKIP';
  if (skorAngine >= 5.0) band = 'STRONG';
  else if (skorAngine >= 2.0) band = 'MEDIUM';
  else if (skorAngine > -2.0) band = 'SKIP';
  else band = 'LAWAN';

  // Keputusan Akhir (Menangkan Lapis 5/6 jika bertabrakan dengan Skor ANGINE!)
  let decision: AngineDecision = 'SKIP';
  let gantiSuggestion = '';
  let recommendedMarket: MarketChoice = inputs.market;

  const hasSevereLapis5 = selisihOut <= -2.0 || inputs.rotasi4Plus;
  const hasAnomali = inputs.anomaliTurun020;

  if (hasAnomali) {
    decision = 'SKIP';
    gantiSuggestion = 'SKIP — Anomali odds turun >= 0.20 tanpa berita lineup.';
  } else if (hasSevereLapis5) {
    if (ouRecommendation === 'UNDER KUAT') {
      decision = 'GANTI';
      recommendedMarket = 'UNDER';
      gantiSuggestion = `GANTI ke UNDER ${inputs.ouLine || '2.5'} atau Away +AH (Lapis 5 Home pincang/rotasi).`;
    } else if (selisihOut <= -2.0 && skorAngine <= -1.0) {
      decision = 'GANTI';
      recommendedMarket = 'AH_AWAY';
      gantiSuggestion = `GANTI ke Away +AH (Lapis 5 Home pincang ${selisihOut.toFixed(2)}).`;
    } else {
      decision = 'SKIP';
      gantiSuggestion = 'SKIP — Menangkan Lapis 5 (Pemain kunci OUT / Rotasi 4+), jangan gas.';
    }
  } else if (band === 'STRONG' && redFlags.length === 0) {
    decision = 'GAS';
    if (ouRecommendation === 'OVER KUAT' && inputs.bttsOnFire) {
      recommendedMarket = 'OVER';
      gantiSuggestion = `GAS (Utamakan OVER ${inputs.ouLine || '2.5'} karena BTTS aktif).`;
    } else {
      gantiSuggestion = `GAS sesuai pilihan ${inputs.market} (${inputs.marketLine || '0'}).`;
    }
  } else if (band === 'STRONG' && redFlags.length > 0) {
    decision = 'GANTI';
    if (ouRecommendation === 'OVER KUAT') {
      recommendedMarket = 'OVER';
      gantiSuggestion = `GANTI ke opsi aman OVER ${inputs.ouLine || '2.5'} (ada ${redFlags.length} lapis merah).`;
    } else {
      recommendedMarket = 'AH_HOME';
      gantiSuggestion = `GANTI ke opsi lebih aman / turunkan handicap (${redFlags[0]}).`;
    }
  } else if (band === 'MEDIUM') {
    decision = 'GANTI';
    if (ouRecommendation === 'OVER KUAT') {
      recommendedMarket = 'OVER';
      gantiSuggestion = `GANTI ke OVER ${inputs.ouLine || '2.5'} (Skor ${skorAngine} MEDIUM).`;
    } else {
      gantiSuggestion = `GANTI ke opsi aman (+AH / kurangi pur) atau pantau lineup 1 jam sebelum KO.`;
    }
  } else if (band === 'LAWAN') {
    decision = 'GANTI';
    if (ouRecommendation === 'UNDER KUAT') {
      recommendedMarket = 'UNDER';
      gantiSuggestion = `LAWAN / GANTI ke UNDER ${inputs.ouLine || '2.5'} atau Away +AH (Skor ${skorAngine}).`;
    } else {
      recommendedMarket = 'AH_AWAY';
      gantiSuggestion = `LAWAN / GANTI ke Away +AH (Skor ANGINE ${skorAngine}).`;
    }
  } else {
    decision = 'SKIP';
    gantiSuggestion = `SKIP — Skor ANGINE ${skorAngine} berada di zona abu-abu (-1.9 s/d +1.9).`;
  }

  // Prediksi Skor Otomatis (hanya jika statistik 5 laga ada)
  let predictedScore = 'Belum ada (isi gol 5 laga)';
  if (proyeksiGol !== null) {
    const clampedTotal = Math.max(1, Math.min(5, Math.round(proyeksiGol)));
    let homeGoals = Math.floor(clampedTotal / 2);
    let awayGoals = clampedTotal - homeGoals;
    if (skorAngine >= 3.0) {
      homeGoals = Math.ceil(clampedTotal / 2);
      awayGoals = Math.max(0, clampedTotal - homeGoals);
      if (homeGoals === awayGoals && clampedTotal >= 2) {
        homeGoals += 1;
        awayGoals = Math.max(0, awayGoals - 1);
      }
    } else if (skorAngine <= -2.0) {
      awayGoals = Math.ceil(clampedTotal / 2);
      homeGoals = Math.max(0, clampedTotal - awayGoals);
      if (homeGoals === awayGoals && clampedTotal >= 2) {
        awayGoals += 1;
        homeGoals = Math.max(0, homeGoals - 1);
      }
    }
    predictedScore = `${homeGoals} - ${awayGoals}`;
  }

  const alasan1Kalimat =
    decision === 'GAS'
      ? `Skor ANGINE +${skorAngine} (${band}) dengan semua lapis mendukung, proyeksi ${proyeksiGol !== null ? `${proyeksiGol} gol` : 'stabil'}, dan tanpa pemain pilar pincang.`
      : decision === 'GANTI'
        ? `Skor ANGINE ${skorAngine >= 0 ? '+' : ''}${skorAngine} (${band}): ${gantiSuggestion}`
        : `SKIP ${match.home} vs ${match.away}: ${redFlags[0] || `Skor ANGINE ${skorAngine} belum layak dipaksa`}.`;

  return {
    skorAngine,
    band,
    decision,
    gantiSuggestion,
    recommendedMarket,
    predictedScore,
    alasan1Kalimat,
    xBursaDetected,
    xNormalRangeLabel,
    xBursaScore,
    homeStreakScore,
    momentumHome,
    momentumAway,
    momentumDiff,
    momentumScore,
    proyeksiGol,
    ouRecommendation,
    totalOutHome,
    totalOutAway,
    selisihOut,
    pompaPct,
    ahShift,
    pompaScore,
    lapisChecks,
    unknownCount,
    redFlags,
  };
}

export function formatAngineReport(
  match: MatchItem,
  inputs: AngineFormulaInputs,
  res: AngineCalculationResult
): string {
  const outPlayersInfo = [
    inputs.selectedOutPlayersHome?.length
      ? `${match.home} OUT: ${inputs.selectedOutPlayersHome.join(', ')}`
      : '',
    inputs.selectedOutPlayersAway?.length
      ? `${match.away} OUT: ${inputs.selectedOutPlayersAway.join(', ')}`
      : '',
  ]
    .filter(Boolean)
    .join(' | ');

  return [
    `Match: ${match.home} vs ${match.away}`,
    `Kompetisi / Jam: ${match.league} / ${match.date} ${match.kickoffTime || '-'} WIB`,
    `Odds 1X2: ${inputs.oddsHomeTutup || '-'} / ${inputs.oddsDraw1x2 || '-'} / ${inputs.oddsAway1x2 || '-'}`,
    `Handicap: Awal ${inputs.ahAwal || '-'} -> Kunci ${inputs.ahKunci || '-'}`,
    `Over/Under: ${inputs.ouLine || '-'} (Tren: ${inputs.ouTrend})`,
    `Lapis 1 - X Normal / Ngepur?: ${res.xBursaDetected.toUpperCase()} (${res.lapisChecks[0]?.summary || '-'})`,
    `Lapis 2 - Klasemen, Motivasi & Home Streak: ${res.lapisChecks[1]?.summary || '-'}`,
    `Lapis 3 - Form + Momentum: ${res.lapisChecks[2]?.summary || '-'}`,
    `Lapis 4 - Attack vs Defense + Proyeksi Gol: ${res.proyeksiGol !== null ? `${res.proyeksiGol} gol (${res.ouRecommendation})` : 'Data belum lengkap'}`,
    `Lapis 5 - Lineup / OUT: ${res.lapisChecks[4]?.summary || '-'}${outPlayersInfo ? ` [${outPlayersInfo}]` : ''}`,
    `Lapis 6 - Pompa: ${res.lapisChecks[5]?.summary || '-'}`,
    `Lapis 7 - Over vs Win: ${res.ouRecommendation}`,
    `Lapis 8 - Corner / Kartu: ${inputs.cornerKartuNote || 'Tidak diambil / data kosong'}`,
    `Lapis 9 - Cek + / -: ${inputs.market} (${inputs.marketLine || '0'}) @${inputs.decimalOdds.toFixed(2)}`,
    `Skor ANGINE: ${res.skorAngine >= 0 ? '+' : ''}${res.skorAngine} -> ${res.band}`,
    `Keputusan: ${res.decision}${res.decision === 'GANTI' ? ` -> ${res.gantiSuggestion}` : ''}`,
    `Prediksi skor: ${res.predictedScore}`,
    `Alasan 1 kalimat: ${res.alasan1Kalimat}`,
  ].join('\n');
}
