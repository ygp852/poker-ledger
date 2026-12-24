import OpenAI from 'openai';
import { getDefaultFxToCny, todayIsoDate } from '../domain/currencies';
import type {
  AiParsedDraft,
  AiProviderId,
  AiSettings,
  DashboardMetrics,
  ExpenseCategory,
  Trip
} from '../domain/types';

export interface AiProviderPreset {
  id: Exclude<AiProviderId, 'custom'>;
  name: string;
  tagline: string;
  baseURL: string;
  model: string;
  keyPortalUrl: string;
}

/**
 * Verified CORS-enabled domestic LLM providers (probed in Design §3).
 */
export const AI_PROVIDER_PRESETS: readonly AiProviderPreset[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    tagline: '国内直连 · 性价比高 · 已验浏览器直调',
    baseURL: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    keyPortalUrl: 'https://platform.deepseek.com/api_keys'
  },
  {
    id: 'qwen',
    name: '通义千问（阿里云）',
    tagline: '阿里云百炼兼容端点 · 已验浏览器直调',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    keyPortalUrl: 'https://bailian.console.aliyun.com/'
  },
  {
    id: 'moonshot',
    name: 'Kimi（月之暗面）',
    tagline: '中文理解细腻 · 已验浏览器直调',
    baseURL: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
    keyPortalUrl: 'https://platform.moonshot.cn/console/api-keys'
  }
];

export const AI_TIMEOUT_MS = 15_000;

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function resolveProviderEndpoint(settings: AiSettings): { baseURL: string; model: string } {
  if (settings.provider === 'custom') {
    const baseURL = settings.customBaseUrl?.trim() || '';
    const model = settings.customModel?.trim() || 'gpt-4o-mini';
    if (!baseURL) throw new Error('自定义服务商需要填写接口地址');
    return { baseURL, model };
  }
  const found = AI_PROVIDER_PRESETS.find((p) => p.id === settings.provider) ?? AI_PROVIDER_PRESETS[0]!;
  return { baseURL: found.baseURL, model: found.model };
}

function createSdkClient(settings: AiSettings, fetchImpl?: typeof fetch): { client: OpenAI; model: string } {
  if (!settings.apiKey.trim()) {
    throw new Error('尚未配置 API Key，请先前往「我的 → AI 助手设置」填入');
  }
  const { baseURL, model } = resolveProviderEndpoint(settings);
  const client = new OpenAI({
    apiKey: settings.apiKey.trim(),
    baseURL,
    dangerouslyAllowBrowser: true,
    timeout: AI_TIMEOUT_MS,
    maxRetries: 0,
    fetch: fetchImpl
  });
  return { client, model };
}

export function classifyAiError(err: unknown): string {
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    const causeMsg =
      'cause' in err && err.cause instanceof Error ? err.cause.message.toLowerCase() : '';
    const combined = `${msg} ${causeMsg}`;
    if (combined.includes('abort') || combined.includes('timeout') || combined.includes('timed out')) {
      return '请求超时（超过 15 秒），请检查网络或改用纯手点录入。';
    }
    if (combined.includes('401') || combined.includes('unauthorized') || combined.includes('invalid api key')) {
      return 'API Key 无效或已过期，请前往「我的 → AI 助手设置」检查。';
    }
    if (
      combined.includes('failed to fetch') ||
      combined.includes('networkerror') ||
      combined.includes('connection error') ||
      combined.includes('cors') ||
      combined.includes('load failed')
    ) {
      return '网络不可达或该接口被浏览器跨域（CORS）拦截。请确认已联网并优先选用 DeepSeek / 通义千问 / Kimi，或直接点下方转为手点录入。';
    }
    return err.message;
  }
  return 'AI 解析失败，请稍后重试或转为手点录入。';
}

export async function testAiConnection(
  settings: AiSettings,
  fetchImpl?: typeof fetch
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  try {
    const { client, model } = createSdkClient(settings, fetchImpl);
    const resp = await client.chat.completions.create({
      model,
      messages: [{ role: 'user', content: '回复 OK 两个字母即可' }],
      max_tokens: 10
    });
    const text = resp.choices[0]?.message?.content?.trim() ?? '';
    return { ok: true, message: `连接成功（${model}${text ? ` · ${text.slice(0, 12)}` : ''}）` };
  } catch (err) {
    return { ok: false, error: classifyAiError(err) };
  }
}

function extractJsonBlock(raw: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  if (fenced?.[1]) return fenced[1].trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start !== -1 && end > start) return raw.slice(start, end + 1);
  return raw.trim();
}

function asPositiveNum(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function asNonNegativeNum(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function asIsoDate(v: unknown, fallback: string): string {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())) {
    return v.trim();
  }
  return fallback;
}

function asCurrency(v: unknown, fallback: string): string {
  if (typeof v === 'string' && /^[A-Za-z]{3}$/.test(v.trim())) {
    return v.trim().toUpperCase();
  }
  return fallback;
}

function asExpenseCategory(v: unknown): ExpenseCategory {
  if (v === 'flight' || v === 'hotel' || v === 'food' || v === 'transport' || v === 'other') {
    return v;
  }
  return 'other';
}

export async function parseNaturalLanguageRecords(
  text: string,
  activeTrip: Trip,
  settings: AiSettings,
  fetchImpl?: typeof fetch
): Promise<AiParsedDraft[]> {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('请输入要拆解的记录内容');

  const today = todayIsoDate();
  const { client, model } = createSdkClient(settings, fetchImpl);

  const systemPrompt = [
    '你是线下德州扑克记账结构化拆解助手。仅把用户输入拆解为严格 JSON 对象 {"records": [...]}，禁止输出多余解释。',
    `当前日期：${today}；当前默认行程：${activeTrip.name}（默认币种 ${activeTrip.currency}，默认现金速率 ${activeTrip.defaultCashHandsPerHour} 手/时，默认场馆 ${activeTrip.defaultVenue ?? '无'}）。`,
    '重要规则：',
    '1. 若用户明确提到日期（如“昨天”“前天”“12月22日”）、币种（如人民币/CNY、美元/USD、港币/HKD、韩元/KRW、比索/PHP）或场馆，必须优先采用用户明说的值；未提及时再留空或沿用默认。',
    '2. 绝不凭空编造未提及的关键数字（如未提时长、大盲、带入、带出、买入或金额时，该字段必须填 null）。',
    '3. records 数组每项格式如下：',
    '   - 现金桌：{"kind":"cash","date":"YYYY-MM-DD","durationHours":number|null,"smallBlind":number|null,"bigBlind":number|null,"buyIn":number|null,"cashOut":number|null,"currency":"HKD","venue":"...","note":"..."}',
    '   - 锦标赛：{"kind":"mtt","date":"YYYY-MM-DD","durationHours":number|null,"unitBuyIn":number|null,"entries":number,"totalBuyIn":number|null,"payout":number|null,"currency":"HKD","eventName":"...","note":"..."}',
    '   - 差旅：{"kind":"expense","date":"YYYY-MM-DD","category":"flight|hotel|food|transport|other","amount":number|null,"currency":"HKD","note":"..."}'
  ].join('\n');

  let content: string;
  try {
    const resp = await client.chat.completions.create({
      model,
      temperature: 0.1,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: trimmed }
      ]
    });
    content = resp.choices[0]?.message?.content ?? '';
  } catch (err) {
    throw new Error(classifyAiError(err));
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonBlock(content));
  } catch {
    throw new Error('AI 返回格式无法解析，已保留你的原话，请重试或点击下方转为手点录入。');
  }

  const records =
    typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { records?: unknown }).records)
      ? ((parsed as { records: unknown[] }).records)
      : null;

  if (!records || records.length === 0) {
    throw new Error('未能从这段话中拆出有效牌局或差旅记录，请补充数字或转为手点录入。');
  }

  return records.map((rawItem, idx): AiParsedDraft => {
    const obj = (typeof rawItem === 'object' && rawItem !== null ? rawItem : {}) as Record<string, unknown>;
    const tempId = `draft_${Date.now()}_${idx}`;
    const currency = asCurrency(obj.currency, activeTrip.currency);
    const fxToCny =
      currency === activeTrip.currency ? activeTrip.fxToCny : getDefaultFxToCny(currency);
    const date = asIsoDate(obj.date, today);
    const note = typeof obj.note === 'string' ? obj.note.trim() : '';

    if (obj.kind === 'mtt') {
      const unitBuyIn = asPositiveNum(obj.unitBuyIn);
      const entriesRaw = asPositiveNum(obj.entries);
      const entries = entriesRaw ? Math.max(1, Math.round(entriesRaw)) : 1;
      const totalBuyIn = asPositiveNum(obj.totalBuyIn) ?? (unitBuyIn ? unitBuyIn * entries : null);
      return {
        kind: 'mtt',
        tempId,
        date,
        durationHours: asPositiveNum(obj.durationHours),
        unitBuyIn: unitBuyIn ?? totalBuyIn,
        entries,
        totalBuyIn,
        payout: asNonNegativeNum(obj.payout),
        currency,
        fxToCny,
        handsPerHour: 25,
        eventName: typeof obj.eventName === 'string' ? obj.eventName.trim() : '',
        note
      };
    }

    if (obj.kind === 'expense') {
      return {
        kind: 'expense',
        tempId,
        date,
        category: asExpenseCategory(obj.category),
        amount: asPositiveNum(obj.amount),
        currency,
        fxToCny,
        note
      };
    }

    // Default cash
    return {
      kind: 'cash',
      tempId,
      date,
      durationHours: asPositiveNum(obj.durationHours),
      smallBlind: asNonNegativeNum(obj.smallBlind),
      bigBlind: asPositiveNum(obj.bigBlind),
      buyIn: asPositiveNum(obj.buyIn),
      cashOut: asNonNegativeNum(obj.cashOut),
      currency,
      fxToCny,
      handsPerHour: activeTrip.defaultCashHandsPerHour,
      venue: typeof obj.venue === 'string' && obj.venue.trim() ? obj.venue.trim() : activeTrip.defaultVenue ?? '',
      note
    };
  });
}

/**
 * RULE-07: Validate a single parsed draft using deterministic rules before allowing confirmation.
 */
export function validateAiDraft(draft: AiParsedDraft): string[] {
  const errors: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) errors.push('日期格式有误');
  if (!draft.fxToCny || draft.fxToCny <= 0) errors.push('缺少对 CNY 汇率');

  if (draft.kind === 'cash') {
    if (!draft.durationHours || draft.durationHours < 0.1 || draft.durationHours > 24) errors.push('请补全时长(0.1–24h)');
    if (!draft.bigBlind || draft.bigBlind <= 0) errors.push('请补全大盲金额');
    if (!draft.buyIn || draft.buyIn <= 0) errors.push('请补全带上桌金额');
    if (draft.cashOut === null || draft.cashOut < 0) errors.push('请补全带下桌金额');
  } else if (draft.kind === 'mtt') {
    if (!draft.durationHours || draft.durationHours < 0.1 || draft.durationHours > 24) errors.push('请补全时长(0.1–24h)');
    if (!draft.totalBuyIn || draft.totalBuyIn <= 0) errors.push('请补全总投入金额');
    if (draft.payout === null || draft.payout < 0) errors.push('请补全奖金 Cash Out');
  } else {
    if (!draft.amount || draft.amount <= 0) errors.push('请补全差旅金额');
  }
  return errors;
}

export async function generateAiReviewSummary(
  scopeLabel: string,
  metrics: DashboardMetrics,
  settings: AiSettings,
  fetchImpl?: typeof fetch
): Promise<string> {
  const { client, model } = createSdkClient(settings, fetchImpl);
  const summaryData = {
    scope: scopeLabel,
    currency: metrics.displayCurrency,
    totalTableProfit: Math.round(metrics.totalTableProfit),
    totalExpense: Math.round(metrics.totalExpense),
    netProfit: Math.round(metrics.netProfit),
    expenseRatioPercent: metrics.expenseRatio !== null ? Number(metrics.expenseRatio.toFixed(1)) : null,
    totalHours: Number(metrics.totalHours.toFixed(1)),
    totalHands: metrics.totalHands,
    combinedTableHourly: metrics.combinedTableHourly !== null ? Math.round(metrics.combinedTableHourly) : null,
    combinedNetHourly: metrics.combinedNetHourly !== null ? Math.round(metrics.combinedNetHourly) : null,
    cash: {
      sessions: metrics.cash.sessionsCount,
      hours: Number(metrics.cash.totalHours.toFixed(1)),
      hands: metrics.cash.totalHands,
      profit: Math.round(metrics.cash.profit),
      hourly: metrics.cash.hourlyRate !== null ? Math.round(metrics.cash.hourlyRate) : null,
      bbPer100: metrics.cash.bbPer100 !== null ? Number(metrics.cash.bbPer100.toFixed(1)) : null,
      ci95: metrics.cash.ciLow !== null && metrics.cash.ciHigh !== null
        ? [Number(metrics.cash.ciLow.toFixed(1)), Number(metrics.cash.ciHigh.toFixed(1))]
        : null,
      stage: metrics.cash.stage,
      maxDrawdownAmount: Math.round(metrics.cash.maxDrawdownAmount),
      maxDrawdownBB: Math.round(metrics.cash.maxDrawdownBB)
    },
    mtt: {
      sessions: metrics.mtt.sessionsCount,
      hours: Number(metrics.mtt.totalHours.toFixed(1)),
      profit: Math.round(metrics.mtt.profit),
      hourly: metrics.mtt.hourlyRate !== null ? Math.round(metrics.mtt.hourlyRate) : null,
      roiPercent: metrics.mtt.roi !== null ? Number(metrics.mtt.roi.toFixed(1)) : null,
      itmPercent: metrics.mtt.itmRate !== null ? Number(metrics.mtt.itmRate.toFixed(1)) : null,
      stage: metrics.mtt.stage,
      maxConsecutiveMisses: metrics.mtt.maxConsecutiveMisses,
      maxDrawdownBI: metrics.mtt.maxDrawdownBI !== null ? Number(metrics.mtt.maxDrawdownBI.toFixed(1)) : null
    }
  };

  try {
    const resp = await client.chat.completions.create({
      model,
      temperature: 0.4,
      messages: [
        {
          role: 'system',
          content:
            '你是职业德州扑克战绩复盘教练。严格基于输入的已算好统计数据，用 120–200 字简洁大白话做复盘诊断：① 简评纯牌桌盈利与差旅占比；② 对比现金桌与锦标赛的时薪及回撤特征；③ 若现金或锦标赛处于 observation（观察期），必须提醒样本尚浅、切忌把短期波动当实力。严禁重新计算或编造任何未提供的数字。'
        },
        { role: 'user', content: JSON.stringify(summaryData) }
      ]
    });
    const out = resp.choices[0]?.message?.content?.trim();
    if (!out) throw new Error('AI 未返回有效简报内容');
    return out;
  } catch (err) {
    throw new Error(classifyAiError(err));
  }
}
