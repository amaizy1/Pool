import React, { useState, useEffect } from "react";
import {
  TradePool,
  POPULAR_TRADING_PAIRS,
  RiskLevel,
  TradeType,
  PoolCommissionConfig,
  POOL_TRADE_DURATIONS,
  PoolTradeDuration,
  CallPutAutoLaunchConfig,
  CallPutAutoLaunchSlot,
  DEFAULT_CALL_PUT_AUTO_LAUNCH_CONFIG,
  DEFAULT_CALL_PUT_AUTO_LAUNCH_SLOT,
  DEFAULT_AUTO_LAUNCH_ROTATION_PAIRS,
  CallPutAutoLaunchTrigger,
  FreePoolAutoLaunchConfig,
  DEFAULT_FREE_POOL_AUTO_LAUNCH_CONFIG
} from "../../../types";
import {
  Activity, PlusCircle, Check, Ban, DollarSign,
  Edit3, Trash2, Gift, Sparkles, Users, Layers, ShieldCheck,
  ArrowUpRight, ArrowDownRight, Search, Scale, Percent,
  CheckCircle2, ChevronDown, ChevronUp, Save, Repeat, Play, Pause, Clock
} from "lucide-react";
import {
  createNewTradePool,
  completeActiveTrade,
  refundTradePool,
  deleteTradePoolPermanently,
  updatePoolExpectedReturn,
  subscribePoolCommissionConfig,
  savePoolCommissionConfig,
  savePlatformCounterpartySetting,
  savePlatformCounterpartyProfile,
  settleCallPutTradePool,
  updatePoolCommissionRate,
  subscribeCallPutAutoLaunchConfig,
  saveCallPutAutoLaunchConfig,
  triggerServerCallPutAutoLaunchSync,
  subscribeFreePoolAutoLaunchConfig,
  saveFreePoolAutoLaunchConfig,
  triggerServerFreePoolAutoLaunchSync
} from "../../../firebaseService";
import {
  calculateCallPutPoolSettlement,
  DEFAULT_POOL_COMMISSION_RATE,
  MIN_POOL_COMMISSION_RATE,
  MAX_POOL_COMMISSION_RATE,
  normalizeCommissionRate
} from "../../../utils/callPutPoolMath";

interface SettlementTabProps {
  currentPool: TradePool | null;
  allPools: TradePool[];
  onTriggerNotification?: (message: string, type: "success" | "info" | "error") => void;
  adminEmail: string;
}

export const SettlementTab: React.FC<SettlementTabProps> = ({
  allPools,
  onTriggerNotification,
  adminEmail
}) => {
  // Global Admin Commission & Platform Auto-Match Config State
  const [commissionConfig, setCommissionConfig] = useState<PoolCommissionConfig>({
    defaultCommissionRate: DEFAULT_POOL_COMMISSION_RATE,
    platformCounterpartyEnabled: false,
    platformCounterpartyName: "Platform Auto-Match",
    platformCounterpartyBadge: "Platform"
  });
  const [globalCommissionInput, setGlobalCommissionInput] = useState<string>(
    String(DEFAULT_POOL_COMMISSION_RATE)
  );
  const [isSavingGlobalComm, setIsSavingGlobalComm] = useState(false);
  const [isTogglingPlatformCounterparty, setIsTogglingPlatformCounterparty] = useState(false);
  const [platformNameInput, setPlatformNameInput] = useState<string>("Platform Auto-Match");
  const [platformBadgeInput, setPlatformBadgeInput] = useState<string>("Platform");
  const [isSavingPlatformProfile, setIsSavingPlatformProfile] = useState(false);

  // CALL/PUT Multi-Slot Auto-Launch Engine State (Server-Authoritative Back-to-Back Pools)
  const [autoLaunchConfig, setAutoLaunchConfig] = useState<CallPutAutoLaunchConfig>(
    DEFAULT_CALL_PUT_AUTO_LAUNCH_CONFIG
  );
  const [autoDraft, setAutoDraft] = useState<CallPutAutoLaunchConfig>(
    DEFAULT_CALL_PUT_AUTO_LAUNCH_CONFIG
  );
  const [hasLoadedAutoDraft, setHasLoadedAutoDraft] = useState(false);
  const [isSavingAutoLaunch, setIsSavingAutoLaunch] = useState(false);
  const [isTogglingAutoLaunch, setIsTogglingAutoLaunch] = useState(false);
  const [triggeringSlotId, setTriggeringSlotId] = useState<string | null>(null);
  const [showAutoSettings, setShowAutoSettings] = useState(true);
  // Raw string drafts for slot numeric inputs so users can fully clear digits on backspace before typing a new number
  const [slotNumDrafts, setSlotNumDrafts] = useState<Record<string, string>>({});

  // Free Pool Auto-Launch Engine State (Admin ON/OFF Back-to-Back Free Promo Pools)
  const [freeAutoConfig, setFreeAutoConfig] = useState<FreePoolAutoLaunchConfig>(
    DEFAULT_FREE_POOL_AUTO_LAUNCH_CONFIG
  );
  const [freeAutoDraft, setFreeAutoDraft] = useState<FreePoolAutoLaunchConfig>(
    DEFAULT_FREE_POOL_AUTO_LAUNCH_CONFIG
  );
  const [hasLoadedFreeAutoDraft, setHasLoadedFreeAutoDraft] = useState(false);
  const [isSavingFreeAuto, setIsSavingFreeAuto] = useState(false);
  const [isTogglingFreeAuto, setIsTogglingFreeAuto] = useState(false);
  const [isTriggeringFreeAuto, setIsTriggeringFreeAuto] = useState(false);
  const [showFreeAutoSettings, setShowFreeAutoSettings] = useState(false);
  const [freeNumDrafts, setFreeNumDrafts] = useState<Record<string, string>>({});

  // Per-pool live commission override map (poolId -> string input)
  const [poolCommOverrides, setPoolCommOverrides] = useState<Record<string, string>>({});
  const [savingPoolCommId, setSavingPoolCommId] = useState<string | null>(null);

  // Expandable transparent breakdown row for settled CALL/PUT pools in history table
  const [expandedBreakdownPoolId, setExpandedBreakdownPoolId] = useState<string | null>(null);

  // Pool Type selection (Standard vs CALL/PUT Battle vs Free Pool)
  const [poolMode, setPoolMode] = useState<"standard" | "call_put" | "free">("standard");

  // Form State
  const [selectedPairObj, setSelectedPairObj] = useState(POPULAR_TRADING_PAIRS[0]);
  const [customPair, setCustomPair] = useState("");
  const [isCustom, setIsCustom] = useState(false);
  const [targetAmount, setTargetAmount] = useState<number | string>(5000);
  const [minContribution, setMinContribution] = useState<number | string>(50);
  const [maxParticipants, setMaxParticipants] = useState<number | string>(50);
  const [expectedReturn, setExpectedReturn] = useState<number | string>(15);
  const [poolCommissionRate, setPoolCommissionRate] = useState<number | string>(
    DEFAULT_POOL_COMMISSION_RATE
  );
  const [freeRewardAmount, setFreeRewardAmount] = useState<number | string>(10);
  const [durationSeconds, setDurationSeconds] = useState<number | string>(300); // Funding window (default 5m)
  const [tradeDurationSeconds, setTradeDurationSeconds] = useState<PoolTradeDuration>(60); // Live trade expiry: 30s, 1m, 3m, 5m
  const [tradeType, setTradeType] = useState<TradeType>("CALL");
  const [riskLevel, setRiskLevel] = useState<RiskLevel>("MEDIUM");
  const [isCreatingPool, setIsCreatingPool] = useState(false);

  // Pool List Filter and Search
  const [listFilter, setListFilter] = useState<"ALL" | "ACTIVE" | "CALL_PUT" | "FREE" | "SETTLED" | "REFUNDED">("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  // Edit pool state
  const [editingPoolId, setEditingPoolId] = useState<string | null>(null);
  const [editReturnVal, setEditReturnVal] = useState<number>(0);

  // Settlement loading state per pool
  const [settlingPoolId, setSettlingPoolId] = useState<string | null>(null);

  // Subscribe to global pool commission config in Firestore
  useEffect(() => {
    const unsub = subscribePoolCommissionConfig((cfg) => {
      setCommissionConfig(cfg);
      setGlobalCommissionInput(String(cfg.defaultCommissionRate));
      setPoolCommissionRate(cfg.defaultCommissionRate);
      setPlatformNameInput(cfg.platformCounterpartyName || "Platform Auto-Match");
      setPlatformBadgeInput(
        typeof cfg.platformCounterpartyBadge === "string" ? cfg.platformCounterpartyBadge : "Platform"
      );
    });
    return () => unsub();
  }, []);

  // Subscribe to CALL/PUT Multi-Slot Auto-Launch config in Firestore
  useEffect(() => {
    const unsub = subscribeCallPutAutoLaunchConfig((cfg) => {
      setAutoLaunchConfig(cfg);
      setAutoDraft((prev) => {
        if (!hasLoadedAutoDraft) {
          return cfg;
        }
        // Merge live server counters/timestamps per slot without overwriting unsaved admin form edits
        const liveSlotMap = new Map<string, CallPutAutoLaunchSlot>(
          (cfg.slots || []).map((s) => [s.id, s])
        );
        const mergedSlots = (prev.slots || []).map((slot) => {
          const live = liveSlotMap.get(slot.id);
          if (!live) return slot;
          return {
            ...slot,
            roundCounter: live.roundCounter,
            lastLaunchedPoolId: live.lastLaunchedPoolId,
            lastLaunchedAt: live.lastLaunchedAt
          };
        });
        return {
          ...prev,
          enabled: cfg.enabled,
          slots: mergedSlots.length > 0 ? mergedSlots : cfg.slots,
          roundCounter: cfg.roundCounter,
          lastLaunchedPoolId: cfg.lastLaunchedPoolId,
          lastLaunchedAt: cfg.lastLaunchedAt,
          updatedAt: cfg.updatedAt,
          updatedBy: cfg.updatedBy
        };
      });
      setHasLoadedAutoDraft(true);
    });
    return () => unsub();
  }, [hasLoadedAutoDraft]);

  // Subscribe to Free Pool Auto-Launch config in Firestore
  useEffect(() => {
    const unsub = subscribeFreePoolAutoLaunchConfig((cfg) => {
      setFreeAutoConfig(cfg);
      setFreeAutoDraft((prev) => {
        if (!hasLoadedFreeAutoDraft) {
          return cfg;
        }
        return {
          ...prev,
          enabled: cfg.enabled,
          roundCounter: cfg.roundCounter,
          lastLaunchedPoolId: cfg.lastLaunchedPoolId,
          lastLaunchedAt: cfg.lastLaunchedAt,
          updatedAt: cfg.updatedAt,
          updatedBy: cfg.updatedBy
        };
      });
      setHasLoadedFreeAutoDraft(true);
    });
    return () => unsub();
  }, [hasLoadedFreeAutoDraft]);

  // Active & Waiting Pools
  const activePools = allPools.filter((p) => p.status === "WAITING" || p.status === "ACTIVE");

  const getEffectivePoolCommission = (pool: TradePool): number => {
    const rawOverride = poolCommOverrides[pool.id];
    if (rawOverride !== undefined && rawOverride.trim() !== "") {
      const parsed = Number(rawOverride);
      if (Number.isFinite(parsed)) {
        return normalizeCommissionRate(parsed);
      }
    }
    return normalizeCommissionRate(
      pool.commissionRate ?? commissionConfig.defaultCommissionRate
    );
  };

  const handleSaveGlobalCommission = async () => {
    const parsed = Number(globalCommissionInput);
    if (!Number.isFinite(parsed) || parsed < MIN_POOL_COMMISSION_RATE || parsed > MAX_POOL_COMMISSION_RATE) {
      onTriggerNotification?.(
        `Commission must be between ${MIN_POOL_COMMISSION_RATE}% and ${MAX_POOL_COMMISSION_RATE}%`,
        "error"
      );
      return;
    }
    try {
      setIsSavingGlobalComm(true);
      const saved = await savePoolCommissionConfig(parsed, adminEmail);
      setCommissionConfig(saved);
      setGlobalCommissionInput(String(saved.defaultCommissionRate));
      setPoolCommissionRate(saved.defaultCommissionRate);
      onTriggerNotification?.(
        `Default platform commission updated to ${saved.defaultCommissionRate}% (${Math.round((100 - saved.defaultCommissionRate) * 100) / 100}% to winners).`,
        "success"
      );
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to save commission setting", "error");
    } finally {
      setIsSavingGlobalComm(false);
    }
  };

  const handleTogglePlatformCounterparty = async () => {
    const nextEnabled = !commissionConfig.platformCounterpartyEnabled;
    try {
      setIsTogglingPlatformCounterparty(true);
      const saved = await savePlatformCounterpartySetting(nextEnabled, adminEmail);
      setCommissionConfig(saved);
      onTriggerNotification?.(
        nextEnabled
          ? "Platform Auto-Match ON: 1st user join hone par opposite side me 1 Platform trade lagegi, aur real opposite user aate hi hat jayegi."
          : "Platform Auto-Match OFF: Ab CALL/PUT pools sirf real users ke beech match honge.",
        nextEnabled ? "success" : "info"
      );
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to update Platform Auto-Match setting", "error");
    } finally {
      setIsTogglingPlatformCounterparty(false);
    }
  };

  const handleSavePlatformProfile = async () => {
    try {
      setIsSavingPlatformProfile(true);
      const saved = await savePlatformCounterpartyProfile(
        platformNameInput,
        platformBadgeInput,
        adminEmail
      );
      setCommissionConfig(saved);
      setPlatformNameInput(saved.platformCounterpartyName || "Platform Auto-Match");
      setPlatformBadgeInput(
        typeof saved.platformCounterpartyBadge === "string" ? saved.platformCounterpartyBadge : "Platform"
      );
      onTriggerNotification?.(
        `Platform Auto-Match identity updated: "${saved.platformCounterpartyName}"${saved.platformCounterpartyBadge ? ` [${saved.platformCounterpartyBadge}]` : " (No Badge)"}.`,
        "success"
      );
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to update Platform Auto-Match name", "error");
    } finally {
      setIsSavingPlatformProfile(false);
    }
  };

  const handleSavePerPoolCommission = async (pool: TradePool) => {
    const effective = getEffectivePoolCommission(pool);
    try {
      setSavingPoolCommId(pool.id);
      await updatePoolCommissionRate(pool.id, effective);
      setPoolCommOverrides((prev) => ({ ...prev, [pool.id]: String(effective) }));
      onTriggerNotification?.(
        `Updated commission for ${pool.assetPair || pool.id} to ${effective}% (${Math.round((100 - effective) * 100) / 100}% to winners).`,
        "success"
      );
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to update pool commission", "error");
    } finally {
      setSavingPoolCommId(null);
    }
  };

  const handleAddAutoSlot = (presetFee: number = 100) => {
    if ((autoDraft.slots || []).length >= 12) {
      onTriggerNotification?.("Maximum 12 simultaneous auto-launch slots allowed.", "error");
      return;
    }
    const safeFee = Math.max(1, Math.round(presetFee));
    const newSlot: CallPutAutoLaunchSlot = {
      ...DEFAULT_CALL_PUT_AUTO_LAUNCH_SLOT,
      id: `slot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `₹${safeFee} Fixed Pool`,
      enabled: true,
      fixedEntryAmount: safeFee,
      commissionRate: commissionConfig.defaultCommissionRate ?? DEFAULT_POOL_COMMISSION_RATE,
      rotationPairs: DEFAULT_AUTO_LAUNCH_ROTATION_PAIRS,
      roundCounter: 0
    };
    setAutoDraft((prev) => ({
      ...prev,
      slots: [...(prev.slots || []), newSlot]
    }));
  };

  const handleUpdateAutoSlot = (
    slotId: string,
    patch: Partial<CallPutAutoLaunchSlot>
  ) => {
    setAutoDraft((prev) => ({
      ...prev,
      slots: (prev.slots || []).map((s) => (s.id === slotId ? { ...s, ...patch } : s))
    }));
  };

  type SlotNumericField =
    | "fixedEntryAmount"
    | "fundingDurationSeconds"
    | "maxParticipants"
    | "commissionRate"
    | "delayBetweenPoolsSeconds";

  const getSlotNumInputVal = (slot: CallPutAutoLaunchSlot, field: SlotNumericField): string => {
    const key = `${slot.id}:${field}`;
    return key in slotNumDrafts ? slotNumDrafts[key] : String(slot[field]);
  };

  const handleSlotNumChange = (
    slotId: string,
    field: SlotNumericField,
    raw: string,
    allowDecimal: boolean = false
  ) => {
    const cleaned = allowDecimal
      ? raw.replace(/[^0-9.]/g, "")
      : raw.replace(/[^0-9]/g, "");
    const key = `${slotId}:${field}`;
    setSlotNumDrafts((prev) => ({ ...prev, [key]: cleaned }));
    if (cleaned !== "" && cleaned !== ".") {
      const parsed = Number(cleaned);
      if (Number.isFinite(parsed)) {
        handleUpdateAutoSlot(slotId, { [field]: parsed } as Partial<CallPutAutoLaunchSlot>);
      }
    }
  };

  const handleSlotNumBlur = (
    slot: CallPutAutoLaunchSlot,
    field: SlotNumericField,
    min: number,
    max: number,
    fallback: number
  ) => {
    const key = `${slot.id}:${field}`;
    const raw = key in slotNumDrafts ? slotNumDrafts[key] : String(slot[field]);
    const parsed = Number(raw);
    const clamped =
      raw.trim() === "" || !Number.isFinite(parsed)
        ? fallback
        : Math.min(max, Math.max(min, parsed));
    handleUpdateAutoSlot(slot.id, { [field]: clamped } as Partial<CallPutAutoLaunchSlot>);
    setSlotNumDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const setSlotNumPreset = (slotId: string, field: SlotNumericField, value: number) => {
    const key = `${slotId}:${field}`;
    setSlotNumDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    handleUpdateAutoSlot(slotId, { [field]: value } as Partial<CallPutAutoLaunchSlot>);
  };

  const handleRemoveAutoSlot = (slotId: string) => {
    setAutoDraft((prev) => {
      const remaining = (prev.slots || []).filter((s) => s.id !== slotId);
      if (remaining.length === 0) return prev;
      return { ...prev, slots: remaining };
    });
  };

  const handleToggleSingleSlotEnabled = async (slotId: string) => {
    const nextSlots = (autoDraft.slots || []).map((s) =>
      s.id === slotId ? { ...s, enabled: !s.enabled } : s
    );
    const toggledSlot = nextSlots.find((s) => s.id === slotId);
    setAutoDraft((prev) => ({ ...prev, slots: nextSlots }));
    try {
      setIsSavingAutoLaunch(true);
      const saved = await saveCallPutAutoLaunchConfig(
        { ...autoDraft, slots: nextSlots, enabled: autoLaunchConfig.enabled },
        adminEmail
      );
      setAutoLaunchConfig(saved);
      setAutoDraft(saved);
      if (toggledSlot) {
        onTriggerNotification?.(
          `${toggledSlot.name} (Fixed ₹${toggledSlot.fixedEntryAmount}) ${toggledSlot.enabled ? "ENABLED" : "PAUSED"}.`,
          toggledSlot.enabled ? "success" : "info"
        );
      }
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to update slot status", "error");
    } finally {
      setIsSavingAutoLaunch(false);
    }
  };

  const handleToggleAutoLaunch = async () => {
    const nextEnabled = !autoLaunchConfig.enabled;
    try {
      setIsTogglingAutoLaunch(true);
      const saved = await saveCallPutAutoLaunchConfig(
        { ...autoDraft, enabled: nextEnabled },
        adminEmail
      );
      setAutoLaunchConfig(saved);
      setAutoDraft(saved);
      const activeCount = (saved.slots || []).filter((s) => s.enabled).length;
      onTriggerNotification?.(
        nextEnabled
          ? `Multi-Slot CALL/PUT Auto-Launch ENABLED (${activeCount} active fixed-entry channel${activeCount === 1 ? "" : "s"})!`
          : `CALL/PUT Pool Auto-Launch PAUSED. Running pools will still settle normally.`,
        nextEnabled ? "success" : "info"
      );
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to toggle CALL/PUT Auto-Launch", "error");
    } finally {
      setIsTogglingAutoLaunch(false);
    }
  };

  const handleSaveAutoLaunchSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSavingAutoLaunch(true);
      const saved = await saveCallPutAutoLaunchConfig(
        {
          ...autoDraft,
          enabled: autoLaunchConfig.enabled
        },
        adminEmail
      );
      setAutoLaunchConfig(saved);
      setAutoDraft(saved);
      const activeCount = (saved.slots || []).filter((s) => s.enabled).length;
      onTriggerNotification?.(
        `Saved ${saved.slots.length} Fixed-Entry CALL/PUT Auto-Launch slot${saved.slots.length === 1 ? "" : "s"} (${activeCount} active).`,
        "success"
      );
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to save Auto-Launch settings", "error");
    } finally {
      setIsSavingAutoLaunch(false);
    }
  };

  const handleTriggerAutoSlotNow = async (slotId?: string) => {
    if (!autoLaunchConfig.enabled) {
      onTriggerNotification?.("Turn ON Master Auto-Launch first to spawn rounds.", "error");
      return;
    }
    try {
      setTriggeringSlotId(slotId || "__ALL__");
      // Save latest draft first so newly added/edited slots exist on server before spawning
      const saved = await saveCallPutAutoLaunchConfig(
        { ...autoDraft, enabled: autoLaunchConfig.enabled },
        adminEmail
      );
      setAutoLaunchConfig(saved);
      setAutoDraft(saved);
      const res = await triggerServerCallPutAutoLaunchSync(true, slotId);
      if (res.launched) {
        onTriggerNotification?.(`Auto-Launch spawned new Fixed-Entry CALL/PUT pool (${res.poolId})!`, "success");
      } else {
        onTriggerNotification?.(
          res.reason === "MAX_WAITING_REACHED"
            ? "Already 3 waiting pools open for this slot. Let one start before spawning more."
            : "This slot already has an open/active pool or was just launched.",
          "info"
        );
      }
    } catch {
      onTriggerNotification?.("Could not trigger next auto-launch pool.", "error");
    } finally {
      setTriggeringSlotId(null);
    }
  };

  const handleCreatePool = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalPair = isCustom ? customPair.trim().toUpperCase() : selectedPairObj.pair;
    const finalSymbol = isCustom ? customPair.trim().toUpperCase() : selectedPairObj.symbol;
    if (!finalPair) {
      onTriggerNotification?.("Please specify a valid trading pair", "error");
      return;
    }

    const isFree = poolMode === "free";
    const isCallPut = poolMode === "call_put";
    const safeMaxParts = Math.max(2, Number(maxParticipants || 50));
    const fixedEntryVal = isFree ? 0 : Math.max(1, Number(minContribution || 50));
    const finalTarget = isFree
      ? 0
      : isCallPut
      ? fixedEntryVal * safeMaxParts
      : Number(targetAmount);
    const finalMinContrib = isFree ? 0 : fixedEntryVal;
    const finalReward = isFree ? Number(freeRewardAmount || 10) : 0;
    const finalRisk = isFree ? "NO_RISK" : riskLevel;
    const safeComm = isCallPut
      ? normalizeCommissionRate(
          poolCommissionRate === "" ? commissionConfig.defaultCommissionRate : Number(poolCommissionRate)
        )
      : undefined;
    const finalExpectedReturn = isCallPut
      ? Math.round((100 - (safeComm ?? DEFAULT_POOL_COMMISSION_RATE)) * 100) / 100
      : Number(expectedReturn);

    try {
      setIsCreatingPool(true);
      await createNewTradePool(
        finalTarget,
        finalMinContrib,
        safeMaxParts,
        Number(durationSeconds),
        isCallPut ? "CALL" : tradeType,
        finalExpectedReturn,
        isFree,
        finalReward,
        finalPair,
        finalSymbol,
        undefined,
        tradeDurationSeconds === 30 ? "30S" : tradeDurationSeconds === 180 ? "3M" : tradeDurationSeconds === 300 ? "5M" : "1M",
        finalRisk,
        isCallPut,
        safeComm,
        tradeDurationSeconds
      );
      onTriggerNotification?.(
        isCallPut
          ? `⚔️ CALL/PUT Pool for ${finalPair} launched (Fixed Entry ₹${fixedEntryVal} • ${safeComm}% commission / ${finalExpectedReturn}% to winners)!`
          : isFree
          ? `🎁 Sponsored Free Pool for ${finalPair} launched successfully!`
          : `✅ Trade Pool for ${finalPair} created successfully!`,
        "success"
      );
      setCustomPair("");
      setIsCustom(false);
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to create trade pool", "error");
    } finally {
      setIsCreatingPool(false);
    }
  };

  const handleCompleteTrade = async (poolId: string, outcome: "win" | "loss") => {
    const targetPool = allPools.find((p) => p.id === poolId);
    try {
      setSettlingPoolId(poolId);
      const returnPct = outcome === "win"
        ? (targetPool?.expectedReturn || 15)
        : -(targetPool?.expectedReturn || 100);
      await completeActiveTrade(poolId, returnPct);
      onTriggerNotification?.(
        `Pool ${targetPool?.assetPair || poolId} settled as ${outcome.toUpperCase()}!`,
        "success"
      );
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to complete trade", "error");
    } finally {
      setSettlingPoolId(null);
    }
  };

  const handleSettleCallPut = async (pool: TradePool, winningSide: TradeType) => {
    const effectiveComm = getEffectivePoolCommission(pool);
    try {
      setSettlingPoolId(pool.id);
      const summary = await settleCallPutTradePool(pool.id, winningSide, effectiveComm);
      if (summary.isNoOpponentRefund) {
        onTriggerNotification?.(
          `${pool.assetPair || pool.id}: One-sided pool — 100% principal refunded to participants (₹0 commission).`,
          "info"
        );
      } else {
        onTriggerNotification?.(
          `${pool.assetPair || pool.id} settled: ${winningSide} WINS! Collected ₹${summary.totalLosingPool.toFixed(2)} → Distributed ₹${summary.totalDistributedProfit.toFixed(2)} (${summary.distributionRate}%) + Commission ₹${summary.platformCommission.toFixed(2)} (${summary.commissionRate}%).`,
          "success"
        );
      }
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to settle CALL/PUT pool", "error");
    } finally {
      setSettlingPoolId(null);
    }
  };

  const handleRefund = async (poolId: string) => {
    const targetPool = allPools.find((p) => p.id === poolId);
    if (!window.confirm(`Are you sure you want to refund ${targetPool?.assetPair || "this pool"}? All participant stakes will be returned.`)) return;
    try {
      setSettlingPoolId(poolId);
      await refundTradePool(poolId, true);
      onTriggerNotification?.("Pool refunded to all participants successfully", "info");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to refund pool", "error");
    } finally {
      setSettlingPoolId(null);
    }
  };

  const handleDeletePool = async (poolId: string) => {
    const targetPool = allPools.find((p) => p.id === poolId);
    if (!window.confirm(`Permanently delete trade pool ${targetPool?.assetPair || poolId}? This action cannot be undone.`)) return;
    try {
      await deleteTradePoolPermanently(poolId);
      onTriggerNotification?.("Trade pool deleted permanently", "info");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to delete pool", "error");
    }
  };

  const handleSaveEdit = async (poolId: string) => {
    const targetPool = allPools.find((p) => p.id === poolId);
    try {
      if (targetPool?.isCallPutPool) {
        await updatePoolCommissionRate(poolId, editReturnVal);
        onTriggerNotification?.("Pool commission rate updated successfully", "success");
      } else {
        await updatePoolExpectedReturn(poolId, editReturnVal);
        onTriggerNotification?.("Pool expected return updated successfully", "success");
      }
      setEditingPoolId(null);
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to update pool", "error");
    }
  };

  // Filtered pools for table
  const filteredPoolsList = allPools.filter((p) => {
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchPair = (p.assetPair || "").toLowerCase().includes(q);
      const matchSymbol = (p.tradingSymbol || "").toLowerCase().includes(q);
      const matchId = (p.id || "").toLowerCase().includes(q);
      if (!matchPair && !matchSymbol && !matchId) return false;
    }

    if (listFilter === "ACTIVE") return p.status === "WAITING" || p.status === "ACTIVE";
    if (listFilter === "CALL_PUT") return !!p.isCallPutPool;
    if (listFilter === "FREE") return !!p.isFreePool;
    if (listFilter === "SETTLED") return p.status === "COMPLETED";
    if (listFilter === "REFUNDED") return p.status === "REFUNDED";
    return true;
  });

  const previewGlobalRate = normalizeCommissionRate(
    globalCommissionInput.trim() === "" ? commissionConfig.defaultCommissionRate : Number(globalCommissionInput)
  );
  const previewGlobalDist = Math.round((100 - previewGlobalRate) * 100) / 100;

  const formCommRate = normalizeCommissionRate(
    poolCommissionRate === "" ? commissionConfig.defaultCommissionRate : Number(poolCommissionRate)
  );
  const formDistRate = Math.round((100 - formCommRate) * 100) / 100;

  return (
    <div className="space-y-6">
      {/* 0. ADMIN PLATFORM COMMISSION CONTROL (CALL/PUT WINNER-LOSER POOLS) */}
      <div className="bg-white dark:bg-slate-900 border border-violet-200 dark:border-violet-900/60 rounded-3xl p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-3 bg-violet-50 dark:bg-violet-950/60 text-violet-600 dark:text-violet-400 rounded-2xl shrink-0">
              <Percent className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2 flex-wrap">
                CALL/PUT Pool Commission Control
                <span className="px-2.5 py-0.5 bg-violet-100 dark:bg-violet-900/50 text-violet-700 dark:text-violet-300 rounded-full text-[11px] font-black">
                  Default: {commissionConfig.defaultCommissionRate}% Fee / {Math.round((100 - commissionConfig.defaultCommissionRate) * 100) / 100}% Winners
                </span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Losing side losses are collected 100%. Platform deducts commission and distributes the rest proportionally to winning users (total distribution never exceeds collected losses).
              </p>
              {commissionConfig.updatedAt && (
                <p className="text-[11px] text-slate-400 mt-1">
                  Last updated {new Date(commissionConfig.updatedAt).toLocaleString()} by {commissionConfig.updatedBy || "Admin"}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-3">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Default Commission ({MIN_POOL_COMMISSION_RATE}% - {MAX_POOL_COMMISSION_RATE}%)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  step="0.5"
                  min={MIN_POOL_COMMISSION_RATE}
                  max={MAX_POOL_COMMISSION_RATE}
                  value={globalCommissionInput}
                  onChange={(e) => setGlobalCommissionInput(e.target.value)}
                  className="w-20 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-2.5 py-1.5 text-sm font-black text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
                />
                <span className="text-xs font-bold text-slate-500">%</span>
                <div className="flex items-center gap-1 ml-1">
                  {[0, 2, 5, 10, 15].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setGlobalCommissionInput(String(preset))}
                      className={`px-2 py-1 text-[10px] font-bold rounded-lg cursor-pointer transition-colors ${
                        Number(globalCommissionInput) === preset
                          ? "bg-violet-600 text-white"
                          : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700 hover:border-violet-400"
                      }`}
                    >
                      {preset}%
                    </button>
                  ))}
                </div>
              </div>
              <div className="text-[10px] font-semibold text-slate-500 mt-1.5 flex items-center gap-2">
                <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                  Winners: {previewGlobalDist}%
                </span>
                <span>•</span>
                <span className="text-amber-600 dark:text-amber-400 font-bold">
                  Platform: {previewGlobalRate}%
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={isSavingGlobalComm}
              onClick={handleSaveGlobalCommission}
              className="px-4 py-2.5 bg-violet-600 hover:bg-violet-500 active:bg-violet-700 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-all disabled:opacity-50 shrink-0"
            >
              <Save className="h-3.5 w-3.5" />
              {isSavingGlobalComm ? "Saving..." : "Save Default"}
            </button>
          </div>
        </div>

        {/* Platform Auto-Match Counterparty Toggle & Identity (Admin Controlled) */}
        <div
          className={`mt-4 pt-4 border-t border-slate-200/80 dark:border-slate-800 flex flex-col gap-3 rounded-2xl p-3.5 border transition-colors ${
            commissionConfig.platformCounterpartyEnabled
              ? "bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/70"
              : "bg-slate-50/80 dark:bg-slate-800/40 border-slate-200/80 dark:border-slate-700/70"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`p-2.5 rounded-xl shrink-0 ${
                  commissionConfig.platformCounterpartyEnabled
                    ? "bg-emerald-100 dark:bg-emerald-900/50 text-emerald-600 dark:text-emerald-400"
                    : "bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400"
                }`}
              >
                <Scale className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                    Platform Auto-Match (Opposite Trade)
                  </h4>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                      commissionConfig.platformCounterpartyEnabled
                        ? "bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300"
                        : "bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    {commissionConfig.platformCounterpartyEnabled ? "ON • Active" : "OFF • Disabled"}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                  When ON, if the first user joins a CALL/PUT pool, the platform automatically places 1 Fixed-Entry trade on the opposite side. As soon as a real user joins the opposite side, the platform trade is automatically removed.
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={isTogglingPlatformCounterparty}
              onClick={handleTogglePlatformCounterparty}
              className={`px-4 py-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-all disabled:opacity-50 shrink-0 ${
                commissionConfig.platformCounterpartyEnabled
                  ? "bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white"
                  : "bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white"
              }`}
            >
              {commissionConfig.platformCounterpartyEnabled ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  {isTogglingPlatformCounterparty ? "Updating..." : "Turn OFF"}
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  {isTogglingPlatformCounterparty ? "Updating..." : "Turn ON"}
                </>
              )}
            </button>
          </div>

          {/* Admin Editable Display Name & Badge Label for Platform Auto-Match */}
          <div className="pt-3 border-t border-slate-200/70 dark:border-slate-700/60 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
            <div className="sm:col-span-5">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Display Name (e.g. Platform Auto-Match)
              </label>
              <input
                type="text"
                maxLength={40}
                value={platformNameInput}
                onChange={(e) => setPlatformNameInput(e.target.value)}
                placeholder="Platform Auto-Match"
                className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
              />
            </div>

            <div className="sm:col-span-4">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Badge Label (Empty = Hide)
              </label>
              <input
                type="text"
                maxLength={20}
                value={platformBadgeInput}
                onChange={(e) => setPlatformBadgeInput(e.target.value)}
                placeholder="Platform (or leave blank)"
                className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
              />
            </div>

            <div className="sm:col-span-3">
              <button
                type="button"
                disabled={isSavingPlatformProfile}
                onClick={handleSavePlatformProfile}
                className="w-full px-3.5 py-2 bg-violet-600 hover:bg-violet-500 active:bg-violet-700 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-all disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {isSavingPlatformProfile ? "Saving..." : "Save Name"}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 0B. MULTI-SLOT FIXED-ENTRY CALL/PUT POOL AUTO-LAUNCH ENGINE */}
      <div className={`bg-white dark:bg-slate-900 border rounded-3xl p-5 sm:p-6 shadow-sm transition-colors ${
        autoLaunchConfig.enabled
          ? "border-emerald-300 dark:border-emerald-800/80"
          : "border-slate-200 dark:border-slate-800"
      }`}>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className={`p-3 rounded-2xl shrink-0 ${
              autoLaunchConfig.enabled
                ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400"
                : "bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400"
            }`}>
              <Repeat className={`h-5 w-5 ${autoLaunchConfig.enabled ? "animate-pulse" : ""}`} />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2 flex-wrap">
                CALL/PUT Multi-Slot Auto-Launch
                <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-black inline-flex items-center gap-1.5 ${
                  autoLaunchConfig.enabled
                    ? "bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                }`}>
                  <span className={`h-2 w-2 rounded-full ${autoLaunchConfig.enabled ? "bg-emerald-500 animate-pulse" : "bg-slate-400"}`} />
                  {autoLaunchConfig.enabled
                    ? `ON • ${(autoLaunchConfig.slots || []).filter((s) => s.enabled).length}/${(autoLaunchConfig.slots || []).length} Slots Active`
                    : "AUTO-LAUNCH OFF"}
                </span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Run multiple independent Fixed-Entry CALL/PUT pools simultaneously (e.g. ₹50, ₹100, ₹500). Each slot launches its next round automatically 24/7 on the server.
              </p>
              {autoLaunchConfig.lastLaunchedAt && (
                <p className="text-[11px] text-slate-400 mt-1 flex items-center gap-1.5 flex-wrap">
                  <Clock className="h-3 w-3 shrink-0" />
                  <span>
                    Last auto-launched: {new Date(autoLaunchConfig.lastLaunchedAt).toLocaleTimeString()} ({autoLaunchConfig.lastLaunchedPoolId})
                  </span>
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              disabled={isTogglingAutoLaunch}
              onClick={handleToggleAutoLaunch}
              className={`px-4 py-2.5 text-xs font-extrabold rounded-xl flex items-center gap-1.5 shadow-sm cursor-pointer transition-all disabled:opacity-50 ${
                autoLaunchConfig.enabled
                  ? "bg-rose-600 hover:bg-rose-500 text-white"
                  : "bg-emerald-600 hover:bg-emerald-500 text-white"
              }`}
            >
              {autoLaunchConfig.enabled ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  {isTogglingAutoLaunch ? "Updating..." : "Turn OFF All"}
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  {isTogglingAutoLaunch ? "Starting..." : "Turn ON Auto-Launch"}
                </>
              )}
            </button>

            {autoLaunchConfig.enabled && (
              <button
                type="button"
                disabled={triggeringSlotId !== null}
                onClick={() => handleTriggerAutoSlotNow(undefined)}
                className="px-3.5 py-2.5 bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-xs cursor-pointer transition-all disabled:opacity-50"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                {triggeringSlotId === "__ALL__" ? "Launching..." : "Sync All Slots"}
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowAutoSettings((v) => !v)}
              className="px-3 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold rounded-xl flex items-center gap-1 cursor-pointer"
            >
              {showAutoSettings ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              Slots ({(autoDraft.slots || []).length})
            </button>
          </div>
        </div>

        {showAutoSettings && (
          <form onSubmit={handleSaveAutoLaunchSettings} className="mt-5 pt-5 border-t border-slate-100 dark:border-slate-800 space-y-4">
            {/* Add New Fixed-Entry Auto-Launch Slot Toolbar */}
            <div className="flex items-center justify-between gap-2 flex-wrap bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl px-3.5 py-2.5">
              <span className="text-[11px] font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wider">
                Add Fixed-Entry Auto-Launch Channel:
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {[50, 100, 250, 500, 1000].map((fee) => (
                  <button
                    key={fee}
                    type="button"
                    disabled={(autoDraft.slots || []).length >= 12}
                    onClick={() => handleAddAutoSlot(fee)}
                    className="px-2.5 py-1.5 bg-white dark:bg-slate-900 hover:bg-violet-50 dark:hover:bg-violet-950/60 text-violet-700 dark:text-violet-300 border border-violet-300/70 dark:border-violet-800 rounded-xl text-[11px] font-black font-mono cursor-pointer transition-all disabled:opacity-40 flex items-center gap-1"
                  >
                    <PlusCircle className="h-3 w-3" />
                    ₹{fee} Slot
                  </button>
                ))}
              </div>
            </div>

            {/* Individual Auto-Launch Slot Cards */}
            <div className="space-y-4">
              {(autoDraft.slots || []).map((slot, idx) => {
                const slotDistRate = Math.round((100 - normalizeCommissionRate(slot.commissionRate)) * 100) / 100;
                const slotMaxPool = Math.max(1, slot.fixedEntryAmount) * Math.max(2, slot.maxParticipants);
                return (
                  <div
                    key={slot.id}
                    className={`rounded-2xl border p-4 transition-colors ${
                      slot.enabled
                        ? "bg-slate-50/70 dark:bg-slate-950/50 border-violet-200 dark:border-violet-900/60"
                        : "bg-slate-100/50 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800 opacity-80"
                    }`}
                  >
                    {/* Slot Header */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 mb-3 border-b border-slate-200/70 dark:border-slate-800">
                      <div className="flex items-center gap-2 flex-wrap flex-1 min-w-0">
                        <span className="px-2 py-0.5 bg-violet-600 text-white text-[10px] font-black rounded-md font-mono shrink-0">
                          #{idx + 1}
                        </span>
                        <input
                          type="text"
                          value={slot.name}
                          onChange={(e) => handleUpdateAutoSlot(slot.id, { name: e.target.value })}
                          placeholder={`₹${slot.fixedEntryAmount} Fixed Pool`}
                          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1 text-xs font-extrabold text-slate-900 dark:text-slate-100 w-44 sm:w-52"
                        />
                        <span className="px-2 py-0.5 bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 rounded-lg text-[10px] font-black font-mono shrink-0">
                          FIXED ₹{slot.fixedEntryAmount}
                        </span>
                        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          Round #{slot.roundCounter || 0}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                        <button
                          type="button"
                          disabled={isSavingAutoLaunch}
                          onClick={() => handleToggleSingleSlotEnabled(slot.id)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold cursor-pointer transition-all flex items-center gap-1 ${
                            slot.enabled
                              ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                              : "bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-300"
                          }`}
                        >
                          {slot.enabled ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                          {slot.enabled ? "Slot ON" : "Slot OFF"}
                        </button>

                        {autoLaunchConfig.enabled && slot.enabled && (
                          <button
                            type="button"
                            disabled={triggeringSlotId !== null}
                            onClick={() => handleTriggerAutoSlotNow(slot.id)}
                            className="px-2.5 py-1.5 bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-bold rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            {triggeringSlotId === slot.id ? "Launching..." : "Launch Now"}
                          </button>
                        )}

                        {(autoDraft.slots || []).length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveAutoSlot(slot.id)}
                            title="Delete this slot"
                            className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Slot Configuration Fields */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {/* Fixed Entry Fee */}
                      <div>
                        <label className="block text-[11px] font-bold text-amber-700 dark:text-amber-400 mb-1">
                          Fixed Entry Fee (₹) *
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={getSlotNumInputVal(slot, "fixedEntryAmount")}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) =>
                            handleSlotNumChange(slot.id, "fixedEntryAmount", e.target.value, false)
                          }
                          onBlur={() =>
                            handleSlotNumBlur(slot, "fixedEntryAmount", 1, 1000000, 50)
                          }
                          placeholder="Enter amount"
                          className="w-full bg-amber-50/50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl px-3 py-2 text-xs font-black font-mono text-slate-900 dark:text-slate-100"
                        />
                        <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                          {[50, 100, 250, 500, 1000].map((fee) => (
                            <button
                              key={fee}
                              type="button"
                              onClick={() => setSlotNumPreset(slot.id, "fixedEntryAmount", fee)}
                              className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded-md cursor-pointer ${
                                slot.fixedEntryAmount === fee
                                  ? "bg-amber-600 text-white"
                                  : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                              }`}
                            >
                              ₹{fee}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Asset Pair + Rotate */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                            Trading Pair
                          </label>
                          <label className="inline-flex items-center gap-1 text-[10px] font-bold text-violet-600 dark:text-violet-400 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={slot.rotatePairs}
                              onChange={(e) => handleUpdateAutoSlot(slot.id, { rotatePairs: e.target.checked })}
                              className="rounded accent-violet-600 cursor-pointer"
                            />
                            Rotate Pairs
                          </label>
                        </div>
                        <select
                          disabled={slot.rotatePairs}
                          value={slot.assetPair}
                          onChange={(e) => {
                            const found = POPULAR_TRADING_PAIRS.find((p) => p.pair === e.target.value);
                            if (found) {
                              handleUpdateAutoSlot(slot.id, {
                                assetPair: found.pair,
                                tradingSymbol: found.symbol
                              });
                            }
                          }}
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100 disabled:opacity-50"
                        >
                          {POPULAR_TRADING_PAIRS.map((p) => (
                            <option key={p.pair} value={p.pair}>
                              {p.pair}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Joining Window */}
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                          Joining Window (Sec)
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={getSlotNumInputVal(slot, "fundingDurationSeconds")}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) =>
                            handleSlotNumChange(slot.id, "fundingDurationSeconds", e.target.value, false)
                          }
                          onBlur={() =>
                            handleSlotNumBlur(slot, "fundingDurationSeconds", 30, 86400, 60)
                          }
                          placeholder="Seconds"
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-slate-100"
                        />
                        <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                          {[
                            { l: "30s", s: 30 },
                            { l: "1m", s: 60 },
                            { l: "2m", s: 120 },
                            { l: "3m", s: 180 },
                            { l: "5m", s: 300 }
                          ].map((opt) => (
                            <button
                              key={opt.l}
                              type="button"
                              onClick={() => setSlotNumPreset(slot.id, "fundingDurationSeconds", opt.s)}
                              className={`px-1.5 py-0.5 text-[10px] font-bold rounded-md cursor-pointer ${
                                slot.fundingDurationSeconds === opt.s
                                  ? "bg-indigo-600 text-white"
                                  : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                              }`}
                            >
                              {opt.l}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Trade Expiry */}
                      <div>
                        <label className="block text-[11px] font-bold text-indigo-700 dark:text-indigo-400 mb-1">
                          Trade Expiry (After Lock)
                        </label>
                        <div className="grid grid-cols-4 gap-1">
                          {POOL_TRADE_DURATIONS.map((opt) => (
                            <button
                              key={opt.seconds}
                              type="button"
                              onClick={() => handleUpdateAutoSlot(slot.id, { tradeDurationSeconds: opt.seconds })}
                              className={`py-2 rounded-xl text-xs font-black border cursor-pointer ${
                                slot.tradeDurationSeconds === opt.seconds
                                  ? "bg-indigo-600 text-white border-indigo-600"
                                  : "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Launch Trigger Mode */}
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                          Round Timing Mode
                        </label>
                        <select
                          value={slot.launchTrigger}
                          onChange={(e) =>
                            handleUpdateAutoSlot(slot.id, {
                              launchTrigger: e.target.value as CallPutAutoLaunchTrigger
                            })
                          }
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                        >
                          <option value="ON_SETTLE">1-by-1 (After Pool Ends)</option>
                          <option value="ON_LOCK">Zero-Gap (On Funding Lock)</option>
                        </select>
                      </div>

                      {/* Max Participants */}
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                          Max Traders (Cap ₹{slotMaxPool.toLocaleString()})
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={getSlotNumInputVal(slot, "maxParticipants")}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) =>
                            handleSlotNumChange(slot.id, "maxParticipants", e.target.value, false)
                          }
                          onBlur={() =>
                            handleSlotNumBlur(slot, "maxParticipants", 2, 1000, 50)
                          }
                          placeholder="50"
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-slate-100"
                        />
                      </div>

                      {/* Commission Rate */}
                      <div>
                        <label className="block text-[11px] font-bold text-violet-700 dark:text-violet-400 mb-1">
                          Commission % ({slotDistRate}% Winners)
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={getSlotNumInputVal(slot, "commissionRate")}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) =>
                            handleSlotNumChange(slot.id, "commissionRate", e.target.value, true)
                          }
                          onBlur={() =>
                            handleSlotNumBlur(
                              slot,
                              "commissionRate",
                              MIN_POOL_COMMISSION_RATE,
                              MAX_POOL_COMMISSION_RATE,
                              DEFAULT_POOL_COMMISSION_RATE
                            )
                          }
                          placeholder="5"
                          className="w-full bg-violet-50/40 dark:bg-violet-950/30 border border-violet-300 dark:border-violet-800 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-slate-100"
                        />
                      </div>

                      {/* Gap & Risk */}
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                            Gap (Sec)
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={getSlotNumInputVal(slot, "delayBetweenPoolsSeconds")}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) =>
                              handleSlotNumChange(slot.id, "delayBetweenPoolsSeconds", e.target.value, false)
                            }
                            onBlur={() =>
                              handleSlotNumBlur(slot, "delayBetweenPoolsSeconds", 0, 300, 0)
                            }
                            placeholder="0"
                            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-2 text-xs font-bold text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                            Risk
                          </label>
                          <select
                            value={slot.riskLevel}
                            onChange={(e) =>
                              handleUpdateAutoSlot(slot.id, { riskLevel: e.target.value as RiskLevel })
                            }
                            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2 py-2 text-xs text-slate-900 dark:text-slate-100"
                          >
                            <option value="NO_RISK">No Risk</option>
                            <option value="LOW">Low</option>
                            <option value="MEDIUM">Med</option>
                            <option value="HIGH">High</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex-wrap">
              <span className="text-[11px] text-slate-500">
                Every slot enforces its exact Fixed Entry Fee (1 entry per trader) and runs its own independent 24/7 loop on the server.
              </span>
              <button
                type="submit"
                disabled={isSavingAutoLaunch}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {isSavingAutoLaunch ? "Saving..." : `Save All Auto-Launch Slots (${(autoDraft.slots || []).length})`}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* 0C. FREE POOL AUTO-LAUNCH ENGINE (ADMIN ON/OFF) */}
      <div className={`bg-white dark:bg-slate-900 border rounded-3xl p-5 sm:p-6 shadow-sm transition-colors ${
        freeAutoConfig.enabled
          ? "border-emerald-300 dark:border-emerald-800/80"
          : "border-slate-200 dark:border-slate-800"
      }`}>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className={`p-3 rounded-2xl shrink-0 ${
              freeAutoConfig.enabled
                ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400"
                : "bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400"
            }`}>
              <Gift className={`h-5 w-5 ${freeAutoConfig.enabled ? "animate-pulse" : ""}`} />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2 flex-wrap">
                Free Pool Auto-Launch
                <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-black inline-flex items-center gap-1.5 ${
                  freeAutoConfig.enabled
                    ? "bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                }`}>
                  <span className={`h-2 w-2 rounded-full ${freeAutoConfig.enabled ? "bg-emerald-500 animate-pulse" : "bg-slate-400"}`} />
                  {freeAutoConfig.enabled
                    ? `ON • ₹${freeAutoConfig.freeRewardAmount} Prize • Round #${freeAutoConfig.roundCounter || 0}`
                    : "AUTO-LAUNCH OFF"}
                </span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Automatically launch sponsored Free (₹0 entry, NO RISK) pools back-to-back 24/7 on the server with customizable prize reward, pair, and expiry.
              </p>
              {freeAutoConfig.lastLaunchedAt && (
                <p className="text-[11px] text-slate-400 mt-1 flex items-center gap-1.5 flex-wrap">
                  <Clock className="h-3 w-3 shrink-0" />
                  <span>
                    Last auto-launched: {new Date(freeAutoConfig.lastLaunchedAt).toLocaleTimeString()} ({freeAutoConfig.lastLaunchedPoolId})
                  </span>
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              disabled={isTogglingFreeAuto}
              onClick={async () => {
                const nextEnabled = !freeAutoConfig.enabled;
                try {
                  setIsTogglingFreeAuto(true);
                  const saved = await saveFreePoolAutoLaunchConfig(
                    { ...freeAutoDraft, enabled: nextEnabled },
                    adminEmail
                  );
                  setFreeAutoConfig(saved);
                  setFreeAutoDraft(saved);
                  onTriggerNotification?.(
                    nextEnabled
                      ? `Free Pool Auto-Launch ENABLED (₹${saved.freeRewardAmount} prize per winner)!`
                      : "Free Pool Auto-Launch PAUSED. Active free pool will still settle normally.",
                    nextEnabled ? "success" : "info"
                  );
                } catch (err: any) {
                  onTriggerNotification?.(err.message || "Failed to toggle Free Pool Auto-Launch", "error");
                } finally {
                  setIsTogglingFreeAuto(false);
                }
              }}
              className={`px-4 py-2.5 text-xs font-extrabold rounded-xl flex items-center gap-1.5 shadow-sm cursor-pointer transition-all disabled:opacity-50 ${
                freeAutoConfig.enabled
                  ? "bg-rose-600 hover:bg-rose-500 text-white"
                  : "bg-emerald-600 hover:bg-emerald-500 text-white"
              }`}
            >
              {freeAutoConfig.enabled ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  {isTogglingFreeAuto ? "Updating..." : "Turn OFF"}
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  {isTogglingFreeAuto ? "Starting..." : "Turn ON Auto-Launch"}
                </>
              )}
            </button>

            {freeAutoConfig.enabled && (
              <button
                type="button"
                disabled={isTriggeringFreeAuto}
                onClick={async () => {
                  try {
                    setIsTriggeringFreeAuto(true);
                    const saved = await saveFreePoolAutoLaunchConfig(
                      { ...freeAutoDraft, enabled: freeAutoConfig.enabled },
                      adminEmail
                    );
                    setFreeAutoConfig(saved);
                    setFreeAutoDraft(saved);
                    const res = await triggerServerFreePoolAutoLaunchSync(true);
                    if (res.launched) {
                      onTriggerNotification?.(`Free Pool spawned (${res.poolId})!`, "success");
                    } else {
                      onTriggerNotification?.(
                        res.reason === "TOO_MANY_WAITING"
                          ? "2 Free Pools are already waiting."
                          : "Free Pool is already live or queued.",
                        "info"
                      );
                    }
                  } catch (err: any) {
                    onTriggerNotification?.(err.message || "Failed to launch Free Pool", "error");
                  } finally {
                    setIsTriggeringFreeAuto(false);
                  }
                }}
                className="px-3.5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-xs cursor-pointer transition-all disabled:opacity-50"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                {isTriggeringFreeAuto ? "Launching..." : "Launch Now"}
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowFreeAutoSettings((v) => !v)}
              className="px-3 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold rounded-xl flex items-center gap-1 cursor-pointer"
            >
              {showFreeAutoSettings ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              Settings
            </button>
          </div>
        </div>

        {showFreeAutoSettings && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                setIsSavingFreeAuto(true);
                const saved = await saveFreePoolAutoLaunchConfig(
                  { ...freeAutoDraft, enabled: freeAutoConfig.enabled },
                  adminEmail
                );
                setFreeAutoConfig(saved);
                setFreeAutoDraft(saved);
                onTriggerNotification?.(
                  `Saved Free Pool Auto-Launch settings (₹${saved.freeRewardAmount} prize • ${saved.tradeDurationSeconds}s expiry).`,
                  "success"
                );
              } catch (err: any) {
                onTriggerNotification?.(err.message || "Failed to save Free Pool Auto-Launch settings", "error");
              } finally {
                setIsSavingFreeAuto(false);
              }
            }}
            className="mt-5 pt-5 border-t border-slate-100 dark:border-slate-800 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {/* Pool Name */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Free Pool Name
                </label>
                <input
                  type="text"
                  maxLength={50}
                  value={freeAutoDraft.name}
                  onChange={(e) => setFreeAutoDraft((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="Free Promo Pool"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {/* Prize Reward Amount */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Prize Per Winner (₹)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={"freeRewardAmount" in freeNumDrafts ? freeNumDrafts.freeRewardAmount : String(freeAutoDraft.freeRewardAmount)}
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/[^0-9]/g, "");
                    setFreeNumDrafts((prev) => ({ ...prev, freeRewardAmount: cleaned }));
                    if (cleaned !== "") {
                      const n = Number(cleaned);
                      if (Number.isFinite(n)) setFreeAutoDraft((prev) => ({ ...prev, freeRewardAmount: n }));
                    }
                  }}
                  onBlur={() => {
                    const raw = "freeRewardAmount" in freeNumDrafts ? freeNumDrafts.freeRewardAmount : String(freeAutoDraft.freeRewardAmount);
                    const n = Number(raw);
                    const clamped = raw.trim() === "" || !Number.isFinite(n) ? 10 : Math.min(100000, Math.max(1, n));
                    setFreeAutoDraft((prev) => ({ ...prev, freeRewardAmount: clamped }));
                    setFreeNumDrafts((prev) => {
                      const next = { ...prev };
                      delete next.freeRewardAmount;
                      return next;
                    });
                  }}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-black font-mono text-emerald-700 dark:text-emerald-300 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                  {[5, 10, 20, 50, 100].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => {
                        setFreeNumDrafts((prev) => {
                          const next = { ...prev };
                          delete next.freeRewardAmount;
                          return next;
                        });
                        setFreeAutoDraft((prev) => ({ ...prev, freeRewardAmount: amt }));
                      }}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold font-mono cursor-pointer border ${
                        freeAutoDraft.freeRewardAmount === amt
                          ? "bg-emerald-600 text-white border-emerald-600"
                          : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700"
                      }`}
                    >
                      ₹{amt}
                    </button>
                  ))}
                </div>
              </div>

              {/* Direction */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Trade Direction
                </label>
                <select
                  value={freeAutoDraft.tradeType}
                  onChange={(e) => setFreeAutoDraft((prev) => ({ ...prev, tradeType: e.target.value as TradeType | "RANDOM" }))}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="RANDOM">Auto Alternate (CALL / PUT)</option>
                  <option value="CALL">Always CALL (UP)</option>
                  <option value="PUT">Always PUT (DOWN)</option>
                </select>
              </div>

              {/* Trading Pair */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Trading Pair
                  </label>
                  <label className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={freeAutoDraft.rotatePairs}
                      onChange={(e) => setFreeAutoDraft((prev) => ({ ...prev, rotatePairs: e.target.checked }))}
                      className="accent-emerald-600 h-3 w-3 rounded"
                    />
                    Rotate
                  </label>
                </div>
                <select
                  disabled={freeAutoDraft.rotatePairs}
                  value={freeAutoDraft.tradingSymbol}
                  onChange={(e) => {
                    const matched = POPULAR_TRADING_PAIRS.find((p) => p.symbol === e.target.value);
                    if (matched) {
                      setFreeAutoDraft((prev) => ({
                        ...prev,
                        assetPair: matched.pair,
                        tradingSymbol: matched.symbol
                      }));
                    }
                  }}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50"
                >
                  {POPULAR_TRADING_PAIRS.map((p) => (
                    <option key={p.symbol} value={p.symbol}>
                      {p.pair}
                    </option>
                  ))}
                </select>
              </div>

              {/* Max Participants */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Max Players
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={"maxParticipants" in freeNumDrafts ? freeNumDrafts.maxParticipants : String(freeAutoDraft.maxParticipants)}
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/[^0-9]/g, "");
                    setFreeNumDrafts((prev) => ({ ...prev, maxParticipants: cleaned }));
                    if (cleaned !== "") {
                      const n = Number(cleaned);
                      if (Number.isFinite(n)) setFreeAutoDraft((prev) => ({ ...prev, maxParticipants: n }));
                    }
                  }}
                  onBlur={() => {
                    const raw = "maxParticipants" in freeNumDrafts ? freeNumDrafts.maxParticipants : String(freeAutoDraft.maxParticipants);
                    const n = Number(raw);
                    const clamped = raw.trim() === "" || !Number.isFinite(n) ? 50 : Math.min(1000, Math.max(2, n));
                    setFreeAutoDraft((prev) => ({ ...prev, maxParticipants: clamped }));
                    setFreeNumDrafts((prev) => {
                      const next = { ...prev };
                      delete next.maxParticipants;
                      return next;
                    });
                  }}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {/* Joining Window */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Joining Window (Sec)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={"fundingDurationSeconds" in freeNumDrafts ? freeNumDrafts.fundingDurationSeconds : String(freeAutoDraft.fundingDurationSeconds)}
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/[^0-9]/g, "");
                    setFreeNumDrafts((prev) => ({ ...prev, fundingDurationSeconds: cleaned }));
                    if (cleaned !== "") {
                      const n = Number(cleaned);
                      if (Number.isFinite(n)) setFreeAutoDraft((prev) => ({ ...prev, fundingDurationSeconds: n }));
                    }
                  }}
                  onBlur={() => {
                    const raw = "fundingDurationSeconds" in freeNumDrafts ? freeNumDrafts.fundingDurationSeconds : String(freeAutoDraft.fundingDurationSeconds);
                    const n = Number(raw);
                    const clamped = raw.trim() === "" || !Number.isFinite(n) ? 120 : Math.min(86400, Math.max(30, n));
                    setFreeAutoDraft((prev) => ({ ...prev, fundingDurationSeconds: clamped }));
                    setFreeNumDrafts((prev) => {
                      const next = { ...prev };
                      delete next.fundingDurationSeconds;
                      return next;
                    });
                  }}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {/* Live Trade Expiry */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Trade Expiry
                </label>
                <select
                  value={freeAutoDraft.tradeDurationSeconds}
                  onChange={(e) => setFreeAutoDraft((prev) => ({ ...prev, tradeDurationSeconds: Number(e.target.value) as PoolTradeDuration }))}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  {POOL_TRADE_DURATIONS.map((d) => (
                    <option key={d.seconds} value={d.seconds}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Trigger & Delay */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Trigger
                  </label>
                  <select
                    value={freeAutoDraft.launchTrigger}
                    onChange={(e) => setFreeAutoDraft((prev) => ({ ...prev, launchTrigger: e.target.value as CallPutAutoLaunchTrigger }))}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-2 py-2 text-[11px] font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="ON_SETTLE">On Settle</option>
                    <option value="ON_LOCK">On Lock</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Gap (Sec)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={"delayBetweenPoolsSeconds" in freeNumDrafts ? freeNumDrafts.delayBetweenPoolsSeconds : String(freeAutoDraft.delayBetweenPoolsSeconds)}
                    onChange={(e) => {
                      const cleaned = e.target.value.replace(/[^0-9]/g, "");
                      setFreeNumDrafts((prev) => ({ ...prev, delayBetweenPoolsSeconds: cleaned }));
                      if (cleaned !== "") {
                        const n = Number(cleaned);
                        if (Number.isFinite(n)) setFreeAutoDraft((prev) => ({ ...prev, delayBetweenPoolsSeconds: n }));
                      }
                    }}
                    onBlur={() => {
                      const raw = "delayBetweenPoolsSeconds" in freeNumDrafts ? freeNumDrafts.delayBetweenPoolsSeconds : String(freeAutoDraft.delayBetweenPoolsSeconds);
                      const n = Number(raw);
                      const clamped = raw.trim() === "" || !Number.isFinite(n) ? 5 : Math.min(300, Math.max(0, n));
                      setFreeAutoDraft((prev) => ({ ...prev, delayBetweenPoolsSeconds: clamped }));
                      setFreeNumDrafts((prev) => {
                        const next = { ...prev };
                        delete next.delayBetweenPoolsSeconds;
                        return next;
                      });
                    }}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-2 text-xs font-bold font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex-wrap">
              <span className="text-[11px] text-slate-500">
                Sponsored Free Pool runs 24/7 with ₹0 entry fee and automatic server settlement.
              </span>
              <button
                type="submit"
                disabled={isSavingFreeAuto}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {isSavingFreeAuto ? "Saving..." : "Save Free Pool Settings"}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* 1. ACTIVE & WAITING TRADE POOLS (MULTI-POOL CARDS) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl py-6 px-1 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 pb-4 px-3 sm:px-5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 rounded-2xl">
              <Activity className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                Active & Waiting Trade Pools
                <span className="px-2.5 py-0.5 bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 rounded-full text-xs font-black">
                  {activePools.length} Active
                </span>
              </h3>
              <p className="text-xs text-slate-500">
                Manage, monitor, and settle all live trade pools individually
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <span>Total Pools: <strong className="text-slate-900 dark:text-slate-100">{allPools.length}</strong></span>
          </div>
        </div>

        {activePools.length > 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 px-2 sm:px-4">
            {activePools.map((pool) => {
              const isFree = !!pool.isFreePool;
              const isCallPut = !!pool.isCallPutPool;
              const participantsList = Object.values(pool.participants || {});
              const participantsCount = pool.participantsCount || participantsList.length;
              const progressPct = isFree
                ? (participantsCount / (pool.maxParticipants || 50)) * 100
                : Math.min(100, ((pool.totalCollected || 0) / (pool.targetAmount || 1)) * 100);
              const isSettling = settlingPoolId === pool.id;

              // CALL/PUT specific live stats & settlement previews
              const callTotal = pool.callTotal ?? participantsList.filter((p) => (p.side || "CALL") === "CALL").reduce((s, p) => s + (p.amount || 0), 0);
              const putTotal = pool.putTotal ?? participantsList.filter((p) => p.side === "PUT").reduce((s, p) => s + (p.amount || 0), 0);
              const callCount = pool.callParticipantsCount ?? participantsList.filter((p) => (p.side || "CALL") === "CALL").length;
              const putCount = pool.putParticipantsCount ?? participantsList.filter((p) => p.side === "PUT").length;
              const battleTotal = callTotal + putTotal;
              const callPct = battleTotal > 0 ? Math.round((callTotal / battleTotal) * 100) : 50;
              const putPct = battleTotal > 0 ? 100 - callPct : 50;

              const effectiveComm = isCallPut ? getEffectivePoolCommission(pool) : 0;
              const effectiveDist = Math.round((100 - effectiveComm) * 100) / 100;
              const previewCallWins = isCallPut
                ? calculateCallPutPoolSettlement(pool.participants || {}, "CALL", effectiveComm)
                : null;
              const previewPutWins = isCallPut
                ? calculateCallPutPoolSettlement(pool.participants || {}, "PUT", effectiveComm)
                : null;

              return (
                <div
                  key={pool.id}
                  className={`border rounded-2xl p-5 transition-all relative overflow-hidden ${
                    isCallPut
                      ? "border-violet-200 dark:border-violet-900/70 bg-violet-50/30 dark:bg-violet-950/15"
                      : isFree
                      ? "border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/30 dark:bg-emerald-950/10"
                      : "border-slate-200 dark:border-slate-700/80 bg-slate-50/50 dark:bg-slate-800/40"
                  }`}
                >
                  {/* Top Row: Pair and Badges */}
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-black text-slate-900 dark:text-slate-100">
                          {pool.assetPair || pool.tradingSymbol || pool.id}
                        </span>
                        {isCallPut ? (
                          <span className="px-2 py-0.5 bg-violet-600 text-white rounded-full text-[10px] font-black uppercase flex items-center gap-1 shadow-xs">
                            <Scale className="h-3 w-3" /> CALL vs PUT Pool
                          </span>
                        ) : isFree ? (
                          <span className="px-2 py-0.5 bg-emerald-600 text-white rounded-full text-[10px] font-black uppercase flex items-center gap-1 shadow-xs">
                            <Gift className="h-3 w-3" /> Free Promo Pool
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 rounded-full text-[10px] font-black uppercase">
                            Standard Pool
                          </span>
                        )}
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                          pool.status === "ACTIVE"
                            ? "bg-amber-500 text-slate-950"
                            : "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300"
                        }`}>
                          {pool.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                        ID: {pool.id} • Expiry: {pool.tradeDurationSeconds === 30 ? "30s" : pool.tradeDurationSeconds === 180 ? "3m" : pool.tradeDurationSeconds === 300 ? "5m" : "1m"}
                        {typeof pool.entryPrice === "number" && pool.entryPrice > 0 ? ` • Entry: ${pool.entryPrice}` : ""}
                      </p>
                    </div>

                    <div className="flex items-center gap-1">
                      {isCallPut ? (
                        <span className="px-2.5 py-1 rounded-xl text-[11px] font-black bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300">
                          {effectiveDist}% Win / {effectiveComm}% Fee
                        </span>
                      ) : (
                        <span className={`px-2 py-1 rounded-xl text-xs font-black flex items-center gap-1 ${
                          pool.tradeType === "CALL"
                            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                            : "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                        }`}>
                          {pool.tradeType === "CALL" ? (
                            <>
                              <ArrowUpRight className="h-3.5 w-3.5" /> CALL ↗
                            </>
                          ) : (
                            <>
                              <ArrowDownRight className="h-3.5 w-3.5" /> PUT ↘
                            </>
                          )}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Pool Metrics Grid */}
                  {isCallPut ? (
                    <>
                      <div className="grid grid-cols-3 gap-2 my-3 p-3 bg-white dark:bg-slate-900 rounded-xl border border-violet-100 dark:border-violet-900/50 text-xs">
                        <div>
                          <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold block">
                            CALL Pool (UP)
                          </span>
                          <strong className="text-slate-900 dark:text-slate-100 font-black">
                            ₹{callTotal.toFixed(2)}
                          </strong>
                          <span className="text-[10px] text-slate-400 block">{callCount} users ({callPct}%)</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-rose-600 dark:text-rose-400 font-bold block">
                            PUT Pool (DOWN)
                          </span>
                          <strong className="text-slate-900 dark:text-slate-100 font-black">
                            ₹{putTotal.toFixed(2)}
                          </strong>
                          <span className="text-[10px] text-slate-400 block">{putCount} users ({putPct}%)</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 font-semibold block">Total Pool</span>
                          <strong className="text-slate-900 dark:text-slate-100 font-black">
                            ₹{battleTotal.toFixed(2)}
                          </strong>
                          <span className="text-[10px] text-slate-400 block">
                            {participantsCount} / {pool.maxParticipants || 50} users
                          </span>
                        </div>
                      </div>

                      {/* Dual Tug-of-War Progress Bar */}
                      <div className="w-full bg-slate-200 dark:bg-slate-700 h-2 rounded-full overflow-hidden flex mb-3">
                        <div
                          className="h-full bg-emerald-500 transition-all duration-300"
                          style={{ width: `${callPct}%` }}
                        />
                        <div
                          className="h-full bg-rose-500 transition-all duration-300"
                          style={{ width: `${putPct}%` }}
                        />
                      </div>

                      {/* Per-Pool Commission Override */}
                      <div className="flex items-center justify-between gap-2 mb-3 p-2.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
                        <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-300">
                          <Percent className="h-3.5 w-3.5 text-violet-500" />
                          Pool Commission:
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            step="0.5"
                            min={MIN_POOL_COMMISSION_RATE}
                            max={MAX_POOL_COMMISSION_RATE}
                            value={
                              poolCommOverrides[pool.id] !== undefined
                                ? poolCommOverrides[pool.id]
                                : String(pool.commissionRate ?? commissionConfig.defaultCommissionRate)
                            }
                            onChange={(e) =>
                              setPoolCommOverrides((prev) => ({
                                ...prev,
                                [pool.id]: e.target.value
                              }))
                            }
                            className="w-16 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-black text-slate-900 dark:text-slate-100"
                          />
                          <span className="text-[11px] font-bold text-slate-500">%</span>
                          <button
                            type="button"
                            disabled={savingPoolCommId === pool.id}
                            onClick={() => handleSavePerPoolCommission(pool)}
                            className="px-2.5 py-1 bg-violet-600 hover:bg-violet-500 text-white text-[10px] font-bold rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            {savingPoolCommId === pool.id ? "..." : "Apply"}
                          </button>
                        </div>
                      </div>

                      {/* Live Settlement Preview (Both Outcomes) */}
                      <div className="grid grid-cols-2 gap-2 mb-4 text-[10.5px]">
                        <div className="p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/50">
                          <div className="font-black text-emerald-700 dark:text-emerald-300 mb-1">
                            If CALL Wins ↗
                          </div>
                          {previewCallWins?.isNoOpponentRefund ? (
                            <div className="text-slate-500 dark:text-slate-400">
                              One-sided → 100% Principal Refund (₹0 fee)
                            </div>
                          ) : (
                            <div className="space-y-0.5 text-slate-600 dark:text-slate-300">
                              <div>Collected Losses: <strong>₹{previewCallWins?.totalLosingPool.toFixed(2)}</strong></div>
                              <div>Platform Fee ({effectiveComm}%): <strong className="text-amber-600 dark:text-amber-400">₹{previewCallWins?.platformCommission.toFixed(2)}</strong></div>
                              <div>To CALL Winners: <strong className="text-emerald-700 dark:text-emerald-400">₹{previewCallWins?.totalDistributedProfit.toFixed(2)}</strong></div>
                            </div>
                          )}
                        </div>
                        <div className="p-2.5 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-900/50">
                          <div className="font-black text-rose-700 dark:text-rose-300 mb-1">
                            If PUT Wins ↘
                          </div>
                          {previewPutWins?.isNoOpponentRefund ? (
                            <div className="text-slate-500 dark:text-slate-400">
                              One-sided → 100% Principal Refund (₹0 fee)
                            </div>
                          ) : (
                            <div className="space-y-0.5 text-slate-600 dark:text-slate-300">
                              <div>Collected Losses: <strong>₹{previewPutWins?.totalLosingPool.toFixed(2)}</strong></div>
                              <div>Platform Fee ({effectiveComm}%): <strong className="text-amber-600 dark:text-amber-400">₹{previewPutWins?.platformCommission.toFixed(2)}</strong></div>
                              <div>To PUT Winners: <strong className="text-emerald-700 dark:text-emerald-400">₹{previewPutWins?.totalDistributedProfit.toFixed(2)}</strong></div>
                            </div>
                          )}
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="grid grid-cols-3 gap-2 my-3 p-3 bg-white dark:bg-slate-900 rounded-xl border border-slate-100 dark:border-slate-800 text-xs">
                        <div>
                          <span className="text-[10px] text-slate-400 font-semibold block">
                            {isFree ? "Prize / Winner" : "Raised / Target"}
                          </span>
                          <strong className="text-slate-900 dark:text-slate-100 font-bold">
                            {isFree ? `₹${pool.freeRewardAmount || 10} Cash` : `₹${pool.totalCollected} / ₹${pool.targetAmount}`}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 font-semibold block">Expected Return</span>
                          <strong className="text-emerald-600 dark:text-emerald-400 font-bold">
                            {isFree ? `+₹${pool.freeRewardAmount || 10} Bonus` : `+${pool.expectedReturn || 15}%`}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 font-semibold block">Participants</span>
                          <strong className="text-slate-900 dark:text-slate-100 font-bold flex items-center gap-1">
                            <Users className="h-3 w-3 text-slate-400" />
                            {participantsCount} / {pool.maxParticipants || 50}
                          </strong>
                        </div>
                      </div>

                      {/* Progress Bar */}
                      <div className="w-full bg-slate-200 dark:bg-slate-700 h-1.5 rounded-full overflow-hidden mb-4">
                        <div
                          className={`h-full transition-all duration-300 ${
                            isFree ? "bg-emerald-500" : "bg-indigo-600"
                          }`}
                          style={{ width: `${Math.min(100, Math.max(5, progressPct))}%` }}
                        />
                      </div>
                    </>
                  )}

                  {/* Settlement Action Buttons */}
                  <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-slate-100 dark:border-slate-800">
                    {isCallPut ? (
                      <>
                        <button
                          type="button"
                          disabled={isSettling}
                          onClick={() => handleSettleCallPut(pool, "CALL")}
                          className="flex-1 py-2 px-3 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-all disabled:opacity-50"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                          Settle: CALL WINS
                        </button>
                        <button
                          type="button"
                          disabled={isSettling}
                          onClick={() => handleSettleCallPut(pool, "PUT")}
                          className="flex-1 py-2 px-3 bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-all disabled:opacity-50"
                        >
                          <ArrowDownRight className="h-3.5 w-3.5" />
                          Settle: PUT WINS
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={isSettling}
                          onClick={() => handleCompleteTrade(pool.id, "win")}
                          className="flex-1 py-2 px-3 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-all disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Settle as WIN ({isFree ? `+₹${pool.freeRewardAmount || 10}` : `+${pool.expectedReturn || 15}%`})
                        </button>
                        <button
                          type="button"
                          disabled={isSettling}
                          onClick={() => handleCompleteTrade(pool.id, "loss")}
                          className="flex-1 py-2 px-3 bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-all disabled:opacity-50"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          Settle as LOSS
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={isSettling}
                      onClick={() => handleRefund(pool.id)}
                      className="py-2 px-3 bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1 shadow-xs cursor-pointer transition-all disabled:opacity-50"
                      title="Refund participants"
                    >
                      <DollarSign className="h-3.5 w-3.5" />
                      Refund
                    </button>
                    <button
                      type="button"
                      disabled={isSettling}
                      onClick={() => handleDeletePool(pool.id)}
                      className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-all cursor-pointer"
                      title="Delete Pool"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="mx-3 sm:mx-5 bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-200 dark:border-slate-700 rounded-2xl p-8 text-center flex flex-col items-center justify-center">
            <div className="p-3 bg-slate-100 dark:bg-slate-800 text-slate-400 rounded-full mb-2">
              <Activity className="h-6 w-6" />
            </div>
            <h4 className="text-sm font-bold text-slate-800 dark:text-slate-200">No Active Trade Pools Running</h4>
            <p className="text-xs text-slate-500 max-w-sm mt-1">
              All pools are settled. Use the form below to launch a Standard Pool, CALL/PUT Winner-Loser Pool, or Free Promo Pool.
            </p>
          </div>
        )}
      </div>

      {/* 2. CREATE NEW TRADE POOL (STANDARD, CALL/PUT BATTLE & FREE POOL TABS) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className={`p-3 rounded-2xl ${
              poolMode === "call_put"
                ? "bg-violet-50 dark:bg-violet-950/50 text-violet-600 dark:text-violet-400"
                : poolMode === "free"
                ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400"
                : "bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400"
            }`}>
              {poolMode === "call_put" ? (
                <Scale className="h-6 w-6" />
              ) : poolMode === "free" ? (
                <Gift className="h-6 w-6" />
              ) : (
                <PlusCircle className="h-6 w-6" />
              )}
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2 flex-wrap">
                Launch New Trade Pool
                {poolMode === "call_put" && (
                  <span className="px-2 py-0.5 bg-violet-100 dark:bg-violet-900/60 text-violet-700 dark:text-violet-300 rounded-full text-[10px] font-black uppercase">
                    CALL / PUT Winner-Loser Pool
                  </span>
                )}
                {poolMode === "free" && (
                  <span className="px-2 py-0.5 bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 rounded-full text-[10px] font-black uppercase">
                    🎁 Free Promo Mode
                  </span>
                )}
              </h3>
              <p className="text-xs text-slate-500">
                {poolMode === "call_put"
                  ? "Users pick CALL or PUT. Losing side losses are collected, commission deducted, and winners split the rest proportionally."
                  : poolMode === "free"
                  ? "Launch a zero-risk Free Entry pool with sponsor cash reward on Win"
                  : "Launch a standard group fractional trade pool with target collection and % ROI"}
              </p>
            </div>
          </div>

          {/* Mode Switcher */}
          <div className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-2xl flex-wrap">
            <button
              type="button"
              onClick={() => setPoolMode("standard")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                poolMode === "standard"
                  ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              Standard Pool
            </button>
            <button
              type="button"
              onClick={() => setPoolMode("call_put")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                poolMode === "call_put"
                  ? "bg-violet-600 text-white shadow-sm"
                  : "text-violet-700 dark:text-violet-400 hover:bg-violet-50 dark:hover:bg-violet-950/40"
              }`}
            >
              <Scale className="h-3.5 w-3.5" />
              CALL / PUT Pool
            </button>
            <button
              type="button"
              onClick={() => setPoolMode("free")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                poolMode === "free"
                  ? "bg-emerald-600 text-white shadow-sm"
                  : "text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
              }`}
            >
              <Gift className="h-3.5 w-3.5" />
              🎁 Free Pool
            </button>
          </div>
        </div>

        {/* Informational Banner for CALL/PUT Battle Pool */}
        {poolMode === "call_put" && (
          <div className="mb-6 p-4 bg-violet-50/80 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-900 rounded-2xl flex items-start gap-3">
            <Scale className="h-5 w-5 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
            <div className="text-xs text-violet-950 dark:text-violet-200">
              <strong className="block font-bold mb-0.5">CALL / PUT Fixed-Entry Pool Rules:</strong>
              Every participant joins once on <strong className="text-emerald-700 dark:text-emerald-400">CALL (UP)</strong> or <strong className="text-rose-700 dark:text-rose-400">PUT (DOWN)</strong> with the exact <strong>Fixed Entry Fee (₹{Number(minContribution) || 50})</strong>. On settlement, 100% of losing users' stakes are collected, <strong>{formCommRate}%</strong> platform commission is deducted, and <strong>{formDistRate}%</strong> is distributed among winners. Total payout never exceeds collected losses. If only one side has participants or market closes at entry (DRAW), everyone gets a 100% refund with ₹0 fee.
            </div>
          </div>
        )}

        {/* Informational Banner for Free Pool */}
        {poolMode === "free" && (
          <div className="mb-6 p-4 bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded-2xl flex items-start gap-3">
            <Sparkles className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-xs text-emerald-900 dark:text-emerald-200">
              <strong className="block font-bold mb-0.5">Free Entry Promo Pool Activated:</strong>
              Users can join this pool for <strong className="text-emerald-700 dark:text-emerald-300">FREE (₹0 / $0)</strong> without deducting from their wallet. When this trade settles as <strong className="text-emerald-700 dark:text-emerald-300">WIN</strong>, every participant receives the specified Free Cash Reward instantly credited to their real wallet!
            </div>
          </div>
        )}

        <form onSubmit={handleCreatePool} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {/* Trading Pair */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Trading Asset / Pair</label>
            <select
              value={isCustom ? "CUSTOM" : selectedPairObj.pair}
              onChange={(e) => {
                if (e.target.value === "CUSTOM") {
                  setIsCustom(true);
                } else {
                  setIsCustom(false);
                  const found = POPULAR_TRADING_PAIRS.find((p) => p.pair === e.target.value);
                  if (found) setSelectedPairObj(found);
                }
              }}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
            >
              {POPULAR_TRADING_PAIRS.map((p) => (
                <option key={p.pair} value={p.pair}>{p.pair}</option>
              ))}
              <option value="CUSTOM">Custom Pair...</option>
            </select>
          </div>

          {isCustom && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Custom Pair Name</label>
              <input
                type="text"
                value={customPair}
                onChange={(e) => setCustomPair(e.target.value)}
                placeholder="e.g. SOL/USDT"
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
                required
              />
            </div>
          )}

          {/* Trade Direction (Hidden for CALL/PUT since users pick side) */}
          {poolMode !== "call_put" ? (
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Trade Direction</label>
              <select
                value={tradeType}
                onChange={(e) => setTradeType(e.target.value as TradeType)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="CALL">CALL (Bullish ↗)</option>
                <option value="PUT">PUT (Bearish ↘)</option>
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold text-violet-700 dark:text-violet-400 mb-1 flex items-center gap-1">
                <Percent className="h-3.5 w-3.5" />
                Platform Commission (%) *
              </label>
              <input
                type="number"
                step="0.5"
                min={MIN_POOL_COMMISSION_RATE}
                max={MAX_POOL_COMMISSION_RATE}
                value={poolCommissionRate}
                onChange={(e) => setPoolCommissionRate(e.target.value === "" ? "" : Number(e.target.value))}
                placeholder="5"
                className="w-full bg-violet-50/40 dark:bg-violet-950/30 border border-violet-300 dark:border-violet-800 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-slate-100"
                required
              />
              <div className="flex items-center justify-between mt-1.5">
                <div className="flex items-center gap-1">
                  {[0, 2, 5, 10].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setPoolCommissionRate(preset)}
                      className={`px-2 py-0.5 text-[10px] font-bold rounded-md cursor-pointer ${
                        Number(poolCommissionRate) === preset
                          ? "bg-violet-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                      }`}
                    >
                      {preset}%
                    </button>
                  ))}
                </div>
                <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                  {formDistRate}% to Winners
                </span>
              </div>
            </div>
          )}

          {/* Free Reward Amount vs CALL/PUT Fixed Entry vs Standard Target + Min Contribution */}
          {poolMode === "free" ? (
            <div>
              <label className="block text-xs font-semibold text-emerald-700 dark:text-emerald-400 mb-1 flex items-center gap-1">
                <Gift className="h-3.5 w-3.5" />
                Free Win Reward / User (₹ / $) *
              </label>
              <input
                type="number"
                value={freeRewardAmount}
                onChange={(e) => setFreeRewardAmount(e.target.value === "" ? "" : Number(e.target.value))}
                min="1"
                max="10000"
                placeholder="10"
                className="w-full bg-emerald-50/40 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 dark:text-slate-100"
                required
              />
              <div className="flex items-center gap-1.5 mt-1.5">
                {[10, 25, 50, 100].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setFreeRewardAmount(preset)}
                    className="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 hover:bg-emerald-100 text-[10px] font-bold rounded-md text-slate-600 dark:text-slate-400 cursor-pointer"
                  >
                    ₹{preset}
                  </button>
                ))}
              </div>
            </div>
          ) : poolMode === "call_put" ? (
            <div>
              <label className="block text-xs font-semibold text-amber-700 dark:text-amber-400 mb-1">
                Fixed Entry Fee (₹) *
              </label>
              <input
                type="number"
                value={minContribution}
                onChange={(e) => setMinContribution(e.target.value === "" ? "" : Number(e.target.value))}
                min="1"
                placeholder="50"
                className="w-full bg-amber-50/40 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl px-3.5 py-2.5 text-xs font-black font-mono text-slate-900 dark:text-slate-100"
                required
              />
              <div className="flex items-center justify-between gap-1 mt-1.5 flex-wrap">
                <div className="flex items-center gap-1 flex-wrap">
                  {[50, 100, 250, 500, 1000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setMinContribution(preset)}
                      className={`px-2 py-0.5 text-[10px] font-mono font-bold rounded-md cursor-pointer ${
                        Number(minContribution) === preset
                          ? "bg-amber-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                      }`}
                    >
                      ₹{preset}
                    </button>
                  ))}
                </div>
                <span className="text-[10px] font-mono text-slate-500">
                  Max Pool: ₹{((Number(minContribution) || 50) * Math.max(2, Number(maxParticipants) || 50)).toLocaleString()}
                </span>
              </div>
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Target Amount ($ / ₹)
                </label>
                <input
                  type="number"
                  value={targetAmount}
                  onChange={(e) => setTargetAmount(e.target.value === "" ? "" : Number(e.target.value))}
                  min="50"
                  placeholder="5000"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Min Contribution ($ / ₹)
                </label>
                <input
                  type="number"
                  value={minContribution}
                  onChange={(e) => setMinContribution(e.target.value === "" ? "" : Number(e.target.value))}
                  min="1"
                  placeholder="50"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
                  required
                />
              </div>
            </>
          )}

          {/* Expected Return (Hidden for CALL/PUT because payout is dynamically determined by losing pool) */}
          {poolMode !== "call_put" && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                {poolMode === "free" ? "Display Win ROI (%)" : "Expected Return (%)"}
              </label>
              <input
                type="number"
                value={expectedReturn}
                onChange={(e) => setExpectedReturn(e.target.value === "" ? "" : Number(e.target.value))}
                min="1"
                max="500"
                placeholder="15"
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
                required
              />
            </div>
          )}

          {/* Max Participants */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Max Participants</label>
            <input
              type="number"
              value={maxParticipants}
              onChange={(e) => setMaxParticipants(e.target.value === "" ? "" : Number(e.target.value))}
              min="2"
              max="1000"
              placeholder="50"
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
              required
            />
          </div>

          {/* Funding Window Duration */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Funding / Joining Window (Seconds)</label>
            <input
              type="number"
              value={durationSeconds}
              onChange={(e) => setDurationSeconds(e.target.value === "" ? "" : Number(e.target.value))}
              min="30"
              placeholder="300"
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
              required
            />
            <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
              {[
                { label: "1m", sec: 60 },
                { label: "3m", sec: 180 },
                { label: "5m", sec: 300 },
                { label: "15m", sec: 900 },
                { label: "1h", sec: 3600 }
              ].map((t) => (
                <button
                  key={t.label}
                  type="button"
                  onClick={() => setDurationSeconds(t.sec)}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded-md cursor-pointer ${
                    durationSeconds === t.sec
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* Live Trade Expiry Duration (30s, 1m, 3m, 5m) */}
          <div>
            <label className="block text-xs font-semibold text-indigo-700 dark:text-indigo-400 mb-1">
              Trade Expiry Duration (After Lock) *
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {POOL_TRADE_DURATIONS.map((opt) => (
                <button
                  key={opt.seconds}
                  type="button"
                  onClick={() => setTradeDurationSeconds(opt.seconds)}
                  className={`py-2.5 rounded-xl text-xs font-black transition-all cursor-pointer border ${
                    tradeDurationSeconds === opt.seconds
                      ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                      : "bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="text-[10px] text-slate-500 mt-1.5">
              Server locks live entry price at funding end & auto-settles at {tradeDurationSeconds === 30 ? "30s" : tradeDurationSeconds === 180 ? "3m" : tradeDurationSeconds === 300 ? "5m" : "1m"} expiry.
            </p>
          </div>

          {/* Risk Level */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Risk Level</label>
            {poolMode === "free" ? (
              <div className="w-full bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl px-3.5 py-2.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4" />
                NO_RISK (Zero Risk / Free Entry)
              </div>
            ) : (
              <select
                value={riskLevel}
                onChange={(e) => setRiskLevel(e.target.value as RiskLevel)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="NO_RISK">No Risk (Capital Protected)</option>
                <option value="LOW">Low</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
              </select>
            )}
          </div>

          <div className="sm:col-span-2 lg:col-span-3 flex justify-end mt-2">
            <button
              type="submit"
              disabled={isCreatingPool}
              className={`px-6 py-3 text-white text-xs font-bold rounded-xl transition-all shadow-md flex items-center gap-2 cursor-pointer disabled:opacity-50 ${
                poolMode === "call_put"
                  ? "bg-violet-600 hover:bg-violet-500 active:bg-violet-700"
                  : poolMode === "free"
                  ? "bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700"
                  : "bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700"
              }`}
            >
              {poolMode === "call_put" ? (
                <Scale className="h-4 w-4" />
              ) : poolMode === "free" ? (
                <Gift className="h-4 w-4" />
              ) : (
                <PlusCircle className="h-4 w-4" />
              )}
              {isCreatingPool
                ? "Launching Pool..."
                : poolMode === "call_put"
                ? `Launch CALL/PUT Pool (Fixed ₹${minContribution || 50} • ${formCommRate}% Fee)`
                : poolMode === "free"
                ? `Launch 🎁 Free Promo Pool (₹${freeRewardAmount || 10} Win Prize)`
                : "Launch Standard Trade Pool"}
            </button>
          </div>
        </form>
      </div>

      {/* 3. ALL TRADE POOLS TABLE & FILTERING */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              All Trade Pools History
              <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 rounded-full text-xs font-bold">
                {allPools.length} Total
              </span>
            </h3>
            <p className="text-xs text-slate-500">Full audit log of active, settled, and refunded trade pools</p>
          </div>

          {/* Filter Pills */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { id: "ALL", label: `All (${allPools.length})` },
              { id: "ACTIVE", label: `Active (${activePools.length})` },
              { id: "CALL_PUT", label: `CALL/PUT (${allPools.filter((p) => p.isCallPutPool).length})` },
              { id: "FREE", label: `🎁 Free (${allPools.filter((p) => p.isFreePool).length})` },
              { id: "SETTLED", label: `Settled (${allPools.filter((p) => p.status === "COMPLETED").length})` },
              { id: "REFUNDED", label: `Refunded (${allPools.filter((p) => p.status === "REFUNDED").length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setListFilter(tab.id as any)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  listFilter === tab.id
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Search Bar */}
        <div className="relative mb-4">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by Pair (e.g. BTC, EUR, Gold) or Pool ID..."
            className="w-full pl-10 pr-4 py-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-indigo-500"
          />
        </div>

        {/* Pools Table */}
        <div className="overflow-x-auto overflow-y-auto max-h-[460px] rounded-xl border border-slate-100 dark:border-slate-800/80">
          <table className="w-full text-left text-xs text-slate-600 dark:text-slate-400">
            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="p-3">Pair / Symbol</th>
                <th className="p-3">Type</th>
                <th className="p-3">Status</th>
                <th className="p-3">Raised / Sides</th>
                <th className="p-3">Return / Commission</th>
                <th className="p-3">Participants</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredPoolsList.length > 0 ? (
                filteredPoolsList.map((p) => {
                  const isEditing = editingPoolId === p.id;
                  const isFree = !!p.isFreePool;
                  const isCallPut = !!p.isCallPutPool;
                  const isPoolActive = p.status === "WAITING" || p.status === "ACTIVE";
                  const participantsCount = p.participantsCount || Object.keys(p.participants || {}).length;
                  const cpSummary = p.outcome?.callPutSettlement;
                  const isExpanded = expandedBreakdownPoolId === p.id;

                  return (
                    <React.Fragment key={p.id}>
                      <tr className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                        <td className="p-3">
                          <div className="font-bold text-slate-900 dark:text-slate-100">
                            {p.assetPair || p.tradingSymbol || p.id}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            {p.id} • {isCallPut ? "CALL vs PUT" : p.tradeType || "CALL"}
                          </div>
                        </td>
                        <td className="p-3">
                          {isCallPut ? (
                            <span className="px-2 py-0.5 bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300 rounded-md font-bold text-[10px] flex items-center gap-1 w-fit">
                              <Scale className="h-3 w-3" /> CALL/PUT
                            </span>
                          ) : isFree ? (
                            <span className="px-2 py-0.5 bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 rounded-md font-bold text-[10px] flex items-center gap-1 w-fit">
                              <Gift className="h-3 w-3" /> Free Pool
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 rounded-md font-semibold text-[10px]">
                              Standard
                            </span>
                          )}
                        </td>
                        <td className="p-3">
                          <span className={`inline-flex items-center whitespace-nowrap px-2.5 py-0.5 rounded-full font-bold uppercase text-[10px] tracking-wide ${
                            p.status === "WAITING" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400" :
                            p.status === "ACTIVE" ? "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400" :
                            p.status === "COMPLETED"
                              ? (isCallPut
                                  ? (cpSummary?.isDraw || p.outcome?.winningSide === "DRAW"
                                      ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300 border border-amber-300/70"
                                      : cpSummary?.isNoOpponentRefund
                                      ? "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                      : p.outcome?.winningSide === "CALL"
                                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300 border border-emerald-300/70 dark:border-emerald-500/40"
                                      : "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300 border border-rose-300/70 dark:border-rose-500/40")
                                  : (p.outcome?.isDraw
                                      ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                                      : p.outcome?.isProfit
                                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300 border border-emerald-300/70 dark:border-emerald-500/40"
                                      : "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300 border border-rose-300/70 dark:border-rose-500/40"))
                              : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                          }`}>
                            {p.status === "COMPLETED"
                              ? (isCallPut
                                  ? (cpSummary?.isDraw || p.outcome?.winningSide === "DRAW"
                                      ? "DRAW (REFUNDED)"
                                      : cpSummary?.isNoOpponentRefund
                                      ? "REFUNDED (1-SIDE)"
                                      : `${p.outcome?.winningSide || "CALL"} WON`)
                                  : (p.outcome?.isDraw ? "DRAW (REFUNDED)" : p.outcome?.isProfit ? "SETTLED (WIN)" : "SETTLED (LOSS)"))
                              : p.status}
                          </span>
                        </td>
                        <td className="p-3">
                          {isCallPut ? (
                            <div className="text-[11px] font-semibold">
                              <span className="text-emerald-600 dark:text-emerald-400">
                                CALL ₹{(cpSummary?.callPoolTotal ?? p.callTotal ?? 0).toFixed(2)}
                              </span>
                              <span className="mx-1 text-slate-400">vs</span>
                              <span className="text-rose-600 dark:text-rose-400">
                                PUT ₹{(cpSummary?.putPoolTotal ?? p.putTotal ?? 0).toFixed(2)}
                              </span>
                            </div>
                          ) : isFree ? (
                            <span className="text-emerald-600 font-bold">Free Entry</span>
                          ) : (
                            <span>₹{p.totalCollected || 0} / ₹{p.targetAmount}</span>
                          )}
                        </td>
                        <td className="p-3">
                          {isEditing ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step={isCallPut ? "0.5" : "1"}
                                min={isCallPut ? MIN_POOL_COMMISSION_RATE : 1}
                                max={isCallPut ? MAX_POOL_COMMISSION_RATE : 500}
                                value={editReturnVal}
                                onChange={(e) => setEditReturnVal(Number(e.target.value))}
                                className="w-16 bg-slate-100 dark:bg-slate-800 border rounded-lg px-2 py-1 text-xs"
                              />
                              <span className="text-[10px] text-slate-400">
                                {isCallPut ? "% Fee" : "%"}
                              </span>
                            </div>
                          ) : isCallPut ? (
                            <div>
                              <span className="font-bold text-violet-600 dark:text-violet-400">
                                {cpSummary?.commissionRate ?? p.commissionRate ?? commissionConfig.defaultCommissionRate}% Fee
                              </span>
                              {cpSummary && !cpSummary.isNoOpponentRefund && (
                                <div className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold">
                                  Earned ₹{cpSummary.platformCommission.toFixed(2)}
                                </div>
                              )}
                            </div>
                          ) : isFree ? (
                            <span className="font-bold text-emerald-600 dark:text-emerald-400">
                              +₹{p.freeRewardAmount || 10} Cash
                            </span>
                          ) : (
                            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                              +{p.expectedReturn || 0}%
                            </span>
                          )}
                        </td>
                        <td className="p-3 font-semibold">{participantsCount}</td>
                        <td className="p-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {/* Expand transparent settlement ledger for settled CALL/PUT pools */}
                            {isCallPut && cpSummary && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedBreakdownPoolId(isExpanded ? null : p.id)
                                }
                                className="px-2 py-1 bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300 hover:bg-violet-200 dark:hover:bg-violet-900 rounded-lg font-bold text-[10px] flex items-center gap-1 cursor-pointer"
                              >
                                Breakdown
                                {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                              </button>
                            )}

                            {/* If active, quick settle actions */}
                            {isPoolActive && (
                              <>
                                {isCallPut ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleSettleCallPut(p, "CALL")}
                                      className="px-2 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-bold text-[10px] cursor-pointer"
                                      title="Settle: CALL Wins"
                                    >
                                      CALL ↗
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleSettleCallPut(p, "PUT")}
                                      className="px-2 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded-lg font-bold text-[10px] cursor-pointer"
                                      title="Settle: PUT Wins"
                                    >
                                      PUT ↘
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleCompleteTrade(p.id, "win")}
                                      className="px-2 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-bold text-[10px] cursor-pointer"
                                      title="Settle as WIN"
                                    >
                                      WIN
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleCompleteTrade(p.id, "loss")}
                                      className="px-2 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded-lg font-bold text-[10px] cursor-pointer"
                                      title="Settle as LOSS"
                                    >
                                      LOSS
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleRefund(p.id)}
                                  className="px-2 py-1 bg-slate-700 hover:bg-slate-600 text-white rounded-lg font-bold text-[10px] cursor-pointer"
                                  title="Refund Pool"
                                >
                                  Refund
                                </button>
                              </>
                            )}

                            {isEditing ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleSaveEdit(p.id)}
                                  className="px-2.5 py-1 bg-emerald-600 text-white rounded-lg font-bold text-[10px] cursor-pointer"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingPoolId(null)}
                                  className="px-2.5 py-1 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg text-[10px] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingPoolId(p.id);
                                    setEditReturnVal(
                                      isCallPut
                                        ? (p.commissionRate ?? commissionConfig.defaultCommissionRate)
                                        : (p.expectedReturn || 0)
                                    );
                                  }}
                                  className="p-1.5 text-slate-500 hover:text-indigo-600 rounded-lg cursor-pointer"
                                  title={isCallPut ? "Edit Pool Commission %" : "Edit Expected Return"}
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeletePool(p.id)}
                                  className="p-1.5 text-slate-500 hover:text-rose-600 rounded-lg cursor-pointer"
                                  title="Delete Pool Permanently"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Expanded Transparent Per-User Settlement Breakdown Row */}
                      {isExpanded && cpSummary && (
                        <tr className="bg-violet-50/40 dark:bg-violet-950/20">
                          <td colSpan={7} className="p-4">
                            <div className="space-y-3">
                              {/* Summary Audit Strip */}
                              <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-white dark:bg-slate-900 rounded-xl border border-violet-200/80 dark:border-violet-900/50">
                                <div className="flex flex-wrap items-center gap-4 text-[11px]">
                                  {typeof (p.entryPrice ?? p.outcome?.entryPrice) === "number" && typeof (p.exitPrice ?? p.outcome?.exitPrice) === "number" && (
                                    <div>
                                      <span className="text-slate-400 block">Verified Entry → Close</span>
                                      <strong className="text-indigo-600 dark:text-indigo-400 font-mono">
                                        {p.entryPrice ?? p.outcome?.entryPrice} → {p.exitPrice ?? p.outcome?.exitPrice}
                                      </strong>
                                    </div>
                                  )}
                                  <div>
                                    <span className="text-slate-400 block">Collected Losses</span>
                                    <strong className="text-slate-900 dark:text-slate-100">
                                      ₹{cpSummary.totalLosingPool.toFixed(2)}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="text-slate-400 block">
                                      Platform Commission ({cpSummary.commissionRate}%)
                                    </span>
                                    <strong className="text-amber-600 dark:text-amber-400">
                                      ₹{cpSummary.platformCommission.toFixed(2)}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="text-slate-400 block">
                                      Distributed to Winners ({cpSummary.distributionRate}%)
                                    </span>
                                    <strong className="text-emerald-600 dark:text-emerald-400">
                                      ₹{cpSummary.totalDistributedProfit.toFixed(2)}
                                    </strong>
                                  </div>
                                </div>
                                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  {cpSummary.isDraw || cpSummary.winningSide === "DRAW"
                                    ? "DRAW — 100% Principal Refunded (₹0 Fee)"
                                    : cpSummary.isNoOpponentRefund
                                    ? "One-Sided Pool — 100% Principal Refunded"
                                    : `Verified: Distributed (₹${cpSummary.totalDistributedProfit.toFixed(2)}) ≤ Collected Losses (₹${cpSummary.totalLosingPool.toFixed(2)})`}
                                </div>
                              </div>

                              {/* Per-User Table */}
                              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                                <table className="w-full text-left text-[11px]">
                                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700">
                                    <tr>
                                      <th className="py-2 px-3">Trader</th>
                                      <th className="py-2 px-3">Side</th>
                                      <th className="py-2 px-3 text-right">Investment</th>
                                      <th className="py-2 px-3 text-right">Win Share</th>
                                      <th className="py-2 px-3 text-right">Loss / Profit</th>
                                      <th className="py-2 px-3 text-right">Commission</th>
                                      <th className="py-2 px-3 text-right">Final Payout</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                    {Object.values(cpSummary.userBreakdowns || {})
                                      .sort((a, b) => Number(b.isWinner) - Number(a.isWinner) || b.investment - a.investment)
                                      .map((u) => (
                                        <tr key={u.userId}>
                                          <td className="py-2 px-3 font-semibold text-slate-900 dark:text-slate-100">
                                            {u.userName}
                                            {u.email && (
                                              <span className="block text-[10px] font-normal text-slate-400">
                                                {u.email}
                                              </span>
                                            )}
                                          </td>
                                          <td className="py-2 px-3">
                                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                              u.side === "CALL"
                                                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                                                : "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                                            }`}>
                                              {u.side}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 text-right font-mono">
                                            ₹{u.investment.toFixed(2)}
                                          </td>
                                          <td className="py-2 px-3 text-right font-mono text-slate-500">
                                            {u.winningSideSharePct > 0 ? `${u.winningSideSharePct.toFixed(2)}%` : "—"}
                                          </td>
                                          <td className={`py-2 px-3 text-right font-mono font-bold ${
                                            u.profitOrLoss > 0
                                              ? "text-emerald-600 dark:text-emerald-400"
                                              : u.profitOrLoss < 0
                                              ? "text-rose-600 dark:text-rose-400"
                                              : "text-slate-500"
                                          }`}>
                                            {u.profitOrLoss > 0
                                              ? `+₹${u.profitOrLoss.toFixed(2)}`
                                              : u.profitOrLoss < 0
                                              ? `-₹${Math.abs(u.profitOrLoss).toFixed(2)}`
                                              : "₹0.00"}
                                          </td>
                                          <td className="py-2 px-3 text-right font-mono text-amber-600 dark:text-amber-400">
                                            ₹{u.commission.toFixed(2)}
                                          </td>
                                          <td className="py-2 px-3 text-right font-mono font-black text-slate-900 dark:text-slate-100">
                                            ₹{u.finalPayout.toFixed(2)}
                                          </td>
                                        </tr>
                                      ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-slate-400">
                    No trade pools found for this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
