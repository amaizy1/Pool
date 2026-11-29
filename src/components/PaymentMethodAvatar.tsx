import React from "react";
import { AlternativePaymentIconType } from "../types";
import { QrCode, Building2, Wallet, Coins } from "lucide-react";

export interface AlternativePaymentPreset {
  title: string;
  iconType: AlternativePaymentIconType;
  speedText: string;
  minAmountText: string;
  badge?: string;
}

export const ALT_PAYMENT_PRESETS: AlternativePaymentPreset[] = [
  { title: "UPI", iconType: "upi", speedText: "Instant", minAmountText: "from ₹500" },
  { title: "UPI QR", iconType: "qr", speedText: "Instant", minAmountText: "from ₹500" },
  { title: "Paytm by UPI", iconType: "paytm", speedText: "3 min", minAmountText: "from ₹500" },
  { title: "PhonePe by UPI", iconType: "phonepe", speedText: "Instant", minAmountText: "from ₹500" },
  { title: "Google Pay by UPI", iconType: "gpay", speedText: "4 min", minAmountText: "from ₹500" },
  { title: "Binance Pay", iconType: "binance", speedText: "Instant", minAmountText: "from ₹1,000", badge: "Fast" },
  { title: "Bybit Pay", iconType: "bybit", speedText: "Instant", minAmountText: "from ₹1,000" },
  { title: "USDT (TRC20)", iconType: "crypto", speedText: "Instant", minAmountText: "from ₹1,000" },
  { title: "Bank Transfer", iconType: "bank", speedText: "5 min", minAmountText: "from ₹1,000" },
];

export const ALT_ICON_OPTIONS: Array<{ value: AlternativePaymentIconType; label: string }> = [
  { value: "upi", label: "UPI" },
  { value: "qr", label: "UPI QR" },
  { value: "paytm", label: "Paytm UPI" },
  { value: "phonepe", label: "PhonePe UPI" },
  { value: "gpay", label: "Google Pay UPI" },
  { value: "binance", label: "Binance Pay" },
  { value: "bybit", label: "Bybit Pay" },
  { value: "crypto", label: "USDT / Crypto" },
  { value: "bank", label: "Bank Transfer" },
  { value: "wallet", label: "Wallet / Other" },
];

interface PaymentMethodAvatarProps {
  iconType?: AlternativePaymentIconType;
  title?: string;
  size?: "sm" | "md";
}

export const PaymentMethodAvatar: React.FC<PaymentMethodAvatarProps> = ({
  iconType = "upi",
  title = "",
  size = "md",
}) => {
  const dim = size === "sm" ? "w-8 h-8" : "w-11 h-11";
  const base = `${dim} rounded-full shrink-0 flex flex-col items-center justify-center select-none shadow-xs border`;

  switch (iconType) {
    case "upi":
      return (
        <div className={`${base} bg-white border-slate-200 dark:border-slate-700`}>
          <span className={`${size === "sm" ? "text-[9px]" : "text-[11px]"} font-black italic tracking-tight text-slate-800 leading-none`}>
            UPI
          </span>
          <span className="w-4 h-0.5 rounded-full bg-gradient-to-r from-indigo-500 to-emerald-500 mt-0.5" />
        </div>
      );

    case "qr":
      return (
        <div className={`${base} bg-white border-slate-200 dark:border-slate-700 gap-0.5`}>
          <span className={`${size === "sm" ? "text-[7px]" : "text-[8px]"} font-black italic text-slate-800 leading-none`}>
            UPI
          </span>
          <QrCode className={`${size === "sm" ? "h-3 w-3" : "h-4 w-4"} text-slate-800`} />
        </div>
      );

    case "paytm":
      return (
        <div className={`${base} bg-white border-slate-200 dark:border-slate-700`}>
          <span className={`${size === "sm" ? "text-[7.5px]" : "text-[9px]"} font-extrabold text-sky-600 leading-none tracking-tight`}>
            Paytm
          </span>
          <span className={`${size === "sm" ? "text-[6.5px]" : "text-[7.5px]"} font-black italic text-slate-700 leading-none mt-0.5`}>
            UPI
          </span>
        </div>
      );

    case "phonepe":
      return (
        <div className={`${base} bg-white border-slate-200 dark:border-slate-700`}>
          <span className={`${size === "sm" ? "text-[6.5px]" : "text-[8px]"} font-extrabold text-violet-700 leading-none tracking-tight`}>
            PhonePe
          </span>
          <span className={`${size === "sm" ? "text-[6.5px]" : "text-[7.5px]"} font-black italic text-slate-700 leading-none mt-0.5`}>
            UPI
          </span>
        </div>
      );

    case "gpay":
      return (
        <div className={`${base} bg-white border-slate-200 dark:border-slate-700`}>
          <span className={`${size === "sm" ? "text-[7.5px]" : "text-[9px]"} font-extrabold text-indigo-600 leading-none tracking-tight`}>
            G Pay
          </span>
          <span className={`${size === "sm" ? "text-[6.5px]" : "text-[7.5px]"} font-black italic text-slate-700 leading-none mt-0.5`}>
            UPI
          </span>
        </div>
      );

    case "binance":
      return (
        <div className={`${base} bg-indigo-600 border-indigo-500 text-white`}>
          <span className={`${size === "sm" ? "text-[9px]" : "text-[11px]"} font-black tracking-tight leading-none`}>
            BNB
          </span>
          <span className={`${size === "sm" ? "text-[6px]" : "text-[7px]"} font-bold opacity-90 leading-none mt-0.5`}>
            PAY
          </span>
        </div>
      );

    case "bybit":
      return (
        <div className={`${base} bg-slate-900 dark:bg-slate-800 border-slate-700 text-white`}>
          <span className={`${size === "sm" ? "text-[7px]" : "text-[8.5px]"} font-black tracking-wider leading-none`}>
            BYBIT
          </span>
        </div>
      );

    case "crypto":
      return (
        <div className={`${base} bg-indigo-50 dark:bg-indigo-950/80 border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-300`}>
          <Coins className={size === "sm" ? "h-4 w-4" : "h-5 w-5"} />
        </div>
      );

    case "bank":
      return (
        <div className={`${base} bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200`}>
          <Building2 className={size === "sm" ? "h-4 w-4" : "h-5 w-5"} />
        </div>
      );

    case "wallet":
    default: {
      const initials = (title || "PAY")
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || "")
        .join("") || "PY";
      return (
        <div className={`${base} bg-indigo-50 dark:bg-indigo-950/70 border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300`}>
          {iconType === "wallet" && !title ? (
            <Wallet className={size === "sm" ? "h-4 w-4" : "h-5 w-5"} />
          ) : (
            <span className={`${size === "sm" ? "text-[10px]" : "text-xs"} font-black tracking-tight`}>
              {initials}
            </span>
          )}
        </div>
      );
    }
  }
};
