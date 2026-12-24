export interface BuiltinCurrency {
  code: string;
  name: string;
  symbol: string;
  defaultFxToCny: number; // 1 unit currency = X CNY (6 decimals precision)
}

export const BUILTIN_CURRENCIES: readonly BuiltinCurrency[] = [
  { code: 'HKD', name: '港币', symbol: 'HK$ ', defaultFxToCny: 0.9285 },
  { code: 'CNY', name: '人民币', symbol: '¥', defaultFxToCny: 1.0 },
  { code: 'USD', name: '美元', symbol: '$', defaultFxToCny: 7.245 },
  { code: 'KRW', name: '韩元', symbol: '₩', defaultFxToCny: 0.00525 },
  { code: 'PHP', name: '菲律宾比索', symbol: '₱', defaultFxToCny: 0.1265 },
  { code: 'EUR', name: '欧元', symbol: '€', defaultFxToCny: 7.865 },
  { code: 'JPY', name: '日元', symbol: 'JP¥', defaultFxToCny: 0.0482 },
  { code: 'TWD', name: '新台币', symbol: 'NT$', defaultFxToCny: 0.2245 },
  { code: 'VND', name: '越南盾', symbol: '₫', defaultFxToCny: 0.000285 }
];

export const EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  flight: '机票',
  hotel: '酒店',
  food: '餐饮',
  transport: '交通',
  other: '其他'
};

export function getBuiltinCurrency(code: string): BuiltinCurrency | undefined {
  const upper = code.trim().toUpperCase();
  return BUILTIN_CURRENCIES.find((c) => c.code === upper);
}

export function getDefaultFxToCny(code: string): number | null {
  const found = getBuiltinCurrency(code);
  return found ? found.defaultFxToCny : null;
}

export function getCurrencySymbol(code: string): string {
  const upper = code.trim().toUpperCase();
  const found = getBuiltinCurrency(upper);
  return found ? found.symbol : `${upper} `;
}

export function normalizeFx(fx: number): number {
  return Math.round(fx * 1_000_000) / 1_000_000;
}

export function formatFx(fx: number): string {
  if (!Number.isFinite(fx)) return '—';
  return fx.toFixed(6).replace(/0+$/, '').replace(/\.$/, '') || '0';
}

export function toCny(nativeAmount: number, fxToCnySnapshot: number): number {
  return nativeAmount * fxToCnySnapshot;
}

/**
 * RULE-03: Convert native amount to its trip's local currency using frozen snapshots.
 * If native currency matches trip currency, return nativeAmount untouched.
 */
export function toTripCurrency(
  nativeAmount: number,
  recordCurrency: string,
  fxToCnySnapshot: number,
  tripCurrency: string,
  tripFxToCnySnapshot: number
): number {
  if (recordCurrency.toUpperCase() === tripCurrency.toUpperCase()) {
    return nativeAmount;
  }
  return (nativeAmount * fxToCnySnapshot) / tripFxToCnySnapshot;
}

export function formatMoney(
  amount: number,
  currency: string,
  options?: { signed?: boolean; decimals?: number }
): string {
  if (!Number.isFinite(amount)) return '—';
  const signed = options?.signed ?? false;
  const decimals = options?.decimals ?? 0;
  const sym = getCurrencySymbol(currency);
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString('zh-CN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
  if (amount < -1e-9) {
    return `-${sym}${formatted}`;
  }
  if (signed && amount > 1e-9) {
    return `+${sym}${formatted}`;
  }
  if (signed && Math.abs(amount) <= 1e-9) {
    return `${sym}${formatted}`;
  }
  return `${sym}${formatted}`;
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
