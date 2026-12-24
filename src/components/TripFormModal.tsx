import { X } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  BUILTIN_CURRENCIES,
  formatFx,
  getDefaultFxToCny,
  todayIsoDate
} from '../domain/currencies';
import type { Trip } from '../domain/types';

interface TripFormModalProps {
  mode: 'create' | 'edit';
  initialTrip?: Trip;
  onClose: () => void;
  onSaveCreate: (params: {
    name: string;
    startDate: string;
    endDate?: string;
    currency: string;
    fxToCny: number;
    defaultVenue?: string;
    defaultCashHandsPerHour: number;
  }) => Promise<void>;
  onSaveEdit: (
    tripId: string,
    params: {
      name: string;
      startDate: string;
      endDate?: string;
      fxToCny: number;
      defaultVenue?: string;
      defaultCashHandsPerHour: number;
      fxUpdateMode?: 'future_only' | 'recalc_following';
    }
  ) => Promise<void>;
}

export function TripFormModal({
  mode,
  initialTrip,
  onClose,
  onSaveCreate,
  onSaveEdit
}: TripFormModalProps) {
  const [name, setName] = useState(initialTrip?.name ?? '');
  const [startDate, setStartDate] = useState(initialTrip?.startDate ?? todayIsoDate());
  const [endDate, setEndDate] = useState(initialTrip?.endDate ?? '');
  const [currency, setCurrency] = useState(initialTrip?.currency ?? 'HKD');
  const [customCurrency, setCustomCurrency] = useState('');
  const [useCustomCurr, setUseCustomCurr] = useState(false);
  const [fxText, setFxText] = useState(
    initialTrip ? formatFx(initialTrip.fxToCny) : formatFx(getDefaultFxToCny('HKD') ?? 0.9285)
  );
  const [defaultVenue, setDefaultVenue] = useState(initialTrip?.defaultVenue ?? '');
  const [handsRate, setHandsRate] = useState(String(initialTrip?.defaultCashHandsPerHour ?? 25));
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [fxConfirmOpen, setFxConfirmOpen] = useState(false);

  const effectiveCurrency = useCustomCurr ? customCurrency.trim().toUpperCase() : currency;

  const handleSelectBuiltinCurrency = (code: string) => {
    setUseCustomCurr(false);
    setCurrency(code);
    const defFx = getDefaultFxToCny(code);
    setFxText(defFx !== null ? formatFx(defFx) : '');
  };

  const validateFields = (): { fx: number; rate: number } | null => {
    if (!name.trim()) {
      setError('请填写行程名称（如：2026年12月 · 澳门）');
      return null;
    }
    if (!/^[A-Z]{3}$/.test(effectiveCurrency)) {
      setError('币种代码须为 3 位字母（如 HKD、KRW、PHP、MOP）');
      return null;
    }
    const fx = Number(fxText);
    if (!Number.isFinite(fx) || fx <= 0) {
      setError('请填写大于 0 的对人民币汇率（1 单位当地币 = X CNY）');
      return null;
    }
    const rate = Number(handsRate);
    if (!Number.isFinite(rate) || rate < 5 || rate > 80) {
      setError('默认现金发牌速率须在 5–80 手/小时之间');
      return null;
    }
    setError(null);
    return { fx, rate };
  };

  const executeEdit = async (fxUpdateMode: 'future_only' | 'recalc_following') => {
    if (!initialTrip || submittingRef.current) return;
    const valid = validateFields();
    if (!valid) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await onSaveEdit(initialTrip.id, {
        name: name.trim(),
        startDate,
        endDate: endDate || undefined,
        fxToCny: valid.fx,
        defaultVenue: defaultVenue.trim() || undefined,
        defaultCashHandsPerHour: valid.rate,
        fxUpdateMode
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    const valid = validateFields();
    if (!valid) return;

    if (mode === 'edit' && initialTrip) {
      const fxChanged = Math.abs(valid.fx - initialTrip.fxToCny) > 1e-9;
      if (fxChanged) {
        setFxConfirmOpen(true);
        return;
      }
      await executeEdit('future_only');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      await onSaveCreate({
        name: name.trim(),
        startDate,
        endDate: endDate || undefined,
        currency: effectiveCurrency,
        fxToCny: valid.fx,
        defaultVenue: defaultVenue.trim() || undefined,
        defaultCashHandsPerHour: valid.rate
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="overlay-backdrop centered" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={mode === 'create' ? '新建行程' : '编辑行程'}>
        <div className="sheet-head">
          <span className="sheet-title">{mode === 'create' ? '新建跨国行程' : '编辑行程信息'}</span>
          <button type="button" className="close-btn" onClick={onClose} aria-label="关闭">
            <X size={16} strokeWidth={2} />
          </button>
        </div>

        {fxConfirmOpen ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 14, color: 'var(--ink-primary)', lineHeight: 1.55 }}>
              你把本趟锁定汇率从 <strong>{formatFx(initialTrip!.fxToCny)}</strong> 改为了{' '}
              <strong>{fxText}</strong>（1 {initialTrip!.currency} = X CNY）。请选择历史账目处理方式：
            </div>
            <button
              type="button"
              className="provider-card"
              onClick={() => executeEdit('future_only')}
              disabled={submitting}
            >
              <div>
                <div style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--ink-primary)' }}>
                  仅应用于后续新记录（推荐）
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                  所有已入账历史记录保持原汇率快照，绝不改写旧账
                </div>
              </div>
            </button>
            <button
              type="button"
              className="provider-card"
              onClick={() => executeEdit('recalc_following')}
              disabled={submitting}
            >
              <div>
                <div style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--ink-primary)' }}>
                  同步重算本行程跟随默认汇率的历史记录
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                  仅重算使用本行程默认币种且未手动改过汇率的旧记录，单笔手改汇率保持不变
                </div>
              </div>
            </button>
            <button type="button" className="btn-secondary" onClick={() => setFxConfirmOpen(false)}>
              返回修改
            </button>
          </div>
        ) : (
          <form className="form-grid" onSubmit={handleSubmit}>
            <div className="field full">
              <label htmlFor="trip-name">行程名称</label>
              <input
                id="trip-name"
                type="text"
                placeholder="如：2026年12月 · 澳门 / 济州红龙杯"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="trip-start">开始日期</label>
              <input
                id="trip-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="trip-end">结束日期（可选）</label>
              <input
                id="trip-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>

            <div className="field full">
              <label>
                默认当地币种{mode === 'edit' ? '（创建后已锁定不可修改）' : ''}
              </label>
              {mode === 'edit' ? (
                <input type="text" value={currency} disabled />
              ) : (
                <>
                  <div className="chip-row">
                    {BUILTIN_CURRENCIES.map((c) => (
                      <button
                        type="button"
                        key={c.code}
                        className={`preset-chip ${!useCustomCurr && currency === c.code ? 'active' : ''}`}
                        onClick={() => handleSelectBuiltinCurrency(c.code)}
                      >
                        {c.code} {c.name}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`preset-chip ${useCustomCurr ? 'active' : ''}`}
                      onClick={() => {
                        setUseCustomCurr(true);
                        setFxText('');
                      }}
                    >
                      自定义币种
                    </button>
                  </div>
                  {useCustomCurr && (
                    <input
                      type="text"
                      placeholder="输入 3 位字母币种代码，如 MOP / SGD"
                      maxLength={3}
                      value={customCurrency}
                      onChange={(e) => setCustomCurrency(e.target.value.toUpperCase())}
                      style={{ marginTop: 6 }}
                    />
                  )}
                </>
              )}
            </div>

            <div className="field full">
              <label htmlFor="trip-fx">
                锁定汇率（1 {effectiveCurrency || '当地币'} = X CNY，支持 6 位小数）
              </label>
              <input
                id="trip-fx"
                type="number"
                step="0.000001"
                placeholder="如：0.928500 或越南盾 0.000285"
                value={fxText}
                onChange={(e) => setFxText(e.target.value)}
                className="tnum"
              />
            </div>

            <div className="field">
              <label htmlFor="trip-venue">默认场馆（可选）</label>
              <input
                id="trip-venue"
                type="text"
                placeholder="如：永利皇宫"
                value={defaultVenue}
                onChange={(e) => setDefaultVenue(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="trip-rate">默认每小时手数（线下默认 25）</label>
              <input
                id="trip-rate"
                type="number"
                min={5}
                max={80}
                value={handsRate}
                onChange={(e) => setHandsRate(e.target.value)}
                className="tnum"
              />
            </div>

            <div className="field full">
              <div className="chip-row">
                {[
                  { val: '25', lbl: '25 手/时（线下默认）' },
                  { val: '22', lbl: '22 手/时（慢桌）' },
                  { val: '30', lbl: '30 手/时（快桌/自动洗牌）' }
                ].map((opt) => (
                  <button
                    type="button"
                    key={opt.val}
                    className={`preset-chip ${handsRate === opt.val ? 'active' : ''}`}
                    onClick={() => setHandsRate(opt.val)}
                  >
                    {opt.lbl}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div className="field full">
                <div className="field-error-text">{error}</div>
              </div>
            )}

            <div className="field full" style={{ marginTop: 4 }}>
              <button type="submit" className="btn-primary" disabled={submitting}>
                {submitting ? '保存中…' : mode === 'create' ? '创建并设为当前行程' : '保存行程修改'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
