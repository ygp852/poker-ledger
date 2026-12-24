import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addCashSession,
  addExpense,
  addMttSession,
  clearDemoData,
  createTrip,
  deleteTripCascade,
  dismissBackupReminder,
  ensureInitialized,
  importBackupPayload,
  markBackupExported,
  PokerLedgerDB,
  removePresetItem,
  setTripStatus,
  shouldShowBackupReminder,
  updateSession,
  updateTrip
} from '../db/database';
import { buildBackupJson, buildUnifiedCsv, parseAndValidateBackupJson } from '../domain/exportImport';
import { computeDashboardMetrics } from '../domain/metrics';
import { DAILY_TRIP_ID } from '../domain/types';

let testDb: PokerLedgerDB;

beforeEach(() => {
  testDb = new PokerLedgerDB(`test_db_${Date.now()}_${Math.random().toString(36).slice(2)}`);
});

afterEach(async () => {
  await testDb.delete();
});

describe('DB Transactions, Backup & State Machine: SMOKE-02, FLOW-01~03, FLOW-05~06, RISK-04', () => {
  it('SMOKE-02: initializes trip_daily and demo Macau trip, and clears demo cleanly', async () => {
    const init = await ensureInitialized(testDb, { seedDemo: true });
    expect(init.hasDemo).toBe(true);
    const daily = await testDb.trips.get(DAILY_TRIP_ID);
    expect(daily?.isDaily).toBe(true);
    expect(await testDb.sessions.count()).toBe(5);
    expect(await testDb.expenses.count()).toBe(2);

    await clearDemoData(testDb);
    expect(await testDb.sessions.count()).toBe(0);
    expect(await testDb.expenses.count()).toBe(0);
    expect(await testDb.trips.get(DAILY_TRIP_ID)).toBeDefined();
    await expect(deleteTripCascade(DAILY_TRIP_ID, testDb)).rejects.toThrow('不可删除');
  });

  it('FLOW-01, FLOW-02, FLOW-03: trip creation, LRU presets, MTT+expense isolation', async () => {
    await ensureInitialized(testDb, { seedDemo: false });
    const macau = await createTrip(
      {
        name: '2026年12月·澳门',
        startDate: '2026-12-20',
        currency: 'HKD',
        fxToCny: 0.9285,
        defaultVenue: '永利皇宫',
        defaultCashHandsPerHour: 30
      },
      testDb
    );

    const cash = await addCashSession(
      {
        tripId: macau.id,
        date: '2026-12-24',
        durationHours: 5.5,
        handsPerHour: 30,
        currency: 'HKD',
        fxToCnySnapshot: 0.9285,
        tripFxToCnySnapshot: 0.9285,
        followsTripFx: true,
        smallBlind: 50,
        bigBlind: 100,
        buyIn: 20000,
        cashOut: 29500,
        venue: '永利皇宫'
      },
      testDb
    );

    // LRU cap test (add 10 venues -> capped at 8, and removable)
    for (let i = 1; i <= 10; i++) {
      await addCashSession(
        {
          tripId: macau.id,
          date: '2026-12-24',
          durationHours: 1,
          handsPerHour: 30,
          currency: 'HKD',
          fxToCnySnapshot: 0.9285,
          tripFxToCnySnapshot: 0.9285,
          followsTripFx: true,
          bigBlind: 100,
          buyIn: 5000,
          cashOut: 5000,
          venue: `场馆${i}`
        },
        testDb
      );
    }
    const venuesPreset = await testDb.presets.get('venues');
    expect(venuesPreset?.items.length).toBe(8);
    expect(venuesPreset?.items[0]).toBe('场馆10');
    await removePresetItem('venues', '场馆10', testDb);
    expect((await testDb.presets.get('venues'))?.items).not.toContain('场馆10');

    // Delete extra zero sessions to verify pure metrics cleanly
    const allS = await testDb.sessions.toArray();
    for (const s of allS) {
      if (s.id !== cash.id) await testDb.sessions.delete(s.id);
    }

    await addMttSession(
      {
        tripId: macau.id,
        date: '2026-12-24',
        durationHours: 7,
        handsPerHour: 22,
        currency: 'HKD',
        fxToCnySnapshot: 0.9285,
        tripFxToCnySnapshot: 0.9285,
        followsTripFx: true,
        unitBuyIn: 5000,
        entries: 2,
        totalBuyIn: 11000, // 6000 (with Add-on) + 5000 re-entry
        payout: 22000
      },
      testDb
    );

    const beforeExp = computeDashboardMetrics(
      await testDb.sessions.where('tripId').equals(macau.id).toArray(),
      [],
      'trip',
      macau
    );

    await addExpense(
      {
        tripId: macau.id,
        date: '2026-12-24',
        category: 'hotel',
        amount: 1450,
        currency: 'HKD',
        fxToCnySnapshot: 0.9285,
        tripFxToCnySnapshot: 0.9285,
        followsTripFx: true
      },
      testDb
    );

    const afterExp = computeDashboardMetrics(
      await testDb.sessions.where('tripId').equals(macau.id).toArray(),
      await testDb.expenses.where('tripId').equals(macau.id).toArray(),
      'trip',
      macau
    );

    // RULE-04 strict isolation
    expect(afterExp.cash.bbPer100).toBe(beforeExp.cash.bbPer100);
    expect(afterExp.mtt.roi).toBe(beforeExp.mtt.roi);
    expect(afterExp.cash.hourlyRate).toBe(beforeExp.cash.hourlyRate);
    expect(afterExp.mtt.hourlyRate).toBe(beforeExp.mtt.hourlyRate);
    expect(afterExp.totalTableProfit).toBe(20500);
    expect(afterExp.totalExpense).toBe(1450);
    expect(afterExp.netProfit).toBe(19050);
  });

  it('FLOW-06: parallel active trips, reassign trip snapshot, selective FX recalc & cascade delete fallback', async () => {
    await ensureInitialized(testDb, { seedDemo: false });
    const t1 = await createTrip(
      {
        name: '澳门',
        startDate: '2026-12-20',
        currency: 'HKD',
        fxToCny: 0.92,
        defaultCashHandsPerHour: 30
      },
      testDb
    );
    const t2 = await createTrip(
      {
        name: '济州',
        startDate: '2026-12-22',
        currency: 'KRW',
        fxToCny: 0.00525,
        defaultCashHandsPerHour: 25
      },
      testDb
    );

    // Daily session reassigned to Macau trip
    const dailySession = await addCashSession(
      {
        tripId: DAILY_TRIP_ID,
        date: '2026-12-21',
        durationHours: 3,
        handsPerHour: 25,
        currency: 'CNY',
        fxToCnySnapshot: 1.0,
        tripFxToCnySnapshot: 1.0,
        followsTripFx: true,
        bigBlind: 50,
        buyIn: 5000,
        cashOut: 6000
      },
      testDb
    );

    const moved = await updateSession({ ...dailySession, tripId: t1.id }, testDb);
    expect(moved.currency).toBe('CNY');
    expect(moved.fxToCnySnapshot).toBe(1.0);
    expect(moved.tripFxToCnySnapshot).toBe(0.92);
    expect(moved.followsTripFx).toBe(false);

    // Add one followsTripFx HKD session & one manually overridden HKD session
    const sFollow = await addCashSession(
      {
        tripId: t1.id,
        date: '2026-12-21',
        durationHours: 4,
        handsPerHour: 30,
        currency: 'HKD',
        fxToCnySnapshot: 0.92,
        tripFxToCnySnapshot: 0.92,
        followsTripFx: true,
        bigBlind: 100,
        buyIn: 10000,
        cashOut: 12000
      },
      testDb
    );
    const sManual = await addCashSession(
      {
        tripId: t1.id,
        date: '2026-12-21',
        durationHours: 4,
        handsPerHour: 30,
        currency: 'HKD',
        fxToCnySnapshot: 0.91,
        tripFxToCnySnapshot: 0.92,
        followsTripFx: false,
        bigBlind: 100,
        buyIn: 10000,
        cashOut: 12000
      },
      testDb
    );

    // Update FX with recalc_following: ONLY sFollow gets updated!
    await updateTrip(
      t1.id,
      {
        name: '澳门更新',
        startDate: '2026-12-20',
        fxToCny: 0.935,
        defaultCashHandsPerHour: 30,
        fxUpdateMode: 'recalc_following'
      },
      testDb
    );
    expect((await testDb.sessions.get(sFollow.id))?.fxToCnySnapshot).toBe(0.935);
    expect((await testDb.sessions.get(sManual.id))?.fxToCnySnapshot).toBe(0.91);
    expect((await testDb.sessions.get(moved.id))?.tripFxToCnySnapshot).toBe(0.92);

    // End & reopen
    await setTripStatus(t2.id, 'ended', testDb);
    expect((await testDb.trips.get(t2.id))?.status).toBe('ended');
    await setTripStatus(t2.id, 'active', testDb);
    expect((await testDb.trips.get(t2.id))?.status).toBe('active');

    // Cascade delete t1 -> fallback to t2
    const delRes = await deleteTripCascade(t1.id, testDb);
    expect(delRes.deletedSessions).toBe(3);
    expect(delRes.fallbackTripId).toBe(t2.id);

    // Cascade delete t2 -> fallback to trip_daily
    const delRes2 = await deleteTripCascade(t2.id, testDb);
    expect(delRes2.fallbackTripId).toBe(DAILY_TRIP_ID);
  });

  it('FLOW-05 & RISK-04: JSON/CSV export strips API key, atomic rollback on corrupt backup, merge dedup & 14-day reminder', async () => {
    await ensureInitialized(testDb, { seedDemo: false });
    const secretKey = 'sk-test-secret-987654321';
    await testDb.aiSettings.put({ id: 'default', provider: 'deepseek', apiKey: secretKey });

    const trip = await createTrip(
      {
        name: '马尼拉',
        startDate: '2026-12-10',
        currency: 'PHP',
        fxToCny: 0.1265,
        defaultCashHandsPerHour: 25
      },
      testDb
    );

    const s1 = await addCashSession(
      {
        tripId: trip.id,
        date: '2026-12-11',
        durationHours: 4,
        handsPerHour: 25,
        currency: 'PHP',
        fxToCnySnapshot: 0.1265,
        tripFxToCnySnapshot: 0.1265,
        followsTripFx: true,
        bigBlind: 200,
        buyIn: 20000,
        cashOut: 32000,
        note: '含逗号,与"引号"'
      },
      testDb
    );

    await addExpense(
      {
        tripId: trip.id,
        date: '2026-12-11',
        category: 'hotel',
        amount: 6000,
        currency: 'PHP',
        fxToCnySnapshot: 0.1265,
        tripFxToCnySnapshot: 0.1265,
        followsTripFx: true
      },
      testDb
    );

    const jsonStr = buildBackupJson(
      await testDb.trips.toArray(),
      await testDb.sessions.toArray(),
      await testDb.expenses.toArray(),
      await testDb.presets.toArray()
    );
    const csvStr = buildUnifiedCsv(
      await testDb.trips.toArray(),
      await testDb.sessions.toArray(),
      await testDb.expenses.toArray()
    );

    // RULE-09: Zero API Key leakage
    expect(jsonStr).not.toContain(secretKey);
    expect(csvStr).not.toContain(secretKey);
    expect(csvStr.startsWith('\uFEFF')).toBe(true);
    expect(csvStr).toContain('现金桌');
    expect(csvStr).toContain('差旅');

    // RISK-04: Corrupt JSON & orphan foreign key rejected without touching DB
    expect(parseAndValidateBackupJson('{not json').ok).toBe(false);
    const orphanBackup = JSON.stringify({
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      trips: [],
      sessions: [{ ...s1, tripId: 'trip_non_existent' }],
      expenses: []
    });
    expect(parseAndValidateBackupJson(orphanBackup).ok).toBe(false);
    expect(await testDb.sessions.count()).toBe(1);

    // Overwrite import into fresh DB
    const parsedValid = parseAndValidateBackupJson(jsonStr);
    expect(parsedValid.ok).toBe(true);
    if (!parsedValid.ok) return;

    const freshDb = new PokerLedgerDB(`fresh_${Date.now()}`);
    await ensureInitialized(freshDb, { seedDemo: false });
    await importBackupPayload(parsedValid.data, 'overwrite', freshDb);
    expect(await freshDb.sessions.count()).toBe(1);
    expect(await freshDb.expenses.count()).toBe(1);

    // Merge import with 1 duplicate session + 1 new session + trip_daily
    const mergePayload = {
      ...parsedValid.data,
      sessions: [
        ...parsedValid.data.sessions,
        { ...s1, id: 'cash_brand_new_1', cashOut: 40000 }
      ]
    };
    const mergeStats = await importBackupPayload(mergePayload, 'merge', freshDb);
    expect(mergeStats.addedSessions).toBe(1);
    expect(mergeStats.skippedCount).toBeGreaterThanOrEqual(2); // dup trip + dup session + dup expense
    expect((await freshDb.trips.where('id').equals(DAILY_TRIP_ID).toArray()).length).toBe(1);
    await freshDb.delete();

    // 14-day & 10-record backup reminder check
    const baseTime = 1_700_000_000_000;
    expect(await shouldShowBackupReminder(testDb, baseTime)).toBe(false); // only 2 records
    for (let i = 0; i < 8; i++) {
      await addExpense(
        {
          tripId: trip.id,
          date: '2026-12-12',
          category: 'food',
          amount: 500,
          currency: 'PHP',
          fxToCnySnapshot: 0.1265,
          tripFxToCnySnapshot: 0.1265,
          followsTripFx: true
        },
        testDb
      );
    }
    expect(await shouldShowBackupReminder(testDb, baseTime)).toBe(true); // >= 10 records never exported
    await markBackupExported(testDb, baseTime);
    expect(await shouldShowBackupReminder(testDb, baseTime + 5 * 86400_000)).toBe(false);
    expect(await shouldShowBackupReminder(testDb, baseTime + 15 * 86400_000)).toBe(true);
    await dismissBackupReminder(testDb, baseTime + 15 * 86400_000);
    expect(await shouldShowBackupReminder(testDb, baseTime + 15 * 86400_000 + 1000)).toBe(false);
  });
});
