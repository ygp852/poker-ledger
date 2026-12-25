import { Clock, Mic, MicOff, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BUILTIN_CURRENCIES,
  EXPENSE_CATEGORY_LABELS,
  formatFx,
  formatMoney,
  getDefaultFxToCny,
  normalizeFx,
  todayIsoDate
} from '../domain/currencies';
import { parseNaturalLanguageOffline } from '../domain/localVoiceParser';
import { calcDurationFromTimes, estimateHands } from '../domain/metrics';
import { VoiceTextarea } from './VoiceTextarea';
import type {
  AiParsedDraft,
  AiSettings,
  Expense,
  ExpenseCategory,
  PresetMemory,
  Session,
  Trip
} from '../domain/types';
import {
  parseNaturalLanguageRecords,
  validateAiDraft
} from '../services/aiClient';
import { createId } from '../db/database';

type LogMode = 'ai' | 'cash' | 'mtt' | 'exp';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionErrorEventLike {
  error: string;
}
interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

interface LogDrawerProps {
  trips: readonly Trip[];
  defaultTrip: Trip;
  presets: readonly PresetMemory[];
  aiSettings: AiSettings | null;
  initialMode?: LogMode;
  onClose: () => void;
  onRemovePreset: (key: PresetMemory['key'], value: string) => Promise<void>;
  onAddCash: (input: Omit<Session, 'id' | 'type' | 'createdAt'>) => Promise<void>;
  onAddMtt: (input: Omit<Session, 'id' | 'type' | 'createdAt'>) => Promise<void>;
  onAddExpense: (input: Omit<Expense, 'id' | 'createdAt'>) => Promise<void>;
  onBatchCommitAi: (sessions: Session[], expenses: Expense[]) => Promise<void>;
  onNavigateToAiSettings: () => void;
  fetchImpl?: typeof fetch;
}

export function LogDrawer({
  trips,
  defaultTrip,
  presets,
  aiSettings,
  initialMode = 'ai',
  onClose,
  onRemovePreset,
  onAddCash,
  onAddMtt,
  onAddExpense,
  onBatchCommitAi,
  onNavigateToAiSettings,
  fetchImpl
}: LogDrawerProps) {
  const [mode, setMode] = useState<LogMode>(initialMode);
  const [tripId, setTripId] = useState(defaultTrip.id);
  const selectedTrip = useMemo(
    () => trips.find((t) => t.id === tripId) ?? defaultTrip,
    [trips, tripId, defaultTrip]
  );

  // Common currency override
  const [currency, setCurrency] = useState(defaultTrip.currency);
  const [fxText, setFxText] = useState(formatFx(defaultTrip.fxToCny));
  const [showCurrencyOverride, setShowCurrencyOverride] = useState(false);

  // Cash state
  const [cashDate, setCashDate] = useState(todayIsoDate());
  const [cashHours, setCashHours] = useState('5');
  const [showTimeCalc, setShowTimeCalc] = useState(false);
  const [startTime, setStartTime] = useState('20:00');
  const [endTime, setEndTime] = useState('01:30');
  const [smallBlind, setSmallBlind] = useState('50');
  const [bigBlind, setBigBlind] = useState('100');
  const [buyIn, setBuyIn] = useState('');
  const [cashOut, setCashOut] = useState('');
  const [cashRate, setCashRate] = useState(String(defaultTrip.defaultCashHandsPerHour));
  const [venue, setVenue] = useState(defaultTrip.defaultVenue ?? '');
  const [cashNote, setCashNote] = useState('');

  // MTT state
  const [mttDate, setMttDate] = useState(todayIsoDate());
  const [mttHours, setMttHours] = useState('6');
  const [mttEvent, setMttEvent] = useState('');
  const [mttUnit, setMttUnit] = useState('');
  const [mttEntries, setMttEntries] = useState(1);
  const [mttTotal, setMttTotal] = useState('');
  const [mttTotalManuallyEdited, setMttTotalManuallyEdited] = useState(false);
  const [mttPayout, setMttPayout] = useState('0');
  const [mttRate, setMttRate] = useState('25');
  const [mttRank, setMttRank] = useState('');
  const [mttNote, setMttNote] = useState('');

  // Expense state
  const [expDate, setExpDate] = useState(todayIsoDate());
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('hotel');
  const [expAmount, setExpAmount] = useState('');
  const [expNote, setExpNote] = useState('');

  // AI Natural Language & Voice state
  const [aiText, setAiText] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiParseSource, setAiParseSource] = useState<'llm' | 'offline' | null>(null);
  const [aiDrafts, setAiDrafts] = useState<AiParsedDraft[]>([]);
  const [cancelAutoSignal, setCancelAutoSignal] = useState(0);
  const [isListening, setIsListening] = useState(false);
  const [voiceHint, setVoiceHint] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const aiTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore cleanup stop errors
      }
    };
  }, []);

  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const venuePresets = useMemo(
    () => presets.find((p) => p.key === 'venues')?.items ?? [],
    [presets]
  );
  const blindPresets = useMemo(
    () => presets.find((p) => p.key === 'blinds')?.items ?? ['25/50', '50/100', '100/200'],
    [presets]
  );

  const handleTripChange = (nextTripId: string) => {
    setTripId(nextTripId);
    const nextTrip = trips.find((t) => t.id === nextTripId);
    if (nextTrip) {
      setCurrency(nextTrip.currency);
      setFxText(formatFx(nextTrip.fxToCny));
      setCashRate(String(nextTrip.defaultCashHandsPerHour));
      if (nextTrip.defaultVenue) setVenue(nextTrip.defaultVenue);
      setShowCurrencyOverride(false);
    }
  };

  const handleCurrencyChange = (nextCode: string) => {
    const upper = nextCode.trim().toUpperCase();
    setCurrency(upper);
    if (upper === selectedTrip.currency.toUpperCase()) {
      setFxText(formatFx(selectedTrip.fxToCny));
    } else {
      const def = getDefaultFxToCny(upper);
      setFxText(def !== null ? formatFx(def) : '');
    }
  };

  const applyTimeRange = (target: 'cash' | 'mtt') => {
    const hrs = calcDurationFromTimes(startTime, endTime);
    if (hrs !== null) {
      if (target === 'cash') setCashHours(String(hrs));
      else setMttHours(String(hrs));
      setShowTimeCalc(false);
    }
  };

  const applyBlindPreset = (label: string) => {
    if (label.includes('/')) {
      const [sb, bb] = label.split('/');
      setSmallBlind(sb ?? '');
      setBigBlind(bb ?? '');
    } else {
      setSmallBlind('');
      setBigBlind(label);
    }
  };

  const handleMttUnitChange = (val: string) => {
    setMttUnit(val);
    if (!mttTotalManuallyEdited) {
      const num = Number(val);
      if (Number.isFinite(num) && num > 0) {
        setMttTotal(String(num * mttEntries));
      } else {
        setMttTotal('');
      }
    }
  };

  /**
   * RULE-02: Clicking "+1 Re-entry" adds 1 unitBuyIn on top of current totalBuyIn
   * even when user manually edited totalBuyIn (preserving Add-on).
   */
  const handleMttReentry = () => {
    const unit = Number(mttUnit);
    const curTotal = Number(mttTotal);
    const nextEntries = mttEntries + 1;
    setMttEntries(nextEntries);
    if (Number.isFinite(unit) && unit > 0) {
      if (mttTotalManuallyEdited && Number.isFinite(curTotal) && curTotal > 0) {
        setMttTotal(String(curTotal + unit));
      } else {
        setMttTotal(String(unit * nextEntries));
      }
    }
  };

  // Live preview for cash
  const cashPreview = useMemo(() => {
    const h = Number(cashHours);
    const r = Number(cashRate);
    const bb = Number(bigBlind);
    const bin = Number(buyIn);
    const bout = Number(cashOut);
    if (!Number.isFinite(h) || h < 0.1 || !Number.isFinite(r) || r < 5) return null;
    const hands = estimateHands(h, r);
    if (!Number.isFinite(bin) || bin <= 0 || !Number.isFinite(bout) || bout < 0 || !Number.isFinite(bb) || bb <= 0) {
      return { hands, profit: null, bb100: null };
    }
    const profit = bout - bin;
    const bb100 = profit / bb / (hands / 100);
    return { hands, profit, bb100 };
  }, [cashHours, cashRate, bigBlind, buyIn, cashOut]);

  // Live preview for MTT
  const mttPreview = useMemo(() => {
    const h = Number(mttHours);
    const r = Number(mttRate);
    const tot = Number(mttTotal);
    const pay = Number(mttPayout);
    if (!Number.isFinite(h) || h < 0.1 || !Number.isFinite(r) || r < 5) return null;
    const hands = estimateHands(h, r);
    if (!Number.isFinite(tot) || tot <= 0 || !Number.isFinite(pay) || pay < 0) {
      return { hands, profit: null, roi: null, itm: false };
    }
    const profit = pay - tot;
    const roi = (profit / tot) * 100;
    return { hands, profit, roi, itm: pay > 0 };
  }, [mttHours, mttRate, mttTotal, mttPayout]);

  const handleSubmitStandard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setFormError(null);

    const fxNum = Number(fxText);
    if (!Number.isFinite(fxNum) || fxNum <= 0) {
      setFormError('汇率必须大于 0');
      return;
    }
    const normFx = normalizeFx(fxNum);
    const followsTripFx =
      currency.toUpperCase() === selectedTrip.currency.toUpperCase() &&
      Math.abs(normFx - selectedTrip.fxToCny) < 1e-9;

    submittingRef.current = true;
    setSubmitting(true);
    try {
      if (mode === 'cash') {
        const dur = Number(cashHours);
        const rate = Number(cashRate);
        const bb = Number(bigBlind);
        const sb = smallBlind.trim() ? Number(smallBlind) : undefined;
        const bin = Number(buyIn);
        const bout = cashOut.trim() === '' ? NaN : Number(cashOut);
        if (!Number.isFinite(dur) || dur < 0.1 || dur > 24) throw new Error('时长须在 0.1–24 小时之间');
        if (!Number.isFinite(rate) || rate < 5 || rate > 80) throw new Error('发牌速率须在 5–80 手/时之间');
        if (!Number.isFinite(bb) || bb <= 0) throw new Error('大盲金额必须大于 0');
        if (!Number.isFinite(bin) || bin <= 0) throw new Error('带上桌金额必须大于 0');
        if (!Number.isFinite(bout) || bout < 0) throw new Error('带下桌金额不能为负');

        await onAddCash({
          tripId: selectedTrip.id,
          date: cashDate,
          durationHours: dur,
          handsPerHour: rate,
          currency: currency.toUpperCase(),
          fxToCnySnapshot: normFx,
          tripFxToCnySnapshot: selectedTrip.fxToCny,
          followsTripFx,
          smallBlind: sb,
          bigBlind: bb,
          buyIn: bin,
          cashOut: bout,
          venue: venue.trim() || undefined,
          note: cashNote.trim() || undefined
        });
      } else if (mode === 'mtt') {
        const dur = Number(mttHours);
        const rate = Number(mttRate);
        const tot = Number(mttTotal);
        const pay = mttPayout.trim() === '' ? 0 : Number(mttPayout);
        const unit = mttUnit.trim() ? Number(mttUnit) : undefined;
        if (!Number.isFinite(dur) || dur < 0.1 || dur > 24) throw new Error('时长须在 0.1–24 小时之间');
        if (!Number.isFinite(rate) || rate < 5 || rate > 80) throw new Error('发牌速率须在 5–80 手/时之间');
        if (!Number.isFinite(tot) || tot <= 0) throw new Error('总投入金额必须大于 0');
        if (!Number.isFinite(pay) || pay < 0) throw new Error('奖金 Cash Out 不能为负');

        await onAddMtt({
          tripId: selectedTrip.id,
          date: mttDate,
          durationHours: dur,
          handsPerHour: rate,
          currency: currency.toUpperCase(),
          fxToCnySnapshot: normFx,
          tripFxToCnySnapshot: selectedTrip.fxToCny,
          followsTripFx,
          eventName: mttEvent.trim() || undefined,
          unitBuyIn: unit && unit > 0 ? unit : tot,
          entries: mttEntries,
          totalBuyIn: tot,
          payout: pay,
          finishRank: mttRank.trim() || undefined,
          venue: venue.trim() || undefined,
          note: mttNote.trim() || undefined
        });
      } else if (mode === 'exp') {
        const amt = Number(expAmount);
        if (!Number.isFinite(amt) || amt <= 0) throw new Error('差旅金额必须大于 0');

        await onAddExpense({
          tripId: selectedTrip.id,
          date: expDate,
          category: expCategory,
          amount: amt,
          currency: currency.toUpperCase(),
          fxToCnySnapshot: normFx,
          tripFxToCnySnapshot: selectedTrip.fxToCny,
          followsTripFx,
          note: expNote.trim() || undefined
        });
      }
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '校验未通过，请检查输入');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleToggleVoiceInput = () => {
    setVoiceHint(null);
    setAiError(null);
    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    const isSecure = typeof window !== 'undefined' && (window.isSecureContext || window.location.hostname === 'localhost');
    if (!Ctor || !isSecure) {
      setVoiceHint('当前为普通网页模式，直接点下方输入框用手机键盘自带「语音键」说话即可，说完点智能拆解。');
      aiTextareaRef.current?.focus();
      return;
    }

    try {
      const rec = new Ctor();
      rec.lang = 'zh-CN';
      rec.continuous = false;
      rec.interimResults = true;
      const baseText = aiText.trim() ? `${aiText.trim()}，` : '';
      rec.onresult = (event) => {
        let spoken = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const item = event.results[i];
          if (item?.[0]?.transcript) {
            spoken += item[0].transcript;
          }
        }
        if (spoken) {
          setAiText(`${baseText}${spoken}`);
        }
      };
      rec.onerror = (ev) => {
        setIsListening(false);
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          setVoiceHint('未开启麦克风权限，可直接点下方输入框使用手机键盘语音输入。');
        } else {
          setVoiceHint('未识别到语音，可重试或直接点下方输入框使用键盘语音。');
        }
        aiTextareaRef.current?.focus();
      };
      rec.onend = () => {
        setIsListening(false);
      };
      recognitionRef.current = rec;
      setIsListening(true);
      rec.start();
    } catch {
      setIsListening(false);
      setVoiceHint('当前设备请直接点下方输入框使用手机键盘语音键说话。');
      aiTextareaRef.current?.focus();
    }
  };

  const handleAiParse = async (overrideText?: string) => {
    if (aiLoading) return;
    setCancelAutoSignal((c) => c + 1);
    setAiError(null);
    setAiParseSource(null);
    const trimmed = (overrideText ?? aiTextareaRef.current?.value ?? aiText).trim();
    if (!trimmed) {
      setAiError('请先说一句或输入牌局内容');
      return;
    }

    // If AI Key configured, try LLM first
    if (aiSettings && aiSettings.apiKey.trim()) {
      setAiLoading(true);
      try {
        const drafts = await parseNaturalLanguageRecords(trimmed, selectedTrip, aiSettings, fetchImpl);
        setAiDrafts(drafts);
        setAiParseSource('llm');
        return;
      } catch (err) {
        setAiError(err instanceof Error ? err.message : 'AI 解析失败，已保留原话');
        return;
      } finally {
        setAiLoading(false);
      }
    }

    // Offline / No-Key instant fallback parser
    const offlineDrafts = parseNaturalLanguageOffline(trimmed, selectedTrip);
    if (offlineDrafts.length > 0) {
      setAiDrafts(offlineDrafts);
      setAiParseSource('offline');
    } else {
      setAiError('本地速记未能识别出完整数字，可补充如「永利 50/100 打6小时 带2万下3万5」，或配置 AI Key 理解更自由的口语。');
    }
  };

  const draftErrorsMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const d of aiDrafts) {
      map.set(d.tempId, validateAiDraft(d));
    }
    return map;
  }, [aiDrafts]);

  const hasInvalidDraft = useMemo(
    () => aiDrafts.some((d) => (draftErrorsMap.get(d.tempId)?.length ?? 0) > 0),
    [aiDrafts, draftErrorsMap]
  );

  const updateDraft = (tempId: string, patch: Partial<AiParsedDraft>) => {
    setAiDrafts((prev) =>
      prev.map((d) => (d.tempId === tempId ? ({ ...d, ...patch } as AiParsedDraft) : d))
    );
  };

  const removeDraft = (tempId: string) => {
    setAiDrafts((prev) => prev.filter((d) => d.tempId !== tempId));
  };

  const handleConfirmAiDrafts = async () => {
    if (submittingRef.current || aiDrafts.length === 0 || hasInvalidDraft) return;
    submittingRef.current = true;
    setSubmitting(true);
    setAiError(null);
    try {
      const now = Date.now();
      const sessionsToAdd: Session[] = [];
      const expensesToAdd: Expense[] = [];

      aiDrafts.forEach((d, idx) => {
        const fx = normalizeFx(d.fxToCny ?? selectedTrip.fxToCny);
        const follows =
          d.currency.toUpperCase() === selectedTrip.currency.toUpperCase() &&
          Math.abs(fx - selectedTrip.fxToCny) < 1e-9;

        if (d.kind === 'cash') {
          sessionsToAdd.push({
            id: createId('cash'),
            tripId: selectedTrip.id,
            type: 'cash',
            date: d.date,
            createdAt: now + idx,
            durationHours: d.durationHours!,
            handsPerHour: d.handsPerHour,
            currency: d.currency.toUpperCase(),
            fxToCnySnapshot: fx,
            tripFxToCnySnapshot: selectedTrip.fxToCny,
            followsTripFx: follows,
            smallBlind: d.smallBlind ?? undefined,
            bigBlind: d.bigBlind!,
            buyIn: d.buyIn!,
            cashOut: d.cashOut!,
            venue: d.venue || undefined,
            note: d.note || undefined
          });
        } else if (d.kind === 'mtt') {
          sessionsToAdd.push({
            id: createId('mtt'),
            tripId: selectedTrip.id,
            type: 'mtt',
            date: d.date,
            createdAt: now + idx,
            durationHours: d.durationHours!,
            handsPerHour: d.handsPerHour,
            currency: d.currency.toUpperCase(),
            fxToCnySnapshot: fx,
            tripFxToCnySnapshot: selectedTrip.fxToCny,
            followsTripFx: follows,
            eventName: d.eventName || undefined,
            unitBuyIn: d.unitBuyIn ?? d.totalBuyIn!,
            entries: d.entries,
            totalBuyIn: d.totalBuyIn!,
            payout: d.payout!,
            note: d.note || undefined
          });
        } else {
          expensesToAdd.push({
            id: createId('exp'),
            tripId: selectedTrip.id,
            date: d.date,
            createdAt: now + idx,
            category: d.category,
            amount: d.amount!,
            currency: d.currency.toUpperCase(),
            fxToCnySnapshot: fx,
            tripFxToCnySnapshot: selectedTrip.fxToCny,
            followsTripFx: follows,
            note: d.note || undefined
          });
        }
      });

      await onBatchCommitAi(sessionsToAdd, expensesToAdd);
      onClose();
    } catch (err) {
      setAiError(err instanceof Error ? err.message : '写入失败，请检查草稿数据');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <div className="sheet-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="离桌快速记账">
        <div className="sheet-handle" />
        <div className="sheet-head">
          <span className="sheet-title">记一笔 · {selectedTrip.name}</span>
          <button type="button" className="close-btn" onClick={onClose} aria-label="关闭">
            <X size={16} strokeWidth={2} />
          </button>
        </div>

        {/* 4-Mode Segmented Control: Voice/AI FIRST, manual forms after */}
        <div className="seg-bar" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'ai'}
            className={`seg-btn ${mode === 'ai' ? 'active' : ''}`}
            onClick={() => { setMode('ai'); setFormError(null); }}
          >
            语音记账
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'cash'}
            className={`seg-btn ${mode === 'cash' ? 'active' : ''}`}
            onClick={() => { setMode('cash'); setFormError(null); }}
          >
            现金桌
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'mtt'}
            className={`seg-btn ${mode === 'mtt' ? 'active' : ''}`}
            onClick={() => { setMode('mtt'); setFormError(null); }}
          >
            锦标赛
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'exp'}
            className={`seg-btn ${mode === 'exp' ? 'active' : ''}`}
            onClick={() => { setMode('exp'); setFormError(null); }}
          >
            差旅
          </button>
        </div>

        {/* Trip & Currency Compact Bar */}
        <div className="inline-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <select
            aria-label="归属行程"
            value={tripId}
            onChange={(e) => handleTripChange(e.target.value)}
            style={{
              flex: 1,
              minWidth: 150,
              padding: '7px 10px',
              borderRadius: 10,
              border: '1px solid var(--line-subtle)',
              background: 'var(--bg-canvas)',
              fontSize: 13
            }}
          >
            {trips.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.currency})
              </option>
            ))}
          </select>
          {mode !== 'ai' && (
            <button
              type="button"
              className="btn-soft tnum"
              style={{ minHeight: 34, fontSize: 12.5 }}
              onClick={() => setShowCurrencyOverride((v) => !v)}
            >
              币种 {currency} {showCurrencyOverride ? '▴' : '▾'}
            </button>
          )}
        </div>

        {showCurrencyOverride && mode !== 'ai' && (
          <div className="form-grid" style={{ background: 'var(--bg-canvas)', padding: 10, borderRadius: 12 }}>
            <div className="field">
              <label htmlFor="override-curr">单笔币种</label>
              <select
                id="override-curr"
                value={currency}
                onChange={(e) => handleCurrencyChange(e.target.value)}
              >
                {!BUILTIN_CURRENCIES.some((c) => c.code === selectedTrip.currency.toUpperCase()) && (
                  <option value={selectedTrip.currency.toUpperCase()}>
                    {selectedTrip.currency.toUpperCase()} 本行程币种
                  </option>
                )}
                {!BUILTIN_CURRENCIES.some((c) => c.code === currency.toUpperCase()) &&
                  currency.toUpperCase() !== selectedTrip.currency.toUpperCase() && (
                    <option value={currency.toUpperCase()}>{currency.toUpperCase()} 自定义币种</option>
                  )}
                {BUILTIN_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="override-fx">1 {currency} = X CNY</label>
              <input
                id="override-fx"
                type="number"
                step="0.000001"
                value={fxText}
                onChange={(e) => setFxText(e.target.value)}
                className="tnum"
              />
            </div>
          </div>
        )}

        {/* Standard Manual Forms */}
        {mode !== 'ai' ? (
          <form className="form-grid" onSubmit={handleSubmitStandard}>
            {mode === 'cash' && (
              <>
                <div className="field full">
                  <label>常用盲注（点选快填）</label>
                  <div className="chip-row">
                    {blindPresets.map((b) => (
                      <span
                        key={b}
                        className={`preset-chip ${`${smallBlind}/${bigBlind}` === b || bigBlind === b ? 'active' : ''}`}
                      >
                        <button
                          type="button"
                          onClick={() => applyBlindPreset(b)}
                          style={{ border: 'none', background: 'transparent', color: 'inherit', fontWeight: 600, cursor: 'pointer' }}
                        >
                          {b}
                        </button>
                        <button
                          type="button"
                          className="chip-remove"
                          aria-label={`移除常用盲注 ${b}`}
                          onClick={() => onRemovePreset('blinds', b)}
                        >
                          <X size={11} />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="cash-date">日期</label>
                  <input id="cash-date" type="date" value={cashDate} onChange={(e) => setCashDate(e.target.value)} />
                </div>

                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label htmlFor="cash-hours">时长（小时）</label>
                    <button
                      type="button"
                      className="text-link-btn"
                      style={{ color: 'var(--accent)', padding: 0, fontSize: 11.5 }}
                      onClick={() => setShowTimeCalc((v) => !v)}
                    >
                      <Clock size={11} style={{ verticalAlign: -1, marginRight: 2 }} />
                      起止换算
                    </button>
                  </div>
                  <input
                    id="cash-hours"
                    type="number"
                    step="0.1"
                    value={cashHours}
                    onChange={(e) => setCashHours(e.target.value)}
                    className="tnum"
                  />
                </div>

                {showTimeCalc && (
                  <div className="field full" style={{ background: 'var(--bg-canvas)', padding: 10, borderRadius: 10 }}>
                    <div className="inline-row">
                      <input aria-label="开始时间" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
                      <span>→</span>
                      <input aria-label="结束时间" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
                      <button type="button" className="btn-soft" onClick={() => applyTimeRange('cash')}>
                        填入时长
                      </button>
                    </div>
                  </div>
                )}

                <div className="field">
                  <label htmlFor="cash-sb">小盲（可选）</label>
                  <input id="cash-sb" type="number" value={smallBlind} onChange={(e) => setSmallBlind(e.target.value)} className="tnum" />
                </div>
                <div className="field">
                  <label htmlFor="cash-bb">大盲 ({currency})</label>
                  <input id="cash-bb" type="number" value={bigBlind} onChange={(e) => setBigBlind(e.target.value)} className="tnum" />
                </div>

                <div className="field">
                  <label htmlFor="cash-in">带上桌 ({currency})</label>
                  <input
                    id="cash-in"
                    type="number"
                    placeholder="总带入"
                    value={buyIn}
                    onChange={(e) => setBuyIn(e.target.value)}
                    className="tnum"
                  />
                </div>
                <div className="field">
                  <label htmlFor="cash-out">带下桌 ({currency})</label>
                  <input
                    id="cash-out"
                    type="number"
                    placeholder="离桌筹码"
                    value={cashOut}
                    onChange={(e) => setCashOut(e.target.value)}
                    className="tnum"
                  />
                </div>

                <div className="field">
                  <label htmlFor="cash-venue">场馆（可选）</label>
                  <input id="cash-venue" type="text" placeholder="如：永利皇宫" value={venue} onChange={(e) => setVenue(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="cash-rate">每小时手数</label>
                  <input id="cash-rate" type="number" value={cashRate} onChange={(e) => setCashRate(e.target.value)} className="tnum" />
                </div>

                {venuePresets.length > 0 && (
                  <div className="field full">
                    <div className="chip-row">
                      {venuePresets.map((v) => (
                        <span key={v} className={`preset-chip ${venue === v ? 'active' : ''}`}>
                          <button
                            type="button"
                            onClick={() => setVenue(v)}
                            style={{ border: 'none', background: 'transparent', color: 'inherit', fontWeight: 600, cursor: 'pointer' }}
                          >
                            {v}
                          </button>
                          <button
                            type="button"
                            className="chip-remove"
                            aria-label={`移除常用场馆 ${v}`}
                            onClick={() => onRemovePreset('venues', v)}
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="field full">
                  <label htmlFor="cash-note">备注（可选，可记 Straddle / 桌况）</label>
                  <input id="cash-note" type="text" value={cashNote} onChange={(e) => setCashNote(e.target.value)} />
                </div>

                {cashPreview && (
                  <div className="field full">
                    <div className="calc-preview tnum">
                      <span>约 {cashPreview.hands} 手</span>
                      {cashPreview.profit !== null && cashPreview.bb100 !== null ? (
                        <strong className={cashPreview.profit >= 0 ? 'val-pos' : 'val-neg'}>
                          {formatMoney(cashPreview.profit, currency, { signed: true })} ({cashPreview.bb100 >= 0 ? '+' : ''}
                          {cashPreview.bb100.toFixed(1)} BB/100)
                        </strong>
                      ) : (
                        <span>填入带入/带出即时试算</span>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}

            {mode === 'mtt' && (
              <>
                <div className="field">
                  <label htmlFor="mtt-date">日期</label>
                  <input id="mtt-date" type="date" value={mttDate} onChange={(e) => setMttDate(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="mtt-hours">时长（小时）</label>
                  <input id="mtt-hours" type="number" step="0.1" value={mttHours} onChange={(e) => setMttHours(e.target.value)} className="tnum" />
                </div>

                <div className="field full">
                  <label htmlFor="mtt-event">赛事名称（可选）</label>
                  <input id="mtt-event" type="text" placeholder="如：新濠天地主赛" value={mttEvent} onChange={(e) => setMttEvent(e.target.value)} />
                </div>

                <div className="field">
                  <label htmlFor="mtt-unit">单次买入（含 Fee）</label>
                  <input
                    id="mtt-unit"
                    type="number"
                    placeholder="如：5000"
                    value={mttUnit}
                    onChange={(e) => handleMttUnitChange(e.target.value)}
                    className="tnum"
                  />
                </div>
                <div className="field">
                  <label htmlFor="mtt-rate">每小时手数</label>
                  <input id="mtt-rate" type="number" value={mttRate} onChange={(e) => setMttRate(e.target.value)} className="tnum" />
                </div>

                <div className="field full">
                  <label htmlFor="mtt-total">总投入（{currency} · 已计 {mttEntries} 份，可手改含 Add-on）</label>
                  <div className="inline-row">
                    <input
                      id="mtt-total"
                      type="number"
                      placeholder="总买入金额"
                      value={mttTotal}
                      onChange={(e) => {
                        setMttTotal(e.target.value);
                        setMttTotalManuallyEdited(true);
                      }}
                      className="tnum"
                    />
                    <button type="button" className="btn-soft" onClick={handleMttReentry}>
                      <Plus size={14} strokeWidth={2.2} />1 次重买
                    </button>
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="mtt-payout">奖金 Cash Out ({currency})</label>
                  <input
                    id="mtt-payout"
                    type="number"
                    value={mttPayout}
                    onChange={(e) => setMttPayout(e.target.value)}
                    className="tnum"
                  />
                </div>
                <div className="field">
                  <label htmlFor="mtt-rank">名次（可选）</label>
                  <input id="mtt-rank" type="text" placeholder="如：第 6 名" value={mttRank} onChange={(e) => setMttRank(e.target.value)} />
                </div>

                <div className="field full">
                  <label htmlFor="mtt-note">备注（可选）</label>
                  <input id="mtt-note" type="text" value={mttNote} onChange={(e) => setMttNote(e.target.value)} />
                </div>

                {mttPreview && (
                  <div className="field full">
                    <div className="calc-preview tnum">
                      <span>约 {mttPreview.hands} 手 · {mttPreview.itm ? '已进圈' : '未进圈'}</span>
                      {mttPreview.profit !== null && mttPreview.roi !== null ? (
                        <strong className={mttPreview.profit >= 0 ? 'val-pos' : 'val-neg'}>
                          {formatMoney(mttPreview.profit, currency, { signed: true })} (ROI {mttPreview.roi >= 0 ? '+' : ''}
                          {mttPreview.roi.toFixed(0)}%)
                        </strong>
                      ) : (
                        <span>填入投入与奖金即时试算</span>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}

            {mode === 'exp' && (
              <>
                <div className="field full">
                  <label>差旅分类（仅入行程净账，不影响牌技指标）</label>
                  <div className="chip-row">
                    {(Object.entries(EXPENSE_CATEGORY_LABELS) as [ExpenseCategory, string][]).map(([k, lbl]) => (
                      <button
                        type="button"
                        key={k}
                        className={`preset-chip ${expCategory === k ? 'active' : ''}`}
                        onClick={() => setExpCategory(k)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="exp-date">日期</label>
                  <input id="exp-date" type="date" value={expDate} onChange={(e) => setExpDate(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="exp-amount">金额 ({currency})</label>
                  <input
                    id="exp-amount"
                    type="number"
                    placeholder="如：1450"
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    className="tnum"
                  />
                </div>
                <div className="field full">
                  <label htmlFor="exp-note">备注（可选）</label>
                  <input id="exp-note" type="text" placeholder="如：路氹酒店续住 / 往返机票" value={expNote} onChange={(e) => setExpNote(e.target.value)} />
                </div>
              </>
            )}

            {formError && (
              <div className="field full">
                <div className="field-error-text" role="alert">{formError}</div>
              </div>
            )}

            <div className="field full" style={{ marginTop: 4 }}>
              <button type="submit" className="btn-primary" disabled={submitting}>
                {submitting ? '正在保存…' : '确认入账'}
              </button>
            </div>
          </form>
        ) : (
          /* Voice-First AI Natural Language Parse & Confirmation Cards */
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Prominent Primary Voice Action */}
            <button
              type="button"
              className="btn-primary"
              onClick={handleToggleVoiceInput}
              data-testid="voice-mic-btn"
              style={
                isListening
                  ? { background: 'var(--loss)', minHeight: 54, fontSize: 15.5 }
                  : { minHeight: 54, fontSize: 15.5 }
              }
            >
              {isListening ? <MicOff size={19} strokeWidth={2.2} /> : <Mic size={19} strokeWidth={2.2} />}
              <span>{isListening ? '正在听你说话，点此停止…' : '点这里直接语音说一句'}</span>
            </button>

            {voiceHint && (
              <div style={{ fontSize: 12.5, color: 'var(--accent)', background: 'var(--accent-soft)', padding: '8px 10px', borderRadius: 10 }}>
                {voiceHint}
              </div>
            )}

            <div className="field">
              <label htmlFor="ai-nl-input">语音转文字 / 补充修改（支持手机语音输入法边说边上屏）</label>
              <VoiceTextarea
                id="ai-nl-input"
                inputRef={aiTextareaRef}
                value={aiText}
                onValueChange={setAiText}
                onSubmitText={(txt) => void handleAiParse(txt)}
                autoSubmitEnabled={aiDrafts.length === 0 && !aiLoading}
                autoSubmitDelayMs={1800}
                minAutoSubmitLength={6}
                cancelSignal={cancelAutoSignal}
                disabled={aiLoading}
                rows={3}
                placeholder="例：永利 50/100 打了 6 小时，带 2 万下 3 万 2，晚饭加酒店 1500"
              />
            </div>

            <div className="inline-row">
              <button
                type="button"
                className="btn-soft"
                style={{ flex: 1 }}
                disabled={aiLoading || !aiText.trim()}
                onClick={() => void handleAiParse()}
              >
                <Sparkles size={15} strokeWidth={2} />
                {aiLoading ? '正在拆解草稿…' : '智能拆解成确认卡'}
              </button>
              <button type="button" className="btn-secondary" onClick={() => setMode('cash')}>
                转为手点录入
              </button>
            </div>

            {(!aiSettings || !aiSettings.apiKey.trim()) && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, color: 'var(--ink-muted)', padding: '0 2px' }}>
                <span>未配 AI Key 时使用本地离线速记拆解</span>
                <button
                  type="button"
                  className="text-link-btn"
                  style={{ color: 'var(--accent)', fontSize: 12 }}
                  onClick={onNavigateToAiSettings}
                >
                  配大模型更聪明 →
                </button>
              </div>
            )}

            {aiError && (
              <div className="field-error-text" role="alert">
                {aiError}
              </div>
            )}

            {aiDrafts.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-secondary)' }}>
                  拆解草稿（共 {aiDrafts.length} 条{aiParseSource === 'offline' ? ' · 本地离线拆解' : ''}，核对无误后点击底部「确认入账」）
                </div>
                {aiDrafts.map((d) => {
                  const errs = draftErrorsMap.get(d.tempId) ?? [];
                  return (
                    <div key={d.tempId} className={`ai-draft-card ${errs.length > 0 ? 'has-error' : ''}`}>
                      <div className="sheet-head">
                        <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--accent)' }}>
                          {d.kind === 'cash' ? '现金桌草稿' : d.kind === 'mtt' ? '锦标赛草稿' : '差旅草稿'} · {d.currency}
                        </span>
                        <button
                          type="button"
                          className="chip-remove"
                          aria-label="删除此草稿"
                          onClick={() => removeDraft(d.tempId)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>

                      <div className="form-grid">
                        <div className="field">
                          <label>日期</label>
                          <input
                            type="date"
                            value={d.date}
                            onChange={(e) => updateDraft(d.tempId, { date: e.target.value })}
                          />
                        </div>
                        <div className="field">
                          <label>币种 / 汇率</label>
                          <input
                            type="number"
                            step="0.000001"
                            value={d.fxToCny ?? ''}
                            placeholder="对CNY汇率"
                            onChange={(e) =>
                              updateDraft(d.tempId, { fxToCny: e.target.value ? Number(e.target.value) : null })
                            }
                            className="tnum"
                          />
                        </div>

                        {d.kind === 'cash' && (
                          <>
                            <div className="field">
                              <label>时长(h)</label>
                              <input
                                type="number"
                                step="0.1"
                                className={`tnum ${!d.durationHours ? 'input-error' : ''}`}
                                value={d.durationHours ?? ''}
                                onChange={(e) =>
                                  updateDraft(d.tempId, {
                                    durationHours: e.target.value ? Number(e.target.value) : null
                                  })
                                }
                              />
                            </div>
                            <div className="field">
                              <label>大盲({d.currency})</label>
                              <input
                                type="number"
                                className={`tnum ${!d.bigBlind ? 'input-error' : ''}`}
                                value={d.bigBlind ?? ''}
                                onChange={(e) =>
                                  updateDraft(d.tempId, {
                                    bigBlind: e.target.value ? Number(e.target.value) : null
                                  })
                                }
                              />
                            </div>
                            <div className="field">
                              <label>带上桌</label>
                              <input
                                type="number"
                                className={`tnum ${!d.buyIn ? 'input-error' : ''}`}
                                value={d.buyIn ?? ''}
                                onChange={(e) =>
                                  updateDraft(d.tempId, {
                                    buyIn: e.target.value ? Number(e.target.value) : null
                                  })
                                }
                              />
                            </div>
                            <div className="field">
                              <label>带下桌</label>
                              <input
                                type="number"
                                className={`tnum ${d.cashOut === null ? 'input-error' : ''}`}
                                value={d.cashOut ?? ''}
                                onChange={(e) =>
                                  updateDraft(d.tempId, {
                                    cashOut: e.target.value === '' ? null : Number(e.target.value)
                                  })
                                }
                              />
                            </div>
                          </>
                        )}

                        {d.kind === 'mtt' && (
                          <>
                            <div className="field">
                              <label>时长(h)</label>
                              <input
                                type="number"
                                step="0.1"
                                className={`tnum ${!d.durationHours ? 'input-error' : ''}`}
                                value={d.durationHours ?? ''}
                                onChange={(e) =>
                                  updateDraft(d.tempId, {
                                    durationHours: e.target.value ? Number(e.target.value) : null
                                  })
                                }
                              />
                            </div>
                            <div className="field">
                              <label>总投入</label>
                              <input
                                type="number"
                                className={`tnum ${!d.totalBuyIn ? 'input-error' : ''}`}
                                value={d.totalBuyIn ?? ''}
                                onChange={(e) =>
                                  updateDraft(d.tempId, {
                                    totalBuyIn: e.target.value ? Number(e.target.value) : null
                                  })
                                }
                              />
                            </div>
                            <div className="field full">
                              <label>奖金 Cash Out</label>
                              <input
                                type="number"
                                className={`tnum ${d.payout === null ? 'input-error' : ''}`}
                                value={d.payout ?? ''}
                                onChange={(e) =>
                                  updateDraft(d.tempId, {
                                    payout: e.target.value === '' ? null : Number(e.target.value)
                                  })
                                }
                              />
                            </div>
                          </>
                        )}

                        {d.kind === 'expense' && (
                          <>
                            <div className="field">
                              <label>分类</label>
                              <select
                                value={d.category}
                                onChange={(e) =>
                                  updateDraft(d.tempId, { category: e.target.value as ExpenseCategory })
                                }
                              >
                                {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, lbl]) => (
                                  <option key={k} value={k}>
                                    {lbl}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="field">
                              <label>金额({d.currency})</label>
                              <input
                                type="number"
                                className={`tnum ${!d.amount ? 'input-error' : ''}`}
                                value={d.amount ?? ''}
                                onChange={(e) =>
                                  updateDraft(d.tempId, {
                                    amount: e.target.value ? Number(e.target.value) : null
                                  })
                                }
                              />
                            </div>
                          </>
                        )}
                      </div>

                      {errs.length > 0 && (
                        <div className="field-error-text">待补项：{errs.join('、')}</div>
                      )}
                    </div>
                  );
                })}

                <button
                  type="button"
                  className="btn-primary"
                  disabled={submitting || hasInvalidDraft}
                  onClick={handleConfirmAiDrafts}
                >
                  {submitting ? '正在入账…' : `确认入账（${aiDrafts.length} 条）`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
