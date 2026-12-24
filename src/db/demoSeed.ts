import { DAILY_TRIP_ID, type Expense, type Session, type Trip } from '../domain/types';

export const DEMO_TRIP_ID = 'trip_demo_macau_202612';

export function buildDemoSeed(): {
  trip: Trip;
  sessions: Session[];
  expenses: Expense[];
} {
  const now = Date.now();
  const fxHkd = 0.9285;
  const trip: Trip = {
    id: DEMO_TRIP_ID,
    name: '2026年12月 · 澳门（示例）',
    isDaily: false,
    status: 'active',
    startDate: '2026-12-20',
    currency: 'HKD',
    fxToCny: fxHkd,
    defaultVenue: '永利皇宫',
    defaultCashHandsPerHour: 30,
    createdAt: now - 4 * 86400_000
  };

  const sessions: Session[] = [
    {
      id: 'demo_cash_1',
      tripId: DEMO_TRIP_ID,
      type: 'cash',
      date: '2026-12-21',
      createdAt: now - 3 * 86400_000,
      durationHours: 5.5,
      handsPerHour: 30,
      currency: 'HKD',
      fxToCnySnapshot: fxHkd,
      tripFxToCnySnapshot: fxHkd,
      followsTripFx: true,
      venue: '永利皇宫',
      smallBlind: 50,
      bigBlind: 100,
      buyIn: 20000,
      cashOut: 27400,
      note: '晚上桌况偏松，河牌薄价值打得顺'
    },
    {
      id: 'demo_mtt_1',
      tripId: DEMO_TRIP_ID,
      type: 'mtt',
      date: '2026-12-22',
      createdAt: now - 2 * 86400_000,
      durationHours: 4.0,
      handsPerHour: 22,
      currency: 'HKD',
      fxToCnySnapshot: fxHkd,
      tripFxToCnySnapshot: fxHkd,
      followsTripFx: true,
      venue: '新濠天地',
      eventName: '澳门深筹开幕赛',
      unitBuyIn: 4500,
      entries: 1,
      totalBuyIn: 4500,
      payout: 0,
      note: '泡沫前翻前跑马 AK 输 QQ 出局'
    },
    {
      id: 'demo_cash_2',
      tripId: DEMO_TRIP_ID,
      type: 'cash',
      date: '2026-12-23',
      createdAt: now - 1 * 86400_000 - 3600_000,
      durationHours: 4.5,
      handsPerHour: 30,
      currency: 'HKD',
      fxToCnySnapshot: fxHkd,
      tripFxToCnySnapshot: fxHkd,
      followsTripFx: true,
      venue: '美狮美高梅',
      smallBlind: 50,
      bigBlind: 100,
      buyIn: 15000,
      cashOut: 18200,
      note: '稳健收口'
    },
    {
      id: 'demo_mtt_2',
      tripId: DEMO_TRIP_ID,
      type: 'mtt',
      date: '2026-12-23',
      createdAt: now - 1 * 86400_000,
      durationHours: 8.5,
      handsPerHour: 22,
      currency: 'HKD',
      fxToCnySnapshot: fxHkd,
      tripFxToCnySnapshot: fxHkd,
      followsTripFx: true,
      venue: '新濠天地',
      eventName: '豪客热身赛',
      unitBuyIn: 8000,
      entries: 2,
      totalBuyIn: 16000,
      payout: 32000,
      finishRank: '第 6 名',
      note: '重买一发进决赛桌'
    },
    {
      id: 'demo_cash_3',
      tripId: DEMO_TRIP_ID,
      type: 'cash',
      date: '2026-12-24',
      createdAt: now - 7200_000,
      durationHours: 6.0,
      handsPerHour: 30,
      currency: 'HKD',
      fxToCnySnapshot: fxHkd,
      tripFxToCnySnapshot: fxHkd,
      followsTripFx: true,
      venue: '永利皇宫',
      smallBlind: 50,
      bigBlind: 100,
      buyIn: 20000,
      cashOut: 35000,
      note: '深筹码翻后抓鸡成功'
    }
  ];

  const expenses: Expense[] = [
    {
      id: 'demo_exp_1',
      tripId: DEMO_TRIP_ID,
      date: '2026-12-20',
      createdAt: now - 4 * 86400_000 + 1000,
      category: 'flight',
      amount: 3993,
      currency: 'CNY',
      fxToCnySnapshot: 1.0,
      tripFxToCnySnapshot: fxHkd,
      followsTripFx: false,
      note: '往返机票（人民币直付）'
    },
    {
      id: 'demo_exp_2',
      tripId: DEMO_TRIP_ID,
      date: '2026-12-24',
      createdAt: now - 3600_000,
      category: 'hotel',
      amount: 1450,
      currency: 'HKD',
      fxToCnySnapshot: fxHkd,
      tripFxToCnySnapshot: fxHkd,
      followsTripFx: true,
      note: '路氹房费续住与晚饭'
    }
  ];

  return { trip, sessions, expenses };
}

export function buildDailyTrip(): Trip {
  return {
    id: DAILY_TRIP_ID,
    name: '日常',
    isDaily: true,
    status: 'active',
    startDate: '2026-01-01',
    currency: 'CNY',
    fxToCny: 1.0,
    defaultCashHandsPerHour: 25,
    createdAt: 0
  };
}
