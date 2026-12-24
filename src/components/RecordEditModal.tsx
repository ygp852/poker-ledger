import { Trash2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { EXPENSE_CATEGORY_LABELS, formatFx } from '../domain/currencies';
import type { Expense, ExpenseCategory, Session, Trip } from '../domain/types';

interface RecordEditModalProps {
  trips: readonly Trip[];
  session?: Session;
  expense?: Expense;
  onClose: () => void;
  onSaveSession: (updated: Session) => Promise<void>;
  onSaveExpense: (updated: Expense) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
  onDeleteExpense: (id: string) => Promise<void>;
}

export function RecordEditModal({
  trips,
  session,
  expense,
  onClose,
  onSaveSession,
  onSaveExpense,
  onDeleteSession,
  onDeleteExpense
}: RecordEditModalProps) {
  const [tripId, setTripId] = useState(session?.tripId ?? expense?.tripId ?? '');
  const [date, setDate] = useState(session?.date ?? expense?.date ?? '');
  const [note, setNote] = useState(session?.note ?? expense?.note ?? '');
  const [fxText, setFxText] = useState(
    formatFx(session?.fxToCnySnapshot ?? expense?.fxToCnySnapshot ?? 1)
  );

  // Session state
  const [duration, setDuration] = useState(String(session?.durationHours ?? 5));
  const [handsRate, setHandsRate] = useState(String(session?.handsPerHour ?? 25));
  const [venue, setVenue] = useState(session?.venue ?? '');
  const [smallBlind, setSmallBlind] = useState(String(session?.smallBlind ?? ''));
  const [bigBlind, setBigBlind] = useState(String(session?.bigBlind ?? 100));
  const [buyIn, setBuyIn] = useState(String(session?.buyIn ?? 0));
  const [cashOut, setCashOut] = useState(String(session?.cashOut ?? 0));
  const [eventName, setEventName] = useState(session?.eventName ?? '');
  const [totalBuyIn, setTotalBuyIn] = useState(String(session?.totalBuyIn ?? 0));
  const [payout, setPayout] = useState(String(session?.payout ?? 0));

  // Expense state
  const [category, setCategory] = useState<ExpenseCategory>(expense?.category ?? 'hotel');
  const [amount, setAmount] = useState(String(expense?.amount ?? 0));

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    const fx = Number(fxText);
    if (!Number.isFinite(fx) || fx <= 0) {
      setError('对 CNY 汇率必须大于 0');
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      if (session) {
        const fxModified = Math.abs(fx - session.fxToCnySnapshot) > 1e-9;
        const base: Session = {
          ...session,
          tripId,
          date,
          durationHours: Number(duration),
          handsPerHour: Number(handsRate),
          fxToCnySnapshot: fx,
          followsTripFx: fxModified ? false : session.followsTripFx,
          venue: venue.trim() || undefined,
          note: note.trim() || undefined
        };
        if (session.type === 'cash') {
          base.smallBlind = smallBlind.trim() ? Number(smallBlind) : undefined;
          base.bigBlind = Number(bigBlind);
          base.buyIn = Number(buyIn);
          base.cashOut = Number(cashOut);
        } else {
          base.eventName = eventName.trim() || undefined;
          base.totalBuyIn = Number(totalBuyIn);
          base.payout = Number(payout);
        }
        await onSaveSession(base);
      } else if (expense) {
        const fxModified = Math.abs(fx - expense.fxToCnySnapshot) > 1e-9;
        await onSaveExpense({
          ...expense,
          tripId,
          date,
          category,
          amount: Number(amount),
          fxToCnySnapshot: fx,
          followsTripFx: fxModified ? false : expense.followsTripFx,
          note: note.trim() || undefined
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请检查数值范围');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      if (session) await onDeleteSession(session.id);
      else if (expense) await onDeleteExpense(expense.id);
      onClose();
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const currencyLabel = session?.currency ?? expense?.currency ?? 'CNY';

  return (
    <div className="overlay-backdrop centered" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="编辑记录">
        <div className="sheet-head">
          <span className="sheet-title">
            {session ? (session.type === 'cash' ? '编辑现金桌记录' : '编辑锦标赛记录') : '编辑差旅支出'}
          </span>
          <button type="button" className="close-btn" onClick={onClose} aria-label="关闭">
            <X size={16} strokeWidth={2} />
          </button>
        </div>

        <form className="form-grid" onSubmit={handleSave}>
          <div className="field full">
            <label htmlFor="edit-trip">归属行程（支持改挂）</label>
            <select id="edit-trip" value={tripId} onChange={(e) => setTripId(e.target.value)}>
              {trips.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.currency})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="edit-date">日期</label>
            <input id="edit-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>

          <div className="field">
            <label htmlFor="edit-fx">对 CNY 汇率 ({currencyLabel})</label>
            <input
              id="edit-fx"
              type="number"
              step="0.000001"
              value={fxText}
              onChange={(e) => setFxText(e.target.value)}
              className="tnum"
            />
          </div>

          {session && session.type === 'cash' && (
            <>
              <div className="field">
                <label htmlFor="edit-dur">时长（小时）</label>
                <input id="edit-dur" type="number" step="0.1" value={duration} onChange={(e) => setDuration(e.target.value)} className="tnum" />
              </div>
              <div className="field">
                <label htmlFor="edit-rate">发牌速率（手/时）</label>
                <input id="edit-rate" type="number" value={handsRate} onChange={(e) => setHandsRate(e.target.value)} className="tnum" />
              </div>
              <div className="field">
                <label htmlFor="edit-sb">小盲（可选）</label>
                <input id="edit-sb" type="number" value={smallBlind} onChange={(e) => setSmallBlind(e.target.value)} className="tnum" />
              </div>
              <div className="field">
                <label htmlFor="edit-bb">大盲 ({currencyLabel})</label>
                <input id="edit-bb" type="number" value={bigBlind} onChange={(e) => setBigBlind(e.target.value)} className="tnum" />
              </div>
              <div className="field">
                <label htmlFor="edit-buyin">带上桌 ({currencyLabel})</label>
                <input id="edit-buyin" type="number" value={buyIn} onChange={(e) => setBuyIn(e.target.value)} className="tnum" />
              </div>
              <div className="field">
                <label htmlFor="edit-cashout">带下桌 ({currencyLabel})</label>
                <input id="edit-cashout" type="number" value={cashOut} onChange={(e) => setCashOut(e.target.value)} className="tnum" />
              </div>
              <div className="field full">
                <label htmlFor="edit-venue">场馆</label>
                <input id="edit-venue" type="text" value={venue} onChange={(e) => setVenue(e.target.value)} />
              </div>
            </>
          )}

          {session && session.type === 'mtt' && (
            <>
              <div className="field full">
                <label htmlFor="edit-event">赛事名称</label>
                <input id="edit-event" type="text" value={eventName} onChange={(e) => setEventName(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="edit-mtt-dur">时长（小时）</label>
                <input id="edit-mtt-dur" type="number" step="0.1" value={duration} onChange={(e) => setDuration(e.target.value)} className="tnum" />
              </div>
              <div className="field">
                <label htmlFor="edit-mtt-rate">发牌速率（手/时）</label>
                <input id="edit-mtt-rate" type="number" value={handsRate} onChange={(e) => setHandsRate(e.target.value)} className="tnum" />
              </div>
              <div className="field">
                <label htmlFor="edit-mtt-in">总投入 ({currencyLabel})</label>
                <input id="edit-mtt-in" type="number" value={totalBuyIn} onChange={(e) => setTotalBuyIn(e.target.value)} className="tnum" />
              </div>
              <div className="field">
                <label htmlFor="edit-mtt-out">奖金 Cash Out</label>
                <input id="edit-mtt-out" type="number" value={payout} onChange={(e) => setPayout(e.target.value)} className="tnum" />
              </div>
            </>
          )}

          {expense && (
            <>
              <div className="field">
                <label htmlFor="edit-cat">差旅分类</label>
                <select
                  id="edit-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                >
                  {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="edit-exp-amt">金额 ({currencyLabel})</label>
                <input
                  id="edit-exp-amt"
                  type="number"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="tnum"
                />
              </div>
            </>
          )}

          <div className="field full">
            <label htmlFor="edit-note">备注</label>
            <input id="edit-note" type="text" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>

          {error && (
            <div className="field full">
              <div className="field-error-text">{error}</div>
            </div>
          )}

          <div className="field full inline-row" style={{ marginTop: 4 }}>
            <button type="button" className="btn-danger" onClick={handleDelete} disabled={submitting}>
              <Trash2 size={15} strokeWidth={2} />
              删除
            </button>
            <button type="submit" className="btn-primary" disabled={submitting} style={{ flex: 1 }}>
              {submitting ? '保存中…' : '保存修改'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
