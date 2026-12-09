import React, { useState, useEffect, useMemo } from "react";
import {
  X,
  Maximize2,
  Minimize2,
  TrendingUp,
  Clock,
  BarChart2,
  CheckCircle2,
  AlertCircle,
  Zap,
  Lock
} from "lucide-react";
import { TradePool, UserProfile, SoloTrade } from "../types";
import { joinTradePool, sanitizeErrorMessage } from "../firebaseService";
import { QuotexProChart } from "./QuotexProChart";
import { livePriceService, SUPPORTED_SOLO_ASSETS, formatAssetPrice } from "../services/livePriceService";

interface TradingViewChartModalProps {
  isOpen: boolean;
  onClose: () => void;
  assetPair?: string;
  tradingSymbol?: string;
  tradeType?: "CALL" | "PUT";
  scheduledExecutionTime?: string;
  timeframe?: string;
  pool?: TradePool;
  currentUser?: UserProfile | null;
  onJoinSuccess?: () => void;
}

function getAssetDecimals(symbol: string): number {
  const matched = SUPPORTED_SOLO_ASSETS.find(
    (a) => a.symbol.toUpperCase() === symbol.toUpperCase()
  );
  if (matched) return matched.decimals;
  const u = symbol.toUpperCase();
  if (u.includes("JPY") || u.includes("XAU") || u.includes("GOLD") || u.includes("INR")) return 3;
  if (u.includes("EUR") || u.includes("GBP") || u.includes("AUD") || u.includes("CAD") || u.includes("CHF") || u.includes("NZD")) return 5;
  return 2;
}

export const TradingViewChartModal: React.FC<TradingViewChartModalProps> = ({
  isOpen,
  onClose,
  assetPair = "BTC / USDT (Bitcoin)",
  tradingSymbol = "BINANCE:BTCUSDT",
  tradeType = "CALL",
  scheduledExecutionTime,
  timeframe = "1M",
  pool,
  currentUser,
  onJoinSuccess
}) => {
  const [isFullWidth, setIsFullWidth] = useState(false);
  const [isDarkTheme, setIsDarkTheme] = useState<boolean>(() =>
    typeof document !== "undefined" ? document.documentElement.classList.contains("dark") : true
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const syncTheme = () => {
      setIsDarkTheme(document.documentElement.classList.contains("dark"));
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"]
    });
    return () => observer.disconnect();
  }, [isOpen]);

  // Trade placement state inside shared live chart modal
  const fixedEntry = pool?.isCallPutPool
    ? Math.max(1, Number(pool.fixedEntryAmount ?? pool.minContribution ?? 50))
    : (pool ? pool.minContribution : 100);
  const [tradeAmount, setTradeAmount] = useState<string>(fixedEntry.toString());
  const existingChartSide = pool && currentUser ? pool.participants?.[currentUser.id]?.side : undefined;
  const [chartSide, setChartSide] = useState<"CALL" | "PUT">(existingChartSide === "PUT" ? "PUT" : "CALL");
  const [riskConfirmed, setRiskConfirmed] = useState(false);
  const [isPlacingTrade, setIsPlacingTrade] = useState(false);
  const [tradeError, setTradeError] = useState<string | null>(null);
  const [tradeSuccess, setTradeSuccess] = useState<string | null>(null);

  // Subscribe to the EXACT SAME livePriceService feed used by Solo Options Trading
  const [livePrice, setLivePrice] = useState<number>(() => livePriceService.getPrice(tradingSymbol) || 0);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!isOpen) return;
    livePriceService.subscribeSymbolToTradingView(tradingSymbol);
    livePriceService.subscribeSymbolToDeriv(tradingSymbol);
    const initial = livePriceService.getPrice(tradingSymbol);
    if (initial && initial > 0) setLivePrice(initial);

    const unsub = livePriceService.subscribe((prices) => {
      const next = prices[tradingSymbol] ?? livePriceService.getPrice(tradingSymbol);
      if (typeof next === "number" && next > 0) {
        setLivePrice(next);
      }
    });

    const tick = setInterval(() => setNowMs(Date.now()), 500);
    return () => {
      unsub();
      clearInterval(tick);
    };
  }, [isOpen, tradingSymbol]);

  const decimals = useMemo(() => getAssetDecimals(tradingSymbol), [tradingSymbol]);

  // Plot the active pool's common server-locked entry price & expiry countdown directly on the shared QuotexProChart
  const chartActiveOverlay = useMemo<SoloTrade[]>(() => {
    if (!pool || pool.status !== "ACTIVE" || !pool.entryPrice || !pool.tradeStartedAt || !pool.tradeExpiresAt) {
      return [];
    }
    const myParticipant = currentUser ? pool.participants?.[currentUser.id] : undefined;
    const displaySide: "CALL" | "PUT" = pool.isCallPutPool
      ? (myParticipant?.side === "PUT" ? "PUT" : "CALL")
      : pool.tradeType;
    const displayStake = myParticipant ? myParticipant.amount : (pool.totalCollected || 0);
    const durationSec = pool.tradeDurationSeconds || 60;

    return [
      {
        id: `pool_overlay_${pool.id}`,
        userId: currentUser?.id || "pool",
        userEmail: currentUser?.email || "",
        userName: currentUser?.name || "Pool",
        tradeType: displaySide,
        stake: displayStake,
        entryPrice: pool.entryPrice,
        exitPrice: null,
        payoutPercentage: pool.isCallPutPool
          ? Math.round((100 - (pool.commissionRate ?? 5)) * 100) / 100
          : (pool.expectedReturn ?? 15),
        expectedPayout: displayStake,
        profitOrLoss: null,
        startTime: pool.tradeStartedAt,
        endTime: pool.tradeExpiresAt,
        durationSeconds: durationSec,
        status: "RUNNING",
        assetPair: pool.assetPair || assetPair,
        tradingSymbol: pool.tradingSymbol || tradingSymbol,
        drawRule: "REFUND"
      }
    ];
  }, [pool, currentUser, assetPair, tradingSymbol]);

  if (!isOpen) return null;

  const isUserParticipating = (pool && currentUser) ? !!pool.participants[currentUser.id] : false;
  const isPoolWaiting = pool ? pool.status === "WAITING" : false;
  const isPoolActive = pool ? pool.status === "ACTIVE" : false;
  const isPoolCompleted = pool ? pool.status === "COMPLETED" : false;

  const activeRemainingSec =
    isPoolActive && pool?.tradeExpiresAt
      ? Math.max(0, Math.ceil((new Date(pool.tradeExpiresAt).getTime() - nowMs) / 1000))
      : 0;

  const durationBadgeLabel =
    pool?.tradeDurationSeconds === 30
      ? "30s"
      : pool?.tradeDurationSeconds === 180
      ? "3m"
      : pool?.tradeDurationSeconds === 300
      ? "5m"
      : pool?.tradeDurationSeconds === 60
      ? "1m"
      : timeframe;

  const handlePlaceTradeFromChart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pool || !currentUser) return;
    setTradeError(null);
    setTradeSuccess(null);

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setTradeError("⚠️ Internet Disconnected! Please check your internet connection to place trades.");
      return;
    }

    if (!riskConfirmed) {
      setTradeError("Please tick the risk acknowledgement box before placing trade.");
      return;
    }

    if (pool.isCallPutPool && isUserParticipating) {
      setTradeError(`You already joined this CALL/PUT pool on ${existingChartSide || "CALL"} (Fixed Entry ₹${fixedEntry}).`);
      return;
    }

    const amt = pool.isFreePool ? 0 : pool.isCallPutPool ? fixedEntry : parseInt(tradeAmount);
    if (!pool.isFreePool) {
      if (isNaN(amt) || amt <= 0) {
        setTradeError("Please enter a valid trade amount.");
        return;
      }
      const avail = currentUser.availableBalance ?? currentUser.balance;
      if (amt > avail) {
        setTradeError(`Insufficient Available Balance (₹${avail.toFixed(2)}).`);
        return;
      }
    }

    setIsPlacingTrade(true);
    try {
      const effectiveSide = pool.isCallPutPool ? (existingChartSide || chartSide) : undefined;
      await joinTradePool(pool.id, currentUser.id, amt, effectiveSide);
      setTradeSuccess(
        pool.isCallPutPool
          ? `Placed ₹${amt} on ${effectiveSide} side in ${pool.assetPair || pool.symbol}!`
          : `Trade placed successfully on ${pool.assetPair || pool.symbol}!`
      );
      setRiskConfirmed(false);
      if (onJoinSuccess) onJoinSuccess();
    } catch (err: any) {
      setTradeError(sanitizeErrorMessage(err, "Failed to place trade."));
    } finally {
      setIsPlacingTrade(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-1.5 sm:p-4 bg-slate-900/50 dark:bg-slate-950/85 backdrop-blur-md animate-fade-in overflow-y-auto">
      <div className={`relative bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col transition-all duration-300 my-auto ${
        isFullWidth ? "w-full h-[98vh]" : "w-full max-w-5xl h-[92vh] sm:h-[88vh]"
      }`}>

        {/* Header Bar */}
        <div className="p-3 sm:p-4 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 sm:p-2 bg-indigo-50 dark:bg-indigo-600/20 border border-indigo-200 dark:border-indigo-500/30 text-indigo-600 dark:text-indigo-400 rounded-xl shrink-0">
              <BarChart2 className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <h3 className="text-xs sm:text-base font-bold text-slate-900 dark:text-white font-display truncate">
                  Shared Live Feed: <span className="text-indigo-600 dark:text-indigo-400 font-mono">{assetPair}</span>
                </h3>
                {pool?.isCallPutPool ? (
                  <span className="px-1.5 py-0.5 text-[9px] sm:text-[10px] font-extrabold rounded uppercase font-mono bg-violet-100 dark:bg-violet-500/20 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-500/40 shrink-0">
                    CALL vs PUT
                  </span>
                ) : (
                  <span className={`px-1.5 py-0.5 text-[9px] sm:text-[10px] font-extrabold rounded uppercase font-mono shrink-0 ${
                    tradeType === "CALL"
                      ? "bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/40"
                      : "bg-rose-50 dark:bg-rose-500/20 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-500/40"
                  }`}>
                    {tradeType}
                  </span>
                )}
                <span className="bg-amber-50 dark:bg-slate-800 text-amber-700 dark:text-amber-300 text-[9px] sm:text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border border-amber-200 dark:border-slate-700 shrink-0">
                  Expiry: {durationBadgeLabel}
                </span>
                {livePrice > 0 && (
                  <span className="bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-mono font-bold px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-500/30 shrink-0">
                    Live: {formatAssetPrice(livePrice, tradingSymbol, decimals)}
                  </span>
                )}
              </div>

              {isPoolActive && pool?.entryPrice ? (
                <div className="flex items-center gap-2.5 mt-0.5 text-[10px] sm:text-[11px] font-mono text-slate-600 dark:text-slate-300 flex-wrap">
                  <span className="text-amber-600 dark:text-amber-400 font-bold flex items-center gap-1">
                    <Lock className="h-3 w-3" /> Entry: {formatAssetPrice(pool.entryPrice, tradingSymbol, decimals)}
                  </span>
                  <span className="text-indigo-600 dark:text-indigo-300 font-bold flex items-center gap-1">
                    <Clock className="h-3 w-3" /> {Math.floor(activeRemainingSec / 60)}:{(activeRemainingSec % 60).toString().padStart(2, "0")} left
                  </span>
                  {livePrice > 0 && (
                    <span className={`font-black ${
                      livePrice > pool.entryPrice
                        ? "text-emerald-600 dark:text-emerald-400"
                        : livePrice < pool.entryPrice
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-amber-600 dark:text-amber-300"
                    }`}>
                      {livePrice > pool.entryPrice
                        ? "CALL LEADING ↗"
                        : livePrice < pool.entryPrice
                        ? "PUT LEADING ↘"
                        : "AT ENTRY (DRAW)"}
                    </span>
                  )}
                </div>
              ) : isPoolCompleted && pool?.entryPrice && pool?.exitPrice ? (
                <div className="flex items-center gap-2.5 mt-0.5 text-[10px] sm:text-[11px] font-mono text-slate-600 dark:text-slate-300 flex-wrap">
                  <span>Entry: <strong className="text-slate-900 dark:text-white">{formatAssetPrice(pool.entryPrice, tradingSymbol, decimals)}</strong></span>
                  <span>→</span>
                  <span>Close: <strong className="text-slate-900 dark:text-white">{formatAssetPrice(pool.exitPrice, tradingSymbol, decimals)}</strong></span>
                  {pool.outcome?.winningSide && (
                    <span className={`px-1.5 py-0.2 rounded font-black ${
                      pool.outcome.winningSide === "DRAW"
                        ? "bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300"
                        : pool.outcome.winningSide === "CALL"
                        ? "bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400"
                        : "bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-400"
                    }`}>
                      {pool.outcome.winningSide === "DRAW" ? "DRAW" : `${pool.outcome.winningSide} WON`}
                    </span>
                  )}
                </div>
              ) : scheduledExecutionTime ? (
                <div className="flex items-center gap-1 mt-0.5 text-[10px] sm:text-[11px] text-amber-600 dark:text-amber-400 font-medium truncate">
                  <Clock className="h-3 w-3 text-amber-500 shrink-0" />
                  <span className="truncate">{scheduledExecutionTime}</span>
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setIsFullWidth(!isFullWidth)}
              className="p-1.5 sm:p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-xl transition-all cursor-pointer hidden sm:block"
              title={isFullWidth ? "Standard Size" : "Full Screen"}
            >
              {isFullWidth ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 sm:p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-xl transition-all cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Shared Live Chart Engine (Reuses the exact QuotexProChart + livePriceService from Solo Options Trading) */}
        <div className="flex-1 bg-white dark:bg-slate-950 relative overflow-y-auto min-h-[300px]">
          <QuotexProChart
            currentSymbol={tradingSymbol}
            currentPairName={assetPair}
            decimals={decimals}
            payoutPercentage={
              pool?.isCallPutPool
                ? Math.round((100 - (pool.commissionRate ?? 5)) * 100) / 100
                : (pool?.expectedReturn ?? 15)
            }
            activeTrades={chartActiveOverlay}
            isDarkMode={isDarkTheme}
            showWsFeedBadge={true}
            className="h-full mb-0"
          />
        </div>

        {/* Direct Trade Placement Bar inside Chart Modal (only while Funding is OPEN) */}
        {pool && currentUser && isPoolWaiting && (
          <div className="p-3 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 shrink-0">
            {pool.isCallPutPool && isUserParticipating ? (
              <div className="flex items-center justify-between gap-2 flex-wrap px-3 py-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 rounded-xl text-xs">
                <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-bold">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    Joined <strong className="uppercase">{existingChartSide || "CALL"}</strong> • Fixed Entry <strong className="font-mono">₹{fixedEntry}</strong> Locked
                  </span>
                </div>
                <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                  1 Entry per Trader • Waiting for Pool Start
                </span>
              </div>
            ) : (
            <form onSubmit={handlePlaceTradeFromChart} className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                <div className="flex items-center gap-2">
                  <Zap className="h-4 w-4 text-amber-500 dark:text-amber-400 animate-pulse shrink-0" />
                  <span className="font-bold text-slate-900 dark:text-white text-xs">
                    {pool.isCallPutPool ? `Join CALL/PUT Pool (Fixed ₹${fixedEntry})` : "Join Pool from Shared Live Chart"}
                  </span>
                  {isUserParticipating && (
                    <span className="bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 text-[10px] font-extrabold px-2 py-0.5 rounded-full uppercase">
                      ✓ Joined
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                  Available Bal: <strong className="text-emerald-600 dark:text-emerald-400 font-extrabold">₹{(currentUser ? (currentUser.availableBalance ?? currentUser.balance ?? 0) : 0).toFixed(2)}</strong>
                </div>
              </div>

              {tradeError && (
                <div className="p-2 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-semibold rounded-lg flex items-center gap-1.5">
                  <AlertCircle className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400 shrink-0" />
                  <span>{tradeError}</span>
                </div>
              )}

              {tradeSuccess && (
                <div className="p-2 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold rounded-lg flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>{tradeSuccess}</span>
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                {pool.isCallPutPool && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setChartSide("CALL")}
                      className={`px-3 py-2 rounded-xl text-xs font-black cursor-pointer border transition-colors ${
                        chartSide === "CALL"
                          ? "bg-emerald-600 border-emerald-600 text-white shadow-xs"
                          : "bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-slate-700"
                      }`}
                    >
                      CALL ↗
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartSide("PUT")}
                      className={`px-3 py-2 rounded-xl text-xs font-black cursor-pointer border transition-colors ${
                        chartSide === "PUT"
                          ? "bg-rose-600 border-rose-600 text-white shadow-xs"
                          : "bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-slate-700"
                      }`}
                    >
                      PUT ↘
                    </button>
                  </div>
                )}
                {pool.isFreePool ? (
                  <div className="text-xs font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-3 py-2 rounded-xl flex-1">
                    Free Entry Trade (₹0 Fee)
                  </div>
                ) : pool.isCallPutPool ? (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 bg-violet-50 dark:bg-violet-950/50 border border-violet-200 dark:border-violet-700/70 rounded-xl flex-1 text-xs font-bold text-violet-900 dark:text-violet-200">
                    <span className="flex items-center gap-1.5">
                      <Lock className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                      Fixed Entry Fee
                    </span>
                    <span className="font-mono font-black text-amber-600 dark:text-amber-300">₹{fixedEntry}</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 flex-1 min-w-0">
                    <div className="relative flex-1">
                      <span className="absolute left-3 top-2.5 text-slate-400 dark:text-slate-500 font-mono text-xs font-bold">₹</span>
                      <input
                        type="number"
                        min={pool.minContribution}
                        value={tradeAmount}
                        onChange={(e) => setTradeAmount(e.target.value)}
                        placeholder={`Min ₹${pool.minContribution}`}
                        className="w-full pl-7 pr-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div className="flex gap-1 shrink-0">
                      {[100, 500, 1000].map((quickAmt) => (
                        <button
                          key={quickAmt}
                          type="button"
                          onClick={() => setTradeAmount(quickAmt.toString())}
                          className="px-2 py-2 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-lg text-[10px] font-bold font-mono transition-colors cursor-pointer"
                        >
                          ₹{quickAmt}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <label className="flex items-center gap-1.5 text-[10.5px] text-slate-600 dark:text-slate-400 cursor-pointer select-none shrink-0 py-1 sm:py-0">
                  <input
                    type="checkbox"
                    checked={riskConfirmed}
                    onChange={(e) => setRiskConfirmed(e.target.checked)}
                    className="accent-indigo-600 dark:accent-indigo-500 h-3.5 w-3.5 rounded cursor-pointer"
                  />
                  <span>Confirm Trade Risk</span>
                </label>

                <button
                  type="submit"
                  disabled={isPlacingTrade}
                  className="py-2.5 px-5 bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white text-xs font-extrabold rounded-xl transition-all shadow-md cursor-pointer shrink-0 disabled:opacity-50 flex items-center justify-center gap-1.5"
                >
                  <TrendingUp className="h-4 w-4" />
                  <span>
                    {isPlacingTrade
                      ? "Executing..."
                      : pool.isCallPutPool
                      ? `Join ${chartSide} (₹${fixedEntry})`
                      : isUserParticipating
                      ? "Add More Funds"
                      : "Place Trade Now"}
                  </span>
                </button>
              </div>
            </form>
            )}
          </div>
        )}

        {/* Footer info bar */}
        <div className="p-2.5 sm:p-3 bg-slate-100/90 dark:bg-slate-950/90 border-t border-slate-200 dark:border-slate-800 text-[10px] sm:text-[11px] text-slate-600 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 font-mono">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping"></span>
            <span className="truncate">Connected to Solo Options Live TradingView Price Feed (Server-Validated)</span>
          </div>
          <span className="text-[10px] text-slate-500 font-mono">
            Symbol: <code className="text-slate-800 dark:text-slate-300 font-semibold">{tradingSymbol}</code>
          </span>
        </div>

      </div>
    </div>
  );
};
