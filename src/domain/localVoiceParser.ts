import { getDefaultFxToCny, todayIsoDate } from './currencies';
import type { AiParsedDraft, ExpenseCategory, Trip } from './types';

/**
 * Parse Chinese spoken numbers like "2万", "3万5", "1.5万", "20000", "1500".
 */
export function parseSpokenAmount(raw: string): number | null {
  const s = raw.replace(/[,，\s]/g, '').trim();
  if (!s) return null;

  // e.g. "3万5" -> 35000, "2万2千" -> 22000
  const wanWithTail = /^(\d+(?:\.\d+)?)万(\d)$/.exec(s);
  if (wanWithTail) {
    return Number(wanWithTail[1]) * 10000 + Number(wanWithTail[2]) * 1000;
  }

  const wan = /^(\d+(?:\.\d+)?)万$/.exec(s);
  if (wan) {
    return Number(wan[1]) * 10000;
  }

  const qian = /^(\d+(?:\.\d+)?)[千kK]$/.exec(s);
  if (qian) {
    return Number(qian[1]) * 1000;
  }

  const plain = /^(\d+(?:\.\d+)?)$/.exec(s);
  if (plain) {
    return Number(plain[1]);
  }
  return null;
}

function detectDateFromText(text: string): string {
  const now = new Date();
  const offsetDays = (delta: number): string => {
    const d = new Date(now.getTime() + delta * 86400_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  if (text.includes('前天')) return offsetDays(-2);
  if (text.includes('昨天') || text.includes('昨晚')) return offsetDays(-1);
  const md = /(\d{1,2})月(\d{1,2})[日号]/.exec(text);
  if (md) {
    const m = String(Number(md[1])).padStart(2, '0');
    const d = String(Number(md[2])).padStart(2, '0');
    return `${now.getFullYear()}-${m}-${d}`;
  }
  return todayIsoDate();
}

function detectCurrencyFromText(text: string, fallback: string): string {
  if (/人民币|rmb|cny|块人民币/i.test(text)) return 'CNY';
  if (/港币|港元|hkd/i.test(text)) return 'HKD';
  if (/美元|美金|美刀|usd/i.test(text)) return 'USD';
  if (/韩元|韩币|krw/i.test(text)) return 'KRW';
  if (/比索|菲律宾|php/i.test(text)) return 'PHP';
  if (/欧元|eur/i.test(text)) return 'EUR';
  if (/日元|日币|jpy/i.test(text)) return 'JPY';
  if (/台币|新台币|twd/i.test(text)) return 'TWD';
  if (/越南盾|vnd/i.test(text)) return 'VND';
  return fallback;
}

const AMT_TOKEN = '(\\d+(?:\\.\\d+)?(?:万\\d?|千|[kK])?)';

/**
 * Offline deterministic natural-language fallback parser when user has no AI Key or is offline.
 * Extracts cash sessions, MTT sessions, and travel expenses into editable confirmation drafts.
 */
export function parseNaturalLanguageOffline(text: string, activeTrip: Trip): AiParsedDraft[] {
  const cleaned = text.trim();
  if (!cleaned) return [];

  const date = detectDateFromText(cleaned);
  const globalCurrency = detectCurrencyFromText(cleaned, activeTrip.currency);
  const getFx = (curr: string) =>
    curr === activeTrip.currency ? activeTrip.fxToCny : getDefaultFxToCny(curr);

  const drafts: AiParsedDraft[] = [];
  const now = Date.now();

  // Duration detection: "打了6小时", "5.5小时", "打了4个半小时"
  let durationHours: number | null = null;
  const halfHr = /(\d+)个半小时/.exec(cleaned);
  const plainHr = /(\d+(?:\.\d+)?)\s*(?:个)?(?:小时|h|H)/.exec(cleaned);
  if (halfHr) {
    durationHours = Number(halfHr[1]) + 0.5;
  } else if (plainHr) {
    durationHours = Number(plainHr[1]);
  }

  // Venue hint
  const venueMatch = /(永利皇宫|永利|美狮美高梅|美高梅|新濠天地|新濠|威尼斯人|银河|金沙|伦敦人|神话|济州|马尼拉|晨丽|冈田)/.exec(cleaned);
  const venue = venueMatch?.[1] ?? activeTrip.defaultVenue ?? '';

  // 1. Check MTT cues: 锦标赛 / 比赛 / 主赛 / 买入 / 奖金 / cash out / 进圈
  const hasMttCue = /(锦标赛|比赛|主赛|边赛|mtt|奖金|cash\s*out|重买|进圈)/i.test(cleaned);
  // 2. Check Cash cues: 50/100, 带X下Y, 带入/带出, 现金桌
  const blindMatch = /(\d+)\s*[/／]\s*(\d+)/.exec(cleaned);
  const cashInMatch = new RegExp(`(?:带上桌|带入|带了?|买了?)${AMT_TOKEN}`).exec(cleaned);
  const cashOutMatch = new RegExp(`(?:带下桌|带出|下桌|下了?|拿回|收了?)${AMT_TOKEN}`).exec(cleaned);
  const hasCashCue = Boolean(blindMatch || (cashInMatch && cashOutMatch) || /现金桌|常规桌/.test(cleaned));

  if (hasCashCue && !/锦标赛|mtt/i.test(cleaned.split(/[，,。;；]/)[0] ?? '')) {
    const smallBlind = blindMatch ? Number(blindMatch[1]) : null;
    const bigBlind = blindMatch ? Number(blindMatch[2]) : null;
    const buyIn = cashInMatch?.[1] ? parseSpokenAmount(cashInMatch[1]) : null;
    const cashOut = cashOutMatch?.[1] ? parseSpokenAmount(cashOutMatch[1]) : null;
    drafts.push({
      kind: 'cash',
      tempId: `offline_cash_${now}`,
      date,
      durationHours,
      smallBlind,
      bigBlind,
      buyIn,
      cashOut,
      currency: globalCurrency,
      fxToCny: getFx(globalCurrency),
      handsPerHour: activeTrip.defaultCashHandsPerHour,
      venue,
      note: ''
    });
  } else if (hasMttCue) {
    const buyInMatch = new RegExp(`(?:买入|投入|报名)${AMT_TOKEN}`).exec(cleaned);
    const payoutMatch = new RegExp(`(?:奖金|cash\\s*out|拿回|赢回|出局拿)${AMT_TOKEN}`, 'i').exec(cleaned);
    const unitBuyIn = buyInMatch?.[1] ? parseSpokenAmount(buyInMatch[1]) : null;
    const payout = payoutMatch?.[1] ? parseSpokenAmount(payoutMatch[1]) : /未进圈|没进圈|出局/.test(cleaned) ? 0 : null;
    drafts.push({
      kind: 'mtt',
      tempId: `offline_mtt_${now}`,
      date,
      durationHours,
      unitBuyIn,
      entries: 1,
      totalBuyIn: unitBuyIn,
      payout,
      currency: globalCurrency,
      fxToCny: getFx(globalCurrency),
      handsPerHour: 25,
      eventName: venue ? `${venue}锦标赛` : '线下锦标赛',
      note: ''
    });
  }

  // 3. Check Expense clauses (can coexist in same sentence, e.g. "...，酒店加晚饭 1500")
  const expRules: { category: ExpenseCategory; regex: RegExp; label: string }[] = [
    { category: 'flight', regex: new RegExp(`(?:机票|航班|往返机票)[^\\d]{0,8}${AMT_TOKEN}`), label: '机票' },
    { category: 'hotel', regex: new RegExp(`(?:酒店|房费|住宿|宾馆)[^\\d]{0,8}${AMT_TOKEN}`), label: '酒店' },
    { category: 'food', regex: new RegExp(`(?:晚饭|午饭|早饭|吃饭|餐饮|宵夜)[^\\d]{0,8}${AMT_TOKEN}`), label: '餐饮' },
    { category: 'transport', regex: new RegExp(`(?:打车|交通|的士|车费|船票)[^\\d]{0,8}${AMT_TOKEN}`), label: '交通' }
  ];

  // Split by comma/period to inspect expense clauses independently with local currency detection
  const clauses = cleaned.split(/[，,。;；\n]+/);
  const matchedClauseIdx = new Set<number>();

  clauses.forEach((clause, cIdx) => {
    for (const rule of expRules) {
      if (matchedClauseIdx.has(cIdx)) break;
      const m = rule.regex.exec(clause);
      if (m?.[1]) {
        const amt = parseSpokenAmount(m[1]);
        if (amt && amt > 0) {
          const clauseCurr = detectCurrencyFromText(clause, globalCurrency);
          drafts.push({
            kind: 'expense',
            tempId: `offline_exp_${now}_${cIdx}`,
            date,
            category: rule.category,
            amount: amt,
            currency: clauseCurr,
            fxToCny: getFx(clauseCurr),
            note: clause.trim()
          });
          matchedClauseIdx.add(cIdx);
        }
      }
    }
  });

  return drafts;
}
