// Admin Panel Master Component - 100% Modular & Production Ready
import React, { useState, useEffect } from "react";
import { 
  AdminConfig, TradePool, WalletTransaction, UserProfile, SupportMessage, 
  PaymentDetails, PaymentGateway, AlternativePaymentOption, SoloTradingConfig, AdminUserAccount, WalletLimits,
  AdminAuditLog, SoloTrade, StaffPermission 
} from "../../types";
import { MarketDebugPanel } from "../MarketDebugPanel";
import { RbacStaffManager } from "../RbacStaffManager";
import { AdminLimitsManagement } from "../AdminLimitsManagement";
import { AdminTradingBalanceReport } from "../AdminTradingBalanceReport";
import { LiveCandlePatternController } from "../LiveCandlePatternController";
import { subscribeAdminAccounts } from "../../services/adminRbacService";
import { subscribeAdminAuditLogs, subscribeAllSoloTrades } from "../../firebaseService";

// Sub Tabs
import { SettlementTab } from "./tabs/SettlementTab";
import { ApprovalsTab } from "./tabs/ApprovalsTab";
import { ConfigTab } from "./tabs/ConfigTab";
import { UsersTab } from "./tabs/UsersTab";
import { SupportTab } from "./tabs/SupportTab";
import { LogsTab } from "./tabs/LogsTab";
import { SoloTradingTab } from "./tabs/SoloTradingTab";
import { ArchiveTab } from "./tabs/ArchiveTab";

import { 
  Activity, ClipboardList, Settings, Users, MessageSquare, ShieldCheck, 
  Zap, Archive, BarChart2, Shield, Scale, Sliders
} from "lucide-react";
import { 
  DEFAULT_PAYMENT_DETAILS, DEFAULT_PAYMENT_NOTE, 
  DEFAULT_DEPOSIT_PROCESSING_TIME, DEFAULT_WITHDRAWAL_PROCESSING_TIME 
} from "../../firebaseService";

export interface AdminPanelProps {
  currentPool: TradePool | null;
  config: AdminConfig;
  onConfigChange: (config: AdminConfig) => void;
  walletTransactions: WalletTransaction[];
  allPools: TradePool[];
  allUsers: UserProfile[];
  supportMessages?: SupportMessage[];
  onTriggerNotification?: (message: string, type: "success" | "info" | "error") => void;
  paymentDetails?: PaymentDetails;
  paymentGateways?: PaymentGateway[];
  paymentNote?: string;
  alternativePaymentOptions?: AlternativePaymentOption[];
  depositProcessingTime?: string;
  withdrawalProcessingTime?: string;
  soloConfig?: SoloTradingConfig;
  currentUserId?: string;
  walletLimits?: WalletLimits;
}

export type AdminTabType = 
  | "settlement" 
  | "approvals" 
  | "users" 
  | "support" 
  | "config" 
  | "logs" 
  | "solo_trading" 
  | "archive" 
  | "market_monitor" 
  | "rbac_staff" 
  | "limits" 
  | "balance_report";

export const AdminPanel: React.FC<AdminPanelProps> = ({
  currentPool,
  config,
  onConfigChange,
  walletTransactions,
  allPools,
  allUsers,
  supportMessages = [],
  onTriggerNotification,
  paymentDetails = DEFAULT_PAYMENT_DETAILS,
  paymentGateways = [],
  paymentNote = DEFAULT_PAYMENT_NOTE,
  alternativePaymentOptions = [],
  depositProcessingTime = DEFAULT_DEPOSIT_PROCESSING_TIME,
  withdrawalProcessingTime = DEFAULT_WITHDRAWAL_PROCESSING_TIME,
  currentUserId,
  walletLimits,
  soloConfig
}) => {
  const [activeTab, setActiveTab] = useState<AdminTabType>("settlement");
  const [adminAccounts, setAdminAccounts] = useState<AdminUserAccount[]>([]);
  const [accountsLoaded, setAccountsLoaded] = useState<boolean>(false);
  const [currentAdminAccount, setCurrentAdminAccount] = useState<AdminUserAccount | null>(null);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [allSoloTrades, setAllSoloTrades] = useState<SoloTrade[]>([]);

  useEffect(() => {
    const unsubAccounts = subscribeAdminAccounts((accounts) => {
      setAdminAccounts(accounts);
      if (currentUserId) {
        const cleanId = currentUserId.trim().toLowerCase();
        const found =
          cleanId === "admin"
            ? accounts.find((a) => a.role === "OWNER" || a.isOwnerImmutable)
            : accounts.find(
                (a) =>
                  a.id === currentUserId ||
                  (a.email && a.email.trim().toLowerCase() === cleanId)
              );
        setCurrentAdminAccount(found || null);
      } else {
        setCurrentAdminAccount(null);
      }
      setAccountsLoaded(true);
    });

    const unsubLogs = subscribeAdminAuditLogs((logs) => {
      setAuditLogs(logs);
    });

    const unsubTrades = subscribeAllSoloTrades((trades) => {
      setAllSoloTrades(trades);
    });

    return () => {
      if (typeof unsubAccounts === "function") unsubAccounts();
      if (typeof unsubLogs === "function") unsubLogs();
      if (typeof unsubTrades === "function") unsubTrades();
    };
  }, [currentUserId]);

  const isMasterOwner =
    currentAdminAccount?.role === "OWNER" ||
    Boolean(currentAdminAccount?.isOwnerImmutable) ||
    (currentUserId?.trim().toLowerCase() === "admin" && !currentAdminAccount);

  const isPrivilegedAdmin =
    isMasterOwner || currentAdminAccount?.role === "SUPER_ADMIN";

  const assignedPermissions = React.useMemo(
    () => new Set<StaffPermission>(currentAdminAccount?.permissions || []),
    [currentAdminAccount]
  );

  const hasPerm = (perm: StaffPermission) =>
    isPrivilegedAdmin || assignedPermissions.has(perm);

  const hasAnyPerm = (...perms: StaffPermission[]) =>
    isPrivilegedAdmin || perms.some((p) => assignedPermissions.has(p));

  const adminEmail = currentAdminAccount?.email || "admin@system.local";

  const allTabs: { 
    id: AdminTabType; 
    label: string; 
    icon: React.ComponentType<{ className?: string }>; 
    badge?: string; 
    count?: number;
    allowed: boolean;
  }[] = [
    { id: "settlement", label: "Settlement", icon: Activity, allowed: hasPerm("view_trade_history") },
    {
      id: "approvals",
      label: "Approvals",
      icon: ClipboardList,
      allowed: hasAnyPerm("view_transactions", "approve_deposits", "reject_deposits", "approve_withdrawals", "reject_withdrawals"),
    },
    {
      id: "users",
      label: "Users List",
      icon: Users,
      allowed: hasAnyPerm("view_users", "freeze_unfreeze_users", "verify_kyc"),
    },
    {
      id: "solo_trading",
      label: "Solo Engine",
      icon: Zap,
      badge: soloConfig?.isEnabled ? "ON" : "OFF",
      allowed: hasPerm("manage_solo_config"),
    },
    { id: "limits", label: "Parameters", icon: Sliders, allowed: isPrivilegedAdmin },
    { id: "balance_report", label: "Balance & PnL", icon: Scale, allowed: hasPerm("export_reports") },
    { id: "market_monitor", label: "Market Monitor", icon: BarChart2, allowed: hasPerm("view_trade_history") },
    { 
      id: "support", 
      label: "Support", 
      icon: MessageSquare, 
      count: supportMessages.filter((m) => m.status === "OPEN" || m.unreadByAdmin || m.lastSender === "USER").length,
      allowed: hasAnyPerm("reply_support", "live_chat"),
    },
    { id: "config", label: "System Config", icon: Settings, allowed: hasPerm("manage_payment_gateways") },
    { id: "rbac_staff", label: "Staff & RBAC", icon: Shield, allowed: isPrivilegedAdmin },
    { id: "logs", label: "Tx Logs", icon: ShieldCheck, allowed: hasPerm("view_audit_logs") },
    { id: "archive", label: "DB Archive", icon: Archive, allowed: isPrivilegedAdmin },
  ];

  const tabs = allTabs.filter((t) => t.allowed);
  const allowedTabIds = new Set<AdminTabType>(tabs.map((t) => t.id));

  // Automatically switch Staff to their first assigned permission tab
  useEffect(() => {
    if (!accountsLoaded && !isMasterOwner) return;
    if (tabs.length > 0 && !allowedTabIds.has(activeTab)) {
      setActiveTab(tabs[0].id);
    }
  }, [accountsLoaded, isMasterOwner, activeTab, tabs.map((t) => t.id).join(",")]);

  // Fail-closed loading state while verifying Staff assigned permissions
  if (!accountsLoaded && !isMasterOwner) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-8 text-center text-xs font-semibold text-slate-500 dark:text-slate-400">
        Loading assigned staff workspace...
      </div>
    );
  }

  // Staff logged in with zero assigned permissions
  if (tabs.length === 0) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-8 text-center space-y-2 max-w-2xl mx-auto">
        <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
          <Shield className="h-6 w-6" />
        </div>
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
          No Assigned Permissions Yet
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Aapke staff account ({currentAdminAccount?.name || "Staff"}) par abhi koi task assign nahi hai. Please System Admin se permissions assign karwayein.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full">
      {/* Navigation Tabs Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-3 shadow-xs">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                  isActive
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/60"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{tab.label}</span>
                {tab.badge && (
                  <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-black uppercase ${
                    tab.badge === "ON" ? "bg-emerald-500 text-white" : "bg-rose-500 text-white"
                  }`}>
                    {tab.badge}
                  </span>
                )}
                {tab.count !== undefined && tab.count > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-500 text-white font-bold">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Views */}
      <div className="animate-fade-in">
        {activeTab === "settlement" && allowedTabIds.has("settlement") && (
          <SettlementTab
            currentPool={currentPool}
            allPools={allPools}
            onTriggerNotification={onTriggerNotification}
            adminEmail={adminEmail}
          />
        )}

        {activeTab === "approvals" && allowedTabIds.has("approvals") && (
          <ApprovalsTab
            walletTransactions={walletTransactions}
            onTriggerNotification={onTriggerNotification}
            adminEmail={adminEmail}
            currentAdminAccount={currentAdminAccount}
            isPrivilegedAdmin={isPrivilegedAdmin}
          />
        )}

        {activeTab === "users" && allowedTabIds.has("users") && (
          <UsersTab
            allUsers={allUsers}
            walletTransactions={walletTransactions}
            allPools={allPools}
            allSoloTrades={allSoloTrades}
            onTriggerNotification={onTriggerNotification}
            adminEmail={adminEmail}
          />
        )}

        {activeTab === "solo_trading" && allowedTabIds.has("solo_trading") && (
          <SoloTradingTab
            soloConfig={soloConfig}
            allSoloTrades={allSoloTrades}
            onTriggerNotification={onTriggerNotification}
            adminEmail={adminEmail}
          />
        )}

        {activeTab === "limits" && allowedTabIds.has("limits") && (
          <AdminLimitsManagement
            allUsers={allUsers}
            walletTransactions={walletTransactions}
            walletLimits={walletLimits}
            adminAccount={currentAdminAccount}
            onTriggerNotification={(type, msg) => {
              const mappedType = type === "SUCCESS" ? "success" : type === "ERROR" ? "error" : "info";
              onTriggerNotification?.(msg, mappedType);
            }}
          />
        )}

        {activeTab === "balance_report" && allowedTabIds.has("balance_report") && (
          <AdminTradingBalanceReport
            allUsers={allUsers}
            allSoloTrades={allSoloTrades}
            walletTransactions={walletTransactions}
            currentAdminAccount={currentAdminAccount}
            onTriggerNotification={onTriggerNotification}
          />
        )}

        {activeTab === "market_monitor" && allowedTabIds.has("market_monitor") && (
          <div className="space-y-6">
            <MarketDebugPanel symbol="BINANCE:BTCUSDT" />
            <LiveCandlePatternController currentSymbol="BINANCE:BTCUSDT" />
          </div>
        )}

        {activeTab === "support" && allowedTabIds.has("support") && (
          <SupportTab
            supportMessages={supportMessages}
            onTriggerNotification={onTriggerNotification}
            adminEmail={adminEmail}
            allUsers={allUsers}
          />
        )}

        {activeTab === "config" && allowedTabIds.has("config") && (
          <ConfigTab
            config={config}
            onConfigChange={onConfigChange}
            paymentDetails={paymentDetails}
            paymentGateways={paymentGateways}
            paymentNote={paymentNote}
            alternativePaymentOptions={alternativePaymentOptions}
            depositProcessingTime={depositProcessingTime}
            withdrawalProcessingTime={withdrawalProcessingTime}
            onTriggerNotification={onTriggerNotification}
            adminEmail={adminEmail}
            currentAdminAccount={currentAdminAccount}
            isMasterOwner={isMasterOwner}
            isPrivilegedAdmin={isPrivilegedAdmin}
          />
        )}

        {activeTab === "rbac_staff" && allowedTabIds.has("rbac_staff") && (
          <RbacStaffManager
            currentAdminAccount={currentAdminAccount}
            adminAccounts={adminAccounts}
            auditLogs={auditLogs}
            onTriggerNotification={onTriggerNotification}
          />
        )}

        {activeTab === "logs" && allowedTabIds.has("logs") && (
          <LogsTab
            onTriggerNotification={onTriggerNotification}
            currentAdminAccount={currentAdminAccount}
            adminAccounts={adminAccounts}
          />
        )}

        {activeTab === "archive" && allowedTabIds.has("archive") && (
          <ArchiveTab
            onTriggerNotification={onTriggerNotification}
            adminEmail={adminEmail}
          />
        )}
      </div>
    </div>
  );
};
