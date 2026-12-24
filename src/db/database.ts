import Dexie, { type Table } from 'dexie';
import { normalizeFx } from '../domain/currencies';
import {
  DAILY_TRIP_ID,
  type AiReviewCache,
  type AiSettings,
  type AppMeta,
  type BackupPayload,
  type Expense,
  type PresetMemory,
  type Session,
  type Trip
} from '../domain/types';
import {
  cashSessionInputSchema,
  expenseInputSchema,
  mttSessionInputSchema,
  tripInputSchema
} from '../domain/validators';
import { buildDailyTrip, buildDemoSeed, DEMO_TRIP_ID } from './demoSeed';

export class PokerLedgerDB extends Dexie {
  trips!: Table<Trip, string>;
  sessions!: Table<Session, string>;
  expenses!: Table<Expense, string>;
  presets!: Table<PresetMemory, PresetMemory['key']>;
  aiSettings!: Table<AiSettings, 'default'>;
  aiReviews!: Table<AiReviewCache, string>;
  meta!: Table<AppMeta, string>;

  constructor(name = 'poker_ledger_db_v1') {
    super(name);
    this.version(1).stores({
      trips: 'id, status, createdAt',
      sessions: 'id, tripId, type, date, createdAt',
      expenses: 'id, tripId, category, date, createdAt',
      presets: 'key',
      aiSettings: 'id',
      aiReviews: 'scopeKey',
      meta: 'key'
    });
  }
}

export const db = new PokerLedgerDB();

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function ensureInitialized(
  targetDb: PokerLedgerDB = db,
  options?: { seedDemo?: boolean }
): Promise<{ hasDemo: boolean; defaultTripId: string }> {
  const seedDemo = options?.seedDemo ?? true;
  await targetDb.transaction('rw', [targetDb.trips, targetDb.sessions, targetDb.expenses, targetDb.presets, targetDb.meta], async () => {
    const daily = await targetDb.trips.get(DAILY_TRIP_ID);
    if (!daily) {
      await targetDb.trips.put(buildDailyTrip());
    }

    const initializedFlag = await targetDb.meta.get('initialized');
    if (!initializedFlag) {
      await targetDb.meta.put({ key: 'initialized', value: '1' });
      const tripCount = await targetDb.trips.count();
      if (seedDemo && tripCount <= 1) {
        const seed = buildDemoSeed();
        await targetDb.trips.put(seed.trip);
        await targetDb.sessions.bulkPut(seed.sessions);
        await targetDb.expenses.bulkPut(seed.expenses);
        await targetDb.presets.bulkPut([
          { key: 'venues', items: ['永利皇宫', '新濠天地', '美狮美高梅'] },
          { key: 'blinds', items: ['50/100', '25/50', '100/200'] },
          { key: 'currencies', items: ['HKD', 'CNY', 'KRW', 'PHP', 'USD'] }
        ]);
        await targetDb.meta.put({ key: 'hasDemo', value: '1' });
        await targetDb.meta.put({ key: 'defaultTripId', value: DEMO_TRIP_ID });
      } else {
        await targetDb.meta.put({ key: 'hasDemo', value: '0' });
        await targetDb.meta.put({ key: 'defaultTripId', value: DAILY_TRIP_ID });
      }
    }
  });

  const hasDemo = (await targetDb.meta.get('hasDemo'))?.value === '1';
  const defaultTripId = await resolveDefaultTripId(targetDb);
  return { hasDemo, defaultTripId };
}

export async function resolveDefaultTripId(targetDb: PokerLedgerDB = db): Promise<string> {
  const saved = (await targetDb.meta.get('defaultTripId'))?.value;
  if (saved) {
    const found = await targetDb.trips.get(saved);
    if (found && (found.isDaily || found.status === 'active')) {
      return found.id;
    }
  }
  const activeTrips = (await targetDb.trips.where('status').equals('active').toArray())
    .filter((t) => !t.isDaily)
    .sort((a, b) => b.createdAt - a.createdAt);
  const nextId = activeTrips[0]?.id ?? DAILY_TRIP_ID;
  await targetDb.meta.put({ key: 'defaultTripId', value: nextId });
  return nextId;
}

export async function clearDemoData(targetDb: PokerLedgerDB = db): Promise<void> {
  await targetDb.transaction('rw', [targetDb.trips, targetDb.sessions, targetDb.expenses, targetDb.meta], async () => {
    await targetDb.sessions.where('tripId').equals(DEMO_TRIP_ID).delete();
    await targetDb.expenses.where('tripId').equals(DEMO_TRIP_ID).delete();
    await targetDb.trips.delete(DEMO_TRIP_ID);
    await targetDb.meta.put({ key: 'hasDemo', value: '0' });
  });
  await resolveDefaultTripId(targetDb);
}

export async function upsertPresetItem(
  key: PresetMemory['key'],
  value: string,
  targetDb: PokerLedgerDB = db
): Promise<void> {
  const trimmed = value.trim();
  if (!trimmed) return;
  const existing = await targetDb.presets.get(key);
  const items = existing?.items ?? [];
  const next = [trimmed, ...items.filter((x) => x !== trimmed)].slice(0, 8);
  await targetDb.presets.put({ key, items: next });
}

export async function removePresetItem(
  key: PresetMemory['key'],
  value: string,
  targetDb: PokerLedgerDB = db
): Promise<void> {
  const existing = await targetDb.presets.get(key);
  if (!existing) return;
  await targetDb.presets.put({
    key,
    items: existing.items.filter((x) => x !== value)
  });
}

export interface CreateTripParams {
  name: string;
  startDate: string;
  endDate?: string;
  currency: string;
  fxToCny: number;
  defaultVenue?: string;
  defaultCashHandsPerHour: number;
}

export async function createTrip(
  params: CreateTripParams,
  targetDb: PokerLedgerDB = db
): Promise<Trip> {
  const parsed = tripInputSchema.parse({
    ...params,
    fxToCny: normalizeFx(params.fxToCny)
  });

  const trip: Trip = {
    id: createId('trip'),
    name: parsed.name,
    isDaily: false,
    status: 'active',
    startDate: parsed.startDate,
    endDate: parsed.endDate || undefined,
    currency: parsed.currency,
    fxToCny: normalizeFx(parsed.fxToCny),
    defaultVenue: parsed.defaultVenue || undefined,
    defaultCashHandsPerHour: parsed.defaultCashHandsPerHour,
    createdAt: Date.now()
  };

  await targetDb.transaction('rw', [targetDb.trips, targetDb.meta, targetDb.presets], async () => {
    await targetDb.trips.put(trip);
    await targetDb.meta.put({ key: 'defaultTripId', value: trip.id });
    if (trip.defaultVenue) {
      await upsertPresetItem('venues', trip.defaultVenue, targetDb);
    }
    await upsertPresetItem('currencies', trip.currency, targetDb);
  });

  return trip;
}

export interface UpdateTripParams {
  name: string;
  startDate: string;
  endDate?: string;
  fxToCny: number;
  defaultVenue?: string;
  defaultCashHandsPerHour: number;
  fxUpdateMode?: 'future_only' | 'recalc_following';
}

/**
 * R01-04 & RULE-03: Update trip metadata (currency immutable after creation).
 * When fxUpdateMode === 'recalc_following', ONLY records with followsTripFx === true
 * and matching trip currency get updated; manually overridden FX records stay untouched.
 */
export async function updateTrip(
  tripId: string,
  params: UpdateTripParams,
  targetDb: PokerLedgerDB = db
): Promise<Trip> {
  const existing = await targetDb.trips.get(tripId);
  if (!existing) throw new Error('行程不存在');
  if (existing.isDaily) throw new Error('内置日常分组不可修改基础货币配置');

  const parsed = tripInputSchema.parse({
    name: params.name,
    startDate: params.startDate,
    endDate: params.endDate,
    currency: existing.currency, // immutable!
    fxToCny: normalizeFx(params.fxToCny),
    defaultVenue: params.defaultVenue,
    defaultCashHandsPerHour: params.defaultCashHandsPerHour
  });

  const nextFx = normalizeFx(parsed.fxToCny);
  const fxChanged = Math.abs(nextFx - existing.fxToCny) > 1e-9;

  const updated: Trip = {
    ...existing,
    name: parsed.name,
    startDate: parsed.startDate,
    endDate: parsed.endDate || undefined,
    fxToCny: nextFx,
    defaultVenue: parsed.defaultVenue || undefined,
    defaultCashHandsPerHour: parsed.defaultCashHandsPerHour
  };

  await targetDb.transaction('rw', [targetDb.trips, targetDb.sessions, targetDb.expenses], async () => {
    await targetDb.trips.put(updated);
    if (fxChanged && params.fxUpdateMode === 'recalc_following') {
      const tripSessions = await targetDb.sessions.where('tripId').equals(tripId).toArray();
      const updatedSessions = tripSessions
        .filter((s) => s.followsTripFx && s.currency.toUpperCase() === existing.currency.toUpperCase())
        .map((s) => ({
          ...s,
          fxToCnySnapshot: nextFx,
          tripFxToCnySnapshot: nextFx
        }));
      if (updatedSessions.length > 0) {
        await targetDb.sessions.bulkPut(updatedSessions);
      }

      const tripExpenses = await targetDb.expenses.where('tripId').equals(tripId).toArray();
      const updatedExpenses = tripExpenses
        .filter((e) => e.followsTripFx && e.currency.toUpperCase() === existing.currency.toUpperCase())
        .map((e) => ({
          ...e,
          fxToCnySnapshot: nextFx,
          tripFxToCnySnapshot: nextFx
        }));
      if (updatedExpenses.length > 0) {
        await targetDb.expenses.bulkPut(updatedExpenses);
      }
    }
  });

  return updated;
}

export async function setTripStatus(
  tripId: string,
  status: 'active' | 'ended',
  targetDb: PokerLedgerDB = db
): Promise<void> {
  const existing = await targetDb.trips.get(tripId);
  if (!existing || existing.isDaily) return;
  await targetDb.trips.update(tripId, { status });
  if (status === 'active') {
    await targetDb.meta.put({ key: 'defaultTripId', value: tripId });
  } else {
    await resolveDefaultTripId(targetDb);
  }
}

export async function deleteTripCascade(
  tripId: string,
  targetDb: PokerLedgerDB = db
): Promise<{ deletedSessions: number; deletedExpenses: number; fallbackTripId: string }> {
  const existing = await targetDb.trips.get(tripId);
  if (!existing) throw new Error('行程不存在');
  if (existing.isDaily) throw new Error('内置日常分组不可删除');

  let deletedSessions = 0;
  let deletedExpenses = 0;

  await targetDb.transaction('rw', [targetDb.trips, targetDb.sessions, targetDb.expenses, targetDb.aiReviews, targetDb.meta], async () => {
    deletedSessions = await targetDb.sessions.where('tripId').equals(tripId).delete();
    deletedExpenses = await targetDb.expenses.where('tripId').equals(tripId).delete();
    await targetDb.aiReviews.delete(tripId);
    await targetDb.trips.delete(tripId);
  });

  const fallbackTripId = await resolveDefaultTripId(targetDb);
  return { deletedSessions, deletedExpenses, fallbackTripId };
}

export async function addCashSession(
  input: Omit<Session, 'id' | 'type' | 'createdAt'>,
  targetDb: PokerLedgerDB = db
): Promise<Session> {
  const parsed = cashSessionInputSchema.parse({
    ...input,
    fxToCnySnapshot: normalizeFx(input.fxToCnySnapshot),
    tripFxToCnySnapshot: normalizeFx(input.tripFxToCnySnapshot)
  });

  const session: Session = {
    id: createId('cash'),
    type: 'cash',
    createdAt: Date.now(),
    ...parsed
  };

  await targetDb.transaction('rw', [targetDb.sessions, targetDb.presets], async () => {
    await targetDb.sessions.put(session);
    if (session.venue) await upsertPresetItem('venues', session.venue, targetDb);
    await upsertPresetItem('currencies', session.currency, targetDb);
    const blindLabel =
      session.smallBlind && session.smallBlind > 0
        ? `${session.smallBlind}/${session.bigBlind}`
        : String(session.bigBlind);
    await upsertPresetItem('blinds', blindLabel, targetDb);
  });

  return session;
}

export async function addMttSession(
  input: Omit<Session, 'id' | 'type' | 'createdAt'>,
  targetDb: PokerLedgerDB = db
): Promise<Session> {
  const parsed = mttSessionInputSchema.parse({
    ...input,
    fxToCnySnapshot: normalizeFx(input.fxToCnySnapshot),
    tripFxToCnySnapshot: normalizeFx(input.tripFxToCnySnapshot)
  });

  const session: Session = {
    id: createId('mtt'),
    type: 'mtt',
    createdAt: Date.now(),
    ...parsed
  };

  await targetDb.transaction('rw', [targetDb.sessions, targetDb.presets], async () => {
    await targetDb.sessions.put(session);
    if (session.venue) await upsertPresetItem('venues', session.venue, targetDb);
    await upsertPresetItem('currencies', session.currency, targetDb);
  });

  return session;
}

export async function addExpense(
  input: Omit<Expense, 'id' | 'createdAt'>,
  targetDb: PokerLedgerDB = db
): Promise<Expense> {
  const parsed = expenseInputSchema.parse({
    ...input,
    fxToCnySnapshot: normalizeFx(input.fxToCnySnapshot),
    tripFxToCnySnapshot: normalizeFx(input.tripFxToCnySnapshot)
  });

  const expense: Expense = {
    id: createId('exp'),
    createdAt: Date.now(),
    ...parsed
  };

  await targetDb.transaction('rw', [targetDb.expenses, targetDb.presets], async () => {
    await targetDb.expenses.put(expense);
    await upsertPresetItem('currencies', expense.currency, targetDb);
  });

  return expense;
}

/**
 * R02-06: Update session (supports reassigning to another trip, preserving native currency & fxToCnySnapshot
 * and backfilling destination trip's current fxToCny as tripFxToCnySnapshot).
 */
export async function updateSession(
  session: Session,
  targetDb: PokerLedgerDB = db
): Promise<Session> {
  const existing = await targetDb.sessions.get(session.id);
  if (!existing) throw new Error('牌局记录不存在');
  const destTrip = await targetDb.trips.get(session.tripId);
  if (!destTrip) throw new Error('目标行程不存在');

  const tripChanged = existing.tripId !== session.tripId;
  const tripFxSnapshot = tripChanged ? destTrip.fxToCny : session.tripFxToCnySnapshot;
  const followsTripFx =
    tripChanged
      ? session.currency.toUpperCase() === destTrip.currency.toUpperCase() &&
        Math.abs(session.fxToCnySnapshot - destTrip.fxToCny) < 1e-9
      : session.followsTripFx;

  const candidate: Session = {
    ...session,
    fxToCnySnapshot: normalizeFx(session.fxToCnySnapshot),
    tripFxToCnySnapshot: normalizeFx(tripFxSnapshot),
    followsTripFx
  };

  if (candidate.type === 'cash') {
    cashSessionInputSchema.parse(candidate);
  } else {
    mttSessionInputSchema.parse(candidate);
  }

  await targetDb.sessions.put(candidate);
  return candidate;
}

export async function updateExpense(
  expense: Expense,
  targetDb: PokerLedgerDB = db
): Promise<Expense> {
  const existing = await targetDb.expenses.get(expense.id);
  if (!existing) throw new Error('差旅记录不存在');
  const destTrip = await targetDb.trips.get(expense.tripId);
  if (!destTrip) throw new Error('目标行程不存在');

  const tripChanged = existing.tripId !== expense.tripId;
  const tripFxSnapshot = tripChanged ? destTrip.fxToCny : expense.tripFxToCnySnapshot;
  const followsTripFx =
    tripChanged
      ? expense.currency.toUpperCase() === destTrip.currency.toUpperCase() &&
        Math.abs(expense.fxToCnySnapshot - destTrip.fxToCny) < 1e-9
      : expense.followsTripFx;

  const candidate: Expense = {
    ...expense,
    fxToCnySnapshot: normalizeFx(expense.fxToCnySnapshot),
    tripFxToCnySnapshot: normalizeFx(tripFxSnapshot),
    followsTripFx
  };

  expenseInputSchema.parse(candidate);
  await targetDb.expenses.put(candidate);
  return candidate;
}

export async function deleteSession(id: string, targetDb: PokerLedgerDB = db): Promise<Session | undefined> {
  const existing = await targetDb.sessions.get(id);
  if (existing) await targetDb.sessions.delete(id);
  return existing;
}

export async function deleteExpense(id: string, targetDb: PokerLedgerDB = db): Promise<Expense | undefined> {
  const existing = await targetDb.expenses.get(id);
  if (existing) await targetDb.expenses.delete(id);
  return existing;
}

export async function restoreSession(session: Session, targetDb: PokerLedgerDB = db): Promise<void> {
  await targetDb.sessions.put(session);
}

export async function restoreExpense(expense: Expense, targetDb: PokerLedgerDB = db): Promise<void> {
  await targetDb.expenses.put(expense);
}

/**
 * Batch atomic write for AI confirmed drafts (RULE-07).
 */
export async function batchCommitRecords(
  sessions: readonly Session[],
  expenses: readonly Expense[],
  targetDb: PokerLedgerDB = db
): Promise<void> {
  for (const s of sessions) {
    if (s.type === 'cash') cashSessionInputSchema.parse(s);
    else mttSessionInputSchema.parse(s);
  }
  for (const e of expenses) {
    expenseInputSchema.parse(e);
  }

  await targetDb.transaction('rw', [targetDb.sessions, targetDb.expenses, targetDb.presets], async () => {
    if (sessions.length > 0) await targetDb.sessions.bulkPut([...sessions]);
    if (expenses.length > 0) await targetDb.expenses.bulkPut([...expenses]);
    for (const s of sessions) {
      if (s.venue) await upsertPresetItem('venues', s.venue, targetDb);
      await upsertPresetItem('currencies', s.currency, targetDb);
      if (s.type === 'cash' && s.bigBlind) {
        const blindLabel = s.smallBlind ? `${s.smallBlind}/${s.bigBlind}` : String(s.bigBlind);
        await upsertPresetItem('blinds', blindLabel, targetDb);
      }
    }
    for (const e of expenses) {
      await upsertPresetItem('currencies', e.currency, targetDb);
    }
  });
}

/**
 * RULE-08: Atomic replace or append-only ID merge for backup JSON.
 */
export async function importBackupPayload(
  payload: BackupPayload,
  mode: 'overwrite' | 'merge',
  targetDb: PokerLedgerDB = db
): Promise<{ addedTrips: number; addedSessions: number; addedExpenses: number; skippedCount: number }> {
  let addedTrips = 0;
  let addedSessions = 0;
  let addedExpenses = 0;
  let skippedCount = 0;

  await targetDb.transaction(
    'rw',
    [targetDb.trips, targetDb.sessions, targetDb.expenses, targetDb.presets, targetDb.meta],
    async () => {
      if (mode === 'overwrite') {
        await targetDb.trips.clear();
        await targetDb.sessions.clear();
        await targetDb.expenses.clear();
        await targetDb.presets.clear();

        const hasDaily = payload.trips.some((t) => t.id === DAILY_TRIP_ID);
        const tripsToWrite = hasDaily ? payload.trips : [buildDailyTrip(), ...payload.trips];
        await targetDb.trips.bulkPut(tripsToWrite);
        await targetDb.sessions.bulkPut(payload.sessions);
        await targetDb.expenses.bulkPut(payload.expenses);
        if (payload.presets && payload.presets.length > 0) {
          await targetDb.presets.bulkPut(payload.presets);
        }
        await targetDb.meta.put({ key: 'hasDemo', value: '0' });
        addedTrips = tripsToWrite.length;
        addedSessions = payload.sessions.length;
        addedExpenses = payload.expenses.length;
      } else {
        const existingTrips = new Set((await targetDb.trips.toArray()).map((t) => t.id));
        const existingSessions = new Set((await targetDb.sessions.toArray()).map((s) => s.id));
        const existingExpenses = new Set((await targetDb.expenses.toArray()).map((e) => e.id));

        for (const t of payload.trips) {
          if (t.id === DAILY_TRIP_ID || existingTrips.has(t.id)) {
            if (t.id !== DAILY_TRIP_ID) skippedCount += 1;
            continue;
          }
          await targetDb.trips.put(t);
          existingTrips.add(t.id);
          addedTrips += 1;
        }
        for (const s of payload.sessions) {
          if (existingSessions.has(s.id)) {
            skippedCount += 1;
            continue;
          }
          await targetDb.sessions.put(s);
          existingSessions.add(s.id);
          addedSessions += 1;
        }
        for (const e of payload.expenses) {
          if (existingExpenses.has(e.id)) {
            skippedCount += 1;
            continue;
          }
          await targetDb.expenses.put(e);
          existingExpenses.add(e.id);
          addedExpenses += 1;
        }
      }
    }
  );

  await resolveDefaultTripId(targetDb);
  return { addedTrips, addedSessions, addedExpenses, skippedCount };
}

export async function markBackupExported(targetDb: PokerLedgerDB = db, now = Date.now()): Promise<void> {
  await targetDb.meta.put({ key: 'lastExportedAt', value: String(now) });
}

export async function shouldShowBackupReminder(
  targetDb: PokerLedgerDB = db,
  now = Date.now()
): Promise<boolean> {
  const dismissedUntil = Number((await targetDb.meta.get('reminderDismissedUntil'))?.value ?? '0');
  if (dismissedUntil > now) return false;

  const hasDemo = (await targetDb.meta.get('hasDemo'))?.value === '1';
  const sessionCount = await targetDb.sessions.count();
  const expenseCount = await targetDb.expenses.count();
  const totalRecords = sessionCount + expenseCount;
  if (totalRecords === 0 || (hasDemo && totalRecords <= 7)) return false;

  const lastExported = Number((await targetDb.meta.get('lastExportedAt'))?.value ?? '0');
  if (lastExported <= 0) {
    return totalRecords >= 10;
  }
  const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
  return now - lastExported > FOURTEEN_DAYS_MS;
}

export async function dismissBackupReminder(targetDb: PokerLedgerDB = db, now = Date.now()): Promise<void> {
  const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
  await targetDb.meta.put({ key: 'reminderDismissedUntil', value: String(now + THREE_DAYS_MS) });
}
