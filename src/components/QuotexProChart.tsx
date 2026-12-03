import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  BarChart2,
  TrendingUp,
  TrendingDown,
  Clock,
  Zap,
  Maximize2,
  Minimize2,
  RefreshCw,
  Sliders,
  Eye,
  EyeOff,
  Activity,
  Layers,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Sparkles,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Play,
  Settings,
  Plus
} from "lucide-react";
import { livePriceService, formatAssetPrice, SUPPORTED_SOLO_ASSETS } from "../services/livePriceService";
import { SoloTrade } from "../types";
import {
  DrawingToolType,
  DrawingObject,
  DrawingPoint,
  DrawingStyle,
  IndicatorConfig,
  IndicatorType
} from "../types/chart";
import { calculateIndicator, DEFAULT_INDICATOR_CONFIGS } from "../chart/indicators/calculator";
import {
  hitTestDrawing,
  renderDrawing,
  snapPointToCandles,
  ChartCoordinateTransform
} from "../chart/drawing/drawingEngine";
import { DrawingToolbar } from "../chart/drawing/DrawingToolbar";
import { DrawingSettingsModal } from "../chart/drawing/DrawingSettingsModal";
import { IndicatorsModal } from "../chart/indicators/IndicatorsModal";
import { IndicatorPanel } from "../chart/indicators/IndicatorPanel";
import {
  loadGlobalIndicators,
  saveGlobalIndicators,
  loadSymbolDrawings,
  saveSymbolDrawings,
  loadChartState,
  saveChartState
} from "../chart/persistence/chartPersistence";

export interface Candle {
  time: number; // timestamp in ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  pattern?: string;
  signal?: "CALL" | "PUT";
}

/**
 * Real-time Candlestick Pattern Detector
 * Computes price action patterns (Hammer, Shooting Star, Doji, Marubozu, Engulfing, etc.)
 * live on tick updates and on completed candle rolls.
 */
export function detectCandlePattern(
  c: Candle,
  prevCandle?: Candle
): { pattern?: string; signal?: "CALL" | "PUT" } {
  if (!c || c.open <= 0 || c.close <= 0 || c.high <= 0 || c.low <= 0) {
    return {};
  }
  const range = c.high - c.low;
  if (range <= 0) return {};

  const body = Math.abs(c.close - c.open);
  const isBullish = c.close >= c.open;
  const upperShadow = c.high - Math.max(c.open, c.close);
  const lowerShadow = Math.min(c.open, c.close) - c.low;
  const bodyRatio = body / range;
  const upperRatio = upperShadow / range;
  const lowerRatio = lowerShadow / range;

  // 1. Hammer (Bullish Reversal: Long lower shadow, small body near top, minimal upper wick)
  if (lowerRatio >= 0.55 && bodyRatio <= 0.35 && upperRatio <= 0.15) {
    return { pattern: "Hammer 🔨", signal: "CALL" };
  }

  // 2. Inverted Hammer / Shooting Star (Long upper shadow, small body near bottom)
  if (upperRatio >= 0.55 && bodyRatio <= 0.35 && lowerRatio <= 0.15) {
    if (isBullish) {
      return { pattern: "Inv Hammer 🔨", signal: "CALL" };
    } else {
      return { pattern: "Shooting Star 🌠", signal: "PUT" };
    }
  }

  // 3. Dragonfly Doji (Open ≈ Close ≈ High, very long lower shadow)
  if (bodyRatio <= 0.08 && lowerRatio >= 0.65 && upperRatio <= 0.10) {
    return { pattern: "Dragonfly 🧗", signal: "CALL" };
  }

  // 4. Gravestone Doji (Open ≈ Close ≈ Low, very long upper shadow)
  if (bodyRatio <= 0.08 && upperRatio >= 0.65 && lowerRatio <= 0.10) {
    return { pattern: "Gravestone 🪦", signal: "PUT" };
  }

  // 5. Classic Doji (Virtually no body, balanced upper & lower shadows)
  if (bodyRatio <= 0.08 && upperRatio >= 0.22 && lowerRatio >= 0.22) {
    return { pattern: "Doji ⚖️" };
  }

  // 6. Bullish Marubozu (Massive solid green body, virtually no wicks)
  if (isBullish && bodyRatio >= 0.82) {
    return { pattern: "Bull Marubozu 🟢", signal: "CALL" };
  }

  // 7. Bearish Marubozu (Massive solid red body, virtually no wicks)
  if (!isBullish && bodyRatio >= 0.82) {
    return { pattern: "Bear Marubozu 🔴", signal: "PUT" };
  }

  // 8. Bullish Engulfing
  if (prevCandle && prevCandle.close < prevCandle.open && isBullish) {
    if (c.open <= prevCandle.close && c.close >= prevCandle.open && body > (prevCandle.open - prevCandle.close)) {
      return { pattern: "Bull Engulfing 🚀", signal: "CALL" };
    }
  }

  // 9. Bearish Engulfing
  if (prevCandle && prevCandle.close > prevCandle.open && !isBullish) {
    if (c.open >= prevCandle.close && c.close <= prevCandle.open && body > (prevCandle.close - prevCandle.open)) {
      return { pattern: "Bear Engulfing 💥", signal: "PUT" };
    }
  }

  // 10. Spinning Top
  if (bodyRatio >= 0.10 && bodyRatio <= 0.35 && upperRatio >= 0.22 && lowerRatio >= 0.22) {
    return { pattern: "Spinning Top 🌪️" };
  }

  return {};
}

interface QuotexProChartProps {
  currentSymbol: string;
  currentPairName: string;
  decimals?: number;
  payoutPercentage?: number;
  activeTrades?: SoloTrade[];
  onSelectAsset?: (symbol: string, pair: string) => void;
  onPlaceQuickTrade?: (type: "CALL" | "PUT") => void;
  className?: string;
  isDarkMode?: boolean;
  showWsFeedBadge?: boolean;
}

function isCorruptedCombCandleSet(list: Candle[]): boolean {
  if (!list || list.length < 5) return false;
  // If more than 20% of candles have needle wicks but virtually zero body, it is a legacy Yahoo fake barcode candle set
  const combCount = list.filter((c) => Math.abs(c.high - c.low) > 0.00008 && Math.abs(c.open - c.close) < 0.00002).length;
  return combCount / list.length > 0.2;
}

export const QuotexProChart: React.FC<QuotexProChartProps> = ({
  currentSymbol,
  currentPairName,
  decimals = 5,
  payoutPercentage = 85,
  activeTrades = [],
  onSelectAsset,
  onPlaceQuickTrade,
  className = "",
  isDarkMode,
  showWsFeedBadge = true
}) => {
  // Chart Display Configuration
  const [timeframeSec, setTimeframeSec] = useState<number>(60); // 5, 15, 30, 60, 300, 900
  const [chartType, setChartType] = useState<"candles" | "area">("candles");
  const [showSignals, setShowSignals] = useState<boolean>(true);
  const [showPatternLabels, setShowPatternLabels] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("chart_show_pattern_labels");
      return saved !== null ? saved === "true" : false; // Default OFF as requested by user
    } catch (_) {
      return false;
    }
  });
  const [showActiveTrades, setShowActiveTrades] = useState<boolean>(true);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<"quotex" | "tradingview">("quotex");

  // Technical Indicators State (Applied Globally across all Assets and Timeframes)
  const [indicators, setIndicators] = useState<IndicatorConfig[]>(() => {
    return loadGlobalIndicators();
  });
  const [isIndicatorsModalOpen, setIsIndicatorsModalOpen] = useState<boolean>(false);

  // Drawings State (Persisted per Symbol and Timeframe)
  const [drawings, setDrawings] = useState<DrawingObject[]>(() => {
    return loadSymbolDrawings(currentSymbol, 60);
  });
  const [activeDrawingTool, setActiveDrawingTool] = useState<DrawingToolType>("cursor");
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [isDrawingSettingsOpen, setIsDrawingSettingsOpen] = useState<boolean>(false);
  const [isMagnetEnabled, setIsMagnetEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem("chart_drawing_magnet") === "true";
    } catch (_) {
      return false;
    }
  });

  const handleToggleMagnet = useCallback(() => {
    setIsMagnetEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("chart_drawing_magnet", String(next));
      } catch (_) {}
      return next;
    });
  }, []);

  // Undo / Redo stacks
  const [undoStack, setUndoStack] = useState<DrawingObject[][]>([]);
  const [redoStack, setRedoStack] = useState<DrawingObject[][]>([]);

  // Canvas & Interaction States
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [canvasWidth, setCanvasWidth] = useState<number>(800);
  const paddingRightRef = useRef<number>(66);
  const stableScaleWidthRef = useRef<{ symbol: string; width: number }>({ symbol: "", width: 46 });
  const candlesRef = useRef<Candle[]>([]);
  const [candlesVersion, setCandlesVersion] = useState<number>(0);
  const hoverDataRef = useRef<{ candle: Candle | null; x: number; y: number; price: number | null } | null>(null);

  // Zoom & Pan offset
  const [visibleCandlesCount, setVisibleCandlesCount] = useState<number>(45);
  const [panOffset, setPanOffset] = useState<number>(0);
  const isDraggingRef = useRef<boolean>(false);
  const dragStartXRef = useRef<number>(0);
  const dragStartOffsetRef = useRef<number>(0);

  // Drawing in progress interaction state
  const drawingInProgressRef = useRef<DrawingObject | null>(null);
  const drawingStartPointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const draggingHandleIndexRef = useRef<number | null>(null);
  const isDraggingDrawingBodyRef = useRef<boolean>(false);
  const dragDrawingAnchorRef = useRef<DrawingPoint | null>(null);
  const lastTapTimeRef = useRef<number>(0);

  // Live Price & Tick Tracking
  const [livePrice, setLivePrice] = useState<number>(() => {
    return livePriceService.getPrice(currentSymbol) || 100;
  });
  const [prevPrice, setPrevPrice] = useState<number>(livePrice);
  const [candleSecondsRemaining, setCandleSecondsRemaining] = useState<number>(60);
  const [candleCountdown, setCandleCountdown] = useState<string>("00:00");
  const candleCountdownRef = useRef<string>("00:00");
  const [latencyMs, setLatencyMs] = useState<number>(15);
  const [isLoadingCandles, setIsLoadingCandles] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(() => livePriceService.isOnline());
  const isOnlineRef = useRef<boolean>(livePriceService.isOnline());
  const syncMissingKlinesRef = useRef<() => void>(() => {});
  const smoothScaleMinRef = useRef<number | null>(null);
  const smoothScaleMaxRef = useRef<number | null>(null);

  useEffect(() => {
    const unsubNet = livePriceService.subscribeNetworkStatus((online) => {
      const wasOffline = !isOnlineRef.current;
      setIsOnline(online);
      isOnlineRef.current = online;
      if (wasOffline && online) {
        syncMissingKlinesRef.current();
      }
    });

    const handleOnline = () => {
      setIsOnline(true);
      isOnlineRef.current = true;
      syncMissingKlinesRef.current();
    };
    const handleOffline = () => {
      setIsOnline(false);
      isOnlineRef.current = false;
      setCandleCountdown("OFFLINE");
      candleCountdownRef.current = "OFFLINE";
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      unsubNet();
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // Live Candle Rollover Engine: Closes completed candles and opens new candles at exact second boundaries
  const rolloverCandleIfNeeded = useCallback((nowSec: number, currentPrice: number) => {
    const currentCandlePeriodSec = Math.floor(nowSec / timeframeSec) * timeframeSec;
    const all = candlesRef.current;
    if (all.length === 0) return;
    const last = all[all.length - 1];
    if (!last) return;

    if (last.time < currentCandlePeriodSec) {
      // 1. Finalize completed candle
      last.high = Math.max(last.open, last.high, last.close);
      last.low = Math.min(last.open, last.low, last.close);
      const prev = all.length >= 2 ? all[all.length - 2] : undefined;
      const pat = detectCandlePattern(last, prev);
      last.pattern = pat.pattern;
      last.signal = pat.signal;

      if (currentCandlePeriodSec - last.time <= timeframeSec) {
        // Standard single candle rollover: new candle opens exactly at last.close
        const openP = last.close > 0 ? last.close : currentPrice;
        all.push({
          time: currentCandlePeriodSec,
          open: openP,
          high: Math.max(openP, currentPrice),
          low: Math.min(openP, currentPrice),
          close: currentPrice,
          volume: 1
        });
        while (all.length > 300) all.shift();
        const cacheKey = `${currentSymbol}_${timeframeSec}`;
        candleHistoryCacheRef.current.set(cacheKey, [...all]);
        setCandlesVersion((v) => v + 1);
      } else {
        // Gap was larger than 1 candle (e.g. app was in background on mobile or network dropped).
        // Do NOT fabricate flat horizontal dot candles — immediately pull real missed candles from server/exchange!
        syncMissingKlinesRef.current();
      }
    }
  }, [timeframeSec, currentSymbol]);

  // Live Candle Countdown Timer & Wall-Clock Heartbeat Synchronizer
  // Counts down from (timeframeSec - 1) down to 00:00 (exact candle close)
  useEffect(() => {
    let lastStaleSyncTriggerMs = 0;

    const updateCountdown = () => {
      if (!isOnlineRef.current) {
        setCandleCountdown("OFFLINE");
        candleCountdownRef.current = "OFFLINE";
        return;
      }
      const now = livePriceService.getExchangeTime();
      const nowSec = Math.floor(now / 1000);
      const elapsed = nowSec % timeframeSec;
      const remaining = Math.max(0, (timeframeSec - 1) - elapsed);
      setCandleSecondsRemaining(remaining);
      const mins = Math.floor(remaining / 60);
      const secs = remaining % 60;
      const formatted = `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
      setCandleCountdown(formatted);
      candleCountdownRef.current = formatted;

      const activeP = targetPriceRef.current || renderPriceRef.current || 0;
      const expectedKey = `${currentSymbol}_${timeframeSec}`;
      if (activeP > 0 && loadedKeyRef.current === expectedKey) {
        const isLiveFeedFresh = livePriceService.isPriceFresh(currentSymbol, 6000);
        if (isLiveFeedFresh && !livePriceService.isCentralStreamConnected()) {
          rolloverCandleIfNeeded(nowSec, activeP);
        } else if (
          !isLiveFeedFresh &&
          typeof document !== "undefined" &&
          document.visibilityState === "visible" &&
          Date.now() - lastStaleSyncTriggerMs > 4500
        ) {
          // Live stream is stale (e.g. zombie mobile socket) — revive socket & pull real candles instead of drawing flat dots
          lastStaleSyncTriggerMs = Date.now();
          livePriceService.reconnectAndRefresh(false);
          syncMissingKlinesRef.current();
        }
      }
    };

    updateCountdown();
    const interval = setInterval(updateCountdown, 250);
    return () => clearInterval(interval);
  }, [currentSymbol, timeframeSec, rolloverCandleIfNeeded]);

  // 60/120 FPS Frame-Rate-Independent Smooth Interpolation Refs (Binomo-style fluid candle glide)
  const renderPriceRef = useRef<number>(livePrice);
  const targetPriceRef = useRef<number>(livePrice);
  const renderHighRef = useRef<number>(0);
  const renderLowRef = useRef<number>(0);
  const renderActiveCandleTimeRef = useRef<number>(0);
  const lastRenderFrameTsRef = useRef<number>(0);

  // Touch & Pointer gesture tracking state
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef<number>(45);
  const dragStartYRef = useRef<number>(0);
  const isHorizontalPanRef = useRef<boolean>(false);

  // Active Symbol, Timeframe, Loaded Cache Key, Monotonic Request Sequence & Outlier Protection Refs
  const activeSymbolRef = useRef<string>(currentSymbol);
  const activeTimeframeRef = useRef<number>(timeframeSec);
  const loadedKeyRef = useRef<string>("");
  const switchSeqRef = useRef<number>(0);
  const lastValidPricesBySymbolRef = useRef<Map<string, number>>(new Map());
  const candleHistoryCacheRef = useRef<Map<string, Candle[]>>(new Map());

  // Coordinate transform cached ref for drawing engine
  const transformRef = useRef<ChartCoordinateTransform>({
    timeToX: () => 0,
    xToTime: () => 0,
    priceToY: () => 0,
    yToPrice: () => 0,
    candleWidth: 10,
    width: 800,
    height: 400
  });

  const canvasSizeRef = useRef<{ width: number; height: number }>({ width: 800, height: 400 });

  // Track container width and height for responsive indicator sub-panels and high-performance canvas sizing
  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
          canvasSizeRef.current = {
            width: entry.contentRect.width,
            height: entry.contentRect.height
          };
          setCanvasWidth(entry.contentRect.width);
        }
      }
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  // Filter active trades strictly for currently viewed asset
  const matchingActiveTrades = useMemo(() => {
    const cleanCur = currentSymbol.toUpperCase().replace(/^(BINANCE:|OANDA:|FX:|TVC:|CAPITALCOM:|CURRENCYCOM:|GLOBALPRIME:|FX_IDC:|FOREXCOM:|NSE:|DERIV:)/, "").replace(/[^A-Z0-9]/g, "");
    return activeTrades.filter((t) => {
      const cleanTradeSym = (t.tradingSymbol || "").toUpperCase().replace(/^(BINANCE:|OANDA:|FX:|TVC:|CAPITALCOM:|CURRENCYCOM:|GLOBALPRIME:|FX_IDC:|FOREXCOM:|NSE:|DERIV:)/, "").replace(/[^A-Z0-9]/g, "");
      const cleanTradePair = (t.assetPair || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      return (
        cleanTradeSym === cleanCur ||
        cleanTradePair.includes(cleanCur) ||
        cleanCur.includes(cleanTradeSym) ||
        t.tradingSymbol === currentSymbol ||
        t.assetPair === currentPairName
      );
    });
  }, [activeTrades, currentSymbol, currentPairName]);

  const matchingActiveTradesRef = useRef(matchingActiveTrades);
  useEffect(() => {
    matchingActiveTradesRef.current = matchingActiveTrades;
  }, [matchingActiveTrades]);

  const drawingsRef = useRef(drawings);
  useEffect(() => {
    drawingsRef.current = drawings;
  }, [drawings]);

  const selectedDrawingIdRef = useRef(selectedDrawingId);
  useEffect(() => {
    selectedDrawingIdRef.current = selectedDrawingId;
  }, [selectedDrawingId]);

  // Load symbol and timeframe specific drawings on change (active indicators remain intact across all pairs/timeframes)
  useEffect(() => {
    const symDrawings = loadSymbolDrawings(currentSymbol, timeframeSec);
    setDrawings(symDrawings);
    setSelectedDrawingId(null);
    drawingInProgressRef.current = null;
    setUndoStack([]);
    setRedoStack([]);
  }, [currentSymbol, timeframeSec]);

  // Save drawings state for current symbol and timeframe
  const saveDrawingsState = useCallback(
    (newDrawings: DrawingObject[]) => {
      saveSymbolDrawings(currentSymbol, newDrawings, timeframeSec);
    },
    [currentSymbol, timeframeSec]
  );

  // Undo / Redo helpers
  const pushUndoState = useCallback(
    (newDrawings: DrawingObject[]) => {
      setUndoStack((prev) => [...prev.slice(-20), drawings]);
      setRedoStack([]);
      setDrawings(newDrawings);
      saveDrawingsState(newDrawings);
    },
    [drawings, saveDrawingsState]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev, drawings]);
    setDrawings(previous);
    saveDrawingsState(previous);
  }, [undoStack, drawings, saveDrawingsState]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev, drawings]);
    setDrawings(next);
    saveDrawingsState(next);
  }, [redoStack, drawings, saveDrawingsState]);

  // Delete selected drawing
  const handleDeleteSelectedDrawing = useCallback(() => {
    if (!selectedDrawingId) return;
    const filtered = drawings.filter((d) => d.id !== selectedDrawingId);
    pushUndoState(filtered);
    setSelectedDrawingId(null);
    setIsDrawingSettingsOpen(false);
  }, [selectedDrawingId, drawings, pushUndoState]);

  // Delete all drawings
  const handleDeleteAllDrawings = useCallback(() => {
    drawingInProgressRef.current = null;
    draggingHandleIndexRef.current = null;
    isDraggingDrawingBodyRef.current = false;
    dragDrawingAnchorRef.current = null;
    setSelectedDrawingId(null);
    setIsDrawingSettingsOpen(false);
    setActiveDrawingTool("cursor");
    pushUndoState([]);
  }, [pushUndoState]);

  // Indicator Handlers (Applied across all assets & timeframes)
  const handleAddIndicator = useCallback(
    (type: IndicatorType, presetParams?: Record<string, any>) => {
      const template = DEFAULT_INDICATOR_CONFIGS[type];
      if (!template) return;
      const newConfig: IndicatorConfig = {
        id: `${type.toLowerCase()}_${Date.now()}`,
        ...template,
        params: { ...template.params, ...(presetParams || {}) }
      };
      setIndicators((prev) => {
        const updated = [...prev, newConfig];
        saveGlobalIndicators(updated);
        return updated;
      });
    },
    []
  );

  const handleUpdateIndicator = useCallback(
    (config: IndicatorConfig) => {
      setIndicators((prev) => {
        const updated = prev.map((ind) => (ind.id === config.id ? config : ind));
        saveGlobalIndicators(updated);
        return updated;
      });
    },
    []
  );

  const handleRemoveIndicator = useCallback(
    (id: string) => {
      setIndicators((prev) => {
        const updated = prev.filter((ind) => ind.id !== id);
        saveGlobalIndicators(updated);
        return updated;
      });
    },
    []
  );

  const handleToggleIndicatorVisibility = useCallback(
    (id: string) => {
      setIndicators((prev) => {
        const updated = prev.map((ind) => (ind.id === id ? { ...ind, visible: !ind.visible } : ind));
        saveGlobalIndicators(updated);
        return updated;
      });
    },
    []
  );

  const handleResetIndicator = useCallback(
    (id: string) => {
      const ind = indicators.find((i) => i.id === id);
      if (!ind) return;
      const template = DEFAULT_INDICATOR_CONFIGS[ind.type];
      if (!template) return;
      const resetConfig: IndicatorConfig = {
        ...ind,
        params: { ...template.params },
        styles: { ...template.styles }
      };
      handleUpdateIndicator(resetConfig);
    },
    [indicators, handleUpdateIndicator]
  );

  const handleResizeIndicatorPanel = useCallback(
    (id: string, height: number) => {
      setIndicators((prev) => {
        const updated = prev.map((ind) => (ind.id === id ? { ...ind, panelHeight: height } : ind));
        saveGlobalIndicators(updated);
        return updated;
      });
    },
    []
  );

  // Overlay Indicators calculation
  const overlayIndicatorsResults = useMemo(() => {
    const activeOverlays = indicators.filter((ind) => ind.visible && ind.isOverlay);
    return activeOverlays.map((ind) => ({
      config: ind,
      result: calculateIndicator(ind, candlesRef.current)
    }));
  }, [indicators, candlesVersion, currentSymbol, timeframeSec, livePrice]);

  const overlayIndicatorsResultsRef = useRef(overlayIndicatorsResults);
  useEffect(() => {
    overlayIndicatorsResultsRef.current = overlayIndicatorsResults;
  }, [overlayIndicatorsResults]);

  // Sub-panel indicators
  const subPanelIndicators = useMemo(() => {
    return indicators.filter((ind) => ind.visible && !ind.isOverlay);
  }, [indicators]);

  // Initialize Real Market Candle History dynamically with strict per-(symbol, timeframe) isolation
  useEffect(() => {
    let isCancelled = false;
    const currentSeq = ++switchSeqRef.current;

    // 1. Save PREVIOUS (symbol, timeframe) candles under their TRUE previous key BEFORE updating active refs!
    if (loadedKeyRef.current && candlesRef.current.length > 0) {
      candleHistoryCacheRef.current.set(loadedKeyRef.current, [...candlesRef.current]);
    }

    activeSymbolRef.current = currentSymbol;
    activeTimeframeRef.current = timeframeSec;
    setPanOffset(0);
    smoothScaleMinRef.current = null;
    smoothScaleMaxRef.current = null;
    renderHighRef.current = 0;
    renderLowRef.current = 0;
    renderActiveCandleTimeRef.current = 0;
    lastRenderFrameTsRef.current = 0;

    // Guarantee active real-time tick subscriptions for the selected symbol
    livePriceService.subscribeSymbolToTradingView(currentSymbol);
    livePriceService.subscribeSymbolToDeriv(currentSymbol);

    const initialPrice = livePriceService.getPrice(currentSymbol) || 0;
    if (initialPrice > 0) {
      lastValidPricesBySymbolRef.current.set(currentSymbol, initialPrice);
      renderPriceRef.current = initialPrice;
      targetPriceRef.current = initialPrice;
      setLivePrice(initialPrice);
    }

    const cacheKey = `${currentSymbol}_${timeframeSec}`;
    const localHistory = candleHistoryCacheRef.current.get(cacheKey);

    let hasImmediateCandles = false;
    if (localHistory && localHistory.length >= 2) {
      const lastCandle = localHistory[localHistory.length - 1];
      const firstValidClose = lastCandle ? lastCandle.close : 0;
      const isCombCorrupted = isCorruptedCombCandleSet(localHistory);
      const nowSec = Math.floor(livePriceService.getExchangeTime() / 1000);
      const isNotStale = lastCandle && nowSec - lastCandle.time <= timeframeSec * 2;

      // Verify EVERY cached candle strictly matches THIS timeframeSec (zero cross-timeframe contamination!)
      let isTimeframeAligned = true;
      for (let i = 0; i < localHistory.length; i++) {
        if (localHistory[i].time % timeframeSec !== 0) {
          isTimeframeAligned = false;
          break;
        }
        if (i > 0 && localHistory[i].time - localHistory[i - 1].time < timeframeSec) {
          isTimeframeAligned = false;
          break;
        }
      }

      // Verify cached candles belong to this symbol & timeframe
      const isCacheValid =
        !isCombCorrupted &&
        isTimeframeAligned &&
        isNotStale &&
        (initialPrice <= 0 || (firstValidClose > 0 && Math.abs(firstValidClose - initialPrice) / initialPrice < 0.15));

      if (isCacheValid) {
        candlesRef.current = [...localHistory];
        loadedKeyRef.current = cacheKey;
        setCandlesVersion((v) => v + 1);
        hasImmediateCandles = true;
      } else {
        candleHistoryCacheRef.current.delete(cacheKey);
      }
    }

    if (!hasImmediateCandles) {
      candlesRef.current = [];
      loadedKeyRef.current = "";
      setCandlesVersion((v) => v + 1);
      setIsLoadingCandles(true);
    }

    const safetyTimer = setTimeout(() => {
      if (!isCancelled) {
        setIsLoadingCandles(false);
      }
    }, 600);

    const loadRealKlines = async () => {
      try {
        // ALWAYS fetch canonical Central Server klines for this exact (symbol, timeframeSec)
        const rawCandles = await livePriceService.fetchHistoricalKlines(currentSymbol, timeframeSec, 250, true);
        if (
          isCancelled ||
          switchSeqRef.current !== currentSeq ||
          activeSymbolRef.current !== currentSymbol ||
          activeTimeframeRef.current !== timeframeSec
        ) {
          return;
        }

        if (rawCandles && rawCandles.length > 0) {
          const formatted: Candle[] = [];
          for (let i = 0; i < rawCandles.length; i++) {
            const c = rawCandles[i];
            if (!c || isNaN(c.open) || isNaN(c.close) || c.open <= 0 || c.close <= 0) continue;

            const open = Number(c.open);
            const close = Number(c.close);
            const rawHigh = Number(c.high);
            const rawLow = Number(c.low);
            const rawTime = Number(c.time);
            const timeSec = rawTime > 10000000000 ? Math.floor(rawTime / 1000) : Math.floor(rawTime);

            // Strictly enforce timeframe alignment so misaligned bars can never pollute this chart
            if (timeSec % timeframeSec !== 0) continue;

            const high = Math.max(open, close, isFinite(rawHigh) ? rawHigh : open);
            const low = Math.min(open, close, isFinite(rawLow) && rawLow > 0 ? rawLow : open);

            const candleObj: Candle = {
              time: timeSec,
              open,
              high,
              low,
              close,
              volume: Number(c.volume) || 1
            };
            const prev = formatted.length > 0 ? formatted[formatted.length - 1] : undefined;
            const pat = detectCandlePattern(candleObj, prev);
            candleObj.pattern = pat.pattern;
            candleObj.signal = pat.signal;
            formatted.push(candleObj);
          }

          if (formatted.length > 0) {
            const activeLive = livePriceService.getPrice(currentSymbol);
            const nowSec = Math.floor(livePriceService.getExchangeTime() / 1000);
            const currentCandlePeriodSec = Math.floor(nowSec / timeframeSec) * timeframeSec;

            // Central Server-Authoritative Merge (Binomo & Quotex Standard):
            // Server-locked closed candles (< currentCandlePeriodSec) are the SINGLE source of truth
            // for this exact (symbol, timeframeSec). Never mix candles from another timeframe!
            const mergedMap = new Map<number, Candle>();
            const isSameLoadedKey = loadedKeyRef.current === cacheKey;
            const currentCandles = isSameLoadedKey ? (candlesRef.current || []) : [];

            formatted.forEach((c) => {
              if (c.time < currentCandlePeriodSec) {
                mergedMap.set(c.time, { ...c });
              }
            });

            const mergedList = Array.from(mergedMap.values()).sort((a, b) => a.time - b.time);

            // Current active forming candle (>= currentCandlePeriodSec)
            const activeServerCandle = formatted.find((c) => c.time === currentCandlePeriodSec);
            const activeClientCandle = currentCandles.find((c) => c.time === currentCandlePeriodSec);
            const prevClosed = mergedList.length > 0 ? mergedList[mergedList.length - 1] : undefined;
            const openP = activeServerCandle?.open || (prevClosed ? prevClosed.close : (activeClientCandle?.open || activeLive || 100));
            const curP = activeServerCandle?.close || (activeLive && activeLive > 0 ? activeLive : (activeClientCandle?.close || openP));

            const activeCandle: Candle = {
              time: currentCandlePeriodSec,
              open: openP,
              high: Math.max(openP, curP, activeServerCandle?.high || openP, activeClientCandle?.high || openP),
              low: Math.min(openP, curP, activeServerCandle?.low || curP, activeClientCandle?.low || curP),
              close: curP,
              volume: Math.max(activeServerCandle?.volume || 1, activeClientCandle?.volume || 1)
            };
            const pat = detectCandlePattern(activeCandle, prevClosed);
            activeCandle.pattern = pat.pattern;
            activeCandle.signal = pat.signal;
            mergedList.push(activeCandle);

            while (mergedList.length > 300) mergedList.shift();

            const finalPrice = activeCandle.close;
            lastValidPricesBySymbolRef.current.set(currentSymbol, finalPrice);
            renderPriceRef.current = finalPrice;
            targetPriceRef.current = finalPrice;
            setLivePrice(finalPrice);

            candlesRef.current = mergedList;
            loadedKeyRef.current = cacheKey;
            candleHistoryCacheRef.current.set(cacheKey, [...mergedList]);
            setCandlesVersion((v) => v + 1);
          }
        }
      } catch (err) {
        console.warn("Failed to load historical klines:", err);
      } finally {
        if (!isCancelled) {
          setIsLoadingCandles(false);
        }
      }
    };

    loadRealKlines();
    return () => {
      isCancelled = true;
      clearTimeout(safetyTimer);
      setIsLoadingCandles(false);
    };
  }, [currentSymbol, timeframeSec]);

  // App / Tab Resume Synchronizer (Visibility & Focus)
  const syncMissingKlines = useCallback(async () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    try {
      const raw = await livePriceService.fetchHistoricalKlines(currentSymbol, timeframeSec, 250, true);
      const expectedKey = `${currentSymbol}_${timeframeSec}`;
      if (raw && raw.length > 0 && activeSymbolRef.current === currentSymbol && activeTimeframeRef.current === timeframeSec) {
        const activeLivePrice = livePriceService.getPrice(currentSymbol);
        const nowSec = Math.floor(livePriceService.getExchangeTime() / 1000);
        const currentPeriodSec = Math.floor(nowSec / timeframeSec) * timeframeSec;

        const mergedMap = new Map<number, Candle>();

        // 1. Seed existing candles ONLY if they belong to this exact (symbol, timeframeSec)
        if (loadedKeyRef.current === expectedKey) {
          const existing = candlesRef.current;
          existing.forEach((ex) => {
            if (ex.time % timeframeSec === 0) {
              mergedMap.set(ex.time, { ...ex });
            }
          });
        }

        // 2. Authoritatively sync server-locked closed candles (< currentPeriodSec)
        raw.forEach((c) => {
          const rawTime = Number(c.time);
          const timeSec = rawTime > 10000000000 ? Math.floor(rawTime / 1000) : Math.floor(rawTime);
          if (timeSec % timeframeSec !== 0) return;
          const o = Number(c.open);
          const cl = Number(c.close);
          const h = Math.max(o, cl, Number(c.high) || o);
          const l = Math.min(o, cl, Number(c.low) > 0 ? Number(c.low) : o);
          if (timeSec < currentPeriodSec || !mergedMap.has(timeSec)) {
            mergedMap.set(timeSec, {
              time: timeSec,
              open: o,
              high: h,
              low: l,
              close: cl,
              volume: Number(c.volume) || 1
            });
          } else {
            const ex = mergedMap.get(timeSec)!;
            ex.high = Math.max(ex.high, h);
            ex.low = Math.min(ex.low > 0 ? ex.low : l, l);
            ex.close = cl;
            ex.volume = Math.max(ex.volume || 1, Number(c.volume) || 1);
          }
        });

        // 3. Sort chronologically
        const sorted = Array.from(mergedMap.values()).sort((a, b) => a.time - b.time);

        // 4. Ensure current active forming candle exists with locked open price
        if (sorted.length > 0) {
          const lastCandle = sorted[sorted.length - 1];
          if (lastCandle.time === currentPeriodSec) {
            if (activeLivePrice && activeLivePrice > 0) {
              lastCandle.close = activeLivePrice;
              lastCandle.high = Math.max(lastCandle.open, lastCandle.high, activeLivePrice);
              lastCandle.low = Math.min(lastCandle.open, lastCandle.low, activeLivePrice);
            }
          } else if (lastCandle.time < currentPeriodSec) {
            const prevClose = lastCandle.close;
            const curP = activeLivePrice && activeLivePrice > 0 ? activeLivePrice : prevClose;
            sorted.push({
              time: currentPeriodSec,
              open: prevClose,
              high: Math.max(prevClose, curP),
              low: Math.min(prevClose, curP),
              close: curP,
              volume: 1
            });
          }
        }

        while (sorted.length > 300) sorted.shift();
        candlesRef.current = sorted;
        loadedKeyRef.current = expectedKey;
        candleHistoryCacheRef.current.set(expectedKey, [...sorted]);
        setCandlesVersion((v) => v + 1);
      }
    } catch (e) {
      console.warn("Silent resume sync error:", e);
    }
  }, [currentSymbol, timeframeSec]);

  useEffect(() => {
    syncMissingKlinesRef.current = syncMissingKlines;
  }, [syncMissingKlines]);

  useEffect(() => {
    let followUpTimer: ReturnType<typeof setTimeout> | null = null;
    let lastResumeHandledMs = 0;

    const triggerBinomoInstantResume = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastResumeHandledMs < 600) return;
      lastResumeHandledMs = now;

      // 1. Force-teardown any zombie half-open mobile WebSockets and open fresh streams immediately
      livePriceService.clearCandleCache(currentSymbol, timeframeSec);
      livePriceService.reconnectAndRefresh(true);

      // 2. Immediately fetch real missed candles from server/exchange
      syncMissingKlines();

      // 3. Follow-up sync 1.2s later to guarantee freshly closed background candles are locked in cleanly
      if (followUpTimer) clearTimeout(followUpTimer);
      followUpTimer = setTimeout(() => {
        if (typeof document === "undefined" || document.visibilityState === "visible") {
          syncMissingKlines();
        }
      }, 1200);
    };

    document.addEventListener("visibilitychange", triggerBinomoInstantResume);
    window.addEventListener("focus", triggerBinomoInstantResume);
    window.addEventListener("pageshow", triggerBinomoInstantResume);
    window.addEventListener("online", triggerBinomoInstantResume);

    return () => {
      if (followUpTimer) clearTimeout(followUpTimer);
      document.removeEventListener("visibilitychange", triggerBinomoInstantResume);
      window.removeEventListener("focus", triggerBinomoInstantResume);
      window.removeEventListener("pageshow", triggerBinomoInstantResume);
      window.removeEventListener("online", triggerBinomoInstantResume);
    };
  }, [syncMissingKlines, currentSymbol, timeframeSec]);

  // Subscribe to Central Server Authoritative Stream (/ws/market) + Seamless Fallback Price Stream
  useEffect(() => {
    let lastUiUpdate = 0;
    let lastCentralTickMs = 0;

    const normalizeSym = (s: string) => {
      const c = (s || "")
        .toUpperCase()
        .replace(/^(FX:|OANDA:|TVC:|CURRENCYCOM:|BINANCE:|NSE:|FX_IDC:|DERIV:|CAPITALCOM:|FOREXCOM:)/, "")
        .replace(/[^A-Z0-9]/g, "");
      if (c === "GOLD") return "XAUUSD";
      if (c === "SILVER") return "XAGUSD";
      if (c === "OIL" || c === "CRUDE") return "USOIL";
      return c;
    };
    const expectedCleanSym = normalizeSym(currentSymbol);
    const toSec = (t: number) => (t > 10000000000 ? Math.floor(t / 1000) : Math.floor(t));

    // 1. PRIMARY: Central Server Authoritative WebSocket Stream (Exact Server OHLC Wicks & Immutable Lock)
    const expectedCacheKey = `${currentSymbol}_${timeframeSec}`;
    const unsubCentral = livePriceService.subscribeCentralCandleStream(currentSymbol, timeframeSec, (evt) => {
      if (!isOnlineRef.current || (typeof navigator !== "undefined" && !navigator.onLine)) return;
      if (activeSymbolRef.current !== currentSymbol || activeTimeframeRef.current !== timeframeSec) return;
      if (evt.symbol !== expectedCleanSym || evt.timeframeSec !== timeframeSec) return;

      lastCentralTickMs = Date.now();

      const price = evt.price && evt.price > 0 ? evt.price : (evt.activeCandle?.close || evt.nextActive?.close || 0);
      if (price > 0 && isFinite(price)) {
        targetPriceRef.current = price;
        lastValidPricesBySymbolRef.current.set(currentSymbol, price);

        const now = Date.now();
        if (now - lastUiUpdate > 60) {
          lastUiUpdate = now;
          setLivePrice(price);
          setPrevPrice((old) => (old !== price ? old : price));
        }
      }

      if (loadedKeyRef.current !== expectedCacheKey) return;
      const all = candlesRef.current;

      // A. Server Tick / Initial Subscribe Snapshot -> Apply exact server activeCandle OHLC wicks
      if ((evt.type === "tick" || evt.type === "subscribed") && evt.activeCandle) {
        const ac = evt.activeCandle;
        const tSec = toSec(ac.time);
        if (ac.open > 0 && ac.close > 0) {
          const high = Math.max(ac.open, ac.high, ac.close);
          const low = Math.min(ac.open, ac.low > 0 ? ac.low : ac.open, ac.close);

          if (all.length > 0) {
            const last = all[all.length - 1];
            if (last.time === tSec) {
              // Exact server-authoritative OHLC ensures EVERY micro-wick captured on server renders identically!
              last.open = ac.open;
              last.high = high;
              last.low = low;
              last.close = ac.close;
              last.volume = Math.max(last.volume || 1, ac.volume || 1);
              const prev = all.length >= 2 ? all[all.length - 2] : undefined;
              const pat = detectCandlePattern(last, prev);
              last.pattern = pat.pattern;
              last.signal = pat.signal;
            } else if (tSec > last.time) {
              const newBar: Candle = {
                time: tSec,
                open: ac.open,
                high,
                low,
                close: ac.close,
                volume: ac.volume || 1
              };
              const pat = detectCandlePattern(newBar, last);
              newBar.pattern = pat.pattern;
              newBar.signal = pat.signal;
              all.push(newBar);
              if (all.length > 300) all.shift();
              setCandlesVersion((v) => v + 1);
            }
          }
        }
      }

      // B. Server Immutable Candle Close Event -> Lock closed candle OHLC + open exact next active candle!
      if (evt.type === "candle_closed" && evt.candle) {
        const cc = evt.candle;
        const closedSec = toSec(cc.time);
        const lockedBar: Candle = {
          time: closedSec,
          open: cc.open,
          high: Math.max(cc.open, cc.high, cc.close),
          low: Math.min(cc.open, cc.low > 0 ? cc.low : cc.open, cc.close),
          close: cc.close,
          volume: cc.volume || 1
        };

        const existingIdx = all.findIndex((c) => c.time === closedSec);
        if (existingIdx >= 0) {
          const prev = existingIdx > 0 ? all[existingIdx - 1] : undefined;
          const pat = detectCandlePattern(lockedBar, prev);
          lockedBar.pattern = pat.pattern;
          lockedBar.signal = pat.signal;
          all[existingIdx] = lockedBar;
        } else {
          const prev = all.length > 0 ? all[all.length - 1] : undefined;
          const pat = detectCandlePattern(lockedBar, prev);
          lockedBar.pattern = pat.pattern;
          lockedBar.signal = pat.signal;
          all.push(lockedBar);
          all.sort((a, b) => a.time - b.time);
        }

        if (evt.nextActive) {
          const na = evt.nextActive;
          const nextSec = toSec(na.time);
          const nextBar: Candle = {
            time: nextSec,
            open: na.open,
            high: Math.max(na.open, na.high, na.close),
            low: Math.min(na.open, na.low > 0 ? na.low : na.open, na.close),
            close: na.close,
            volume: na.volume || 1
          };
          const patNext = detectCandlePattern(nextBar, lockedBar);
          nextBar.pattern = patNext.pattern;
          nextBar.signal = patNext.signal;

          const nextIdx = all.findIndex((c) => c.time === nextSec);
          if (nextIdx >= 0) {
            all[nextIdx] = nextBar;
          } else {
            all.push(nextBar);
          }
        }

        while (all.length > 300) all.shift();
        candleHistoryCacheRef.current.set(`${currentSymbol}_${timeframeSec}`, [...all]);
        setCandlesVersion((v) => v + 1);
      }
    });

    // 2. FALLBACK: Generic price subscription (only drives candles if Central WS is disconnected or quiet > 3s)
    const unsub = livePriceService.subscribe((prices) => {
      if (!isOnlineRef.current || (typeof navigator !== "undefined" && !navigator.onLine)) {
        return;
      }
      if (livePriceService.isCentralStreamConnected() && Date.now() - lastCentralTickMs < 12000) {
        return;
      }
      if (loadedKeyRef.current !== expectedCacheKey) {
        return;
      }
      const newPrice = prices[currentSymbol] ?? livePriceService.getPrice(currentSymbol);
      if (typeof newPrice === "number" && !isNaN(newPrice) && isFinite(newPrice) && newPrice > 0) {
        targetPriceRef.current = newPrice;
        lastValidPricesBySymbolRef.current.set(currentSymbol, newPrice);

        const now = livePriceService.getExchangeTime();
        if (now - lastUiUpdate > 80) {
          lastUiUpdate = now;
          setLivePrice(newPrice);
          setPrevPrice((old) => (old !== newPrice ? old : newPrice));
        }

        const all = candlesRef.current;
        if (all.length > 0) {
          const last = all[all.length - 1];
          if (last && last.close > 0 && Math.abs(newPrice - last.close) / last.close > 0.25) {
            return;
          }

          const nowSec = Math.floor(now / 1000);
          rolloverCandleIfNeeded(nowSec, newPrice);

          const currentActive = all[all.length - 1];
          if (currentActive) {
            currentActive.close = newPrice;
            currentActive.high = Math.max(currentActive.open, currentActive.high, newPrice);
            if (currentActive.low <= 0 || isNaN(currentActive.low)) {
              currentActive.low = Math.min(currentActive.open, newPrice);
            } else {
              currentActive.low = Math.min(currentActive.open, currentActive.low, newPrice);
            }
            currentActive.volume = (currentActive.volume || 1) + 1;
            const prev = all.length >= 2 ? all[all.length - 2] : undefined;
            const pat = detectCandlePattern(currentActive, prev);
            currentActive.pattern = pat.pattern;
            currentActive.signal = pat.signal;
          }
        }
      }
    });

    return () => {
      unsubCentral();
      unsub();
    };
  }, [currentSymbol, timeframeSec]);

  // Main Canvas Rendering Engine
  useEffect(() => {
    let animId: number;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    const renderChart = () => {
      const dpr = window.devicePixelRatio || 1;
      let width = canvasSizeRef.current.width;
      let height = canvasSizeRef.current.height;
      if (width <= 0 || height <= 0) {
        const rect = canvas.getBoundingClientRect();
        width = rect.width || 800;
        height = rect.height || 400;
        canvasSizeRef.current = { width, height };
      }
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Frame-rate-independent exponential smoothing (Binomo/Quotex fluid glide on both 60Hz and 120Hz displays)
      const nowFrameTs = performance.now();
      const dtSec =
        lastRenderFrameTsRef.current > 0
          ? Math.min(0.05, Math.max(0.001, (nowFrameTs - lastRenderFrameTsRef.current) / 1000))
          : 0.016;
      lastRenderFrameTsRef.current = nowFrameTs;

      const priceSmoothAlpha = 1 - Math.exp(-9.5 * dtSec);
      const wickSmoothAlpha = 1 - Math.exp(-11.0 * dtSec);
      const scaleSmoothAlpha = 1 - Math.exp(-7.0 * dtSec);

      const currentTarget = targetPriceRef.current || livePrice;
      if (
        !isFinite(renderPriceRef.current) ||
        renderPriceRef.current <= 0 ||
        (currentTarget > 0 && Math.abs(renderPriceRef.current - currentTarget) / currentTarget > 0.03)
      ) {
        renderPriceRef.current = currentTarget;
      } else {
        renderPriceRef.current += (currentTarget - renderPriceRef.current) * priceSmoothAlpha;
      }
      const activeDrawPrice = renderPriceRef.current;

      // Stabilized price scale measurement (prevents subpixel jitter and unwanted candle shifting on canvas)
      // Using benchmark digit string (all '8's) so character measurement is 100% constant across price ticks
      const sampleDrawPrice = activeDrawPrice > 0 ? activeDrawPrice : (livePrice || 100);
      const sampleFormatted = formatAssetPrice(sampleDrawPrice, currentSymbol, decimals);
      const benchmarkStr = sampleFormatted.replace(/\d/g, "8");

      ctx.font = "bold 9.5px JetBrains Mono, monospace";
      const measuredPriceWidth = Math.ceil(ctx.measureText(benchmarkStr).width);

      // Lock width per symbol; only adapt if the symbol changes or character count changes significantly
      if (
        stableScaleWidthRef.current.symbol !== currentSymbol ||
        Math.abs(stableScaleWidthRef.current.width - measuredPriceWidth) >= 3 ||
        stableScaleWidthRef.current.width < measuredPriceWidth
      ) {
        stableScaleWidthRef.current = {
          symbol: currentSymbol,
          width: Math.max(measuredPriceWidth, stableScaleWidthRef.current.symbol === currentSymbol ? stableScaleWidthRef.current.width : measuredPriceWidth)
        };
      }

      const stableWidth = stableScaleWidthRef.current.width;
      // Exactly 1px space on both sides of the number:
      // Left side: 1px space between border and number
      // Right side: 1px space between number and right edge
      const paddingRight = stableWidth + 2;
      const pillWidth = paddingRight;
      paddingRightRef.current = paddingRight;

      const paddingBottom = 26;
      const chartWidth = width - paddingRight;
      const chartHeight = height - paddingBottom;

      // 1. Background (Quotex Deep Slate Navy)
      const isDark = document.documentElement.classList.contains("dark");
      ctx.fillStyle = isDark ? "#0D111A" : "#FFFFFF";
      ctx.fillRect(0, 0, width, height);

      // Subtle atmospheric gradient in dark mode
      if (isDark) {
        const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
        bgGrad.addColorStop(0, "#0E131E");
        bgGrad.addColorStop(1, "#0A0D14");
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, width, height);
      }

      const allCandles = candlesRef.current;
      if (allCandles.length === 0) {
        ctx.restore();
        animId = requestAnimationFrame(renderChart);
        return;
      }

      // Smooth active candle high/low wick interpolation WITHOUT mutating authoritative server candle OHLC
      const lastC = allCandles[allCandles.length - 1];
      if (lastC && activeDrawPrice > 0) {
        const targetHigh = Math.max(lastC.open, lastC.high, lastC.close, activeDrawPrice);
        const targetLow = Math.min(lastC.open, lastC.low > 0 ? lastC.low : lastC.open, lastC.close, activeDrawPrice);

        if (renderActiveCandleTimeRef.current !== lastC.time || !isFinite(renderHighRef.current) || renderHighRef.current <= 0) {
          renderActiveCandleTimeRef.current = lastC.time;
          // Start newly opened candle cleanly at its open/current price so body & wicks grow fluidly tick-by-tick
          renderHighRef.current = Math.max(lastC.open, activeDrawPrice);
          renderLowRef.current = Math.min(lastC.open, activeDrawPrice);
        } else {
          // Smoothly glide wicks toward real server-captured high/low extremes
          renderHighRef.current = Math.max(
            lastC.open,
            activeDrawPrice,
            renderHighRef.current + (targetHigh - renderHighRef.current) * wickSmoothAlpha
          );
          renderLowRef.current = Math.min(
            lastC.open,
            activeDrawPrice,
            renderLowRef.current + (targetLow - renderLowRef.current) * wickSmoothAlpha
          );
        }
      }

      // Viewport slice based on zoom & pan
      const totalCandles = allCandles.length;
      const count = Math.min(visibleCandlesCount, totalCandles);
      const endIndex = Math.max(count, Math.min(totalCandles, totalCandles - panOffset));
      const startIndex = Math.max(0, endIndex - count);
      const visibleCandles = allCandles.slice(startIndex, endIndex);

      if (visibleCandles.length === 0) {
        ctx.restore();
        animId = requestAnimationFrame(renderChart);
        return;
      }

      // Min & Max Price Calculation with dynamic volatility floor
      let minP = Infinity;
      let maxP = -Infinity;

      visibleCandles.forEach((c, idx) => {
        const isLast = idx === visibleCandles.length - 1 && panOffset === 0;
        const cHigh = isLast
          ? Math.max(c.open, activeDrawPrice, renderHighRef.current > 0 ? renderHighRef.current : c.high)
          : c.high;
        const cLow = isLast
          ? Math.min(c.open, activeDrawPrice, renderLowRef.current > 0 ? renderLowRef.current : c.low)
          : c.low;

        if (isFinite(cLow) && isFinite(cHigh) && cLow > 0 && cHigh >= cLow) {
          if (cLow < minP) minP = cLow;
          if (cHigh > maxP) maxP = cHigh;
        }
      });

      if (isFinite(activeDrawPrice) && activeDrawPrice > 0) {
        if (activeDrawPrice < minP) minP = activeDrawPrice;
        if (activeDrawPrice > maxP) maxP = activeDrawPrice;
      }

      if (!isFinite(minP) || minP <= 0 || minP === Infinity) minP = activeDrawPrice * 0.999;
      if (!isFinite(maxP) || maxP <= 0 || maxP === -Infinity) maxP = activeDrawPrice * 1.001;

      // Matching active trades
      matchingActiveTradesRef.current.forEach((t) => {
        if (isFinite(t.entryPrice) && t.entryPrice > 0 && Math.abs(t.entryPrice - activeDrawPrice) / activeDrawPrice < 0.15) {
          if (t.entryPrice < minP) minP = t.entryPrice;
          if (t.entryPrice > maxP) maxP = t.entryPrice;
        }
      });

      // Quotex Pro Dynamic Volatility Floor (prevents squishing or excessive flattening)
      const minDynamicSpan = activeDrawPrice * (activeDrawPrice > 1000 ? 0.0001 : activeDrawPrice > 50 ? 0.0003 : 0.00008);
      let pRange = maxP - minP;
      if (pRange < minDynamicSpan) {
        const mid = (maxP + minP) / 2;
        minP = mid - minDynamicSpan / 2;
        maxP = mid + minDynamicSpan / 2;
        pRange = minDynamicSpan;
      }

      const pBuffer = pRange * 0.14;
      const targetScaleMin = minP - pBuffer;
      const targetScaleMax = maxP + pBuffer;

      // Binomo & Quotex Frame-Rate-Independent Smooth Scale Damping
      if (smoothScaleMinRef.current === null || !isFinite(smoothScaleMinRef.current)) {
        smoothScaleMinRef.current = targetScaleMin;
        smoothScaleMaxRef.current = targetScaleMax;
      } else {
        smoothScaleMinRef.current += (targetScaleMin - smoothScaleMinRef.current) * scaleSmoothAlpha;
        smoothScaleMaxRef.current += (targetScaleMax - smoothScaleMaxRef.current) * scaleSmoothAlpha;
      }

      const scaleMin = smoothScaleMinRef.current;
      const scaleMax = smoothScaleMaxRef.current;
      const scaleRange = Math.max(scaleMax - scaleMin, 0.00001);

      const getY = (price: number) => {
        return chartHeight - ((price - scaleMin) / scaleRange) * chartHeight;
      };

      const getPriceFromY = (y: number) => {
        return scaleMin + ((chartHeight - y) / chartHeight) * scaleRange;
      };

      const liveY = getY(activeDrawPrice);

      // Quotex Right-Headroom: compact 1.5 empty slots so active candle sits naturally near price axis
      const rightEmptySlots = panOffset === 0 ? 1.5 : 0;
      const totalSlotCount = visibleCandles.length + rightEmptySlots;
      const candleWidth = chartWidth / totalSlotCount;
      const barWidth = Math.max(3.5, Math.min(24, candleWidth * 0.74));

      // Coordinate transform for drawing engine with continuous sub-pixel smoothness and millisecond normalization
      const toMs = (t: number) => (t > 0 && t < 10000000000 ? t * 1000 : t);
      const firstCandleMs = toMs(visibleCandles[0].time);
      const lastCandleMs = toMs(visibleCandles[visibleCandles.length - 1].time);
      const timeframeMs = timeframeSec * 1000;

      const timeToX = (time: number) => {
        const tMs = toMs(time);
        if (tMs <= firstCandleMs) {
          const diff = (tMs - firstCandleMs) / timeframeMs;
          return diff * candleWidth + candleWidth / 2;
        }
        if (tMs >= lastCandleMs) {
          const diff = (tMs - lastCandleMs) / timeframeMs;
          return (visibleCandles.length - 1 + diff) * candleWidth + candleWidth / 2;
        }
        for (let i = 0; i < visibleCandles.length - 1; i++) {
          const t0 = toMs(visibleCandles[i].time);
          const t1 = toMs(visibleCandles[i + 1].time);
          if (tMs >= t0 && tMs <= t1) {
            const span = t1 - t0 || timeframeMs;
            const frac = (tMs - t0) / span;
            return (i + frac) * candleWidth + candleWidth / 2;
          }
        }
        const ratio = (tMs - firstCandleMs) / (lastCandleMs - firstCandleMs || 1);
        return ratio * (visibleCandles.length * candleWidth - candleWidth) + candleWidth / 2;
      };

      const xToTime = (x: number) => {
        const floatIdx = (x - candleWidth / 2) / candleWidth;
        if (floatIdx <= 0) {
          return firstCandleMs + floatIdx * timeframeMs;
        }
        if (floatIdx >= visibleCandles.length - 1) {
          return lastCandleMs + (floatIdx - (visibleCandles.length - 1)) * timeframeMs;
        }
        const baseIdx = Math.floor(floatIdx);
        const frac = floatIdx - baseIdx;
        const t0 = toMs(visibleCandles[baseIdx].time);
        const nextTime = visibleCandles[baseIdx + 1]?.time;
        const t1 = nextTime ? toMs(nextTime) : (t0 + timeframeMs);
        return t0 + frac * (t1 - t0);
      };

      transformRef.current = {
        timeToX,
        xToTime,
        priceToY: getY,
        yToPrice: getPriceFromY,
        candleWidth,
        width: chartWidth,
        height: chartHeight
      };

      const currentHover = hoverDataRef.current;

      // 2. Background Grid (Quotex Clean Precision Grid)
      if (showGrid) {
        ctx.strokeStyle = isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(0, 0, 0, 0.05)";
        ctx.lineWidth = 1;

        const stepHeight = 32;
        const gridSteps = Math.max(9, Math.min(15, Math.floor(chartHeight / stepHeight)));
        for (let i = 0; i <= gridSteps; i++) {
          const gPrice = scaleMin + (scaleRange / gridSteps) * i;
          const gY = getY(gPrice);
          if (gY < 8 || gY > chartHeight - 8) continue;

          ctx.beginPath();
          ctx.moveTo(0, gY);
          ctx.lineTo(chartWidth, gY);
          ctx.stroke();

          // Flexible collision prevention: do not draw grid price text if it collides with or overlaps
          // the live price pill, the countdown timer badge, or an active crosshair pill
          const pillTop = liveY - 12;
          const pillBottom = liveY + 30;
          if (gY >= pillTop && gY <= pillBottom) continue;
          if (currentHover && Math.abs(gY - currentHover.y) < 12) continue;

          ctx.fillStyle = isDark ? "rgba(148, 163, 184, 0.6)" : "rgba(71, 85, 105, 0.85)";
          ctx.font = "9.5px JetBrains Mono, monospace";
          ctx.textAlign = "right";
          ctx.textBaseline = "middle";
          // 1px space from right edge: with text width = measuredPriceWidth, space to chartWidth border is also exactly 1px
          ctx.fillText(formatAssetPrice(gPrice, currentSymbol, decimals), width - 1, gY);
        }

        // Vertical divider at right chart border
        ctx.strokeStyle = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.08)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(chartWidth, 0);
        ctx.lineTo(chartWidth, chartHeight);
        ctx.stroke();

        const timeStep = Math.max(1, Math.floor(visibleCandles.length / 5));
        for (let i = 0; i < visibleCandles.length; i += timeStep) {
          const x = i * candleWidth + candleWidth / 2;
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, chartHeight);
          ctx.stroke();

          const c = visibleCandles[i];
          const stamp = c.time > 10000000000 ? c.time : c.time * 1000;
          const timeStr = new Date(stamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
          ctx.fillStyle = isDark ? "rgba(148, 163, 184, 0.5)" : "rgba(71, 85, 105, 0.75)";
          ctx.font = "9px JetBrains Mono, monospace";
          ctx.textAlign = "center";
          ctx.fillText(timeStr, x, height - 8);
        }
      }

      // 3. Technical Overlay Indicators (EMA, SMA, VWAP, Supertrend, Bollinger Bands)
      overlayIndicatorsResultsRef.current.forEach(({ config, result }) => {
        if (!result.values) return;

        if (config.type === "BollingerBands") {
          const upper = result.values.upper;
          const middle = result.values.middle;
          const lower = result.values.lower;

          if (upper && lower) {
            ctx.fillStyle = "rgba(56, 189, 248, 0.06)";
            ctx.beginPath();
            visibleCandles.forEach((_, i) => {
              const gIdx = startIndex + i;
              const u = upper[gIdx];
              if (u !== null && u !== undefined) {
                const x = i * candleWidth + candleWidth / 2;
                const y = getY(u);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
            });
            for (let i = visibleCandles.length - 1; i >= 0; i--) {
              const gIdx = startIndex + i;
              const l = lower[gIdx];
              if (l !== null && l !== undefined) {
                const x = i * candleWidth + candleWidth / 2;
                ctx.lineTo(x, getY(l));
              }
            }
            ctx.closePath();
            ctx.fill();
          }

          [
            { arr: middle, style: config.styles.middle || { color: "#38bdf8", lineWidth: 1.5 } },
            { arr: upper, style: config.styles.upper || { color: "#38bdf8", lineWidth: 1, lineStyle: "dashed" } },
            { arr: lower, style: config.styles.lower || { color: "#38bdf8", lineWidth: 1, lineStyle: "dashed" } }
          ].forEach(({ arr, style }) => {
            if (!arr) return;
            ctx.strokeStyle = style.color || "#38bdf8";
            ctx.lineWidth = style.lineWidth || 1;
            if (style.lineStyle === "dashed") ctx.setLineDash([4, 4]);
            else ctx.setLineDash([]);

            ctx.beginPath();
            let started = false;
            visibleCandles.forEach((_, i) => {
              const gIdx = startIndex + i;
              const val = arr[gIdx];
              if (val !== null && val !== undefined) {
                const x = i * candleWidth + candleWidth / 2;
                const y = getY(val);
                if (!started) {
                  ctx.moveTo(x, y);
                  started = true;
                } else {
                  ctx.lineTo(x, y);
                }
              }
            });
            ctx.stroke();
            ctx.setLineDash([]);
          });
        } else if (config.type === "Supertrend") {
          const st = result.values.supertrend;
          const dir = result.values.direction;
          if (st && dir) {
            ctx.lineWidth = config.styles.supertrend?.lineWidth || 2;
            let prevD = 0;

            for (let i = 0; i < visibleCandles.length; i++) {
              const gIdx = startIndex + i;
              const val = st[gIdx];
              const d = dir[gIdx] || 1;
              if (val === null || val === undefined) continue;

              const x = i * candleWidth + candleWidth / 2;
              const y = getY(val);

              ctx.strokeStyle = d === 1 ? "#10b981" : "#ef4444";
              if (i === 0 || d !== prevD) {
                ctx.beginPath();
                ctx.moveTo(x, y);
              } else {
                ctx.lineTo(x, y);
                ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(x, y);
              }
              prevD = d;
            }
          }
        } else if (config.type === "Fractals") {
          const up = result.values.up;
          const down = result.values.down;
          const upColor = config.styles.up?.color || "#10b981";
          const downColor = config.styles.down?.color || "#ef4444";
          const size = Math.max(5, Math.min(9, candleWidth * 0.45));

          visibleCandles.forEach((_, i) => {
            const gIdx = startIndex + i;
            const x = i * candleWidth + candleWidth / 2;

            // Up Fractal: Peak above candle high
            const upVal = up ? up[gIdx] : null;
            if (upVal !== null && upVal !== undefined) {
              const y = getY(upVal) - 4;
              ctx.fillStyle = upColor;
              ctx.beginPath();
              ctx.moveTo(x, y - size * 1.3);
              ctx.lineTo(x - size, y);
              ctx.lineTo(x + size, y);
              ctx.closePath();
              ctx.fill();
            }

            // Down Fractal: Trough below candle low
            const downVal = down ? down[gIdx] : null;
            if (downVal !== null && downVal !== undefined) {
              const y = getY(downVal) + 4;
              ctx.fillStyle = downColor;
              ctx.beginPath();
              ctx.moveTo(x, y + size * 1.3);
              ctx.lineTo(x - size, y);
              ctx.lineTo(x + size, y);
              ctx.closePath();
              ctx.fill();
            }
          });
        } else if (config.type === "ParabolicSAR") {
          const sar = result.values.sar;
          const dir = result.values.direction;
          if (sar && dir) {
            const bullColor = config.styles.bullish?.color || "#10b981";
            const bearColor = config.styles.bearish?.color || "#ef4444";
            const baseWidth = config.styles.bullish?.lineWidth || config.styles.bearish?.lineWidth || 2;
            const dotRadius = Math.max(2, Math.min(4.8, baseWidth * 1.15));

            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, chartWidth, chartHeight);
            ctx.clip();

            visibleCandles.forEach((_, i) => {
              const gIdx = startIndex + i;
              const val = sar[gIdx];
              const d = dir[gIdx];
              if (val === null || val === undefined) return;

              const x = i * candleWidth + candleWidth / 2;
              const y = getY(val);
              const color = d === -1 ? bearColor : bullColor;

              ctx.fillStyle = color;
              ctx.beginPath();
              ctx.arc(x, y, dotRadius, 0, Math.PI * 2);
              ctx.fill();

              ctx.strokeStyle = isDark ? "rgba(11, 14, 20, 0.75)" : "rgba(255, 255, 255, 0.85)";
              ctx.lineWidth = 0.8;
              ctx.stroke();
            });

            ctx.restore();
          }
        } else if (config.type === "Alligator") {
          const lines = [
            { arr: result.values.jaw, style: config.styles.jaw || { color: "#3b82f6", lineWidth: 2 } },
            { arr: result.values.teeth, style: config.styles.teeth || { color: "#ef4444", lineWidth: 2 } },
            { arr: result.values.lips, style: config.styles.lips || { color: "#10b981", lineWidth: 2 } }
          ];

          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, chartWidth, chartHeight);
          ctx.clip();

          const isViewingLatest = panOffset === 0;
          lines.forEach(({ arr, style }) => {
            if (!arr) return;
            ctx.strokeStyle = style.color || "#3b82f6";
            ctx.lineWidth = style.lineWidth || 2;
            ctx.lineJoin = "round";
            ctx.lineCap = "round";
            ctx.setLineDash([]);

            const maxLocalIndex = isViewingLatest
              ? Math.min(arr.length - startIndex, visibleCandles.length + Math.ceil(rightEmptySlots) + 1)
              : visibleCandles.length;

            ctx.beginPath();
            let started = false;
            for (let i = 0; i < maxLocalIndex; i++) {
              const gIdx = startIndex + i;
              const val = arr[gIdx];
              if (val !== null && val !== undefined) {
                const x = i * candleWidth + candleWidth / 2;
                const y = getY(val);
                if (!started) {
                  ctx.moveTo(x, y);
                  started = true;
                } else {
                  ctx.lineTo(x, y);
                }
              }
            }
            ctx.stroke();
          });

          ctx.restore();
        } else if (config.type === "ZigZag") {
          const zz = result.values.zigzag;
          const pTypes = result.values.pivotTypes;
          if (zz) {
            const style = config.styles.zigzag || { color: "#f59e0b", lineWidth: 2 };
            const lineColor = style.color || "#f59e0b";

            // Collect all pivots (including off-screen neighbors so diagonal segments entering/leaving viewport remain continuous)
            const pivots: { gIdx: number; price: number; type: number }[] = [];
            for (let g = 0; g < zz.length; g++) {
              const val = zz[g];
              if (val !== null && val !== undefined) {
                pivots.push({ gIdx: g, price: val, type: pTypes?.[g] || 0 });
              }
            }

            if (pivots.length >= 2) {
              ctx.save();
              ctx.beginPath();
              ctx.rect(0, 0, chartWidth, chartHeight);
              ctx.clip();

              ctx.strokeStyle = lineColor;
              ctx.lineWidth = style.lineWidth || 2;
              ctx.lineJoin = "round";
              ctx.lineCap = "round";
              ctx.setLineDash([]);

              ctx.beginPath();
              pivots.forEach((p, idx) => {
                const x = (p.gIdx - startIndex) * candleWidth + candleWidth / 2;
                const y = getY(p.price);
                if (idx === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              });
              ctx.stroke();

              // Crisp swing pivot markers on visible highs/lows
              const dotR = Math.max(2.5, Math.min(4.2, (style.lineWidth || 2) + 1));
              pivots.forEach((p) => {
                if (p.gIdx < startIndex || p.gIdx >= startIndex + visibleCandles.length) return;
                const x = (p.gIdx - startIndex) * candleWidth + candleWidth / 2;
                const y = getY(p.price);

                ctx.fillStyle = lineColor;
                ctx.beginPath();
                ctx.arc(x, y, dotR, 0, Math.PI * 2);
                ctx.fill();

                ctx.strokeStyle = isDark ? "#0B0E14" : "#ffffff";
                ctx.lineWidth = 1.2;
                ctx.stroke();
              });

              ctx.restore();
            }
          }
        } else {
          // Standard Single Line Overlays (EMA, SMA, VWAP)
          const key = Object.keys(result.values)[0];
          const arr = result.values[key];
          if (arr) {
            const style = config.styles[key] || { color: "#38bdf8", lineWidth: 2 };
            ctx.strokeStyle = style.color || "#38bdf8";
            ctx.lineWidth = style.lineWidth || 2;
            ctx.beginPath();
            let started = false;
            visibleCandles.forEach((_, i) => {
              const gIdx = startIndex + i;
              const val = arr[gIdx];
              if (val !== null && val !== undefined) {
                const x = i * candleWidth + candleWidth / 2;
                const y = getY(val);
                if (!started) {
                  ctx.moveTo(x, y);
                  started = true;
                } else {
                  ctx.lineTo(x, y);
                }
              }
            });
            ctx.stroke();
          }
        }
      });

      // 4. Area / Candlesticks Chart (Quotex Precision Engine)
      const quotexGreen = "#00B875";
      const quotexRed = "#FF3355";

      if (chartType === "area") {
        const areaGrad = ctx.createLinearGradient(0, 0, 0, chartHeight);
        areaGrad.addColorStop(0, "rgba(0, 184, 117, 0.30)");
        areaGrad.addColorStop(1, "rgba(0, 184, 117, 0.0)");

        ctx.fillStyle = areaGrad;
        ctx.beginPath();
        visibleCandles.forEach((c, i) => {
          const x = i * candleWidth + candleWidth / 2;
          const isLast = i === visibleCandles.length - 1 && panOffset === 0;
          const yVal = isLast && isFinite(activeDrawPrice) ? activeDrawPrice : c.close;
          const y = getY(yVal);
          if (i === 0) ctx.moveTo(x, chartHeight);
          ctx.lineTo(x, y);
        });
        const lastCandleX = (visibleCandles.length - 1) * candleWidth + candleWidth / 2;
        ctx.lineTo(lastCandleX, chartHeight);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = "#00B875";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        visibleCandles.forEach((c, i) => {
          const x = i * candleWidth + candleWidth / 2;
          const isLast = i === visibleCandles.length - 1 && panOffset === 0;
          const yVal = isLast && isFinite(activeDrawPrice) ? activeDrawPrice : c.close;
          const y = getY(yVal);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      } else {
        visibleCandles.forEach((c, i) => {
          const isLast = i === visibleCandles.length - 1 && panOffset === 0;
          const candleClose = isLast && isFinite(activeDrawPrice) && activeDrawPrice > 0 ? activeDrawPrice : c.close;
          const candleHigh = isLast
            ? Math.max(c.open, candleClose, renderHighRef.current > 0 ? renderHighRef.current : c.high)
            : c.high;
          const candleLow = isLast
            ? Math.min(c.open, candleClose, renderLowRef.current > 0 ? renderLowRef.current : c.low)
            : c.low;
          const candleOpen = c.open;

          const isBullish = candleClose >= candleOpen;
          const x = i * candleWidth + candleWidth / 2;

          const openY = getY(candleOpen);
          const closeY = getY(candleClose);
          const highY = getY(candleHigh);
          const lowY = getY(candleLow);

          const candleTop = Math.min(openY, closeY);
          const candleHeight = Math.max(2.5, Math.abs(closeY - openY));
          const color = isBullish ? quotexGreen : quotexRed;

          // Upper and lower wicks (clean single-line wick)
          const wickTopY = Math.min(highY, candleTop);
          const wickBottomY = Math.max(lowY, candleTop + candleHeight);

          ctx.strokeStyle = color;
          ctx.lineWidth = Math.max(1, Math.min(2, barWidth * 0.18));
          ctx.beginPath();
          ctx.moveTo(x, wickTopY);
          ctx.lineTo(x, wickBottomY);
          ctx.stroke();

          // Quotex Soft-Corner Candlestick Body
          ctx.fillStyle = color;
          ctx.beginPath();
          if (ctx.roundRect) {
            ctx.roundRect(x - barWidth / 2, candleTop, barWidth, candleHeight, Math.min(2, barWidth / 4));
          } else {
            ctx.rect(x - barWidth / 2, candleTop, barWidth, candleHeight);
          }
          ctx.fill();

          if (isLast) {
            ctx.strokeStyle = isBullish ? "rgba(0, 184, 117, 0.9)" : "rgba(255, 51, 85, 0.9)";
            ctx.lineWidth = 1.2;
            ctx.stroke();
          }

          // Signals & Candlestick Pattern Name Overlays
          if (showSignals && showPatternLabels && c.pattern) {
            const isCallSig = c.signal === "CALL";
            const sigY = isCallSig ? lowY + 14 : highY - 14;

            ctx.fillStyle = isCallSig ? quotexGreen : quotexRed;
            ctx.beginPath();
            ctx.arc(x, sigY, 3.5, 0, Math.PI * 2);
            ctx.fill();

            ctx.font = "bold 9px Inter, sans-serif";
            ctx.fillStyle = isCallSig ? "#34D399" : "#FB7185";
            ctx.textAlign = "center";
            const patWidth = ctx.measureText(c.pattern).width;
            const safePatX = Math.max(patWidth / 2 + 4, Math.min(chartWidth - patWidth / 2 - 4, x));
            ctx.fillText(c.pattern, safePatX, isCallSig ? sigY + 12 : sigY - 6);
          }
        });
      }

      // 5. Render Drawing Objects
      drawingsRef.current.forEach((drawing) => {
        const isSelected = drawing.id === selectedDrawingIdRef.current;
        renderDrawing(ctx, drawing, transformRef.current, isSelected);
      });

      // Render drawing in progress
      if (drawingInProgressRef.current) {
        renderDrawing(ctx, drawingInProgressRef.current, transformRef.current, true);
      }

      // 6. Active Trades Overlay with Real-time Trade Expiry Mini Countdown Timer
      const currentTrades = matchingActiveTradesRef.current;
      if (showActiveTrades && currentTrades.length > 0) {
        const nowMs = Date.now();
        currentTrades.forEach((trade) => {
          const entryY = getY(trade.entryPrice);
          const isWin =
            (trade.tradeType === "CALL" && activeDrawPrice > trade.entryPrice) ||
            (trade.tradeType === "PUT" && activeDrawPrice < trade.entryPrice);

          // Calculate precise real-time countdown to trade expiry
          const endTimeMs = new Date(trade.endTime).getTime();
          const remainingSec = Math.max(0, Math.ceil((endTimeMs - nowMs) / 1000));
          const mins = Math.floor(remainingSec / 60).toString().padStart(2, "0");
          const secs = (remainingSec % 60).toString().padStart(2, "0");
          const tradeTimerString = `${mins}:${secs}`;
          const isUrgent = remainingSec <= 5;

          const tradeColor = trade.tradeType === "CALL" ? quotexGreen : quotexRed;

          // 6a. Single Unified Minimized Tag Setup (No separate nested cards)
          const dirIcon = trade.tradeType === "CALL" ? "▲" : "▼";
          const dirText = `${dirIcon} ${trade.tradeType} ₹${trade.stake}`;
          const timerText = `⏱ ${tradeTimerString}`;
          const statusText = isWin ? "+ITM" : "-OTM";

          ctx.font = "bold 9px JetBrains Mono, monospace";
          const dirMeasured = ctx.measureText(dirText).width;
          const sec1W = Math.max(50, Math.ceil(dirMeasured + 6));
          const sec2W = 46;
          const sec3W = 34;
          const tagW = sec1W + sec2W + sec3W;
          const tagH = 19;
          const tagX = Math.max(8, chartWidth - tagW - 14);
          const tagY = Math.max(10, Math.min(chartHeight - 10, entryY)) - tagH / 2;

          // Draw horizontal dashed entry ray up to tag
          ctx.strokeStyle = tradeColor;
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(0, entryY);
          ctx.lineTo(tagX, entryY);
          ctx.stroke();
          ctx.setLineDash([]);

          // Solid connector from tag right side to axis
          ctx.beginPath();
          ctx.moveTo(tagX + tagW, entryY);
          ctx.lineTo(chartWidth, entryY);
          ctx.stroke();

          // 6b. Vertical Trade Expiration Marker Line (Quotex / PocketOption Style)
          if (visibleCandles.length > 0) {
            const lastCandle = visibleCandles[visibleCandles.length - 1];
            if (lastCandle) {
              const lastX = (visibleCandles.length - 1) * candleWidth + candleWidth / 2;
              const timeDiffSec = (endTimeMs - lastCandle.time) / 1000;
              const slotsAhead = timeDiffSec / timeframeSec;
              const expiryX = lastX + slotsAhead * candleWidth;
              if (expiryX > 0 && expiryX <= chartWidth) {
                ctx.strokeStyle = isUrgent ? "rgba(239, 68, 68, 0.7)" : "rgba(245, 158, 11, 0.5)";
                ctx.setLineDash([3, 3]);
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                ctx.moveTo(expiryX, 0);
                ctx.lineTo(expiryX, chartHeight);
                ctx.stroke();
                ctx.setLineDash([]);
              }
            }
          }

          // 6c. Single Unified Minimized Pill (All 3 items inside ONE card)
          ctx.save();
          ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
          ctx.shadowBlur = 4;
          ctx.shadowOffsetY = 1;

          ctx.fillStyle = isDark ? "#0B0E14" : "#0F172A";
          ctx.strokeStyle = tradeColor;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          if (ctx.roundRect) {
            ctx.roundRect(tagX, tagY, tagW, tagH, 4);
          } else {
            ctx.rect(tagX, tagY, tagW, tagH);
          }
          ctx.fill();
          ctx.stroke();
          ctx.restore();

          // 1. Direction & Stake Text
          ctx.fillStyle = trade.tradeType === "CALL" ? "#34D399" : "#F87171";
          ctx.font = "bold 9px JetBrains Mono, monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(dirText, tagX + sec1W / 2, tagY + tagH / 2);

          // Divider 1
          ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(tagX + sec1W, tagY + 2.5);
          ctx.lineTo(tagX + sec1W, tagY + tagH - 2.5);
          ctx.stroke();

          // 2. Center Real-time Expiry Countdown Timer
          ctx.fillStyle = isUrgent ? "#EF4444" : "#FBBF24";
          ctx.font = "bold 9px JetBrains Mono, monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(timerText, tagX + sec1W + sec2W / 2, tagY + tagH / 2);

          // Divider 2
          ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(tagX + sec1W + sec2W, tagY + 2.5);
          ctx.lineTo(tagX + sec1W + sec2W, tagY + tagH - 2.5);
          ctx.stroke();

          // 3. Status (+ITM / -OTM)
          ctx.fillStyle = isWin ? quotexGreen : quotexRed;
          ctx.font = "bold 9px JetBrains Mono, monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(statusText, tagX + sec1W + sec2W + sec3W / 2, tagY + tagH / 2);

          // 6d. Beacon Anchor at Chart Right Boundary
          ctx.fillStyle = tradeColor;
          ctx.beginPath();
          ctx.arc(chartWidth - 2, entryY, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#FFFFFF";
          ctx.lineWidth = 1;
          ctx.stroke();

          // 6e. Right-Axis Entry Price Pill (Directly on Price Axis)
          const axisPillW = pillWidth;
          const axisPillH = 18;
          const axisPillX = chartWidth;
          const axisPillY = Math.max(10, Math.min(chartHeight - 10, entryY));

          ctx.fillStyle = tradeColor;
          ctx.beginPath();
          if (ctx.roundRect) {
            ctx.roundRect(axisPillX, axisPillY - axisPillH / 2, axisPillW, axisPillH, 2);
          } else {
            ctx.rect(axisPillX, axisPillY - axisPillH / 2, axisPillW, axisPillH);
          }
          ctx.fill();

          ctx.fillStyle = "#FFFFFF";
          ctx.font = "bold 9px JetBrains Mono, monospace";
          ctx.textAlign = "right";
          ctx.textBaseline = "middle";
          ctx.fillText(formatAssetPrice(trade.entryPrice, currentSymbol, decimals), width - 1, axisPillY);
        });
      }

      // 7. Quotex Pulsating Price Beacon & Laser Price Ray
      const isUp = activeDrawPrice >= prevPrice;
      const liveThemeColor = isUp ? quotexGreen : quotexRed;

      // Horizontal dashed laser ray across chart
      ctx.strokeStyle = liveThemeColor;
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, liveY);
      ctx.lineTo(chartWidth, liveY);
      ctx.stroke();
      ctx.setLineDash([]);

      const lastX = (visibleCandles.length - 1) * candleWidth + candleWidth / 2;

      // Animated Outer Pulsing Halo Ring
      const pulsePhase = (Date.now() % 1200) / 1200; // 0 -> 1
      const pulseRadius = 5 + pulsePhase * 8;
      const pulseAlpha = Math.max(0, 0.45 * (1 - pulsePhase));

      ctx.fillStyle = isUp ? `rgba(0, 184, 117, ${pulseAlpha})` : `rgba(255, 51, 85, ${pulseAlpha})`;
      ctx.beginPath();
      ctx.arc(lastX, liveY, pulseRadius, 0, Math.PI * 2);
      ctx.fill();

      // Solid Core Dot
      ctx.fillStyle = liveThemeColor;
      ctx.beginPath();
      ctx.arc(lastX, liveY, 4, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Right-Axis Price Pill (Quotex Style - Exactly 1px space on both sides of the number)
      const pillHeight = 20;
      const pillX = chartWidth;
      const pillY = Math.max(10, Math.min(chartHeight - 10, liveY));

      ctx.fillStyle = liveThemeColor;
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(pillX, pillY - pillHeight / 2, pillWidth, pillHeight, 2);
      } else {
        ctx.rect(pillX, pillY - pillHeight / 2, pillWidth, pillHeight);
      }
      ctx.fill();

      ctx.fillStyle = "#FFFFFF";
      ctx.font = "bold 9.5px JetBrains Mono, monospace";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      // 1px space from right edge: pill starts at chartWidth and ends at width, leaving 1px on left and 1px on right
      ctx.fillText(formatAssetPrice(activeDrawPrice, currentSymbol, decimals), width - 1, pillY);

      // 7b. Quotex Candle Countdown Timer Badge (Amber / Dark Pill Underneath Price)
      const timerPillWidth = pillWidth;
      const timerPillHeight = 16;
      const timerPillX = chartWidth;
      const timerPillY = pillY + pillHeight / 2 + 10;

      if (timerPillY + timerPillHeight / 2 < chartHeight + 20) {
        const isAppOnline = isOnlineRef.current;
        ctx.fillStyle = !isAppOnline ? (isDark ? "rgba(239, 68, 68, 0.2)" : "#FEE2E2") : isDark ? "#121824" : "#F1F5F9";
        ctx.strokeStyle = !isAppOnline ? "#EF4444" : isDark ? "rgba(245, 158, 11, 0.7)" : "rgba(217, 119, 6, 0.7)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(timerPillX, timerPillY - timerPillHeight / 2, timerPillWidth, timerPillHeight, 2);
        } else {
          ctx.rect(timerPillX, timerPillY - timerPillHeight / 2, timerPillWidth, timerPillHeight);
        }
        ctx.fill();
        ctx.stroke();

        let liveTimerString = "OFFLINE";
        if (isAppOnline) {
          const nowStamp = livePriceService.getExchangeTime();
          const nowSec = Math.floor(nowStamp / 1000);
          const elapsed = nowSec % timeframeSec;
          const remaining = Math.max(0, (timeframeSec - 1) - elapsed);
          const mins = Math.floor(remaining / 60);
          const secs = remaining % 60;
          liveTimerString = `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
        }
        candleCountdownRef.current = liveTimerString;

        ctx.fillStyle = !isAppOnline ? "#EF4444" : isDark ? "#FBBF24" : "#B45309";
        ctx.font = "bold 9px JetBrains Mono, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(liveTimerString, timerPillX + timerPillWidth / 2, timerPillY);
      }

      // 8. Crosshair on Hover / Touch (Zero-Lag 60 FPS Direct Ref Access)
      if (currentHover && currentHover.y !== undefined) {
        ctx.strokeStyle = isDark ? "rgba(255, 255, 255, 0.3)" : "rgba(0, 0, 0, 0.35)";
        ctx.setLineDash([2, 2]);
        ctx.lineWidth = 1;

        ctx.beginPath();
        ctx.moveTo(currentHover.x, 0);
        ctx.lineTo(currentHover.x, chartHeight);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(0, currentHover.y);
        ctx.lineTo(chartWidth, currentHover.y);
        ctx.stroke();
        ctx.setLineDash([]);

        const crosshairPrice = getPriceFromY(currentHover.y);
        const crosshairPriceStr = formatAssetPrice(crosshairPrice, currentSymbol, decimals);
        const chPillX = chartWidth;
        const chPillW = pillWidth;

        ctx.fillStyle = isDark ? "#334155" : "#cbd5e1";
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(chPillX, currentHover.y - 9, chPillW, 18, 2);
        } else {
          ctx.rect(chPillX, currentHover.y - 9, chPillW, 18);
        }
        ctx.fill();

        ctx.fillStyle = isDark ? "#E2E8F0" : "#0f172a";
        ctx.font = "bold 9.5px JetBrains Mono, monospace";
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        // 1px space from right edge and 1px space from chartWidth border
        ctx.fillText(crosshairPriceStr, width - 1, currentHover.y);
      }

      ctx.restore();
      animId = requestAnimationFrame(renderChart);
    };

    animId = requestAnimationFrame(renderChart);
    return () => cancelAnimationFrame(animId);
  }, [
    visibleCandlesCount,
    panOffset,
    showGrid,
    showSignals,
    showPatternLabels,
    showActiveTrades,
    chartType,
    currentSymbol,
    decimals,
    timeframeSec
  ]);

  // Resolve drawing coordinates: Smooth freehand by default (zero magnetic jump), or optional gentle snap
  const getDrawingPoint = useCallback(
    (x: number, y: number): DrawingPoint => {
      const transform = transformRef.current;
      if (!transform) {
        return { time: Date.now(), price: 0 };
      }
      if (!isMagnetEnabled) {
        return {
          time: transform.xToTime(x),
          price: transform.yToPrice(y)
        };
      }
      return snapPointToCandles(x, y, candlesRef.current, transform, 6);
    },
    [isMagnetEnabled]
  );

  // Pointer Handlers for Pan, Zoom and Drawings
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    // Double-tap or double-click to edit drawing style
    const now = Date.now();
    if (now - lastTapTimeRef.current < 300) {
      if (selectedDrawingId) {
        setIsDrawingSettingsOpen(true);
      }
    }
    lastTapTimeRef.current = now;

    // Active Drawing Tool Mode
    if (activeDrawingTool !== "cursor") {
      const point = getDrawingPoint(x, y);

      // If drawing is already in progress (e.g. click-to-start mode), finalize on second click
      if (drawingInProgressRef.current) {
        const inProg = drawingInProgressRef.current;
        if (inProg.type === "parallel_channel" && inProg.points.length === 2) {
          inProg.points.push(point);
          return;
        }
        inProg.points[inProg.points.length - 1] = point;
        const finished = { ...inProg, updatedAt: Date.now() };
        drawingInProgressRef.current = null;
        drawingStartPointerPosRef.current = null;
        pushUndoState([...drawings, finished]);
        setSelectedDrawingId(finished.id);
        setActiveDrawingTool("cursor");
        return;
      }

      const newDrawing: DrawingObject = {
        id: `draw_${Date.now()}`,
        type: activeDrawingTool,
        points: [point, point],
        style: {
          color: "#38bdf8",
          lineWidth: 2,
          lineStyle: "solid",
          opacity: 1,
          fillColor: "rgba(56, 189, 248, 0.15)",
          text: activeDrawingTool === "text" ? "Note" : undefined,
          fontSize: 12
        },
        symbol: currentSymbol,
        timeframeSec,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };

      drawingInProgressRef.current = newDrawing;
      drawingStartPointerPosRef.current = { x, y };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch (_) {}
      return;
    }

    // Cursor Mode: Check for hit on existing drawings or handles
    let hitFound = false;
    for (let i = drawings.length - 1; i >= 0; i--) {
      const d = drawings[i];
      const hitRes = hitTestDrawing(x, y, d, transformRef.current);
      if (hitRes.hit) {
        hitFound = true;
        setSelectedDrawingId(d.id);

        if (hitRes.handleIndex !== undefined) {
          draggingHandleIndexRef.current = hitRes.handleIndex;
        } else {
          isDraggingDrawingBodyRef.current = true;
          dragDrawingAnchorRef.current = getDrawingPoint(x, y);
        }

        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch (_) {}
        break;
      }
    }

    if (!hitFound) {
      setSelectedDrawingId(null);
      // Initiate Pan / Zoom
      if (pointersRef.current.size === 1) {
        dragStartXRef.current = e.clientX;
        dragStartYRef.current = e.clientY;
        dragStartOffsetRef.current = panOffset;
        isHorizontalPanRef.current = false;
        isDraggingRef.current = false;

        if (e.pointerType === "mouse") {
          isDraggingRef.current = true;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch (_) {}
        }
      } else if (pointersRef.current.size === 2) {
        isDraggingRef.current = false;
        const pts = Array.from(pointersRef.current.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        pinchStartDistRef.current = dist;
        pinchStartZoomRef.current = visibleCandlesCount;
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const chartWidth = rect.width - (paddingRightRef.current || 56);

    // Drawing in progress update
    if (drawingInProgressRef.current) {
      const currentPt = getDrawingPoint(x, y);
      const inProg = drawingInProgressRef.current;
      if (inProg.type === "parallel_channel" && inProg.points.length === 3) {
        inProg.points[2] = currentPt;
      } else {
        inProg.points[1] = currentPt;
      }
      return;
    }

    // Dragging drawing vertex handle
    if (selectedDrawingId && draggingHandleIndexRef.current !== null) {
      const currentPt = getDrawingPoint(x, y);
      const idx = draggingHandleIndexRef.current;
      setDrawings((prev) =>
        prev.map((d) => {
          if (d.id === selectedDrawingId) {
            const nextPts = [...d.points];
            nextPts[idx] = currentPt;
            return { ...d, points: nextPts, updatedAt: Date.now() };
          }
          return d;
        })
      );
      return;
    }

    // Dragging drawing body
    if (selectedDrawingId && isDraggingDrawingBodyRef.current && dragDrawingAnchorRef.current) {
      const currentPoint = getDrawingPoint(x, y);
      const dTime = currentPoint.time - dragDrawingAnchorRef.current.time;
      const dPrice = currentPoint.price - dragDrawingAnchorRef.current.price;

      if (dTime !== 0 || dPrice !== 0) {
        setDrawings((prev) =>
          prev.map((d) => {
            if (d.id === selectedDrawingId) {
              const movedPts = d.points.map((p) => ({
                time: p.time + dTime,
                price: p.price + dPrice
              }));
              return { ...d, points: movedPts, updatedAt: Date.now() };
            }
            return d;
          })
        );
        dragDrawingAnchorRef.current = currentPoint;
      }
      return;
    }

    // Pinch Zoom
    if (pointersRef.current.size === 2 && pinchStartDistRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (dist > 5) {
        const ratio = pinchStartDistRef.current / dist;
        const newZoom = Math.round(pinchStartZoomRef.current * ratio);
        setVisibleCandlesCount(Math.max(15, Math.min(120, newZoom)));
      }
      return;
    }

    // Chart Pan
    if (e.pointerType === "touch" && pointersRef.current.size === 1) {
      const deltaX = e.clientX - dragStartXRef.current;
      const deltaY = e.clientY - dragStartYRef.current;

      if (!isHorizontalPanRef.current) {
        if (Math.abs(deltaY) > Math.abs(deltaX) && Math.abs(deltaY) > 5) {
          isDraggingRef.current = false;
          return;
        }
        if (Math.abs(deltaX) > Math.abs(deltaY) + 4 && Math.abs(deltaX) > 10) {
          isHorizontalPanRef.current = true;
          isDraggingRef.current = true;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch (_) {}
        }
      }
    }

    if (isDraggingRef.current) {
      const deltaX = e.clientX - dragStartXRef.current;
      const candleWidth = chartWidth / visibleCandlesCount;
      const offsetDiff = Math.round(deltaX / candleWidth);
      const maxOffset = Math.max(0, candlesRef.current.length - visibleCandlesCount);
      const newOffset = Math.max(0, Math.min(maxOffset, dragStartOffsetRef.current + offsetDiff));
      setPanOffset(newOffset);
    } else {
      const allCandles = candlesRef.current;
      const total = allCandles.length;
      const count = Math.min(visibleCandlesCount, total);
      const endIndex = Math.max(count, Math.min(total, total - panOffset));
      const startIndex = Math.max(0, endIndex - count);
      const visible = allCandles.slice(startIndex, endIndex);

      const rightEmptySlots = panOffset === 0 ? 1.5 : 0;
      const candleWidth = chartWidth / ((visible.length || 1) + rightEmptySlots);
      const index = Math.floor(x / candleWidth);

      if (index >= 0 && index < visible.length && x <= chartWidth && y <= rect.height - 26) {
        const c = visible[index];
        hoverDataRef.current = { candle: c, x, y, price: c.close };
      } else {
        hoverDataRef.current = null;
      }
    }
  };

  const handlePointerLeave = () => {
    hoverDataRef.current = null;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch (_) {}
    pointersRef.current.delete(e.pointerId);

    // Finalize drawing in progress
    if (drawingInProgressRef.current) {
      const canvas = canvasRef.current;
      const rect = canvas?.getBoundingClientRect();
      const x = rect ? e.clientX - rect.left : 0;
      const y = rect ? e.clientY - rect.top : 0;
      const startPos = drawingStartPointerPosRef.current;
      const dist = startPos ? Math.hypot(x - startPos.x, y - startPos.y) : 0;

      // If user performed a drag gesture (dragged > 6px), finalize upon release
      if (dist > 6) {
        const inProg = drawingInProgressRef.current;
        if (inProg.type === "parallel_channel" && inProg.points.length === 2) {
          // Parallel channel needs second phase to determine width
        } else {
          const finished = { ...inProg, updatedAt: Date.now() };
          drawingInProgressRef.current = null;
          drawingStartPointerPosRef.current = null;
          pushUndoState([...drawings, finished]);
          setSelectedDrawingId(finished.id);
          setActiveDrawingTool("cursor");
        }
      }
    }

    // Finalize handle drag or body move
    if (draggingHandleIndexRef.current !== null || isDraggingDrawingBodyRef.current) {
      draggingHandleIndexRef.current = null;
      isDraggingDrawingBodyRef.current = false;
      dragDrawingAnchorRef.current = null;
      pushUndoState(drawings);
    }

    if (pointersRef.current.size === 0) {
      isDraggingRef.current = false;
      isHorizontalPanRef.current = false;
      pinchStartDistRef.current = null;
    } else if (pointersRef.current.size === 1) {
      const remaining = Array.from(pointersRef.current.values())[0];
      dragStartXRef.current = remaining.x;
      dragStartYRef.current = remaining.y;
      dragStartOffsetRef.current = panOffset;
      isHorizontalPanRef.current = false;
      pinchStartDistRef.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (e.deltaY < 0) {
      setVisibleCandlesCount((prev) => Math.max(15, prev - 4));
    } else {
      setVisibleCandlesCount((prev) => Math.min(100, prev + 4));
    }
  };

  const handleResetZoom = () => {
    setVisibleCandlesCount(45);
    setPanOffset(0);
  };

  const handleStepPan = (direction: "left" | "right") => {
    const maxOffset = Math.max(0, candlesRef.current.length - visibleCandlesCount);
    if (direction === "left") {
      setPanOffset((prev) => Math.min(maxOffset, prev + 15));
    } else {
      setPanOffset((prev) => Math.max(0, prev - 15));
    }
  };

  const selectedDrawing = drawings.find((d) => d.id === selectedDrawingId) || null;

  const cleanSymbol = encodeURIComponent(currentSymbol);
  const tradingViewUrl = `https://s.tradingview.com/widgetembed/?frameElementId=tradingview_widget&symbol=${cleanSymbol}&interval=${timeframeSec >= 60 ? Math.floor(timeframeSec / 60) : "1"}&hidesidetoolbar=0&symboledit=1&saveimage=1&toolbarbg=1e222d&studies=[]&theme=dark&style=1&timezone=Etc%2FUTC&locale=en`;

  return (
    <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-2xl flex flex-col transition-all duration-300 ${className}`}>
      
      {/* 1. TOP HEADER & TELEMETRY TOOLBAR (Clean Single-Row Horizontal Scrollable Strip) */}
      <div className="p-2 sm:p-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 overflow-x-auto whitespace-nowrap no-scrollbar flex-nowrap">
        {/* Left: Asset + Live Latency Status */}
        <div className="flex items-center gap-1.5 shrink-0 flex-nowrap">
          <div className="flex items-center gap-1 shrink-0">
            <span className="text-xs font-black text-slate-900 dark:text-white font-mono truncate max-w-[120px] sm:max-w-none">
              {currentPairName}
            </span>
            <span className="hidden md:inline px-1.5 py-0.5 text-[9px] font-bold rounded bg-slate-200 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-mono shrink-0">
              {currentSymbol}
            </span>
          </div>

          {/* Compact Online Latency & Real WebSocket Feed Pill (Admin Configurable) */}
          {showWsFeedBadge !== false && (
            <div
              className="flex items-center gap-1.5 px-2 py-0.5 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-emerald-600 dark:text-emerald-400 font-mono text-[10px] shrink-0"
              title={`100% Real Live Stream Feed: ${
                currentSymbol.includes("BTC") || currentSymbol.includes("ETH") || currentSymbol.includes("SOL") || currentSymbol.includes("BNB") || currentSymbol.includes("DOGE") || currentSymbol.includes("XRP")
                  ? "Binance Official WebSocket Gateway"
                  : "Deriv Official Interbank WebSocket Gateway"
              } (${latencyMs}ms)`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping shrink-0" />
              <span className="font-bold">
                {currentSymbol.includes("BTC") || currentSymbol.includes("ETH") || currentSymbol.includes("SOL") || currentSymbol.includes("BNB") || currentSymbol.includes("DOGE") || currentSymbol.includes("XRP")
                  ? "Binance WS"
                  : "Deriv WS"}{" "}
                • {latencyMs}ms
              </span>
            </div>
          )}
        </div>

        {/* Right: Timeframe Interval, Indicator Toggles & Chart Actions (Single Line Horizontal Strip) */}
        <div className="flex items-center gap-1.5 shrink-0 flex-nowrap">
          {/* Technical Indicators Button */}
          {viewMode === "quotex" && (
            <button
              type="button"
              onClick={() => setIsIndicatorsModalOpen(true)}
              className="px-2.5 py-1 bg-sky-500/15 dark:bg-sky-500/20 hover:bg-sky-500/25 dark:hover:bg-sky-500/30 border border-sky-500/30 dark:border-sky-500/40 text-sky-700 dark:text-sky-300 rounded-xl text-xs font-mono font-bold flex items-center gap-1.5 cursor-pointer transition-all shadow-xs shrink-0"
              title="Add Technical Indicators (EMA, RSI, MACD, Bollinger...)"
            >
              <Activity className="h-3.5 w-3.5 text-sky-500 dark:text-sky-400" />
              <span>Indicators ({indicators.filter((i) => i.visible).length})</span>
            </button>
          )}

          {/* Pattern Names ON/OFF Toggle */}
          {viewMode === "quotex" && (
            <button
              type="button"
              onClick={() => {
                const nextVal = !showPatternLabels;
                setShowPatternLabels(nextVal);
                try {
                  localStorage.setItem("chart_show_pattern_labels", String(nextVal));
                } catch (_) {}
              }}
              className={`px-2.5 py-1 rounded-xl text-xs font-mono font-bold flex items-center gap-1.5 cursor-pointer transition-all border shrink-0 ${
                showPatternLabels
                  ? "bg-amber-500/20 hover:bg-amber-500/30 text-amber-600 dark:text-amber-300 border-amber-500/40 shadow-xs"
                  : "bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-800"
              }`}
              title={showPatternLabels ? "Candle Pattern Names: ON (Click to Hide)" : "Candle Pattern Names: OFF (Click to Show on Candles)"}
            >
              <Sparkles className={`h-3.5 w-3.5 shrink-0 ${showPatternLabels ? "text-amber-500 animate-pulse" : "text-slate-400"}`} />
              <span className="shrink-0">{showPatternLabels ? "Patterns ON" : "Patterns OFF"}</span>
            </button>
          )}

          {/* Timeframe Interval Buttons */}
          {viewMode === "quotex" && (
            <div className="flex items-center gap-0.5 bg-slate-200/70 dark:bg-slate-900 p-0.5 border border-slate-300 dark:border-slate-800 rounded-xl shrink-0">
              {[
                { label: "5s", sec: 5 },
                { label: "15s", sec: 15 },
                { label: "30s", sec: 30 },
                { label: "1m", sec: 60 },
                { label: "5m", sec: 300 },
                { label: "15m", sec: 900 },
                { label: "1h", sec: 3600 }
              ].map((tf) => (
                <button
                  key={tf.sec}
                  type="button"
                  onClick={() => setTimeframeSec(tf.sec)}
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-mono font-bold transition-all cursor-pointer ${
                    timeframeSec === tf.sec ? "bg-indigo-600 text-white shadow-xs" : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {tf.label}
                </button>
              ))}
            </div>
          )}

          {/* Chart Style Toggle */}
          {viewMode === "quotex" && (
            <button
              type="button"
              onClick={() => setChartType(chartType === "candles" ? "area" : "candles")}
              className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white rounded-xl text-[10px] font-mono font-bold flex items-center gap-1 cursor-pointer transition-all shrink-0"
              title={chartType === "candles" ? "Switch to Area" : "Switch to Candlesticks"}
            >
              <Layers className="h-3 w-3 text-indigo-500 dark:text-indigo-400 shrink-0" />
              <span className="hidden sm:inline">{chartType === "candles" ? "Candles" : "Area"}</span>
            </button>
          )}

          {/* Expand / Full-Height */}
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded-xl cursor-pointer shrink-0"
            title={isExpanded ? "Standard Size" : "Tall Full-Height Chart"}
          >
            {isExpanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* 3. MAIN WORKSPACE WITH DESKTOP DRAWING TOOLBAR + CANVAS */}
      <div className="flex flex-row w-full relative">
        {/* Desktop Left Vertical Toolbar */}
        <div className="hidden sm:block">
          <DrawingToolbar
            activeTool={activeDrawingTool}
            onSelectTool={setActiveDrawingTool}
            onDeleteAll={handleDeleteAllDrawings}
            drawingsCount={drawings.length}
            isMobile={false}
            isMagnetEnabled={isMagnetEnabled}
            onToggleMagnet={handleToggleMagnet}
          />
        </div>

        {/* Canvas & Indicator Panels Container */}
        <div className="flex-1 flex flex-col min-w-0">
          <div
            ref={containerRef}
            className={`w-full relative bg-white dark:bg-[#0B0E14] overflow-hidden select-none transition-all duration-300 ${
              isExpanded ? "h-[500px] sm:h-[580px] lg:h-[650px]" : "h-[360px] sm:h-[420px]"
            }`}
          >
            {viewMode === "quotex" ? (
              <>
                {/* Mobile Floating Compact Drawing Tools (Only occupies needed area) */}
                <div className="sm:hidden absolute top-2 left-2 z-20">
                  <DrawingToolbar
                    activeTool={activeDrawingTool}
                    onSelectTool={setActiveDrawingTool}
                    onDeleteAll={handleDeleteAllDrawings}
                    drawingsCount={drawings.length}
                    isMobile={true}
                    isMagnetEnabled={isMagnetEnabled}
                    onToggleMagnet={handleToggleMagnet}
                  />
                </div>

                <canvas
                  ref={canvasRef}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  onPointerLeave={handlePointerLeave}
                  onWheel={handleWheel}
                  style={{ touchAction: "pan-y" }}
                  className="w-full h-full cursor-crosshair block select-none"
                />

                {/* Professional Quotex-grade Loading State Overlay */}
                {isLoadingCandles && (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-white/70 dark:bg-[#0B0E14]/80 backdrop-blur-sm transition-opacity duration-300 pointer-events-none">
                    <div className="flex flex-col items-center gap-3 p-5 rounded-2xl bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 shadow-2xl">
                      <div className="relative flex items-center justify-center w-12 h-12">
                        <div className="absolute inset-0 rounded-full border-2 border-emerald-500/20 border-t-emerald-500 animate-spin" />
                        <div className="w-6 h-6 rounded-full bg-emerald-500/10 flex items-center justify-center">
                          <Activity className="w-4 h-4 text-emerald-500 animate-pulse" />
                        </div>
                      </div>
                      <div className="text-center">
                        <div className="text-sm font-bold text-slate-800 dark:text-white flex items-center gap-1.5 justify-center">
                          <span>Loading {currentPairName}</span>
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-medium">
                          Connecting real-time market stream...
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Floating Selected Drawing Action Toolbar */}
                {selectedDrawing && (
                  <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-3 py-1.5 bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700/80 rounded-xl shadow-2xl backdrop-blur-md animate-in fade-in">
                    <span className="text-[11px] font-bold text-sky-600 dark:text-sky-400 capitalize">
                      {selectedDrawing.type.replace("_", " ")}
                    </span>
                    <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-1" />
                    <button
                      type="button"
                      onClick={() => setIsDrawingSettingsOpen(true)}
                      className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-white transition-colors cursor-pointer"
                    >
                      <Settings className="w-3 h-3" />
                      Style
                    </button>
                    <button
                      type="button"
                      onClick={handleDeleteSelectedDrawing}
                      className="p-1 rounded-lg bg-rose-500/20 text-rose-500 dark:text-rose-400 hover:bg-rose-500/30 transition-colors cursor-pointer"
                      title="Delete"
                    >
                      <Trash2Icon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Floating Navigation & Zoom Controls on Bottom Left */}
                <div className="absolute bottom-3 left-3 flex items-center gap-1 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md p-1 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg z-10">
                  <button
                    type="button"
                    onClick={() => handleStepPan("left")}
                    className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-all cursor-pointer"
                    title="Scroll Past History (◄)"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStepPan("right")}
                    disabled={panOffset <= 0}
                    className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                      panOffset > 0 ? "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800" : "text-slate-300 dark:text-slate-700 cursor-not-allowed"
                    }`}
                    title="Scroll Forward to Live (►)"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                  <div className="w-[1px] h-3.5 bg-slate-200 dark:bg-slate-800 my-auto" />
                  <button
                    type="button"
                    onClick={() => setVisibleCandlesCount((prev) => Math.max(15, prev - 5))}
                    className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-all cursor-pointer"
                    title="Zoom In (+)"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleCandlesCount((prev) => Math.min(100, prev + 5))}
                    className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-all cursor-pointer"
                    title="Zoom Out (-)"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleResetZoom}
                    className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-all cursor-pointer"
                    title="Reset View"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Jump to Live Floating Button */}
                {panOffset > 0 && (
                  <button
                    type="button"
                    onClick={() => setPanOffset(0)}
                    className="absolute bottom-3 right-20 flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl shadow-xl shadow-indigo-600/40 border border-indigo-400/40 text-xs font-mono font-bold cursor-pointer transition-all active:scale-95 z-10"
                    title="Return to Live Price"
                  >
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                    <span>Jump to Live (▶)</span>
                  </button>
                )}
              </>
            ) : (
              <iframe
                title={`TradingView Solo - ${currentPairName}`}
                src={tradingViewUrl}
                className="w-full h-full border-none"
                allowFullScreen
              />
            )}
          </div>

          {/* Sub-Panel Indicators (Oscillators: RSI, MACD, Stochastic, CCI, ADX, ATR, Volume, OBV) */}
          {viewMode === "quotex" &&
            subPanelIndicators.map((ind) => (
              <IndicatorPanel
                key={ind.id}
                config={ind}
                candles={candlesRef.current}
                livePrice={livePrice}
                visibleCandlesCount={visibleCandlesCount}
                panOffset={panOffset}
                width={canvasWidth}
                isDarkMode={isDarkMode}
                rightScaleWidth={paddingRightRef.current || 60}
                onRemove={handleRemoveIndicator}
                onToggleVisibility={handleToggleIndicatorVisibility}
                onConfigure={() => setIsIndicatorsModalOpen(true)}
                onResizeHeight={handleResizeIndicatorPanel}
              />
            ))}
        </div>
      </div>

      {/* Drawing Settings Modal */}
      <DrawingSettingsModal
        drawing={selectedDrawing}
        isOpen={isDrawingSettingsOpen}
        onClose={() => setIsDrawingSettingsOpen(false)}
        onUpdateStyle={(newStyle) => {
          if (!selectedDrawingId) return;
          const updated = drawings.map((d) => (d.id === selectedDrawingId ? { ...d, style: { ...d.style, ...newStyle } } : d));
          pushUndoState(updated);
        }}
        onDelete={handleDeleteSelectedDrawing}
      />

      {/* Indicators Library & Configuration Modal */}
      <IndicatorsModal
        isOpen={isIndicatorsModalOpen}
        onClose={() => setIsIndicatorsModalOpen(false)}
        indicators={indicators}
        onAddIndicator={handleAddIndicator}
        onUpdateIndicator={handleUpdateIndicator}
        onRemoveIndicator={handleRemoveIndicator}
        onToggleVisibility={handleToggleIndicatorVisibility}
        onResetIndicator={handleResetIndicator}
      />
    </div>
  );
};

function Trash2Icon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 6h18" />
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
      <line x1="10" x2="10" y1="11" y2="17" />
      <line x1="14" x2="14" y1="11" y2="17" />
    </svg>
  );
}
