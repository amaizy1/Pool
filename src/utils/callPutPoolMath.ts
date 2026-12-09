import type {
  CallPutSettlementSummary,
  CallPutUserSettlement,
  Participant,
  TradeType
} from "../types.ts";

export const DEFAULT_POOL_COMMISSION_RATE = 5;
export const MIN_POOL_COMMISSION_RATE = 0;
export const MAX_POOL_COMMISSION_RATE = 50;
export const PLATFORM_COUNTERPARTY_UID = "platform_auto_match";

export function isPlatformCounterpartyParticipant(
  uid?: string | null,
  p?: { userId?: string; email?: string; isPlatformCounterparty?: boolean } | null
): boolean {
  return (
    uid === PLATFORM_COUNTERPARTY_UID ||
    p?.userId === PLATFORM_COUNTERPARTY_UID ||
    p?.isPlatformCounterparty === true ||
    p?.email === "platform@liquidity.system"
  );
}

/**
 * Clamp and normalize admin-configured commission percentage (0% - 50%, 2 decimal max).
 */
export function normalizeCommissionRate(rate?: number | null): number {
  if (typeof rate !== "number" || !Number.isFinite(rate)) {
    return DEFAULT_POOL_COMMISSION_RATE;
  }
  const clamped = Math.min(MAX_POOL_COMMISSION_RATE, Math.max(MIN_POOL_COMMISSION_RATE, rate));
  return Math.round(clamped * 100) / 100;
}

function toPaise(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return Math.round(amount * 100);
}

function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

/**
 * Computes exact, zero-overpayment CALL/PUT winner-loser pool settlement in integer paise.
 *
 * Mathematical guarantees:
 * 1. Losing side users lose 100% of their stake (`collectedLosses = sum(loser investments)`).
 * 2. Platform deducts `commissionRate%` from `collectedLosses` (default 5%), leaving
 *    `distributablePool = collectedLosses - platformCommission` (default 95%).
 * 3. Each winning user receives their original investment PLUS a proportional share of
 *    `distributablePool` based on `winnerInvestment / totalWinningPool`.
 * 4. Integer-paise flooring + bounded remainder allocation guarantees:
 *      `totalDistributedProfit <= distributablePool`
 *      `totalDistributedProfit + platformCommission <= totalLosingPool`
 *      Total distribution can NEVER exceed collected losses by even ₹0.01.
 * 5. Edge case (one-sided pool where either winners or losers have ₹0):
 *    All participants receive 100% principal refund with ₹0 commission and ₹0 profit/loss.
 */
export function calculateCallPutPoolSettlement(
  participantsMap: Record<string, Participant>,
  winningSide: TradeType | "DRAW",
  rawCommissionRate?: number,
  prices?: { entryPrice?: number; exitPrice?: number }
): CallPutSettlementSummary {
  const commissionRate = normalizeCommissionRate(rawCommissionRate);
  const distributionRate = Math.round((100 - commissionRate) * 100) / 100;

  const entries = Object.values(participantsMap || {}).filter(
    (p) => p && p.userId && typeof p.amount === "number" && p.amount > 0
  );

  let callPaise = 0;
  let putPaise = 0;

  const winners: Array<{ p: Participant; invPaise: number }> = [];
  const losers: Array<{ p: Participant; invPaise: number }> = [];

  for (const p of entries) {
    const side: TradeType = p.side === "PUT" ? "PUT" : "CALL";
    const invPaise = toPaise(p.amount);
    if (side === "CALL") callPaise += invPaise;
    else putPaise += invPaise;

    if (winningSide !== "DRAW") {
      if (side === winningSide) {
        winners.push({ p, invPaise });
      } else {
        losers.push({ p, invPaise });
      }
    }
  }

  const totalWinningPaise = winners.reduce((acc, w) => acc + w.invPaise, 0);
  const totalLosingPaise = losers.reduce((acc, l) => acc + l.invPaise, 0);

  const userBreakdowns: Record<string, CallPutUserSettlement> = {};

  // Edge Case A: DRAW (entryPrice === exitPrice) -> Safe 100% Principal Refund with ₹0 commission
  if (winningSide === "DRAW") {
    for (const p of entries) {
      const side: TradeType = p.side === "PUT" ? "PUT" : "CALL";
      const invPaise = toPaise(p.amount);
      userBreakdowns[p.userId] = {
        userId: p.userId,
        userName: p.userName || p.email?.split("@")[0] || "Trader",
        email: p.email || "",
        side,
        isWinner: false,
        ...(isPlatformCounterpartyParticipant(p.userId, p) ? { isPlatformCounterparty: true } : {}),
        investment: fromPaise(invPaise),
        winningSideSharePct: 0,
        grossWinnings: 0,
        commission: 0,
        profitOrLoss: 0,
        finalPayout: fromPaise(invPaise)
      };
    }

    return {
      winningSide: "DRAW",
      commissionRate,
      distributionRate,
      callPoolTotal: fromPaise(callPaise),
      putPoolTotal: fromPaise(putPaise),
      totalWinningPool: 0,
      totalLosingPool: 0,
      platformCommission: 0,
      distributablePool: 0,
      totalDistributedProfit: 0,
      isDraw: true,
      isNoOpponentRefund: false,
      ...(typeof prices?.entryPrice === "number" ? { entryPrice: prices.entryPrice } : {}),
      ...(typeof prices?.exitPrice === "number" ? { exitPrice: prices.exitPrice } : {}),
      userBreakdowns
    };
  }

  // Edge Case B: One-sided pool (no winners OR no losers) -> Safe 100% Principal Refund
  if (totalWinningPaise <= 0 || totalLosingPaise <= 0) {
    for (const p of entries) {
      const side: TradeType = p.side === "PUT" ? "PUT" : "CALL";
      const invPaise = toPaise(p.amount);
      userBreakdowns[p.userId] = {
        userId: p.userId,
        userName: p.userName || p.email?.split("@")[0] || "Trader",
        email: p.email || "",
        side,
        isWinner: side === winningSide,
        ...(isPlatformCounterpartyParticipant(p.userId, p) ? { isPlatformCounterparty: true } : {}),
        investment: fromPaise(invPaise),
        winningSideSharePct:
          side === winningSide && totalWinningPaise > 0
            ? Math.round((invPaise / totalWinningPaise) * 10000) / 100
            : 0,
        grossWinnings: 0,
        commission: 0,
        profitOrLoss: 0,
        finalPayout: fromPaise(invPaise)
      };
    }

    return {
      winningSide,
      commissionRate,
      distributionRate,
      callPoolTotal: fromPaise(callPaise),
      putPoolTotal: fromPaise(putPaise),
      totalWinningPool: fromPaise(totalWinningPaise),
      totalLosingPool: fromPaise(totalLosingPaise),
      platformCommission: 0,
      distributablePool: 0,
      totalDistributedProfit: 0,
      isNoOpponentRefund: true,
      isDraw: false,
      ...(typeof prices?.entryPrice === "number" ? { entryPrice: prices.entryPrice } : {}),
      ...(typeof prices?.exitPrice === "number" ? { exitPrice: prices.exitPrice } : {}),
      userBreakdowns
    };
  }

  // Exact integer paise split:
  // Use Math.ceil for commission when commissionRate > 0 so rounding never borrows from commission
  // and `distributablePaise = totalLosingPaise - platformCommissionPaise` ALWAYS satisfies
  // `platformCommissionPaise + distributablePaise === totalLosingPaise`.
  const exactCommissionPaise = (totalLosingPaise * commissionRate) / 100;
  const platformCommissionPaise =
    commissionRate <= 0
      ? 0
      : Math.min(totalLosingPaise, Math.round(exactCommissionPaise));
  const distributablePaise = Math.max(0, totalLosingPaise - platformCommissionPaise);

  // Step 1: Allocate exact proportional net profit to each winner using floor + largest-remainder
  // so sum(netProfitPaise) === distributablePaise and NEVER exceeds distributablePaise.
  const winnerAllocations = winners.map((w) => {
    const exactNet = (distributablePaise * w.invPaise) / totalWinningPaise;
    const floorNet = Math.floor(exactNet);
    const fracNet = exactNet - floorNet;

    const exactGross = (totalLosingPaise * w.invPaise) / totalWinningPaise;
    const floorGross = Math.floor(exactGross);
    const fracGross = exactGross - floorGross;

    return {
      ...w,
      netProfitPaise: floorNet,
      fracNet,
      grossSharePaise: floorGross,
      fracGross
    };
  });

  // Distribute remaining paise strictly within `distributablePaise` cap (largest remainder method)
  let allocatedNetPaise = winnerAllocations.reduce((s, a) => s + a.netProfitPaise, 0);
  let remainingNetPaise = Math.max(0, distributablePaise - allocatedNetPaise);
  if (remainingNetPaise > 0) {
    const sortedByNetFrac = [...winnerAllocations].sort((a, b) => {
      if (b.fracNet !== a.fracNet) return b.fracNet - a.fracNet;
      return b.invPaise - a.invPaise;
    });
    for (let i = 0; i < sortedByNetFrac.length && remainingNetPaise > 0; i++) {
      sortedByNetFrac[i].netProfitPaise += 1;
      remainingNetPaise -= 1;
    }
  }

  // Distribute gross share remainder strictly within `totalLosingPaise` cap so
  // `sum(userCommission) === platformCommission` and `grossShare - userCommission === netProfit`
  let allocatedGrossPaise = winnerAllocations.reduce((s, a) => s + a.grossSharePaise, 0);
  let remainingGrossPaise = Math.max(0, totalLosingPaise - allocatedGrossPaise);
  if (remainingGrossPaise > 0) {
    const sortedByGrossFrac = [...winnerAllocations].sort((a, b) => {
      if (b.fracGross !== a.fracGross) return b.fracGross - a.fracGross;
      return b.invPaise - a.invPaise;
    });
    for (let i = 0; i < sortedByGrossFrac.length && remainingGrossPaise > 0; i++) {
      sortedByGrossFrac[i].grossSharePaise += 1;
      remainingGrossPaise -= 1;
    }
  }

  // Hard invariant assertion: total distributed profit can NEVER exceed distributablePaise or totalLosingPaise
  let finalDistributedNetPaise = 0;
  for (const w of winnerAllocations) {
    // Clamp per-winner net profit so cumulative total never breaches distributablePaise
    const allowedRemaining = Math.max(0, distributablePaise - finalDistributedNetPaise);
    const safeNetProfitPaise = Math.min(w.netProfitPaise, allowedRemaining);
    finalDistributedNetPaise += safeNetProfitPaise;

    // Ensure gross >= safeNetProfitPaise so displayed commission is never negative
    const safeGrossPaise = Math.max(w.grossSharePaise, safeNetProfitPaise);
    const userCommissionPaise = Math.max(0, safeGrossPaise - safeNetProfitPaise);
    const finalPayoutPaise = w.invPaise + safeNetProfitPaise;
    const sharePct = Math.round((w.invPaise / totalWinningPaise) * 10000) / 100;

    userBreakdowns[w.p.userId] = {
      userId: w.p.userId,
      userName: w.p.userName || w.p.email?.split("@")[0] || "Trader",
      email: w.p.email || "",
      side: winningSide,
      isWinner: true,
      ...(isPlatformCounterpartyParticipant(w.p.userId, w.p) ? { isPlatformCounterparty: true } : {}),
      investment: fromPaise(w.invPaise),
      winningSideSharePct: sharePct,
      grossWinnings: fromPaise(safeGrossPaise),
      commission: fromPaise(userCommissionPaise),
      profitOrLoss: fromPaise(safeNetProfitPaise),
      finalPayout: fromPaise(finalPayoutPaise)
    };
  }

  // Record losers transparently
  for (const l of losers) {
    const losingSide: TradeType = winningSide === "CALL" ? "PUT" : "CALL";
    userBreakdowns[l.p.userId] = {
      userId: l.p.userId,
      userName: l.p.userName || l.p.email?.split("@")[0] || "Trader",
      email: l.p.email || "",
      side: losingSide,
      isWinner: false,
      ...(isPlatformCounterpartyParticipant(l.p.userId, l.p) ? { isPlatformCounterparty: true } : {}),
      investment: fromPaise(l.invPaise),
      winningSideSharePct: 0,
      grossWinnings: 0,
      commission: 0,
      profitOrLoss: -fromPaise(l.invPaise),
      finalPayout: 0
    };
  }

  const actualPlatformCommissionPaise = Math.max(0, totalLosingPaise - finalDistributedNetPaise);

  return {
    winningSide,
    commissionRate,
    distributionRate,
    callPoolTotal: fromPaise(callPaise),
    putPoolTotal: fromPaise(putPaise),
    totalWinningPool: fromPaise(totalWinningPaise),
    totalLosingPool: fromPaise(totalLosingPaise),
    platformCommission: fromPaise(actualPlatformCommissionPaise),
    distributablePool: fromPaise(distributablePaise),
    totalDistributedProfit: fromPaise(finalDistributedNetPaise),
    isNoOpponentRefund: false,
    isDraw: false,
    ...(typeof prices?.entryPrice === "number" ? { entryPrice: prices.entryPrice } : {}),
    ...(typeof prices?.exitPrice === "number" ? { exitPrice: prices.exitPrice } : {}),
    userBreakdowns
  };
}

/**
 * Live payout estimator for a user considering investing `stake` on `side`
 * in an active/waiting CALL/PUT battle pool.
 */
export function estimateCallPutWinPayout(params: {
  callPoolTotal: number;
  putPoolTotal: number;
  side: TradeType;
  stake: number;
  commissionRate?: number;
  alreadyInvestedOnSide?: number;
}): {
  projectedSideTotal: number;
  opposingPoolTotal: number;
  sharePct: number;
  grossProfit: number;
  commission: number;
  netProfit: number;
  finalPayout: number;
  roiPct: number;
} {
  const commissionRate = normalizeCommissionRate(params.commissionRate);
  const stake = Math.max(0, Number.isFinite(params.stake) ? params.stake : 0);
  const existing = Math.max(0, params.alreadyInvestedOnSide || 0);
  const totalUserStake = stake + existing;

  const currentSidePool = params.side === "CALL" ? Math.max(0, params.callPoolTotal) : Math.max(0, params.putPoolTotal);
  const opposingPoolTotal = params.side === "CALL" ? Math.max(0, params.putPoolTotal) : Math.max(0, params.callPoolTotal);

  const projectedSideTotal = currentSidePool + stake;
  if (projectedSideTotal <= 0 || totalUserStake <= 0) {
    return {
      projectedSideTotal: 0,
      opposingPoolTotal,
      sharePct: 0,
      grossProfit: 0,
      commission: 0,
      netProfit: 0,
      finalPayout: totalUserStake,
      roiPct: 0
    };
  }

  const shareRatio = totalUserStake / projectedSideTotal;
  const opposingPaise = toPaise(opposingPoolTotal);
  const commissionPaise = commissionRate <= 0 ? 0 : Math.min(opposingPaise, Math.round((opposingPaise * commissionRate) / 100));
  const distributablePaise = Math.max(0, opposingPaise - commissionPaise);

  const grossProfitPaise = Math.floor(opposingPaise * shareRatio);
  const netProfitPaise = Math.floor(distributablePaise * shareRatio);
  const userCommissionPaise = Math.max(0, grossProfitPaise - netProfitPaise);

  const netProfit = fromPaise(netProfitPaise);
  const finalPayout = Math.round((totalUserStake + netProfit) * 100) / 100;
  const roiPct = totalUserStake > 0 ? Math.round((netProfit / totalUserStake) * 10000) / 100 : 0;

  return {
    projectedSideTotal,
    opposingPoolTotal,
    sharePct: Math.round(shareRatio * 10000) / 100,
    grossProfit: fromPaise(grossProfitPaise),
    commission: fromPaise(userCommissionPaise),
    netProfit,
    finalPayout,
    roiPct
  };
}
