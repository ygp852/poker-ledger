import { EXPENSE_CATEGORY_LABELS, formatFx, toCny } from './currencies';
import { estimateHands, getSessionProfitNative, sortChronologically } from './metrics';
import { SCHEMA_VERSION, type BackupPayload, type Expense, type PresetMemory, type Session, type Trip } from './types';
import { backupPayloadSchema } from './validators';

/**
 * RULE-09: Backup JSON physically accepts only ledger tables — never AiSettings/API Key.
 */
export function buildBackupJson(
  trips: readonly Trip[],
  sessions: readonly Session[],
  expenses: readonly Expense[],
  presets: readonly PresetMemory[]
): string {
  const payload: BackupPayload = {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    trips: [...trips],
    sessions: [...sessions],
    expenses: [...expenses],
    presets: [...presets]
  };
  return JSON.stringify(payload, null, 2);
}

export function parseAndValidateBackupJson(rawText: string): { ok: true; data: BackupPayload } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: '备份文件不是合法的 JSON 格式，已中止导入且未改动现有数据。' };
  }
  const result = backupPayloadSchema.safeParse(parsed);
  if (!result.success) {
    const first = result.error.issues[0];
    return {
      ok: false,
      error: `备份校验失败：${first?.message ?? '结构不完整或包含非法字段'}（已保持现有数据不变）`
    };
  }
  return { ok: true, data: result.data };
}

function escapeCsvCell(val: string | number | undefined | null): string {
  if (val === undefined || val === null) return '';
  const str = String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * R04-02 & RULE-09: Single unified CSV with UTF-8 BOM (\uFEFF) for Excel compatibility,
 * physically excluding any AI API key.
 */
export function buildUnifiedCsv(
  trips: readonly Trip[],
  sessions: readonly Session[],
  expenses: readonly Expense[]
): string {
  const tripMap = new Map(trips.map((t) => [t.id, t.name]));
  const headers = [
    '日期',
    '行程',
    '记录类型',
    '场馆/赛事/分类',
    '币种',
    '对CNY汇率',
    '时长(小时)',
    '估算手数',
    '大盲/单次买入',
    '总投入/带入',
    '带出/奖金',
    '原生盈亏/支出',
    '折算人民币(CNY)',
    '备注'
  ];

  interface RowItem {
    date: string;
    createdAt: number;
    cells: (string | number | undefined)[];
  }

  const rows: RowItem[] = [];

  for (const s of sortChronologically(sessions)) {
    const profit = getSessionProfitNative(s);
    const hands = estimateHands(s.durationHours, s.handsPerHour);
    const cnyVal = Math.round(toCny(profit, s.fxToCnySnapshot) * 100) / 100;
    if (s.type === 'cash') {
      rows.push({
        date: s.date,
        createdAt: s.createdAt,
        cells: [
          s.date,
          tripMap.get(s.tripId) ?? s.tripId,
          '现金桌',
          s.venue ?? '',
          s.currency,
          formatFx(s.fxToCnySnapshot),
          s.durationHours,
          hands,
          s.smallBlind ? `${s.smallBlind}/${s.bigBlind}` : s.bigBlind,
          s.buyIn,
          s.cashOut,
          profit,
          cnyVal,
          s.note ?? ''
        ]
      });
    } else {
      rows.push({
        date: s.date,
        createdAt: s.createdAt,
        cells: [
          s.date,
          tripMap.get(s.tripId) ?? s.tripId,
          '锦标赛',
          s.eventName ?? s.venue ?? '',
          s.currency,
          formatFx(s.fxToCnySnapshot),
          s.durationHours,
          hands,
          s.unitBuyIn ?? s.totalBuyIn,
          s.totalBuyIn,
          s.payout,
          profit,
          cnyVal,
          s.note ?? ''
        ]
      });
    }
  }

  for (const e of sortChronologically(expenses)) {
    const cnyExp = Math.round(toCny(-e.amount, e.fxToCnySnapshot) * 100) / 100;
    rows.push({
      date: e.date,
      createdAt: e.createdAt,
      cells: [
        e.date,
        tripMap.get(e.tripId) ?? e.tripId,
        '差旅',
        EXPENSE_CATEGORY_LABELS[e.category] ?? e.category,
        e.currency,
        formatFx(e.fxToCnySnapshot),
        '',
        '',
        '',
        e.amount,
        '',
        -e.amount,
        cnyExp,
        e.note ?? ''
      ]
    });
  }

  rows.sort((a, b) => {
    const d = a.date.localeCompare(b.date);
    return d !== 0 ? d : a.createdAt - b.createdAt;
  });

  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.cells.map(escapeCsvCell).join(','))
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}
