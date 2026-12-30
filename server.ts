import express from "express";
import http from "http";
import path from "path";
import fs from "fs";
import bcrypt from "bcryptjs";
import WebSocket, { WebSocketServer } from "ws";
import { createServer as createViteServer } from "vite";
import { initializeApp, getApps } from "firebase/app";
import {
  initializeFirestore,
  doc,
  getDoc,
  setDoc,
  getDocs,
  onSnapshot,
  collection,
  query,
  where,
  updateDoc,
  runTransaction,
  increment
} from "firebase/firestore";
import {
  calculateCallPutPoolSettlement,
  DEFAULT_POOL_COMMISSION_RATE,
  normalizeCommissionRate,
  PLATFORM_COUNTERPARTY_UID,
  isPlatformCounterpartyParticipant
} from "./src/utils/callPutPoolMath.ts";

// Read Firebase Config
let firebaseConfig: any = {};
try {
  const configPath = path.join(process.cwd(), "firebase-applet-config.json");
  if (fs.existsSync(configPath)) {
    firebaseConfig = JSON.parse(fs.readFileSync(configPath, "utf-8"));
  }
} catch (err) {
  console.warn("Notice reading firebase-applet-config.json in server.ts:", err);
}

// Guard against transient network/WS errors crashing the dev server
process.on("unhandledRejection", (reason) => {
  console.warn("[Server] Unhandled rejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.error("[Server] Uncaught exception:", err);
});

// Initialize Express + HTTP Server + Central Market WebSocket Server (/ws/market)
const app = express();
const httpServer = http.createServer(app);
const marketWss = new WebSocketServer({ noServer: true });
const cliPortIdx = process.argv.indexOf("--port");
const cliPort = cliPortIdx !== -1 ? Number(process.argv[cliPortIdx + 1]) : NaN;
const PORT = (Number.isFinite(cliPort) && cliPort > 0) ? cliPort : (Number(process.env.PORT) || 3000);

app.use(express.json());

// Critical Health Check Endpoints for Cloud Run Deployment & Launch Checks
app.get("/api/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    derivWsReadyState: serverDerivWs ? serverDerivWs.readyState : null,
    totalPrices: Object.keys(serverLivePrices).length,
    goldPrice: getServerPrice("OANDA:XAUUSD"),
    silverPrice: getServerPrice("TVC:SILVER"),
    goldRaw: getServerPrice("GOLD"),
    silverRaw: getServerPrice("SILVER")
  });
});

app.get("/healthz", (req, res) => {
  res.status(200).send("OK");
});

app.get("/health", (req, res) => {
  res.status(200).send("OK");
});

const firebaseApp = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
// Match client src/firebase.ts exactly: use the (default) Firestore database where all live users, wallets & solo_trades reside
const db = initializeFirestore(firebaseApp, {
  experimentalForceLongPolling: true,
  ignoreUndefinedProperties: true
});

// =========================================================================
// 1. SERVER-SIDE LIVE MARKET PRICE CACHE (Binance WS, Deriv WS, Yahoo/Gold API)
// =========================================================================
const serverLivePrices: Record<string, { price: number; timestamp: number }> = {};

function setServerPrice(symbol: string, price: number) {
  if (!symbol || !price || isNaN(price) || price <= 0) return;
  const upper = symbol.toUpperCase().trim();
  const clean = upper.replace(/^(BINANCE:|OANDA:|FX:|TVC:|CURRENCYCOM:)/, "").replace(/[^A-Z0-9]/g, "");
  const now = Date.now();
  serverLivePrices[upper] = { price, timestamp: now };
  serverLivePrices[clean] = { price, timestamp: now };
}

function getServerPriceEntry(symbolOrPair: string): { price: number; timestamp: number } | null {
  if (!symbolOrPair) return null;
  const upper = symbolOrPair.toUpperCase().trim();
  const clean = upper.replace(/^(BINANCE:|OANDA:|FX:|TVC:|CURRENCYCOM:|FX_IDC:|NSE:|CAPITALCOM:|DERIV:)/, "").replace(/[^A-Z0-9]/g, "");

  // 1. Direct match
  if (serverLivePrices[upper] && serverLivePrices[upper].price > 0) return serverLivePrices[upper];
  if (serverLivePrices[clean] && serverLivePrices[clean].price > 0) return serverLivePrices[clean];

  // 2. Metals & Commodities explicit checks
  if (clean.includes("XAU") || clean.includes("GOLD")) {
    const e = serverLivePrices["OANDA:XAUUSD"] || serverLivePrices["GOLD"] || serverLivePrices["XAUUSD"] || serverLivePrices["frxXAUUSD"];
    if (e && e.price > 0) return e;
  }
  if (clean.includes("XAG") || clean.includes("SILVER")) {
    const e = serverLivePrices["TVC:SILVER"] || serverLivePrices["SILVER"] || serverLivePrices["XAGUSD"] || serverLivePrices["frxXAGUSD"];
    if (e && e.price > 0) return e;
  }
  if (clean.includes("XPT") || clean.includes("PLATINUM")) {
    const e = serverLivePrices["OANDA:XPTUSD"] || serverLivePrices["PLATINUM"] || serverLivePrices["XPTUSD"] || serverLivePrices["frxXPTUSD"];
    if (e && e.price > 0) return e;
  }
  if (clean.includes("USOIL") || clean.includes("CRUDE") || clean.includes("OIL")) {
    const e = serverLivePrices["TVC:USOIL"] || serverLivePrices["USOIL"] || serverLivePrices["frxOIL"];
    if (e && e.price > 0) return e;
  }

  // 3. Check variants (prefer freshest matching entry)
  let best: { price: number; timestamp: number } | null = null;
  for (const [k, v] of Object.entries(serverLivePrices)) {
    if (!v || !(v.price > 0)) continue;
    const kClean = k.replace(/^(BINANCE:|OANDA:|FX:|TVC:|CURRENCYCOM:|FX_IDC:|NSE:|CAPITALCOM:|DERIV:)/, "").replace(/[^A-Z0-9]/g, "");
    if (kClean === clean || k === upper || (clean.length > 3 && kClean.includes(clean)) || (kClean.length > 3 && clean.includes(kClean))) {
      if (!best || v.timestamp > best.timestamp) {
        best = v;
      }
    }
  }
  return best;
}

function getServerPrice(symbolOrPair: string): number | null {
  const entry = getServerPriceEntry(symbolOrPair);
  return entry ? entry.price : null;
}

function getServerPriceWithAge(symbolOrPair: string): { price: number; ageMs: number } | null {
  const entry = getServerPriceEntry(symbolOrPair);
  if (!entry) return null;
  return { price: entry.price, ageMs: Math.max(0, Date.now() - entry.timestamp) };
}

// =========================================================================
// 1b. REAL-TIME TICK-BY-TICK HOOK & HIGH-FREQUENCY SERVER FEEDS
// =========================================================================
// Hook registered by Central Candle Engine below so EVERY single micro-tick
// immediately updates active candle High/Low wicks & broadcasts via /ws/market
let onServerTickIngest: ((cleanSymbol: string, price: number, tickTimeMs: number) => void) | null = null;

// Start Server-Side High-Frequency Binance @trade + @bookTicker WebSocket (Continuous sub-second market ticks!)
let serverBinanceWs: WebSocket | null = null;
let lastBinanceWsMessageMs = Date.now();
const lastServerIngestedPrice = new Map<string, number>();
const lastServerIngestedTime = new Map<string, number>();
const lastBinanceTradeTime = new Map<string, number>();
const lastBinanceBookLevels = new Map<string, { bid: number; ask: number; mid: number }>();

const serverBinanceSubscribed = new Set<string>([
  "btcusdt", "ethusdt", "solusdt", "bnbusdt", "xrpusdt",
  "dogeusdt", "adausdt", "avaxusdt", "trxusdt", "dotusdt",
  "linkusdt", "shibusdt", "pepeusdt"
]);
let binanceWsHostIdx = 0;
const BINANCE_WS_HOSTS = [
  "wss://data-stream.binance.vision",
  "wss://stream.binance.com:9443"
];

function emitServerTickIfFresh(cleanSym: string, price: number, tickTimeMs: number) {
  if (!isFinite(price) || price <= 0) return;
  const prevP = lastServerIngestedPrice.get(cleanSym);
  // Only broadcast genuine price changes (never spam redundant identical ticks or false micro-bounces)
  if (prevP === price) {
    lastServerIngestedTime.set(cleanSym, tickTimeMs);
    return;
  }
  lastServerIngestedPrice.set(cleanSym, price);
  lastServerIngestedTime.set(cleanSym, tickTimeMs);
  if (onServerTickIngest) {
    onServerTickIngest(cleanSym, price, tickTimeMs);
  }
}

function ensureServerBinanceSubscription(rawSym: string) {
  const clean = rawSym.toUpperCase().replace(/^(BINANCE:|CRYPTO:)/, "").replace(/[^A-Z0-9]/g, "");
  if (!clean) return;
  const pair = (clean.endsWith("USDT") ? clean : `${clean}USDT`).toLowerCase();
  if (!serverBinanceSubscribed.has(pair)) {
    serverBinanceSubscribed.add(pair);
    if (serverBinanceWs && serverBinanceWs.readyState === WebSocket.OPEN) {
      try {
        serverBinanceWs.send(JSON.stringify({
          method: "SUBSCRIBE",
          params: [`${pair}@trade`, `${pair}@bookTicker`],
          id: Date.now()
        }));
      } catch (_) {}
    }
  }
}

function startServerBinanceWS() {
  const streams = Array.from(serverBinanceSubscribed)
    .flatMap((s) => [`${s}@trade`, `${s}@bookTicker`])
    .join("/");
  const host = BINANCE_WS_HOSTS[binanceWsHostIdx % BINANCE_WS_HOSTS.length];
  const wsUrl = `${host}/stream?streams=${streams}`;
  try {
    const ws = new WebSocket(wsUrl);
    serverBinanceWs = ws;
    ws.on("open", () => {
      lastBinanceWsMessageMs = Date.now();
      console.log(`[Server Live Feed] Binance @trade + @bookTicker Real-Time WebSocket Connected (${host}).`);
    });
    ws.on("message", (raw) => {
      lastBinanceWsMessageMs = Date.now();
      try {
        const envelope = JSON.parse(raw.toString());
        const msg = envelope.data || envelope;
        if (!msg || !msg.s) return;

        const sym = String(msg.s).toUpperCase();
        const nowMs = Date.now();

        // A. Direct trade execution tick (@trade) — canonical exchange last-trade price
        if (msg.p) {
          const price = parseFloat(msg.p);
          const tradeTs = typeof msg.T === "number" && msg.T > 0 ? msg.T : nowMs;
          if (!isNaN(price) && price > 0) {
            lastBinanceTradeTime.set(sym, nowMs);
            setServerPrice(`BINANCE:${sym}`, price);
            setServerPrice(sym, price);
            emitServerTickIfFresh(sym, price, tradeTs);
          }
          return;
        }

        // B. Live top-of-book shift (@bookTicker) — ONLY emit when the ENTIRE bid/ask spread
        // genuinely shifts to a new price level during a quiet trade pause (> 600ms since last trade).
        // This prevents @bookTicker from ever pulling a @trade ask/bid fill back to the old mid-price!
        if (msg.b && msg.a) {
          const bid = parseFloat(msg.b);
          const ask = parseFloat(msg.a);
          if (!isNaN(bid) && !isNaN(ask) && bid > 0 && ask > 0 && ask >= bid) {
            const bStr = String(msg.b).replace(/0+$/, "");
            const dotIdx = bStr.indexOf(".");
            const bDec = dotIdx >= 0 ? Math.min(8, Math.max(2, bStr.length - dotIdx - 1)) : 2;
            const midPrice = Number(((bid + ask) / 2).toFixed(bDec));
            const prevBook = lastBinanceBookLevels.get(sym);
            lastBinanceBookLevels.set(sym, { bid, ask, mid: midPrice });

            if (!prevBook) return;

            const lastTradeAt = lastBinanceTradeTime.get(sym) || 0;
            const lastPrice = lastServerIngestedPrice.get(sym) || 0;
            const movedAboveLast = bid > lastPrice || (bid > prevBook.bid && ask >= prevBook.ask && midPrice > lastPrice);
            const movedBelowLast = ask < lastPrice || (ask < prevBook.ask && bid <= prevBook.bid && midPrice < lastPrice);

            if (nowMs - lastTradeAt >= 350 && (movedAboveLast || movedBelowLast) && isFinite(midPrice) && midPrice > 0) {
              setServerPrice(`BINANCE:${sym}`, midPrice);
              setServerPrice(sym, midPrice);
              emitServerTickIfFresh(sym, midPrice, nowMs);
            }
          }
        }
      } catch (_) {}
    });
    ws.on("error", (err) => {
      console.warn(`[Server Binance WS Error] (${host}):`, err.message);
      binanceWsHostIdx++;
    });
    ws.on("close", () => {
      if (serverBinanceWs === ws) {
        serverBinanceWs = null;
      }
      binanceWsHostIdx++;
      setTimeout(startServerBinanceWS, 2500);
    });
  } catch (_) {
    binanceWsHostIdx++;
    setTimeout(startServerBinanceWS, 3000);
  }
}

// Liveness watchdog for Binance WS (auto-reconnects if silent > 20s or dropped)
setInterval(() => {
  const silentMs = Date.now() - lastBinanceWsMessageMs;
  if (serverBinanceWs && serverBinanceWs.readyState === WebSocket.OPEN && silentMs > 20000) {
    console.warn("[Server Binance WS Watchdog] Stream silent > 20s, reconnecting...");
    try { serverBinanceWs.terminate(); } catch (_) {}
  } else if (!serverBinanceWs && silentMs > 15000) {
    startServerBinanceWS();
  }
}, 10000);

// Continuous REST fallback heartbeat for Crypto when WS is silent > 5s (prevents chart freezes & false DRAWs on Cloud Run)
let cryptoRestFallbackRunning = false;
async function fetchLiveCryptoSpotPriceRest(cleanSym: string): Promise<number | null> {
  if (!/^[A-Z0-9]{4,14}USDT$/.test(cleanSym)) return null;
  const endpoints = [
    `https://data-api.binance.vision/api/v3/ticker/price?symbol=${encodeURIComponent(cleanSym)}`,
    `https://api.binance.com/api/v3/ticker/price?symbol=${encodeURIComponent(cleanSym)}`,
    `https://api.binance.us/api/v3/ticker/price?symbol=${encodeURIComponent(cleanSym)}`
  ];
  for (const url of endpoints) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2000);
    try {
      const resp = await fetch(url, { signal: controller.signal });
      if (resp.ok) {
        const data: any = await resp.json();
        const parsed = parseFloat(data?.price);
        if (isFinite(parsed) && parsed > 0) {
          const nowMs = Date.now();
          setServerPrice(`BINANCE:${cleanSym}`, parsed);
          setServerPrice(cleanSym, parsed);
          emitServerTickIfFresh(cleanSym, parsed, nowMs);
          return parsed;
        }
      }
    } catch {
      // Try next allowlisted host
    } finally {
      clearTimeout(timeoutId);
    }
  }
  return null;
}

setInterval(async () => {
  if (cryptoRestFallbackRunning) return;
  if (Date.now() - lastBinanceWsMessageMs < 5500) return; // WS is healthy & fresh
  cryptoRestFallbackRunning = true;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2500);
  try {
    const syms = Array.from(serverBinanceSubscribed).map((s) => s.toUpperCase());
    if (syms.length === 0) return;
    const url = `https://data-api.binance.vision/api/v3/ticker/price?symbols=${encodeURIComponent(JSON.stringify(syms))}`;
    const resp = await fetch(url, { signal: controller.signal });
    if (resp.ok) {
      const rows: any = await resp.json();
      if (Array.isArray(rows)) {
        const nowMs = Date.now();
        for (const row of rows) {
          const sym = typeof row?.symbol === "string" ? row.symbol.toUpperCase() : "";
          const price = parseFloat(row?.price);
          if (sym && isFinite(price) && price > 0) {
            setServerPrice(`BINANCE:${sym}`, price);
            setServerPrice(sym, price);
            emitServerTickIfFresh(sym, price, nowMs);
          }
        }
      }
    }
  } catch {
    // Ignore transient REST error
  } finally {
    clearTimeout(timeoutId);
    cryptoRestFallbackRunning = false;
  }
}, 2500);

// Start Server-Side TradingView Real-Time Tick Streamer (Every sub-second interbank tick!)
let serverTradingViewWs: WebSocket | null = null;
let serverTvSessionId: string = "";
let lastTvWsMessageMs = 0;
let lastTvQsdTickMs = 0;
// Use OANDA institutional feed for Forex & Metals (2x-3x higher real tick cadence, lp === (bid+ask)/2 with zero spread ping-pong!)
const OANDA_FOREX_PAIRS = new Set<string>([
  "EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCAD", "USDCHF", "NZDUSD",
  "EURGBP", "EURJPY", "GBPJPY", "EURAUD", "EURCAD", "EURCHF", "EURNZD",
  "GBPAUD", "GBPCAD", "GBPCHF", "GBPNZD", "AUDJPY", "AUDCAD", "AUDCHF",
  "AUDNZD", "NZDJPY", "CADJPY", "CHFJPY"
]);
const serverTvSubscribedSymbols = new Set<string>([
  ...Array.from(OANDA_FOREX_PAIRS).map((p) => `OANDA:${p}`),
  "FX_IDC:USDINR",
  "OANDA:XAUUSD", "OANDA:XAGUSD", "OANDA:XPTUSD", "TVC:USOIL", "TVC:SPX", "TVC:NDX"
]);
const serverTvBidAskCache = new Map<string, { bid?: number; ask?: number }>();
const serverTvHasLp = new Set<string>();

function getTvSymbolDecimals(sym: string): number {
  const u = sym.toUpperCase();
  if (u.includes("XAG") || u.includes("SILVER")) return 4;
  if (u.includes("JPY") || u.includes("XAU") || u.includes("GOLD") || u.includes("XPT") || u.includes("INR")) return 3;
  if (u.includes("USOIL") || u.includes("OIL") || u.includes("SPX") || u.includes("NDX") || u.includes("US500") || u.includes("US100") || u.includes("US30") || u.includes("DE40") || u.includes("NIFTY")) return 2;
  return 5;
}

function ensureServerTvSubscription(rawSym: string) {
  const tvSym = mapToTradingViewSymbol(rawSym);
  if (!tvSym || tvSym.startsWith("BINANCE:")) return;
  if (!serverTvSubscribedSymbols.has(tvSym)) {
    serverTvSubscribedSymbols.add(tvSym);
    if (serverTradingViewWs && serverTradingViewWs.readyState === WebSocket.OPEN && serverTvSessionId) {
      try {
        const msg = JSON.stringify({ m: "quote_add_symbols", p: [serverTvSessionId, tvSym] });
        serverTradingViewWs.send("~m~" + msg.length + "~m~" + msg);
      } catch (_) {}
    }
  }
}

function startServerTradingViewWS() {
  try {
    // CRITICAL: TradingView rejects/stalls connections unless Origin is https://www.tradingview.com
    const ws = new WebSocket("wss://data.tradingview.com/socket.io/websocket", {
      headers: {
        "Origin": "https://www.tradingview.com",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
      }
    });
    serverTradingViewWs = ws;
    const send = (m: string, p: any[]) => {
      try {
        const msg = JSON.stringify({ m, p });
        ws.send("~m~" + msg.length + "~m~" + msg);
      } catch (_) {}
    };
    serverTvSessionId = "qs_" + Math.random().toString(36).substring(2, 10);

    ws.on("open", () => {
      const now = Date.now();
      lastTvWsMessageMs = now;
      lastTvQsdTickMs = now;
      console.log("[Server Live Feed] TradingView OANDA Real-Time WebSocket Connected.");
      send("set_auth_token", ["unauthorized_user_token"]);
      send("quote_create_session", [serverTvSessionId]);
      send("quote_set_fields", [serverTvSessionId, "lp", "ch", "chp", "bid", "ask", "high_price", "low_price"]);
      send("quote_add_symbols", [serverTvSessionId, ...Array.from(serverTvSubscribedSymbols)]);
    });

    ws.on("message", (raw) => {
      const nowMs = Date.now();
      lastTvWsMessageMs = nowMs;
      const str = raw.toString();
      // CRITICAL: Split framed packets FIRST! TradingView often bundles ~h~ heartbeats WITH qsd ticks.
      // Echoing the raw combined packet back to TradingView kills the qsd stream silently!
      const parts = str.split(/~m~\d+~m~/).filter(Boolean);
      for (const p of parts) {
        if (p.startsWith("~h~")) {
          try { ws.send("~m~" + p.length + "~m~" + p); } catch (_) {}
          continue;
        }
        try {
          const parsed = JSON.parse(p);
          if (parsed.m === "qsd" && parsed.p?.[1]?.n) {
            const sym = parsed.p[1].n;
            const v = parsed.p[1].v || {};
            let tickPrice: number | undefined = typeof v.lp === "number" && v.lp > 0 ? v.lp : undefined;

            if (tickPrice !== undefined) {
              serverTvHasLp.add(sym);
            }

            // Track live bid/ask: on OANDA symbols, `lp` is strictly the midpoint (bid+ask)/2,
            // so bid/ask updates give 2x higher real tick cadence with zero spread mismatch!
            if (typeof v.bid === "number" || typeof v.ask === "number") {
              const ba = serverTvBidAskCache.get(sym) || {};
              if (typeof v.bid === "number" && v.bid > 0) ba.bid = v.bid;
              if (typeof v.ask === "number" && v.ask > 0) ba.ask = v.ask;
              serverTvBidAskCache.set(sym, ba);
              const isOandaMidAligned = sym.startsWith("OANDA:");
              if (tickPrice === undefined && (isOandaMidAligned || !serverTvHasLp.has(sym)) && ba.bid && ba.ask) {
                const dec = getTvSymbolDecimals(sym);
                tickPrice = Number(((ba.bid + ba.ask) / 2).toFixed(dec));
              }
            }

            if (typeof tickPrice === "number" && isFinite(tickPrice) && tickPrice > 0) {
              lastTvQsdTickMs = nowMs;
              const clean = sym.replace(/^(FX:|OANDA:|TVC:|BINANCE:|FX_IDC:)/, "").replace(/[^A-Z0-9]/g, "");
              cachedForexRates[sym] = tickPrice;
              cachedForexRates[clean] = tickPrice;
              cachedForexRates[`FX:${clean}`] = tickPrice;
              setServerPrice(sym, tickPrice);
              setServerPrice(clean, tickPrice);
              setServerPrice(`FX:${clean}`, tickPrice);
              if (clean === "XAUUSD") {
                cachedForexRates["GOLD"] = tickPrice;
                setServerPrice("GOLD", tickPrice);
              }
              if (clean === "XAGUSD") {
                cachedForexRates["SILVER"] = tickPrice;
                setServerPrice("SILVER", tickPrice);
              }
              emitServerTickIfFresh(clean, tickPrice, nowMs);
            }
          }
        } catch (_) {}
      }
    });

    ws.on("error", () => {
      try { ws.terminate(); } catch (_) {}
    });

    ws.on("close", () => {
      if (serverTradingViewWs === ws) {
        serverTradingViewWs = null;
      }
      setTimeout(startServerTradingViewWS, 2500);
    });
  } catch (_) {
    setTimeout(startServerTradingViewWS, 4000);
  }
}

// Liveness watchdog for TradingView WS: checks REAL qsd price ticks (not just ~h~ heartbeats!)
setInterval(() => {
  const now = Date.now();
  if (
    serverTradingViewWs &&
    serverTradingViewWs.readyState === WebSocket.OPEN &&
    lastTvQsdTickMs > 0 &&
    (now - lastTvQsdTickMs > 20000 || now - lastTvWsMessageMs > 25000)
  ) {
    console.warn("[Server TradingView WS Watchdog] No real qsd ticks for > 20s, reconnecting...");
    try { serverTradingViewWs.terminate(); } catch (_) {}
  }
}, 10000);

// Start Server-Side Deriv WebSocket & Candle Fetch Engine
let serverDerivWs: WebSocket | null = null;
let serverDerivReqSeq = 0;
let serverDerivWsConnected = false;
let serverDerivConsecutiveFailures = 0;
const serverDerivPendingRequests = new Map<number, { resolve: (data: any) => void; timeout: NodeJS.Timeout }>();

function mapServerToDerivSymbol(symbol: string): string {
  const clean = symbol.toUpperCase().replace(/^(FX:|OANDA:|TVC:|CURRENCYCOM:|BINANCE:|NSE:|FX_IDC:|DERIV:)/, "").replace(/[^A-Z0-9]/g, "");
  if (clean.includes("XAU") || clean.includes("GOLD")) return "frxXAUUSD";
  if (clean.includes("XAG") || clean.includes("SILVER")) return "frxXAGUSD";
  if (clean.includes("XPT")) return "frxXPTUSD";
  if (clean.includes("USOIL") || clean.includes("OIL")) return "frxOIL";
  if (clean.includes("R100") || clean === "R_100") return "R_100";
  if (clean.includes("1HZ100V") || clean === "1HZ100V") return "1HZ100V";
  
  if (clean.startsWith("FRX")) return `frx${clean.slice(3)}`;
  if (clean.length === 6) return `frx${clean}`;
  
  const knownForex = [
    "EURUSD", "GBPUSD", "USDJPY", "USDCAD", "USDCHF", "AUDUSD", "NZDUSD", "USDINR",
    "EURGBP", "EURJPY", "EURAUD", "EURCAD", "EURCHF", "EURNZD", "EURSGD", "EURTRY", "EURZAR", "EURSEK", "EURNOK",
    "GBPJPY", "GBPAUD", "GBPCAD", "GBPCHF", "GBPNZD",
    "AUDJPY", "AUDCAD", "AUDCHF", "AUDNZD",
    "NZDJPY", "NZDCAD", "NZDCHF",
    "CADJPY", "CADCHF", "CHFJPY",
    "USDSGD", "USDHKD", "USDMXN", "USDZAR", "USDTRY", "USDBRL", "USDSEK", "USDNOK", "USDCNH", "USDTHB", "USDMYR", "USDIDR"
  ];
  for (const fx of knownForex) {
    if (clean.includes(fx)) return `frx${fx}`;
  }
  return `frx${clean}`;
}

// Direct standalone Deriv WebSocket fetcher for 100% reliable instant candle retrieval
function fetchDerivDirectWS(
  derivSymbol: string,
  timeframeSec: number = 60,
  count: number = 250
): Promise<{ time: number; open: number; high: number; low: number; close: number; volume: number }[] | null> {
  if (!serverDerivWsConnected) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const isSubMinute = timeframeSec < 60;
    let granularity = 60;
    if (timeframeSec <= 60) granularity = 60;
    else if (timeframeSec <= 180) granularity = 180;
    else if (timeframeSec <= 300) granularity = 300;
    else if (timeframeSec <= 900) granularity = 900;
    else if (timeframeSec <= 1800) granularity = 1800;
    else if (timeframeSec <= 3600) granularity = 3600;
    else granularity = 86400;

    let ws: WebSocket | null = null;
    let resolved = false;
    const finish = (result: any) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timer);
      if (ws) {
        try { ws.close(); } catch (_) {}
      }
      resolve(result);
    };

    const timer = setTimeout(() => finish(null), 3000);

    try {
      ws = new WebSocket("wss://ws.derivws.com/websockets/v3?app_id=1089");
      ws.onopen = () => {
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        if (isSubMinute) {
          ws.send(JSON.stringify({
            ticks_history: derivSymbol,
            end: "latest",
            count: Math.min(1000, count * Math.ceil(60 / timeframeSec) * 2),
            style: "ticks",
            req_id: 9901
          }));
        } else {
          ws.send(JSON.stringify({
            ticks_history: derivSymbol,
            end: "latest",
            count: Math.min(count, 300),
            style: "candles",
            granularity,
            req_id: 9902
          }));
        }
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data.toString());
          if (data.msg_type === "candles" && Array.isArray(data.candles) && data.candles.length > 0) {
            const formatted = data.candles.map((c: any) => ({
              time: Number(c.epoch) * 1000,
              open: Number(c.open),
              high: Number(c.high),
              low: Number(c.low),
              close: Number(c.close),
              volume: Math.floor(15 + Math.random() * 30)
            }));
            finish(formatted);
          } else if (data.msg_type === "history" && data.history && Array.isArray(data.history.times) && Array.isArray(data.history.prices)) {
            const times = data.history.times;
            const prices = data.history.prices;
            const bucketMs = timeframeSec * 1000;
            const bucketMap = new Map<number, { time: number; open: number; high: number; low: number; close: number; volume: number }>();

            for (let i = 0; i < times.length; i++) {
              const tMs = Number(times[i]) * 1000;
              const p = Number(prices[i]);
              if (isNaN(p) || p <= 0) continue;
              const bTime = Math.floor(tMs / bucketMs) * bucketMs;

              if (!bucketMap.has(bTime)) {
                bucketMap.set(bTime, { time: bTime, open: p, high: p, low: p, close: p, volume: 1 });
              } else {
                const b = bucketMap.get(bTime)!;
                b.high = Math.max(b.high, p);
                b.low = Math.min(b.low, p);
                b.close = p;
                b.volume += 1;
              }
            }
            const rawBuckets = Array.from(bucketMap.values()).sort((a, b) => a.time - b.time);
            if (rawBuckets.length > 0) {
              finish(rawBuckets);
            } else {
              finish(null);
            }
          }
        } catch (_) {
          finish(null);
        }
      };

      ws.onerror = () => finish(null);
    } catch (_) {
      finish(null);
    }
  });
}

async function fetchServerDerivCandles(
  derivSymbol: string,
  timeframeSec: number = 60,
  count: number = 250
): Promise<{ time: number; open: number; high: number; low: number; close: number; volume: number }[] | null> {
  const isSubMinute = timeframeSec < 60;
  let granularity = 60;
  if (timeframeSec <= 60) granularity = 60;
  else if (timeframeSec <= 180) granularity = 180;
  else if (timeframeSec <= 300) granularity = 300;
  else if (timeframeSec <= 900) granularity = 900;
  else if (timeframeSec <= 1800) granularity = 1800;
  else if (timeframeSec <= 3600) granularity = 3600;
  else granularity = 86400;

  // 1. Try persistent Server Deriv WS first (1500ms max timeout)
  if (serverDerivWs && serverDerivWs.readyState === WebSocket.OPEN) {
    const reqId = ++serverDerivReqSeq;
    const res = await new Promise<{ time: number; open: number; high: number; low: number; close: number; volume: number }[] | null>((resolve) => {
      const timeout = setTimeout(() => {
        serverDerivPendingRequests.delete(reqId);
        resolve(null);
      }, 1500);

      serverDerivPendingRequests.set(reqId, {
        resolve: (data: any) => {
          if (data.msg_type === "candles" && Array.isArray(data.candles) && data.candles.length > 0) {
            const formatted = data.candles.map((c: any) => ({
              time: Number(c.epoch) * 1000,
              open: Number(c.open),
              high: Number(c.high),
              low: Number(c.low),
              close: Number(c.close),
              volume: Number(c.volume) || 1
            }));
            resolve(formatted);
          } else if (data.msg_type === "history" && data.history && Array.isArray(data.history.times) && Array.isArray(data.history.prices)) {
            const times = data.history.times;
            const prices = data.history.prices;
            const bucketMs = timeframeSec * 1000;
            const bucketMap = new Map<number, { time: number; open: number; high: number; low: number; close: number; volume: number }>();

            for (let i = 0; i < times.length; i++) {
              const tMs = Number(times[i]) * 1000;
              const p = Number(prices[i]);
              if (isNaN(p) || p <= 0) continue;
              const bTime = Math.floor(tMs / bucketMs) * bucketMs;

              if (!bucketMap.has(bTime)) {
                bucketMap.set(bTime, { time: bTime, open: p, high: p, low: p, close: p, volume: 1 });
              } else {
                const b = bucketMap.get(bTime)!;
                b.high = Math.max(b.high, p);
                b.low = Math.min(b.low, p);
                b.close = p;
                b.volume += 1;
              }
            }
            const rawBuckets = Array.from(bucketMap.values()).sort((a, b) => a.time - b.time);
            resolve(rawBuckets.length > 0 ? rawBuckets : null);
          } else {
            resolve(null);
          }
        },
        timeout
      });

      try {
        if (isSubMinute) {
          serverDerivWs.send(JSON.stringify({
            ticks_history: derivSymbol,
            end: "latest",
            count: Math.min(1000, count * Math.ceil(60 / timeframeSec) * 2),
            style: "ticks",
            req_id: reqId
          }));
        } else {
          serverDerivWs.send(JSON.stringify({
            ticks_history: derivSymbol,
            end: "latest",
            count: Math.min(count, 300),
            style: "candles",
            granularity,
            req_id: reqId
          }));
        }
      } catch (_) {
        serverDerivPendingRequests.delete(reqId);
        clearTimeout(timeout);
        resolve(null);
      }
    });

    if (res && res.length > 0) return res;
  }

  // 2. Direct standalone WebSocket fallback (guaranteed real Deriv data)
  return await fetchDerivDirectWS(derivSymbol, timeframeSec, count);
}

function startServerDerivWS() {
  const appId = 1089;
  try {
    const ws = new WebSocket(`wss://ws.derivws.com/websockets/v3?app_id=${appId}`, {
      handshakeTimeout: 3000
    });
    serverDerivWs = ws;
    ws.on("open", () => {
      serverDerivWsConnected = true;
      serverDerivConsecutiveFailures = 0;
      console.log("[Server Live Feed] Deriv WebSocket Connected.");
      const symbols = [
        "frxEURUSD", "frxGBPUSD", "frxUSDJPY", "frxEURJPY", "frxEURGBP",
        "frxUSDINR", "frxAUDUSD", "frxUSDCAD", "frxUSDCHF", "frxNZDUSD", "frxGBPJPY",
        "frxXAUUSD", "frxXAGUSD", "frxXPTUSD", "frxOIL", "R_100", "1HZ100V"
      ];
      const reqTicks = () => {
        if (ws.readyState !== WebSocket.OPEN) return;
        symbols.forEach(s => {
          try { ws.send(JSON.stringify({ ticks_history: s, end: "latest", count: 1, style: "ticks" })); } catch (_) {}
        });
      };
      reqTicks();
      setInterval(reqTicks, 1500);
    });
    ws.on("message", (data) => {
      try {
        const msg = JSON.parse(data.toString());

        // Resolve any pending ticks_history candles requests
        const resolvedReqId = Number(msg.req_id || msg.echo_req?.req_id);
        if (resolvedReqId && serverDerivPendingRequests.has(resolvedReqId)) {
          const pending = serverDerivPendingRequests.get(resolvedReqId)!;
          clearTimeout(pending.timeout);
          serverDerivPendingRequests.delete(resolvedReqId);
          pending.resolve(msg);
        }

        if (msg.msg_type === "history" && msg.history?.prices?.length > 0) {
          const sym = msg.echo_req?.ticks_history || "";
          const price = msg.history.prices[msg.history.prices.length - 1];
          const isSynthetic = sym.startsWith("R_") || sym.includes("1HZ") || sym.includes("BOOM") || sym.includes("CRASH");
          if (isSynthetic && price && typeof price === "number" && price > 0) {
            setServerPrice(sym, price);
            if (onServerTickIngest) {
              onServerTickIngest(sym, price, Date.now());
            }
          }
        } else if (msg.msg_type === "tick" && msg.tick) {
          const sym = msg.tick.symbol || "";
          const price = msg.tick.quote;
          const isSynthetic = sym.startsWith("R_") || sym.includes("1HZ") || sym.includes("BOOM") || sym.includes("CRASH");
          if (isSynthetic && price && typeof price === "number" && price > 0) {
            setServerPrice(sym, price);
            if (onServerTickIngest) {
              onServerTickIngest(sym, price, Date.now());
            }
          }
        }
      } catch (_) {}
    });
    ws.on("error", () => {
      // Gracefully handle datacenter network conditions (such as Cloudflare 520) without raising uncaught errors
      serverDerivWsConnected = false;
      serverDerivWs = null;
      serverDerivConsecutiveFailures++;
    });
    ws.on("close", () => {
      serverDerivWsConnected = false;
      serverDerivWs = null;
      // Exponential backoff to avoid hammering if datacenter IP is blocked
      const retryDelay = serverDerivConsecutiveFailures > 2 ? 300000 : 30000;
      setTimeout(startServerDerivWS, retryDelay);
    });
  } catch (err) {
    serverDerivWsConnected = false;
    serverDerivWs = null;
    serverDerivConsecutiveFailures++;
    setTimeout(startServerDerivWS, 60000);
  }
}

// Price feeds are started immediately after httpServer.listen() binds the port (see startServer)

// =========================================================================
// 2. 24/7 INSTANT SERVER-SIDE AUTHORITATIVE TRADE SETTLER (BINOMO-STYLE)
// =========================================================================
interface AuthoritativeSettleResult {
  ok: boolean;
  alreadySettled?: boolean;
  notExpiredYet?: boolean;
  remainingMs?: number;
  status?: "WON" | "LOST" | "DRAW";
  exitPrice?: number;
  profitOrLoss?: number;
  payout?: number;
  settledAt?: string;
  newAvailableBalance?: number;
  error?: string;
  httpStatus?: number;
}

const serverSettlingPromises = new Map<string, Promise<AuthoritativeSettleResult>>();
let isServerSettlerRunning = false;

const MAX_FRESH_SERVER_PRICE_AGE_MS = 6000;

async function resolveAuthoritativeServerExitPrice(
  tradingSymbol?: string,
  assetPair?: string
): Promise<number | null> {
  const cleanSym = (tradingSymbol || assetPair || "")
    .toUpperCase()
    .replace(/^(FX:|OANDA:|TVC:|BINANCE:|CAPITALCOM:|CURRENCYCOM:|FX_IDC:|NSE:|DERIV:)/, "")
    .replace(/[^A-Z0-9]/g, "");

  // 1. Live Server WS Cache — ONLY accept directly if genuinely FRESH (<= 6 seconds old)!
  // Prevents frozen/stale WS cache from ever causing false DRAW outcomes.
  const wsPrimary = tradingSymbol ? getServerPriceWithAge(tradingSymbol) : null;
  if (wsPrimary && wsPrimary.price > 0 && wsPrimary.ageMs <= MAX_FRESH_SERVER_PRICE_AGE_MS) {
    return wsPrimary.price;
  }
  const wsSecondary = assetPair ? getServerPriceWithAge(assetPair) : null;
  if (wsSecondary && wsSecondary.price > 0 && wsSecondary.ageMs <= MAX_FRESH_SERVER_PRICE_AGE_MS) {
    return wsSecondary.price;
  }

  // 2. Direct Fresh Server-Side Spot Fetch for USDT Crypto Pairs (Binance Vision global endpoint -> Binance -> Binance US)
  if (/^[A-Z0-9]{4,14}USDT$/.test(cleanSym)) {
    const freshSpot = await fetchLiveCryptoSpotPriceRest(cleanSym);
    if (typeof freshSpot === "number" && isFinite(freshSpot) && freshSpot > 0) {
      return freshSpot;
    }
  }

  // 3. On-demand Fresh Forex / Metals / Indices refresh via TradingView Scanner API when WS cache is stale or cold
  if (!/USDT$/.test(cleanSym)) {
    try {
      await updateOfficialTradingViewQuotes();
      const refreshed =
        (tradingSymbol ? getServerPrice(tradingSymbol) : null) ||
        cachedForexRates[cleanSym] ||
        cachedForexRates[`FX:${cleanSym}`] ||
        (assetPair ? getServerPrice(assetPair) : null);
      if (typeof refreshed === "number" && isFinite(refreshed) && refreshed > 0) {
        return refreshed;
      }
    } catch {
      // Fall through to last-known cache only if live refresh failed
    }
  }

  // 4. Last-resort fallback to last known server quote if all upstream live fetches temporarily failed
  const fallbackWs = wsPrimary?.price || wsSecondary?.price || null;
  if (typeof fallbackWs === "number" && isFinite(fallbackWs) && fallbackWs > 0) {
    return fallbackWs;
  }
  const fromForex = cachedForexRates[cleanSym] || (assetPair ? cachedForexRates[assetPair] : null);
  if (typeof fromForex === "number" && isFinite(fromForex) && fromForex > 0) {
    return fromForex;
  }

  return null;
}

async function settleSingleSoloTradeAuthoritative(
  tradeId: string,
  expectedUserId?: string
): Promise<AuthoritativeSettleResult> {
  const existingPromise = serverSettlingPromises.get(tradeId);
  if (existingPromise) {
    return existingPromise;
  }

  const workPromise = (async (): Promise<AuthoritativeSettleResult> => {
    try {
      const tradeRef = doc(db, "solo_trades", tradeId);
      const preSnap = await getDoc(tradeRef);
      if (!preSnap.exists()) {
        return { ok: false, error: "Trade not found.", httpStatus: 404 };
      }

      const preTrade = preSnap.data();
      if (expectedUserId && preTrade.userId !== expectedUserId) {
        return { ok: false, error: "Unauthorized trade access.", httpStatus: 403 };
      }

      if (preTrade.status !== "RUNNING") {
        const payoutVal =
          preTrade.status === "WON"
            ? Number(preTrade.stake || 0) + Number(preTrade.profitOrLoss || 0)
            : preTrade.status === "DRAW" && preTrade.drawRule === "REFUND"
            ? Number(preTrade.stake || 0)
            : 0;
        return {
          ok: true,
          alreadySettled: true,
          status: preTrade.status,
          exitPrice: preTrade.exitPrice,
          profitOrLoss: preTrade.profitOrLoss,
          payout: payoutVal,
          settledAt: preTrade.settledAt
        };
      }

      const endTimeMs = new Date(preTrade.endTime).getTime();
      const now = Date.now();
      // Allow 300ms clock skew buffer; prevent premature settlement before expiry
      if (isFinite(endTimeMs) && now < endTimeMs - 300) {
        return {
          ok: false,
          notExpiredYet: true,
          remainingMs: Math.max(0, endTimeMs - now),
          httpStatus: 202
        };
      }

      // Resolve authoritative live exit price strictly on server (never trust client price)
      const resolvedExit = await resolveAuthoritativeServerExitPrice(
        preTrade.tradingSymbol,
        preTrade.assetPair
      );

      let txOutcome: AuthoritativeSettleResult = { ok: false, error: "Settlement skipped." };

      await runTransaction(db, async (transaction) => {
        const currentTradeSnap = await transaction.get(tradeRef);
        if (!currentTradeSnap.exists()) {
          txOutcome = { ok: false, error: "Trade not found.", httpStatus: 404 };
          return;
        }
        const currentTrade = currentTradeSnap.data();
        if (expectedUserId && currentTrade.userId !== expectedUserId) {
          txOutcome = { ok: false, error: "Unauthorized trade access.", httpStatus: 403 };
          return;
        }

        if (currentTrade.status !== "RUNNING") {
          const payoutVal =
            currentTrade.status === "WON"
              ? Number(currentTrade.stake || 0) + Number(currentTrade.profitOrLoss || 0)
              : currentTrade.status === "DRAW" && currentTrade.drawRule === "REFUND"
              ? Number(currentTrade.stake || 0)
              : 0;
          txOutcome = {
            ok: true,
            alreadySettled: true,
            status: currentTrade.status,
            exitPrice: currentTrade.exitPrice,
            profitOrLoss: currentTrade.profitOrLoss,
            payout: payoutVal,
            settledAt: currentTrade.settledAt
          };
          return;
        }

        const entry = Number(currentTrade.entryPrice);
        const exit =
          typeof resolvedExit === "number" && isFinite(resolvedExit) && resolvedExit > 0
            ? resolvedExit
            : entry;

        let isWin = false;
        let isDraw = false;

        if (currentTrade.tradeType === "CALL") {
          if (exit > entry) isWin = true;
          else if (exit === entry) isDraw = true;
        } else {
          // PUT
          if (exit < entry) isWin = true;
          else if (exit === entry) isDraw = true;
        }

        let finalOutcome: "WON" | "LOST" | "DRAW" = "LOST";
        let finalProfitOrLoss = -Number(currentTrade.stake || 0);
        let finalPayout = 0;

        if (isWin) {
          finalOutcome = "WON";
          const profit = (Number(currentTrade.stake || 0) * (Number(currentTrade.payoutPercentage) || 85)) / 100;
          finalPayout = Number(currentTrade.stake || 0) + profit;
          finalProfitOrLoss = profit;
        } else if (isDraw && currentTrade.drawRule === "REFUND") {
          finalOutcome = "DRAW";
          finalPayout = Number(currentTrade.stake || 0);
          finalProfitOrLoss = 0;
        } else {
          finalOutcome = "LOST";
          finalPayout = 0;
          finalProfitOrLoss = -Number(currentTrade.stake || 0);
        }

        const settledIso = new Date().toISOString();
        const userRef = doc(db, "users", currentTrade.userId);

        // Step 1: Execute ALL reads before any writes (Firestore Transaction Rule)
        const uSnap = await transaction.get(userRef);
        let newAvailableBalance: number | undefined = undefined;

        // Step 2: Execute ALL writes
        transaction.update(tradeRef, {
          status: finalOutcome,
          exitPrice: exit,
          profitOrLoss: finalProfitOrLoss,
          settledAt: settledIso
        });

        if (uSnap && uSnap.exists()) {
          const uData = uSnap.data();
          const currAvail = Math.max(0, Number(uData?.availableBalance ?? uData?.balance ?? 0));
          const currBal = Math.max(0, Number(uData?.balance ?? currAvail));

          if (finalPayout > 0) {
            newAvailableBalance = currAvail + finalPayout;
            transaction.update(userRef, {
              availableBalance: newAvailableBalance,
              balance: currBal + finalPayout
            });

            const settleTxId = "tx_solo_set_" + Date.now() + "_" + Math.floor(Math.random() * 100000);
            const settleTxRef = doc(db, "wallet_transactions", settleTxId);
            transaction.set(settleTxRef, {
              id: settleTxId,
              userId: currentTrade.userId,
              userEmail: currentTrade.userEmail,
              userName: currentTrade.userName,
              type: finalOutcome === "WON" ? "TRADE_PROFIT" : finalOutcome === "DRAW" ? "TRADE_REFUND" : "TRADE_LOSS",
              amount: finalPayout,
              status: "APPROVED",
              createdAt: settledIso,
              referenceId: tradeId,
              txDetails: `Solo Option Server Settled (${finalOutcome}): Entry ${entry} -> Exit ${exit} (${currentTrade.assetPair})`
            });
          } else {
            newAvailableBalance = currAvail;
          }
        }

        console.log(
          `[Server Authoritative Auto-Settler] Trade ${tradeId} (${currentTrade.assetPair}) settled -> ${finalOutcome} (Entry: ${entry}, Exit: ${exit}, Payout: ₹${finalPayout})`
        );

        txOutcome = {
          ok: true,
          alreadySettled: false,
          status: finalOutcome,
          exitPrice: exit,
          profitOrLoss: finalProfitOrLoss,
          payout: finalPayout,
          settledAt: settledIso,
          newAvailableBalance
        };
      });

      return txOutcome;
    } catch (err: any) {
      console.error(`[Server Auto-Settler Error] Trade ${tradeId}:`, err?.message);
      return { ok: false, error: "Unable to settle trade right now.", httpStatus: 500 };
    } finally {
      serverSettlingPromises.delete(tradeId);
    }
  })();

  serverSettlingPromises.set(tradeId, workPromise);
  return workPromise;
}

const scheduledExpiryTimers = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleExactServerExpiry(tradeId: string, endTimeIso: string) {
  if (!tradeId || tradeId.startsWith("temp_")) return;
  const endTimeMs = new Date(endTimeIso).getTime();
  if (!isFinite(endTimeMs)) return;

  const existing = scheduledExpiryTimers.get(tradeId);
  if (existing) return;

  const delayMs = Math.max(0, endTimeMs - Date.now());
  const timer = setTimeout(() => {
    scheduledExpiryTimers.delete(tradeId);
    settleSingleSoloTradeAuthoritative(tradeId).catch(() => {});
  }, delayMs);
  scheduledExpiryTimers.set(tradeId, timer);
}

function startRealtimeServerTradeWatcher() {
  try {
    const runningQuery = query(collection(db, "solo_trades"), where("status", "==", "RUNNING"));
    onSnapshot(
      runningQuery,
      (snap) => {
        const activeIds = new Set<string>();
        snap.docs.forEach((docSnap) => {
          const tradeId = docSnap.id;
          const trade = docSnap.data();
          if (!tradeId || tradeId.startsWith("temp_")) return;
          activeIds.add(tradeId);
          scheduleExactServerExpiry(tradeId, trade.endTime);
        });

        // Clean up timers for trades that already settled or were removed
        for (const [id, timer] of scheduledExpiryTimers.entries()) {
          if (!activeIds.has(id)) {
            clearTimeout(timer);
            scheduledExpiryTimers.delete(id);
          }
        }
      },
      (err) => {
        console.warn("[Server Real-Time Trade Watcher Warning]:", err?.message);
      }
    );
  } catch (err: any) {
    console.warn("[Server Real-Time Trade Watcher Init Warning]:", err?.message);
  }
}

async function autoSettleExpiredSoloTradesServer() {
  if (isServerSettlerRunning) return;
  isServerSettlerRunning = true;
  try {
    const tradesCol = collection(db, "solo_trades");
    const q = query(tradesCol, where("status", "==", "RUNNING"));
    const snap = await getDocs(q);

    if (snap.empty) return;

    const now = Date.now();
    const tasks: Promise<any>[] = [];

    for (const docSnap of snap.docs) {
      const trade = docSnap.data();
      const tradeId = docSnap.id;
      if (tradeId.startsWith("temp_")) continue;

      const endTimeMs = new Date(trade.endTime).getTime();

      // Instant 0s authoritative server settlement right at expiry (no 4s wait)
      if (isFinite(endTimeMs) && now >= endTimeMs && !serverSettlingPromises.has(tradeId)) {
        tasks.push(settleSingleSoloTradeAuthoritative(tradeId));
      } else if (isFinite(endTimeMs) && endTimeMs > now) {
        scheduleExactServerExpiry(tradeId, trade.endTime);
      }
    }

    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }
  } catch (err: any) {
    console.error("[Server Auto-Settler Worker Error]:", err?.message);
  } finally {
    isServerSettlerRunning = false;
  }
}

// Start real-time event-driven exact-expiry watcher (0ms delay, zero idle polling quota) + 15s safety sweep
startRealtimeServerTradeWatcher();
setTimeout(autoSettleExpiredSoloTradesServer, 2000);
setInterval(autoSettleExpiredSoloTradesServer, 15000);

/**
 * API: Server-Authoritative Solo Trade Placement
 * Locks a verified fresh server-side live entryPrice and server timestamps so trades NEVER depend
 * on the Android/browser device chart state or clock.
 */
app.post("/api/solo/place", async (req, res) => {
  try {
    const rawUserId = req.body?.userId;
    const rawTradeType = req.body?.tradeType;
    const rawStake = Number(req.body?.stake);
    const rawDuration = Number(req.body?.durationSeconds);
    const rawAssetPair = typeof req.body?.assetPair === "string" ? req.body.assetPair.trim() : "";
    const rawTradingSymbol = typeof req.body?.tradingSymbol === "string" ? req.body.tradingSymbol.trim() : "";
    const rawPayoutPct = Number(req.body?.payoutPercentage);
    const rawDrawRule = req.body?.drawRule === "LOSS" ? "LOSS" : "REFUND";
    const rawTradeId = typeof req.body?.tradeId === "string" ? req.body.tradeId.trim() : "";

    if (typeof rawUserId !== "string" || !/^[A-Za-z0-9_-]{3,128}$/.test(rawUserId.trim())) {
      return res.status(400).json({ ok: false, error: "Valid userId is required." });
    }
    if (rawTradeType !== "CALL" && rawTradeType !== "PUT") {
      return res.status(400).json({ ok: false, error: "Valid tradeType (CALL or PUT) is required." });
    }
    if (!Number.isFinite(rawStake) || rawStake <= 0 || rawStake > 10000000) {
      return res.status(400).json({ ok: false, error: "Valid positive stake is required." });
    }
    if (!Number.isFinite(rawDuration) || rawDuration < 5 || rawDuration > 3600) {
      return res.status(400).json({ ok: false, error: "Valid durationSeconds (5-3600) is required." });
    }
    if (!rawTradingSymbol || rawTradingSymbol.length > 64) {
      return res.status(400).json({ ok: false, error: "Valid tradingSymbol is required." });
    }

    const userId = rawUserId.trim();
    const stake = Math.round(rawStake * 100) / 100;
    const durationSeconds = Math.round(rawDuration);
    const payoutPercentage =
      Number.isFinite(rawPayoutPct) && rawPayoutPct >= 1 && rawPayoutPct <= 200 ? rawPayoutPct : 85;
    const assetPair = rawAssetPair || rawTradingSymbol;
    const tradeId =
      rawTradeId && /^[A-Za-z0-9_-]{6,128}$/.test(rawTradeId)
        ? rawTradeId
        : `solo_tx_${Date.now()}_${Math.floor(Math.random() * 1000000)}`;

    // Warm server feed and capture verified FRESH live market price strictly on server
    warmPoolLiveFeed(rawTradingSymbol, assetPair);
    const liveEntryPrice = await resolveAuthoritativeServerExitPrice(rawTradingSymbol, assetPair);
    if (typeof liveEntryPrice !== "number" || !isFinite(liveEntryPrice) || liveEntryPrice <= 0) {
      return res.status(503).json({
        ok: false,
        error: "Live server market price is syncing. Please try again in a moment."
      });
    }

    const userRef = doc(db, "users", userId);
    const tradeRef = doc(db, "solo_trades", tradeId);
    const txId = `tx_solo_inv_${tradeId.replace(/^solo_tx_/, "")}`;
    const txRef = doc(db, "wallet_transactions", txId);

    let createdTrade: any = null;
    let newAvailableBalance = 0;
    let newLockedBalance = 0;

    await runTransaction(db, async (transaction) => {
      const existingTradeSnap = await transaction.get(tradeRef);
      if (existingTradeSnap.exists()) {
        createdTrade = existingTradeSnap.data();
        const uSnapExisting = await transaction.get(userRef);
        if (uSnapExisting.exists()) {
          const uEx: any = uSnapExisting.data();
          newAvailableBalance = Number(uEx.availableBalance ?? uEx.balance ?? 0);
          newLockedBalance = Number(uEx.lockedBalance ?? 0);
        }
        return;
      }

      const userSnap = await transaction.get(userRef);
      if (!userSnap.exists()) {
        throw new Error("USER_NOT_FOUND");
      }
      const user: any = userSnap.data();
      if (user.isBlocked) {
        throw new Error("ACCOUNT_BLOCKED");
      }
      if (!(user.mobileVerified === true && user.verificationStatus === "approved")) {
        throw new Error("MOBILE_UNVERIFIED");
      }

      const currentAvail = Number(user.availableBalance ?? user.balance ?? 0);
      const currentTotal = Number(user.balance ?? currentAvail);
      const currentLocked = Number(user.lockedBalance ?? 0);
      if (currentAvail < stake) {
        throw new Error(`INSUFFICIENT_BALANCE:${currentAvail.toFixed(2)}`);
      }

      newAvailableBalance = Math.max(0, Math.round((currentAvail - stake) * 100) / 100);
      newLockedBalance = Math.max(0, Math.round(currentLocked * 100) / 100);
      const nextTotal = Math.max(0, Math.round((currentTotal - stake) * 100) / 100);

      const nowMs = Date.now();
      const startTimeIso = new Date(nowMs).toISOString();
      const endTimeIso = new Date(nowMs + durationSeconds * 1000).toISOString();
      const expectedPayout = Math.round((stake + (stake * payoutPercentage) / 100) * 100) / 100;

      createdTrade = {
        id: tradeId,
        userId,
        userEmail: user.email || "",
        userName: user.name || (user.email ? user.email.split("@")[0] : "Trader"),
        tradeType: rawTradeType,
        stake,
        entryPrice: liveEntryPrice,
        exitPrice: null,
        payoutPercentage,
        expectedPayout,
        profitOrLoss: null,
        startTime: startTimeIso,
        endTime: endTimeIso,
        durationSeconds,
        status: "RUNNING",
        assetPair,
        tradingSymbol: rawTradingSymbol,
        drawRule: rawDrawRule,
        txId
      };

      transaction.update(userRef, {
        availableBalance: newAvailableBalance,
        balance: nextTotal
      });

      transaction.set(tradeRef, createdTrade);
      transaction.set(txRef, {
        id: txId,
        userId,
        userEmail: user.email || "",
        userName: user.name || "Trader",
        type: "TRADE_INVEST",
        amount: stake,
        status: "APPROVED",
        createdAt: startTimeIso,
        balanceBefore: currentAvail,
        balanceAfter: newAvailableBalance,
        referenceId: tradeId,
        txDetails: `Solo Option (${rawTradeType}): ${assetPair} @ ${liveEntryPrice} [Server]`
      });
    });

    if (createdTrade && createdTrade.endTime) {
      scheduleExactServerExpiry(tradeId, createdTrade.endTime);
    }

    return res.status(200).json({
      ok: true,
      trade: createdTrade,
      newAvailableBalance,
      newLockedBalance
    });
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg === "USER_NOT_FOUND") {
      return res.status(404).json({ ok: false, error: "User profile not found." });
    }
    if (msg === "ACCOUNT_BLOCKED") {
      return res.status(403).json({ ok: false, error: "Account is restricted." });
    }
    if (msg === "MOBILE_UNVERIFIED") {
      return res.status(403).json({
        ok: false,
        error: "Mobile Verification Required! Please verify your mobile number in Profile Settings."
      });
    }
    if (msg.startsWith("INSUFFICIENT_BALANCE:")) {
      const bal = msg.split(":")[1] || "0.00";
      return res.status(400).json({
        ok: false,
        error: `Insufficient Available Balance (₹${bal}).`
      });
    }
    console.error("[Server Solo Place Error]:", msg);
    return res.status(500).json({ ok: false, error: "Failed to execute solo trade on server." });
  }
});

/**
 * API: Instant Authoritative Solo Trade Settlement (Binomo-style 0s server lock)
 * Called by client right at 00:00 expiry; exit price is ALWAYS determined by server live feed.
 */
app.post("/api/solo/settle", async (req, res) => {
  try {
    const rawTradeId = req.body?.tradeId;
    const rawUserId = req.body?.userId;

    if (typeof rawTradeId !== "string" || !/^[A-Za-z0-9_-]{4,128}$/.test(rawTradeId.trim())) {
      return res.status(400).json({ ok: false, error: "Valid tradeId is required." });
    }
    if (rawUserId !== undefined && (typeof rawUserId !== "string" || rawUserId.trim().length > 128)) {
      return res.status(400).json({ ok: false, error: "Invalid userId." });
    }

    const tradeId = rawTradeId.trim();
    const userId = typeof rawUserId === "string" && rawUserId.trim() ? rawUserId.trim() : undefined;

    const result = await settleSingleSoloTradeAuthoritative(tradeId, userId);
    const statusCode = result.httpStatus || (result.ok ? 200 : 400);
    return res.status(statusCode).json(result);
  } catch {
    return res.status(500).json({ ok: false, error: "Failed to process trade settlement." });
  }
});

// =========================================================================
// 2b. SERVER-SIDE AUTHORITATIVE SHARED POOL TRADING ENGINE (LIVE PRICE LOCK & SETTLE)
// Reuses the exact same live TradingView + Binance price feed used by Solo Options Trading.
// Never trusts client-side prices or allows duplicate start/settlement.
// =========================================================================
const ALLOWED_POOL_TRADE_DURATIONS = new Set<number>([30, 60, 180, 300]);

function normalizePoolTradeDurationSeconds(rawDuration?: number, timeframe?: string): number {
  if (typeof rawDuration === "number" && ALLOWED_POOL_TRADE_DURATIONS.has(rawDuration)) {
    return rawDuration;
  }
  const tf = String(timeframe || "").toUpperCase().trim();
  if (tf === "30S") return 30;
  if (tf === "1M") return 60;
  if (tf === "3M") return 180;
  if (tf === "5M") return 300;
  return 60; // Default 1m expiry
}

function warmPoolLiveFeed(tradingSymbol?: string, assetPair?: string): string {
  const raw = (tradingSymbol || assetPair || "BINANCE:BTCUSDT").trim();
  const upper = raw.toUpperCase();
  const clean = upper
    .replace(/^(BINANCE:|OANDA:|FX:|TVC:|CURRENCYCOM:|CAPITALCOM:|FX_IDC:|NSE:|DERIV:)/, "")
    .replace(/[^A-Z0-9]/g, "");

  if (upper.startsWith("BINANCE:") || /USDT$/.test(clean)) {
    ensureServerBinanceSubscription(raw);
    return "SERVER_BINANCE_LIVE_FEED";
  }
  ensureServerTvSubscription(raw);
  return "SERVER_TRADINGVIEW_LIVE_FEED";
}

interface PoolStartResult {
  ok: boolean;
  action?: "STARTED" | "ALREADY_STARTED" | "REFUNDED_EMPTY" | "REFUNDED_ONE_SIDED" | "ALREADY_FINISHED";
  notExpiredYet?: boolean;
  remainingMs?: number;
  entryPrice?: number;
  tradeStartedAt?: string;
  tradeExpiresAt?: string;
  tradeDurationSeconds?: number;
  priceSource?: string;
  error?: string;
  httpStatus?: number;
}

interface PoolSettleResult {
  ok: boolean;
  alreadySettled?: boolean;
  notExpiredYet?: boolean;
  remainingMs?: number;
  winningSide?: "CALL" | "PUT" | "DRAW";
  entryPrice?: number;
  exitPrice?: number;
  settledAt?: string;
  error?: string;
  httpStatus?: number;
}

const poolStartPromises = new Map<string, Promise<PoolStartResult>>();
const poolSettlingPromises = new Map<string, Promise<PoolSettleResult>>();
const scheduledPoolFundingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const scheduledPoolExpiryTimers = new Map<string, ReturnType<typeof setTimeout>>();
let isServerPoolSweeperRunning = false;

const MAX_SAFE_TIMEOUT_MS = 2_000_000_000; // Stay safely under Node.js 32-bit signed int limit (2^31 - 1)

function scheduleExactPoolFundingExpiry(poolId: string, expiresAtIso: string) {
  if (!poolId) return;
  const expiryMs = new Date(expiresAtIso).getTime();
  if (!isFinite(expiryMs)) return;

  if (scheduledPoolFundingTimers.has(poolId)) return;

  const delayMs = Math.max(0, expiryMs - Date.now());
  if (delayMs > MAX_SAFE_TIMEOUT_MS) return;

  const timer = setTimeout(() => {
    scheduledPoolFundingTimers.delete(poolId);
    startTradePoolAuthoritative(poolId).catch(() => {});
  }, delayMs);
  scheduledPoolFundingTimers.set(poolId, timer);
}

function scheduleExactPoolTradeExpiry(poolId: string, tradeExpiresAtIso: string) {
  if (!poolId) return;
  const endMs = new Date(tradeExpiresAtIso).getTime();
  if (!isFinite(endMs)) return;

  if (scheduledPoolExpiryTimers.has(poolId)) return;

  const delayMs = Math.max(0, endMs - Date.now());
  if (delayMs > MAX_SAFE_TIMEOUT_MS) return;

  const timer = setTimeout(() => {
    scheduledPoolExpiryTimers.delete(poolId);
    settleTradePoolAuthoritative(poolId).catch(() => {});
  }, delayMs);
  scheduledPoolExpiryTimers.set(poolId, timer);
}

async function refundExpiredPoolAtomic(
  poolId: string,
  reasonLabel: string
): Promise<boolean> {
  const poolRef = doc(db, "trade_pools", poolId);
  let refunded = false;

  await runTransaction(db, async (transaction) => {
    const poolSnap = await transaction.get(poolRef);
    if (!poolSnap.exists()) return;
    const pool: any = poolSnap.data();

    if (pool.status !== "WAITING" && !(pool.status === "ACTIVE" && !(typeof pool.entryPrice === "number" && pool.entryPrice > 0))) {
      return;
    }

    const participantsMap = pool.participants || {};
    const participantIds = Object.keys(participantsMap);

    // Step 1: Read all real user docs first (skip virtual platform counterparty)
    const userDocs: Record<string, { ref: any; data: any }> = {};
    for (const uid of participantIds) {
      if (isPlatformCounterpartyParticipant(uid, participantsMap[uid])) continue;
      const uRef = doc(db, "users", uid);
      const uSnap = await transaction.get(uRef);
      if (uSnap.exists()) {
        userDocs[uid] = { ref: uRef, data: uSnap.data() };
      }
    }

    const nowIso = new Date().toISOString();

    // Step 2: Release locked funds and refund principal
    for (const uid of participantIds) {
      const p = participantsMap[uid];
      if (isPlatformCounterpartyParticipant(uid, p)) continue;
      const uEntry = userDocs[uid];
      const stake = Number(p?.amount || 0);
      if (!uEntry || stake <= 0 || pool.isFreePool) continue;

      const u = uEntry.data;
      const avail = Math.max(0, Number(u.availableBalance ?? u.balance ?? 0));
      const locked = Math.max(0, Number(u.lockedBalance ?? 0));
      const nextAvail = Math.round((avail + stake) * 100) / 100;
      const nextLocked = Math.max(0, Math.round((locked - stake) * 100) / 100);
      const nextBal = Math.round((nextAvail + nextLocked) * 100) / 100;

      transaction.update(uEntry.ref, {
        availableBalance: nextAvail,
        lockedBalance: nextLocked,
        balance: nextBal
      });

      const txId = `tx_pool_ref_${Date.now()}_${uid.slice(0, 6)}_${Math.floor(Math.random() * 10000)}`;
      transaction.set(doc(db, "wallet_transactions", txId), {
        id: txId,
        userId: uid,
        userEmail: u.email || p.email || "",
        userName: u.name || p.userName || "Trader",
        type: "TRADE_REFUND",
        amount: stake,
        status: "APPROVED",
        createdAt: nowIso,
        balanceBefore: avail,
        balanceAfter: nextAvail,
        referenceId: poolId,
        txDetails: `Pool Refund (${reasonLabel}): ₹${stake.toFixed(2)} returned to wallet (${pool.assetPair || poolId})`
      });
    }

    transaction.update(poolRef, {
      status: "REFUNDED",
      settledAt: nowIso
    });
    refunded = true;
  });

  if (refunded) {
    scheduleCallPutAutoLaunchCheck("POOL_REFUNDED");
    scheduleFreePoolAutoLaunchCheck("POOL_REFUNDED");
  }

  return refunded;
}

/**
 * Phase A (Server-Authoritative):
 * When funding expires (or cap is reached):
 * 1. Lock all participants
 * 2. Capture live asset price from existing server TradingView/Binance feed as common entry price
 * 3. Start pool trade simultaneously for all participants with selected expiry duration (30s, 1m, 3m, 5m)
 */
async function startTradePoolAuthoritative(poolId: string): Promise<PoolStartResult> {
  const existing = poolStartPromises.get(poolId);
  if (existing) return existing;

  const work = (async (): Promise<PoolStartResult> => {
    try {
      const poolRef = doc(db, "trade_pools", poolId);
      const preSnap = await getDoc(poolRef);
      if (!preSnap.exists()) {
        return { ok: false, error: "Trade pool not found.", httpStatus: 404 };
      }

      const prePool: any = preSnap.data();
      if (prePool.status === "COMPLETED" || prePool.status === "REFUNDED") {
        return { ok: true, action: "ALREADY_FINISHED", httpStatus: 200 };
      }

      if (
        prePool.status === "ACTIVE" &&
        typeof prePool.entryPrice === "number" &&
        prePool.entryPrice > 0 &&
        prePool.tradeExpiresAt
      ) {
        scheduleExactPoolTradeExpiry(poolId, prePool.tradeExpiresAt);
        return {
          ok: true,
          action: "ALREADY_STARTED",
          entryPrice: prePool.entryPrice,
          tradeStartedAt: prePool.tradeStartedAt,
          tradeExpiresAt: prePool.tradeExpiresAt,
          tradeDurationSeconds: prePool.tradeDurationSeconds,
          priceSource: prePool.priceSource
        };
      }

      // Prevent premature start before funding expiry unless cap/maxParticipants already activated the pool
      if (prePool.status === "WAITING" && prePool.expiresAt) {
        const expiryMs = new Date(prePool.expiresAt).getTime();
        const now = Date.now();
        if (isFinite(expiryMs) && now < expiryMs - 300) {
          return {
            ok: false,
            notExpiredYet: true,
            remainingMs: Math.max(0, expiryMs - now),
            httpStatus: 202
          };
        }
      }

      const participantsList: any[] = Object.values(prePool.participants || {}).filter(
        (p: any) => p && p.userId
      );
      const realParticipantsList = participantsList.filter(
        (p: any) => !isPlatformCounterpartyParticipant(p.userId, p)
      );

      if (realParticipantsList.length === 0) {
        await refundExpiredPoolAtomic(poolId, "No Participants Joined");
        return { ok: true, action: "REFUNDED_EMPTY", httpStatus: 200 };
      }

      // CALL/PUT pools require opposing liquidity on BOTH sides; single-sided pools safely refund 100% principal
      if (prePool.isCallPutPool) {
        const callSum: number = participantsList
          .filter((p: any) => (p.side || "CALL") === "CALL")
          .reduce((s: number, p: any) => s + Number(p.amount || 0), 0);
        const putSum: number = participantsList
          .filter((p: any) => p.side === "PUT")
          .reduce((s: number, p: any) => s + Number(p.amount || 0), 0);
        if (callSum <= 0 || putSum <= 0) {
          await refundExpiredPoolAtomic(poolId, "Single-Sided CALL/PUT Pool");
          return { ok: true, action: "REFUNDED_ONE_SIDED", httpStatus: 200 };
        }
      }

      // Capture verified server-side live entry price from the existing TradingView / Binance feed
      const priceSource = warmPoolLiveFeed(prePool.tradingSymbol, prePool.assetPair);
      const liveEntryPrice = await resolveAuthoritativeServerExitPrice(
        prePool.tradingSymbol,
        prePool.assetPair
      );

      if (typeof liveEntryPrice !== "number" || !isFinite(liveEntryPrice) || liveEntryPrice <= 0) {
        // Schedule a rapid 2s retry while live feed ticks arrive
        setTimeout(() => startTradePoolAuthoritative(poolId).catch(() => {}), 2000);
        return {
          ok: false,
          error: "Live market price feed is initializing. Retrying automatically.",
          httpStatus: 503
        };
      }

      let txResult: PoolStartResult = { ok: false, error: "Could not start pool trade." };

      await runTransaction(db, async (transaction) => {
        const curSnap = await transaction.get(poolRef);
        if (!curSnap.exists()) {
          txResult = { ok: false, error: "Trade pool not found.", httpStatus: 404 };
          return;
        }
        const cur: any = curSnap.data();

        if (cur.status === "COMPLETED" || cur.status === "REFUNDED") {
          txResult = { ok: true, action: "ALREADY_FINISHED", httpStatus: 200 };
          return;
        }

        if (
          cur.status === "ACTIVE" &&
          typeof cur.entryPrice === "number" &&
          cur.entryPrice > 0 &&
          cur.tradeExpiresAt
        ) {
          txResult = {
            ok: true,
            action: "ALREADY_STARTED",
            entryPrice: cur.entryPrice,
            tradeStartedAt: cur.tradeStartedAt,
            tradeExpiresAt: cur.tradeExpiresAt,
            tradeDurationSeconds: cur.tradeDurationSeconds,
            priceSource: cur.priceSource
          };
          return;
        }

        const nowMs = Date.now();
        const durationSec = normalizePoolTradeDurationSeconds(cur.tradeDurationSeconds, cur.timeframe);
        const startedIso = new Date(nowMs).toISOString();
        const expiresIso = new Date(nowMs + durationSec * 1000).toISOString();

        const startUpdatePayload: Record<string, any> = {
          status: "ACTIVE",
          participantsLockedAt: startedIso,
          tradeStartedAt: startedIso,
          tradeExpiresAt: expiresIso,
          tradeDurationSeconds: durationSec,
          entryPrice: liveEntryPrice,
          priceSource
        };

        // Server-side guarantee: if real users exist on BOTH CALL and PUT, always strip any leftover platform counterparty before locking
        if (cur.isCallPutPool && cur.participants) {
          const cleaned = stripPlatformIfBothRealSides(cur.participants);
          if (cleaned.changed) {
            startUpdatePayload.participants = cleaned.participants;
            startUpdatePayload.participantsCount = cleaned.participantsCount;
            startUpdatePayload.totalCollected = cleaned.totalCollected;
            startUpdatePayload.callTotal = cleaned.callTotal;
            startUpdatePayload.putTotal = cleaned.putTotal;
            startUpdatePayload.callParticipantsCount = cleaned.callParticipantsCount;
            startUpdatePayload.putParticipantsCount = cleaned.putParticipantsCount;
          }
        }

        transaction.update(poolRef, startUpdatePayload);

        txResult = {
          ok: true,
          action: "STARTED",
          entryPrice: liveEntryPrice,
          tradeStartedAt: startedIso,
          tradeExpiresAt: expiresIso,
          tradeDurationSeconds: durationSec,
          priceSource
        };
      });

      if (txResult.ok && txResult.tradeExpiresAt) {
        scheduleExactPoolTradeExpiry(poolId, txResult.tradeExpiresAt);
        console.log(
          `[Server Pool Engine] Pool ${poolId} (${prePool.assetPair}) LOCKED & STARTED | Entry: ${txResult.entryPrice} | Duration: ${txResult.tradeDurationSeconds}s | Expires: ${txResult.tradeExpiresAt}`
        );
        if (prePool.isCallPutPool) {
          scheduleCallPutAutoLaunchCheck("POOL_LOCKED");
        } else if (prePool.isFreePool) {
          scheduleFreePoolAutoLaunchCheck("POOL_LOCKED");
        }
      }

      return txResult;
    } catch (err: any) {
      console.error(`[Server Pool Engine Start Error] ${poolId}:`, err?.message);
      return { ok: false, error: "Unable to start pool trade right now.", httpStatus: 500 };
    } finally {
      poolStartPromises.delete(poolId);
    }
  })();

  poolStartPromises.set(poolId, work);
  return work;
}

/**
 * Phase B (Server-Authoritative):
 * At selected trade expiry (30s / 1m / 3m / 5m):
 * 1. Capture verified server closing price from existing TradingView / Binance feed
 * 2. Determine CALL/PUT WIN, LOSS, or DRAW automatically
 * 3. Deduct platform commission (default 5%) and distribute remaining losing pool proportionally among winners
 * 4. Save all prices, timestamps, results, and payouts atomically in Firestore (prevents duplicate settlement)
 */
async function settleTradePoolAuthoritative(poolId: string): Promise<PoolSettleResult> {
  const existing = poolSettlingPromises.get(poolId);
  if (existing) return existing;

  const work = (async (): Promise<PoolSettleResult> => {
    try {
      const poolRef = doc(db, "trade_pools", poolId);
      const preSnap = await getDoc(poolRef);
      if (!preSnap.exists()) {
        return { ok: false, error: "Trade pool not found.", httpStatus: 404 };
      }

      const prePool: any = preSnap.data();

      // Guard against duplicate settlement
      if (prePool.status === "COMPLETED" || prePool.status === "REFUNDED" || prePool.outcome || prePool.settledAt) {
        return {
          ok: true,
          alreadySettled: true,
          winningSide: prePool.outcome?.winningSide,
          entryPrice: prePool.entryPrice ?? prePool.outcome?.entryPrice,
          exitPrice: prePool.exitPrice ?? prePool.outcome?.exitPrice,
          settledAt: prePool.settledAt ?? prePool.outcome?.completedAt
        };
      }

      if (prePool.status !== "ACTIVE") {
        return { ok: false, error: `Pool is ${prePool.status}, not ACTIVE.`, httpStatus: 400 };
      }

      // If pool was marked ACTIVE before entryPrice was captured, start it now
      if (!(typeof prePool.entryPrice === "number" && prePool.entryPrice > 0) || !prePool.tradeExpiresAt) {
        await startTradePoolAuthoritative(poolId);
        return { ok: false, notExpiredYet: true, httpStatus: 202 };
      }

      const endMs = new Date(prePool.tradeExpiresAt).getTime();
      const now = Date.now();
      if (isFinite(endMs) && now < endMs - 300) {
        return {
          ok: false,
          notExpiredYet: true,
          remainingMs: Math.max(0, endMs - now),
          httpStatus: 202
        };
      }

      // Capture verified server-side closing price (NEVER trust client price)
      warmPoolLiveFeed(prePool.tradingSymbol, prePool.assetPair);
      const resolvedExitPrice = await resolveAuthoritativeServerExitPrice(
        prePool.tradingSymbol,
        prePool.assetPair
      );

      if (typeof resolvedExitPrice !== "number" || !isFinite(resolvedExitPrice) || resolvedExitPrice <= 0) {
        setTimeout(() => settleTradePoolAuthoritative(poolId).catch(() => {}), 2000);
        return {
          ok: false,
          error: "Verified closing price temporarily unavailable. Retrying automatically.",
          httpStatus: 503
        };
      }

      let txOutcome: PoolSettleResult = { ok: false, error: "Settlement skipped." };

      await runTransaction(db, async (transaction) => {
        // Step 1: Execute ALL Firestore reads BEFORE any writes
        const curSnap = await transaction.get(poolRef);
        if (!curSnap.exists()) {
          txOutcome = { ok: false, error: "Trade pool not found.", httpStatus: 404 };
          return;
        }
        const cur: any = curSnap.data();

        // Atomic duplicate-settlement guard
        if (cur.status !== "ACTIVE" || cur.outcome || cur.settledAt) {
          txOutcome = {
            ok: true,
            alreadySettled: true,
            winningSide: cur.outcome?.winningSide,
            entryPrice: cur.entryPrice ?? cur.outcome?.entryPrice,
            exitPrice: cur.exitPrice ?? cur.outcome?.exitPrice,
            settledAt: cur.settledAt ?? cur.outcome?.completedAt
          };
          return;
        }

        let effectiveCommissionRate = cur.commissionRate;
        if (cur.isCallPutPool && (typeof effectiveCommissionRate !== "number" || !isFinite(effectiveCommissionRate))) {
          const cfgSnap = await transaction.get(doc(db, "app_settings", "pool_commission_config"));
          effectiveCommissionRate = cfgSnap.exists()
            ? normalizeCommissionRate((cfgSnap.data() as any)?.defaultCommissionRate)
            : DEFAULT_POOL_COMMISSION_RATE;
        } else if (cur.isCallPutPool) {
          effectiveCommissionRate = normalizeCommissionRate(effectiveCommissionRate);
        }

        const participantsMap = cur.participants || {};
        const participantIds = Object.keys(participantsMap);
        const userDocs: Record<string, { ref: any; data: any }> = {};
        for (const uid of participantIds) {
          if (isPlatformCounterpartyParticipant(uid, participantsMap[uid])) continue;
          const uRef = doc(db, "users", uid);
          const uSnap = await transaction.get(uRef);
          if (uSnap.exists()) {
            userDocs[uid] = { ref: uRef, data: uSnap.data() };
          }
        }

        // Step 2: Pure server-side price comparison & payout math
        const entry = Number(cur.entryPrice);
        const exit = Number(resolvedExitPrice);
        const priceDelta = Number((exit - entry).toFixed(8));
        const settledIso = new Date().toISOString();

        if (cur.isCallPutPool) {
          const winningSide: "CALL" | "PUT" | "DRAW" =
            exit > entry ? "CALL" : exit < entry ? "PUT" : "DRAW";

          const summary = calculateCallPutPoolSettlement(
            participantsMap,
            winningSide,
            effectiveCommissionRate,
            { entryPrice: entry, exitPrice: exit }
          );

          // Hard safety invariant: total distribution + commission can NEVER exceed collected losses
          if (!summary.isDraw && !summary.isNoOpponentRefund) {
            const distP = Math.round(summary.totalDistributedProfit * 100);
            const commP = Math.round(summary.platformCommission * 100);
            const lossP = Math.round(summary.totalLosingPool * 100);
            if (distP > lossP || distP + commP > lossP) {
              throw new Error("Settlement invariant violation: payout exceeded collected losses.");
            }
          }

          const payouts: Record<string, number> = {};

          for (const uid of Object.keys(summary.userBreakdowns)) {
            const row = summary.userBreakdowns[uid];
            payouts[uid] = row.finalPayout;

            if (isPlatformCounterpartyParticipant(uid, row)) continue;
            const uEntry = userDocs[uid];
            if (!uEntry) continue;
            const u = uEntry.data;
            const avail = Math.max(0, Number(u.availableBalance ?? u.balance ?? 0));
            const locked = Math.max(0, Number(u.lockedBalance ?? 0));
            const nextLocked = Math.max(0, Math.round((locked - row.investment) * 100) / 100);
            const nextAvail = Math.round((avail + row.finalPayout) * 100) / 100;
            const nextBal = Math.round((nextAvail + nextLocked) * 100) / 100;

            transaction.update(uEntry.ref, {
              availableBalance: nextAvail,
              lockedBalance: nextLocked,
              balance: nextBal
            });

            const txId = `tx_cp_auto_${Date.now()}_${uid.slice(0, 6)}_${Math.floor(Math.random() * 10000)}`;
            const txType =
              summary.isDraw || summary.isNoOpponentRefund
                ? "TRADE_REFUND"
                : row.isWinner
                ? "TRADE_PROFIT"
                : "TRADE_LOSS";

            transaction.set(doc(db, "wallet_transactions", txId), {
              id: txId,
              userId: uid,
              userEmail: u.email || row.email || "",
              userName: u.name || row.userName || "Trader",
              type: txType,
              amount:
                summary.isDraw || summary.isNoOpponentRefund
                  ? row.investment
                  : row.isWinner
                  ? row.profitOrLoss
                  : row.investment,
              status: "APPROVED",
              createdAt: settledIso,
              balanceBefore: avail,
              balanceAfter: nextAvail,
              referenceId: poolId,
              txDetails: summary.isDraw
                ? `CALL/PUT Pool DRAW (Entry ${entry} -> Exit ${exit}): 100% Principal Refunded ₹${row.finalPayout.toFixed(2)} (₹0 fee)`
                : summary.isNoOpponentRefund
                ? `CALL/PUT Pool Single-Side Refund: ₹${row.finalPayout.toFixed(2)} returned (₹0 fee)`
                : row.isWinner
                ? `CALL/PUT Pool WIN (${row.side} | Entry ${entry} -> Exit ${exit}): Invested ₹${row.investment.toFixed(2)}, Profit +₹${row.profitOrLoss.toFixed(2)}, Comm ₹${row.commission.toFixed(2)} (${summary.commissionRate}%), Payout ₹${row.finalPayout.toFixed(2)}`
                : `CALL/PUT Pool LOSS (${row.side} | Entry ${entry} -> Exit ${exit}): Stake ₹${row.investment.toFixed(2)} collected into winner pool`
            });
          }

          const outcome = {
            profitOrLoss: summary.totalDistributedProfit,
            isProfit: !summary.isDraw && !summary.isNoOpponentRefund && summary.totalDistributedProfit > 0,
            isDraw: !!summary.isDraw,
            percentageChange:
              summary.totalWinningPool > 0
                ? Math.round((summary.totalDistributedProfit / summary.totalWinningPool) * 10000) / 100
                : 0,
            payouts,
            completedAt: settledIso,
            winningSide,
            entryPrice: entry,
            exitPrice: exit,
            priceDelta,
            tradeStartedAt: cur.tradeStartedAt,
            tradeExpiresAt: cur.tradeExpiresAt,
            settlementSource: "SERVER_AUTO",
            callPutSettlement: summary
          };

          transaction.update(poolRef, {
            status: "COMPLETED",
            exitPrice: exit,
            settledAt: settledIso,
            outcome
          });

          txOutcome = {
            ok: true,
            alreadySettled: false,
            winningSide,
            entryPrice: entry,
            exitPrice: exit,
            settledAt: settledIso
          };
        } else {
          // Standard or Free Pool server-authoritative settlement
          const isDraw = exit === entry;
          const isWin = !isDraw && (cur.tradeType === "CALL" ? exit > entry : exit < entry);
          const winningSide: "CALL" | "PUT" | "DRAW" = isDraw ? "DRAW" : exit > entry ? "CALL" : "PUT";
          const expectedPct = Number(cur.expectedReturn || 15);
          const freeReward = Number(cur.freeRewardAmount || 10);

          const payouts: Record<string, number> = {};
          let totalNetProfitOrLoss = 0;

          for (const uid of participantIds) {
            const p = participantsMap[uid];
            const stake = cur.isFreePool ? 0 : Number(p?.amount || 0);
            let payout = 0;
            let userPnl = 0;

            if (isDraw) {
              payout = stake;
              userPnl = 0;
            } else if (cur.isFreePool) {
              payout = isWin ? freeReward : 0;
              userPnl = payout;
            } else if (isWin) {
              userPnl = Math.round(((stake * expectedPct) / 100) * 100) / 100;
              payout = Math.round((stake + userPnl) * 100) / 100;
            } else {
              userPnl = -stake;
              payout = 0;
            }

            payouts[uid] = payout;
            totalNetProfitOrLoss = Math.round((totalNetProfitOrLoss + userPnl) * 100) / 100;

            const uEntry = userDocs[uid];
            if (!uEntry) continue;
            const u = uEntry.data;
            const avail = Math.max(0, Number(u.availableBalance ?? u.balance ?? 0));
            const locked = Math.max(0, Number(u.lockedBalance ?? 0));
            const nextLocked = Math.max(0, Math.round((locked - stake) * 100) / 100);
            const nextAvail = Math.round((avail + payout) * 100) / 100;
            const nextBal = Math.round((nextAvail + nextLocked) * 100) / 100;

            transaction.update(uEntry.ref, {
              availableBalance: nextAvail,
              lockedBalance: nextLocked,
              balance: nextBal
            });

            const txId = `tx_pool_auto_${Date.now()}_${uid.slice(0, 6)}_${Math.floor(Math.random() * 10000)}`;
            transaction.set(doc(db, "wallet_transactions", txId), {
              id: txId,
              userId: uid,
              userEmail: u.email || p.email || "",
              userName: u.name || p.userName || "Trader",
              type: isDraw
                ? "TRADE_REFUND"
                : cur.isFreePool
                ? (isWin ? "BONUS" : "TRADE_LOSS")
                : (isWin ? "TRADE_PROFIT" : "TRADE_LOSS"),
              amount: isDraw ? stake : Math.abs(userPnl),
              status: "APPROVED",
              createdAt: settledIso,
              balanceBefore: avail,
              balanceAfter: nextAvail,
              referenceId: poolId,
              txDetails: isDraw
                ? `Pool Trade DRAW (Entry ${entry} -> Exit ${exit}): Principal ₹${stake.toFixed(2)} refunded`
                : `Pool Trade ${isWin ? "WIN" : "LOSS"} (${cur.tradeType} | Entry ${entry} -> Exit ${exit}): Payout ₹${payout.toFixed(2)}`
            });
          }

          const outcome = {
            profitOrLoss: totalNetProfitOrLoss,
            isProfit: isWin,
            isDraw,
            percentageChange: isDraw ? 0 : isWin ? (cur.isFreePool ? 100 : expectedPct) : -100,
            payouts,
            completedAt: settledIso,
            winningSide,
            entryPrice: entry,
            exitPrice: exit,
            priceDelta,
            tradeStartedAt: cur.tradeStartedAt,
            tradeExpiresAt: cur.tradeExpiresAt,
            settlementSource: "SERVER_AUTO"
          };

          transaction.update(poolRef, {
            status: "COMPLETED",
            exitPrice: exit,
            settledAt: settledIso,
            outcome
          });

          txOutcome = {
            ok: true,
            alreadySettled: false,
            winningSide,
            entryPrice: entry,
            exitPrice: exit,
            settledAt: settledIso
          };
        }
      });

      if (txOutcome.ok && !txOutcome.alreadySettled) {
        console.log(
          `[Server Pool Engine] Pool ${poolId} (${prePool.assetPair}) SETTLED -> ${txOutcome.winningSide} | Entry: ${txOutcome.entryPrice} -> Exit: ${txOutcome.exitPrice}`
        );
        if (prePool.isCallPutPool) {
          scheduleCallPutAutoLaunchCheck("POOL_SETTLED");
        } else if (prePool.isFreePool) {
          scheduleFreePoolAutoLaunchCheck("POOL_SETTLED");
        }
      }

      return txOutcome;
    } catch (err: any) {
      console.error(`[Server Pool Engine Settle Error] ${poolId}:`, err?.message);
      return { ok: false, error: "Unable to settle pool right now.", httpStatus: 500 };
    } finally {
      poolSettlingPromises.delete(poolId);
    }
  })();

  poolSettlingPromises.set(poolId, work);
  return work;
}

const poolReconcileInFlight = new Set<string>();

function stripPlatformIfBothRealSides(participantsMap: Record<string, any> | undefined): {
  changed: boolean;
  participants: Record<string, any>;
  participantsCount: number;
  totalCollected: number;
  callTotal: number;
  putTotal: number;
  callParticipantsCount: number;
  putParticipantsCount: number;
  realCallCount: number;
  realPutCount: number;
  hasPlatform: boolean;
} {
  const nextParticipants: Record<string, any> = { ...(participantsMap || {}) };
  let realCallCount = 0;
  let realPutCount = 0;
  let hasPlatform = false;

  for (const [uid, entry] of Object.entries(nextParticipants)) {
    if (!entry) continue;
    if (isPlatformCounterpartyParticipant(uid, entry)) {
      hasPlatform = true;
      continue;
    }
    const side = entry.side === "PUT" ? "PUT" : "CALL";
    if (side === "CALL") realCallCount += 1;
    else realPutCount += 1;
  }

  let changed = false;
  if (realCallCount > 0 && realPutCount > 0 && hasPlatform) {
    for (const uid of Object.keys(nextParticipants)) {
      if (isPlatformCounterpartyParticipant(uid, nextParticipants[uid])) {
        delete nextParticipants[uid];
        changed = true;
      }
    }
    hasPlatform = false;
  }

  let callTotal = 0;
  let putTotal = 0;
  let callParticipantsCount = 0;
  let putParticipantsCount = 0;

  for (const uid of Object.keys(nextParticipants)) {
    const entry = nextParticipants[uid];
    if (!entry) continue;
    const amt = Number(entry.amount || 0);
    const side = entry.side === "PUT" ? "PUT" : "CALL";
    if (side === "CALL") {
      callTotal += amt;
      callParticipantsCount += 1;
    } else {
      putTotal += amt;
      putParticipantsCount += 1;
    }
  }

  callTotal = Math.round(callTotal * 100) / 100;
  putTotal = Math.round(putTotal * 100) / 100;
  const totalCollected = Math.round((callTotal + putTotal) * 100) / 100;
  const participantsCount = Object.keys(nextParticipants).length;

  for (const uid of Object.keys(nextParticipants)) {
    const entry = nextParticipants[uid];
    if (!entry) continue;
    const side = entry.side === "PUT" ? "PUT" : "CALL";
    const denom = side === "CALL" ? callTotal : putTotal;
    nextParticipants[uid] = {
      ...entry,
      sharePercentage: denom > 0 ? Math.round((Number(entry.amount || 0) / denom) * 10000) / 100 : 0
    };
  }

  return {
    changed,
    participants: nextParticipants,
    participantsCount,
    totalCollected,
    callTotal,
    putTotal,
    callParticipantsCount,
    putParticipantsCount,
    realCallCount,
    realPutCount,
    hasPlatform
  };
}

async function reconcilePoolPlatformCounterparty(poolId: string): Promise<void> {
  if (!poolId || poolReconcileInFlight.has(poolId)) return;
  poolReconcileInFlight.add(poolId);
  try {
    const poolRef = doc(db, "trade_pools", poolId);
    const cfgRef = doc(db, "app_settings", "pool_commission_config");

    await runTransaction(db, async (transaction) => {
      const poolSnap = await transaction.get(poolRef);
      if (!poolSnap.exists()) return;
      const pool: any = poolSnap.data();
      if (!pool.isCallPutPool || pool.status !== "WAITING") return;

      const cfgSnap = await transaction.get(cfgRef);
      const cfgData: any = cfgSnap.exists() ? cfgSnap.data() : {};
      const platformEnabled = cfgData?.platformCounterpartyEnabled === true;
      const platformName =
        typeof cfgData?.platformCounterpartyName === "string" && cfgData.platformCounterpartyName.trim()
          ? cfgData.platformCounterpartyName.trim().slice(0, 40)
          : "Platform Auto-Match";
      const platformBadge =
        typeof cfgData?.platformCounterpartyBadge === "string"
          ? cfgData.platformCounterpartyBadge.trim().slice(0, 20)
          : "Platform";

      const res = stripPlatformIfBothRealSides(pool.participants);

      // Case 1: Real users exist on BOTH CALL & PUT -> remove temporary platform trade immediately
      if (res.changed) {
        transaction.update(poolRef, {
          participants: res.participants,
          participantsCount: res.participantsCount,
          totalCollected: res.totalCollected,
          callTotal: res.callTotal,
          putTotal: res.putTotal,
          callParticipantsCount: res.callParticipantsCount,
          putParticipantsCount: res.putParticipantsCount
        });
        console.log(`[Platform Auto-Match] Removed temporary platform trade from pool ${poolId} (real users on both CALL & PUT).`);
        return;
      }

      // Case 2: Only ONE side has real user(s), no platform trade yet, AND Admin has Platform Auto-Match ON -> insert opposite platform trade
      if (
        platformEnabled &&
        !res.hasPlatform &&
        ((res.realCallCount > 0 && res.realPutCount === 0) ||
          (res.realPutCount > 0 && res.realCallCount === 0))
      ) {
        const oppositeSide = res.realCallCount > 0 ? "PUT" : "CALL";
        const fixedEntry = Math.max(1, Number(pool.fixedEntryAmount ?? pool.minContribution ?? 50));
        const withPlatform: Record<string, any> = {
          ...res.participants,
          [PLATFORM_COUNTERPARTY_UID]: {
            userId: PLATFORM_COUNTERPARTY_UID,
            email: "platform@liquidity.system",
            userName: platformName,
            amount: fixedEntry,
            sharePercentage: 100,
            joinedAt: new Date().toISOString(),
            side: oppositeSide,
            isPlatformCounterparty: true,
            platformBadgeLabel: platformBadge
          }
        };
        const recomputed = stripPlatformIfBothRealSides(withPlatform);
        transaction.update(poolRef, {
          participants: recomputed.participants,
          participantsCount: recomputed.participantsCount,
          totalCollected: recomputed.totalCollected,
          callTotal: recomputed.callTotal,
          putTotal: recomputed.putTotal,
          callParticipantsCount: recomputed.callParticipantsCount,
          putParticipantsCount: recomputed.putParticipantsCount
        });
        console.log(`[Platform Auto-Match] Inserted ${oppositeSide} ₹${fixedEntry} platform trade into pool ${poolId}.`);
      }
    });
  } catch (err: any) {
    console.warn(`[Platform Auto-Match Reconcile] Pool ${poolId}:`, err?.message || err);
  } finally {
    poolReconcileInFlight.delete(poolId);
  }
}

function startRealtimeServerPoolWatcher() {
  try {
    const poolsQuery = query(
      collection(db, "trade_pools"),
      where("status", "in", ["WAITING", "ACTIVE"])
    );
    onSnapshot(
      poolsQuery,
      (snap) => {
        const waitingIds = new Set<string>();
        const activeIds = new Set<string>();
        const now = Date.now();

        snap.docs.forEach((docSnap) => {
          const poolId = docSnap.id;
          const pool: any = docSnap.data();
          if (!poolId) return;

          // Keep the existing server TradingView / Binance price feed warm for every live pool symbol
          warmPoolLiveFeed(pool.tradingSymbol, pool.assetPair);

          if (pool.status === "WAITING" && pool.expiresAt) {
            waitingIds.add(poolId);
            // Server-authoritative reconciliation for Platform Auto-Match (works even if a client has a cached tab)
            if (pool.isCallPutPool && pool.participants) {
              const check = stripPlatformIfBothRealSides(pool.participants);
              const needsRemoval = check.changed;
              const needsInsertCheck =
                !check.hasPlatform &&
                ((check.realCallCount > 0 && check.realPutCount === 0) ||
                  (check.realPutCount > 0 && check.realCallCount === 0));
              if (needsRemoval || needsInsertCheck) {
                reconcilePoolPlatformCounterparty(poolId).catch(() => {});
              }
            }
            const expMs = new Date(pool.expiresAt).getTime();
            if (isFinite(expMs) && now >= expMs) {
              startTradePoolAuthoritative(poolId).catch(() => {});
            } else {
              scheduleExactPoolFundingExpiry(poolId, pool.expiresAt);
            }
          } else if (pool.status === "ACTIVE") {
            activeIds.add(poolId);
            const hasValidEntry =
              typeof pool.entryPrice === "number" && pool.entryPrice > 0 && !!pool.tradeExpiresAt;
            if (!hasValidEntry) {
              // Pool became ACTIVE (e.g. target cap hit early) -> capture authoritative server entryPrice now
              startTradePoolAuthoritative(poolId).catch(() => {});
            } else {
              const endMs = new Date(pool.tradeExpiresAt).getTime();
              if (isFinite(endMs) && now >= endMs) {
                settleTradePoolAuthoritative(poolId).catch(() => {});
              } else {
                scheduleExactPoolTradeExpiry(poolId, pool.tradeExpiresAt);
              }
            }
          }
        });

        for (const [id, timer] of scheduledPoolFundingTimers.entries()) {
          if (!waitingIds.has(id)) {
            clearTimeout(timer);
            scheduledPoolFundingTimers.delete(id);
          }
        }
        for (const [id, timer] of scheduledPoolExpiryTimers.entries()) {
          if (!activeIds.has(id)) {
            clearTimeout(timer);
            scheduledPoolExpiryTimers.delete(id);
          }
        }
        // If auto-launch is enabled and the required slot just opened up (e.g. admin manually settled/deleted a pool), launch next round
        scheduleCallPutAutoLaunchCheck("POOL_WATCHER_SNAPSHOT");
        scheduleFreePoolAutoLaunchCheck("POOL_WATCHER_SNAPSHOT");
      },
      (err) => {
        console.warn("[Server Real-Time Pool Watcher Warning]:", err?.message);
      }
    );
  } catch (err: any) {
    console.warn("[Server Real-Time Pool Watcher Init Warning]:", err?.message);
  }
}

// ============================================================================
// SERVER-AUTHORITATIVE MULTI-SLOT FIXED-ENTRY CALL/PUT POOL AUTO-LAUNCH ENGINE
// Runs 24/7 on the server with independent slots for different Fixed Entry fees.
// ============================================================================
interface ServerCallPutAutoLaunchSlot {
  id: string;
  name: string;
  enabled: boolean;
  fixedEntryAmount: number;
  assetPair: string;
  tradingSymbol: string;
  rotatePairs: boolean;
  rotationPairs: Array<{ pair: string; symbol: string }>;
  maxParticipants: number;
  fundingDurationSeconds: number;
  tradeDurationSeconds: 30 | 60 | 180 | 300;
  commissionRate: number;
  riskLevel: "NO_RISK" | "LOW" | "MEDIUM" | "HIGH";
  launchTrigger: "ON_SETTLE" | "ON_LOCK";
  delayBetweenPoolsSeconds: number;
  roundCounter: number;
  lastLaunchedPoolId?: string;
  lastLaunchedAt?: string;
}

interface ServerCallPutAutoLaunchConfig {
  enabled: boolean;
  slots: ServerCallPutAutoLaunchSlot[];
  roundCounter: number;
  lastLaunchedPoolId?: string;
  lastLaunchedAt?: string;
}

const DEFAULT_SERVER_AUTO_LAUNCH_PAIRS = [
  { pair: "BTC / USDT (Bitcoin)", symbol: "BINANCE:BTCUSDT" },
  { pair: "EUR / USD (Euro / Dollar)", symbol: "FX:EURUSD" },
  { pair: "XAU / USD (Gold)", symbol: "OANDA:XAUUSD" },
  { pair: "ETH / USDT (Ethereum)", symbol: "BINANCE:ETHUSDT" }
];

let cachedAutoLaunchConfig: ServerCallPutAutoLaunchConfig | null = null;
let autoLaunchInFlight: Promise<{
  ok: boolean;
  launched?: boolean;
  launchedCount?: number;
  poolId?: string;
  reason?: string;
}> | null = null;
let pendingAutoLaunchTimer: ReturnType<typeof setTimeout> | null = null;

function parseServerAutoLaunchSlot(raw: any, fallbackId: string): ServerCallPutAutoLaunchSlot {
  const tradeDur = normalizePoolTradeDurationSeconds(raw?.tradeDurationSeconds, "1M");
  const safeTradeDur: 30 | 60 | 180 | 300 =
    tradeDur === 30 || tradeDur === 60 || tradeDur === 180 || tradeDur === 300 ? tradeDur : 60;
  const fundingRaw = Number(raw?.fundingDurationSeconds);
  const fundingDurationSeconds =
    Number.isFinite(fundingRaw) && fundingRaw >= 30
      ? Math.min(86400, Math.round(fundingRaw))
      : 120;
  const fixedRaw = Number(raw?.fixedEntryAmount ?? raw?.minContribution);
  const fixedEntryAmount =
    Number.isFinite(fixedRaw) && fixedRaw >= 1 ? Math.min(1000000, Math.round(fixedRaw)) : 50;
  const maxPartRaw = Number(raw?.maxParticipants);
  const maxParticipants =
    Number.isFinite(maxPartRaw) && maxPartRaw >= 2 ? Math.min(1000, Math.round(maxPartRaw)) : 50;
  const delayRaw = Number(raw?.delayBetweenPoolsSeconds);
  const delayBetweenPoolsSeconds =
    Number.isFinite(delayRaw) && delayRaw >= 0 ? Math.min(300, Math.round(delayRaw)) : 3;
  const riskLevel =
    raw?.riskLevel === "NO_RISK" ||
    raw?.riskLevel === "LOW" ||
    raw?.riskLevel === "MEDIUM" ||
    raw?.riskLevel === "HIGH"
      ? raw.riskLevel
      : "MEDIUM";
  const launchTrigger = raw?.launchTrigger === "ON_LOCK" ? "ON_LOCK" : "ON_SETTLE";
  const rotationPairs =
    Array.isArray(raw?.rotationPairs) && raw.rotationPairs.length > 0
      ? raw.rotationPairs.filter((p: any) => p && typeof p.pair === "string" && typeof p.symbol === "string")
      : DEFAULT_SERVER_AUTO_LAUNCH_PAIRS;

  const id = typeof raw?.id === "string" && raw.id.trim() ? raw.id.trim() : fallbackId;
  const assetPair =
    typeof raw?.assetPair === "string" && raw.assetPair.trim()
      ? raw.assetPair.trim()
      : "BTC / USDT (Bitcoin)";
  const tradingSymbol =
    typeof raw?.tradingSymbol === "string" && raw.tradingSymbol.trim()
      ? raw.tradingSymbol.trim()
      : "BINANCE:BTCUSDT";
  const name =
    typeof raw?.name === "string" && raw.name.trim()
      ? raw.name.trim()
      : `₹${fixedEntryAmount} CALL/PUT`;

  return {
    id,
    name,
    enabled: raw?.enabled !== false,
    fixedEntryAmount,
    assetPair,
    tradingSymbol,
    rotatePairs: !!raw?.rotatePairs,
    rotationPairs: rotationPairs.length > 0 ? rotationPairs : DEFAULT_SERVER_AUTO_LAUNCH_PAIRS,
    maxParticipants,
    fundingDurationSeconds,
    tradeDurationSeconds: safeTradeDur,
    commissionRate: normalizeCommissionRate(raw?.commissionRate ?? DEFAULT_POOL_COMMISSION_RATE),
    riskLevel,
    launchTrigger,
    delayBetweenPoolsSeconds,
    roundCounter:
      typeof raw?.roundCounter === "number" && Number.isFinite(raw.roundCounter)
        ? Math.max(0, Math.floor(raw.roundCounter))
        : 0,
    lastLaunchedPoolId: typeof raw?.lastLaunchedPoolId === "string" ? raw.lastLaunchedPoolId : undefined,
    lastLaunchedAt: typeof raw?.lastLaunchedAt === "string" ? raw.lastLaunchedAt : undefined
  };
}

function parseServerAutoLaunchConfig(raw: any): ServerCallPutAutoLaunchConfig {
  let slots: ServerCallPutAutoLaunchSlot[] = [];
  if (Array.isArray(raw?.slots) && raw.slots.length > 0) {
    const seen = new Set<string>();
    slots = raw.slots
      .slice(0, 12)
      .map((s: any, idx: number) => parseServerAutoLaunchSlot(s, `slot_${idx + 1}`))
      .filter((s: ServerCallPutAutoLaunchSlot) => {
        if (seen.has(s.id)) return false;
        seen.add(s.id);
        return true;
      });
  } else {
    slots = [parseServerAutoLaunchSlot(raw || {}, "slot_default_50")];
  }

  return {
    enabled: !!raw?.enabled,
    slots,
    roundCounter: slots.reduce((sum, s) => sum + (s.roundCounter || 0), 0),
    lastLaunchedPoolId: typeof raw?.lastLaunchedPoolId === "string" ? raw.lastLaunchedPoolId : undefined,
    lastLaunchedAt: typeof raw?.lastLaunchedAt === "string" ? raw.lastLaunchedAt : undefined
  };
}

function scheduleCallPutAutoLaunchCheck(reason: string, immediate = false) {
  if (cachedAutoLaunchConfig && !cachedAutoLaunchConfig.enabled) {
    if (pendingAutoLaunchTimer) {
      clearTimeout(pendingAutoLaunchTimer);
      pendingAutoLaunchTimer = null;
    }
    return;
  }

  const minDelaySec = cachedAutoLaunchConfig?.slots?.length
    ? Math.min(
        ...cachedAutoLaunchConfig.slots
          .filter((s) => s.enabled)
          .map((s) => s.delayBetweenPoolsSeconds)
          .concat([3])
      )
    : 3;

  const delayMs = immediate ? 0 : Math.max(500, minDelaySec * 1000);

  if (pendingAutoLaunchTimer) {
    clearTimeout(pendingAutoLaunchTimer);
  }
  pendingAutoLaunchTimer = setTimeout(() => {
    pendingAutoLaunchTimer = null;
    ensureAutoLaunchCallPutPool(reason, immediate).catch(() => {});
  }, delayMs);
}

async function ensureAutoLaunchCallPutPool(
  reason: string,
  forceImmediate = false,
  targetSlotId?: string
): Promise<{
  ok: boolean;
  launched?: boolean;
  launchedCount?: number;
  poolId?: string;
  reason?: string;
}> {
  if (autoLaunchInFlight) return autoLaunchInFlight;

  const work = (async () => {
    try {
      const cfgRef = doc(db, "app_settings", "call_put_auto_launch_config");
      const cfgSnap = await getDoc(cfgRef);
      if (!cfgSnap.exists()) {
        cachedAutoLaunchConfig = parseServerAutoLaunchConfig({ enabled: false });
        return { ok: true, launched: false, launchedCount: 0, reason: "CONFIG_NOT_SET" };
      }

      const cfg = parseServerAutoLaunchConfig(cfgSnap.data());
      cachedAutoLaunchConfig = cfg;

      if (!cfg.enabled) {
        return { ok: true, launched: false, launchedCount: 0, reason: "DISABLED" };
      }

      const candidateSlots = cfg.slots.filter((s) => {
        if (!s.enabled) return false;
        if (targetSlotId && s.id !== targetSlotId) return false;
        return true;
      });

      if (candidateSlots.length === 0) {
        return { ok: true, launched: false, launchedCount: 0, reason: "NO_ENABLED_SLOTS" };
      }

      // Query all currently live CALL/PUT pools once
      const liveQ = query(
        collection(db, "trade_pools"),
        where("status", "in", ["WAITING", "ACTIVE"])
      );
      const liveSnap = await getDocs(liveQ);
      const livePools: any[] = [];
      liveSnap.forEach((docSnap) => {
        const p: any = docSnap.data();
        if (p && p.isCallPutPool) {
          livePools.push({ ...p, id: docSnap.id });
        }
      });

      let launchedCount = 0;
      let lastPoolId: string | undefined;

      for (let slotIdx = 0; slotIdx < candidateSlots.length; slotIdx++) {
        const slot = candidateSlots[slotIdx];
        const slotPools = livePools.filter(
          (p) =>
            p.autoLaunchSlotId === slot.id ||
            (!p.autoLaunchSlotId && slot.id === "slot_default_50" && cfg.slots.length === 1)
        );
        const waitingForSlot = slotPools.filter((p) => p.status === "WAITING").length;
        const activeForSlot = slotPools.filter((p) => p.status === "ACTIVE").length;

        if (!forceImmediate) {
          if (slot.launchTrigger === "ON_LOCK") {
            if (waitingForSlot > 0) continue;
          } else {
            if (waitingForSlot > 0 || activeForSlot > 0) continue;
          }
        } else {
          if (waitingForSlot >= 2) continue;
        }

        let launchedPoolId: string | undefined;
        let launchedExpiresAt: string | undefined;
        let chosenPairObj = { pair: slot.assetPair, symbol: slot.tradingSymbol };
        let launchRound = slot.roundCounter + 1;

        await runTransaction(db, async (transaction) => {
          const freshCfgSnap = await transaction.get(cfgRef);
          if (!freshCfgSnap.exists()) return;
          const freshCfg = parseServerAutoLaunchConfig(freshCfgSnap.data());
          if (!freshCfg.enabled) return;

          const freshSlotIndex = freshCfg.slots.findIndex((s) => s.id === slot.id);
          if (freshSlotIndex < 0) return;
          const freshSlot = freshCfg.slots[freshSlotIndex];
          if (!freshSlot.enabled) return;

          // Per-slot multi-instance anti-duplicate guard (4s)
          if (!forceImmediate && freshSlot.lastLaunchedAt) {
            const elapsed = Date.now() - new Date(freshSlot.lastLaunchedAt).getTime();
            if (isFinite(elapsed) && elapsed < 4000) {
              return;
            }
          }

          launchRound = freshSlot.roundCounter + 1;
          if (freshSlot.rotatePairs && freshSlot.rotationPairs.length > 0) {
            chosenPairObj = freshSlot.rotationPairs[(launchRound - 1) % freshSlot.rotationPairs.length];
          } else {
            chosenPairObj = { pair: freshSlot.assetPair, symbol: freshSlot.tradingSymbol };
          }

          const nowMs = Date.now() + slotIdx;
          const nowIso = new Date(nowMs).toISOString();
          const expiresIso = new Date(nowMs + freshSlot.fundingDurationSeconds * 1000).toISOString();
          const suffix = slot.id.replace(/[^A-Za-z0-9]/g, "").slice(-6) || String(slotIdx);
          const poolId = `pool_${nowMs}_${suffix}`;

          const durationLabel =
            freshSlot.tradeDurationSeconds === 30
              ? "30S"
              : freshSlot.tradeDurationSeconds === 180
              ? "3M"
              : freshSlot.tradeDurationSeconds === 300
              ? "5M"
              : "1M";

          const expectedReturn = Math.round((100 - freshSlot.commissionRate) * 100) / 100;
          const fixedEntry = freshSlot.fixedEntryAmount;
          const targetCap = fixedEntry * freshSlot.maxParticipants;

          const newPoolDoc = {
            id: poolId,
            status: "WAITING",
            tradeType: "CALL",
            targetAmount: targetCap,
            minContribution: fixedEntry,
            fixedEntryAmount: fixedEntry,
            maxParticipants: freshSlot.maxParticipants,
            timeoutSeconds: freshSlot.fundingDurationSeconds,
            createdAt: nowIso,
            expiresAt: expiresIso,
            totalCollected: 0,
            participantsCount: 0,
            participants: {},
            outcome: null,
            expectedReturn,
            isFreePool: false,
            freeRewardAmount: 0,
            isCallPutPool: true,
            isAutoLaunched: true,
            autoLaunchSlotId: freshSlot.id,
            autoLaunchRound: launchRound,
            commissionRate: freshSlot.commissionRate,
            callTotal: 0,
            putTotal: 0,
            callParticipantsCount: 0,
            putParticipantsCount: 0,
            tradeDurationSeconds: freshSlot.tradeDurationSeconds,
            assetPair: chosenPairObj.pair,
            tradingSymbol: chosenPairObj.symbol,
            scheduledExecutionTime: `${freshSlot.name} • Round #${launchRound} (${durationLabel} Live Trade)`,
            timeframe: durationLabel,
            riskLevel: freshSlot.riskLevel
          };

          const updatedSlots = freshCfg.slots.map((s, idx) =>
            idx === freshSlotIndex
              ? {
                  ...s,
                  roundCounter: launchRound,
                  lastLaunchedPoolId: poolId,
                  lastLaunchedAt: nowIso
                }
              : s
          );

          transaction.set(doc(db, "trade_pools", poolId), newPoolDoc);
          transaction.set(
            cfgRef,
            {
              slots: updatedSlots,
              roundCounter: updatedSlots.reduce((sum, s) => sum + (s.roundCounter || 0), 0),
              lastLaunchedPoolId: poolId,
              lastLaunchedAt: nowIso
            },
            { merge: true }
          );

          launchedPoolId = poolId;
          launchedExpiresAt = expiresIso;
        });

        if (launchedPoolId && launchedExpiresAt) {
          launchedCount += 1;
          lastPoolId = launchedPoolId;
          warmPoolLiveFeed(chosenPairObj.symbol, chosenPairObj.pair);
          scheduleExactPoolFundingExpiry(launchedPoolId, launchedExpiresAt);
          console.log(
            `[Server Auto-Launch] Slot "${slot.name}" (Fixed ₹${slot.fixedEntryAmount}) Round #${launchRound} launched (${launchedPoolId}) | Pair: ${chosenPairObj.pair} | Expiry: ${slot.tradeDurationSeconds}s | Trigger: ${reason}`
          );
        }
      }

      return {
        ok: true,
        launched: launchedCount > 0,
        launchedCount,
        poolId: lastPoolId,
        reason: launchedCount > 0 ? reason : "ALL_SLOTS_BUSY"
      };
    } catch (err: any) {
      console.error("[Server Auto-Launch Error]:", err?.message);
      return { ok: false, launched: false, launchedCount: 0, reason: "ERROR" };
    } finally {
      autoLaunchInFlight = null;
    }
  })();

  autoLaunchInFlight = work;
  return work;
}

function startCallPutAutoLaunchConfigWatcher() {
  try {
    const cfgRef = doc(db, "app_settings", "call_put_auto_launch_config");
    onSnapshot(
      cfgRef,
      (snap) => {
        if (snap.exists()) {
          const prevEnabled = cachedAutoLaunchConfig?.enabled ?? false;
          cachedAutoLaunchConfig = parseServerAutoLaunchConfig(snap.data());
          if (cachedAutoLaunchConfig.enabled) {
            scheduleCallPutAutoLaunchCheck("CONFIG_UPDATED", !prevEnabled);
          } else if (pendingAutoLaunchTimer) {
            clearTimeout(pendingAutoLaunchTimer);
            pendingAutoLaunchTimer = null;
          }
        } else {
          cachedAutoLaunchConfig = parseServerAutoLaunchConfig({ enabled: false });
        }
      },
      (err) => {
        console.warn("[Server Auto-Launch Config Watcher Warning]:", err?.message);
      }
    );
  } catch (err: any) {
    console.warn("[Server Auto-Launch Config Watcher Init Warning]:", err?.message);
  }
}

// ============================================================================
// SERVER-AUTHORITATIVE FREE POOL AUTO-LAUNCH ENGINE (ADMIN ON/OFF)
// ============================================================================
interface ServerFreePoolAutoLaunchConfig {
  enabled: boolean;
  name: string;
  freeRewardAmount: number;
  tradeType: "CALL" | "PUT" | "RANDOM";
  assetPair: string;
  tradingSymbol: string;
  rotatePairs: boolean;
  rotationPairs: Array<{ pair: string; symbol: string }>;
  maxParticipants: number;
  fundingDurationSeconds: number;
  tradeDurationSeconds: 30 | 60 | 180 | 300;
  launchTrigger: "ON_SETTLE" | "ON_LOCK";
  delayBetweenPoolsSeconds: number;
  roundCounter: number;
  lastLaunchedPoolId?: string;
  lastLaunchedAt?: string;
}

let cachedFreePoolAutoLaunchConfig: ServerFreePoolAutoLaunchConfig | null = null;
let freePoolAutoLaunchInFlight: Promise<{
  ok: boolean;
  launched?: boolean;
  poolId?: string;
  reason?: string;
}> | null = null;
let pendingFreePoolAutoLaunchTimer: ReturnType<typeof setTimeout> | null = null;

function parseServerFreePoolAutoLaunchConfig(raw: any): ServerFreePoolAutoLaunchConfig {
  const tradeDur = normalizePoolTradeDurationSeconds(raw?.tradeDurationSeconds, "1M");
  const safeTradeDur: 30 | 60 | 180 | 300 =
    tradeDur === 30 || tradeDur === 60 || tradeDur === 180 || tradeDur === 300 ? tradeDur : 60;
  const rewardRaw = Number(raw?.freeRewardAmount);
  const freeRewardAmount =
    Number.isFinite(rewardRaw) && rewardRaw >= 1 ? Math.min(100000, Math.round(rewardRaw)) : 10;
  const fundingRaw = Number(raw?.fundingDurationSeconds);
  const fundingDurationSeconds =
    Number.isFinite(fundingRaw) && fundingRaw >= 30
      ? Math.min(86400, Math.round(fundingRaw))
      : 120;
  const maxPartRaw = Number(raw?.maxParticipants);
  const maxParticipants =
    Number.isFinite(maxPartRaw) && maxPartRaw >= 2 ? Math.min(1000, Math.round(maxPartRaw)) : 50;
  const delayRaw = Number(raw?.delayBetweenPoolsSeconds);
  const delayBetweenPoolsSeconds =
    Number.isFinite(delayRaw) && delayRaw >= 0 ? Math.min(300, Math.round(delayRaw)) : 5;
  const tradeType: "CALL" | "PUT" | "RANDOM" =
    raw?.tradeType === "CALL" || raw?.tradeType === "PUT" ? raw.tradeType : "RANDOM";
  const launchTrigger: "ON_SETTLE" | "ON_LOCK" =
    raw?.launchTrigger === "ON_LOCK" ? "ON_LOCK" : "ON_SETTLE";
  const rotationPairs =
    Array.isArray(raw?.rotationPairs) && raw.rotationPairs.length > 0
      ? raw.rotationPairs.filter((p: any) => p && typeof p.pair === "string" && typeof p.symbol === "string")
      : DEFAULT_SERVER_AUTO_LAUNCH_PAIRS;
  const name =
    typeof raw?.name === "string" && raw.name.trim()
      ? raw.name.trim().slice(0, 50)
      : "Free Promo Pool";
  const assetPair =
    typeof raw?.assetPair === "string" && raw.assetPair.trim()
      ? raw.assetPair.trim()
      : "BTC / USDT (Bitcoin)";
  const tradingSymbol =
    typeof raw?.tradingSymbol === "string" && raw.tradingSymbol.trim()
      ? raw.tradingSymbol.trim()
      : "BINANCE:BTCUSDT";

  return {
    enabled: !!raw?.enabled,
    name,
    freeRewardAmount,
    tradeType,
    assetPair,
    tradingSymbol,
    rotatePairs: !!raw?.rotatePairs,
    rotationPairs: rotationPairs.length > 0 ? rotationPairs : DEFAULT_SERVER_AUTO_LAUNCH_PAIRS,
    maxParticipants,
    fundingDurationSeconds,
    tradeDurationSeconds: safeTradeDur,
    launchTrigger,
    delayBetweenPoolsSeconds,
    roundCounter:
      typeof raw?.roundCounter === "number" && Number.isFinite(raw.roundCounter)
        ? Math.max(0, Math.floor(raw.roundCounter))
        : 0,
    lastLaunchedPoolId: typeof raw?.lastLaunchedPoolId === "string" ? raw.lastLaunchedPoolId : undefined,
    lastLaunchedAt: typeof raw?.lastLaunchedAt === "string" ? raw.lastLaunchedAt : undefined
  };
}

function scheduleFreePoolAutoLaunchCheck(reason: string, immediate = false) {
  if (cachedFreePoolAutoLaunchConfig && !cachedFreePoolAutoLaunchConfig.enabled) {
    if (pendingFreePoolAutoLaunchTimer) {
      clearTimeout(pendingFreePoolAutoLaunchTimer);
      pendingFreePoolAutoLaunchTimer = null;
    }
    return;
  }

  const delaySec = cachedFreePoolAutoLaunchConfig?.delayBetweenPoolsSeconds ?? 5;
  const delayMs = immediate ? 0 : Math.max(500, delaySec * 1000);

  if (pendingFreePoolAutoLaunchTimer) {
    clearTimeout(pendingFreePoolAutoLaunchTimer);
  }
  pendingFreePoolAutoLaunchTimer = setTimeout(() => {
    pendingFreePoolAutoLaunchTimer = null;
    ensureAutoLaunchFreePool(reason, immediate).catch(() => {});
  }, delayMs);
}

async function ensureAutoLaunchFreePool(
  reason: string,
  forceImmediate = false
): Promise<{
  ok: boolean;
  launched?: boolean;
  poolId?: string;
  reason?: string;
}> {
  if (freePoolAutoLaunchInFlight) return freePoolAutoLaunchInFlight;

  const work = (async () => {
    try {
      const cfgRef = doc(db, "app_settings", "free_pool_auto_launch_config");
      const cfgSnap = await getDoc(cfgRef);
      if (!cfgSnap.exists()) {
        cachedFreePoolAutoLaunchConfig = parseServerFreePoolAutoLaunchConfig({ enabled: false });
        return { ok: true, launched: false, reason: "CONFIG_NOT_SET" };
      }

      const cfg = parseServerFreePoolAutoLaunchConfig(cfgSnap.data());
      cachedFreePoolAutoLaunchConfig = cfg;

      if (!cfg.enabled) {
        return { ok: true, launched: false, reason: "DISABLED" };
      }

      const liveQ = query(
        collection(db, "trade_pools"),
        where("status", "in", ["WAITING", "ACTIVE"])
      );
      const liveSnap = await getDocs(liveQ);
      let waitingFreeCount = 0;
      let activeFreeCount = 0;
      liveSnap.forEach((docSnap) => {
        const p: any = docSnap.data();
        if (p && p.isFreePool) {
          if (p.status === "WAITING") waitingFreeCount += 1;
          else if (p.status === "ACTIVE") activeFreeCount += 1;
        }
      });

      if (!forceImmediate) {
        if (cfg.launchTrigger === "ON_LOCK") {
          if (waitingFreeCount > 0) {
            return { ok: true, launched: false, reason: "FREE_POOL_WAITING" };
          }
        } else {
          if (waitingFreeCount > 0 || activeFreeCount > 0) {
            return { ok: true, launched: false, reason: "FREE_POOL_LIVE" };
          }
        }
      } else if (waitingFreeCount >= 2) {
        return { ok: true, launched: false, reason: "TOO_MANY_WAITING" };
      }

      let launchedPoolId: string | undefined;
      let launchedExpiresAt: string | undefined;
      let chosenPairObj = { pair: cfg.assetPair, symbol: cfg.tradingSymbol };
      let launchRound = cfg.roundCounter + 1;
      let chosenTradeType: "CALL" | "PUT" = "CALL";

      await runTransaction(db, async (transaction) => {
        const freshCfgSnap = await transaction.get(cfgRef);
        if (!freshCfgSnap.exists()) return;
        const freshCfg = parseServerFreePoolAutoLaunchConfig(freshCfgSnap.data());
        if (!freshCfg.enabled) return;

        // Multi-instance anti-duplicate guard (4s)
        if (!forceImmediate && freshCfg.lastLaunchedAt) {
          const elapsed = Date.now() - new Date(freshCfg.lastLaunchedAt).getTime();
          if (isFinite(elapsed) && elapsed < 4000) {
            return;
          }
        }

        launchRound = freshCfg.roundCounter + 1;
        if (freshCfg.rotatePairs && freshCfg.rotationPairs.length > 0) {
          chosenPairObj = freshCfg.rotationPairs[(launchRound - 1) % freshCfg.rotationPairs.length];
        } else {
          chosenPairObj = { pair: freshCfg.assetPair, symbol: freshCfg.tradingSymbol };
        }

        chosenTradeType =
          freshCfg.tradeType === "CALL" || freshCfg.tradeType === "PUT"
            ? freshCfg.tradeType
            : launchRound % 2 === 1
            ? "CALL"
            : "PUT";

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const expiresIso = new Date(nowMs + freshCfg.fundingDurationSeconds * 1000).toISOString();
        const poolId = `pool_free_${nowMs}`;

        const durationLabel =
          freshCfg.tradeDurationSeconds === 30
            ? "30S"
            : freshCfg.tradeDurationSeconds === 180
            ? "3M"
            : freshCfg.tradeDurationSeconds === 300
            ? "5M"
            : "1M";

        const newFreePoolDoc = {
          id: poolId,
          status: "WAITING",
          tradeType: chosenTradeType,
          targetAmount: 0,
          minContribution: 0,
          maxParticipants: freshCfg.maxParticipants,
          timeoutSeconds: freshCfg.fundingDurationSeconds,
          createdAt: nowIso,
          expiresAt: expiresIso,
          totalCollected: 0,
          participantsCount: 0,
          participants: {},
          outcome: null,
          expectedReturn: 0,
          isFreePool: true,
          freeRewardAmount: freshCfg.freeRewardAmount,
          isAutoLaunched: true,
          autoLaunchSlotId: "free_pool_auto",
          autoLaunchRound: launchRound,
          tradeDurationSeconds: freshCfg.tradeDurationSeconds,
          assetPair: chosenPairObj.pair,
          tradingSymbol: chosenPairObj.symbol,
          scheduledExecutionTime: `${freshCfg.name} • Round #${launchRound} (${durationLabel} Free Trade)`,
          timeframe: durationLabel,
          riskLevel: "NO_RISK"
        };

        transaction.set(doc(db, "trade_pools", poolId), newFreePoolDoc);
        transaction.set(
          cfgRef,
          {
            roundCounter: launchRound,
            lastLaunchedPoolId: poolId,
            lastLaunchedAt: nowIso
          },
          { merge: true }
        );

        launchedPoolId = poolId;
        launchedExpiresAt = expiresIso;
      });

      if (launchedPoolId && launchedExpiresAt) {
        warmPoolLiveFeed(chosenPairObj.symbol, chosenPairObj.pair);
        scheduleExactPoolFundingExpiry(launchedPoolId, launchedExpiresAt);
        console.log(
          `[Server Free Pool Auto-Launch] "${cfg.name}" (Prize ₹${cfg.freeRewardAmount} | ${chosenTradeType}) Round #${launchRound} launched (${launchedPoolId}) | Pair: ${chosenPairObj.pair} | Expiry: ${cfg.tradeDurationSeconds}s | Trigger: ${reason}`
        );
        return { ok: true, launched: true, poolId: launchedPoolId, reason };
      }

      return { ok: true, launched: false, reason: "SKIPPED_DUPLICATE" };
    } catch (err: any) {
      console.error("[Server Free Pool Auto-Launch Error]:", err?.message);
      return { ok: false, launched: false, reason: "ERROR" };
    } finally {
      freePoolAutoLaunchInFlight = null;
    }
  })();

  freePoolAutoLaunchInFlight = work;
  return work;
}

function startFreePoolAutoLaunchConfigWatcher() {
  try {
    const cfgRef = doc(db, "app_settings", "free_pool_auto_launch_config");
    onSnapshot(
      cfgRef,
      (snap) => {
        if (snap.exists()) {
          const prevEnabled = cachedFreePoolAutoLaunchConfig?.enabled ?? false;
          cachedFreePoolAutoLaunchConfig = parseServerFreePoolAutoLaunchConfig(snap.data());
          if (cachedFreePoolAutoLaunchConfig.enabled) {
            scheduleFreePoolAutoLaunchCheck("CONFIG_UPDATED", !prevEnabled);
          } else if (pendingFreePoolAutoLaunchTimer) {
            clearTimeout(pendingFreePoolAutoLaunchTimer);
            pendingFreePoolAutoLaunchTimer = null;
          }
        } else {
          cachedFreePoolAutoLaunchConfig = parseServerFreePoolAutoLaunchConfig({ enabled: false });
        }
      },
      (err) => {
        console.warn("[Server Free Pool Auto-Launch Config Watcher Warning]:", err?.message);
      }
    );
  } catch (err: any) {
    console.warn("[Server Free Pool Auto-Launch Config Watcher Init Warning]:", err?.message);
  }
}

async function autoProcessTradePoolsServer() {
  if (isServerPoolSweeperRunning) return;
  isServerPoolSweeperRunning = true;
  try {
    const q = query(collection(db, "trade_pools"), where("status", "in", ["WAITING", "ACTIVE"]));
    const snap = await getDocs(q);

    const now = Date.now();
    const tasks: Promise<any>[] = [];

    for (const docSnap of snap.docs) {
      const poolId = docSnap.id;
      const pool: any = docSnap.data();

      if (pool.status === "WAITING" && pool.expiresAt) {
        if (pool.isCallPutPool && pool.participants) {
          const check = stripPlatformIfBothRealSides(pool.participants);
          if (check.changed) {
            tasks.push(reconcilePoolPlatformCounterparty(poolId));
          }
        }
        const expMs = new Date(pool.expiresAt).getTime();
        if (isFinite(expMs) && now >= expMs && !poolStartPromises.has(poolId)) {
          tasks.push(startTradePoolAuthoritative(poolId));
        }
      } else if (pool.status === "ACTIVE") {
        const hasValidEntry =
          typeof pool.entryPrice === "number" && pool.entryPrice > 0 && !!pool.tradeExpiresAt;
        if (!hasValidEntry && !poolStartPromises.has(poolId)) {
          tasks.push(startTradePoolAuthoritative(poolId));
        } else if (hasValidEntry) {
          const endMs = new Date(pool.tradeExpiresAt).getTime();
          if (isFinite(endMs) && now >= endMs && !poolSettlingPromises.has(poolId)) {
            tasks.push(settleTradePoolAuthoritative(poolId));
          }
        }
      }
    }

    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }

    // Safety check: if CALL/PUT or Free Pool auto-launch is enabled, launch any eligible pools
    await ensureAutoLaunchCallPutPool("SWEEPER_CHECK");
    await ensureAutoLaunchFreePool("SWEEPER_CHECK");
  } catch (err: any) {
    console.error("[Server Pool Sweeper Error]:", err?.message);
  } finally {
    isServerPoolSweeperRunning = false;
  }
}

startRealtimeServerPoolWatcher();
startCallPutAutoLaunchConfigWatcher();
startFreePoolAutoLaunchConfigWatcher();
setTimeout(autoProcessTradePoolsServer, 3000);
setInterval(autoProcessTradePoolsServer, 15000);

/**
 * API: Sync / Trigger Server-Authoritative CALL/PUT Auto-Launch Check (all slots or specific slotId)
 */
app.post("/api/pool/auto-launch/sync", async (req, res) => {
  try {
    const forceNow = req.body?.forceNow === true;
    const rawSlotId = req.body?.slotId;
    const slotId =
      typeof rawSlotId === "string" && /^[A-Za-z0-9_-]{2,80}$/.test(rawSlotId.trim())
        ? rawSlotId.trim()
        : undefined;
    const result = await ensureAutoLaunchCallPutPool(
      forceNow ? "ADMIN_MANUAL_TRIGGER" : "ADMIN_SYNC",
      forceNow,
      slotId
    );
    return res.status(result.ok ? 200 : 500).json(result);
  } catch {
    return res.status(500).json({ ok: false, error: "Failed to sync CALL/PUT auto-launch." });
  }
});

/**
 * API: Sync / Trigger Server-Authoritative Free Pool Auto-Launch Check
 */
app.post("/api/free-pool/auto-launch/sync", async (req, res) => {
  try {
    const forceNow = req.body?.forceNow === true;
    const result = await ensureAutoLaunchFreePool(
      forceNow ? "ADMIN_MANUAL_TRIGGER" : "ADMIN_SYNC",
      forceNow
    );
    return res.status(result.ok ? 200 : 500).json(result);
  } catch {
    return res.status(500).json({ ok: false, error: "Failed to sync Free Pool auto-launch." });
  }
});

/**
 * API: Trigger Server-Authoritative Pool Start (Lock Participants + Capture Live Entry Price)
 * NEVER trusts client-side prices or timestamps.
 */
app.post("/api/pool/start", async (req, res) => {
  try {
    const rawPoolId = req.body?.poolId;
    if (typeof rawPoolId !== "string" || !/^[A-Za-z0-9_-]{4,128}$/.test(rawPoolId.trim())) {
      return res.status(400).json({ ok: false, error: "Valid poolId is required." });
    }
    const result = await startTradePoolAuthoritative(rawPoolId.trim());
    const statusCode = result.httpStatus || (result.ok ? 200 : 400);
    return res.status(statusCode).json(result);
  } catch {
    return res.status(500).json({ ok: false, error: "Failed to start pool trade." });
  }
});

/**
 * API: Trigger Server-Authoritative Pool Settlement (Capture Verified Closing Price + Payouts)
 * NEVER trusts client-side prices or allows duplicate settlement.
 */
app.post("/api/pool/settle", async (req, res) => {
  try {
    const rawPoolId = req.body?.poolId;
    if (typeof rawPoolId !== "string" || !/^[A-Za-z0-9_-]{4,128}$/.test(rawPoolId.trim())) {
      return res.status(400).json({ ok: false, error: "Valid poolId is required." });
    }
    const result = await settleTradePoolAuthoritative(rawPoolId.trim());
    const statusCode = result.httpStatus || (result.ok ? 200 : 400);
    return res.status(statusCode).json(result);
  } catch {
    return res.status(500).json({ ok: false, error: "Failed to settle pool trade." });
  }
});

/**
 * API: Generate or Regenerate Secure Login PIN for a User
 * Called by Admin Panel
 */
app.post("/api/user/generate-pin", async (req, res) => {
  try {
    const { userId } = req.body;
    if (!userId) {
      return res.status(400).json({ success: false, message: "User ID is required." });
    }

    const userRef = doc(db, "users", userId);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      return res.status(404).json({ success: false, message: "User not found." });
    }

    // Fetch all existing users to ensure PIN uniqueness across all accounts
    const usersCol = collection(db, "users");
    const allUsersSnap = await getDocs(usersCol);
    const existingHashes: string[] = [];

    allUsersSnap.forEach((docSnap) => {
      const uData = docSnap.data();
      if (uData.loginPinHash) {
        existingHashes.push(uData.loginPinHash);
      }
    });

    // Generate a unique 6 to 8 digit numeric PIN
    let candidatePin = "";
    let isUnique = false;
    let attempts = 0;

    while (!isUnique && attempts < 100) {
      attempts++;
      // Generate a 6-digit PIN (e.g. 100000 - 999999) or 7-8 digit
      const pinNum = Math.floor(100000 + Math.random() * 900000);
      candidatePin = pinNum.toString();

      // Check against all existing hashes
      let collision = false;
      for (const hash of existingHashes) {
        if (bcrypt.compareSync(candidatePin, hash)) {
          collision = true;
          break;
        }
      }

      if (!collision) {
        isUnique = true;
      }
    }

    if (!isUnique) {
      return res.status(500).json({ success: false, message: "Could not generate a unique PIN. Please try again." });
    }

    // Hash the raw PIN securely using bcrypt
    const pinHash = bcrypt.hashSync(candidatePin, 10);
    const nowISO = new Date().toISOString();

    // Immediately invalidate old PIN and set new hashed PIN in Firestore
    await updateDoc(userRef, {
      loginPinHash: pinHash,
      pinGeneratedAt: nowISO,
      loginAttempts: 0,
      loginLockedUntil: null
    });

    // Return the generated PIN ONLY in this immediate response for Admin UI to show to Admin
    return res.json({
      success: true,
      userId,
      pin: candidatePin,
      generatedAt: nowISO,
      message: `Unique login PIN generated successfully for user!`
    });
  } catch (error: any) {
    console.error("Error generating PIN in server:", error);
    return res.status(500).json({
      success: false,
      message: error?.message || "Failed to generate login PIN on server."
    });
  }
});

/**
 * API: Secure Trader Login with Email + PIN & Rate Limiting
 */
app.post("/api/user/login", async (req, res) => {
  try {
    const { email, pin } = req.body;
    const cleanEmail = (email || "").trim().toLowerCase();
    const cleanPin = (pin || "").trim();

    if (!cleanEmail) {
      return res.status(400).json({ success: false, message: "Please enter your registered email address." });
    }
    if (!cleanPin) {
      return res.status(400).json({ success: false, message: "Please enter your 6-8 digit login PIN." });
    }

    // 1. Find user by email in Firestore
    const usersCol = collection(db, "users");
    const q = query(usersCol, where("email", "==", cleanEmail));
    const querySnap = await getDocs(q);

    if (querySnap.empty) {
      return res.status(401).json({
        success: false,
        message: "No registered account found with this email address. Please contact Admin or Register."
      });
    }

    let userDoc: any = null;
    let userData: any = null;

    querySnap.forEach((docSnap) => {
      userDoc = docSnap;
      userData = docSnap.data();
    });

    if (!userData) {
      return res.status(401).json({ success: false, message: "User account not found." });
    }

    // 2. Check if user is blocked
    if (userData.isBlocked) {
      return res.status(403).json({
        success: false,
        message: "Your trader account has been BLOCKED by Admin. Access restricted. Please contact support."
      });
    }

    const userRef = doc(db, "users", userDoc.id);

    // 3. Rate limiting & Lockout check
    if (userData.loginLockedUntil) {
      const lockTime = new Date(userData.loginLockedUntil).getTime();
      const now = Date.now();
      if (now < lockTime) {
        const remainingMs = lockTime - now;
        const remainingMins = Math.ceil(remainingMs / 60000);
        return res.status(429).json({
          success: false,
          message: `⛔ Account is temporarily LOCKED due to 5 failed PIN attempts. Please try again in ${remainingMins} minute(s) or ask Admin to regenerate your PIN.`
        });
      } else {
        // Lock period expired, reset attempts and clear lock
        await updateDoc(userRef, {
          loginLockedUntil: null,
          loginAttempts: 0
        });
        userData.loginLockedUntil = null;
        userData.loginAttempts = 0;
      }
    }

    // 4. Check if a PIN has been generated for this account
    if (!userData.loginPinHash) {
      return res.status(400).json({
        success: false,
        message: "No login PIN has been generated for your account yet. Please ask Admin to Generate your Login PIN."
      });
    }

    // 5. Verify PIN using bcrypt
    const isMatch = bcrypt.compareSync(cleanPin, userData.loginPinHash);

    if (!isMatch) {
      const newAttempts = (userData.loginAttempts || 0) + 1;
      const MAX_ATTEMPTS = 5;

      if (newAttempts >= MAX_ATTEMPTS) {
        // Lock for 15 minutes
        const lockUntilISO = new Date(Date.now() + 15 * 60 * 1000).toISOString();
        await updateDoc(userRef, {
          loginAttempts: newAttempts,
          loginLockedUntil: lockUntilISO
        });

        return res.status(429).json({
          success: false,
          message: `⛔ Account LOCKED for 15 minutes due to 5 failed PIN attempts. Please contact Admin if you need a new PIN.`
        });
      } else {
        await updateDoc(userRef, {
          loginAttempts: newAttempts
        });

        const remaining = MAX_ATTEMPTS - newAttempts;
        return res.status(401).json({
          success: false,
          message: `Invalid Login PIN! (${newAttempts}/${MAX_ATTEMPTS} failed attempts). You have ${remaining} attempt(s) remaining.`
        });
      }
    }

    // 6. Successful Login: Reset failed attempts & clear lock
    await updateDoc(userRef, {
      loginAttempts: 0,
      loginLockedUntil: null
    });

    const sanitizedUser = {
      id: userDoc.id,
      email: userData.email,
      name: userData.name,
      balance: userData.balance ?? 0,
      availableBalance: userData.availableBalance ?? userData.balance ?? 0,
      lockedBalance: userData.lockedBalance ?? 0,
      phone: userData.phone || "",
      mobileVerified: userData.mobileVerified ?? false,
      verificationStatus: userData.verificationStatus || "pending",
      kycStatus: userData.kycStatus || "unverified"
    };

    return res.json({
      success: true,
      user: sanitizedUser,
      message: "Trader login verified successfully!"
    });
  } catch (error: any) {
    console.error("Error during trader PIN login:", error);
    return res.status(500).json({
      success: false,
      message: error?.message || "Server error during login verification."
    });
  }
});

/**
 * High-speed Real-Time Live Forex, Metals & Commodities Price API Proxy
 * Directly fetches live official quotes from TradingView Scanner with sub-second caching
 */
let cachedForexRates: Record<string, number> = {};
let lastForexFetchTime = 0;

async function updateOfficialTradingViewQuotes() {
  try {
    // 1. TradingView Official Forex Scanner (Zero delay, exact TradingView live quotes)
    const forexTvPromise = (async () => {
      try {
        const res = await fetch("https://scanner.tradingview.com/forex/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
          body: JSON.stringify({
            symbols: {
              tickers: [
                "FX:EURUSD", "FX:GBPUSD", "FX:USDJPY", "FX:USDCAD", "FX:USDCHF", "FX:AUDUSD", "FX:NZDUSD", "FX:USDINR",
                "FX:EURGBP", "FX:EURJPY", "FX:EURAUD", "FX:EURCAD", "FX:EURCHF", "FX:EURNZD", "FX:EURSGD", "FX:EURTRY", "FX:EURZAR", "FX:EURSEK", "FX:EURNOK",
                "FX:GBPJPY", "FX:GBPAUD", "FX:GBPCAD", "FX:GBPCHF", "FX:GBPNZD",
                "FX:AUDJPY", "FX:AUDCAD", "FX:AUDCHF", "FX:AUDNZD",
                "FX:NZDJPY", "FX:NZDCAD", "FX:NZDCHF",
                "FX:CADJPY", "FX:CADCHF", "FX:CHFJPY",
                "FX:USDSGD", "FX:USDHKD", "FX:USDMXN", "FX:USDZAR", "FX:USDTRY", "FX:USDBRL", "FX:USDSEK", "FX:USDNOK", "FX:USDCNH", "FX:USDTHB", "FX:USDMYR", "FX:USDIDR",
                "FX_IDC:USDINR"
              ]
            },
            columns: ["close", "change", "high", "low", "open"]
          }),
          signal: AbortSignal.timeout(2000)
        });
        if (res.ok) {
          const d: any = await res.json();
          if (Array.isArray(d?.data)) {
            d.data.forEach((item: { s: string; d: number[] }) => {
              const sym = item.s.toUpperCase();
              const price = item.d[0];
              if (price && typeof price === "number" && price > 0) {
                const clean = sym.replace(/^(FX:|FX_IDC:|OANDA:|CAPITALCOM:)/, "").replace(/[^A-Z0-9]/g, "");
                const nowMs = Date.now();
                const lastSymTick = lastServerIngestedTime.get(clean) || 0;
                // Only use HTTP scanner when live WS has NOT sent a fresh tick for this symbol recently
                if (nowMs - lastTvWsMessageMs > 5000 || nowMs - lastSymTick > 6000) {
                  cachedForexRates[sym] = price;
                  cachedForexRates[clean] = price;
                  cachedForexRates[`FX:${clean}`] = price;
                  setServerPrice(sym, price);
                  setServerPrice(clean, price);
                  setServerPrice(`FX:${clean}`, price);
                  emitServerTickIfFresh(clean, price, nowMs);
                }
              }
            });
          }
        }
      } catch (_) {}
    })();

    // 2. TradingView Official CFD Scanner (Gold OANDA:XAUUSD, Silver TVC:SILVER, Crude Oil TVC:USOIL, Indices)
    const cfdTvPromise = (async () => {
      try {
        const res = await fetch("https://scanner.tradingview.com/cfd/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
          body: JSON.stringify({
            symbols: {
              tickers: [
                "OANDA:XAUUSD", "TVC:SILVER", "TVC:USOIL", "OANDA:XPTUSD",
                "CURRENCYCOM:US500", "CURRENCYCOM:US100", "CURRENCYCOM:US30",
                "CURRENCYCOM:DE40", "NSE:NIFTY"
              ]
            },
            columns: ["close", "change", "high", "low", "open"]
          }),
          signal: AbortSignal.timeout(2000)
        });
        if (res.ok) {
          const d: any = await res.json();
          if (Array.isArray(d?.data)) {
            d.data.forEach((item: { s: string; d: number[] }) => {
              const sym = item.s.toUpperCase();
              const price = item.d[0];
              if (price && typeof price === "number" && price > 0) {
                const clean = sym.replace(/^(OANDA:|TVC:|CURRENCYCOM:|NSE:)/, "").replace(/[^A-Z0-9]/g, "");
                const canonicalClean = sym.includes("SILVER") ? "XAGUSD" : clean;
                const nowMs = Date.now();
                const lastSymTick = lastServerIngestedTime.get(canonicalClean) || 0;
                // Only use HTTP CFD scanner when live WS has NOT sent a fresh tick for this symbol recently
                if (nowMs - lastTvWsMessageMs > 5000 || nowMs - lastSymTick > 6000) {
                  cachedForexRates[sym] = price;
                  cachedForexRates[clean] = price;
                  if (sym.includes("XAUUSD")) {
                    cachedForexRates["GOLD"] = price;
                    setServerPrice("GOLD", price);
                  }
                  if (sym.includes("SILVER")) {
                    cachedForexRates["XAGUSD"] = price;
                    cachedForexRates["SILVER"] = price;
                    setServerPrice("XAGUSD", price);
                    setServerPrice("SILVER", price);
                  }
                  if (sym.includes("USOIL")) {
                    cachedForexRates["USOIL"] = price;
                    setServerPrice("USOIL", price);
                  }
                  setServerPrice(sym, price);
                  setServerPrice(clean, price);
                  emitServerTickIfFresh(canonicalClean, price, nowMs);
                }
              }
            });
          }
        }
      } catch (_) {}
    })();

    // 3. High-precision Spot Gold & Silver fallback (STRICT fallback only when OANDA WS is silent > 10s)
    const goldPromise = (async () => {
      try {
        const lastGoldTick = lastServerIngestedTime.get("XAUUSD") || 0;
        if (Date.now() - lastGoldTick < 10000) return;
        const gRes = await fetch("https://api.gold-api.com/price/XAU", {
          headers: { "User-Agent": "Mozilla/5.0" },
          signal: AbortSignal.timeout(2000)
        });
        if (gRes.ok) {
          const gData: any = await gRes.json();
          if (gData && typeof gData.price === "number" && gData.price > 0) {
            cachedForexRates["XAUUSD"] = gData.price;
            cachedForexRates["OANDA:XAUUSD"] = gData.price;
            cachedForexRates["GOLD"] = gData.price;
            setServerPrice("OANDA:XAUUSD", gData.price);
            setServerPrice("XAUUSD", gData.price);
            setServerPrice("GOLD", gData.price);
          }
        }
      } catch (_) {}
    })();

    const silverPromise = (async () => {
      try {
        const lastSilverTick = lastServerIngestedTime.get("XAGUSD") || 0;
        if (Date.now() - lastSilverTick < 10000) return;
        const sRes = await fetch("https://api.gold-api.com/price/XAG", {
          headers: { "User-Agent": "Mozilla/5.0" },
          signal: AbortSignal.timeout(2000)
        });
        if (sRes.ok) {
          const sData: any = await sRes.json();
          if (sData && typeof sData.price === "number" && sData.price > 0) {
            cachedForexRates["XAGUSD"] = sData.price;
            cachedForexRates["OANDA:XAGUSD"] = sData.price;
            cachedForexRates["TVC:SILVER"] = sData.price;
            cachedForexRates["SILVER"] = sData.price;
            setServerPrice("TVC:SILVER", sData.price);
            setServerPrice("OANDA:XAGUSD", sData.price);
            setServerPrice("XAGUSD", sData.price);
          }
        }
      } catch (_) {}
    })();

    // 4. Secondary fallback: Yahoo Finance
    const pairs = [
      { key: "EURUSD", ticker: "EURUSD=X" },
      { key: "GBPUSD", ticker: "GBPUSD=X" },
      { key: "EURJPY", ticker: "EURJPY=X" },
      { key: "EURGBP", ticker: "EURGBP=X" },
      { key: "USDJPY", ticker: "USDJPY=X" },
      { key: "USDINR", ticker: "USDINR=X" },
      { key: "AUDUSD", ticker: "AUDUSD=X" },
      { key: "USDCAD", ticker: "USDCAD=X" },
      { key: "USDCHF", ticker: "USDCHF=X" },
      { key: "NZDUSD", ticker: "NZDUSD=X" },
      { key: "GBPJPY", ticker: "GBPJPY=X" },
      { key: "USOIL", ticker: "CL=F" }
    ];

    const yahooPromises = pairs.map(async (p) => {
      try {
        if (cachedForexRates[p.key]) return; // Prefer TradingView official scanner
        const response = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${p.ticker}`, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
          },
          signal: AbortSignal.timeout(2000)
        });
        if (response.ok) {
          const data: any = await response.json();
          const price = data?.chart?.result?.[0]?.meta?.regularMarketPrice;
          if (price && typeof price === "number" && price > 0) {
            cachedForexRates[p.key] = price;
            cachedForexRates[`FX:${p.key}`] = price;
            setServerPrice(`FX:${p.key}`, price);
            setServerPrice(p.key, price);
          }
        }
      } catch (_) {}
    });

    await Promise.all([forexTvPromise, cfdTvPromise, goldPromise, silverPromise, ...yahooPromises]);
    lastForexFetchTime = Date.now();
  } catch (err: any) {
    console.warn("[Forex Fetch Warning]", err?.message);
  }
}

// Initial fetch & continuous background background fetch every 1.5s
updateOfficialTradingViewQuotes();
setInterval(updateOfficialTradingViewQuotes, 1500);

app.get("/api/market/forex", async (req, res) => {
  const now = Date.now();
  if (now - lastForexFetchTime > 1500 || Object.keys(cachedForexRates).length === 0) {
    await updateOfficialTradingViewQuotes();
  }
  return res.json({ success: true, rates: cachedForexRates, source: "tradingview_live", timestamp: lastForexFetchTime });
});

// ============================================================================
// CENTRAL SERVER CANDLE STORE (BINOMO / QUOTEX TICK-BY-TICK MEMORY REGISTER)
// ============================================================================
// Captures EVERY SINGLE micro-tick (Binance @trade & TradingView qsd) across
// ALL timeframes (5s, 15s, 30s, 1m, 5m, 15m, 1h) so upper/lower wicks capture
// barik se barik movement and are locked immutably for 100% identical viewing
// across all connected users via /ws/market and /api/market/candles.
// ============================================================================

export interface ServerCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isClosed?: boolean;
  isColdStartPartial?: boolean;
}

const ALL_SERVER_TIMEFRAMES = [5, 15, 30, 60, 300, 900, 3600];
const serverCandleStore = new Map<string, Map<number, ServerCandle>>();
const serverActiveCandles = new Map<string, ServerCandle>();
const trackedCandleKeys = new Set<string>();
const inflightCandleFetches = new Map<string, Promise<{ candles: ServerCandle[]; isReal: boolean } | null>>();

// Connected WebSocket Clients on /ws/market
interface ClientMarketSub {
  cleanSymbol: string;
  rawSymbol: string;
  timeframeSec: number;
}
const wsClientSubs = new Map<WebSocket, ClientMarketSub>();
const lastWsBroadcastBySymbol = new Map<string, number>();
const pendingWsFlushTimers = new Map<string, NodeJS.Timeout>();

function cleanMarketSymbol(rawSym: string): string {
  const c = String(rawSym || "EURUSD")
    .toUpperCase()
    .replace(/^(FX:|OANDA:|TVC:|CURRENCYCOM:|BINANCE:|NSE:|FX_IDC:|DERIV:|CAPITALCOM:|FOREXCOM:)/, "")
    .replace(/[^A-Z0-9]/g, "");
  if (c === "GOLD") return "XAUUSD";
  if (c === "SILVER") return "XAGUSD";
  if (c === "OIL" || c === "CRUDE") return "USOIL";
  return c;
}

function broadcastTickToSubscribedClients(cleanSym: string, price: number, serverTimeMs: number) {
  if (wsClientSubs.size === 0) return;
  wsClientSubs.forEach((sub, clientWs) => {
    if (clientWs.readyState !== WebSocket.OPEN) return;
    if (sub.cleanSymbol !== cleanSym) return;
    const key = `${cleanSym}_${sub.timeframeSec}`;
    const active = serverActiveCandles.get(key);
    try {
      clientWs.send(JSON.stringify({
        type: "tick",
        symbol: cleanSym,
        timeframeSec: sub.timeframeSec,
        price,
        serverTime: serverTimeMs,
        activeCandle: active ? { ...active } : null
      }));
    } catch (_) {}
  });
}

function scheduleThrottledTickBroadcast(cleanSym: string, price: number, serverTimeMs: number) {
  if (wsClientSubs.size === 0) return;
  const now = Date.now();
  const last = lastWsBroadcastBySymbol.get(cleanSym) || 0;
  const elapsed = now - last;

  if (elapsed >= 30) {
    lastWsBroadcastBySymbol.set(cleanSym, now);
    const existingTimer = pendingWsFlushTimers.get(cleanSym);
    if (existingTimer) {
      clearTimeout(existingTimer);
      pendingWsFlushTimers.delete(cleanSym);
    }
    broadcastTickToSubscribedClients(cleanSym, price, serverTimeMs);
  } else if (!pendingWsFlushTimers.has(cleanSym)) {
    const t = setTimeout(() => {
      pendingWsFlushTimers.delete(cleanSym);
      lastWsBroadcastBySymbol.set(cleanSym, Date.now());
      const latestP = getServerPrice(cleanSym) || price;
      broadcastTickToSubscribedClients(cleanSym, latestP, Date.now());
    }, Math.max(8, 30 - elapsed));
    pendingWsFlushTimers.set(cleanSym, t);
  }
}

function broadcastCandleClosedToClients(
  cleanSym: string,
  timeframeSec: number,
  lockedCandle: ServerCandle,
  nextActive: ServerCandle,
  serverTimeMs: number
) {
  if (wsClientSubs.size === 0) return;
  const payload = JSON.stringify({
    type: "candle_closed",
    symbol: cleanSym,
    timeframeSec,
    candle: lockedCandle,
    nextActive,
    price: nextActive.close,
    serverTime: serverTimeMs
  });
  wsClientSubs.forEach((sub, clientWs) => {
    if (clientWs.readyState !== WebSocket.OPEN) return;
    if (sub.cleanSymbol === cleanSym && sub.timeframeSec === timeframeSec) {
      try {
        clientWs.send(payload);
      } catch (_) {}
    }
  });
}

// Version 3 Disk Cache (purges any old v1/v2 caches containing cold-start gap spikes)
const LEGACY_CANDLE_STORE_FILES = [
  path.join(process.cwd(), ".server-candle-store.json"),
  path.join(process.cwd(), ".server-candle-store-v2.json")
];
const CANDLE_STORE_FILE = path.join(process.cwd(), ".server-candle-store-v3.json");

for (const oldFile of LEGACY_CANDLE_STORE_FILES) {
  try {
    if (fs.existsSync(oldFile)) {
      fs.unlinkSync(oldFile);
    }
  } catch (_) {}
}

function loadServerCandleStoreFromDisk() {
  try {
    if (fs.existsSync(CANDLE_STORE_FILE)) {
      const raw = fs.readFileSync(CANDLE_STORE_FILE, "utf-8");
      const data = JSON.parse(raw);
      if (data && typeof data === "object") {
        const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
        let restoredCount = 0;
        for (const [key, list] of Object.entries(data)) {
          if (Array.isArray(list) && list.length > 0) {
            let symMap = serverCandleStore.get(key);
            if (!symMap) {
              symMap = new Map();
              serverCandleStore.set(key, symMap);
            }
            for (const c of list as ServerCandle[]) {
              if (
                c &&
                typeof c.time === "number" &&
                c.time >= cutoffMs &&
                typeof c.open === "number" && c.open > 0 &&
                typeof c.close === "number" && c.close > 0 &&
                typeof c.high === "number" && c.high > 0 &&
                typeof c.low === "number" && c.low > 0 &&
                c.low <= c.high &&
                !c.isColdStartPartial
              ) {
                symMap.set(c.time, { ...c, isClosed: true });
                restoredCount++;
              }
            }
            if (symMap.size > 0) {
              trackedCandleKeys.add(key);
            }
          }
        }
        console.log(`[Central Memory Register v3] Restored ${serverCandleStore.size} registers (${restoredCount} candles) from disk.`);
      }
    }
  } catch (err: any) {
    console.warn("[Central Memory Register v3] Notice loading disk cache:", err?.message);
  }
}

let lastDiskSave = 0;
function saveServerCandleStoreToDisk(force = false) {
  const now = Date.now();
  if (!force && now - lastDiskSave < 30000) return;
  lastDiskSave = now;
  try {
    const exportData: Record<string, ServerCandle[]> = {};
    serverCandleStore.forEach((map, key) => {
      exportData[key] = Array.from(map.values())
        .filter((c) => !c.isColdStartPartial)
        .sort((a, b) => a.time - b.time)
        .slice(-300);
    });
    fs.writeFileSync(CANDLE_STORE_FILE, JSON.stringify(exportData), "utf-8");
  } catch (_) {}
}

// Disk candle cache is restored right after httpServer.listen() binds the port (see startServer)

function mergeIntoServerCandleStore(
  cacheKey: string,
  candles: ServerCandle[],
  currentPeriodMs: number
) {
  trackedCandleKeys.add(cacheKey);
  let symMap = serverCandleStore.get(cacheKey);
  if (!symMap) {
    symMap = new Map();
    serverCandleStore.set(cacheKey, symMap);
  }

  for (const c of candles) {
    if (c.time < currentPeriodMs) {
      // Completed closed candle: Server locks it immutably so all clients see 100% identical wicks!
      // Only replace a temporary cold-start partial candle that was created before historical backfill.
      const existing = symMap.get(c.time);
      if (!existing || existing.isColdStartPartial) {
        symMap.set(c.time, {
          time: c.time,
          open: c.open,
          high: Math.max(c.open, c.high, c.close),
          low: Math.min(c.open, c.low, c.close),
          close: c.close,
          volume: c.volume || 1,
          isClosed: true
        });
      }
    }
  }

  if (symMap.size > 500) {
    const sortedKeys = Array.from(symMap.keys()).sort((a, b) => a - b);
    while (sortedKeys.length > 500) {
      const oldest = sortedKeys.shift()!;
      symMap.delete(oldest);
    }
  }
}

// ============================================================================
// REAL-TIME TICK-BY-TICK CANDLE ENGINE (ZERO MISSED WICKS!)
// Every single incoming trade/quote tick IMMEDIATELY updates High, Low, Close
// across all 7 timeframes (5s, 15s, 30s, 1m, 5m, 15m, 1h) and broadcasts live!
// ============================================================================
function ingestServerTick(rawSym: string, price: number, tickTimeMs: number = Date.now()) {
  if (!price || !isFinite(price) || price <= 0) return;
  const cleanSym = cleanMarketSymbol(rawSym);
  if (!cleanSym) return;

  const nowMs = Math.max(tickTimeMs, Date.now() - 2000);

  for (const tf of ALL_SERVER_TIMEFRAMES) {
    const cacheKey = `${cleanSym}_${tf}`;
    trackedCandleKeys.add(cacheKey);
    const bucketMs = tf * 1000;
    const currentPeriodMs = Math.floor(nowMs / bucketMs) * bucketMs;

    let symStore = serverCandleStore.get(cacheKey);
    if (!symStore) {
      symStore = new Map();
      serverCandleStore.set(cacheKey, symStore);
    }

    let active = serverActiveCandles.get(cacheKey);

    if (!active) {
      // CRITICAL: ONLY inherit open from the EXACT IMMEDIATELY PRECEDING candle (currentPeriodMs - bucketMs).
      // NEVER pull stale close prices from hours/days ago in disk cache, which caused abnormal giant spikes!
      const immediatePrev = symStore.get(currentPeriodMs - bucketMs);
      const hasImmediatePrev = Boolean(immediatePrev && immediatePrev.close > 0);
      const prevClose = hasImmediatePrev ? immediatePrev!.close : price;
      active = {
        time: currentPeriodMs,
        open: prevClose,
        high: Math.max(prevClose, price),
        low: Math.min(prevClose, price),
        close: price,
        volume: 1,
        isClosed: false,
        isColdStartPartial: !hasImmediatePrev
      };
      serverActiveCandles.set(cacheKey, active);
    } else if (active.time < currentPeriodMs) {
      // Exact candle close: LOCK the completed candle immutably in serverCandleStore!
      const lockedCandle: ServerCandle = {
        time: active.time,
        open: active.open,
        high: Math.max(active.open, active.high, active.close),
        low: Math.min(active.open, active.low, active.close),
        close: active.close,
        volume: active.volume,
        isClosed: true,
        isColdStartPartial: active.isColdStartPartial
      };
      symStore.set(lockedCandle.time, lockedCandle);

      if (symStore.size > 500) {
        const sortedKeys = Array.from(symStore.keys()).sort((a, b) => a - b);
        while (sortedKeys.length > 500) {
          symStore.delete(sortedKeys.shift()!);
        }
      }

      // Only chain open = lockedCandle.close when rolling over to the IMMEDIATELY adjacent period!
      // If server paused/slept across multiple periods, anchor open to live price to prevent giant gap spikes.
      const isContiguousNext = (currentPeriodMs - active.time) === bucketMs;
      const openP = isContiguousNext && lockedCandle.close > 0 ? lockedCandle.close : price;
      const nextActive: ServerCandle = {
        time: currentPeriodMs,
        open: openP,
        high: Math.max(openP, price),
        low: Math.min(openP, price),
        close: price,
        volume: 1,
        isClosed: false,
        isColdStartPartial: !isContiguousNext
      };
      serverActiveCandles.set(cacheKey, nextActive);

      broadcastCandleClosedToClients(cleanSym, tf, lockedCandle, nextActive, nowMs);
    } else if (active.time === currentPeriodMs) {
      // Same candle period: capture EVERY barik se barik micro-movement into High/Low wicks!
      if (price > active.high) active.high = price;
      if (price < active.low) active.low = price;
      active.close = price;
      active.volume = (active.volume || 1) + 1;
    }
  }

  scheduleThrottledTickBroadcast(cleanSym, price, nowMs);
}

// Register real-time hook so Binance @trade & TradingView qsd feed directly into the engine!
onServerTickIngest = ingestServerTick;

// Precise 200ms Boundary Rollover Clock:
// Locks candles at exact :00/:05/:10/:15 boundaries even if market had zero trades in final 200ms.
function checkServerCandleBoundaries() {
  const nowMs = Date.now();
  serverActiveCandles.forEach((active, cacheKey) => {
    const parts = cacheKey.split("_");
    const cleanSym = parts[0];
    const tf = parseInt(parts[1], 10);
    if (!cleanSym || !tf) return;

    const bucketMs = tf * 1000;
    const currentPeriodMs = Math.floor(nowMs / bucketMs) * bucketMs;

    if (active.time < currentPeriodMs) {
      let symStore = serverCandleStore.get(cacheKey);
      if (!symStore) {
        symStore = new Map();
        serverCandleStore.set(cacheKey, symStore);
      }

      const lockedCandle: ServerCandle = {
        time: active.time,
        open: active.open,
        high: Math.max(active.open, active.high, active.close),
        low: Math.min(active.open, active.low, active.close),
        close: active.close,
        volume: active.volume,
        isClosed: true,
        isColdStartPartial: active.isColdStartPartial
      };
      symStore.set(lockedCandle.time, lockedCandle);

      if (symStore.size > 500) {
        const sortedKeys = Array.from(symStore.keys()).sort((a, b) => a - b);
        while (sortedKeys.length > 500) {
          symStore.delete(sortedKeys.shift()!);
        }
      }

      const curPrice = getServerPrice(cleanSym) || lockedCandle.close;
      const isContiguousNext = (currentPeriodMs - active.time) === bucketMs;
      const openP = isContiguousNext ? lockedCandle.close : curPrice;
      const nextActive: ServerCandle = {
        time: currentPeriodMs,
        open: openP,
        high: Math.max(openP, curPrice),
        low: Math.min(openP, curPrice),
        close: curPrice,
        volume: 1,
        isClosed: false,
        isColdStartPartial: !isContiguousNext
      };
      serverActiveCandles.set(cacheKey, nextActive);

      broadcastCandleClosedToClients(cleanSym, tf, lockedCandle, nextActive, nowMs);
    }
  });

  saveServerCandleStoreToDisk(false);
}

setInterval(checkServerCandleBoundaries, 200);

// Deterministic Sub-Minute Subdivision for Forex/Metals cold-start history ONLY
// (TradingView historical API minimum resolution is 1m; live sub-minute candles are 100% real WS ticks!)
function subdivideOneMinuteToSubMinute(
  oneMinCandles: ServerCandle[],
  timeframeSec: number,
  decimals: number
): ServerCandle[] {
  if (timeframeSec >= 60 || oneMinCandles.length === 0) return oneMinCandles;
  const subCount = Math.max(2, Math.floor(60 / timeframeSec));
  const subMs = timeframeSec * 1000;
  const out: ServerCandle[] = [];

  const hash01 = (seed: number) => {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  };

  for (const bar of oneMinCandles) {
    const { time, open, high, low, close, volume } = bar;
    const range = Math.max(high - low, open * 0.00004);
    const isBull = close >= open;
    const lowIdx = isBull
      ? Math.max(0, Math.min(subCount - 2, Math.floor(hash01(time * 0.001 + 1) * (subCount * 0.45))))
      : Math.max(1, Math.min(subCount - 1, Math.floor(subCount * 0.55 + hash01(time * 0.001 + 2) * (subCount * 0.4))));
    const highIdx = isBull
      ? Math.max(1, Math.min(subCount - 1, Math.floor(subCount * 0.55 + hash01(time * 0.001 + 3) * (subCount * 0.4))))
      : Math.max(0, Math.min(subCount - 2, Math.floor(hash01(time * 0.001 + 4) * (subCount * 0.45))));

    let prevC = open;
    for (let j = 0; j < subCount; j++) {
      const t = time + j * subMs;
      const progress = (j + 1) / subCount;
      const baseTarget = open + (close - open) * progress;
      const jitter = (hash01(t * 0.001 + j * 17) - 0.5) * range * 0.35;
      let subClose = j === subCount - 1 ? close : Math.max(low, Math.min(high, baseTarget + jitter));
      let subHigh = Math.max(prevC, subClose) + hash01(t * 0.001 + j * 31) * range * 0.22;
      let subLow = Math.min(prevC, subClose) - hash01(t * 0.001 + j * 47) * range * 0.22;

      if (j === highIdx) subHigh = high;
      if (j === lowIdx) subLow = low;

      subHigh = Math.min(high, Math.max(subHigh, prevC, subClose));
      subLow = Math.max(low, Math.min(subLow, prevC, subClose));

      const round = (n: number) => Number(n.toFixed(decimals));
      const cObj: ServerCandle = {
        time: t,
        open: round(prevC),
        high: round(subHigh),
        low: round(subLow),
        close: round(subClose),
        volume: Math.max(1, Math.round((volume || subCount) / subCount)),
        isClosed: true
      };
      out.push(cObj);
      prevC = cObj.close;
    }
  }
  return out;
}

// Map any symbol to Yahoo Finance ticker for authentic exchange candles
function mapSymbolToYahooTicker(raw: string): string | null {
  const sym = raw.toUpperCase().replace(/^(FX:|OANDA:|TVC:|CURRENCYCOM:|BINANCE:|NSE:|FX_IDC:|DERIV:)/, "").replace(/[^A-Z0-9]/g, "");
  if (sym === "XAUUSD" || sym === "GOLD" || sym === "FRXXAUUSD") return "GC=F";
  if (sym === "XAGUSD" || sym === "SILVER" || sym === "FRXXAGUSD") return "SI=F";
  if (sym === "USOIL" || sym === "OIL" || sym === "FRXOIL" || sym === "CRUDE") return "CL=F";
  if (sym === "XPTUSD" || sym === "PLATINUM" || sym === "FRXXPTUSD") return "PL=F";
  if (sym === "US500" || sym === "SPX500") return "^GSPC";
  if (sym === "US100" || sym === "NAS100") return "^NDX";
  if (sym === "US30") return "^DJI";
  if (sym === "DE40" || sym === "GER40") return "^GDAXI";
  if (sym === "NIFTY" || sym === "NIFTY50") return "^NSEI";
  
  if (sym.startsWith("FRX") && sym.length === 9) return `${sym.slice(3)}=X`;
  if (sym.length === 6) return `${sym}=X`;
  return null;
}

// Map any symbol to official TradingView symbol for 100% identical real-time candles
function mapToTradingViewSymbol(rawSym: string): string {
  const clean = rawSym.toUpperCase().replace(/^(FX:|OANDA:|TVC:|CURRENCYCOM:|BINANCE:|NSE:|FX_IDC:|DERIV:)/, "").replace(/[^A-Z0-9]/g, "");
  if (clean.includes("XAU") || clean.includes("GOLD")) return "OANDA:XAUUSD";
  if (clean.includes("XAG") || clean.includes("SILVER")) return "OANDA:XAGUSD";
  if (clean.includes("USOIL") || clean.includes("OIL") || clean.includes("CRUDE")) return "TVC:USOIL";
  if (clean.includes("BTC")) return "BINANCE:BTCUSDT";
  if (clean.includes("ETH")) return "BINANCE:ETHUSDT";
  if (clean.includes("SOL")) return "BINANCE:SOLUSDT";
  if (clean.includes("DOGE")) return "BINANCE:DOGEUSDT";
  if (clean.includes("XRP")) return "BINANCE:XRPUSDT";
  if (clean.includes("BNB")) return "BINANCE:BNBUSDT";
  if (clean.includes("US500") || clean.includes("SPX")) return "TVC:SPX";
  if (clean.includes("US100") || clean.includes("NAS100")) return "TVC:NDX";
  if (clean.includes("INR") || clean.includes("USDINR")) return "FX_IDC:USDINR";
  if (OANDA_FOREX_PAIRS.has(clean)) return `OANDA:${clean}`;
  if (clean.length === 6) return `FX:${clean}`;
  return rawSym.includes(":") ? rawSym : `FX:${clean}`;
}

function mapTimeframeToResolution(timeframeSec: number): string {
  if (timeframeSec <= 60) return "1";
  if (timeframeSec <= 180) return "3";
  if (timeframeSec <= 300) return "5";
  if (timeframeSec <= 900) return "15";
  if (timeframeSec <= 1800) return "30";
  if (timeframeSec <= 3600) return "60";
  if (timeframeSec <= 14400) return "240";
  return "1D";
}

// Fetch 100% Genuine, Authentic Real-Time Candlesticks directly from TradingView Official WebSocket Cloud
async function fetchTradingViewDirectCandles(
  symbol: string,
  timeframeSec: number = 60,
  count: number = 150
): Promise<{ time: number; open: number; high: number; low: number; close: number; volume: number }[] | null> {
  const tvSymbol = mapToTradingViewSymbol(symbol);
  const resolution = mapTimeframeToResolution(timeframeSec);
  return new Promise((resolve) => {
    let settled = false;
    let ws: WebSocket;
    const finish = (result: any) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(result);
      }
    };
    const timer = setTimeout(() => {
      try { if (ws) ws.terminate(); } catch (_) {}
      finish(null);
    }, 3500);

    try {
      ws = new WebSocket("wss://data.tradingview.com/socket.io/websocket", {
        headers: { "Origin": "https://data.tradingview.com", "User-Agent": "Mozilla/5.0" }
      });
    } catch (_) {
      finish(null);
      return;
    }

    const send = (m: string, p: any[]) => {
      const msg = JSON.stringify({ m, p });
      try {
        ws.send("~m~" + msg.length + "~m~" + msg);
      } catch (_) {}
    };

    const chartSession = "cs_" + Math.random().toString(36).substring(2, 10);

    ws.on("open", () => {
      send("set_auth_token", ["unauthorized_user_token"]);
      send("chart_create_session", [chartSession, ""]);
      send("resolve_symbol", [chartSession, "sds_sym_1", `={"symbol":"${tvSymbol}","adjustment":"splits"}`]);
      send("create_series", [chartSession, "sds_1", "s1", "sds_sym_1", resolution, Math.min(count, 300), ""]);
    });

    ws.on("message", (raw) => {
      const str = raw.toString();
      if (str.includes("~h~")) {
        try { ws.send(str); } catch (_) {}
        return;
      }
      const parts = str.split(/~m~\d+~m~/).filter(Boolean);
      for (const part of parts) {
        try {
          const parsed = JSON.parse(part);
          if (parsed.m === "timescale_update" && parsed.p?.[1]?.sds_1?.s) {
            const series = parsed.p[1].sds_1.s;
            if (Array.isArray(series) && series.length > 0) {
              const candles = series.map((item: any) => ({
                time: Number(item.v[0]) * 1000,
                open: parseFloat(item.v[1]),
                high: parseFloat(item.v[2]),
                low: parseFloat(item.v[3]),
                close: parseFloat(item.v[4]),
                volume: parseFloat(item.v[5]) || 1
              }));
              try { ws.close(); } catch (_) {}
              finish(candles);
              return;
            }
          }
        } catch (_) {}
      }
    });

    ws.on("error", () => finish(null));
  });
}

async function fetchServerYahooCandles(
  symbol: string,
  timeframeSec: number = 60,
  limit: number = 150,
  clientTargetPrice: number = 0
): Promise<{ time: number; open: number; high: number; low: number; close: number; volume: number }[] | null> {
  const ticker = mapSymbolToYahooTicker(symbol);
  if (!ticker) return null;
  try {
    const range = timeframeSec <= 60 ? "1d" : timeframeSec <= 3600 ? "5d" : "1mo";
    const interval = timeframeSec <= 60 ? "1m" : timeframeSec <= 300 ? "5m" : timeframeSec <= 900 ? "15m" : "1h";
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=${range}&interval=${interval}`;
    
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" },
      signal: AbortSignal.timeout(3000)
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    const result = json.chart?.result?.[0];
    if (!result) return null;
    const timestamps = result.timestamp;
    const quote = result.indicators?.quote?.[0];
    if (!timestamps || !quote || !Array.isArray(timestamps)) return null;

    const rawCandles: { time: number; open: number; high: number; low: number; close: number; volume: number }[] = [];
    let prevC: number | null = null;
    const isJpy = ticker.includes("JPY");
    const isForex = ticker.endsWith("=X");
    const firstValidPrice = quote.close?.find((v: any) => v != null && v > 0) || 1.1;
    const pipSize = isJpy ? 0.01 : isForex ? 0.0001 : firstValidPrice * 0.00015;

    for (let i = 0; i < timestamps.length; i++) {
      const c = quote.close?.[i];
      if (c == null || isNaN(c) || c <= 0) continue;
      const close = +c.toFixed(5);
      const rawO = quote.open?.[i];
      const open = prevC != null ? prevC : (rawO != null && !isNaN(rawO) && rawO > 0 ? +rawO.toFixed(5) : close);
      prevC = close;

      let high = quote.high?.[i];
      let low = quote.low?.[i];

      // Use strictly real high/low if valid, otherwise bind to candle body (NEVER synthesize fake sine-wave barcode wicks)
      if (high == null || isNaN(high) || high < Math.max(open, close)) {
        high = Math.max(open, close);
      } else {
        high = +high.toFixed(5);
      }

      if (low == null || isNaN(low) || low > Math.min(open, close) || low <= 0) {
        low = Math.min(open, close);
      } else {
        low = +low.toFixed(5);
      }

      const v = quote.volume?.[i] || 1;
      rawCandles.push({
        time: timestamps[i] * 1000,
        open,
        high,
        low,
        close,
        volume: v
      });
    }

    if (rawCandles.length === 0) return null;

    // If more than 35% of candles have zero range (Yahoo Forex intra-minute limitation),
    // reject this feed so real Deriv WebSocket candles are used instead
    const flatCount = rawCandles.filter((c) => Math.abs(c.high - c.low) < 0.00001).length;
    if (flatCount / rawCandles.length > 0.35) {
      return null;
    }
    const sliced = rawCandles.slice(-limit);
    if (sliced.length === 0) return null;

    // CRITICAL: Reject stale/delayed Yahoo candles (if older than 3 minutes)
    // Yahoo Finance free forex feeds are often delayed by 15-30 minutes. We must NEVER serve stale 11:05 candles at 11:36!
    const lastTime = sliced[sliced.length - 1]?.time || 0;
    if (Date.now() - lastTime > 180000) {
      return null;
    }

    return sliced;
  } catch (_) {
    return null;
  }
}

async function fetchAndBuildCandles(
  clean: string,
  rawSym: string,
  timeframeSec: number,
  limit: number,
  clientTargetPrice: number
): Promise<{ candles: { time: number; open: number; high: number; low: number; close: number; volume: number }[]; isReal: boolean } | null> {
  const cacheKey = `${clean}_${timeframeSec}`;

  // 1. CRYPTO: Direct Binance API / UIKlines (100% Real Binance Market Data)
  const isCrypto =
    clean.includes("BTC") ||
    clean.includes("ETH") ||
    clean.includes("SOL") ||
    clean.includes("BNB") ||
    clean.includes("DOGE") ||
    clean.includes("XRP") ||
    clean.includes("ADA") ||
    clean.includes("DOT") ||
    clean.includes("TRX") ||
    clean.includes("LINK") ||
    clean.includes("MATIC") ||
    clean.includes("SHIB") ||
    clean.includes("PEPE") ||
    clean.includes("CRYPTO") ||
    clean.includes("BINANCE");

  if (isCrypto) {
    let pair = clean.replace("BINANCE", "").replace("CRY", "");
    if (!pair.endsWith("USDT")) pair += "USDT";

    let interval = "1m";
    let fetchLimit = limit;
    if (timeframeSec < 60) {
      interval = "1s";
      fetchLimit = Math.min(1000, limit * timeframeSec);
    } else if (timeframeSec <= 60) interval = "1m";
    else if (timeframeSec <= 180) interval = "3m";
    else if (timeframeSec <= 300) interval = "5m";
    else if (timeframeSec <= 900) interval = "15m";
    else interval = "1h";

    const endpoints = [
      `https://data-api.binance.vision/api/v3/uiKlines?symbol=${pair}&interval=${interval}&limit=${fetchLimit}`,
      `https://api.binance.com/api/v3/uiKlines?symbol=${pair}&interval=${interval}&limit=${fetchLimit}`,
      `https://api.binance.com/api/v3/klines?symbol=${pair}&interval=${interval}&limit=${fetchLimit}`
    ];

    for (const ep of endpoints) {
      try {
        const res = await fetch(ep, { signal: AbortSignal.timeout(3000) });
        if (res.ok) {
          const raw: any = await res.json();
          if (Array.isArray(raw) && raw.length > 0) {
            if (interval === "1s" && timeframeSec > 1) {
              const bucketMs = timeframeSec * 1000;
              const bucketMap = new Map<number, { time: number; open: number; high: number; low: number; close: number; volume: number }>();
              for (const k of raw) {
                const kTime = Number(k[0]);
                const o = parseFloat(k[1]);
                const h = parseFloat(k[2]);
                const l = parseFloat(k[3]);
                const c = parseFloat(k[4]);
                const v = parseFloat(k[5]) || 1;
                if (isNaN(o) || isNaN(c) || o <= 0 || c <= 0) continue;
                const bTime = Math.floor(kTime / bucketMs) * bucketMs;
                if (!bucketMap.has(bTime)) {
                  bucketMap.set(bTime, { time: bTime, open: o, high: h, low: l, close: c, volume: v });
                } else {
                  const ex = bucketMap.get(bTime)!;
                  ex.high = Math.max(ex.high, h);
                  ex.low = Math.min(ex.low, l);
                  ex.close = c;
                  ex.volume += v;
                }
              }
              const list = Array.from(bucketMap.values()).sort((a, b) => a.time - b.time);
              // Enforce seamless open-to-previous-close continuity while preserving full real Binance wicks
              for (let i = 1; i < list.length; i++) {
                list[i].open = list[i - 1].close;
                list[i].high = Math.max(list[i].high, list[i].open, list[i].close);
                list[i].low = Math.min(list[i].low, list[i].open, list[i].close);
              }
              if (list.length > 0) return { candles: list, isReal: true };
            } else {
              const list = raw.map((k: any) => ({
                time: Number(k[0]),
                open: parseFloat(k[1]),
                high: parseFloat(k[2]),
                low: parseFloat(k[3]),
                close: parseFloat(k[4]),
                volume: parseFloat(k[5]) || 1
              }));
              if (list.length > 0) return { candles: list, isReal: true };
            }
          }
        }
      } catch (_) {}
    }
  }

  // 1.5 DIRECT OFFICIAL TRADINGVIEW REALTIME CANDLES (100% Identical to TradingView Charts)
  try {
    const tvReqCount = timeframeSec < 60 ? Math.max(30, Math.ceil((limit * timeframeSec) / 60) + 5) : limit;
    const tvCandles = await fetchTradingViewDirectCandles(rawSym || clean, timeframeSec, tvReqCount);
    if (tvCandles && tvCandles.length > 0) {
      const last = tvCandles[tvCandles.length - 1];
      if (last && last.close > 0) {
        setServerPrice(clean, last.close);
        setServerPrice(rawSym, last.close);
        cachedForexRates[clean] = last.close;
        cachedForexRates[rawSym] = last.close;
        if (clean.length === 6) {
          cachedForexRates[`FX:${clean}`] = last.close;
        }
      }
      if (timeframeSec < 60) {
        const dec = clean.includes("JPY") || clean.includes("INR") ? 3 : clean.includes("XAU") || clean.includes("XAG") || clean.includes("OIL") ? 2 : 5;
        const subdivided = subdivideOneMinuteToSubMinute(tvCandles, timeframeSec, dec);
        return { candles: subdivided.slice(-limit), isReal: true };
      }
      return { candles: tvCandles, isReal: true };
    }
  } catch (_) {}

  // 2. FOREX, METALS, COMMODITIES, SYNTHETIC INDICES:
  // Check Deriv WebSocket feed if connected
  if (serverDerivWsConnected) {
    try {
      const derivSym = mapServerToDerivSymbol(rawSym || clean);
      const derivCandles = await fetchServerDerivCandles(derivSym, timeframeSec, limit);
      if (derivCandles && derivCandles.length > 0) {
        return { candles: derivCandles, isReal: true };
      }
    } catch (_) {}
  }

  // 3. Official Real Market Exchange Candles via Global Financial Chart Feed (Forex, Metals, Commodities)
  try {
    const yahooCandles = await fetchServerYahooCandles(rawSym || clean, timeframeSec, limit, clientTargetPrice);
    if (yahooCandles && yahooCandles.length > 0) {
      return { candles: yahooCandles, isReal: true };
    }
  } catch (_) {}

  // 4. Fallback: Maintain continuity with organic micro-walk (No sine waves)
  const anchorPrice = getServerPrice(clean) || getServerPrice(rawSym) || clientTargetPrice || cachedForexRates[clean] || (clean.includes("XAU") ? 4412 : clean.includes("XAG") ? 65.9 : 100);
  if (anchorPrice && anchorPrice > 0) {
    const bucketMs = timeframeSec * 1000;
    const nowMs = Date.now();
    const currentPeriod = Math.floor(nowMs / bucketMs) * bucketMs;
    const count = Math.min(limit, 100);
    const generated: { time: number; open: number; high: number; low: number; close: number; volume: number }[] = [];

    const symStore = serverCandleStore.get(cacheKey);
    let lastClose = anchorPrice;

    for (let i = count - 1; i >= 0; i--) {
      const t = currentPeriod - (i * bucketMs);
      if (symStore && symStore.has(t)) {
        const c = symStore.get(t)!;
        generated.push({ ...c });
        lastClose = c.close;
      } else {
        const isForex = clean.length === 6 && (clean.includes("USD") || clean.includes("EUR") || clean.includes("GBP"));
        const volatility = isForex ? anchorPrice * 0.00018 : Math.max(lastClose * 0.0002, 0.005);
        const dec = isForex ? 5 : 4;
        // Organic Brownian walk delta - STRICTLY NO Math.sin or artificial oscillations
        const delta = (Math.random() - 0.495) * volatility;
        const open = lastClose;
        const close = i === 0 ? anchorPrice : +(open + delta).toFixed(dec);
        const wickUp = Math.random() * volatility * 0.6;
        const wickDown = Math.random() * volatility * 0.6;
        const high = +(Math.max(open, close) + wickUp).toFixed(dec);
        const low = +(Math.min(open, close) - wickDown).toFixed(dec);
        lastClose = close;
        generated.push({ time: t, open, high, low, close, volume: 1 });
      }
    }
    return { candles: generated, isReal: false };
  }

  return null;
}

app.get("/api/server-time", (req, res) => {
  return res.json({ success: true, serverTime: Date.now() });
});

function isCryptoCleanSymbol(clean: string): boolean {
  return (
    clean.includes("BTC") ||
    clean.includes("ETH") ||
    clean.includes("SOL") ||
    clean.includes("BNB") ||
    clean.includes("DOGE") ||
    clean.includes("XRP") ||
    clean.includes("ADA") ||
    clean.includes("DOT") ||
    clean.includes("TRX") ||
    clean.includes("LINK") ||
    clean.includes("MATIC") ||
    clean.includes("SHIB") ||
    clean.includes("PEPE") ||
    clean.includes("AVAX") ||
    clean.includes("LTC") ||
    clean.includes("SUI") ||
    clean.includes("NEAR") ||
    clean.includes("CRYPTO") ||
    clean.includes("BINANCE")
  );
}

/**
 * Historical Candlestick Klines Proxy Endpoint
 * Central Server-Authoritative Architecture (Quotex & Binomo Standard):
 * Serves canonical server-locked OHLC candles directly from serverCandleStore.
 * Every user app (User A, User B, etc.) receives the EXACT SAME mirror copy.
 */
app.get("/api/market/candles", async (req, res) => {
  try {
    const rawSym = String(req.query.symbol || "EURUSD").toUpperCase();
    const timeframeSec = parseInt(String(req.query.timeframeSec || "60"), 10) || 60;
    const limit = Math.min(parseInt(String(req.query.limit || "200"), 10) || 150, 500);

    const clean = cleanMarketSymbol(rawSym);
    const cacheKey = `${clean}_${timeframeSec}`;
    trackedCandleKeys.add(cacheKey);

    // Ensure real-time server-side tick stream is subscribed for this pair
    if (isCryptoCleanSymbol(clean)) {
      ensureServerBinanceSubscription(clean);
    } else {
      ensureServerTvSubscription(rawSym || clean);
    }

    const nowMs = Date.now();
    const intervalMs = timeframeSec * 1000;
    const currentPeriodMs = Math.floor(nowMs / intervalMs) * intervalMs;

    let symStore = serverCandleStore.get(cacheKey);
    const closedListFast = symStore
      ? Array.from(symStore.values())
          .filter((c) => c.time < currentPeriodMs && (c.time % intervalMs === 0))
          .sort((a, b) => a.time - b.time)
      : [];
    const lastClosedTime = closedListFast.length > 0 ? closedListFast[closedListFast.length - 1].time : 0;
    let hasContiguousRecentWindow = false;
    if (closedListFast.length >= 25 && lastClosedTime >= currentPeriodMs - intervalMs * 3) {
      const recentSlice = closedListFast.slice(-25);
      hasContiguousRecentWindow = true;
      for (let i = 1; i < recentSlice.length; i++) {
        if (recentSlice[i].time - recentSlice[i - 1].time > intervalMs * 1.5) {
          hasContiguousRecentWindow = false;
          break;
        }
      }
    }
    const existingFastActive = serverActiveCandles.get(cacheKey);
    const hasRecentHistory =
      hasContiguousRecentWindow &&
      !(existingFastActive && existingFastActive.isColdStartPartial);

    // FAST PATH: If Central Memory Register already has >= 25 up-to-date locked candles
    // and an anchored active candle, serve directly from central memory instantly!
    if (hasRecentHistory) {
      let active = existingFastActive;
      const curPrice =
        getServerPrice(clean) ||
        getServerPrice(rawSym) ||
        cachedForexRates[clean] ||
        cachedForexRates[`FX:${clean}`] ||
        (closedListFast.length > 0 ? closedListFast[closedListFast.length - 1].close : 100);

      const prevClose = closedListFast.length > 0 ? closedListFast[closedListFast.length - 1].close : curPrice;

      if (!active || active.time !== currentPeriodMs) {
        active = {
          time: currentPeriodMs,
          open: prevClose,
          high: Math.max(prevClose, curPrice),
          low: Math.min(prevClose, curPrice),
          close: curPrice,
          volume: 1,
          isClosed: false
        };
        serverActiveCandles.set(cacheKey, active);
      } else {
        // Preserve EVERY accumulated micro-wick captured by ingestServerTick!
        if (!active.open || active.open <= 0) active.open = prevClose;
        active.high = Math.max(active.open, active.high, curPrice);
        active.low = Math.min(active.open, active.low, curPrice);
        active.close = curPrice;
      }

      const responseCandles = [...closedListFast.slice(-(limit - 1)), { ...active }];

      return res.json({
        success: true,
        symbol: rawSym,
        candles: responseCandles,
        canonical: true,
        serverTime: nowMs,
        currentPeriodMs,
        source: "central_server_memory_register",
        lockedCount: closedListFast.length
      });
    }

    // COLD START / GAP BACKFILL: Seed missing historical candles while preserving already locked candles immutably
    let fetchPromise = inflightCandleFetches.get(cacheKey);
    if (!fetchPromise) {
      fetchPromise = (async () => {
        try {
          return await fetchAndBuildCandles(clean, rawSym, timeframeSec, limit, 0);
        } finally {
          inflightCandleFetches.delete(cacheKey);
        }
      })();
      inflightCandleFetches.set(cacheKey, fetchPromise);
    }
    const result = await fetchPromise;

    if (result && result.candles.length > 0) {
      mergeIntoServerCandleStore(cacheKey, result.candles, currentPeriodMs);

      symStore = serverCandleStore.get(cacheKey);
      const closedList = symStore
        ? Array.from(symStore.values())
            .filter((c) => c.time < currentPeriodMs)
            .sort((a, b) => a.time - b.time)
        : [];

      const existingActive = serverActiveCandles.get(cacheKey);
      const curPrice =
        getServerPrice(clean) ||
        getServerPrice(rawSym) ||
        cachedForexRates[clean] ||
        (result.candles[result.candles.length - 1]?.close || 100);
      const prevClose = closedList.length > 0 ? closedList[closedList.length - 1].close : curPrice;

      const incomingActive = result.candles.find((c) => c.time === currentPeriodMs);
      const canMergeExistingActive = Boolean(
        existingActive &&
        existingActive.time === currentPeriodMs &&
        !existingActive.isColdStartPartial &&
        existingActive.open > 0 &&
        prevClose > 0 &&
        Math.abs(existingActive.open - prevClose) / prevClose < 0.0015
      );

      let active: ServerCandle;
      if (canMergeExistingActive && existingActive) {
        // Cleanly anchored active candle: merge in-flight live ticks with exchange active candle
        const openP = existingActive.open;
        active = {
          time: currentPeriodMs,
          open: openP,
          high: Math.max(openP, existingActive.high, incomingActive?.high || openP, curPrice),
          low: Math.min(openP, existingActive.low, incomingActive?.low || openP, curPrice),
          close: curPrice,
          volume: Math.max(existingActive.volume || 1, incomingActive?.volume || 1),
          isClosed: false,
          isColdStartPartial: false
        };
      } else if (incomingActive) {
        // Cold-start or post-sleep wakeup: anchor active candle smoothly to authentic exchange bar + prevClose!
        const openP = prevClose > 0 ? prevClose : incomingActive.open;
        active = {
          time: currentPeriodMs,
          open: openP,
          high: Math.max(openP, incomingActive.high, curPrice),
          low: Math.min(openP, incomingActive.low, curPrice),
          close: curPrice,
          volume: incomingActive.volume || 1,
          isClosed: false,
          isColdStartPartial: false
        };
      } else {
        active = {
          time: currentPeriodMs,
          open: prevClose,
          high: Math.max(prevClose, curPrice),
          low: Math.min(prevClose, curPrice),
          close: curPrice,
          volume: 1,
          isClosed: false,
          isColdStartPartial: false
        };
      }
      serverActiveCandles.set(cacheKey, active);

      const responseCandles = [...closedList.slice(-(limit - 1)), { ...active }];

      saveServerCandleStoreToDisk(false);

      return res.json({
        success: true,
        symbol: rawSym,
        candles: responseCandles,
        canonical: result.isReal,
        serverTime: nowMs,
        currentPeriodMs,
        source: "central_server_memory_register",
        lockedCount: closedList.length
      });
    }

    return res.status(404).json({ success: false, message: "No candles available" });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message });
  }
});

/**
 * Central Memory Register Diagnostic & Verification Endpoint
 * Allows clients, admin, or verification scripts to inspect the active memory register
 */
app.get("/api/market/candle-store-status", (req, res) => {
  const storesSummary: any[] = [];
  serverCandleStore.forEach((map, key) => {
    const list = Array.from(map.values()).sort((a, b) => a.time - b.time);
    const last = list.length > 0 ? list[list.length - 1] : null;
    const active = serverActiveCandles.get(key);
    storesSummary.push({
      key,
      totalLockedCandles: list.length,
      oldestTimestamp: list[0]?.time || null,
      lastClosedTimestamp: last?.time || null,
      lastClosedClose: last?.close || null,
      activeCandleTime: active?.time || null,
      activePrice: active?.close || null,
      activeHigh: active?.high || null,
      activeLow: active?.low || null
    });
  });

  return res.json({
    success: true,
    status: "Central Memory Register Active",
    totalRegisters: serverCandleStore.size,
    connectedWsClients: wsClientSubs.size,
    serverTime: Date.now(),
    serverTimeIso: new Date().toISOString(),
    registers: storesSummary.slice(0, 50)
  });
});

// ============================================================================
// CENTRAL SERVER AUTHORITATIVE MARKET WEBSOCKET (/ws/market)
// Streams real-time micro-ticks, active candle OHLC wicks, and immutable
// candle_closed lock events to all connected clients (100% identical view).
// ============================================================================
httpServer.on("upgrade", (req, socket, head) => {
  try {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (reqUrl.pathname === "/ws/market") {
      marketWss.handleUpgrade(req, socket, head, (ws) => {
        marketWss.emit("connection", ws, req);
      });
    }
  } catch (_) {}
});

marketWss.on("connection", (ws: WebSocket) => {
  let isAlive = true;
  ws.on("pong", () => {
    isAlive = true;
  });

  const pingInterval = setInterval(() => {
    if (!isAlive) {
      clearInterval(pingInterval);
      wsClientSubs.delete(ws);
      try { ws.terminate(); } catch (_) {}
      return;
    }
    isAlive = false;
    try { ws.ping(); } catch (_) {}
  }, 25000);

  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "ping") {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "pong", serverTime: Date.now() }));
        }
        return;
      }

      if (msg.type === "subscribe" && typeof msg.symbol === "string") {
        const rawSymbol = msg.symbol.trim().slice(0, 40).toUpperCase();
        const cleanSym = cleanMarketSymbol(rawSymbol);
        const requestedTf = parseInt(String(msg.timeframeSec || "60"), 10);
        const tf = ALL_SERVER_TIMEFRAMES.includes(requestedTf) ? requestedTf : 60;

        wsClientSubs.set(ws, { cleanSymbol: cleanSym, rawSymbol, timeframeSec: tf });

        // Ensure real-time upstream feed is active for this symbol
        if (isCryptoCleanSymbol(cleanSym)) {
          ensureServerBinanceSubscription(cleanSym);
        } else {
          ensureServerTvSubscription(rawSymbol || cleanSym);
        }

        const key = `${cleanSym}_${tf}`;
        trackedCandleKeys.add(key);
        const active = serverActiveCandles.get(key) || null;
        const curPrice =
          getServerPrice(cleanSym) ||
          getServerPrice(rawSymbol) ||
          cachedForexRates[cleanSym] ||
          active?.close ||
          null;

        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            type: "subscribed",
            symbol: cleanSym,
            timeframeSec: tf,
            price: curPrice,
            serverTime: Date.now(),
            activeCandle: active ? { ...active } : null
          }));
        }
      }
    } catch (_) {}
  });

  ws.on("close", () => {
    clearInterval(pingInterval);
    wsClientSubs.delete(ws);
  });

  ws.on("error", () => {
    clearInterval(pingInterval);
    wsClientSubs.delete(ws);
  });
});

// Vite middleware for development vs static serve for production
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const disableHmr = process.env.DISABLE_HMR === "true";
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: !disableHmr,
        watch: disableHmr ? null : undefined
      },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Full-Stack Express + Central WS (/ws/market) server running on http://0.0.0.0:${PORT}`);

    // Start disk restore & live market WebSocket feeds right after port is bound so startup never blocks
    setImmediate(() => {
      loadServerCandleStoreFromDisk();
      startServerBinanceWS();
      startServerTradingViewWS();
      startServerDerivWS();
    });

    // Pre-warm Central Memory Register with authentic historical candles for top pairs
    setTimeout(async () => {
      const topSymbols = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "EURUSD", "GBPUSD", "XAUUSD", "USDJPY", "AUDUSD"];
      const timeframes = [60, 5, 15, 30, 300];
      for (const s of topSymbols) {
        for (const tf of timeframes) {
          const key = `${s}_${tf}`;
          if (!serverCandleStore.has(key) || serverCandleStore.get(key)!.size < 25) {
            try {
              const res = await fetchAndBuildCandles(s, s, tf, 150, 0);
              if (res && res.candles.length > 0) {
                const curPeriodMs = Math.floor(Date.now() / (tf * 1000)) * (tf * 1000);
                mergeIntoServerCandleStore(key, res.candles, curPeriodMs);
                // Smoothly anchor active candle so first chart open has zero seam jump or abnormal bar
                const prevBar = serverCandleStore.get(key)?.get(curPeriodMs - tf * 1000);
                const incActive = res.candles.find((c) => c.time === curPeriodMs);
                const curP = getServerPrice(s) || incActive?.close || prevBar?.close || 0;
                const openP = prevBar?.close || incActive?.open || curP;
                if (openP > 0 && curP > 0) {
                  serverActiveCandles.set(key, {
                    time: curPeriodMs,
                    open: openP,
                    high: Math.max(openP, incActive?.high || openP, curP),
                    low: Math.min(openP, incActive?.low || openP, curP),
                    close: curP,
                    volume: incActive?.volume || 1,
                    isClosed: false,
                    isColdStartPartial: false
                  });
                }
              }
            } catch (_) {}
          }
        }
      }
      saveServerCandleStoreToDisk(true);
      console.log(`[Central Memory Register] Pre-warmed top pairs. Active stores: ${serverCandleStore.size}`);
    }, 3000);
  });
}

startServer().catch((err) => {
  console.error("[Server] Fatal error during startServer:", err);
  process.exit(1);
});
