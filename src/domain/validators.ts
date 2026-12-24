import { z } from 'zod';
import { DAILY_TRIP_ID, SCHEMA_VERSION } from './types';

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式须为 YYYY-MM-DD');
const currencyCodeSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.string().regex(/^[A-Z]{3}$/, '币种代码须为 3 位字母（如 HKD）'));

export const tripInputSchema = z.object({
  name: z.string().trim().min(1, '请填写行程名称').max(60, '行程名称不超过 60 字'),
  startDate: isoDateSchema,
  endDate: z.union([isoDateSchema, z.literal('')]).optional(),
  currency: currencyCodeSchema,
  fxToCny: z.number().finite().gt(0, '汇率必须大于 0'),
  defaultVenue: z.string().trim().max(40).optional(),
  defaultCashHandsPerHour: z.number().finite().min(5, '发牌速率范围 5–80').max(80, '发牌速率范围 5–80')
});

export const cashSessionInputSchema = z.object({
  tripId: z.string().min(1, '请选择归属行程'),
  date: isoDateSchema,
  durationHours: z.number().finite().min(0.1, '时长须在 0.1–24 小时之间').max(24, '单场时长不超过 24 小时'),
  handsPerHour: z.number().finite().min(5, '发牌速率须在 5–80 之间').max(80, '发牌速率须在 5–80 之间'),
  currency: currencyCodeSchema,
  fxToCnySnapshot: z.number().finite().gt(0, '汇率必须大于 0'),
  tripFxToCnySnapshot: z.number().finite().gt(0, '行程汇率必须大于 0'),
  followsTripFx: z.boolean(),
  smallBlind: z.number().finite().nonnegative().optional(),
  bigBlind: z.number().finite().gt(0, '大盲金额必须大于 0'),
  buyIn: z.number().finite().gt(0, '带上桌金额必须大于 0'),
  cashOut: z.number().finite().min(0, '带下桌金额不能为负'),
  venue: z.string().trim().max(40).optional(),
  note: z.string().trim().max(200).optional()
});

export const mttSessionInputSchema = z.object({
  tripId: z.string().min(1, '请选择归属行程'),
  date: isoDateSchema,
  durationHours: z.number().finite().min(0.1, '时长须在 0.1–24 小时之间').max(24, '单场时长不超过 24 小时'),
  handsPerHour: z.number().finite().min(5, '发牌速率须在 5–80 之间').max(80, '发牌速率须在 5–80 之间'),
  currency: currencyCodeSchema,
  fxToCnySnapshot: z.number().finite().gt(0, '汇率必须大于 0'),
  tripFxToCnySnapshot: z.number().finite().gt(0, '行程汇率必须大于 0'),
  followsTripFx: z.boolean(),
  unitBuyIn: z.number().finite().gt(0, '单次买入须大于 0').optional(),
  entries: z.number().int().min(1).optional(),
  totalBuyIn: z.number().finite().gt(0, '总投入金额必须大于 0'),
  payout: z.number().finite().min(0, '奖金 Cash Out 不能为负'),
  eventName: z.string().trim().max(60).optional(),
  finishRank: z.string().trim().max(20).optional(),
  venue: z.string().trim().max(40).optional(),
  note: z.string().trim().max(200).optional()
});

export const expenseInputSchema = z.object({
  tripId: z.string().min(1, '请选择归属行程'),
  date: isoDateSchema,
  category: z.enum(['flight', 'hotel', 'food', 'transport', 'other']),
  amount: z.number().finite().gt(0, '差旅金额必须大于 0'),
  currency: currencyCodeSchema,
  fxToCnySnapshot: z.number().finite().gt(0, '汇率必须大于 0'),
  tripFxToCnySnapshot: z.number().finite().gt(0, '行程汇率必须大于 0'),
  followsTripFx: z.boolean(),
  note: z.string().trim().max(200).optional()
});

const storedTripSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  isDaily: z.boolean(),
  status: z.enum(['active', 'ended']),
  startDate: isoDateSchema,
  endDate: z.string().optional(),
  currency: currencyCodeSchema,
  fxToCny: z.number().finite().gt(0),
  defaultVenue: z.string().optional(),
  defaultCashHandsPerHour: z.number().finite().min(5).max(80),
  createdAt: z.number().finite()
});

const storedCashSessionSchema = z.object({
  id: z.string().min(1),
  tripId: z.string().min(1),
  type: z.literal('cash'),
  date: isoDateSchema,
  createdAt: z.number().finite(),
  durationHours: z.number().finite().min(0.1).max(24),
  handsPerHour: z.number().finite().min(5).max(80),
  currency: currencyCodeSchema,
  fxToCnySnapshot: z.number().finite().gt(0),
  tripFxToCnySnapshot: z.number().finite().gt(0),
  followsTripFx: z.boolean(),
  venue: z.string().optional(),
  note: z.string().optional(),
  smallBlind: z.number().finite().nonnegative().optional(),
  bigBlind: z.number().finite().gt(0),
  buyIn: z.number().finite().gt(0),
  cashOut: z.number().finite().min(0),
  stakingRatio: z.number().finite().optional(),
  tips: z.number().finite().optional()
});

const storedMttSessionSchema = z.object({
  id: z.string().min(1),
  tripId: z.string().min(1),
  type: z.literal('mtt'),
  date: isoDateSchema,
  createdAt: z.number().finite(),
  durationHours: z.number().finite().min(0.1).max(24),
  handsPerHour: z.number().finite().min(5).max(80),
  currency: currencyCodeSchema,
  fxToCnySnapshot: z.number().finite().gt(0),
  tripFxToCnySnapshot: z.number().finite().gt(0),
  followsTripFx: z.boolean(),
  venue: z.string().optional(),
  note: z.string().optional(),
  eventName: z.string().optional(),
  unitBuyIn: z.number().finite().gt(0).optional(),
  entries: z.number().int().min(1).optional(),
  totalBuyIn: z.number().finite().gt(0),
  payout: z.number().finite().min(0),
  finishRank: z.string().optional(),
  stakingRatio: z.number().finite().optional(),
  tips: z.number().finite().optional()
});

const storedSessionSchema = z.discriminatedUnion('type', [
  storedCashSessionSchema,
  storedMttSessionSchema
]);

const storedExpenseSchema = z.object({
  id: z.string().min(1),
  tripId: z.string().min(1),
  date: isoDateSchema,
  createdAt: z.number().finite(),
  category: z.enum(['flight', 'hotel', 'food', 'transport', 'other']),
  amount: z.number().finite().gt(0),
  currency: currencyCodeSchema,
  fxToCnySnapshot: z.number().finite().gt(0),
  tripFxToCnySnapshot: z.number().finite().gt(0),
  followsTripFx: z.boolean(),
  note: z.string().optional()
});

const storedPresetSchema = z.object({
  key: z.enum(['venues', 'currencies', 'blinds']),
  items: z.array(z.string()).max(20)
});

export const backupPayloadSchema = z
  .object({
    schemaVersion: z.number().int().min(1).max(SCHEMA_VERSION),
    exportedAt: z.string().min(1),
    trips: z.array(storedTripSchema),
    sessions: z.array(storedSessionSchema),
    expenses: z.array(storedExpenseSchema),
    presets: z.array(storedPresetSchema).optional()
  })
  .superRefine((data, ctx) => {
    const validTripIds = new Set<string>([DAILY_TRIP_ID, ...data.trips.map((t) => t.id)]);
    for (const [idx, s] of data.sessions.entries()) {
      if (!validTripIds.has(s.tripId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['sessions', idx, 'tripId'],
          message: `牌局记录 ${s.id} 指向不存在的行程 ID (${s.tripId})`
        });
      }
    }
    for (const [idx, e] of data.expenses.entries()) {
      if (!validTripIds.has(e.tripId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['expenses', idx, 'tripId'],
          message: `差旅记录 ${e.id} 指向不存在的行程 ID (${e.tripId})`
        });
      }
    }
  });
