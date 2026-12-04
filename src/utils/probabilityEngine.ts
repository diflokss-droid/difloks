import {
  PROBABILITY_MODEL_VERSION,
  type MarketChoice,
  type MatchItem,
  type OddsLineSnapshot,
  type ProbabilityMarketEval,
  type ProbabilityModelOutput,
  type ProbabilityTriple,
} from '../types/bola';
import type { AngineFormulaInputs, TeamLast5Input } from './angineEngine';

const MAX_GOALS = 7;
const DIXON_COLES_RHO = -0.06;
const LEAGUE_AVG_GOALS_PER_TEAM = 1.32;
const HOME_ADVANTAGE_FACTOR = 1.08;
const AWAY_DISADVANTAGE_FACTOR = 0.93;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round4(val: number): number {
  return Number(val.toFixed(4));
}

function factorial(n: number): number {
  let res = 1;
  for (let i = 2; i <= n; i += 1) res *= i;
  return res;
}

function poissonPmf(lambda: number, k: number): number {
  return (Math.exp(-lambda) * Math.pow(lambda, k)) / factorial(k);
}

function dixonColesTau(i: number, j: number, lambdaH: number, lambdaA: number, rho: number): number {
  if (i === 0 && j === 0) return Math.max(0, 1 - lambdaH * lambdaA * rho);
  if (i === 1 && j === 0) return Math.max(0, 1 + lambdaA * rho);
  if (i === 0 && j === 1) return Math.max(0, 1 + lambdaH * rho);
  if (i === 1 && j === 1) return Math.max(0, 1 - rho);
  return 1;
}

function normalizeMatrix(matrix: number[][]): number[][] {
  let sum = 0;
  for (let i = 0; i <= MAX_GOALS; i += 1) {
    for (let j = 0; j <= MAX_GOALS; j += 1) {
      sum += matrix[i][j];
    }
  }
  if (sum <= 0) return matrix;
  return matrix.map((row) => row.map((v) => v / sum));
}

export function buildPoissonAndDixonColesMatrices(
  lambdaHome: number,
  lambdaAway: number,
  rho = DIXON_COLES_RHO
): {
  poissonMatrix: number[][];
  dcMatrix: number[][];
} {
  const rawPoisson: number[][] = [];
  for (let i = 0; i <= MAX_GOALS; i += 1) {
    const row: number[] = [];
    const ph = poissonPmf(lambdaHome, i);
    for (let j = 0; j <= MAX_GOALS; j += 1) {
      row.push(ph * poissonPmf(lambdaAway, j));
    }
    rawPoisson.push(row);
  }
  const poissonMatrix = normalizeMatrix(rawPoisson);

  const rawDc: number[][] = rawPoisson.map((row, i) =>
    row.map((val, j) => val * dixonColesTau(i, j, lambdaHome, lambdaAway, rho))
  );
  const dcMatrix = normalizeMatrix(rawDc);

  return { poissonMatrix, dcMatrix };
}

function matrixTo1x2(matrix: number[][]): ProbabilityTriple {
  let home = 0;
  let draw = 0;
  let away = 0;
  for (let i = 0; i <= MAX_GOALS; i += 1) {
    for (let j = 0; j <= MAX_GOALS; j += 1) {
      const p = matrix[i][j];
      if (i > j) home += p;
      else if (i === j) draw += p;
      else away += p;
    }
  }
  return {
    home: round4(home),
    draw: round4(draw),
    away: round4(away),
  };
}

function parseLineNum(rawLine: string | undefined, fallback: number): number {
  if (!rawLine || !rawLine.trim()) return fallback;
  const parsed = Number(rawLine.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function scoreCellSettlementWeights(
  market: MarketChoice,
  lineStr: string,
  homeGoals: number,
  awayGoals: number
): { winWeight: number; pushWeight: number; lossWeight: number } {
  const total = homeGoals + awayGoals;
  const diff = homeGoals - awayGoals;

  switch (market) {
    case '1X2_HOME':
      return diff > 0
        ? { winWeight: 1, pushWeight: 0, lossWeight: 0 }
        : { winWeight: 0, pushWeight: 0, lossWeight: 1 };
    case '1X2_DRAW':
      return diff === 0
        ? { winWeight: 1, pushWeight: 0, lossWeight: 0 }
        : { winWeight: 0, pushWeight: 0, lossWeight: 1 };
    case '1X2_AWAY':
      return diff < 0
        ? { winWeight: 1, pushWeight: 0, lossWeight: 0 }
        : { winWeight: 0, pushWeight: 0, lossWeight: 1 };
    case 'DC_1X':
      return diff >= 0
        ? { winWeight: 1, pushWeight: 0, lossWeight: 0 }
        : { winWeight: 0, pushWeight: 0, lossWeight: 1 };
    case 'DC_X2':
      return diff <= 0
        ? { winWeight: 1, pushWeight: 0, lossWeight: 0 }
        : { winWeight: 0, pushWeight: 0, lossWeight: 1 };
    case 'DC_12':
      return diff !== 0
        ? { winWeight: 1, pushWeight: 0, lossWeight: 0 }
        : { winWeight: 0, pushWeight: 0, lossWeight: 1 };
    case 'DNB_HOME':
      return diff > 0
        ? { winWeight: 1, pushWeight: 0, lossWeight: 0 }
        : diff === 0
          ? { winWeight: 0, pushWeight: 1, lossWeight: 0 }
          : { winWeight: 0, pushWeight: 0, lossWeight: 1 };
    case 'DNB_AWAY':
      return diff < 0
        ? { winWeight: 1, pushWeight: 0, lossWeight: 0 }
        : diff === 0
          ? { winWeight: 0, pushWeight: 1, lossWeight: 0 }
          : { winWeight: 0, pushWeight: 0, lossWeight: 1 };
    case 'BTTS_YES':
      return homeGoals > 0 && awayGoals > 0
        ? { winWeight: 1, pushWeight: 0, lossWeight: 0 }
        : { winWeight: 0, pushWeight: 0, lossWeight: 1 };
    case 'BTTS_NO':
      return homeGoals === 0 || awayGoals === 0
        ? { winWeight: 1, pushWeight: 0, lossWeight: 0 }
        : { winWeight: 0, pushWeight: 0, lossWeight: 1 };
    case 'TEAM_HOME_O15': {
      const line = parseLineNum(lineStr, 1.5);
      const delta = homeGoals - line;
      if (delta > 0.25) return { winWeight: 1, pushWeight: 0, lossWeight: 0 };
      if (Math.abs(delta - 0.25) < 0.001) return { winWeight: 0.5, pushWeight: 0.5, lossWeight: 0 };
      if (Math.abs(delta) < 0.001) return { winWeight: 0, pushWeight: 1, lossWeight: 0 };
      if (Math.abs(delta + 0.25) < 0.001) return { winWeight: 0, pushWeight: 0.5, lossWeight: 0.5 };
      return { winWeight: 0, pushWeight: 0, lossWeight: 1 };
    }
    case 'TEAM_AWAY_O15': {
      const line = parseLineNum(lineStr, 1.5);
      const delta = awayGoals - line;
      if (delta > 0.25) return { winWeight: 1, pushWeight: 0, lossWeight: 0 };
      if (Math.abs(delta - 0.25) < 0.001) return { winWeight: 0.5, pushWeight: 0.5, lossWeight: 0 };
      if (Math.abs(delta) < 0.001) return { winWeight: 0, pushWeight: 1, lossWeight: 0 };
      if (Math.abs(delta + 0.25) < 0.001) return { winWeight: 0, pushWeight: 0.5, lossWeight: 0.5 };
      return { winWeight: 0, pushWeight: 0, lossWeight: 1 };
    }
    case 'OVER':
    case 'UNDER': {
      const line = parseLineNum(lineStr, 2.5);
      const isOver = market === 'OVER';
      const delta = isOver ? total - line : line - total;
      if (delta > 0.25) return { winWeight: 1, pushWeight: 0, lossWeight: 0 };
      if (Math.abs(delta - 0.25) < 0.001) return { winWeight: 0.5, pushWeight: 0.5, lossWeight: 0 };
      if (Math.abs(delta) < 0.001) return { winWeight: 0, pushWeight: 1, lossWeight: 0 };
      if (Math.abs(delta + 0.25) < 0.001) return { winWeight: 0, pushWeight: 0.5, lossWeight: 0.5 };
      return { winWeight: 0, pushWeight: 0, lossWeight: 1 };
    }
    case 'AH_HOME':
    case 'AH_AWAY': {
      const line = parseLineNum(lineStr, 0);
      const margin = market === 'AH_HOME' ? diff + line : -diff + line;
      if (margin > 0.25) return { winWeight: 1, pushWeight: 0, lossWeight: 0 };
      if (Math.abs(margin - 0.25) < 0.001) return { winWeight: 0.5, pushWeight: 0.5, lossWeight: 0 };
      if (Math.abs(margin) < 0.001) return { winWeight: 0, pushWeight: 1, lossWeight: 0 };
      if (Math.abs(margin + 0.25) < 0.001) return { winWeight: 0, pushWeight: 0.5, lossWeight: 0.5 };
      return { winWeight: 0, pushWeight: 0, lossWeight: 1 };
    }
  }
}

function getDeviggedMarketProb(
  market: MarketChoice,
  odds: OddsLineSnapshot | null | undefined,
  decimalOdds: number
): { deviggedProb: number | null; method: string | null } {
  if (!odds) return { deviggedProb: null, method: null };

  if (
    (market === '1X2_HOME' || market === '1X2_DRAW' || market === '1X2_AWAY') &&
    odds.home1x2 &&
    odds.draw1x2 &&
    odds.away1x2 &&
    odds.home1x2 > 1 &&
    odds.draw1x2 > 1 &&
    odds.away1x2 > 1
  ) {
    const invH = 1 / odds.home1x2;
    const invD = 1 / odds.draw1x2;
    const invA = 1 / odds.away1x2;
    const sum = invH + invD + invA;
    const target = market === '1X2_HOME' ? invH : market === '1X2_DRAW' ? invD : invA;
    return {
      deviggedProb: round4(target / sum),
      method: 'proportional_3way_1x2',
    };
  }

  if (
    (market === 'AH_HOME' || market === 'AH_AWAY') &&
    odds.ahHomeOdds &&
    odds.ahAwayOdds &&
    odds.ahHomeOdds > 1 &&
    odds.ahAwayOdds > 1
  ) {
    const invH = 1 / odds.ahHomeOdds;
    const invA = 1 / odds.ahAwayOdds;
    const sum = invH + invA;
    return {
      deviggedProb: round4((market === 'AH_HOME' ? invH : invA) / sum),
      method: 'proportional_2way_ah',
    };
  }

  if (
    (market === 'OVER' || market === 'UNDER') &&
    odds.overOdds &&
    odds.underOdds &&
    odds.overOdds > 1 &&
    odds.underOdds > 1
  ) {
    const invO = 1 / odds.overOdds;
    const invU = 1 / odds.underOdds;
    const sum = invO + invU;
    return {
      deviggedProb: round4((market === 'OVER' ? invO : invU) / sum),
      method: 'proportional_2way_ou',
    };
  }

  if (Number.isFinite(decimalOdds) && decimalOdds > 1.01) {
    return { deviggedProb: null, method: null };
  }
  return { deviggedProb: null, method: null };
}

export function evaluateMarketOnMatrix(
  matrix: number[][],
  market: MarketChoice,
  line: string,
  decimalOdds: number,
  oddsSnapshot: OddsLineSnapshot | null | undefined,
  uncertaintyMargin: number
): ProbabilityMarketEval {
  let winProb = 0;
  let pushProb = 0;
  let lossProb = 0;

  for (let i = 0; i <= MAX_GOALS; i += 1) {
    for (let j = 0; j <= MAX_GOALS; j += 1) {
      const p = matrix[i][j];
      const w = scoreCellSettlementWeights(market, line, i, j);
      winProb += p * w.winWeight;
      pushProb += p * w.pushWeight;
      lossProb += p * w.lossWeight;
    }
  }

  const fairOdds =
    winProb > 0.005 ? Number((1 + lossProb / winProb).toFixed(2)) : null;

  const validOdds = Number.isFinite(decimalOdds) && decimalOdds > 1.01;
  const rawImpliedProb = validOdds ? round4(1 / decimalOdds) : null;
  const { deviggedProb, method } = getDeviggedMarketProb(market, oddsSnapshot, decimalOdds);

  const expectedValue = validOdds
    ? round4(winProb * (decimalOdds - 1) - lossProb)
    : null;

  const conditionalWin = winProb + lossProb > 0 ? winProb / (winProb + lossProb) : winProb;
  const probRangeLow = round4(clamp(conditionalWin - uncertaintyMargin, 0.01, 0.99));
  const probRangeHigh = round4(clamp(conditionalWin + uncertaintyMargin, 0.01, 0.99));

  return {
    market,
    line,
    winProb: round4(winProb),
    pushProb: round4(pushProb),
    lossProb: round4(lossProb),
    fairOdds,
    rawImpliedProb,
    deviggedMarketProb: deviggedProb,
    devigMethod: method,
    expectedValue,
    probRangeLow,
    probRangeHigh,
  };
}

function resolveTeamGoalRates(
  last5: TeamLast5Input | undefined,
  standing: MatchItem['homeStanding'],
  explicitSampleCount?: number
): {
  gfPerGame: number | null;
  gaPerGame: number | null;
  recentMatches: number;
  standingMatches: number;
} {
  const recentAvailable =
    last5 &&
    last5.goalsFor !== null &&
    last5.goalsAgainst !== null &&
    Number.isFinite(last5.goalsFor) &&
    Number.isFinite(last5.goalsAgainst);

  const recentMatches = recentAvailable
    ? Math.max(1, Math.min(5, explicitSampleCount ?? last5.matchesCount ?? 5))
    : 0;

  const recentGf = recentAvailable ? (last5!.goalsFor as number) / recentMatches : null;
  const recentGa = recentAvailable ? (last5!.goalsAgainst as number) / recentMatches : null;

  const standingAvailable =
    standing &&
    standing.playedGames > 0 &&
    Number.isFinite(standing.goalsFor) &&
    Number.isFinite(standing.goalsAgainst);
  const standingMatches = standingAvailable ? standing!.playedGames : 0;
  const seasonGf = standingAvailable ? standing!.goalsFor / standing!.playedGames : null;
  const seasonGa = standingAvailable ? standing!.goalsAgainst / standing!.playedGames : null;

  if (recentGf !== null && recentGa !== null && seasonGf !== null && seasonGa !== null && standingMatches >= 5) {
    // Empirical shrinkage: blend recent form (60%) with full season rate (40%)
    const wRecent = recentMatches >= 5 ? 0.6 : 0.45;
    return {
      gfPerGame: wRecent * recentGf + (1 - wRecent) * seasonGf,
      gaPerGame: wRecent * recentGa + (1 - wRecent) * seasonGa,
      recentMatches,
      standingMatches,
    };
  }

  if (recentGf !== null && recentGa !== null) {
    // Shrink partial samples (< 5 matches) toward league average prior
    const weight = Math.min(1, recentMatches / 5);
    return {
      gfPerGame: weight * recentGf + (1 - weight) * LEAGUE_AVG_GOALS_PER_TEAM,
      gaPerGame: weight * recentGa + (1 - weight) * LEAGUE_AVG_GOALS_PER_TEAM,
      recentMatches,
      standingMatches,
    };
  }

  if (seasonGf !== null && seasonGa !== null) {
    const weight = Math.min(1, standingMatches / 8);
    return {
      gfPerGame: weight * seasonGf + (1 - weight) * LEAGUE_AVG_GOALS_PER_TEAM,
      gaPerGame: weight * seasonGa + (1 - weight) * LEAGUE_AVG_GOALS_PER_TEAM,
      recentMatches,
      standingMatches,
    };
  }

  return {
    gfPerGame: null,
    gaPerGame: null,
    recentMatches: 0,
    standingMatches: 0,
  };
}

export function computeProbabilityModel(
  match: MatchItem,
  inputs?: AngineFormulaInputs,
  activeMarket?: { market: MarketChoice; line: string; decimalOdds: number }
): ProbabilityModelOutput {
  const computedAt = new Date().toISOString();
  const homeRates = resolveTeamGoalRates(
    inputs?.homeLast5,
    match.homeStanding,
    match.statsSampleSize?.homeLast5
  );
  const awayRates = resolveTeamGoalRates(
    inputs?.awayLast5,
    match.awayStanding,
    match.statsSampleSize?.awayLast5
  );

  const sampleSize = {
    homeMatches: homeRates.recentMatches,
    awayMatches: awayRates.recentMatches,
    homeStandingGames: homeRates.standingMatches,
    awayStandingGames: awayRates.standingMatches,
  };

  if (
    homeRates.gfPerGame === null ||
    homeRates.gaPerGame === null ||
    awayRates.gfPerGame === null ||
    awayRates.gaPerGame === null
  ) {
    return {
      modelVersion: PROBABILITY_MODEL_VERSION,
      computedAt,
      status: 'unavailable',
      unavailableReason:
        'Statistik gol historis (5 laga / klasemen) belum tersedia — probabilitas tidak dibuat-buat.',
      sampleQuality: 'none',
      sampleSize,
      lambdaHome: null,
      lambdaAway: null,
      dixonColesRho: DIXON_COLES_RHO,
      expectedTotalGoals: null,
      poisson1x2: null,
      probs1x2: null,
      doubleChance: null,
      dnb: null,
      totals: null,
      btts: null,
      topScores: [],
      fairOdds1x2: null,
      uncertaintyMargin: null,
      validationStatus: 'insufficient_sample',
      selectedMarketEval: null,
    };
  }

  const rawLambdaHome =
    ((homeRates.gfPerGame * awayRates.gaPerGame) / LEAGUE_AVG_GOALS_PER_TEAM) *
    HOME_ADVANTAGE_FACTOR;
  const rawLambdaAway =
    ((awayRates.gfPerGame * homeRates.gaPerGame) / LEAGUE_AVG_GOALS_PER_TEAM) *
    AWAY_DISADVANTAGE_FACTOR;

  const lambdaHome = Number(clamp(rawLambdaHome, 0.25, 4.2).toFixed(3));
  const lambdaAway = Number(clamp(rawLambdaAway, 0.25, 4.2).toFixed(3));

  const { poissonMatrix, dcMatrix } = buildPoissonAndDixonColesMatrices(
    lambdaHome,
    lambdaAway,
    DIXON_COLES_RHO
  );

  const poisson1x2 = matrixTo1x2(poissonMatrix);
  const probs1x2 = matrixTo1x2(dcMatrix);

  const doubleChance = {
    homeDraw: round4(probs1x2.home + probs1x2.draw),
    awayDraw: round4(probs1x2.away + probs1x2.draw),
    homeAway: round4(probs1x2.home + probs1x2.away),
  };

  const haSum = probs1x2.home + probs1x2.away;
  const dnb = {
    home: haSum > 0 ? round4(probs1x2.home / haSum) : 0.5,
    away: haSum > 0 ? round4(probs1x2.away / haSum) : 0.5,
  };

  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let bttsYes = 0;
  const scoreCells: { score: string; probability: number }[] = [];

  for (let i = 0; i <= MAX_GOALS; i += 1) {
    for (let j = 0; j <= MAX_GOALS; j += 1) {
      const p = dcMatrix[i][j];
      const tot = i + j;
      if (tot > 1.5) over15 += p;
      if (tot > 2.5) over25 += p;
      if (tot > 3.5) over35 += p;
      if (i > 0 && j > 0) bttsYes += p;
      scoreCells.push({ score: `${i}-${j}`, probability: round4(p) });
    }
  }

  scoreCells.sort((a, b) => b.probability - a.probability);
  const topScores = scoreCells.slice(0, 4);

  const hasFullRecent = homeRates.recentMatches >= 5 && awayRates.recentMatches >= 5;
  const hasStandings = homeRates.standingMatches >= 10 && awayRates.standingMatches >= 10;
  const minMatches = Math.min(
    Math.max(homeRates.recentMatches, homeRates.standingMatches),
    Math.max(awayRates.recentMatches, awayRates.standingMatches)
  );

  let sampleQuality: ProbabilityModelOutput['sampleQuality'] = 'sufficient';
  let uncertaintyMargin = hasFullRecent && hasStandings ? 0.045 : 0.07;

  if (minMatches < 2) {
    sampleQuality = 'thin';
    uncertaintyMargin = 0.14;
  } else if (!hasFullRecent && !hasStandings) {
    sampleQuality = 'partial';
    uncertaintyMargin = 0.105;
  }

  if (inputs && !inputs.lineupChecked1Jam) {
    uncertaintyMargin += 0.025;
  }
  uncertaintyMargin = Number(uncertaintyMargin.toFixed(3));

  const status: ProbabilityModelOutput['status'] =
    sampleQuality === 'sufficient' ? 'ready' : 'partial';

  const market = activeMarket?.market ?? inputs?.market ?? '1X2_HOME';
  const line = activeMarket?.line ?? inputs?.marketLine ?? '';
  const decimalOdds = activeMarket?.decimalOdds ?? inputs?.decimalOdds ?? 0;

  const selectedMarketEval = evaluateMarketOnMatrix(
    dcMatrix,
    market,
    line,
    decimalOdds,
    match.odds,
    uncertaintyMargin
  );

  return {
    modelVersion: PROBABILITY_MODEL_VERSION,
    computedAt,
    status,
    sampleQuality,
    sampleSize,
    lambdaHome,
    lambdaAway,
    dixonColesRho: DIXON_COLES_RHO,
    expectedTotalGoals: Number((lambdaHome + lambdaAway).toFixed(2)),
    poisson1x2,
    probs1x2,
    doubleChance,
    dnb,
    totals: {
      over15: round4(over15),
      over25: round4(over25),
      under25: round4(1 - over25),
      over35: round4(over35),
      under35: round4(1 - over35),
    },
    btts: {
      yes: round4(bttsYes),
      no: round4(1 - bttsYes),
    },
    topScores,
    fairOdds1x2: {
      home: probs1x2.home > 0.005 ? Number((1 / probs1x2.home).toFixed(2)) : null,
      draw: probs1x2.draw > 0.005 ? Number((1 / probs1x2.draw).toFixed(2)) : null,
      away: probs1x2.away > 0.005 ? Number((1 / probs1x2.away).toFixed(2)) : null,
    },
    uncertaintyMargin,
    validationStatus: 'uncalibrated_baseline',
    selectedMarketEval,
  };
}
