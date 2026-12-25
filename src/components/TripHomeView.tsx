import {
  ArrowLeftRight,
  Banknote,
  ChevronDown,
  Mic,
  Plane,
  Plus,
  Receipt,
  Settings2,
  Trophy,
  Utensils,
  BedDouble,
  Car
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  EXPENSE_CATEGORY_LABELS,
  formatFx,
  formatMoney
} from '../domain/currencies';
import {
  computeDashboardMetrics,
  convertAmountForView,
  estimateHands,
  getCashSessionBB100,
  getMttSessionRoi,
  getSessionProfitNative,
  isMttItm
} from '../domain/metrics';
import type { Expense, Session, Trip } from '../domain/types';

interface TripHomeViewProps {
  trips: readonly Trip[];
  currentTrip: Trip;
  sessions: readonly Session[];
  expenses: readonly Expense[];
  hasDemo: boolean;
  showBackupReminder: boolean;
  onSelectTrip: (tripId: string) => void;
  onOpenNewTrip: () => void;
  onOpenEditTrip: (trip: Trip) => void;
  onClearDemo: () => void;
  onQuickExportJson: () => void;
  onDismissBackupReminder: () => void;
  onSelectSession: (session: Session) => void;
  onSelectExpense: (expense: Expense) => void;
  onOpenLogDrawer: () => void;
}

type DayEntry =
  | { kind: 'session'; date: string; createdAt: number; item: Session }
  | { kind: 'expense'; date: string; createdAt: number; item: Expense };

function ExpenseIcon({ category }: { category: Expense['category'] }) {
  switch (category) {
    case 'flight':
      return <Plane size={17} strokeWidth={1.8} />;
    case 'hotel':
      return <BedDouble size={17} strokeWidth={1.8} />;
    case 'food':
      return <Utensils size={17} strokeWidth={1.8} />;
    case 'transport':
      return <Car size={17} strokeWidth={1.8} />;
    default:
      return <Receipt size={17} strokeWidth={1.8} />;
  }
}

export function TripHomeView({
  trips,
  currentTrip,
  sessions,
  expenses,
  hasDemo,
  showBackupReminder,
  onSelectTrip,
  onOpenNewTrip,
  onOpenEditTrip,
  onClearDemo,
  onQuickExportJson,
  onDismissBackupReminder,
  onSelectSession,
  onSelectExpense,
  onOpenLogDrawer
}: TripHomeViewProps) {
  const [viewInCny, setViewInCny] = useState(false);
  const [tripMenuOpen, setTripMenuOpen] = useState(false);

  const canToggleCny = currentTrip.currency.toUpperCase() !== 'CNY';
  const effectiveViewMode: 'trip' | 'cny' = canToggleCny && viewInCny ? 'cny' : 'trip';
  const displayCurrency = effectiveViewMode === 'cny' ? 'CNY' : currentTrip.currency;

  const tripSessions = useMemo(
    () => sessions.filter((s) => s.tripId === currentTrip.id),
    [sessions, currentTrip.id]
  );
  const tripExpenses = useMemo(
    () => expenses.filter((e) => e.tripId === currentTrip.id),
    [expenses, currentTrip.id]
  );

  const metrics = useMemo(
    () => computeDashboardMetrics(tripSessions, tripExpenses, effectiveViewMode, currentTrip),
    [tripSessions, tripExpenses, effectiveViewMode, currentTrip]
  );

  const dayGroups = useMemo(() => {
    const entries: DayEntry[] = [
      ...tripSessions.map((item) => ({ kind: 'session' as const, date: item.date, createdAt: item.createdAt, item })),
      ...tripExpenses.map((item) => ({ kind: 'expense' as const, date: item.date, createdAt: item.createdAt, item }))
    ];
    entries.sort((a, b) => {
      const d = b.date.localeCompare(a.date);
      return d !== 0 ? d : b.createdAt - a.createdAt;
    });

    const map = new Map<string, { date: string; entries: DayEntry[]; netTotal: number }>();
    for (const entry of entries) {
      const delta =
        entry.kind === 'session'
          ? convertAmountForView(
              getSessionProfitNative(entry.item),
              entry.item.currency,
              entry.item.fxToCnySnapshot,
              entry.item.tripFxToCnySnapshot,
              effectiveViewMode,
              currentTrip
            )
          : -convertAmountForView(
              entry.item.amount,
              entry.item.currency,
              entry.item.fxToCnySnapshot,
              entry.item.tripFxToCnySnapshot,
              effectiveViewMode,
              currentTrip
            );
      const group = map.get(entry.date);
      if (group) {
        group.entries.push(entry);
        group.netTotal += delta;
      } else {
        map.set(entry.date, { date: entry.date, entries: [entry], netTotal: delta });
      }
    }
    return [...map.values()];
  }, [tripSessions, tripExpenses, effectiveViewMode, currentTrip]);

  return (
    <>
      <header className="topbar">
        <button
          type="button"
          className="trip-picker-btn"
          onClick={() => setTripMenuOpen(true)}
          aria-label="切换行程"
        >
          <span className={currentTrip.status === 'active' ? 'dot-active' : 'dot-ended'} />
          <span className="trip-name-ellipsis">{currentTrip.name}</span>
          <ChevronDown size={15} strokeWidth={2} />
        </button>

        <div className="inline-row">
          {!currentTrip.isDaily && (
            <button
              type="button"
              className="icon-circle-btn"
              onClick={() => onOpenEditTrip(currentTrip)}
              aria-label="编辑当前行程"
              title="编辑行程"
            >
              <Settings2 size={17} strokeWidth={1.8} />
            </button>
          )}
          <button
            type="button"
            className="icon-circle-btn"
            onClick={onOpenNewTrip}
            aria-label="新建行程"
            title="新建行程"
          >
            <Plus size={18} strokeWidth={2} />
          </button>
        </div>
      </header>

      {hasDemo && (
        <div className="notice-banner" role="status">
          <span>当前含澳门示例行程，随时可一键清空开始记真账</span>
          <div className="notice-actions">
            <button type="button" className="text-link-btn" onClick={onClearDemo}>
              清空示例
            </button>
          </div>
        </div>
      )}

      {showBackupReminder && (
        <div className="notice-banner" role="status" data-testid="backup-reminder">
          <span>已有多笔本地记录，建议导出备份防误清缓存</span>
          <div className="notice-actions">
            <button type="button" className="text-link-btn" onClick={onQuickExportJson}>
              立即导出
            </button>
            <button type="button" className="text-link-btn" onClick={onDismissBackupReminder}>
              稍后
            </button>
          </div>
        </div>
      )}

      <main className="page-scroll">
        {/* Unique Design Signature: Deep Emerald Felt Dual-Ledger Hero Card */}
        <section className="hero-felt" aria-label="行程双账汇总">
          <div className="hero-top">
            <div className="hero-meta tnum">
              <span>
                {currentTrip.isDaily
                  ? '本地日常零散打牌'
                  : `${currentTrip.startDate} 起 · 1 ${currentTrip.currency} = ${formatFx(currentTrip.fxToCny)} CNY`}
              </span>
              {currentTrip.status === 'ended' && <span>· 已结束</span>}
            </div>
            {canToggleCny ? (
              <button
                type="button"
                className="currency-switch-btn tnum"
                onClick={() => setViewInCny((v) => !v)}
                data-testid="currency-toggle-btn"
              >
                <ArrowLeftRight size={13} strokeWidth={2} />
                <span>{displayCurrency}</span>
              </button>
            ) : (
              <span className="currency-switch-btn tnum" style={{ cursor: 'default' }}>
                CNY
              </span>
            )}
          </div>

          <div>
            <div className="hero-main-label">含差旅净盈利</div>
            <div className="hero-net-val tnum" data-testid="hero-net-profit">
              {formatMoney(metrics.netProfit, displayCurrency, { signed: true })}
            </div>
          </div>

          <div className="hero-split">
            <div className="hero-sub-item">
              <span className="hero-sub-label">纯牌桌盈利</span>
              <span
                className={`hero-sub-val tnum ${metrics.totalTableProfit >= 0 ? 'pos' : 'neg'}`}
                data-testid="hero-table-profit"
              >
                {formatMoney(metrics.totalTableProfit, displayCurrency, { signed: true })}
              </span>
            </div>
            <div className="hero-sub-item">
              <span className="hero-sub-label">
                差旅成本{metrics.expenseRatio !== null ? `（占比 ${metrics.expenseRatio.toFixed(1)}%）` : ''}
              </span>
              <span className="hero-sub-val neg tnum" data-testid="hero-expense-total">
                {metrics.totalExpense > 0
                  ? formatMoney(-metrics.totalExpense, displayCurrency, { signed: true })
                  : formatMoney(0, displayCurrency)}
              </span>
            </div>
          </div>

          <div className="hero-foot tnum">
            <span>
              累计 <strong>{metrics.totalHours.toFixed(1)}h</strong> · 约 <strong>{metrics.totalHands.toLocaleString('zh-CN')} 手</strong>
            </span>
            <span>
              纯时薪{' '}
              <strong>
                {metrics.combinedTableHourly !== null
                  ? `${formatMoney(metrics.combinedTableHourly, displayCurrency, { signed: true })}/h`
                  : '—'}
              </strong>
            </span>
          </div>
        </section>

        {/* Direct Voice Quick-Log Bar on Home Screen */}
        <button
          type="button"
          className="provider-card"
          onClick={onOpenLogDrawer}
          data-testid="home-voice-quick-btn"
          style={{ padding: '12px 14px', boxShadow: 'var(--shadow-card)', border: '1px solid rgba(15, 76, 62, 0.16)' }}
        >
          <div className="inline-row" style={{ gap: 11 }}>
            <div className="rec-icon cash" style={{ marginTop: 0, width: 38, height: 38 }}>
              <Mic size={19} strokeWidth={2.1} />
            </div>
            <div>
              <div style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--ink-primary)' }}>
                一句话语音记一笔
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 1 }}>
                点此先开口说牌局或差旅，按框手填在后面
              </div>
            </div>
          </div>
          <span className="tier-badge unlocked">默认语音</span>
        </button>

        {/* Daily Breakdown */}
        {dayGroups.length === 0 ? (
          <section className="empty-box">
            <div className="empty-title">这一趟还没有记录</div>
            <p className="empty-desc">
              打完离桌点右下角「记一笔」，10 秒记下现金桌、锦标赛或差旅开销。
            </p>
            <button type="button" className="btn-soft" onClick={onOpenLogDrawer} style={{ marginTop: 6 }}>
              <Plus size={16} strokeWidth={2.2} />
              立即记第一笔
            </button>
          </section>
        ) : (
          dayGroups.map((group) => (
            <section className="day-group" key={group.date}>
              <div className="day-header">
                <span className="day-date tnum">{group.date}</span>
                <span className="day-summary tnum">
                  当日净{' '}
                  <strong className={group.netTotal >= 0 ? 'val-pos' : 'val-neg'}>
                    {formatMoney(group.netTotal, displayCurrency, { signed: true })}
                  </strong>
                </span>
              </div>
              <div className="record-list">
                {group.entries.map((entry) => {
                  if (entry.kind === 'session') {
                    const s = entry.item;
                    const profitNative = getSessionProfitNative(s);
                    const profitView = convertAmountForView(
                      profitNative,
                      s.currency,
                      s.fxToCnySnapshot,
                      s.tripFxToCnySnapshot,
                      effectiveViewMode,
                      currentTrip
                    );
                    const hands = estimateHands(s.durationHours, s.handsPerHour);
                    const isCash = s.type === 'cash';
                    const bb100 = isCash ? getCashSessionBB100(s) : null;
                    const roi = !isCash ? getMttSessionRoi(s) : null;
                    const blindStr = s.smallBlind ? `${s.smallBlind}/${s.bigBlind}` : `BB ${s.bigBlind}`;

                    return (
                      <button
                        type="button"
                        className="record-row"
                        key={s.id}
                        onClick={() => onSelectSession(s)}
                      >
                        <div className="rec-left">
                          <div className={`rec-icon ${isCash ? 'cash' : 'mtt'}`}>
                            {isCash ? <Banknote size={17} strokeWidth={1.8} /> : <Trophy size={17} strokeWidth={1.8} />}
                          </div>
                          <div className="rec-info">
                            <div className="rec-title">
                              {isCash
                                ? `${s.venue || '现金桌'} · ${blindStr}`
                                : s.eventName || `${s.venue || '锦标赛'} · MTT`}
                            </div>
                            <div className="rec-sub tnum">
                              {isCash
                                ? `${s.durationHours}h · 约 ${hands} 手 · ${s.currency} ${s.buyIn?.toLocaleString('zh-CN')} → ${s.cashOut?.toLocaleString('zh-CN')}`
                                : `${s.durationHours}h · 投入 ${s.currency} ${s.totalBuyIn?.toLocaleString('zh-CN')} · ${isMttItm(s) ? `进圈 ${s.payout?.toLocaleString('zh-CN')}` : '未进圈'}`}
                            </div>
                          </div>
                        </div>
                        <div className="rec-right tnum">
                          <div className={`rec-amt ${profitView >= 0 ? 'val-pos' : 'val-neg'}`}>
                            {formatMoney(profitView, displayCurrency, { signed: true })}
                          </div>
                          <div className="rec-metric">
                            {isCash && bb100 !== null
                              ? `${bb100 >= 0 ? '+' : ''}${bb100.toFixed(1)} BB/100`
                              : roi !== null
                                ? `ROI ${roi >= 0 ? '+' : ''}${roi.toFixed(0)}%`
                                : '—'}
                          </div>
                        </div>
                      </button>
                    );
                  }

                  const exp = entry.item;
                  const expView = convertAmountForView(
                    exp.amount,
                    exp.currency,
                    exp.fxToCnySnapshot,
                    exp.tripFxToCnySnapshot,
                    effectiveViewMode,
                    currentTrip
                  );
                  return (
                    <button
                      type="button"
                      className="record-row"
                      key={exp.id}
                      onClick={() => onSelectExpense(exp)}
                    >
                      <div className="rec-left">
                        <div className="rec-icon exp">
                          <ExpenseIcon category={exp.category} />
                        </div>
                        <div className="rec-info">
                          <div className="rec-title">
                            {EXPENSE_CATEGORY_LABELS[exp.category] ?? '差旅'}
                          </div>
                          <div className="rec-sub tnum">
                            {exp.note || `${exp.currency} ${exp.amount.toLocaleString('zh-CN')}`}
                          </div>
                        </div>
                      </div>
                      <div className="rec-right tnum">
                        <div className="rec-amt val-neg">
                          {formatMoney(-expView, displayCurrency, { signed: true })}
                        </div>
                        <div className="rec-metric">差旅账</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </main>

      {/* Trip Switcher Bottom Sheet */}
      {tripMenuOpen && (
        <div className="overlay-backdrop" onClick={() => setTripMenuOpen(false)}>
          <div className="sheet-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="选择行程">
            <div className="sheet-handle" />
            <div className="sheet-head">
              <span className="sheet-title">切换行程或日常分组</span>
              <button type="button" className="btn-soft" onClick={() => { setTripMenuOpen(false); onOpenNewTrip(); }}>
                <Plus size={15} strokeWidth={2.2} />
                新建行程
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {trips.map((t) => (
                <button
                  type="button"
                  key={t.id}
                  className={`provider-card ${t.id === currentTrip.id ? 'selected' : ''}`}
                  onClick={() => {
                    onSelectTrip(t.id);
                    setViewInCny(false);
                    setTripMenuOpen(false);
                  }}
                >
                  <div>
                    <div style={{ fontSize: 15, fontWeight: 650, color: 'var(--ink-primary)' }}>
                      {t.name}
                    </div>
                    <div className="tnum" style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                      {t.isDaily ? '内置日常 · 默认 CNY' : `${t.startDate} · ${t.currency} (1=${formatFx(t.fxToCny)} CNY)`}
                    </div>
                  </div>
                  <span className="tier-badge locked">
                    {t.isDaily ? '常驻' : t.status === 'active' ? '进行中' : '已结束'}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
