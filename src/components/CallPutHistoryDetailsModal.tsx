import React from "react";
import {
  TradePool,
  UserProfile,
  Participant,
  CallPutUserSettlement,
  getParticipantDisplayName
} from "../types";
import {
  X,
  Trophy,
  TrendingDown,
  Users,
  Percent,
  ArrowUpRight,
  ArrowDownRight,
  Scale,
  Clock,
  CheckCircle2,
  AlertCircle,
  Lock
} from "lucide-react";
import {
  isPlatformCounterpartyParticipant,
  normalizeCommissionRate
} from "../utils/callPutPoolMath";

interface CallPutHistoryDetailsModalProps {
  pool: TradePool | null;
  currentUser: UserProfile | null;
  allUsers?: UserProfile[];
  onClose: () => void;
}

export const CallPutHistoryDetailsModal: React.FC<CallPutHistoryDetailsModalProps> = ({
  pool,
  currentUser,
  allUsers,
  onClose
}) => {
  if (!pool) return null;

  const isCallPut = !!pool.isCallPutPool;
  const participantsList: Participant[] = Object.values(pool.participants || {});
  const totalTradersCount = participantsList.length || pool.participantsCount || 0;

  const callParticipants = participantsList.filter((p) => (p.side || "CALL") === "CALL");
  const putParticipants = participantsList.filter((p) => p.side === "PUT");
  const callPoolSum =
    typeof pool.callTotal === "number"
      ? pool.callTotal
      : callParticipants.reduce((s, p) => s + Number(p.amount || 0), 0);
  const putPoolSum =
    typeof pool.putTotal === "number"
      ? pool.putTotal
      : putParticipants.reduce((s, p) => s + Number(p.amount || 0), 0);

  const settlement = pool.outcome?.callPutSettlement;
  const isCompleted = pool.status === "COMPLETED";
  const isRefunded = pool.status === "REFUNDED";
  const isDraw =
    isCompleted &&
    !!(
      pool.outcome?.isDraw ||
      pool.outcome?.winningSide === "DRAW" ||
      settlement?.isDraw
    );
  const isNoOpponentRefund = !!settlement?.isNoOpponentRefund;

  const commissionRate = normalizeCommissionRate(
    settlement?.commissionRate ?? pool.commissionRate
  );
  const distributionRate =
    settlement?.distributionRate ?? Math.round((100 - commissionRate) * 100) / 100;

  const entryPrice = pool.entryPrice ?? pool.outcome?.entryPrice ?? settlement?.entryPrice;
  const exitPrice = pool.exitPrice ?? pool.outcome?.exitPrice ?? settlement?.exitPrice;
  const losingSideLabel =
    settlement?.winningSide === "CALL"
      ? "PUT"
      : settlement?.winningSide === "PUT"
      ? "CALL"
      : "—";

  const breakdownRows: CallPutUserSettlement[] = settlement
    ? Object.values(settlement.userBreakdowns || {})
    : [];

  const winnersRows = breakdownRows
    .filter((r) => r.isWinner && !isDraw && !isNoOpponentRefund)
    .sort((a, b) => b.finalPayout - a.finalPayout);

  const losersRows = breakdownRows
    .filter((r) => !r.isWinner && !isDraw && !isNoOpponentRefund)
    .sort((a, b) => b.investment - a.investment);

  const refundedRows = breakdownRows.filter(() => isDraw || isNoOpponentRefund);

  const renderTraderIdentity = (
    userId: string,
    fallbackName: string,
    pObj?: Participant,
    rowObj?: CallPutUserSettlement
  ) => {
    const isSelf = !!currentUser && userId === currentUser.id;
    const isPlatform =
      isPlatformCounterpartyParticipant(userId, pObj) ||
      isPlatformCounterpartyParticipant(userId, rowObj);
    const badgeLabel =
      pObj && typeof pObj.platformBadgeLabel === "string"
        ? pObj.platformBadgeLabel.trim()
        : "Platform";
    const displayName = pObj
      ? getParticipantDisplayName(pObj, currentUser, allUsers)
      : fallbackName || "Trader";

    return (
      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
        <span className="font-bold text-slate-900 dark:text-slate-100 truncate max-w-[130px] sm:max-w-[180px]">
          {displayName}
        </span>
        {isSelf && (
          <span className="text-[9px] bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 px-1.5 py-0.5 rounded uppercase font-extrabold shrink-0">
            You
          </span>
        )}
        {isPlatform && badgeLabel && (
          <span className="text-[9px] bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300 px-1.5 py-0.5 rounded uppercase font-extrabold shrink-0">
            {badgeLabel}
          </span>
        )}
      </div>
    );
  };

  const renderSideBadge = (side?: "CALL" | "PUT") => {
    const s = side === "PUT" ? "PUT" : "CALL";
    return (
      <span
        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-extrabold uppercase ${
          s === "CALL"
            ? "bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300"
            : "bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300"
        }`}
      >
        {s === "CALL" ? (
          <ArrowUpRight className="h-2.5 w-2.5" />
        ) : (
          <ArrowDownRight className="h-2.5 w-2.5" />
        )}
        {s}
      </span>
    );
  };

  const resultBadge = (() => {
    if (isCompleted) {
      if (isDraw) {
        return (
          <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60">
            DRAW • 100% REFUND
          </span>
        );
      }
      if (isNoOpponentRefund) {
        return (
          <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60">
            ONE-SIDED • REFUNDED
          </span>
        );
      }
      if (settlement?.winningSide === "CALL" || pool.outcome?.winningSide === "CALL") {
        return (
          <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
            CALL WON ↗
          </span>
        );
      }
      if (settlement?.winningSide === "PUT" || pool.outcome?.winningSide === "PUT") {
        return (
          <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60">
            PUT WON ↘
          </span>
        );
      }
      return (
        <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300">
          SETTLED
        </span>
      );
    }
    if (isRefunded) {
      return (
        <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
          REFUNDED
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300">
        {pool.status}
      </span>
    );
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/60 dark:bg-slate-950/85 backdrop-blur-sm animate-fade-in overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-3xl max-h-[92vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate">
                {pool.assetPair || pool.symbol || "Trade Pool"}
              </h3>
              {isCallPut && (
                <span className="px-1.5 py-0.5 rounded text-[9.5px] font-black uppercase bg-violet-100 dark:bg-violet-950/80 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800/60">
                  CALL/PUT POOL
                </span>
              )}
              {resultBadge}
            </div>
            <div className="flex items-center gap-2.5 mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 flex-wrap">
              <span className="truncate max-w-[180px]">#{pool.id}</span>
              <span>•</span>
              <span className="flex items-center gap-1">
                <Clock className="h-3 w-3 shrink-0" />
                {new Date(pool.outcome?.completedAt || pool.createdAt).toLocaleString([], {
                  day: "2-digit",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit"
                })}
              </span>
            </div>
            {typeof entryPrice === "number" && (
              <div className="mt-1.5 inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200/70 dark:border-indigo-800/50 text-[11px] font-mono text-slate-700 dark:text-slate-200 flex-wrap">
                <span className="flex items-center gap-1 text-indigo-700 dark:text-indigo-300 font-bold">
                  <Lock className="h-3 w-3" /> Entry: {entryPrice}
                </span>
                {typeof exitPrice === "number" && (
                  <>
                    <span className="text-slate-400">→</span>
                    <span className="font-extrabold text-slate-900 dark:text-white">
                      Close: {exitPrice}
                    </span>
                  </>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer shrink-0"
            aria-label="Close details"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* 1. Pool & Traders Summary Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Users className="h-3 w-3 text-indigo-500" /> Total Users
              </div>
              <div className="text-base font-black text-slate-900 dark:text-white font-mono mt-0.5">
                {totalTradersCount} Traders
              </div>
              {isCallPut && (
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                    {callParticipants.length} CALL
                  </span>{" "}
                  •{" "}
                  <span className="text-rose-600 dark:text-rose-400 font-bold">
                    {putParticipants.length} PUT
                  </span>
                </div>
              )}
            </div>

            <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900/50">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                {settlement ? `Winning Pool (${settlement.winningSide})` : "CALL Pool"}
              </div>
              <div className="text-base font-black text-emerald-700 dark:text-emerald-300 font-mono mt-0.5">
                ₹{(settlement ? settlement.totalWinningPool : callPoolSum).toFixed(2)}
              </div>
              <div className="text-[10px] font-mono text-emerald-700/80 dark:text-emerald-400/80 mt-0.5">
                {settlement && !isDraw && !isNoOpponentRefund
                  ? `${winnersRows.length} Winner${winnersRows.length === 1 ? "" : "s"}`
                  : `${callParticipants.length} CALL Stake`}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-rose-50/70 dark:bg-rose-950/25 border border-rose-200/80 dark:border-rose-900/50">
              <div className="text-[10px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400">
                {settlement ? `Losing Pool (${losingSideLabel})` : "PUT Pool"}
              </div>
              <div className="text-base font-black text-rose-700 dark:text-rose-300 font-mono mt-0.5">
                ₹{(settlement ? settlement.totalLosingPool : putPoolSum).toFixed(2)}
              </div>
              <div className="text-[10px] font-mono text-rose-700/80 dark:text-rose-400/80 mt-0.5">
                {settlement && !isDraw && !isNoOpponentRefund
                  ? `${losersRows.length} Loser${losersRows.length === 1 ? "" : "s"}`
                  : `${putParticipants.length} PUT Stake`}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-900/50">
              <div className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 flex items-center gap-1">
                <Percent className="h-3 w-3" /> Platform Fee
              </div>
              <div className="text-base font-black text-amber-700 dark:text-amber-300 font-mono mt-0.5">
                ₹{(settlement ? settlement.platformCommission : 0).toFixed(2)}
              </div>
              <div className="text-[10px] font-mono text-amber-700/80 dark:text-amber-400/80 mt-0.5">
                {commissionRate}% Fee • {distributionRate}% Winners
              </div>
            </div>
          </div>

          {/* 2. How Win Was Divided (Transparent Calculation Breakdown) */}
          {isCallPut && settlement && (
            <div className="p-3.5 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/25 border border-indigo-200/80 dark:border-indigo-900/50">
              <h4 className="text-xs font-extrabold text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5 mb-2">
                <Scale className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                Win Distribution Breakdown (Kaise Win Divide Hua)
              </h4>

              {isDraw || isNoOpponentRefund ? (
                <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                  <span>
                    {isDraw
                      ? "Entry price aur Closing price bilkul same tha (DRAW). Isliye sabhi users ko unka 100% principal refund kar diya gaya (₹0 commission)."
                      : "Opposite side par koi trader nahi tha. Isliye sabhi users ko unka 100% principal refund kar diya gaya (₹0 commission)."}
                  </span>
                </div>
              ) : (
                <div className="space-y-1.5 text-[11px] font-mono text-slate-700 dark:text-slate-300">
                  <div className="flex items-center justify-between gap-2">
                    <span>1. Losers Pool Collected ({losingSideLabel}):</span>
                    <strong className="text-rose-600 dark:text-rose-400">
                      ₹{settlement.totalLosingPool.toFixed(2)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>2. Platform Commission ({commissionRate}%):</span>
                    <strong className="text-amber-600 dark:text-amber-400">
                      -₹{settlement.platformCommission.toFixed(2)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-indigo-200/60 dark:border-indigo-800/50">
                    <span>3. Winners Distributable Pool ({distributionRate}%):</span>
                    <strong className="text-emerald-600 dark:text-emerald-400">
                      ₹{settlement.distributablePool.toFixed(2)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>4. Total Profit Distributed to {winnersRows.length} Winner{winnersRows.length === 1 ? "" : "s"}:</span>
                    <strong className="text-indigo-700 dark:text-indigo-300">
                      ₹{settlement.totalDistributedProfit.toFixed(2)}
                    </strong>
                  </div>
                  <p className="text-[10.5px] font-sans text-slate-600 dark:text-slate-400 pt-1">
                    Formula: Har winner ko uske winning-side share % ke hisab se profit mila →{" "}
                    <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                      (Stake ÷ ₹{settlement.totalWinningPool.toFixed(2)}) × ₹{settlement.distributablePool.toFixed(2)}
                    </span>{" "}
                    + apna original stake wapas.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* 3. Winners & Losers Lists (Settled CALL/PUT Pool) */}
          {isCallPut && isCompleted && settlement ? (
            isDraw || isNoOpponentRefund ? (
              <div className="rounded-2xl border border-amber-200/80 dark:border-amber-900/50 overflow-hidden bg-white dark:bg-slate-900">
                <div className="px-3.5 py-2.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200/70 dark:border-amber-900/50 flex items-center justify-between">
                  <span className="text-xs font-extrabold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4" />
                    Refunded Participants ({refundedRows.length})
                  </span>
                  <span className="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300">
                    100% Returned
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[11px] min-w-[440px]">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 font-bold border-b border-slate-200/70 dark:border-slate-800">
                        <th className="px-3 py-2">Trader</th>
                        <th className="px-2 py-2 text-center">Side</th>
                        <th className="px-2.5 py-2 text-right">Stake</th>
                        <th className="px-3 py-2 text-right">Refunded Payout</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-mono">
                      {refundedRows.map((row) => {
                        const pObj = pool.participants?.[row.userId];
                        return (
                          <tr key={row.userId}>
                            <td className="px-3 py-2.5 font-sans">
                              {renderTraderIdentity(row.userId, row.userName, pObj, row)}
                            </td>
                            <td className="px-2 py-2.5 text-center font-sans">
                              {renderSideBadge(row.side)}
                            </td>
                            <td className="px-2.5 py-2.5 text-right text-slate-700 dark:text-slate-300">
                              ₹{row.investment.toFixed(2)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-extrabold text-slate-900 dark:text-white">
                              ₹{row.finalPayout.toFixed(2)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="space-y-3.5">
                {/* WINNERS LIST */}
                <div className="rounded-2xl border border-emerald-200/80 dark:border-emerald-900/50 overflow-hidden bg-white dark:bg-slate-900">
                  <div className="px-3.5 py-2.5 bg-emerald-50 dark:bg-emerald-950/40 border-b border-emerald-200/70 dark:border-emerald-900/50 flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                      <Trophy className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      Winners List ({winnersRows.length}) — {settlement.winningSide} Side
                    </span>
                    <span className="text-[11px] font-mono font-bold text-emerald-700 dark:text-emerald-300">
                      +₹{settlement.totalDistributedProfit.toFixed(2)} Profit
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px] min-w-[520px]">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 font-bold border-b border-slate-200/70 dark:border-slate-800 whitespace-nowrap">
                          <th className="px-3 py-2">Winner</th>
                          <th className="px-2 py-2 text-center">Side</th>
                          <th className="px-2 py-2 text-right">Stake</th>
                          <th className="px-2 py-2 text-right">Win Share</th>
                          <th className="px-2 py-2 text-right">Fee</th>
                          <th className="px-2 py-2 text-right">Net Profit</th>
                          <th className="px-3 py-2 text-right text-emerald-700 dark:text-emerald-400">Final Payout</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-mono">
                        {winnersRows.map((row) => {
                          const pObj = pool.participants?.[row.userId];
                          const isSelf = !!currentUser && row.userId === currentUser.id;
                          return (
                            <tr
                              key={row.userId}
                              className={isSelf ? "bg-indigo-50/50 dark:bg-indigo-950/25" : ""}
                            >
                              <td className="px-3 py-2.5 font-sans">
                                {renderTraderIdentity(row.userId, row.userName, pObj, row)}
                              </td>
                              <td className="px-2 py-2.5 text-center font-sans">
                                {renderSideBadge(row.side)}
                              </td>
                              <td className="px-2 py-2.5 text-right text-slate-700 dark:text-slate-300">
                                ₹{row.investment.toFixed(2)}
                              </td>
                              <td className="px-2 py-2.5 text-right text-slate-600 dark:text-slate-400">
                                {row.winningSideSharePct.toFixed(1)}%
                              </td>
                              <td className="px-2 py-2.5 text-right text-amber-600 dark:text-amber-400">
                                {row.commission > 0 ? `-₹${row.commission.toFixed(2)}` : "₹0.00"}
                              </td>
                              <td className="px-2 py-2.5 text-right font-bold text-emerald-600 dark:text-emerald-400">
                                +₹{row.profitOrLoss.toFixed(2)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-black text-slate-900 dark:text-white">
                                ₹{row.finalPayout.toFixed(2)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* LOSERS LIST */}
                <div className="rounded-2xl border border-rose-200/80 dark:border-rose-900/50 overflow-hidden bg-white dark:bg-slate-900">
                  <div className="px-3.5 py-2.5 bg-rose-50 dark:bg-rose-950/40 border-b border-rose-200/70 dark:border-rose-900/50 flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-rose-800 dark:text-rose-300 flex items-center gap-1.5">
                      <TrendingDown className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                      Losers List ({losersRows.length}) — {losingSideLabel} Side
                    </span>
                    <span className="text-[11px] font-mono font-bold text-rose-700 dark:text-rose-300">
                      -₹{settlement.totalLosingPool.toFixed(2)} Collected
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px] min-w-[440px]">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 font-bold border-b border-slate-200/70 dark:border-slate-800 whitespace-nowrap">
                          <th className="px-3 py-2">Loser</th>
                          <th className="px-2 py-2 text-center">Side</th>
                          <th className="px-2.5 py-2 text-right">Stake</th>
                          <th className="px-2.5 py-2 text-right">Loss</th>
                          <th className="px-3 py-2 text-right">Final Payout</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-mono">
                        {losersRows.map((row) => {
                          const pObj = pool.participants?.[row.userId];
                          const isSelf = !!currentUser && row.userId === currentUser.id;
                          return (
                            <tr
                              key={row.userId}
                              className={isSelf ? "bg-indigo-50/50 dark:bg-indigo-950/25" : ""}
                            >
                              <td className="px-3 py-2.5 font-sans">
                                {renderTraderIdentity(row.userId, row.userName, pObj, row)}
                              </td>
                              <td className="px-2 py-2.5 text-center font-sans">
                                {renderSideBadge(row.side)}
                              </td>
                              <td className="px-2.5 py-2.5 text-right text-slate-700 dark:text-slate-300">
                                ₹{row.investment.toFixed(2)}
                              </td>
                              <td className="px-2.5 py-2.5 text-right font-bold text-rose-600 dark:text-rose-400">
                                -₹{Math.abs(row.profitOrLoss).toFixed(2)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-bold text-slate-500 dark:text-slate-400">
                                ₹{row.finalPayout.toFixed(2)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )
          ) : (
            /* Fallback Participant Breakdown for Waiting / Active / Refunded / Standard Pools */
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900">
              <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <span className="text-xs font-extrabold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Users className="h-4 w-4 text-indigo-500" />
                  Pool Participants ({participantsList.length})
                </span>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Total ₹{(pool.totalCollected || 0).toFixed(2)}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px] min-w-[440px]">
                  <thead>
                    <tr className="bg-slate-50/70 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 font-bold border-b border-slate-200/70 dark:border-slate-800">
                      <th className="px-3 py-2">Trader</th>
                      {isCallPut && <th className="px-2 py-2 text-center">Side</th>}
                      <th className="px-2.5 py-2 text-right">Investment</th>
                      <th className="px-2.5 py-2 text-right">Share</th>
                      {isCompleted && pool.outcome && (
                        <th className="px-3 py-2 text-right">Payout</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-mono">
                    {participantsList.map((p) => {
                      const isSelf = !!currentUser && p.userId === currentUser.id;
                      return (
                        <tr
                          key={p.userId}
                          className={isSelf ? "bg-indigo-50/50 dark:bg-indigo-950/25" : ""}
                        >
                          <td className="px-3 py-2.5 font-sans">
                            {renderTraderIdentity(p.userId, p.userName || "Trader", p)}
                          </td>
                          {isCallPut && (
                            <td className="px-2 py-2.5 text-center font-sans">
                              {renderSideBadge(p.side)}
                            </td>
                          )}
                          <td className="px-2.5 py-2.5 text-right text-slate-700 dark:text-slate-300">
                            ₹{Number(p.amount || 0).toFixed(2)}
                          </td>
                          <td className="px-2.5 py-2.5 text-right text-slate-500 dark:text-slate-400">
                            {Number(p.sharePercentage || 0).toFixed(1)}%
                          </td>
                          {isCompleted && pool.outcome && (
                            <td className="px-3 py-2.5 text-right font-extrabold text-slate-900 dark:text-white">
                              ₹{Number(pool.outcome.payouts?.[p.userId] || 0).toFixed(2)}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Transparent real-time pool ledger
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl cursor-pointer transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
