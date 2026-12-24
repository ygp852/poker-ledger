import { toCny, toTripCurrency } from './currencies';
import type {
  CashMetrics,
  CashStakeGroup,
  ConfidenceStage,
  CurvePoint,
  DashboardMetrics,
  Expense,
  MttMetrics,
  Session,
  Trip
} from './types';

export const LIVE_CASH_SD_BB100 = 90;
export const Z_SCORE_95 = 1.96;

/**
 * RULE-01 / RULE-02: Estimated hands with zero-division guard.
 */
export function estimateHands(durationHours: number, handsPerHour: number): number {
  return Math.max(1, Math.round(durationHours * handsPerHour));
}

/**
 * R02-01: Calculate duration from HH:MM start/end strings, auto-handling overnight (+24h).
 */
export function calcDurationFromTimes(startTime: string, endTime: string): number | null {
  const parse = (val: string): number | null => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(val.trim());
    if (!m) return null;
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return hh * 60 + mm;
  };
  const sMin = parse(startTime);
  const eMin = parse(endTime);
  if (sMin === null || eMin === null) return null;
  let diff = eMin - sMin;
  if (diff <= 0) {
    diff += 24 * 60;
  }
  const hours = Math.round((diff / 60) * 100) / 100;
  return Math.max(0.1, Math.min(24, hours));
}

export function getSessionProfitNative(session: Session): number {
  if (session.type === 'cash') {
    return (session.cashOut ?? 0) - (session.buyIn ?? 0);
  }
  return (session.payout ?? 0) - (session.totalBuyIn ?? 0);
}

export function getSessionWonBB(session: Session): number {
  if (session.type !== 'cash' || !session.bigBlind || session.bigBlind <= 0) return 0;
  return getSessionProfitNative(session) / session.bigBlind;
}

export function getCashSessionBB100(session: Session): number | null {
  if (session.type !== 'cash' || !session.bigBlind || session.bigBlind <= 0) return null;
  const hands = estimateHands(session.durationHours, session.handsPerHour);
  return getSessionWonBB(session) / (hands / 100);
}

export function getMttSessionRoi(session: Session): number | null {
  if (session.type !== 'mtt' || !session.totalBuyIn || session.totalBuyIn <= 0) return null;
  return (getSessionProfitNative(session) / session.totalBuyIn) * 100;
}

export function isMttItm(session: Session): boolean {
  return session.type === 'mtt' && (session.payout ?? 0) > 0;
}

export function getCashConfidenceStage(totalHands: number): ConfidenceStage {
  if (totalHands < 5000) return 'observation';
  if (totalHands < 20000) return 'reference';
  return 'conclusive';
}

export function getMttConfidenceStage(sessionsCount: number): ConfidenceStage {
  if (sessionsCount < 30) return 'observation';
  if (sessionsCount < 100) return 'reference';
  return 'conclusive';
}

/**
 * Gap-free left-closed right-open cash tiers:
 * < 0 亏损 | [0, 3) 保本边缘 | [3, 5) 稳健常客 | [5, 7) 强劲 | >= 7 顶级
 */
export function getCashTierLabel(bbPer100: number): string {
  if (bbPer100 < 0) return '亏损 (< 0)';
  if (bbPer100 < 3) return '保本边缘 [0, 3)';
  if (bbPer100 < 5) return '稳健常客 [3, 5)';
  if (bbPer100 < 7) return '强劲 [5, 7)';
  return '顶级 (≥ 7)';
}

/**
 * Gap-free MTT ROI tiers:
 * <= 0% 亏损 | (0%, 10%) 微盈 | [10%, 20%) 稳健 | [20%, 30%) 优秀 | >= 30% 顶级
 */
export function getMttTierLabel(roi: number): string {
  if (roi <= 0) return '亏损 (≤ 0%)';
  if (roi < 10) return '微盈 (0%, 10%)';
  if (roi < 20) return '稳健 [10%, 20%)';
  if (roi < 30) return '优秀 [20%, 30%)';
  return '顶级 (≥ 30%)';
}

export function sortChronologically<T extends { date: string; createdAt: number }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const d = a.date.localeCompare(b.date);
    return d !== 0 ? d : a.createdAt - b.createdAt;
  });
}

export function computeMaxDrawdown(deltas: readonly number[]): number {
  let cumulative = 0;
  let peak = 0;
  let maxDD = 0;
  for (const delta of deltas) {
    cumulative += delta;
    if (cumulative > peak) {
      peak = cumulative;
    }
    const dd = peak - cumulative;
    if (dd > maxDD) {
      maxDD = dd;
    }
  }
  return maxDD;
}

export function convertAmountForView(
  nativeAmount: number,
  recordCurrency: string,
  fxToCnySnapshot: number,
  tripFxToCnySnapshot: number,
  viewMode: 'cny' | 'trip',
  targetTrip?: Trip
): number {
  if (viewMode === 'trip' && targetTrip) {
    return toTripCurrency(
      nativeAmount,
      recordCurrency,
      fxToCnySnapshot,
      targetTrip.currency,
      tripFxToCnySnapshot
    );
  }
  return toCny(nativeAmount, fxToCnySnapshot);
}

export function computeDashboardMetrics(
  sessions: readonly Session[],
  expenses: readonly Expense[],
  viewMode: 'cny' | 'trip',
  targetTrip?: Trip
): DashboardMetrics {
  const displayCurrency = viewMode === 'trip' && targetTrip ? targetTrip.currency : 'CNY';

  const sortedSessions = sortChronologically(sessions);
  const sortedExpenses = sortChronologically(expenses);

  const cashSessions = sortedSessions.filter((s) => s.type === 'cash');
  const mttSessions = sortedSessions.filter((s) => s.type === 'mtt');

  // --- Cash Metrics ---
  let cashHours = 0;
  let cashHands = 0;
  let cashProfit = 0;
  let totalWonBB = 0;
  let cashWinCount = 0;
  const cashAmountDeltas: number[] = [];
  const cashBBDeltas: number[] = [];
  const stakeMap = new Map<string, CashStakeGroup>();

  for (const s of cashSessions) {
    const hands = estimateHands(s.durationHours, s.handsPerHour);
    const nativeProfit = getSessionProfitNative(s);
    const targetProfit = convertAmountForView(
      nativeProfit,
      s.currency,
      s.fxToCnySnapshot,
      s.tripFxToCnySnapshot,
      viewMode,
      targetTrip
    );
    const wonBB = getSessionWonBB(s);

    cashHours += s.durationHours;
    cashHands += hands;
    cashProfit += targetProfit;
    totalWonBB += wonBB;
    if (nativeProfit > 0) cashWinCount += 1;
    cashAmountDeltas.push(targetProfit);
    cashBBDeltas.push(wonBB);

    // Group strictly by currency + bigBlind
    const bb = s.bigBlind ?? 0;
    const key = `${s.currency.toUpperCase()}|${bb}`;
    const existing = stakeMap.get(key);
    const label =
      s.smallBlind && s.smallBlind > 0
        ? `${s.currency.toUpperCase()} ${s.smallBlind}/${bb}`
        : `${s.currency.toUpperCase()} BB ${bb}`;
    if (existing) {
      existing.sessionsCount += 1;
      existing.totalHours += s.durationHours;
      existing.totalHands += hands;
      existing.profitNative += nativeProfit;
      existing.profitTarget += targetProfit;
      existing.bbPer100 =
        existing.profitNative / bb / (existing.totalHands / 100);
    } else {
      stakeMap.set(key, {
        key,
        currency: s.currency.toUpperCase(),
        bigBlind: bb,
        label,
        sessionsCount: 1,
        totalHours: s.durationHours,
        totalHands: hands,
        profitNative: nativeProfit,
        profitTarget: targetProfit,
        bbPer100: bb > 0 ? nativeProfit / bb / (hands / 100) : 0
      });
    }
  }

  const cashBB100 = cashHands > 0 ? totalWonBB / (cashHands / 100) : null;
  let ciLow: number | null = null;
  let ciHigh: number | null = null;
  if (cashBB100 !== null && cashHands > 0) {
    const se = LIVE_CASH_SD_BB100 / Math.sqrt(cashHands / 100);
    ciLow = cashBB100 - Z_SCORE_95 * se;
    ciHigh = cashBB100 + Z_SCORE_95 * se;
  }
  const cashStage = getCashConfidenceStage(cashHands);
  const cashTierLocked = cashStage === 'observation';

  const cashMetrics: CashMetrics = {
    sessionsCount: cashSessions.length,
    totalHours: cashHours,
    totalHands: cashHands,
    profit: cashProfit,
    hourlyRate: cashHours > 0 ? cashProfit / cashHours : null,
    totalWonBB,
    bbPer100: cashBB100,
    ciLow,
    ciHigh,
    tierLabel: cashBB100 !== null ? getCashTierLabel(cashBB100) : null,
    stage: cashStage,
    tierLocked: cashTierLocked,
    winSessionRate: cashSessions.length > 0 ? (cashWinCount / cashSessions.length) * 100 : null,
    winSessionsCount: cashWinCount,
    maxDrawdownAmount: computeMaxDrawdown(cashAmountDeltas),
    maxDrawdownBB: computeMaxDrawdown(cashBBDeltas),
    stakeGroups: [...stakeMap.values()].sort((a, b) => b.totalHands - a.totalHands)
  };

  // --- MTT Metrics ---
  let mttHours = 0;
  let mttHands = 0;
  let mttTotalBuyIn = 0;
  let mttTotalPayout = 0;
  let mttProfit = 0;
  let itmCount = 0;
  let bigHitCount = 0;
  let curMisses = 0;
  let maxMisses = 0;
  const mttAmountDeltas: number[] = [];

  for (const s of mttSessions) {
    const hands = estimateHands(s.durationHours, s.handsPerHour);
    const nativeBuyIn = s.totalBuyIn ?? 0;
    const nativePayout = s.payout ?? 0;
    const buyInTarget = convertAmountForView(
      nativeBuyIn,
      s.currency,
      s.fxToCnySnapshot,
      s.tripFxToCnySnapshot,
      viewMode,
      targetTrip
    );
    const payoutTarget = convertAmountForView(
      nativePayout,
      s.currency,
      s.fxToCnySnapshot,
      s.tripFxToCnySnapshot,
      viewMode,
      targetTrip
    );
    const profitTarget = payoutTarget - buyInTarget;

    mttHours += s.durationHours;
    mttHands += hands;
    mttTotalBuyIn += buyInTarget;
    mttTotalPayout += payoutTarget;
    mttProfit += profitTarget;
    mttAmountDeltas.push(profitTarget);

    if (isMttItm(s)) {
      itmCount += 1;
      curMisses = 0;
    } else {
      curMisses += 1;
      if (curMisses > maxMisses) maxMisses = curMisses;
    }

    if (nativeBuyIn > 0 && nativePayout >= 3 * nativeBuyIn) {
      bigHitCount += 1;
    }
  }

  const mttRoi = mttTotalBuyIn > 0 ? (mttProfit / mttTotalBuyIn) * 100 : null;
  const avgBuyIn = mttSessions.length > 0 ? mttTotalBuyIn / mttSessions.length : null;
  const mttMaxDD = computeMaxDrawdown(mttAmountDeltas);
  const mttStage = getMttConfidenceStage(mttSessions.length);
  const mttTierLocked = mttStage === 'observation';

  const mttMetrics: MttMetrics = {
    sessionsCount: mttSessions.length,
    totalHours: mttHours,
    totalHands: mttHands,
    totalBuyIn: mttTotalBuyIn,
    totalPayout: mttTotalPayout,
    profit: mttProfit,
    hourlyRate: mttHours > 0 ? mttProfit / mttHours : null,
    roi: mttRoi,
    itmCount,
    itmRate: mttSessions.length > 0 ? (itmCount / mttSessions.length) * 100 : null,
    avgBuyIn,
    tierLabel: mttRoi !== null ? getMttTierLabel(mttRoi) : null,
    stage: mttStage,
    tierLocked: mttTierLocked,
    maxConsecutiveMisses: maxMisses,
    maxDrawdownAmount: mttMaxDD,
    maxDrawdownBI: avgBuyIn && avgBuyIn > 0 ? mttMaxDD / avgBuyIn : null,
    bigHitRate: mttSessions.length > 0 ? (bigHitCount / mttSessions.length) * 100 : null
  };

  // --- Expenses (strictly isolated from table metrics per RULE-04) ---
  let totalExpense = 0;
  for (const e of sortedExpenses) {
    totalExpense += convertAmountForView(
      e.amount,
      e.currency,
      e.fxToCnySnapshot,
      e.tripFxToCnySnapshot,
      viewMode,
      targetTrip
    );
  }

  const totalTableProfit = cashProfit + mttProfit;
  const netProfit = totalTableProfit - totalExpense;
  const totalHours = cashHours + mttHours;
  const totalHands = cashHands + mttHands;

  // --- Cumulative Curve (chronologically ordered by date + createdAt) ---
  interface TimelineEvent {
    date: string;
    createdAt: number;
    tableDelta: number;
    expenseDelta: number;
  }
  const events: TimelineEvent[] = [
    ...sortedSessions.map((s) => ({
      date: s.date,
      createdAt: s.createdAt,
      tableDelta: convertAmountForView(
        getSessionProfitNative(s),
        s.currency,
        s.fxToCnySnapshot,
        s.tripFxToCnySnapshot,
        viewMode,
        targetTrip
      ),
      expenseDelta: 0
    })),
    ...sortedExpenses.map((e) => ({
      date: e.date,
      createdAt: e.createdAt,
      tableDelta: 0,
      expenseDelta: convertAmountForView(
        e.amount,
        e.currency,
        e.fxToCnySnapshot,
        e.tripFxToCnySnapshot,
        viewMode,
        targetTrip
      )
    }))
  ];
  events.sort((a, b) => {
    const d = a.date.localeCompare(b.date);
    return d !== 0 ? d : a.createdAt - b.createdAt;
  });

  // Aggregate by date for clean chart points
  const byDate = new Map<string, { tableDelta: number; expenseDelta: number }>();
  for (const ev of events) {
    const cur = byDate.get(ev.date);
    if (cur) {
      cur.tableDelta += ev.tableDelta;
      cur.expenseDelta += ev.expenseDelta;
    } else {
      byDate.set(ev.date, { tableDelta: ev.tableDelta, expenseDelta: ev.expenseDelta });
    }
  }

  const curve: CurvePoint[] = [];
  let runTable = 0;
  let runNet = 0;
  for (const [date, agg] of byDate.entries()) {
    runTable += agg.tableDelta;
    runNet += agg.tableDelta - agg.expenseDelta;
    curve.push({
      date,
      label: date.slice(5),
      tableCumulative: runTable,
      netCumulative: runNet
    });
  }

  return {
    displayCurrency,
    totalTableProfit,
    totalExpense,
    netProfit,
    expenseRatio: totalTableProfit > 0 ? (totalExpense / totalTableProfit) * 100 : null,
    totalHours,
    totalHands,
    combinedTableHourly: totalHours > 0 ? totalTableProfit / totalHours : null,
    combinedNetHourly: totalHours > 0 ? netProfit / totalHours : null,
    cash: cashMetrics,
    mtt: mttMetrics,
    curve
  };
}

/**
 * Deterministic fingerprint for AI review cache invalidation (covers all stats-affecting fields).
 */
export function computeDataFingerprint(
  sessions: readonly Session[],
  expenses: readonly Expense[]
): string {
  const sPart = sessions
    .map((s) =>
      [
        s.id,
        s.tripId,
        s.type,
        s.date,
        s.durationHours,
        s.handsPerHour,
        s.currency,
        s.fxToCnySnapshot,
        s.tripFxToCnySnapshot,
        s.bigBlind ?? '',
        s.buyIn ?? '',
        s.cashOut ?? '',
        s.totalBuyIn ?? '',
        s.payout ?? ''
      ].join(':')
    )
    .sort()
    .join('|');
  const ePart = expenses
    .map((e) =>
      [e.id, e.tripId, e.date, e.category, e.amount, e.currency, e.fxToCnySnapshot, e.tripFxToCnySnapshot].join(':')
    )
    .sort()
    .join('|');
  return `${sessions.length}#${expenses.length}#${sPart}##${ePart}`;
}
