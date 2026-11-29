import React, { useState } from "react";
import { WalletTransaction, AdminUserAccount, StaffPermission } from "../../../types";
import { 
  ClipboardList, Check, X, Search, ArrowUpRight, ArrowDownLeft, ImageIcon, Copy, ChevronDown
} from "lucide-react";
import { approveWalletRequest, rejectWalletRequest } from "../../../firebaseService";

interface ApprovalsTabProps {
  walletTransactions: WalletTransaction[];
  onTriggerNotification?: (message: string, type: "success" | "info" | "error") => void;
  adminEmail: string;
  currentAdminAccount?: AdminUserAccount | null;
  isPrivilegedAdmin?: boolean;
}

interface ParsedDetailItem {
  label: string;
  value: string;
  isNote?: boolean;
}

const KNOWN_FIELD_LABELS: Record<string, string> = {
  upi_id: "UPI ID / VPA Address",
  account_holder: "Account Holder Name",
  bank_account: "Bank Account Number",
  bank_ifsc: "Bank Name & IFSC Code",
  gpay_phonepe: "Google Pay / PhonePe Mobile",
  usdt_trc20: "USDT (TRC20) Address",
  usdt_bep20: "USDT (BEP20 / ERC20) Address",
  paypal: "PayPal Email / ID",
};

const formatRawKeyLabel = (rawKey: string): string => {
  const normalized = rawKey.trim().toLowerCase();
  if (KNOWN_FIELD_LABELS[normalized]) return KNOWN_FIELD_LABELS[normalized];
  return rawKey
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
};

const parseTransactionDetails = (tx: WalletTransaction): {
  methodLabel: string | null;
  items: ParsedDetailItem[];
  note: string | null;
  copyAllText: string;
} => {
  const methodLabel = (tx.depositMethod || tx.paymentMethod || "").trim() || null;
  const items: ParsedDetailItem[] = [];
  let note: string | null = null;

  const rawDetails = (tx.txDetails || "").trim();

  if (rawDetails) {
    const segments = rawDetails.split(/\s*\|\s*/).map((s) => s.trim()).filter(Boolean);
    const parsedPairs: ParsedDetailItem[] = [];

    for (const seg of segments) {
      const match = seg.match(/^([^:]{2,64}):\s*(.+)$/);
      if (match) {
        const label = match[1].trim();
        const value = match[2].trim();
        if (value) {
          parsedPairs.push({
            label,
            value,
            isNote: /^notes?$/i.test(label) || /^comments?$/i.test(label),
          });
        }
      }
    }

    const isStructured =
      parsedPairs.length > 0 &&
      (segments.length > 1 || tx.type === "WITHDRAWAL" || parsedPairs.length === segments.length);

    if (isStructured) {
      for (const pair of parsedPairs) {
        if (pair.isNote) {
          note = note ? `${note} — ${pair.value}` : pair.value;
        } else {
          items.push(pair);
        }
      }
    } else {
      items.push({
        label: tx.type === "DEPOSIT" ? "UTR / Reference ID" : "Payout Details",
        value: rawDetails,
      });
    }
  } else if (tx.withdrawalData && Object.keys(tx.withdrawalData).length > 0) {
    for (const [k, v] of Object.entries(tx.withdrawalData)) {
      const val = String(v ?? "").trim();
      if (!val) continue;
      const label = formatRawKeyLabel(k);
      if (/^notes?$/i.test(label)) {
        note = note ? `${note} — ${val}` : val;
      } else {
        items.push({ label, value: val });
      }
    }
  }

  if (tx.referenceId && tx.referenceId.trim() && tx.referenceId.trim() !== rawDetails) {
    const refAlreadyPresent = items.some((it) => it.value === tx.referenceId?.trim());
    if (!refAlreadyPresent) {
      items.push({ label: "Reference ID", value: tx.referenceId.trim() });
    }
  }

  const accNum = (tx as any).accountNumber ? String((tx as any).accountNumber).trim() : "";
  if (accNum && !items.some((it) => it.value === accNum)) {
    items.push({ label: "Account Number", value: accNum });
  }

  const desc = (tx as any).description ? String((tx as any).description).trim() : "";
  if (items.length === 0 && !note && desc) {
    items.push({ label: "Description", value: desc });
  }

  const copyLines: string[] = [];
  if (methodLabel) copyLines.push(`Method: ${methodLabel}`);
  items.forEach((it) => copyLines.push(`${it.label}: ${it.value}`));
  if (note) copyLines.push(`Note: ${note}`);

  return {
    methodLabel,
    items,
    note,
    copyAllText: copyLines.join("\n") || rawDetails,
  };
};

export const ApprovalsTab: React.FC<ApprovalsTabProps> = ({
  walletTransactions,
  onTriggerNotification,
  adminEmail,
  currentAdminAccount = null,
  isPrivilegedAdmin = false
}) => {
  const [filterType, setFilterType] = useState<string>("all");
  const [filterStatus, setFilterStatus] = useState<string>("PENDING");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedProof, setSelectedProof] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [expandedTxIds, setExpandedTxIds] = useState<Record<string, boolean>>({});

  const toggleExpandDetails = (txId: string) => {
    setExpandedTxIds((prev) => ({ ...prev, [txId]: !prev[txId] }));
  };

  const hasFullAccess =
    isPrivilegedAdmin ||
    currentAdminAccount?.role === "OWNER" ||
    currentAdminAccount?.role === "SUPER_ADMIN" ||
    Boolean(currentAdminAccount?.isOwnerImmutable);

  const assignedPerms = new Set<StaffPermission>(currentAdminAccount?.permissions || []);

  const canApproveTx = (tx: WalletTransaction): boolean => {
    if (hasFullAccess) return true;
    if (tx.type === "DEPOSIT") return assignedPerms.has("approve_deposits");
    if (tx.type === "WITHDRAWAL") return assignedPerms.has("approve_withdrawals");
    return false;
  };

  const canRejectTx = (tx: WalletTransaction): boolean => {
    if (hasFullAccess) return true;
    if (tx.type === "DEPOSIT") return assignedPerms.has("reject_deposits");
    if (tx.type === "WITHDRAWAL") return assignedPerms.has("reject_withdrawals");
    return false;
  };

  const handleCopyValue = (key: string, text: string) => {
    try {
      navigator.clipboard?.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    } catch (_) {}
  };

  const filteredTransactions = walletTransactions.filter((tx) => {
    if (filterType !== "all" && tx.type !== filterType) return false;
    if (filterStatus !== "all" && tx.status !== filterStatus) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const matchId = tx.id.toLowerCase().includes(q);
      const matchUser = (tx.userName || "").toLowerCase().includes(q) || (tx.userEmail || "").toLowerCase().includes(q);
      const matchMethod = (tx.depositMethod || tx.paymentMethod || "").toLowerCase().includes(q);
      const matchDetails = (tx.txDetails || "").toLowerCase().includes(q);
      const matchRef = (tx.referenceId || "").toLowerCase().includes(q);
      if (!matchId && !matchUser && !matchMethod && !matchDetails && !matchRef) return false;
    }
    return true;
  });

  const handleApprove = async (tx: WalletTransaction) => {
    if (!canApproveTx(tx)) {
      onTriggerNotification?.(`Access Denied: You do not have permission to approve ${tx.type.toLowerCase()} requests.`, "error");
      return;
    }
    try {
      await approveWalletRequest(tx.id);
      onTriggerNotification?.(`Approved ${tx.type} of ₹${tx.amount} for ${tx.userName || tx.userId}`, "success");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to approve transaction", "error");
    }
  };

  const handleReject = async (tx: WalletTransaction) => {
    if (!canRejectTx(tx)) {
      onTriggerNotification?.(`Access Denied: You do not have permission to reject ${tx.type.toLowerCase()} requests.`, "error");
      return;
    }
    try {
      await rejectWalletRequest(tx.id);
      onTriggerNotification?.(`Rejected ${tx.type} of ₹${tx.amount}`, "info");
    } catch (err: any) {
      onTriggerNotification?.(err.message || "Failed to reject transaction", "error");
    }
  };

  return (
    <div className="space-y-6">
      {/* Controls / Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
        <div className="flex items-center justify-between flex-wrap gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 rounded-2xl">
              <ClipboardList className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Wallet Approvals</h3>
              <p className="text-xs text-slate-500">Review and authorize deposits & withdrawals</p>
            </div>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search user, UPI/UTR ID, ref..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 pr-4 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-slate-100"
            >
              <option value="all">All Types</option>
              <option value="DEPOSIT">Deposits</option>
              <option value="WITHDRAWAL">Withdrawals</option>
            </select>

            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-slate-100"
            >
              <option value="all">All Status</option>
              <option value="PENDING">Pending</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </div>
        </div>
      </div>

      {/* Transactions List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm">
        <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 mb-4">
          Requests ({filteredTransactions.length})
        </h4>

        {filteredTransactions.length === 0 ? (
          <div className="text-center py-12 text-xs text-slate-500">
            No transactions found matching your filter criteria.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-600 dark:text-slate-400">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="p-3">Type</th>
                  <th className="p-3">User</th>
                  <th className="p-3">Amount</th>
                  <th className="p-3 min-w-[270px]">Details</th>
                  <th className="p-3">Date</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Proof</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredTransactions.map((tx) => {
                  const proof = (tx as any).proofImage || (tx as any).proofUrl;
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                      <td className="p-3">
                        <div className="flex items-center gap-1.5 font-bold uppercase text-[11px]">
                          {tx.type === "DEPOSIT" ? (
                            <span className="text-emerald-600 flex items-center gap-1">
                              <ArrowDownLeft className="h-3.5 w-3.5" /> Deposit
                            </span>
                          ) : tx.type === "WITHDRAWAL" ? (
                            <span className="text-rose-600 flex items-center gap-1">
                              <ArrowUpRight className="h-3.5 w-3.5" /> Withdrawal
                            </span>
                          ) : (
                            <span className="text-slate-600">{tx.type}</span>
                          )}
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="font-bold text-slate-900 dark:text-slate-100">{tx.userName || "User"}</div>
                        <div className="text-[10px] text-slate-500">{tx.userEmail || tx.userId}</div>
                      </td>
                      <td className="p-3 font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        ₹{tx.amount.toLocaleString()}
                      </td>
                      <td className="p-3 min-w-[270px] max-w-[380px] align-top">
                        {(() => {
                          const { methodLabel, items, note, copyAllText } = parseTransactionDetails(tx);
                          const hasContent = Boolean(methodLabel) || items.length > 0 || Boolean(note);

                          if (!hasContent) {
                            return (
                              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                No details provided
                              </span>
                            );
                          }

                          const copyAllKey = `${tx.id}:all`;
                          const totalRowsCount = items.length + (note ? 1 : 0);
                          const isCollapsible = totalRowsCount > 2;
                          const isExpanded = !isCollapsible || Boolean(expandedTxIds[tx.id]);
                          const visibleItems = isExpanded ? items : items.slice(0, 1);
                          const hiddenCount = totalRowsCount - visibleItems.length;
                          const showHeader = Boolean(methodLabel) || items.length > 1;

                          return (
                            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/60 overflow-hidden">
                              {showHeader && (
                                <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900/90">
                                  <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
                                    {methodLabel ? (
                                      <>
                                        <span className="text-slate-500 dark:text-slate-400 shrink-0">Method</span>
                                        <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">·</span>
                                        <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                                          {methodLabel}
                                        </span>
                                      </>
                                    ) : (
                                      <>
                                        <span className="font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                                          {tx.type === "WITHDRAWAL" ? "Payout Details" : "Payment Details"}
                                        </span>
                                        {isCollapsible && (
                                          <>
                                            <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">·</span>
                                            <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                                              {totalRowsCount} fields
                                            </span>
                                          </>
                                        )}
                                      </>
                                    )}
                                  </div>
                                  {items.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => handleCopyValue(copyAllKey, copyAllText)}
                                      title="Copy all details"
                                      className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                                    >
                                      {copiedKey === copyAllKey ? (
                                        <>
                                          <Check className="h-3 w-3 text-emerald-500" />
                                          <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="h-3 w-3" />
                                          <span>Copy all</span>
                                        </>
                                      )}
                                    </button>
                                  )}
                                </div>
                              )}

                              {visibleItems.length > 0 && (
                                <dl className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                                  {visibleItems.map((item, idx) => {
                                    const itemKey = `${tx.id}:${idx}`;
                                    const isCopied = copiedKey === itemKey;
                                    return (
                                      <div
                                        key={`${item.label}-${idx}`}
                                        className="flex items-center justify-between gap-2.5 px-3 py-2 hover:bg-slate-100/60 dark:hover:bg-slate-900/50 transition-colors"
                                      >
                                        <div className="min-w-0 flex-1">
                                          <dt className="text-[10px] font-medium text-slate-500 dark:text-slate-400 leading-tight">
                                            {item.label}
                                          </dt>
                                          <dd className="mt-0.5 font-mono tabular-nums text-[12px] font-semibold text-slate-900 dark:text-slate-100 break-all leading-snug select-all">
                                            {item.value}
                                          </dd>
                                        </div>
                                        <button
                                          type="button"
                                          onClick={() => handleCopyValue(itemKey, item.value)}
                                          title={`Copy ${item.label}`}
                                          aria-label={`Copy ${item.label}`}
                                          className="p-1.5 rounded-lg text-slate-400 dark:text-slate-500 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                                        >
                                          {isCopied ? (
                                            <Check className="h-3.5 w-3.5 text-emerald-500" />
                                          ) : (
                                            <Copy className="h-3.5 w-3.5" />
                                          )}
                                        </button>
                                      </div>
                                    );
                                  })}
                                </dl>
                              )}

                              {note && isExpanded && (
                                <div className="px-3 py-2 border-t border-slate-200/70 dark:border-slate-800/80 bg-slate-100/50 dark:bg-slate-900/60">
                                  <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400 leading-tight">
                                    Note
                                  </div>
                                  <p className="mt-0.5 text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed break-words">
                                    {note}
                                  </p>
                                </div>
                              )}

                              {isCollapsible && (
                                <button
                                  type="button"
                                  onClick={() => toggleExpandDetails(tx.id)}
                                  aria-expanded={isExpanded}
                                  className="w-full flex items-center justify-between gap-2 px-3 py-2 border-t border-slate-200/80 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/80 hover:bg-slate-200/70 dark:hover:bg-slate-800/80 text-[11px] font-medium text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                                >
                                  <span className="whitespace-nowrap">
                                    {isExpanded
                                      ? "Hide extra details"
                                      : `Show ${hiddenCount} more ${hiddenCount === 1 ? "detail" : "details"}`}
                                  </span>
                                  <ChevronDown
                                    className={`h-3.5 w-3.5 text-slate-400 dark:text-slate-400 transition-transform duration-150 shrink-0 ${
                                      isExpanded ? "rotate-180" : ""
                                    }`}
                                  />
                                </button>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="p-3 text-[11px] text-slate-500">
                        {tx.createdAt ? new Date(tx.createdAt).toLocaleString() : "-"}
                      </td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded-full font-semibold uppercase text-[10px] ${
                          tx.status === "APPROVED" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400" :
                          tx.status === "REJECTED" ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-400" :
                          "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400"
                        }`}>
                          {tx.status}
                        </span>
                      </td>
                      <td className="p-3">
                        {proof ? (
                          <button
                            type="button"
                            onClick={() => setSelectedProof(proof)}
                            className="p-1.5 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950 rounded-lg cursor-pointer flex items-center gap-1 text-[11px] font-bold"
                          >
                            <ImageIcon className="h-3.5 w-3.5" /> View
                          </button>
                        ) : (
                          <span className="text-slate-400 text-[10px]">None</span>
                        )}
                      </td>
                      <td className="p-3 text-right">
                        {tx.status === "PENDING" ? (
                          canApproveTx(tx) || canRejectTx(tx) ? (
                            <div className="flex items-center justify-end gap-1.5">
                              {canApproveTx(tx) && (
                                <button
                                  type="button"
                                  onClick={() => handleApprove(tx)}
                                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                >
                                  <Check className="h-3.5 w-3.5" /> Approve
                                </button>
                              )}
                              {canRejectTx(tx) && (
                                <button
                                  type="button"
                                  onClick={() => handleReject(tx)}
                                  className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                >
                                  <X className="h-3.5 w-3.5" /> Reject
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400 text-[10px] font-semibold">View Only</span>
                          )
                        ) : (
                          <span className="text-slate-400 text-[10px]">Processed</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Proof Modal */}
      {selectedProof && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-lg w-full p-4 shadow-2xl relative">
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Payment Proof Attachment</h4>
              <button
                type="button"
                onClick={() => setSelectedProof(null)}
                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-800 flex items-center justify-center max-h-[70vh]">
              <img src={selectedProof} alt="Proof" className="object-contain max-h-full max-w-full" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
