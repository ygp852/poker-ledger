import { describe, expect, it } from 'vitest';
import {
  formatMoney,
  normalizeFx,
  toCny,
  toTripCurrency
} from '../domain/currencies';
import {
  calcDurationFromTimes,
  computeDashboardMetrics,
  computeDataFingerprint,
  estimateHands,
  getCashTierLabel,
  getMttTierLabel
} from '../domain/metrics';
import { cashSessionInputSchema, mttSessionInputSchema } from '../domain/validators';
import type { Expense, Session, Trip } from '../domain/types';

function makeTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip_hkd',
    name: '澳门测试趟',
    isDaily: false,
    status: 'active',
    startDate: '2026-12-20',
    currency: 'HKD',
    fxToCny: 0.9285,
    defaultCashHandsPerHour: 30,
    createdAt: 1000,
    ...overrides
  };
}

describe('Domain Engine: FLOW-04, RISK-01, RISK-02, RISK-05', () => {
  it('FLOW-02/RISK-01: overnight duration, zero-division guard, and strict schema validation', () => {
    expect(calcDurationFromTimes('22:00', '03:30')).toBe(5.5);
    expect(calcDurationFromTimes('14:00', '18:30')).toBe(4.5);

    // Minimum legal short session 0.1h * 5 hands/h = 0.5 -> clamped to 1 hand (never 0)
    expect(estimateHands(0.1, 5)).toBe(1);

    // Reject illegal inputs per RULE-01 & RULE-02
    const baseCash = {
      tripId: 'trip_hkd',
      date: '2026-12-24',
      durationHours: 5,
      handsPerHour: 30,
      currency: 'HKD',
      fxToCnySnapshot: 0.9285,
      tripFxToCnySnapshot: 0.9285,
      followsTripFx: true,
      bigBlind: 100,
      buyIn: 20000,
      cashOut: 25000
    };
    expect(cashSessionInputSchema.safeParse({ ...baseCash, durationHours: 0 }).success).toBe(false);
    expect(cashSessionInputSchema.safeParse({ ...baseCash, durationHours: 25 }).success).toBe(false);
    expect(cashSessionInputSchema.safeParse({ ...baseCash, buyIn: 0 }).success).toBe(false);
    expect(cashSessionInputSchema.safeParse({ ...baseCash, buyIn: -100 }).success).toBe(false);
    expect(cashSessionInputSchema.safeParse({ ...baseCash, bigBlind: 0 }).success).toBe(false);
    expect(cashSessionInputSchema.safeParse({ ...baseCash, handsPerHour: 4 }).success).toBe(false);
    expect(cashSessionInputSchema.safeParse({ ...baseCash, handsPerHour: 81 }).success).toBe(false);
    expect(cashSessionInputSchema.safeParse(baseCash).success).toBe(true);

    expect(
      mttSessionInputSchema.safeParse({
        tripId: 'trip_hkd',
        date: '2026-12-24',
        durationHours: 4,
        handsPerHour: 22,
        currency: 'HKD',
        fxToCnySnapshot: 0.9285,
        tripFxToCnySnapshot: 0.9285,
        followsTripFx: true,
        totalBuyIn: 0,
        payout: 1000
      }).success
    ).toBe(false);
  });

  it('RISK-01: empty, cash-only, and expense-only views return null (no NaN / Infinity)', () => {
    const empty = computeDashboardMetrics([], [], 'cny');
    expect(empty.combinedTableHourly).toBeNull();
    expect(empty.cash.bbPer100).toBeNull();
    expect(empty.mtt.roi).toBeNull();
    expect(Number.isNaN(empty.netProfit)).toBe(false);

    const expOnly = computeDashboardMetrics(
      [],
      [
        {
          id: 'e1',
          tripId: 'trip_hkd',
          date: '2026-12-24',
          createdAt: 1,
          category: 'hotel',
          amount: 1000,
          currency: 'HKD',
          fxToCnySnapshot: 0.9285,
          tripFxToCnySnapshot: 0.9285,
          followsTripFx: true
        }
      ],
      'cny'
    );
    expect(expOnly.totalTableProfit).toBe(0);
    expect(expOnly.netProfit).toBeCloseTo(-928.5, 2);
    expect(expOnly.combinedNetHourly).toBeNull();
    expect(expOnly.expenseRatio).toBeNull();
  });

  it('FLOW-04: gap-free tiers, separate currency+BB groups, 95% CI, observation lock & drawdown', () => {
    // Verify gap-free tier boundaries including 2.5 BB/100
    expect(getCashTierLabel(-0.1)).toContain('亏损');
    expect(getCashTierLabel(0)).toContain('[0, 3)');
    expect(getCashTierLabel(2.5)).toContain('[0, 3)');
    expect(getCashTierLabel(3.0)).toContain('[3, 5)');
    expect(getCashTierLabel(5.0)).toContain('[5, 7)');
    expect(getCashTierLabel(7.0)).toContain('顶级');

    expect(getMttTierLabel(0)).toContain('亏损');
    expect(getMttTierLabel(5)).toContain('(0%, 10%)');
    expect(getMttTierLabel(10)).toContain('[10%, 20%)');
    expect(getMttTierLabel(20)).toContain('[20%, 30%)');
    expect(getMttTierLabel(30)).toContain('顶级');

    // Separate currency + bigBlind groups: HKD 100 vs PHP 100 must NOT merge
    const sessions: Session[] = [
      {
        id: 'c1',
        tripId: 't1',
        type: 'cash',
        date: '2026-12-20',
        createdAt: 10,
        durationHours: 10,
        handsPerHour: 30, // 300 hands
        currency: 'HKD',
        fxToCnySnapshot: 0.9285,
        tripFxToCnySnapshot: 0.9285,
        followsTripFx: true,
        smallBlind: 50,
        bigBlind: 100,
        buyIn: 10000,
        cashOut: 13000 // +30 BB -> +10 BB/100
      },
      {
        id: 'c2',
        tripId: 't1',
        type: 'cash',
        date: '2026-12-20',
        createdAt: 20, // same day, later createdAt -> drawdown tested
        durationHours: 10,
        handsPerHour: 30, // 300 hands
        currency: 'PHP',
        fxToCnySnapshot: 0.1265,
        tripFxToCnySnapshot: 0.1265,
        followsTripFx: true,
        smallBlind: 50,
        bigBlind: 100,
        buyIn: 10000,
        cashOut: 8500 // -15 BB -> -5 BB/100
      }
    ];

    const m = computeDashboardMetrics(sessions, [], 'cny');
    expect(m.cash.stakeGroups).toHaveLength(2);
    const hkdGroup = m.cash.stakeGroups.find((g) => g.key === 'HKD|100');
    const phpGroup = m.cash.stakeGroups.find((g) => g.key === 'PHP|100');
    expect(hkdGroup?.bbPer100).toBeCloseTo(10, 5);
    expect(phpGroup?.bbPer100).toBeCloseTo(-5, 5);

    // Combined: +15 BB over 600 hands (6 hundred-hands) = +2.5 BB/100
    expect(m.cash.bbPer100).toBeCloseTo(2.5, 5);
    expect(m.cash.tierLabel).toContain('[0, 3)');
    // Under 5000 hands -> observation stage, tier locked
    expect(m.cash.stage).toBe('observation');
    expect(m.cash.tierLocked).toBe(true);
    // 95% CI: 2.5 +- 1.96 * (90 / sqrt(6))
    const expectedSe = 90 / Math.sqrt(6);
    expect(m.cash.ciLow).toBeCloseTo(2.5 - 1.96 * expectedSe, 5);
    expect(m.cash.ciHigh).toBeCloseTo(2.5 + 1.96 * expectedSe, 5);
    // BB drawdown: peak +30 BB -> +15 BB => maxDrawdownBB = 15
    expect(m.cash.maxDrawdownBB).toBeCloseTo(15, 5);
  });

  it('RISK-02: 6-decimal weak currency precision (VND/KRW) & frozen cross-currency trip conversion', () => {
    const vndFx = normalizeFx(0.000285);
    const krwFx = normalizeFx(0.00525);
    expect(vndFx).toBe(0.000285);
    expect(krwFx).toBe(0.00525);

    const vndCny = toCny(50_000_000, vndFx);
    expect(vndCny).toBeCloseTo(14250, 2);
    const krwCny = toCny(4_000_000, krwFx);
    expect(krwCny).toBeCloseTo(21000, 2);

    // Cross-currency USD session inside an HKD trip; later trip.fxToCny changes to 0.95 (future_only)
    const tripAfterFxChange = makeTrip({ fxToCny: 0.95 });
    const oldUsdSession: Session = {
      id: 's_usd',
      tripId: 'trip_hkd',
      type: 'cash',
      date: '2026-12-21',
      createdAt: 1,
      durationHours: 5,
      handsPerHour: 30,
      currency: 'USD',
      fxToCnySnapshot: 7.245,
      tripFxToCnySnapshot: 0.9285, // frozen at write time!
      followsTripFx: false,
      bigBlind: 5,
      buyIn: 1000,
      cashOut: 2000 // +1000 USD
    };

    const beforeMetrics = computeDashboardMetrics([oldUsdSession], [], 'trip', makeTrip({ fxToCny: 0.9285 }));
    const afterMetrics = computeDashboardMetrics([oldUsdSession], [], 'trip', tripAfterFxChange);

    // Must remain 100% identical in both trip currency and CNY!
    expect(afterMetrics.totalTableProfit).toBeCloseTo(beforeMetrics.totalTableProfit, 6);
    expect(afterMetrics.totalTableProfit).toBeCloseTo(toTripCurrency(1000, 'USD', 7.245, 'HKD', 0.9285), 6);
    expect(formatMoney(14250, 'CNY', { signed: true })).toBe('+¥14,250');
  });

  it('RISK-05: 200 cash + 60 MTT + 50 expenses across 4 currencies compute in < 100ms accurately', () => {
    const currs: [string, number, number][] = [
      ['HKD', 0.9285, 100],
      ['KRW', 0.00525, 2000],
      ['PHP', 0.1265, 200],
      ['USD', 7.245, 10]
    ];
    const sessions: Session[] = [];
    const expenses: Expense[] = [];

    let manualCashCny = 0;
    let manualCashBB = 0;
    let manualCashHands = 0;
    for (let i = 0; i < 200; i++) {
      const [c, fx, bb] = currs[i % currs.length]!;
      const buyIn = bb * 100;
      const deltaBB = i % 3 === 0 ? -40 : 35;
      const cashOut = buyIn + deltaBB * bb;
      sessions.push({
        id: `bulk_c_${i}`,
        tripId: 't_bulk',
        type: 'cash',
        date: `2026-0${1 + (i % 9)}-${String(1 + (i % 28)).padStart(2, '0')}`,
        createdAt: i,
        durationHours: 4,
        handsPerHour: 30,
        currency: c,
        fxToCnySnapshot: fx,
        tripFxToCnySnapshot: fx,
        followsTripFx: true,
        bigBlind: bb,
        buyIn,
        cashOut
      });
      manualCashCny += (cashOut - buyIn) * fx;
      manualCashBB += deltaBB;
      manualCashHands += 120;
    }

    let manualMttBuyInCny = 0;
    let manualMttPayoutCny = 0;
    for (let i = 0; i < 60; i++) {
      const [c, fx] = currs[i % currs.length]!;
      const totalBuyIn = 1000;
      const payout = i % 4 === 0 ? 5000 : 0; // 25% ITM, all hits >= 3x
      sessions.push({
        id: `bulk_m_${i}`,
        tripId: 't_bulk',
        type: 'mtt',
        date: `2026-0${1 + (i % 9)}-${String(1 + (i % 28)).padStart(2, '0')}`,
        createdAt: 1000 + i,
        durationHours: 5,
        handsPerHour: 22,
        currency: c,
        fxToCnySnapshot: fx,
        tripFxToCnySnapshot: fx,
        followsTripFx: true,
        totalBuyIn,
        payout
      });
      manualMttBuyInCny += totalBuyIn * fx;
      manualMttPayoutCny += payout * fx;
    }

    let manualExpCny = 0;
    for (let i = 0; i < 50; i++) {
      const [c, fx] = currs[i % currs.length]!;
      const amount = 500;
      expenses.push({
        id: `bulk_e_${i}`,
        tripId: 't_bulk',
        date: `2026-0${1 + (i % 9)}-${String(1 + (i % 28)).padStart(2, '0')}`,
        createdAt: 2000 + i,
        category: 'hotel',
        amount,
        currency: c,
        fxToCnySnapshot: fx,
        tripFxToCnySnapshot: fx,
        followsTripFx: true
      });
      manualExpCny += amount * fx;
    }

    const start = performance.now();
    const res = computeDashboardMetrics(sessions, expenses, 'cny');
    const elapsed = performance.now() - start;

    expect(elapsed).toBeLessThan(100);
    expect(res.cash.totalHands).toBe(manualCashHands);
    expect(res.cash.stage).toBe('conclusive'); // 24,000 hands >= 20,000
    expect(res.cash.tierLocked).toBe(false);
    expect(res.mtt.stage).toBe('reference'); // 60 MTT in [30, 99]
    expect(res.mtt.tierLocked).toBe(false);
    expect(res.cash.stakeGroups).toHaveLength(4);
    expect(res.cash.profit).toBeCloseTo(manualCashCny, 2);
    expect(res.cash.bbPer100).toBeCloseTo(manualCashBB / (manualCashHands / 100), 4);
    expect(res.mtt.roi).toBeCloseTo(((manualMttPayoutCny - manualMttBuyInCny) / manualMttBuyInCny) * 100, 4);
    expect(res.mtt.itmRate).toBeCloseTo(25, 4);
    expect(res.mtt.bigHitRate).toBeCloseTo(25, 4);
    expect(res.totalExpense).toBeCloseTo(manualExpCny, 2);
    expect(res.netProfit).toBeCloseTo(manualCashCny + (manualMttPayoutCny - manualMttBuyInCny) - manualExpCny, 2);
  });

  it('AUDIT-REG-3: computeDataFingerprint invalidates when bigBlind, handsPerHour, or equal-profit MTT buyIn/payout change', () => {
    const cash: Session = {
      id: 's1',
      tripId: 't1',
      type: 'cash',
      date: '2026-12-24',
      createdAt: 1,
      durationHours: 5,
      handsPerHour: 30,
      currency: 'HKD',
      fxToCnySnapshot: 0.9285,
      tripFxToCnySnapshot: 0.9285,
      followsTripFx: true,
      bigBlind: 100,
      buyIn: 10000,
      cashOut: 15000
    };
    const mtt: Session = {
      id: 'm1',
      tripId: 't1',
      type: 'mtt',
      date: '2026-12-24',
      createdAt: 2,
      durationHours: 6,
      handsPerHour: 22,
      currency: 'HKD',
      fxToCnySnapshot: 0.9285,
      tripFxToCnySnapshot: 0.9285,
      followsTripFx: true,
      totalBuyIn: 5000,
      payout: 10000
    };
    const fp0 = computeDataFingerprint([cash, mtt], []);
    expect(computeDataFingerprint([{ ...cash, bigBlind: 200 }, mtt], [])).not.toBe(fp0);
    expect(computeDataFingerprint([{ ...cash, handsPerHour: 60 }, mtt], [])).not.toBe(fp0);
    expect(computeDataFingerprint([cash, { ...mtt, totalBuyIn: 10000, payout: 15000 }], [])).not.toBe(fp0);
  });
});
