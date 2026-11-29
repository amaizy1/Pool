import React, { useState, useEffect } from "react";
import { AdminConfig, AdminUserAccount, PaymentDetails, PaymentGateway, AlternativePaymentOption, AlternativePaymentIconType, WithdrawalField } from "../../../types";
import { 
  Sliders, Save, Clock, Key, Lock, Eye, EyeOff, ShieldCheck, 
  ShieldAlert, CheckCircle2, RefreshCw, KeyRound, Sparkles,
  Type, Globe, FileText, RotateCcw, Check, LayoutTemplate,
  CreditCard, Plus, Pencil, Trash2, QrCode, Building2, Info, X, Upload, Zap
} from "lucide-react";
import { 
  saveProcessingTimes, 
  updateAdminPin, 
  updateAdminPasswordAndPin,
  subscribeBrandingSettings,
  updateBrandingSettings,
  subscribeFooterText,
  updateFooterText,
  savePaymentGateways,
  addPaymentGateway,
  deletePaymentGateway,
  savePaymentNote,
  saveAlternativePaymentOptions,
  subscribeWithdrawalFields,
  saveWithdrawalFields,
  DEFAULT_WITHDRAWAL_FIELDS,
  DEFAULT_BRANDING_SETTINGS,
  DEFAULT_FOOTER_TEXT,
  BrandingSettings
} from "../../../firebaseService";
import { PaymentMethodAvatar, ALT_PAYMENT_PRESETS, ALT_ICON_OPTIONS } from "../../PaymentMethodAvatar";

interface ConfigTabProps {
  config: AdminConfig;
  onConfigChange: (config: AdminConfig) => void;
  paymentDetails: PaymentDetails;
  paymentGateways: PaymentGateway[];
  paymentNote?: string;
  alternativePaymentOptions?: AlternativePaymentOption[];
  depositProcessingTime?: string;
  withdrawalProcessingTime?: string;
  onTriggerNotification?: (message: string, type: "success" | "info" | "error") => void;
  adminEmail: string;
  currentAdminAccount?: AdminUserAccount | null;
  isMasterOwner?: boolean;
  isPrivilegedAdmin?: boolean;
}

export const ConfigTab: React.FC<ConfigTabProps> = ({
  config,
  onConfigChange,
  paymentDetails,
  paymentGateways,
  paymentNote = "",
  alternativePaymentOptions = [],
  depositProcessingTime = "10-30 minutes",
  withdrawalProcessingTime = "1-2 hours",
  onTriggerNotification,
  adminEmail,
  currentAdminAccount = null,
  isMasterOwner = false,
  isPrivilegedAdmin = false
}) => {
  // Only the System Owner can view or modify Master Admin Password & 6-Digit PIN
  const canManageAdminCredentials =
    isMasterOwner === true ||
    currentAdminAccount?.role === "OWNER" ||
    Boolean(currentAdminAccount?.isOwnerImmutable);

  // Only Owner / Super Admin can modify global branding, footer, pool defaults & processing times
  const canManageSystemSettings =
    isPrivilegedAdmin === true ||
    canManageAdminCredentials ||
    currentAdminAccount?.role === "SUPER_ADMIN";
  // Config form state
  const [targetAmount, setTargetAmount] = useState<number | string>(config.targetAmount || 5000);
  const [minContribution, setMinContribution] = useState<number | string>(config.minContribution || 50);
  const [maxParticipants, setMaxParticipants] = useState<number | string>(config.maxParticipants || 50);
  const [timeoutSeconds, setTimeoutSeconds] = useState<number | string>(config.timeoutSeconds || 86400);
  const [expectedReturn, setExpectedReturn] = useState<number | string>(config.expectedReturn || 15);

  // Processing times
  const [depTime, setDepTime] = useState(depositProcessingTime);
  const [withTime, setWithTime] = useState(withdrawalProcessingTime);

  // Security Credentials Management State
  const [securityTab, setSecurityTab] = useState<"password" | "pin" | "both">("password");

  // Platform Branding State (App Title & Taglines)
  const [appTitle, setAppTitle] = useState(DEFAULT_BRANDING_SETTINGS.appTitle);
  const [appTagline, setAppTagline] = useState(DEFAULT_BRANDING_SETTINGS.appTagline);
  const [loginTagline, setLoginTagline] = useState(DEFAULT_BRANDING_SETTINGS.loginTagline || "");
  const [isSavingBranding, setIsSavingBranding] = useState(false);

  // Platform Footer Text State
  const [footerText, setFooterText] = useState(DEFAULT_FOOTER_TEXT);
  const [isSavingFooter, setIsSavingFooter] = useState(false);

  // Deposit Payment Methods (Gateways) Management State
  const [activeGatewayForm, setActiveGatewayForm] = useState<string | null>(null); // null | "new" | gateway.id
  const [gwTitle, setGwTitle] = useState("");
  const [gwUpiId, setGwUpiId] = useState("");
  const [gwAccountName, setGwAccountName] = useState("");
  const [gwBankName, setGwBankName] = useState("");
  const [gwAccountNumber, setGwAccountNumber] = useState("");
  const [gwIfscCode, setGwIfscCode] = useState("");
  const [gwBranchAndType, setGwBranchAndType] = useState("");
  const [gwQrCodeUrl, setGwQrCodeUrl] = useState("");
  const [gwNote, setGwNote] = useState("");
  const [gwIsActive, setGwIsActive] = useState(true);
  const [gwCustomFields, setGwCustomFields] = useState<Array<{ id: string; label: string; value: string }>>([]);
  const [isSavingGateway, setIsSavingGateway] = useState(false);
  const [confirmDeleteGwId, setConfirmDeleteGwId] = useState<string | null>(null);

  // Global Deposit Note & Multiple Alternative Payment Options State
  const [noteDraft, setNoteDraft] = useState(paymentNote);
  const [isSavingNote, setIsSavingNote] = useState(false);

  const [activeAltForm, setActiveAltForm] = useState<string | null>(null); // null | "new" | opt.id
  const [altTitle, setAltTitle] = useState("");
  const [altIconType, setAltIconType] = useState<AlternativePaymentIconType>("upi");
  const [altSpeedText, setAltSpeedText] = useState("Instant");
  const [altMinAmountText, setAltMinAmountText] = useState("from ₹500");
  const [altBadge, setAltBadge] = useState("");
  const [altPaymentAddress, setAltPaymentAddress] = useState("");
  const [altNote, setAltNote] = useState("");
  const [altIsActive, setAltIsActive] = useState(true);
  const [isSavingAlt, setIsSavingAlt] = useState(false);
  const [confirmDeleteAltId, setConfirmDeleteAltId] = useState<string | null>(null);

  // Worldwide Withdrawal Payout Options & Fields Manager State
  const [withdrawalFieldsList, setWithdrawalFieldsList] = useState<WithdrawalField[]>(DEFAULT_WITHDRAWAL_FIELDS);
  const [activeWfForm, setActiveWfForm] = useState<string | null>(null); // null | "new" | field.id
  const [wfLabel, setWfLabel] = useState("");
  const [wfPlaceholder, setWfPlaceholder] = useState("");
  const [wfType, setWfType] = useState<"text" | "number">("text");
  const [wfCategory, setWfCategory] = useState("Global");
  const [wfRequired, setWfRequired] = useState(false);
  const [isSavingWf, setIsSavingWf] = useState(false);
  const [confirmDeleteWfId, setConfirmDeleteWfId] = useState<string | null>(null);

  useEffect(() => {
    setNoteDraft(paymentNote);
  }, [paymentNote]);

  useEffect(() => {
    const unsubWf = subscribeWithdrawalFields((fields) => {
      setWithdrawalFieldsList(fields);
    });
    return () => {
      if (typeof unsubWf === "function") unsubWf();
    };
  }, []);

  const resetGatewayForm = () => {
    setActiveGatewayForm(null);
    setGwTitle("");
    setGwUpiId("");
    setGwAccountName("");
    setGwBankName("");
    setGwAccountNumber("");
    setGwIfscCode("");
    setGwBranchAndType("");
    setGwQrCodeUrl("");
    setGwNote("");
    setGwIsActive(true);
    setGwCustomFields([]);
  };

  const openAddGatewayForm = () => {
    setConfirmDeleteGwId(null);
    setActiveGatewayForm("new");
    setGwTitle("");
    setGwUpiId("");
    setGwAccountName("");
    setGwBankName("");
    setGwAccountNumber("");
    setGwIfscCode("");
    setGwBranchAndType("");
    setGwQrCodeUrl("");
    setGwNote("");
    setGwIsActive(true);
    setGwCustomFields([]);
  };

  const openEditGatewayForm = (gw: PaymentGateway) => {
    setConfirmDeleteGwId(null);
    setActiveGatewayForm(gw.id);
    setGwTitle(gw.title || "");
    setGwUpiId(gw.upiId || "");
    setGwAccountName(gw.accountName || "");
    setGwBankName(gw.bankName || "");
    setGwAccountNumber(gw.accountNumber || "");
    setGwIfscCode(gw.ifscCode || "");
    setGwBranchAndType(gw.branchAndType || "");
    setGwQrCodeUrl(gw.qrCodeUrl || "");
    setGwNote(gw.paymentNote || "");
    setGwIsActive(gw.isActive !== false);
    setGwCustomFields(
      Array.isArray(gw.customFields)
        ? gw.customFields.map((cf) => ({ id: cf.id, label: cf.label, value: cf.value }))
        : []
    );
  };

  const handleQrFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 400 * 1024) {
      onTriggerNotification?.("QR image must be under 400 KB.", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setGwQrCodeUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleAddCustomFieldRow = () => {
    setGwCustomFields((prev) => [
      ...prev,
      { id: "cf_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6), label: "", value: "" }
    ]);
  };

  const handleSaveGateway = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedTitle = gwTitle.trim();
    const cleanedUpi = gwUpiId.trim();
    const cleanedAccNo = gwAccountNumber.trim();
    const cleanedCustom = gwCustomFields
      .map((cf) => ({ id: cf.id, label: cf.label.trim(), value: cf.value.trim() }))
      .filter((cf) => cf.label && cf.value);

    if (!cleanedTitle) {
      onTriggerNotification?.("Please enter a Deposit Method Title.", "error");
      return;
    }
    if (!cleanedUpi && !cleanedAccNo && cleanedCustom.length === 0) {
      onTriggerNotification?.("Enter at least a UPI ID, Bank Account Number, or an Extra Field.", "error");
      return;
    }

    const payload: Omit<PaymentGateway, "id"> = {
      title: cleanedTitle,
      upiId: cleanedUpi,
      accountName: gwAccountName.trim(),
      bankName: gwBankName.trim(),
      accountNumber: cleanedAccNo,
      ifscCode: gwIfscCode.trim().toUpperCase(),
      branchAndType: gwBranchAndType.trim(),
      qrCodeUrl: gwQrCodeUrl.trim(),
      paymentNote: gwNote.trim(),
      isActive: gwIsActive,
      customFields: cleanedCustom
    };

    try {
      setIsSavingGateway(true);
      if (activeGatewayForm === "new") {
        await addPaymentGateway(payload, paymentGateways);
        onTriggerNotification?.(`New deposit method "${cleanedTitle}" added!`, "success");
      } else {
        const updatedList = paymentGateways.map((g) =>
          g.id === activeGatewayForm
            ? { ...g, ...payload, id: g.id }
            : g
        );
        await savePaymentGateways(updatedList);
        onTriggerNotification?.(`Deposit method "${cleanedTitle}" updated!`, "success");
      }
      resetGatewayForm();
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to save deposit method", "error");
    } finally {
      setIsSavingGateway(false);
    }
  };

  const handleToggleGatewayActive = async (gw: PaymentGateway) => {
    const nextActive = gw.isActive === false;
    const activeCount = paymentGateways.filter((g) => g.isActive !== false).length;
    if (!nextActive && activeCount <= 1) {
      onTriggerNotification?.("At least 1 deposit method must stay active for users.", "error");
      return;
    }
    try {
      const updatedList = paymentGateways.map((g) =>
        g.id === gw.id ? { ...g, isActive: nextActive } : g
      );
      await savePaymentGateways(updatedList);
      onTriggerNotification?.(
        `"${gw.title || gw.bankName || "Method"}" is now ${nextActive ? "Active" : "Hidden"}.`,
        "success"
      );
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to update status", "error");
    }
  };

  const handleDeleteGateway = async (gw: PaymentGateway) => {
    if (paymentGateways.length <= 1) {
      onTriggerNotification?.("Cannot delete the only deposit method. Edit it instead.", "error");
      return;
    }
    try {
      await deletePaymentGateway(gw.id, paymentGateways);
      if (activeGatewayForm === gw.id) resetGatewayForm();
      setConfirmDeleteGwId(null);
      onTriggerNotification?.(`Deposit method "${gw.title || gw.bankName || "Method"}" deleted.`, "info");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to delete deposit method", "error");
    }
  };

  const handleSavePaymentNote = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSavingNote(true);
      await savePaymentNote(noteDraft.trim());
      onTriggerNotification?.("Alternative Deposit Note saved! Users can now see it on the Deposit screen.", "success");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to save deposit note", "error");
    } finally {
      setIsSavingNote(false);
    }
  };

  const handleClearPaymentNote = async () => {
    try {
      setIsSavingNote(true);
      setNoteDraft("");
      await savePaymentNote("");
      onTriggerNotification?.("Deposit note cleared.", "info");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to clear deposit note", "error");
    } finally {
      setIsSavingNote(false);
    }
  };

  // Multiple Alternative Payment Options CRUD
  const resetAltForm = () => {
    setActiveAltForm(null);
    setAltTitle("");
    setAltIconType("upi");
    setAltSpeedText("Instant");
    setAltMinAmountText("from ₹500");
    setAltBadge("");
    setAltPaymentAddress("");
    setAltNote("");
    setAltIsActive(true);
  };

  const openAddAltForm = () => {
    setConfirmDeleteAltId(null);
    setActiveAltForm("new");
    setAltTitle("");
    setAltIconType("upi");
    setAltSpeedText("Instant");
    setAltMinAmountText("from ₹500");
    setAltBadge("");
    setAltPaymentAddress("");
    setAltNote("");
    setAltIsActive(true);
  };

  const openEditAltForm = (opt: AlternativePaymentOption) => {
    setConfirmDeleteAltId(null);
    setActiveAltForm(opt.id);
    setAltTitle(opt.title || "");
    setAltIconType(opt.iconType || "upi");
    setAltSpeedText(opt.speedText || "Instant");
    setAltMinAmountText(opt.minAmountText || "");
    setAltBadge(opt.badge || "");
    setAltPaymentAddress(opt.paymentAddress || "");
    setAltNote(opt.note || "");
    setAltIsActive(opt.isActive !== false);
  };

  const applyAltPreset = (preset: {
    title: string;
    iconType: AlternativePaymentIconType;
    speedText: string;
    minAmountText: string;
    badge?: string;
  }) => {
    setAltTitle(preset.title);
    setAltIconType(preset.iconType);
    setAltSpeedText(preset.speedText);
    setAltMinAmountText(preset.minAmountText);
    setAltBadge(preset.badge || "");
  };

  const handleSaveAltOption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!altTitle.trim()) {
      onTriggerNotification?.("Please enter a method name (e.g. PhonePe by UPI, Binance Pay).", "error");
      return;
    }

    try {
      setIsSavingAlt(true);
      const payload: AlternativePaymentOption = {
        id: activeAltForm === "new" ? `alt_${Date.now()}_${Math.floor(Math.random() * 1000)}` : (activeAltForm as string),
        title: altTitle.trim(),
        iconType: altIconType,
        speedText: altSpeedText.trim() || "Instant",
        minAmountText: altMinAmountText.trim(),
        badge: altBadge.trim(),
        paymentAddress: altPaymentAddress.trim(),
        note: altNote.trim(),
        isActive: altIsActive,
      };

      const nextList =
        activeAltForm === "new"
          ? [...alternativePaymentOptions, payload]
          : alternativePaymentOptions.map((item) => (item.id === activeAltForm ? payload : item));

      await saveAlternativePaymentOptions(nextList);
      resetAltForm();
      onTriggerNotification?.(
        activeAltForm === "new"
          ? `Alternative option "${payload.title}" added! Users can now select it on Deposit.`
          : `Alternative option "${payload.title}" updated!`,
        "success"
      );
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to save alternative payment option", "error");
    } finally {
      setIsSavingAlt(false);
    }
  };

  const handleToggleAltActive = async (opt: AlternativePaymentOption) => {
    try {
      const nextActive = opt.isActive === false;
      const nextList = alternativePaymentOptions.map((item) =>
        item.id === opt.id ? { ...item, isActive: nextActive } : item
      );
      await saveAlternativePaymentOptions(nextList);
      onTriggerNotification?.(
        `"${opt.title}" ${nextActive ? "activated" : "hidden"} on user deposit screen.`,
        "info"
      );
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to update option status", "error");
    }
  };

  const handleDeleteAltOption = async (opt: AlternativePaymentOption) => {
    try {
      const nextList = alternativePaymentOptions.filter((item) => item.id !== opt.id);
      await saveAlternativePaymentOptions(nextList);
      if (activeAltForm === opt.id) resetAltForm();
      setConfirmDeleteAltId(null);
      onTriggerNotification?.(`Alternative option "${opt.title}" deleted.`, "info");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to delete alternative option", "error");
    }
  };

  // Worldwide Withdrawal Payout Options Presets & CRUD
  const WORLDWIDE_WITHDRAWAL_PRESETS: Array<{
    label: string;
    placeholder: string;
    category: string;
    type?: "text" | "number";
  }> = [
    // Crypto / Web3
    { label: "USDT (TRC20) Wallet Address", placeholder: "e.g. TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", category: "Crypto" },
    { label: "USDT (BEP20 / ERC20) Wallet", placeholder: "e.g. 0x71C7656EC7ab88b098defB751B7401B5f6d8976F", category: "Crypto" },
    { label: "Binance Pay ID / Email", placeholder: "e.g. Binance Pay ID or registered email", category: "Crypto" },
    { label: "Bybit Pay UID / Email", placeholder: "e.g. Bybit UID or email", category: "Crypto" },
    { label: "Bitcoin (BTC) Address", placeholder: "e.g. bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh", category: "Crypto" },
    // Global E-Wallets
    { label: "PayPal Email", placeholder: "e.g. user@paypal-email.com", category: "E-Wallet" },
    { label: "Payoneer Email", placeholder: "e.g. user@payoneer-email.com", category: "E-Wallet" },
    { label: "Wise (TransferWise) Email / Tag", placeholder: "e.g. @wisetag or email", category: "E-Wallet" },
    { label: "Skrill Email", placeholder: "e.g. user@skrill-email.com", category: "E-Wallet" },
    { label: "Neteller Email / Account ID", placeholder: "e.g. user@neteller-email.com", category: "E-Wallet" },
    { label: "Perfect Money (U-Account)", placeholder: "e.g. U12345678", category: "E-Wallet" },
    { label: "Payeer Account ID", placeholder: "e.g. P10000001", category: "E-Wallet" },
    { label: "AdvCash / Volet Email", placeholder: "e.g. user@volet.com", category: "E-Wallet" },
    { label: "Revolut Tag / IBAN", placeholder: "e.g. @revoluttag or IBAN", category: "E-Wallet" },
    // International Banks & Regional
    { label: "IBAN (Europe / UK / UAE)", placeholder: "e.g. GB29 NWBK 6016 1331 9268 19", category: "Intl Bank" },
    { label: "SWIFT / BIC Code", placeholder: "e.g. CHASUS33 / BARCGB22", category: "Intl Bank" },
    { label: "USA ACH Routing & Account", placeholder: "e.g. Routing: 021000021, Acc: 123456789", category: "Intl Bank" },
    { label: "PIX Key (Brazil)", placeholder: "e.g. CPF, email, phone or random PIX key", category: "Regional" },
    { label: "Alipay / WeChat Pay ID", placeholder: "e.g. Alipay or WeChat Pay account", category: "Regional" },
    { label: "bKash / Nagad Number (BD)", placeholder: "e.g. +8801XXXXXXXXX", category: "Regional" },
    { label: "JazzCash / Easypaisa (PK)", placeholder: "e.g. 03XXXXXXXXX", category: "Regional" },
    { label: "GCash / Maya Number (PH)", placeholder: "e.g. +639XXXXXXXXX", category: "Regional" },
    { label: "M-Pesa Mobile (Africa)", placeholder: "e.g. +2547XXXXXXXX", category: "Regional" },
    { label: "Interac e-Transfer (Canada)", placeholder: "e.g. email@domain.ca", category: "Regional" },
    // India
    { label: "UPI ID / VPA Address", placeholder: "e.g. user@upi, 9876543210@paytm (Optional)", category: "India / UPI" },
    { label: "Paytm / PhonePe / GPay Mobile", placeholder: "e.g. 9876543210", category: "India / UPI" },
  ];

  const resetWfForm = () => {
    setActiveWfForm(null);
    setWfLabel("");
    setWfPlaceholder("");
    setWfType("text");
    setWfCategory("Global");
    setWfRequired(false);
  };

  const openAddWfForm = () => {
    setConfirmDeleteWfId(null);
    setActiveWfForm("new");
    setWfLabel("");
    setWfPlaceholder("");
    setWfType("text");
    setWfCategory("Global");
    setWfRequired(false);
  };

  const openEditWfForm = (field: WithdrawalField) => {
    setConfirmDeleteWfId(null);
    setActiveWfForm(field.id);
    setWfLabel(field.label || "");
    setWfPlaceholder(field.placeholder || "");
    setWfType(field.type || "text");
    setWfCategory(field.category || "Global");
    setWfRequired(Boolean(field.required));
  };

  const handleSaveWfField = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfLabel.trim()) {
      onTriggerNotification?.("Please enter a withdrawal option / field label.", "error");
      return;
    }

    try {
      setIsSavingWf(true);
      const payload: WithdrawalField = {
        id:
          activeWfForm === "new"
            ? `wf_${Date.now()}_${Math.floor(Math.random() * 1000)}`
            : (activeWfForm as string),
        label: wfLabel.trim(),
        placeholder: wfPlaceholder.trim() || `Enter ${wfLabel.trim()}`,
        type: wfType,
        category: wfCategory.trim() || "Global",
        required: wfRequired,
      };

      const nextList =
        activeWfForm === "new"
          ? [...withdrawalFieldsList, payload]
          : withdrawalFieldsList.map((item) => (item.id === activeWfForm ? payload : item));

      await saveWithdrawalFields(nextList);
      resetWfForm();
      onTriggerNotification?.(
        activeWfForm === "new"
          ? `Withdrawal option "${payload.label}" added! Users can now use it.`
          : `Withdrawal option "${payload.label}" updated!`,
        "success"
      );
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to save withdrawal option", "error");
    } finally {
      setIsSavingWf(false);
    }
  };

  const handleToggleWfRequired = async (field: WithdrawalField) => {
    try {
      const nextRequired = !field.required;
      const nextList = withdrawalFieldsList.map((item) =>
        item.id === field.id ? { ...item, required: nextRequired } : item
      );
      await saveWithdrawalFields(nextList);
      onTriggerNotification?.(
        `"${field.label}" is now ${nextRequired ? "Mandatory (*)" : "Optional"}.`,
        "info"
      );
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to update field requirement", "error");
    }
  };

  const handleDeleteWfField = async (field: WithdrawalField) => {
    try {
      const nextList = withdrawalFieldsList.filter((item) => item.id !== field.id);
      await saveWithdrawalFields(nextList);
      if (activeWfForm === field.id) resetWfForm();
      setConfirmDeleteWfId(null);
      onTriggerNotification?.(`Withdrawal option "${field.label}" deleted.`, "info");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to delete withdrawal option", "error");
    }
  };

  const handleResetDefaultWf = async () => {
    try {
      setIsSavingWf(true);
      await saveWithdrawalFields(DEFAULT_WITHDRAWAL_FIELDS);
      resetWfForm();
      onTriggerNotification?.("Withdrawal payout fields reset to defaults (UPI ID is Optional).", "info");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to reset withdrawal fields", "error");
    } finally {
      setIsSavingWf(false);
    }
  };

  // Subscribe to live branding and footer on mount
  useEffect(() => {
    const unsubBranding = subscribeBrandingSettings((b) => {
      if (b) {
        setAppTitle(b.appTitle || DEFAULT_BRANDING_SETTINGS.appTitle);
        setAppTagline(b.appTagline || DEFAULT_BRANDING_SETTINGS.appTagline);
        setLoginTagline(b.loginTagline || DEFAULT_BRANDING_SETTINGS.loginTagline || "");
      }
    });

    const unsubFooter = subscribeFooterText((fText) => {
      if (fText) {
        setFooterText(fText);
      }
    });

    return () => {
      unsubBranding();
      unsubFooter();
    };
  }, []);
  
  // Password change state
  const [currentPasswordForPwd, setCurrentPasswordForPwd] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);

  // PIN change state
  const [currentPinForPin, setCurrentPinForPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [showCurrentPin, setShowCurrentPin] = useState(false);
  const [showNewPin, setShowNewPin] = useState(false);
  const [showConfirmPin, setShowConfirmPin] = useState(false);
  const [isUpdatingPin, setIsUpdatingPin] = useState(false);

  // Both change state
  const [currentAuthForBoth, setCurrentAuthForBoth] = useState("");
  const [newPassForBoth, setNewPassForBoth] = useState("");
  const [newPinForBoth, setNewPinForBoth] = useState("");
  const [isUpdatingBoth, setIsUpdatingBoth] = useState(false);

  const handleSaveSystemConfig = (e: React.FormEvent) => {
    e.preventDefault();
    const updated: AdminConfig = {
      ...config,
      targetAmount: Number(targetAmount) || 5000,
      minContribution: Number(minContribution) || 50,
      maxParticipants: Number(maxParticipants) || 50,
      timeoutSeconds: Number(timeoutSeconds) || 86400,
      expectedReturn: Number(expectedReturn) || 15
    };
    onConfigChange(updated);
    onTriggerNotification?.("System default configuration saved!", "success");
  };

  const handleSaveProcessingTimes = async () => {
    try {
      await saveProcessingTimes(depTime, withTime);
      onTriggerNotification?.("Processing times saved successfully!", "success");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to save processing times", "error");
    }
  };

  // Handle Platform Branding Update (App Title, Tagline, Login Subtitle)
  const handleSaveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appTitle.trim()) {
      onTriggerNotification?.("Platform Title cannot be empty.", "error");
      return;
    }
    try {
      setIsSavingBranding(true);
      await updateBrandingSettings({
        appTitle: appTitle.trim(),
        appTagline: appTagline.trim(),
        loginTagline: loginTagline.trim()
      });
      onTriggerNotification?.(`Platform Branding updated to "${appTitle.trim()}"!`, "success");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to update branding settings", "error");
    } finally {
      setIsSavingBranding(false);
    }
  };

  const handleResetBranding = () => {
    setAppTitle(DEFAULT_BRANDING_SETTINGS.appTitle);
    setAppTagline(DEFAULT_BRANDING_SETTINGS.appTagline);
    setLoginTagline(DEFAULT_BRANDING_SETTINGS.loginTagline || "");
  };

  // Handle Platform Footer Text Update
  const handleSaveFooterText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!footerText.trim()) {
      onTriggerNotification?.("Footer text cannot be empty.", "error");
      return;
    }
    try {
      setIsSavingFooter(true);
      await updateFooterText(footerText.trim());
      onTriggerNotification?.("Platform Footer Text updated successfully!", "success");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to update footer text", "error");
    } finally {
      setIsSavingFooter(false);
    }
  };

  const handleResetFooterText = () => {
    setFooterText(DEFAULT_FOOTER_TEXT);
  };

  // Handle Admin Password Change
  const handleChangePasswordOnly = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageAdminCredentials) {
      onTriggerNotification?.("Access Denied: Only the System Owner can change the Admin Password.", "error");
      return;
    }
    if (!currentPasswordForPwd.trim()) {
      onTriggerNotification?.("Please enter your current Password or 6-digit PIN.", "error");
      return;
    }
    if (newPassword.length < 6) {
      onTriggerNotification?.("New Password must be at least 6 characters.", "error");
      return;
    }
    if (newPassword !== confirmPassword) {
      onTriggerNotification?.("New Password and Confirm Password do not match.", "error");
      return;
    }
    if (newPassword === currentPasswordForPwd) {
      onTriggerNotification?.("New Password cannot be the same as current password.", "error");
      return;
    }

    try {
      setIsUpdatingPassword(true);
      await updateAdminPasswordAndPin(
        currentPasswordForPwd.trim(),
        newPassword.trim(),
        undefined
      );
      onTriggerNotification?.("✅ Master Admin Password changed successfully!", "success");
      setCurrentPasswordForPwd("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to update Password", "error");
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  // Handle Admin 6-Digit PIN Change
  const handleChangePinOnly = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageAdminCredentials) {
      onTriggerNotification?.("Access Denied: Only the System Owner can change the Admin 6-Digit PIN.", "error");
      return;
    }
    if (!currentPinForPin.trim()) {
      onTriggerNotification?.("Please enter your current 6-digit PIN or Password.", "error");
      return;
    }
    const cleanNewPin = newPin.trim();
    if (cleanNewPin.length < 6 || cleanNewPin.length > 8 || !/^\d+$/.test(cleanNewPin)) {
      onTriggerNotification?.("PIN must be 6 to 8 numeric digits.", "error");
      return;
    }
    if (cleanNewPin !== confirmPin.trim()) {
      onTriggerNotification?.("New PIN and Confirm PIN do not match.", "error");
      return;
    }
    if (cleanNewPin === currentPinForPin.trim()) {
      onTriggerNotification?.("New PIN cannot be identical to current PIN.", "error");
      return;
    }

    try {
      setIsUpdatingPin(true);
      await updateAdminPasswordAndPin(
        currentPinForPin.trim(),
        undefined,
        cleanNewPin
      );
      onTriggerNotification?.("✅ Master 6-Digit Security PIN changed successfully!", "success");
      setCurrentPinForPin("");
      setNewPin("");
      setConfirmPin("");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to update PIN", "error");
    } finally {
      setIsUpdatingPin(false);
    }
  };

  // Handle Change Both
  const handleChangeBoth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageAdminCredentials) {
      onTriggerNotification?.("Access Denied: Only the System Owner can change Admin Security Credentials.", "error");
      return;
    }
    if (!currentAuthForBoth.trim()) {
      onTriggerNotification?.("Please enter your current Password or 6-digit PIN.", "error");
      return;
    }
    if (!newPassForBoth.trim() && !newPinForBoth.trim()) {
      onTriggerNotification?.("Please enter a New Password or New 6-Digit PIN.", "error");
      return;
    }
    if (newPassForBoth.trim() && newPassForBoth.trim().length < 6) {
      onTriggerNotification?.("New Password must be at least 6 characters.", "error");
      return;
    }
    if (newPinForBoth.trim()) {
      const p = newPinForBoth.trim();
      if (p.length < 6 || p.length > 8 || !/^\d+$/.test(p)) {
        onTriggerNotification?.("New PIN must be 6 to 8 numeric digits.", "error");
        return;
      }
    }

    try {
      setIsUpdatingBoth(true);
      await updateAdminPasswordAndPin(
        currentAuthForBoth.trim(),
        newPassForBoth.trim() || undefined,
        newPinForBoth.trim() || undefined
      );
      onTriggerNotification?.("✅ Admin Password & 6-Digit PIN updated successfully!", "success");
      setCurrentAuthForBoth("");
      setNewPassForBoth("");
      setNewPinForBoth("");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to update security credentials", "error");
    } finally {
      setIsUpdatingBoth(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 0. DEPOSIT PAYMENT METHODS & ALTERNATIVE DEPOSIT NOTE */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-2xl">
              <CreditCard className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-2">
                Deposit Payment Methods & Alternative Note
                <span className="px-2 py-0.5 bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 rounded-full text-[10px] font-black uppercase">
                  {paymentGateways.filter((g) => g.isActive !== false).length} Active / {paymentGateways.length} Total
                </span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Naye deposit methods add karein, purane UPI/Bank details update karein, aur users ke liye alternative deposit note set karein.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => (activeGatewayForm === "new" ? resetGatewayForm() : openAddGatewayForm())}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-sm transition-all cursor-pointer shrink-0"
          >
            {activeGatewayForm === "new" ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            <span>{activeGatewayForm === "new" ? "Close Form" : "Add New Deposit Method"}</span>
          </button>
        </div>

        {/* ADD / EDIT DEPOSIT METHOD FORM */}
        {activeGatewayForm !== null && (
          <form
            onSubmit={handleSaveGateway}
            className="p-5 bg-slate-50 dark:bg-slate-800/50 border border-indigo-200 dark:border-indigo-900/60 rounded-2xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-700">
              <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                {activeGatewayForm === "new" ? (
                  <>
                    <Plus className="h-4 w-4 text-indigo-500" />
                    Add New Deposit Method
                  </>
                ) : (
                  <>
                    <Pencil className="h-4 w-4 text-amber-500" />
                    Update Deposit Method
                  </>
                )}
              </h4>
              <button
                type="button"
                onClick={resetGatewayForm}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer"
                title="Cancel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Method Title *
                </label>
                <input
                  type="text"
                  value={gwTitle}
                  onChange={(e) => setGwTitle(e.target.value)}
                  placeholder="e.g. Primary UPI & HDFC Bank / PhonePe Backup"
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                  required
                />
              </div>

              <div className="flex items-end">
                <label className="flex items-center gap-2.5 w-full px-3.5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gwIsActive}
                    onChange={(e) => setGwIsActive(e.target.checked)}
                    className="h-4 w-4 rounded accent-indigo-600 cursor-pointer"
                  />
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    Active (Show on User Deposit Page)
                  </span>
                </label>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  UPI ID
                </label>
                <input
                  type="text"
                  value={gwUpiId}
                  onChange={(e) => setGwUpiId(e.target.value)}
                  placeholder="e.g. yourname@okicici"
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Account Holder Name
                </label>
                <input
                  type="text"
                  value={gwAccountName}
                  onChange={(e) => setGwAccountName(e.target.value)}
                  placeholder="e.g. Trade Pool Ventures"
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Bank Name / Wallet Name
                </label>
                <input
                  type="text"
                  value={gwBankName}
                  onChange={(e) => setGwBankName(e.target.value)}
                  placeholder="e.g. HDFC Bank / SBI / PhonePe"
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Account Number
                </label>
                <input
                  type="text"
                  value={gwAccountNumber}
                  onChange={(e) => setGwAccountNumber(e.target.value)}
                  placeholder="e.g. 50200012345678"
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  IFSC Code
                </label>
                <input
                  type="text"
                  value={gwIfscCode}
                  onChange={(e) => setGwIfscCode(e.target.value)}
                  placeholder="e.g. HDFC0001234"
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono uppercase text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Branch & Account Type
                </label>
                <input
                  type="text"
                  value={gwBranchAndType}
                  onChange={(e) => setGwBranchAndType(e.target.value)}
                  placeholder="e.g. Mumbai Main / Current Account"
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            {/* Custom QR Code URL / Upload */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                Custom QR Image URL or Upload (Optional — blank chhodne par UPI ID se auto QR banega)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={gwQrCodeUrl}
                  onChange={(e) => setGwQrCodeUrl(e.target.value)}
                  placeholder="https://... or upload QR image"
                  className="flex-1 px-3.5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                />
                <label className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-indigo-400 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0">
                  <Upload className="h-3.5 w-3.5 text-indigo-500" />
                  <span>Upload QR</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleQrFileUpload}
                    className="hidden"
                  />
                </label>
                {gwQrCodeUrl && (
                  <button
                    type="button"
                    onClick={() => setGwQrCodeUrl("")}
                    className="px-3 py-2 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 rounded-xl text-xs font-bold cursor-pointer"
                  >
                    Clear QR
                  </button>
                )}
              </div>
            </div>

            {/* Extra Custom Fields (Alternative UPI, PhonePe No, Crypto Wallet, etc.) */}
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-700">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Extra Custom Fields (Optional — e.g. PhonePe Number, USDT TRC20, Backup UPI)
                </label>
                <button
                  type="button"
                  onClick={handleAddCustomFieldRow}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 rounded-lg text-[11px] font-bold hover:bg-indigo-100 dark:hover:bg-indigo-900/60 cursor-pointer"
                >
                  <Plus className="h-3 w-3" /> Add Field
                </button>
              </div>
              {gwCustomFields.length > 0 && (
                <div className="space-y-2">
                  {gwCustomFields.map((cf, idx) => (
                    <div key={cf.id} className="grid grid-cols-1 sm:grid-cols-[1fr_1.4fr_auto] gap-2">
                      <input
                        type="text"
                        value={cf.label}
                        onChange={(e) =>
                          setGwCustomFields((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item))
                          )
                        }
                        placeholder="Field Label (e.g. PhonePe No)"
                        className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                      />
                      <input
                        type="text"
                        value={cf.value}
                        onChange={(e) =>
                          setGwCustomFields((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                          )
                        }
                        placeholder="Value (User can copy with 1 click)"
                        className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                      />
                      <button
                        type="button"
                        onClick={() => setGwCustomFields((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-2 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 rounded-xl hover:bg-rose-100 dark:hover:bg-rose-900/60 cursor-pointer flex items-center justify-center"
                        title="Remove Field"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Method-Specific Note */}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Method-Specific Note (Optional — only shown when user selects this method)
              </label>
              <textarea
                rows={2}
                value={gwNote}
                onChange={(e) => setGwNote(e.target.value)}
                placeholder="e.g. Is UPI par ₹500 se zyada bhejne ke baad 12-digit UTR number submit karein."
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 resize-y"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={resetGatewayForm}
                className="px-4 py-2 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSavingGateway}
                className="inline-flex items-center gap-1.5 px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold shadow-sm cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>
                  {isSavingGateway
                    ? "Saving..."
                    : activeGatewayForm === "new"
                      ? "Add Deposit Method"
                      : "Update Deposit Method"}
                </span>
              </button>
            </div>
          </form>
        )}

        {/* EXISTING DEPOSIT METHODS LIST */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {paymentGateways.map((gw) => {
            const isActive = gw.isActive !== false;
            const isEditingThis = activeGatewayForm === gw.id;
            return (
              <div
                key={gw.id}
                className={`p-4 rounded-2xl border transition-all flex flex-col justify-between gap-3 ${
                  isEditingThis
                    ? "bg-indigo-50/40 dark:bg-indigo-950/20 border-indigo-400 dark:border-indigo-600"
                    : isActive
                      ? "bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700/80"
                      : "bg-slate-100/60 dark:bg-slate-900/70 border-slate-200/70 dark:border-slate-800 opacity-75"
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                          {gw.title || gw.bankName || "Deposit Method"}
                        </h4>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            isActive
                              ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                              : "bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300"
                          }`}
                        >
                          {isActive ? "Active" : "Inactive"}
                        </span>
                        {gw.qrCodeUrl && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                            <QrCode className="h-3 w-3" /> Custom QR
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {gw.bankName || "UPI / Bank"} {gw.accountName ? `• ${gw.accountName}` : ""}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    {gw.upiId && (
                      <div className="p-2 bg-white dark:bg-slate-900/80 rounded-xl border border-slate-200/70 dark:border-slate-800">
                        <span className="text-[9px] font-bold uppercase text-slate-400 block">UPI ID</span>
                        <span className="font-mono font-bold text-slate-800 dark:text-slate-200 break-all">
                          {gw.upiId}
                        </span>
                      </div>
                    )}
                    {gw.accountNumber && (
                      <div className="p-2 bg-white dark:bg-slate-900/80 rounded-xl border border-slate-200/70 dark:border-slate-800">
                        <span className="text-[9px] font-bold uppercase text-slate-400 block">Account Number</span>
                        <span className="font-mono font-bold text-slate-800 dark:text-slate-200 break-all">
                          {gw.accountNumber}
                        </span>
                      </div>
                    )}
                    {gw.ifscCode && (
                      <div className="p-2 bg-white dark:bg-slate-900/80 rounded-xl border border-slate-200/70 dark:border-slate-800">
                        <span className="text-[9px] font-bold uppercase text-slate-400 block">IFSC Code</span>
                        <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                          {gw.ifscCode}
                        </span>
                      </div>
                    )}
                    {gw.branchAndType && (
                      <div className="p-2 bg-white dark:bg-slate-900/80 rounded-xl border border-slate-200/70 dark:border-slate-800">
                        <span className="text-[9px] font-bold uppercase text-slate-400 block">Branch / Type</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {gw.branchAndType}
                        </span>
                      </div>
                    )}
                    {gw.customFields && gw.customFields.map((cf) => (
                      <div
                        key={cf.id}
                        className="p-2 bg-white dark:bg-slate-900/80 rounded-xl border border-slate-200/70 dark:border-slate-800"
                      >
                        <span className="text-[9px] font-bold uppercase text-indigo-500 block">{cf.label}</span>
                        <span className="font-mono font-bold text-slate-800 dark:text-slate-200 break-all">
                          {cf.value}
                        </span>
                      </div>
                    ))}
                  </div>

                  {gw.paymentNote && (
                    <div className="text-[11px] text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/30 px-3 py-2 rounded-xl border border-indigo-200/60 dark:border-indigo-900/50 whitespace-pre-line">
                      <span className="font-bold">Method Note:</span> {gw.paymentNote}
                    </div>
                  )}
                </div>

                {/* Action Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200/80 dark:border-slate-700/70">
                  <button
                    type="button"
                    onClick={() => handleToggleGatewayActive(gw)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                      isActive
                        ? "bg-slate-200/80 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200"
                        : "bg-emerald-600 hover:bg-emerald-700 text-white"
                    }`}
                  >
                    {isActive ? "Hide Method" : "Activate Method"}
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditGatewayForm(gw)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/70 dark:hover:bg-indigo-900 text-indigo-600 dark:text-indigo-300 rounded-lg text-[11px] font-bold cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span>Edit / Update</span>
                    </button>

                    {paymentGateways.length > 1 && (
                      confirmDeleteGwId === gw.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDeleteGateway(gw)}
                            className="px-2.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[11px] font-bold cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteGwId(null)}
                            className="px-2 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-[11px] font-bold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteGwId(gw.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-400 rounded-lg text-[11px] font-bold cursor-pointer"
                          title="Delete Deposit Method"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* MULTIPLE ALTERNATIVE PAYMENT OPTIONS & THEME-BASED DEPOSIT NOTE */}
        <div className="p-5 bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-2xl space-y-5">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200/80 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl border border-indigo-100 dark:border-indigo-900/50">
                <CreditCard className="h-4 w-4" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-2">
                  <span>Alternative Payment Options (Multiple)</span>
                  <span className="px-2 py-0.5 bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 rounded-full text-[10px] font-extrabold uppercase">
                    {alternativePaymentOptions.filter((o) => o.isActive !== false).length} Active
                  </span>
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Add multiple selectable deposit options (UPI, UPI QR, Paytm, PhonePe, Google Pay, Binance Pay, Bybit Pay, etc.). User selects one before depositing so Admin sees the exact method used.
                </p>
              </div>
            </div>

            {activeAltForm === null && (
              <button
                type="button"
                onClick={openAddAltForm}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Alternative Option</span>
              </button>
            )}
          </div>

          {/* Add / Edit Alternative Option Form */}
          {activeAltForm !== null && (
            <form
              onSubmit={handleSaveAltOption}
              className="p-4 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-900/60 rounded-2xl space-y-4 shadow-xs"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                  {activeAltForm === "new" ? "Add New Alternative Payment Option" : "Edit Alternative Payment Option"}
                </span>
                <button
                  type="button"
                  onClick={resetAltForm}
                  className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Quick Fill Presets */}
              {activeAltForm === "new" && (
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Quick Presets (1-Click Fill):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {ALT_PAYMENT_PRESETS.map((preset) => (
                      <button
                        key={preset.title}
                        type="button"
                        onClick={() => applyAltPreset(preset)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                          altTitle === preset.title
                            ? "bg-indigo-600 text-white border-indigo-600"
                            : "bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400"
                        }`}
                      >
                        {preset.title}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mb-1">
                    Method Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={altTitle}
                    onChange={(e) => setAltTitle(e.target.value)}
                    placeholder="e.g. PhonePe by UPI, Binance Pay"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mb-1">
                    Icon Style
                  </label>
                  <select
                    value={altIconType}
                    onChange={(e) => setAltIconType(e.target.value as AlternativePaymentIconType)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                  >
                    {ALT_ICON_OPTIONS.map((ic) => (
                      <option key={ic.value} value={ic.value}>
                        {ic.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mb-1">
                    Speed / Timing
                  </label>
                  <input
                    type="text"
                    value={altSpeedText}
                    onChange={(e) => setAltSpeedText(e.target.value)}
                    placeholder="e.g. Instant, 3 min, 4 min"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mb-1">
                    Min Amount Label
                  </label>
                  <input
                    type="text"
                    value={altMinAmountText}
                    onChange={(e) => setAltMinAmountText(e.target.value)}
                    placeholder="e.g. from ₹700"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mb-1">
                    Badge Pill (Optional)
                  </label>
                  <input
                    type="text"
                    value={altBadge}
                    onChange={(e) => setAltBadge(e.target.value)}
                    placeholder="e.g. Fast, Popular, Payback 5%"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mb-1">
                    UPI ID / Pay ID / Wallet Address
                  </label>
                  <input
                    type="text"
                    value={altPaymentAddress}
                    onChange={(e) => setAltPaymentAddress(e.target.value)}
                    placeholder="e.g. backup@ybl or Binance Pay ID"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mb-1">
                  Instructions / Note for This Option
                </label>
                <textarea
                  rows={2}
                  value={altNote}
                  onChange={(e) => setAltNote(e.target.value)}
                  placeholder="e.g. Send payment to above ID and paste your 12-digit UTR / Order ID below."
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 resize-y"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={altIsActive}
                    onChange={(e) => setAltIsActive(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>Active (Visible to Users)</span>
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={resetAltForm}
                    className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingAlt}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{isSavingAlt ? "Saving..." : activeAltForm === "new" ? "Add Option" : "Save Changes"}</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* List of Configured Alternative Options */}
          {alternativePaymentOptions.length === 0 ? (
            <div className="p-4 bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl text-center space-y-2">
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                No multiple alternative payment options added yet.
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Click "Add Alternative Option" above to create Binomo-style selectable cards (UPI, Paytm, PhonePe, Google Pay, Binance Pay, Bybit Pay, etc.).
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {alternativePaymentOptions.map((opt) => {
                const isActive = opt.isActive !== false;
                const isTimed = (opt.speedText || "").toLowerCase().includes("min") || (opt.speedText || "").toLowerCase().includes("hour");
                return (
                  <div
                    key={opt.id}
                    className={`relative p-3.5 rounded-2xl border transition-all bg-white dark:bg-slate-900 ${
                      isActive
                        ? "border-slate-200 dark:border-slate-800"
                        : "border-slate-200/60 dark:border-slate-800/60 opacity-65"
                    }`}
                  >
                    {opt.badge && (
                      <span className="absolute -top-2 right-3 px-2.5 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-bold shadow-xs">
                        {opt.badge}
                      </span>
                    )}

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <PaymentMethodAvatar iconType={opt.iconType} title={opt.title} size="md" />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                              {opt.title}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-extrabold uppercase ${
                                isActive
                                  ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
                                  : "bg-slate-100 dark:bg-slate-800 text-slate-500"
                              }`}
                            >
                              {isActive ? "Active" : "Hidden"}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            <span className="inline-flex items-center gap-1 font-semibold text-indigo-600 dark:text-indigo-400">
                              {isTimed ? <Clock className="h-3 w-3" /> : <Zap className="h-3 w-3" />}
                              {opt.speedText || "Instant"}
                            </span>
                            {opt.minAmountText && (
                              <>
                                <span>•</span>
                                <span>{opt.minAmountText}</span>
                              </>
                            )}
                            {opt.paymentAddress && (
                              <>
                                <span>•</span>
                                <span className="font-mono font-semibold text-slate-700 dark:text-slate-300 break-all">
                                  {opt.paymentAddress}
                                </span>
                              </>
                            )}
                          </div>
                          {opt.note && (
                            <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 whitespace-pre-line">
                              {opt.note}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleAltActive(opt)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                            isActive
                              ? "bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200"
                              : "bg-emerald-600 hover:bg-emerald-700 text-white"
                          }`}
                        >
                          {isActive ? "Hide" : "Activate"}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditAltForm(opt)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/70 dark:hover:bg-indigo-900 text-indigo-600 dark:text-indigo-300 rounded-lg text-[11px] font-bold cursor-pointer"
                        >
                          <Pencil className="h-3 w-3" />
                          <span>Edit</span>
                        </button>
                        {confirmDeleteAltId === opt.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteAltOption(opt)}
                              className="px-2 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[11px] font-bold cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteAltId(null)}
                              className="px-2 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-[11px] font-bold cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteAltId(opt.id)}
                            className="p-1.5 bg-slate-100 hover:bg-rose-50 dark:bg-slate-800 dark:hover:bg-rose-950/60 text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 rounded-lg cursor-pointer"
                            title="Delete Option"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* General Deposit Note (Theme-Based Colors) */}
          <form
            onSubmit={handleSavePaymentNote}
            className="pt-4 border-t border-slate-200/80 dark:border-slate-800 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Info className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wider">
                  General Deposit Instructions Note (Optional)
                </h4>
              </div>
              <span className="px-2 py-0.5 bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-full text-[10px] font-bold uppercase">
                Theme Styled
              </span>
            </div>

            <textarea
              rows={3}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder={`Example:\nPayment karne ke baad 12-digit UTR / Reference number zaroor submit karein.`}
              className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 resize-y leading-relaxed"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleClearPaymentNote}
                disabled={isSavingNote || !noteDraft.trim()}
                className="px-3.5 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 rounded-xl text-xs font-bold cursor-pointer"
              >
                Clear Note
              </button>

              <button
                type="submit"
                disabled={isSavingNote}
                className="inline-flex items-center gap-1.5 px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{isSavingNote ? "Saving Note..." : "Save General Note"}</span>
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* 0B. WORLDWIDE WITHDRAWAL PAYOUT OPTIONS & FIELDS MANAGER */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-2xl">
              <Globe className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-2">
                Worldwide Withdrawal Payout Options
                <span className="px-2 py-0.5 bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 rounded-full text-[10px] font-black uppercase">
                  {withdrawalFieldsList.length} Fields Live
                </span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Duniya bhar ke koi bhi withdrawal options add karein (UPI, Bank, PayPal, Payoneer, Wise, Skrill, USDT/Crypto, Binance Pay, IBAN/SWIFT, PIX, bKash, GCash, etc.) aur har field ko Mandatory ya Optional set karein.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResetDefaultWf}
              disabled={isSavingWf}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold cursor-pointer transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Defaults</span>
            </button>
            {activeWfForm === null && (
              <button
                type="button"
                onClick={openAddWfForm}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Withdrawal Option</span>
              </button>
            )}
          </div>
        </div>

        {/* Add / Edit Withdrawal Option Form */}
        {activeWfForm !== null && (
          <form
            onSubmit={handleSaveWfField}
            className="p-4 bg-slate-50/80 dark:bg-slate-950/60 border border-indigo-200 dark:border-indigo-900/60 rounded-2xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/70 dark:border-slate-800">
              <span className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-indigo-500" />
                {activeWfForm === "new" ? "Add New Worldwide Withdrawal Option" : "Edit Withdrawal Option"}
              </span>
              <button
                type="button"
                onClick={resetWfForm}
                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* 1-Click Worldwide Presets */}
            {activeWfForm === "new" && (
              <div className="space-y-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Worldwide Presets (1-Click Fill — Crypto, E-Wallets, Intl Banks, Regional):
                </span>
                <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-1">
                  {WORLDWIDE_WITHDRAWAL_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setWfLabel(preset.label);
                        setWfPlaceholder(preset.placeholder);
                        setWfCategory(preset.category);
                        setWfType(preset.type || "text");
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                        wfLabel === preset.label
                          ? "bg-indigo-600 text-white border-indigo-600"
                          : "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400"
                      }`}
                    >
                      <span>{preset.label}</span>
                      <span className="ml-1 text-[9px] opacity-70">({preset.category})</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mb-1">
                  Withdrawal Option / Field Name *
                </label>
                <input
                  type="text"
                  required
                  value={wfLabel}
                  onChange={(e) => setWfLabel(e.target.value)}
                  placeholder="e.g. PayPal Email, USDT (TRC20), IBAN, Binance Pay ID..."
                  className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mb-1">
                  Region / Category
                </label>
                <input
                  type="text"
                  value={wfCategory}
                  onChange={(e) => setWfCategory(e.target.value)}
                  placeholder="e.g. Crypto, E-Wallet, Intl Bank, Global"
                  className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mb-1">
                  Input Type
                </label>
                <select
                  value={wfType}
                  onChange={(e) => setWfType(e.target.value as "text" | "number")}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                >
                  <option value="text">Text (Email / Wallet / IBAN / UPI)</option>
                  <option value="number">Numeric Only</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 mb-1">
                Helper Placeholder Text
              </label>
              <input
                type="text"
                value={wfPlaceholder}
                onChange={(e) => setWfPlaceholder(e.target.value)}
                placeholder="e.g. Enter your PayPal email or USDT TRC20 wallet address"
                className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={wfRequired}
                  onChange={(e) => setWfRequired(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Mandatory Field (*) — Uncheck to keep Optional</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={resetWfForm}
                  className="px-3.5 py-2 bg-slate-200/80 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingWf}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{isSavingWf ? "Saving..." : activeWfForm === "new" ? "Add Option" : "Save Changes"}</span>
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Active Withdrawal Fields List */}
        <div className="space-y-2">
          {withdrawalFieldsList.map((field) => (
            <div
              key={field.id}
              className="p-3.5 bg-slate-50/70 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    {field.label}
                  </span>
                  {field.required ? (
                    <span className="px-2 py-0.5 rounded-full text-[9.5px] font-extrabold uppercase bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300">
                      Mandatory *
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-[9.5px] font-bold uppercase bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                      Optional
                    </span>
                  )}
                  {field.category && (
                    <span className="px-1.5 py-0.5 rounded-md text-[9.5px] font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400">
                      {field.category}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  Placeholder: {field.placeholder || `Enter ${field.label}`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleToggleWfRequired(field)}
                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-400 cursor-pointer transition-colors"
                >
                  {field.required ? "Make Optional" : "Make Mandatory"}
                </button>
                <button
                  type="button"
                  onClick={() => openEditWfForm(field)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/70 dark:hover:bg-indigo-900 text-indigo-600 dark:text-indigo-300 rounded-lg text-[11px] font-bold cursor-pointer"
                >
                  <Pencil className="h-3 w-3" />
                  <span>Edit</span>
                </button>
                {confirmDeleteWfId === field.id ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleDeleteWfField(field)}
                      className="px-2 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[11px] font-bold cursor-pointer"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteWfId(null)}
                      className="px-2 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-[11px] font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteWfId(field.id)}
                    className="p-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 hover:border-rose-300 dark:text-slate-400 dark:hover:text-rose-400 rounded-lg cursor-pointer"
                    title="Delete Withdrawal Option"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 1. ADMIN SECURITY CREDENTIALS (PASSWORD & 6-DIGIT PIN) - OWNER ONLY */}
      {canManageAdminCredentials && (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 rounded-2xl">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                Admin Security Credentials
                <span className="px-2 py-0.5 bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 rounded-full text-[10px] font-black uppercase">
                  Bcrypt Encrypted
                </span>
              </h3>
              <p className="text-xs text-slate-500">
                Change your Admin Login Password & 6-Digit Master Security PIN
              </p>
            </div>
          </div>

          {/* Quick Account Info */}
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/80 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
            <span>Account: <strong className="text-slate-800 dark:text-slate-200">{adminEmail}</strong></span>
          </div>
        </div>

        {/* Security Tabs Switcher */}
        <div className="flex items-center gap-2 mb-6 p-1.5 bg-slate-100 dark:bg-slate-800/60 rounded-2xl max-w-md">
          <button
            type="button"
            onClick={() => setSecurityTab("password")}
            className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              securityTab === "password"
                ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            }`}
          >
            <Lock className="h-3.5 w-3.5" />
            Change Password
          </button>
          <button
            type="button"
            onClick={() => setSecurityTab("pin")}
            className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              securityTab === "pin"
                ? "bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            }`}
          >
            <Key className="h-3.5 w-3.5" />
            Change 6-Digit PIN
          </button>
          <button
            type="button"
            onClick={() => setSecurityTab("both")}
            className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              securityTab === "both"
                ? "bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-400 shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            Change Both
          </button>
        </div>

        {/* TAB 1: CHANGE PASSWORD */}
        {securityTab === "password" && (
          <form onSubmit={handleChangePasswordOnly} className="max-w-xl space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Current Password or 6-Digit PIN *
              </label>
              <div className="relative">
                <input
                  type={showCurrentPassword ? "text" : "password"}
                  value={currentPasswordForPwd}
                  onChange={(e) => setCurrentPasswordForPwd(e.target.value)}
                  placeholder="Enter current password or PIN"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-4 py-2.5 text-xs md:text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-indigo-500 pr-10"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showCurrentPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  New Admin Password *
                </label>
                <div className="relative">
                  <input
                    type={showNewPassword ? "text" : "password"}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min 6 characters"
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-4 py-2.5 text-xs md:text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-indigo-500 pr-10"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Confirm New Password *
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPassword ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-type new password"
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-4 py-2.5 text-xs md:text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-indigo-500 pr-10"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={isUpdatingPassword || !currentPasswordForPwd || !newPassword || !confirmPassword}
                className="px-6 py-3 bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white rounded-2xl text-xs md:text-sm font-bold flex items-center gap-2 cursor-pointer shadow-md transition-all disabled:opacity-50"
              >
                <Lock className="h-4 w-4" />
                {isUpdatingPassword ? "Updating Password..." : "Update Admin Password"}
              </button>
            </div>
          </form>
        )}

        {/* TAB 2: CHANGE 6-DIGIT PIN */}
        {securityTab === "pin" && (
          <form onSubmit={handleChangePinOnly} className="max-w-xl space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Current 6-Digit PIN or Password *
              </label>
              <div className="relative">
                <input
                  type={showCurrentPin ? "text" : "password"}
                  value={currentPinForPin}
                  onChange={(e) => setCurrentPinForPin(e.target.value)}
                  placeholder="Enter current 6-digit PIN or Password"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-4 py-2.5 text-xs md:text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-emerald-500 pr-10"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPin(!showCurrentPin)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showCurrentPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  New 6-Digit Security PIN *
                </label>
                <div className="relative">
                  <input
                    type={showNewPin ? "text" : "password"}
                    maxLength={8}
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
                    placeholder="e.g. 654321"
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-4 py-2.5 text-xs md:text-sm font-mono tracking-widest text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-emerald-500 pr-10"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPin(!showNewPin)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showNewPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Confirm New 6-Digit PIN *
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPin ? "text" : "password"}
                    maxLength={8}
                    value={confirmPin}
                    onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ""))}
                    placeholder="Re-type 6-digit PIN"
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-4 py-2.5 text-xs md:text-sm font-mono tracking-widest text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-emerald-500 pr-10"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPin(!showConfirmPin)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showConfirmPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={isUpdatingPin || !currentPinForPin || newPin.length < 6 || confirmPin.length < 6}
                className="px-6 py-3 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white rounded-2xl text-xs md:text-sm font-bold flex items-center gap-2 cursor-pointer shadow-md transition-all disabled:opacity-50"
              >
                <Key className="h-4 w-4" />
                {isUpdatingPin ? "Updating Security PIN..." : "Update Security PIN"}
              </button>
            </div>
          </form>
        )}

        {/* TAB 3: CHANGE BOTH */}
        {securityTab === "both" && (
          <form onSubmit={handleChangeBoth} className="max-w-xl space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Current Password or 6-Digit PIN *
              </label>
              <input
                type="password"
                value={currentAuthForBoth}
                onChange={(e) => setCurrentAuthForBoth(e.target.value)}
                placeholder="Enter current password or PIN"
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-4 py-2.5 text-xs md:text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-amber-500"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  New Password (Optional if PIN only)
                </label>
                <input
                  type="password"
                  value={newPassForBoth}
                  onChange={(e) => setNewPassForBoth(e.target.value)}
                  placeholder="Min 6 characters"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-4 py-2.5 text-xs md:text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  New 6-Digit PIN (Optional if Password only)
                </label>
                <input
                  type="password"
                  maxLength={8}
                  value={newPinForBoth}
                  onChange={(e) => setNewPinForBoth(e.target.value.replace(/\D/g, ""))}
                  placeholder="6-digit numeric PIN"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-4 py-2.5 text-xs md:text-sm font-mono tracking-widest text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={isUpdatingBoth || !currentAuthForBoth || (!newPassForBoth && !newPinForBoth)}
                className="px-6 py-3 bg-amber-600 hover:bg-amber-500 active:bg-amber-700 text-white rounded-2xl text-xs md:text-sm font-bold flex items-center gap-2 cursor-pointer shadow-md transition-all disabled:opacity-50"
              >
                <KeyRound className="h-4 w-4" />
                {isUpdatingBoth ? "Updating Credentials..." : "Update Both Credentials"}
              </button>
            </div>
          </form>
        )}
      </div>
      )}

      {/* 2. PLATFORM BRANDING & APP TITLE SETTINGS (PRIVILEGED ADMIN ONLY) */}
      {canManageSystemSettings && (
      <>
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 rounded-2xl">
              <Type className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                Platform Branding & App Titles
                <span className="px-2 py-0.5 bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 rounded-full text-[10px] font-black uppercase">
                  Live Sync
                </span>
              </h3>
              <p className="text-xs text-slate-500">
                Customize the platform title, header subtitle, and login portal branding across the entire app
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleResetBranding}
            className="text-xs font-bold text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 flex items-center gap-1.5 px-3 py-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-all cursor-pointer w-fit"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
          </button>
        </div>

        <form onSubmit={handleSaveBranding} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* App Title */}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-indigo-500" />
                Platform / App Title *
              </label>
              <input
                type="text"
                value={appTitle}
                onChange={(e) => setAppTitle(e.target.value)}
                placeholder="e.g. Shared Trade Pool"
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-4 py-2.5 text-xs md:text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                required
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Updates top navigation bar, browser tab title, and branding logos
              </p>
            </div>

            {/* App Tagline (Header) */}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                Header Subtitle / Tagline
              </label>
              <input
                type="text"
                value={appTagline}
                onChange={(e) => setAppTagline(e.target.value)}
                placeholder="e.g. Fractional Trade Platform"
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-4 py-2.5 text-xs md:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Displayed directly beneath the platform title in the top navigation
              </p>
            </div>

            {/* Login Tagline */}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                <LayoutTemplate className="h-3.5 w-3.5 text-emerald-500" />
                Login Screen Tagline
              </label>
              <input
                type="text"
                value={loginTagline}
                onChange={(e) => setLoginTagline(e.target.value)}
                placeholder="e.g. Sandbox Trading Terminal"
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-4 py-2.5 text-xs md:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Displayed under the logo badge on the user & admin sign-in portal
              </p>
            </div>
          </div>

          {/* Real-Time Live Preview Cards */}
          <div className="p-4 bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-slate-200/80 dark:border-slate-700/80">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-3">
              👀 Live Branding Preview
            </span>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Header Preview */}
              <div className="p-3.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xs">
                <div className="text-[10px] text-slate-400 font-semibold mb-2 flex items-center gap-1">
                  <span>Navigation Header Preview</span>
                </div>
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-indigo-600 text-white rounded-xl shadow-xs">
                    <Sliders className="h-5 w-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-black text-slate-900 dark:text-slate-100">
                      {appTitle || "Shared Trade Pool"}
                    </h4>
                    <p className="text-[11px] text-slate-500 font-medium">
                      {appTagline || "Fractional Trade Platform"}
                    </p>
                  </div>
                </div>
              </div>

              {/* Login Badge Preview */}
              <div className="p-3.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xs">
                <div className="text-[10px] text-slate-400 font-semibold mb-2 flex items-center gap-1">
                  <span>Sign-In Portal Badge Preview</span>
                </div>
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-indigo-600 text-white rounded-xl shadow-xs">
                    <Lock className="h-5 w-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-black text-slate-900 dark:text-slate-100">
                      {appTitle || "Shared Trade Pool"}
                    </h4>
                    <p className="text-[11px] text-indigo-600 dark:text-indigo-400 font-bold">
                      {loginTagline || appTagline || "Sandbox Trading Terminal"}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={isSavingBranding}
              className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white text-xs md:text-sm font-bold rounded-2xl shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {isSavingBranding ? "Saving Branding..." : "Save Platform Branding"}
            </button>
          </div>
        </form>
      </div>

      {/* 3. PLATFORM FOOTER TEXT & DISCLAIMER SETTINGS */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 rounded-2xl">
              <FileText className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                Platform Footer Text & Disclaimers
                <span className="px-2 py-0.5 bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 rounded-full text-[10px] font-black uppercase">
                  Global
                </span>
              </h3>
              <p className="text-xs text-slate-500">
                Edit the global footer notice, copyright text, or risk disclaimer displayed across all pages
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleResetFooterText}
            className="text-xs font-bold text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 flex items-center gap-1.5 px-3 py-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-all cursor-pointer w-fit"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset to Default
          </button>
        </div>

        <form onSubmit={handleSaveFooterText} className="space-y-4">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                Custom Footer Text / Disclaimer *
              </label>
              <span className="text-[10px] text-slate-400 font-mono">
                {footerText.length} characters
              </span>
            </div>
            <textarea
              rows={3}
              value={footerText}
              onChange={(e) => setFooterText(e.target.value)}
              placeholder="Enter custom platform footer text..."
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 text-xs md:text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-emerald-500 leading-relaxed resize-y"
              required
            />
          </div>

          {/* Quick Preset Templates */}
          <div>
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-2">
              ⚡ Quick Template Presets:
            </span>
            <div className="flex flex-wrap gap-2">
              {[
                {
                  label: "Standard Sandbox Ledger",
                  text: DEFAULT_FOOTER_TEXT
                },
                {
                  label: "Fintech Copyright & Disclaimers",
                  text: `© 2026 ${appTitle || "Shared Trade Pool"} — Multi-User Sandbox Simulation Engine. Real-Time Distributed Ledger. Past performance does not guarantee future results.`
                },
                {
                  label: "Minimalist Encrypted",
                  text: `© 2026 ${appTitle || "Shared Trade Pool"}. All rights reserved. Secured with 256-bit encryption.`
                },
                {
                  label: "Educational & Transparency Notice",
                  text: `Disclaimer: All trades and pool allocations are executed in real-time sandboxed environment for simulation and educational purposes only.`
                }
              ].map((template) => (
                <button
                  key={template.label}
                  type="button"
                  onClick={() => setFooterText(template.text)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300 dark:bg-slate-800 dark:hover:bg-emerald-950/40 dark:hover:text-emerald-300 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 transition-all cursor-pointer"
                >
                  {template.label}
                </button>
              ))}
            </div>
          </div>

          {/* Live Footer Preview */}
          <div className="p-4 bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-slate-200/80 dark:border-slate-700/80">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-2">
              👀 Live Footer Output Preview
            </span>
            <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-center text-xs text-slate-500 dark:text-slate-400 shadow-xs">
              <p className="leading-relaxed">{footerText || "No footer text set"}</p>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={isSavingFooter}
              className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white text-xs md:text-sm font-bold rounded-2xl shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {isSavingFooter ? "Saving Footer Text..." : "Save Footer Text"}
            </button>
          </div>
        </form>
      </div>

      {/* 4. GENERAL POOL DEFAULTS */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
        <div className="flex items-center gap-3 mb-6">
          <div className="p-3 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 rounded-2xl">
            <Sliders className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Global Pool Defaults</h3>
            <p className="text-xs text-slate-500">Configure default parameters for newly created pools</p>
          </div>
        </div>

        <form onSubmit={handleSaveSystemConfig} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Target Amount ($)</label>
            <input
              type="number"
              value={targetAmount}
              onChange={(e) => setTargetAmount(e.target.value === "" ? "" : Number(e.target.value))}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Min Contribution ($)</label>
            <input
              type="number"
              value={minContribution}
              onChange={(e) => setMinContribution(e.target.value === "" ? "" : Number(e.target.value))}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Max Participants</label>
            <input
              type="number"
              value={maxParticipants}
              onChange={(e) => setMaxParticipants(e.target.value === "" ? "" : Number(e.target.value))}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Timeout (Seconds)</label>
            <input
              type="number"
              value={timeoutSeconds}
              onChange={(e) => setTimeoutSeconds(e.target.value === "" ? "" : Number(e.target.value))}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Default Expected Return (%)</label>
            <input
              type="number"
              value={expectedReturn}
              onChange={(e) => setExpectedReturn(e.target.value === "" ? "" : Number(e.target.value))}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
              required
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-3 flex justify-end">
            <button
              type="submit"
              className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl transition-all shadow-md flex items-center gap-2 cursor-pointer"
            >
              <Save className="h-4 w-4" /> Save Default Settings
            </button>
          </div>
        </form>
      </div>

      {/* 3. PROCESSING TIMES */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
        <div className="flex items-center gap-3 mb-4">
          <div className="p-3 bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 rounded-2xl">
            <Clock className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Estimated Processing Times</h3>
            <p className="text-xs text-slate-500">Displayed on user deposit & withdrawal pages</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Deposit Processing Time</label>
            <input
              type="text"
              value={depTime}
              onChange={(e) => setDepTime(e.target.value)}
              placeholder="e.g. 5-15 minutes"
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Withdrawal Processing Time</label>
            <input
              type="text"
              value={withTime}
              onChange={(e) => setWithTime(e.target.value)}
              placeholder="e.g. 30-60 minutes"
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleSaveProcessingTimes}
            className="px-5 py-2 bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="h-4 w-4" /> Save Processing Times
          </button>
        </div>
      </div>
      </>
      )}
    </div>
  );
};

