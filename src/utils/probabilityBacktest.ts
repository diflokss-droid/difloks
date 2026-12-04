import type { PickItem } from '../types/bola';

export interface CalibrationBucket {
  id: string;
  label: string;
  minProb: number;
  maxProb: number;
  count: number;
  wins: number;
  avgPredictedProb: number | null;
  actualWinRate: number | null;
}

export interface ProbabilityBacktestSummary {
  evaluatedCount: number;
  poissonBrier1x2: number | null;
  dixonColesBrier1x2: number | null;
  poissonLogLoss1x2: number | null;
  dixonColesLogLoss1x2: number | null;
  marketBrierSelected: number | null;
  marketLogLossSelected: number | null;
  dixonColesImprovesBaseline: boolean | null;
  calibrationBuckets: CalibrationBucket[];
  hasSufficientSample: boolean;
}

function clampProb(p: number): number {
  return Math.max(0.01, Math.min(0.99, p));
}

export function evaluateOutOfSampleProbabilityBacktest(
  picks: PickItem[]
): ProbabilityBacktestSummary {
  let evaluatedCount = 0;
  let poissonBrierSum = 0;
  let dcBrierSum = 0;
  let poissonLogLossSum = 0;
  let dcLogLossSum = 0;

  let selectedCount = 0;
  let selectedBrierSum = 0;
  let selectedLogLossSum = 0;

  const bucketDefs = [
    { id: 'b0', label: '< 40%', minProb: 0, maxProb: 0.4 },
    { id: 'b1', label: '40% – 55%', minProb: 0.4, maxProb: 0.55 },
    { id: 'b2', label: '55% – 70%', minProb: 0.55, maxProb: 0.7 },
    { id: 'b3', label: '> 70%', minProb: 0.7, maxProb: 1.01 },
  ];
  const bucketAcc = bucketDefs.map((b) => ({
    ...b,
    count: 0,
    wins: 0,
    probSum: 0,
  }));

  for (const pick of picks) {
    if (pick.isSample) continue;
    if (pick.outcome === 'PENDING' || pick.outcome === 'VOID') continue;
    if (pick.finalScoreHome === null || pick.finalScoreAway === null) continue;

    // Evaluate against the immutable initial snapshot (pre-match baseline), falling back to active analysis
    const snapshot = pick.initialAnalysis ?? pick.analysis;
    const pm = snapshot?.probabilityModel;
    if (!pm || pm.status === 'unavailable' || !pm.probs1x2 || !pm.poisson1x2) continue;

    const sh = pick.finalScoreHome;
    const sa = pick.finalScoreAway;
    const actualVec: [number, number, number] =
      sh > sa ? [1, 0, 0] : sh === sa ? [0, 1, 0] : [0, 0, 1];
    const actualIdx = sh > sa ? 0 : sh === sa ? 1 : 2;

    const pVec = [
      clampProb(pm.poisson1x2.home),
      clampProb(pm.poisson1x2.draw),
      clampProb(pm.poisson1x2.away),
    ];
    const dcVec = [
      clampProb(pm.probs1x2.home),
      clampProb(pm.probs1x2.draw),
      clampProb(pm.probs1x2.away),
    ];

    // Multiclass Brier Score across 3 outcomes (0..2 range, lower is better)
    const pBrier =
      (pVec[0] - actualVec[0]) ** 2 +
      (pVec[1] - actualVec[1]) ** 2 +
      (pVec[2] - actualVec[2]) ** 2;
    const dcBrier =
      (dcVec[0] - actualVec[0]) ** 2 +
      (dcVec[1] - actualVec[1]) ** 2 +
      (dcVec[2] - actualVec[2]) ** 2;

    poissonBrierSum += pBrier;
    dcBrierSum += dcBrier;
    poissonLogLossSum += -Math.log(pVec[actualIdx]);
    dcLogLossSum += -Math.log(dcVec[actualIdx]);
    evaluatedCount += 1;

    const selEval = pm.selectedMarketEval;
    if (selEval && selEval.winProb + selEval.lossProb > 0) {
      const condWinProb = clampProb(
        selEval.winProb / (selEval.winProb + selEval.lossProb)
      );
      const actualWinVal =
        pick.outcome === 'WIN' || pick.outcome === 'HALF_WIN' ? 1 : 0;

      selectedBrierSum += (condWinProb - actualWinVal) ** 2;
      selectedLogLossSum += -(
        actualWinVal * Math.log(condWinProb) +
        (1 - actualWinVal) * Math.log(1 - condWinProb)
      );
      selectedCount += 1;

      const targetBucket = bucketAcc.find(
        (b) => condWinProb >= b.minProb && condWinProb < b.maxProb
      );
      if (targetBucket) {
        targetBucket.count += 1;
        targetBucket.wins += actualWinVal;
        targetBucket.probSum += condWinProb;
      }
    }
  }

  const poissonBrier1x2 =
    evaluatedCount > 0 ? Number((poissonBrierSum / evaluatedCount).toFixed(4)) : null;
  const dixonColesBrier1x2 =
    evaluatedCount > 0 ? Number((dcBrierSum / evaluatedCount).toFixed(4)) : null;
  const poissonLogLoss1x2 =
    evaluatedCount > 0 ? Number((poissonLogLossSum / evaluatedCount).toFixed(4)) : null;
  const dixonColesLogLoss1x2 =
    evaluatedCount > 0 ? Number((dcLogLossSum / evaluatedCount).toFixed(4)) : null;

  const dixonColesImprovesBaseline =
    poissonBrier1x2 !== null &&
    dixonColesBrier1x2 !== null &&
    poissonLogLoss1x2 !== null &&
    dixonColesLogLoss1x2 !== null
      ? dixonColesBrier1x2 <= poissonBrier1x2 && dixonColesLogLoss1x2 <= poissonLogLoss1x2
      : null;

  return {
    evaluatedCount,
    poissonBrier1x2,
    dixonColesBrier1x2,
    poissonLogLoss1x2,
    dixonColesLogLoss1x2,
    marketBrierSelected:
      selectedCount > 0 ? Number((selectedBrierSum / selectedCount).toFixed(4)) : null,
    marketLogLossSelected:
      selectedCount > 0 ? Number((selectedLogLossSum / selectedCount).toFixed(4)) : null,
    dixonColesImprovesBaseline,
    calibrationBuckets: bucketAcc.map((b) => ({
      id: b.id,
      label: b.label,
      minProb: b.minProb,
      maxProb: b.maxProb,
      count: b.count,
      wins: b.wins,
      avgPredictedProb:
        b.count > 0 ? Number(((b.probSum / b.count) * 100).toFixed(1)) : null,
      actualWinRate:
        b.count > 0 ? Number(((b.wins / b.count) * 100).toFixed(1)) : null,
    })),
    hasSufficientSample: evaluatedCount >= 10,
  };
}
