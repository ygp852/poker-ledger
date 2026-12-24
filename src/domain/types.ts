export const DAILY_TRIP_ID = 'trip_daily' as const;
export const SCHEMA_VERSION = 1 as const;

export type TripStatus = 'active' | 'ended';
export type SessionType = 'cash' | 'mtt';
export type ExpenseCategory = 'flight' | 'hotel' | 'food' | 'transport' | 'other';
export type AiProviderId = 'deepseek' | 'qwen' | 'moonshot' | 'custom';
export type ConfidenceStage = 'observation' | 'reference' | 'conclusive';

export interface Trip {
  id: string;
  name: string;
  isDaily: boolean;
  status: TripStatus;
  startDate: string; // YYYY-MM-DD
  endDate?: string;
  currency: string; // 3-letter uppercase, immutable after creation
  fxToCny: number; // 1 unit currency = X CNY (>= 6 decimals precision)
  defaultVenue?: string;
  defaultCashHandsPerHour: number; // 25 manual / 30 auto shuffler
  createdAt: number;
}

export interface Session {
  id: string;
  tripId: string;
  type: SessionType;
  date: string; // YYYY-MM-DD
  createdAt: number;
  durationHours: number; // [0.1, 24]
  handsPerHour: number; // [5, 80]
  currency: string;
  fxToCnySnapshot: number; // > 0
  tripFxToCnySnapshot: number; // > 0,所属行程当时对 CNY 汇率快照
  followsTripFx: boolean;
  venue?: string;
  note?: string;
  // Cash fields
  smallBlind?: number;
  bigBlind?: number;
  buyIn?: number;
  cashOut?: number;
  // MTT fields
  eventName?: string;
  unitBuyIn?: number;
  entries?: number;
  totalBuyIn?: number;
  payout?: number;
  finishRank?: string;
  // Phase 2 reserved
  stakingRatio?: number;
  tips?: number;
}

export interface Expense {
  id: string;
  tripId: string;
  date: string; // YYYY-MM-DD
  createdAt: number;
  category: ExpenseCategory;
  amount: number; // > 0
  currency: string;
  fxToCnySnapshot: number;
  tripFxToCnySnapshot: number;
  followsTripFx: boolean;
  note?: string;
}

export interface PresetMemory {
  key: 'venues' | 'currencies' | 'blinds';
  items: string[]; // LRU ordered, max 8
}

export interface AiSettings {
  id: 'default';
  provider: AiProviderId;
  apiKey: string;
  customBaseUrl?: string;
  customModel?: string;
}

export interface AiReviewCache {
  scopeKey: string; // 'global' or tripId
  content: string;
  generatedAt: number;
  dataFingerprint: string;
}

export interface AppMeta {
  key: string;
  value: string;
}

export interface BackupPayload {
  schemaVersion: number;
  exportedAt: string;
  trips: Trip[];
  sessions: Session[];
  expenses: Expense[];
  presets?: PresetMemory[];
}

export interface CashStakeGroup {
  key: string; // e.g. "HKD|100"
  currency: string;
  bigBlind: number;
  label: string; // e.g. "HKD 50/100" or "HKD BB 100"
  sessionsCount: number;
  totalHours: number;
  totalHands: number;
  profitNative: number;
  profitTarget: number;
  bbPer100: number;
}

export interface CurvePoint {
  date: string;
  label: string;
  tableCumulative: number;
  netCumulative: number;
}

export interface CashMetrics {
  sessionsCount: number;
  totalHours: number;
  totalHands: number;
  profit: number;
  hourlyRate: number | null;
  totalWonBB: number;
  bbPer100: number | null;
  ciLow: number | null;
  ciHigh: number | null;
  tierLabel: string | null;
  stage: ConfidenceStage;
  tierLocked: boolean;
  winSessionRate: number | null;
  winSessionsCount: number;
  maxDrawdownAmount: number;
  maxDrawdownBB: number;
  stakeGroups: CashStakeGroup[];
}

export interface MttMetrics {
  sessionsCount: number;
  totalHours: number;
  totalHands: number;
  totalBuyIn: number;
  totalPayout: number;
  profit: number;
  hourlyRate: number | null;
  roi: number | null;
  itmCount: number;
  itmRate: number | null;
  avgBuyIn: number | null;
  tierLabel: string | null;
  stage: ConfidenceStage;
  tierLocked: boolean;
  maxConsecutiveMisses: number;
  maxDrawdownAmount: number;
  maxDrawdownBI: number | null;
  bigHitRate: number | null; // payout >= 3 * totalBuyIn
}

export interface DashboardMetrics {
  displayCurrency: string;
  totalTableProfit: number;
  totalExpense: number;
  netProfit: number;
  expenseRatio: number | null;
  totalHours: number;
  totalHands: number;
  combinedTableHourly: number | null;
  combinedNetHourly: number | null;
  cash: CashMetrics;
  mtt: MttMetrics;
  curve: CurvePoint[];
}

export interface AiParsedCashDraft {
  kind: 'cash';
  tempId: string;
  date: string;
  durationHours: number | null;
  smallBlind: number | null;
  bigBlind: number | null;
  buyIn: number | null;
  cashOut: number | null;
  currency: string;
  fxToCny: number | null;
  handsPerHour: number;
  venue: string;
  note: string;
}

export interface AiParsedMttDraft {
  kind: 'mtt';
  tempId: string;
  date: string;
  durationHours: number | null;
  unitBuyIn: number | null;
  entries: number;
  totalBuyIn: number | null;
  payout: number | null;
  currency: string;
  fxToCny: number | null;
  handsPerHour: number;
  eventName: string;
  note: string;
}

export interface AiParsedExpenseDraft {
  kind: 'expense';
  tempId: string;
  date: string;
  category: ExpenseCategory;
  amount: number | null;
  currency: string;
  fxToCny: number | null;
  note: string;
}

export type AiParsedDraft = AiParsedCashDraft | AiParsedMttDraft | AiParsedExpenseDraft;
