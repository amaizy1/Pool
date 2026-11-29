import React, { useState, useEffect } from "react";
import bcrypt from "bcryptjs";
import { SupportMessage, UserProfile } from "../types";
import { 
  ShieldCheck, 
  ShieldAlert,
  User, 
  Lock, 
  Mail,
  ArrowRight, 
  Plus, 
  UserPlus,
  Sparkles, 
  Coins, 
  HelpCircle,
  TrendingUp,
  UserCheck,
  KeyRound,
  MessageSquare,
  X,
  CheckCircle2,
  PhoneCall,
  Send,
  Eye,
  EyeOff,
  Copy,
  Check,
  Search,
  RefreshCw,
  Clock
} from "lucide-react";
import { createSupportMessage, findSupportTicketByTrackingNumber, generateRecoveryTrackingNumber, findUserByEmailInFirestore, loginAdminWithPassword, loginTraderWithPin, normalizePhoneDigits, subscribeBrandingSettings, DEFAULT_BRANDING_SETTINGS, BrandingSettings } from "../firebaseService";
import { loginAdminAccount } from "../services/adminRbacService";

interface LoginPortalProps {
  users: UserProfile[];
  onCreateNewUser: (name: string, email: string, phone?: string) => Promise<any>;
  onLogin: (role: "admin" | "user", userId?: string, sessionToken?: string) => void;
  currentAdminPin?: string;
  brandingSettings?: BrandingSettings;
}

export const LoginPortal: React.FC<LoginPortalProps> = ({
  users,
  onCreateNewUser,
  onLogin,
  currentAdminPin = "1234",
  brandingSettings: propBranding,
}) => {
  const [activeMode, setActiveMode] = useState<"user" | "admin">("user");
  const [loginEmail, setLoginEmail] = useState<string>("");
  const [loginPin, setLoginPin] = useState<string>("");
  const [showUserPin, setShowUserPin] = useState<boolean>(false);
  const [adminEmail, setAdminEmail] = useState<string>("");
  const [adminPin, setAdminPin] = useState<string>("");
  const [adminError, setAdminError] = useState<string>("");
  const [branding, setBranding] = useState<BrandingSettings>(propBranding || DEFAULT_BRANDING_SETTINGS);

  useEffect(() => {
    if (propBranding) {
      setBranding(propBranding);
    }
  }, [propBranding]);

  useEffect(() => {
    const unsub = subscribeBrandingSettings((b) => {
      setBranding(b);
    });
    return () => unsub();
  }, []);
  
  // Create profile state
  const [showRegisterForm, setShowRegisterForm] = useState(false);
  const [newUserName, setNewUserName] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPhone, setNewUserPhone] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [registerError, setRegisterError] = useState("");

  // Newly Created Trader Account PIN Display Modal State
  const [createdAccountModal, setCreatedAccountModal] = useState<{
    name: string;
    email: string;
    phone?: string;
    pin: string;
    userId?: string;
  } | null>(null);
  const [copiedNewPin, setCopiedNewPin] = useState(false);

  // Forgot Login ID Support Modal State
  const [showForgotLoginModal, setShowForgotLoginModal] = useState(false);
  const [forgotModalTab, setForgotModalTab] = useState<"request" | "track">("request");
  const [recoveryName, setRecoveryName] = useState("");
  const [recoveryContact, setRecoveryContact] = useState("");
  const [recoveryDetails, setRecoveryDetails] = useState("");
  const [isSubmittingRecovery, setIsSubmittingRecovery] = useState(false);
  const [recoverySuccessMsg, setRecoverySuccessMsg] = useState("");
  const [recoveryTrackingNumber, setRecoveryTrackingNumber] = useState("");
  const [copiedTrackingNo, setCopiedTrackingNo] = useState(false);
  const [copiedReplyIdx, setCopiedReplyIdx] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState("");

  // Track Admin Reply by Tracking Number State
  const [trackInput, setTrackInput] = useState("");
  const [isTrackingLookup, setIsTrackingLookup] = useState(false);
  const [trackedTicket, setTrackedTicket] = useState<SupportMessage | null>(null);
  const [trackLookupError, setTrackLookupError] = useState("");
  const [savedRecentTrackingNo, setSavedRecentTrackingNo] = useState<string>(() => {
    try {
      return localStorage.getItem("last_recovery_tracking_id") || "";
    } catch {
      return "";
    }
  });

  const [isLoggingInUser, setIsLoggingInUser] = useState(false);

  const handleUserLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = loginEmail.trim().toLowerCase();
    const cleanPin = loginPin.trim();

    if (!cleanEmail) {
      setRegisterError("Please enter your registered email address.");
      return;
    }
    if (!cleanPin) {
      setRegisterError("Please enter your 6–8 digit login PIN.");
      return;
    }

    setIsLoggingInUser(true);
    setRegisterError("");

    try {
      // Authenticate via loginTraderWithPin (tries API first, seamlessly falls back to direct client Firestore verification on static hosting like Vercel)
      const res = await loginTraderWithPin(cleanEmail, cleanPin);

      if (res.success && res.user) {
        setRegisterError("");
        setLoginPin("");
        onLogin("user", res.user.id);
      } else {
        setRegisterError(res.message || "Invalid Email or PIN.");
      }
    } catch (err: any) {
      console.error("Trader PIN login error:", err);
      setRegisterError(err.message || "Failed to log in. Please check your credentials or contact Admin.");
    } finally {
      setIsLoggingInUser(false);
    }
  };

  const [isLoggingInAdmin, setIsLoggingInAdmin] = useState(false);

  const handleAdminLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const pin = adminPin.trim();
    const cleanEmail = adminEmail.trim().toLowerCase();

    if (!pin) {
      setAdminError("Please enter Password or Security PIN.");
      return;
    }
    setIsLoggingInAdmin(true);
    setAdminError("");

    try {
      if (cleanEmail) {
        // Individual Staff / Admin login
        const res = await loginAdminAccount(cleanEmail, pin);
        if (res.success) {
          setAdminPin("");
          onLogin("admin", res.account.id || "admin", res.sessionToken);
        }
      } else {
        // Master Admin Password fallback
        const res = await loginAdminWithPassword(pin);
        if (res.success) {
          setAdminPin("");
          onLogin("admin", "admin", res.sessionToken);
        }
      }
    } catch (err: any) {
      const errMsg = err?.message || "";
      if (errMsg.includes("Quota limit exceeded") || errMsg.includes("quota") || errMsg.includes("firestore.googleapis.com")) {
        // Fallback check against cached hashes if network/quota is unreachable
        const cachedPassHash = typeof localStorage !== "undefined" ? localStorage.getItem("admin_password_hash") : null;
        const cachedPinHash = typeof localStorage !== "undefined" ? localStorage.getItem("admin_pin_hash") : null;
        let isFallbackValid = false;

        if (cachedPassHash && bcrypt.compareSync(pin, cachedPassHash)) {
          isFallbackValid = true;
        } else if (cachedPinHash && bcrypt.compareSync(pin, cachedPinHash)) {
          isFallbackValid = true;
        } else if (!cachedPassHash && !cachedPinHash && (pin === "Admin@1234" || pin === "123456")) {
          // Initial default credentials if no custom password/PIN was ever set
          isFallbackValid = true;
        }

        if (isFallbackValid) {
          setAdminPin("");
          onLogin("admin", "admin", "offline_fallback_session");
          return;
        }
        setAdminError("Invalid Admin credentials. Access denied.");
      } else {
        setAdminError(errMsg || "Invalid Admin or Staff credentials. Access denied.");
      }
    } finally {
      setIsLoggingInAdmin(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = newUserEmail.trim().toLowerCase();
    const cleanPhone = newUserPhone.trim();

    if (!newUserName.trim() || !cleanEmail) {
      setRegisterError("Please fill in all required fields.");
      return;
    }

    if (!cleanPhone) {
      setRegisterError("Please enter your Mobile Number for account verification.");
      return;
    }

    // Combine users list from props and cached users from localStorage for comprehensive duplicate check
    let allKnownUsers = [...users];
    try {
      const cached = localStorage.getItem("cached_users");
      if (cached) {
        const parsed: UserProfile[] = JSON.parse(cached);
        parsed.forEach((cu) => {
          if (!allKnownUsers.some((u) => u.id === cu.id)) {
            allKnownUsers.push(cu);
          }
        });
      }
    } catch {}

    // Pre-check if an account with this email already exists
    const existingUser = allKnownUsers.find((u) => u.email && u.email.trim().toLowerCase() === cleanEmail);
    if (existingUser) {
      setRegisterError(`An account with email "${cleanEmail}" is already registered! Ek email se ek hi account ban sakta hai. (एक ई-मेल से केवल एक ही अकाउंट हो सकता है)`);
      return;
    }

    // Pre-check if an account with this mobile number already exists
    const normPhone = normalizePhoneDigits(cleanPhone);
    if (normPhone) {
      const existingPhoneUser = allKnownUsers.find(
        (u) => u.phone && normalizePhoneDigits(u.phone) === normPhone
      );
      if (existingPhoneUser) {
        setRegisterError(`Mobile number "${cleanPhone}" is already registered to another account! Ek mobile number se ek hi account ban sakta hai. (एक मोबाइल नंबर से केवल एक ही अकाउंट हो सकता है)`);
        return;
      }
    }

    setIsCreating(true);
    setRegisterError("");
    try {
      // Create user. This will update the user list in App.tsx
      const result: any = await onCreateNewUser(newUserName, newUserEmail, cleanPhone);
      const createdPin = result?.pin;
      const createdUser = result?.user;

      setNewUserName("");
      setNewUserEmail("");
      setNewUserPhone("");
      setShowRegisterForm(false);

      if (createdPin) {
        // Auto-fill login inputs so user can login instantly
        setLoginEmail(cleanEmail);
        setLoginPin(createdPin);

        setCreatedAccountModal({
          name: newUserName.trim(),
          email: cleanEmail,
          phone: cleanPhone,
          pin: createdPin,
          userId: createdUser?.id
        });
      }
    } catch (err: any) {
      const errMsg = err?.message || "";
      if (errMsg.includes("Quota limit exceeded") || errMsg.includes("quota") || errMsg.includes("firestore.googleapis.com")) {
        // Registration already succeeded locally via App.tsx fallback, so hide technical error
        setRegisterError("");
        setShowRegisterForm(false);
      } else {
        setRegisterError(errMsg || "Failed to create profile.");
      }
    } finally {
      setIsCreating(false);
    }
  };

  const handleForgotLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recoveryName.trim() || !recoveryContact.trim()) {
      setRecoveryError("Please enter your full name and contact phone or email.");
      return;
    }
    setIsSubmittingRecovery(true);
    setRecoveryError("");
    setRecoverySuccessMsg("");
    setRecoveryTrackingNumber("");

    try {
      // Generate a unique tracking number (verify no collision in Firestore)
      let trackingNo = generateRecoveryTrackingNumber();
      for (let attempt = 0; attempt < 3; attempt++) {
        const existing = await findSupportTicketByTrackingNumber(trackingNo);
        if (!existing) break;
        trackingNo = generateRecoveryTrackingNumber();
      }

      const fullMsg = `ACCOUNT RECOVERY REQUEST (Forgot Login ID)\n\n• Tracking Number: ${trackingNo}\n• Trader Name: ${recoveryName.trim()}\n• Contact Info: ${recoveryContact.trim()}\n• Account Details / History: ${recoveryDetails.trim() || "Not provided"}\n• Request Time: ${new Date().toLocaleString()}`;

      await createSupportMessage(
        "guest_recovery_" + Date.now(),
        recoveryContact.trim(),
        recoveryName.trim(),
        `🔑 FORGOT LOGIN ID [${trackingNo}]`,
        fullMsg,
        trackingNo
      );

      setRecoveryTrackingNumber(trackingNo);
      setSavedRecentTrackingNo(trackingNo);
      setTrackInput(trackingNo);
      try {
        localStorage.setItem("last_recovery_tracking_id", trackingNo);
      } catch {
        // ignore storage errors
      }
      setRecoverySuccessMsg("✅ Recovery Request Sent to Admin! Save your unique Tracking Number below to check Admin's reply anytime.");
      setRecoveryName("");
      setRecoveryContact("");
      setRecoveryDetails("");
    } catch (err: any) {
      setRecoveryError(err.message || "Failed to submit support request. Please try again.");
    } finally {
      setIsSubmittingRecovery(false);
    }
  };

  const handleTrackRecoveryTicket = async (e?: React.FormEvent, explicitCode?: string) => {
    if (e) e.preventDefault();
    const queryCode = (explicitCode !== undefined ? explicitCode : trackInput).trim();
    if (!queryCode) {
      setTrackLookupError("Please enter your Tracking Number (e.g. REC-482917).");
      setTrackedTicket(null);
      return;
    }

    setIsTrackingLookup(true);
    setTrackLookupError("");
    try {
      const found = await findSupportTicketByTrackingNumber(queryCode);
      if (!found) {
        setTrackedTicket(null);
        setTrackLookupError("No recovery request found for this Tracking Number. Please double-check and try again.");
      } else {
        setTrackedTicket(found);
        if (found.trackingNumber) {
          setTrackInput(found.trackingNumber);
        }
      }
    } catch (err: any) {
      setTrackLookupError(err.message || "Unable to fetch tracking status. Please try again.");
    } finally {
      setIsTrackingLookup(false);
    }
  };

  const handleCopyTracking = (val: string) => {
    try {
      navigator.clipboard.writeText(val);
      setCopiedTrackingNo(true);
      setTimeout(() => setCopiedTrackingNo(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCopyReplyText = (val: string, key: string) => {
    try {
      navigator.clipboard.writeText(val);
      setCopiedReplyIdx(key);
      setTimeout(() => setCopiedReplyIdx(null), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-4 transition-colors duration-200">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl shadow-xl overflow-hidden animate-fade-in">
        {/* Top Accent Graphic */}
        <div className="relative bg-gradient-to-r from-indigo-600 to-indigo-800 p-8 text-center text-white">
          <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:14px_24px] opacity-20"></div>
          
          <div className="inline-flex p-3 bg-white/15 backdrop-blur-md rounded-2xl mb-4 text-white shadow-inner">
            <TrendingUp className="h-7 w-7 animate-pulse" />
          </div>
          
          <h1 className="text-xl font-black tracking-tight font-display">
            {branding.appTitle || "Shared Trade Pool"}
          </h1>
          <p className="text-xs text-indigo-200 font-bold tracking-widest uppercase mt-1">
            {branding.loginTagline || branding.appTagline || "Sandbox Trading Terminal"}
          </p>
        </div>

        {/* Mode Selector Tabs */}
        <div className="flex border-b border-slate-100 dark:border-slate-800 p-2 bg-slate-50/50 dark:bg-slate-900/50">
          <button
            onClick={() => {
              setActiveMode("user");
              setAdminError("");
            }}
            className={`flex-1 flex items-center justify-center gap-1.5 py-3 rounded-2xl text-xs font-bold active:scale-[0.97] transition-all duration-75 cursor-pointer ${
              activeMode === "user"
                ? "bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs border border-slate-200/40 dark:border-slate-700/50"
                : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300"
            }`}
          >
            <User className="h-4 w-4" />
            Trader Login
          </button>
          <button
            onClick={() => {
              setActiveMode("admin");
              setRegisterError("");
            }}
            className={`flex-1 flex items-center justify-center gap-1.5 py-3 rounded-2xl text-xs font-bold active:scale-[0.97] transition-all duration-75 cursor-pointer ${
              activeMode === "admin"
                ? "bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs border border-slate-200/40 dark:border-slate-700/50"
                : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300"
            }`}
          >
            <ShieldCheck className="h-4 w-4" />
            Admin & HR Deck Access
          </button>
        </div>

        {/* Content Box */}
        <div className="p-8">
          {activeMode === "user" ? (
            <div>
              {!showRegisterForm ? (
                <form onSubmit={handleUserLoginSubmit} className="space-y-5">
                  <div>
                    <div className="flex justify-between items-center mb-2">
                      <label className="block text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                        Registered Trader Email
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setShowForgotLoginModal(true);
                          setRecoveryError("");
                          setRecoverySuccessMsg("");
                        }}
                        className="text-[11px] font-bold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <KeyRound className="h-3 w-3 text-amber-500" />
                        <span>Forgot Login ID?</span>
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        id="login-email-input"
                        type="email"
                        required
                        value={loginEmail}
                        onChange={(e) => {
                          setLoginEmail(e.target.value);
                          setRegisterError("");
                        }}
                        placeholder="e.g. ramesh@example.com"
                        className="w-full pl-10 pr-4 py-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
                      />
                      <UserCheck className="absolute left-3.5 top-3.5 h-4.5 w-4.5 text-slate-400 dark:text-slate-500" />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between items-center mb-1.5">
                      <label className="block text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                        Login PIN (6–8 Digits)
                      </label>
                    </div>
                    <div className="relative">
                      <input
                        id="login-pin-input"
                        type={showUserPin ? "text" : "password"}
                        required
                        maxLength={8}
                        value={loginPin}
                        onChange={(e) => {
                          setLoginPin(e.target.value.replace(/\D/g, ""));
                          setRegisterError("");
                        }}
                        placeholder="Enter 6–8 digit PIN"
                        className="w-full pl-10 pr-10 py-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500 font-mono font-bold tracking-widest"
                      />
                      <KeyRound className="absolute left-3.5 top-3.5 h-4.5 w-4.5 text-slate-400 dark:text-slate-500" />
                      <button
                        type="button"
                        onClick={() => setShowUserPin(!showUserPin)}
                        className="absolute right-3.5 top-3.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showUserPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  {registerError && (
                    <div className="space-y-2">
                      <p className="text-[11px] font-semibold text-rose-500 dark:text-rose-400 bg-rose-50/50 dark:bg-rose-950/20 px-3 py-2.5 rounded-xl border border-rose-100 dark:border-rose-900/40">
                        {registerError}
                      </p>
                      {registerError.includes("No trader profile found") && (
                        <button
                          type="button"
                          onClick={() => {
                            const emailPrefix = loginEmail.split("@")[0].replace(/[0-9_.-]/g, "");
                            const suggestedName = emailPrefix ? emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1) : "";
                            setNewUserName(suggestedName);
                            setNewUserEmail(loginEmail);
                            setShowRegisterForm(true);
                            setRegisterError("");
                          }}
                          className="w-full flex items-center justify-center gap-2 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs cursor-pointer transition-all active:scale-[0.98]"
                        >
                          <UserPlus className="h-4 w-4" />
                          <span>✨ Create Account for "{loginEmail}" Now</span>
                        </button>
                      )}
                    </div>
                  )}

                  <button
                    id="login-trader-btn"
                    type="submit"
                    disabled={isLoggingInUser}
                    className="w-full flex items-center justify-center gap-2 py-3 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-850 text-white text-xs font-bold rounded-2xl transition-all shadow-md shadow-indigo-500/15 cursor-pointer hover:shadow-indigo-500/25 active:scale-[0.97] duration-75 disabled:opacity-50"
                  >
                    {isLoggingInUser ? (
                      <>
                        <Sparkles className="h-4 w-4 animate-spin" />
                        <span>Verifying Trader Account...</span>
                      </>
                    ) : (
                      <>
                        Enter Trading Desk
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>

                  <div className="bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/40 rounded-2xl p-3 flex items-center gap-2.5">
                    <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="text-[10.5px] font-semibold text-emerald-800 dark:text-emerald-300">
                      🔒 Privacy Protection Active: Full email addresses are masked (e.g. <span className="font-mono font-bold">r***h@e***.com</span>) on public trade pools to secure your account.
                    </span>
                  </div>

                  {/* Register Toggle */}
                  <div className="pt-4 border-t border-slate-100 dark:border-slate-800 text-center">
                    <button
                      id="toggle-register-form-btn"
                      type="button"
                      onClick={() => {
                        setShowRegisterForm(true);
                        setRegisterError("");
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline active:scale-95 transition-all duration-75 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Create New Trader Account
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleRegisterSubmit} className="space-y-4">
                  <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 font-display">
                    Create Trader Account
                  </h3>
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 leading-normal">
                    Register a new account with ₹0 starting balance. Deposit funds into your wallet to participate in trade pools.
                  </p>

                  <div className="space-y-3">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-1.5">
                        Full Name
                      </label>
                      <input
                        id="reg-user-name"
                        type="text"
                        required
                        value={newUserName}
                        onChange={(e) => setNewUserName(e.target.value)}
                        placeholder="e.g. Ramesh Kumar"
                        className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-1.5">
                        Email Address
                      </label>
                      <input
                        id="reg-user-email"
                        type="email"
                        required
                        value={newUserEmail}
                        onChange={(e) => setNewUserEmail(e.target.value)}
                        placeholder="ramesh@example.com"
                        className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-1.5">
                        Mobile Number (For Verification)
                      </label>
                      <input
                        id="reg-user-phone"
                        type="tel"
                        required
                        value={newUserPhone}
                        onChange={(e) => setNewUserPhone(e.target.value)}
                        placeholder="e.g. 9876543210"
                        className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500 font-mono"
                      />
                      <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-1">
                        Admin will send your 6-digit verification PIN to this mobile number.
                      </p>
                    </div>
                  </div>

                  {registerError && (
                    <p className="text-[11px] font-semibold text-rose-500 dark:text-rose-400 bg-rose-50/50 dark:bg-rose-950/20 px-3 py-2 rounded-xl border border-rose-100 dark:border-rose-900/40">
                      {registerError}
                    </p>
                  )}

                  <div className="flex gap-2.5 pt-2">
                    <button
                      id="cancel-reg-btn"
                      type="button"
                      disabled={isCreating}
                      onClick={() => {
                        setShowRegisterForm(false);
                        setRegisterError("");
                      }}
                      className="flex-1 py-2.5 border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 text-xs font-semibold rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 active:scale-[0.97] transition-all duration-75 cursor-pointer disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      id="submit-reg-btn"
                      type="submit"
                      disabled={isCreating}
                      className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 active:scale-[0.97] text-white text-xs font-bold rounded-xl transition-all duration-75 cursor-pointer disabled:opacity-50"
                    >
                      {isCreating ? "Creating..." : "Create & Login"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : (
            <form onSubmit={handleAdminLoginSubmit} className="space-y-4">
              <div className="p-3 bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 rounded-2xl text-[11px] text-slate-700 dark:text-slate-300 space-y-1">
                <div className="font-bold flex items-center gap-1.5 text-slate-900 dark:text-slate-100">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
                  <span>Authorized HR Staff & Admin Portal</span>
                </div>
                <p className="text-slate-500 dark:text-slate-400 text-[10px] leading-snug">
                  Please sign in with your registered Staff / Admin email address and password.
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-1.5">
                  Staff / Admin Email
                </label>
                <div className="relative">
                  <input
                    id="admin-login-email"
                    type="email"
                    value={adminEmail}
                    onChange={(e) => {
                      setAdminEmail(e.target.value);
                      setAdminError("");
                    }}
                    placeholder="Enter your registered email address"
                    className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
                  />
                  <Mail className="absolute left-3.5 top-3 h-4 w-4 text-slate-400 dark:text-slate-500" />
                </div>
              </div>

              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label className="block text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                    Password / Security PIN
                  </label>
                </div>
                <div className="relative">
                  <input
                    id="admin-login-pin"
                    type="password"
                    required
                    value={adminPin}
                    onChange={(e) => {
                      setAdminPin(e.target.value);
                      setAdminError("");
                    }}
                    placeholder="Enter your Password or Security PIN"
                    className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500 font-mono tracking-wider"
                  />
                  <Lock className="absolute left-3.5 top-3 h-4 w-4 text-slate-400 dark:text-slate-500" />
                </div>
              </div>

              {adminError && (
                <div className="p-3 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 rounded-xl text-[11px] font-medium text-rose-800 dark:text-rose-300 flex items-start gap-2 animate-shake">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
                  <div className="leading-relaxed">
                    {adminError}
                  </div>
                </div>
              )}

              <button
                id="login-admin-btn"
                type="submit"
                disabled={isLoggingInAdmin}
                className="w-full flex items-center justify-center gap-2 py-3 bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 text-xs font-bold rounded-2xl transition-all shadow-md cursor-pointer active:scale-[0.97] duration-75 disabled:opacity-50"
              >
                {isLoggingInAdmin ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white dark:border-slate-900 border-t-transparent rounded-full animate-spin" />
                    Authenticating Securely...
                  </>
                ) : (
                  <>
                    Access Admin Terminal
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>

              <div className="bg-slate-50 dark:bg-slate-950/40 border border-slate-100 dark:border-slate-800/80 rounded-2xl p-4 flex gap-3 items-start mt-2">
                <ShieldCheck className="h-4.5 w-4.5 text-indigo-500 shrink-0 mt-0.5" />
                <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  <strong>Zero-Trust Secure Terminal:</strong> Protected by bcrypt password hashing, 5-attempt lockout (30 min), single active session enforcement, and 6-digit Security PIN verification for sensitive actions.
                </div>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Forgot Login ID / Account Recovery Support Modal */}
      {showForgotLoginModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl relative flex flex-col gap-4">
            {/* Modal Header */}
            <div className="flex justify-between items-start border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-amber-100 dark:bg-amber-950/80 text-amber-600 dark:text-amber-400 rounded-xl">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 font-display">
                    Forgot Login ID? / Help Desk
                  </h3>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    लॉगिन आईडी सहायता • Admin Help Support
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowForgotLoginModal(false)}
                className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg text-slate-400 transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* 2-Tab Switcher: New Request vs Track Admin Reply */}
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 rounded-2xl">
              <button
                type="button"
                onClick={() => setForgotModalTab("request")}
                className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  forgotModalTab === "request"
                    ? "bg-amber-600 text-white shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                }`}
              >
                <Send className="h-3.5 w-3.5" />
                <span>New Request</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setForgotModalTab("track");
                  if (!trackInput && savedRecentTrackingNo) {
                    setTrackInput(savedRecentTrackingNo);
                  }
                }}
                className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  forgotModalTab === "track"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                }`}
              >
                <Search className="h-3.5 w-3.5" />
                <span>Track Admin Reply</span>
              </button>
            </div>

            {forgotModalTab === "request" ? (
              <>
                {/* Description Card */}
                <div className="bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/60 dark:border-amber-900/40 rounded-xl p-3 text-[11px] text-amber-900 dark:text-amber-300 leading-relaxed font-medium">
                  💡 <strong>Account Recovery Note:</strong> अगर आप अपनी पंजीकृत ईमेल / आईडी भूल गए हैं, तो नीचे अपना नाम, मोबाइल/संपर्क नंबर और खाता विवरण दर्ज करके एडमिन को भेजें। आपको एक <strong>Unique Tracking Number</strong> मिलेगा जिससे आप <strong>Track Admin Reply</strong> में एडमिन का जवाब देख सकते हैं।
                </div>

                {recoverySuccessMsg ? (
                  <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-emerald-900 dark:text-emerald-200 rounded-2xl p-4 flex flex-col gap-3 items-center text-center my-1">
                    <div className="p-2.5 bg-emerald-100 dark:bg-emerald-950/80 text-emerald-600 dark:text-emerald-400 rounded-full">
                      <CheckCircle2 className="h-6 w-6" />
                    </div>
                    <p className="text-xs font-bold leading-relaxed">
                      {recoverySuccessMsg}
                    </p>

                    {recoveryTrackingNumber && (
                      <div className="w-full p-3.5 bg-white dark:bg-slate-950 border-2 border-dashed border-amber-400/80 dark:border-amber-600/70 rounded-2xl flex flex-col items-center gap-2">
                        <span className="text-[10px] font-extrabold uppercase tracking-widest text-amber-600 dark:text-amber-400">
                          Your Unique Tracking Number
                        </span>
                        <div className="text-2xl font-mono font-black tracking-widest text-slate-900 dark:text-white select-all">
                          {recoveryTrackingNumber}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyTracking(recoveryTrackingNumber)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/80 dark:hover:bg-amber-900 text-amber-800 dark:text-amber-200 rounded-xl text-[11px] font-bold transition-colors cursor-pointer"
                        >
                          {copiedTrackingNo ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                              <span>Tracking Number Copied!</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              <span>Copy Tracking Number</span>
                            </>
                          )}
                        </button>
                        <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-relaxed">
                          इस नंबर को सेव या स्क्रीनशॉट कर लें। इसी से <strong>Track Admin Reply</strong> में एडमिन का रिप्लाई दिखेगा।
                        </p>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2 w-full pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setForgotModalTab("track");
                          if (recoveryTrackingNumber) {
                            setTrackInput(recoveryTrackingNumber);
                            handleTrackRecoveryTicket(undefined, recoveryTrackingNumber);
                          }
                        }}
                        className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs transition-all shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <Search className="h-3.5 w-3.5" />
                        <span>Check Admin Reply</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRecoverySuccessMsg("");
                          setRecoveryTrackingNumber("");
                          setShowForgotLoginModal(false);
                        }}
                        className="px-4 py-2.5 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold rounded-xl text-xs hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleForgotLoginSubmit} className="space-y-3.5">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                        Your Full Name (आपका नाम) *
                      </label>
                      <input
                        type="text"
                        required
                        value={recoveryName}
                        onChange={(e) => setRecoveryName(e.target.value)}
                        placeholder="e.g. Ramesh Kumar"
                        className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                        Contact Phone Number or Email (संपर्क नंबर / ईमेल) *
                      </label>
                      <input
                        type="text"
                        required
                        value={recoveryContact}
                        onChange={(e) => setRecoveryContact(e.target.value)}
                        placeholder="e.g. 9876543210 or alternate@gmail.com"
                        className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                        Account Details / History (खाता विवरण / UTR या बैलेंस)
                      </label>
                      <textarea
                        rows={2}
                        value={recoveryDetails}
                        onChange={(e) => setRecoveryDetails(e.target.value)}
                        placeholder="e.g. Registered around 10 July, balance approx ₹500, deposited via UPI Ref 41829..."
                        className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500 font-medium resize-none"
                      />
                    </div>

                    {recoveryError && (
                      <p className="text-[11px] font-semibold text-rose-500 dark:text-rose-400 bg-rose-50/50 dark:bg-rose-950/20 px-3 py-2 rounded-xl border border-rose-100 dark:border-rose-900/40">
                        {recoveryError}
                      </p>
                    )}

                    <div className="flex gap-2.5 pt-2">
                      <button
                        type="button"
                        onClick={() => setShowForgotLoginModal(false)}
                        className="flex-1 py-2.5 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 text-xs font-bold rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 active:scale-[0.97] transition-all cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isSubmittingRecovery}
                        className="flex-1 py-2.5 bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-500 hover:to-amber-600 text-white text-xs font-bold rounded-xl active:scale-[0.97] transition-all cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5 shadow-md"
                      >
                        {isSubmittingRecovery ? (
                          <span className="flex items-center gap-1">
                            <span className="h-3 w-3 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                            Sending...
                          </span>
                        ) : (
                          <>
                            <Send className="h-3.5 w-3.5" />
                            <span>Send to Admin</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                )}
              </>
            ) : (
              /* TAB 2: TRACK ADMIN REPLY BY UNIQUE TRACKING NUMBER */
              <div className="space-y-3.5">
                <form onSubmit={handleTrackRecoveryTicket} className="space-y-2.5">
                  <label className="block text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                    Enter Your Tracking Number (ट्रैकिंग नंबर डालें)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={trackInput}
                      onChange={(e) => setTrackInput(e.target.value.toUpperCase())}
                      placeholder="e.g. REC-482917"
                      className="flex-1 px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-mono font-bold tracking-wider uppercase text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="submit"
                      disabled={isTrackingLookup}
                      className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-xs transition-all cursor-pointer flex items-center gap-1.5 shrink-0"
                    >
                      {isTrackingLookup ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Search className="h-3.5 w-3.5" />
                      )}
                      <span>Check</span>
                    </button>
                  </div>

                  {savedRecentTrackingNo && (
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="text-slate-400">Saved on this device:</span>
                      <button
                        type="button"
                        onClick={() => {
                          setTrackInput(savedRecentTrackingNo);
                          handleTrackRecoveryTicket(undefined, savedRecentTrackingNo);
                        }}
                        className="px-2 py-0.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800 rounded-lg font-mono font-bold hover:bg-indigo-100 dark:hover:bg-indigo-900/60 cursor-pointer"
                      >
                        {savedRecentTrackingNo}
                      </button>
                    </div>
                  )}
                </form>

                {trackLookupError && (
                  <p className="text-[11px] font-semibold text-rose-500 dark:text-rose-400 bg-rose-50/60 dark:bg-rose-950/20 px-3 py-2.5 rounded-xl border border-rose-200/60 dark:border-rose-900/40">
                    {trackLookupError}
                  </p>
                )}

                {trackedTicket && (() => {
                  const adminReplies = Array.isArray(trackedTicket.thread)
                    ? trackedTicket.thread.filter((t) => t && t.sender === "ADMIN" && t.text)
                    : [];
                  const hasAdminReply = adminReplies.length > 0 || Boolean(trackedTicket.adminReply);

                  return (
                    <div className="p-4 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-2xl space-y-3">
                      <div className="flex items-center justify-between gap-2 flex-wrap pb-2.5 border-b border-slate-200/80 dark:border-slate-800">
                        <div>
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">
                            Tracking ID
                          </span>
                          <span className="text-xs font-mono font-black text-indigo-600 dark:text-indigo-400">
                            {trackedTicket.trackingNumber || trackInput}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                              trackedTicket.status === "RESOLVED"
                                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                                : trackedTicket.status === "IN_PROGRESS"
                                  ? "bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300"
                                  : "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300"
                            }`}
                          >
                            {trackedTicket.status === "RESOLVED"
                              ? "Resolved"
                              : trackedTicket.status === "IN_PROGRESS"
                                ? "In Progress"
                                : "Pending Review"}
                          </span>

                          <button
                            type="button"
                            onClick={() => handleTrackRecoveryTicket(undefined, trackedTicket.trackingNumber || trackInput)}
                            disabled={isTrackingLookup}
                            className="p-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-indigo-400 rounded-lg text-slate-500 hover:text-indigo-600 dark:text-slate-400 cursor-pointer"
                            title="Refresh Admin Reply"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 ${isTrackingLookup ? "animate-spin" : ""}`} />
                          </button>
                        </div>
                      </div>

                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
                        <span>Name: <strong className="text-slate-800 dark:text-slate-200">{trackedTicket.userName || "Trader"}</strong></span>
                        <span className="font-mono text-[10px]">
                          {trackedTicket.createdAt ? new Date(trackedTicket.createdAt).toLocaleDateString() : ""}
                        </span>
                      </div>

                      {/* Admin Reply Display */}
                      {hasAdminReply ? (
                        <div className="space-y-2.5">
                          <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 text-[11px] font-extrabold uppercase tracking-wider">
                            <ShieldCheck className="h-4 w-4 shrink-0" />
                            <span>Admin Reply Received</span>
                          </div>

                          {adminReplies.length > 0 ? (
                            adminReplies.map((reply, idx) => (
                              <div
                                key={reply.id || idx}
                                className="p-3 bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 rounded-xl space-y-2"
                              >
                                <div className="flex items-center justify-between gap-2 text-[10px] text-emerald-700 dark:text-emerald-300 font-bold">
                                  <span>{reply.senderName || "Support Admin"}</span>
                                  <div className="flex items-center gap-2">
                                    {reply.timestamp && (
                                      <span className="font-mono font-normal opacity-80">
                                        {new Date(reply.timestamp).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleCopyReplyText(reply.text, String(reply.id || idx))}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-emerald-200/70 dark:bg-emerald-900/70 rounded text-[10px] font-bold cursor-pointer"
                                    >
                                      {copiedReplyIdx === String(reply.id || idx) ? (
                                        <>
                                          <Check className="h-2.5 w-2.5" />
                                          <span>Copied</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="h-2.5 w-2.5" />
                                          <span>Copy</span>
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </div>
                                <p className="text-xs text-slate-900 dark:text-slate-100 whitespace-pre-wrap leading-relaxed font-medium select-text">
                                  {reply.text}
                                </p>
                              </div>
                            ))
                          ) : (
                            <div className="p-3 bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 rounded-xl space-y-2">
                              <div className="flex items-center justify-between gap-2 text-[10px] text-emerald-700 dark:text-emerald-300 font-bold">
                                <span>Support Admin</span>
                                <button
                                  type="button"
                                  onClick={() => handleCopyReplyText(trackedTicket.adminReply || "", "single")}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-emerald-200/70 dark:bg-emerald-900/70 rounded text-[10px] font-bold cursor-pointer"
                                >
                                  {copiedReplyIdx === "single" ? (
                                    <>
                                      <Check className="h-2.5 w-2.5" />
                                      <span>Copied</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-2.5 w-2.5" />
                                      <span>Copy</span>
                                    </>
                                  )}
                                </button>
                              </div>
                              <p className="text-xs text-slate-900 dark:text-slate-100 whitespace-pre-wrap leading-relaxed font-medium select-text">
                                {trackedTicket.adminReply}
                              </p>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="p-3.5 bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-900/50 rounded-xl flex items-start gap-2.5">
                          <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                          <div className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                            <p className="font-bold">Waiting for Admin Reply...</p>
                            <p className="opacity-85 mt-0.5">
                              आपकी रिक्वेस्ट एडमिन को मिल गई है। कृपया थोड़ी देर बाद <strong>Refresh</strong> बटन दबाकर एडमिन का रिप्लाई चेक करें।
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Newly Created Trader Account - Unique Login PIN Display Modal */}
      {createdAccountModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white dark:bg-slate-900 border border-emerald-500/40 dark:border-emerald-500/40 rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-5 text-center relative overflow-hidden">
            <div className="absolute top-0 inset-x-0 h-1.5 bg-gradient-to-r from-emerald-500 via-teal-500 to-indigo-500" />

            <div className="w-14 h-14 bg-emerald-500/10 text-emerald-500 rounded-full flex items-center justify-center mx-auto border border-emerald-500/20">
              <KeyRound className="h-7 w-7" />
            </div>

            <div>
              <span className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 px-2.5 py-0.5 rounded-full text-xs font-bold font-mono">
                🎉 Account Created Successfully!
              </span>
              <h3 className="text-xl font-black text-slate-900 dark:text-white mt-2">
                Your Secret 6-Digit Login PIN
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Trader account registered for <strong className="text-slate-800 dark:text-slate-200">{createdAccountModal.name}</strong> ({createdAccountModal.email})
              </p>
            </div>

            {/* Generated PIN Box */}
            <div className="p-4 bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
              <span className="text-[11px] uppercase tracking-wider font-bold text-slate-400">
                Your Unique 6-Digit Login PIN
              </span>
              <div className="text-4xl font-mono font-black tracking-widest text-emerald-600 dark:text-emerald-400 py-1">
                {createdAccountModal.pin}
              </div>
              <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                🔑 Note down or screenshot this PIN! You will use your Email (<strong>{createdAccountModal.email}</strong>) and this 6-digit PIN to log into your account.
              </p>
            </div>

            {/* Actions: Copy PIN & WhatsApp */}
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(createdAccountModal.pin);
                  setCopiedNewPin(true);
                  setTimeout(() => setCopiedNewPin(false), 2000);
                }}
                className="flex-1 py-2.5 px-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedNewPin ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" />
                    <span>Copy PIN</span>
                  </>
                )}
              </button>

              {createdAccountModal.phone && (
                <a
                  href={`https://wa.me/${createdAccountModal.phone.replace(/\D/g, "")}?text=${encodeURIComponent(
                    `Hi ${createdAccountModal.name}, your Trader Account was created successfully! Your 6-digit Login PIN is: ${createdAccountModal.pin}. Login Email: ${createdAccountModal.email}.`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="py-2.5 px-3 bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <PhoneCall className="h-4 w-4" />
                  <span>Send WhatsApp</span>
                </a>
              )}
            </div>

            {/* Auto-Fill & Enter Trading Desk Button */}
            <button
              type="button"
              onClick={() => {
                const userId = createdAccountModal.userId;
                setCreatedAccountModal(null);
                if (userId) {
                  onLogin("user", userId);
                }
              }}
              className="w-full py-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-xl text-sm font-bold shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-98"
            >
              <span>Auto-Fill & Enter Trading Desk</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
