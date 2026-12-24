import {
  AlertCircle,
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Lock,
  ShieldCheck,
  Sparkles
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatMoney } from '../domain/currencies';
import {
  computeDashboardMetrics,
  computeDataFingerprint
} from '../domain/metrics';
import {
  DAILY_TRIP_ID,
  type AiReviewCache,
  type AiSettings,
  type CurvePoint,
  type Expense,
  type Session,
  type Trip
} from '../domain/types';
import { generateAiReviewSummary } from '../services/aiClient';

interface SkillDashboardViewProps {
  trips: readonly Trip[];
  sessions: readonly Session[];
  expenses: readonly Expense[];
  aiSettings: AiSettings | null;
  aiReviews: readonly AiReviewCache[];
  onSaveAiReview: (cache: AiReviewCache) => Promise<void>;
  onNavigateToAiSettings: () => void;
  fetchImpl?: typeof fetch;
}

function DualLineChart({ curve }: { curve: readonly CurvePoint[] }) {
  if (curve.length === 0) {
    return (
      <div style={{ padding: '20px 8px', textAlign: 'center', fontSize: 12.5, color: 'var(--ink-muted)' }}>
        暂无盈亏曲线数据
      </div>
    );
  }
  const allVals = [0, ...curve.flatMap((p) => [p.tableCumulative, p.netCumulative])];
  const minVal = Math.min(...allVals);
  const maxVal = Math.max(...allVals);
  const span = Math.max(1, maxVal - minVal);

  const w = 340;
  const h = 110;
  const padX = 8;
  const padY = 12;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2;

  const toX = (i: number) =>
    curve.length === 1 ? padX + innerW / 2 : padX + (i / (curve.length - 1)) * innerW;
  const toY = (v: number) => padY + ((maxVal - v) / span) * innerH;
  const zeroY = toY(0);

  const tablePoints = curve.map((p, i) => `${toX(i).toFixed(1)},${toY(p.tableCumulative).toFixed(1)}`).join(' ');
  const netPoints = curve.map((p, i) => `${toX(i).toFixed(1)},${toY(p.netCumulative).toFixed(1)}`).join(' ');

  return (
    <div style={{ background: 'var(--bg-canvas)', borderRadius: 'var(--r-inner)', padding: '10px 10px 6px' }}>
      <div style={{ display: 'flex', gap: 14, fontSize: 11.5, color: 'var(--ink-secondary)', marginBottom: 4 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--accent-solid)' }} />
          纯牌桌曲线
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#c59536' }} />
          扣差旅净曲线
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} role="img" aria-label="双口径累计盈亏趋势">
        <line x1={padX} y1={zeroY} x2={w - padX} y2={zeroY} stroke="rgba(20,28,25,0.16)" strokeDasharray="3 3" />
        {curve.length === 1 ? (
          <>
            <circle cx={toX(0)} cy={toY(curve[0]!.tableCumulative)} r="4" fill="#115848" />
            <circle cx={toX(0)} cy={toY(curve[0]!.netCumulative)} r="3.5" fill="#c59536" />
          </>
        ) : (
          <>
            <polyline fill="none" stroke="#115848" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" points={tablePoints} />
            <polyline fill="none" stroke="#c59536" strokeWidth="2" strokeDasharray="5 3" strokeLinecap="round" strokeLinejoin="round" points={netPoints} />
          </>
        )}
      </svg>
    </div>
  );
}

export function SkillDashboardView({
  trips,
  sessions,
  expenses,
  aiSettings,
  aiReviews,
  onSaveAiReview,
  onNavigateToAiSettings,
  fetchImpl
}: SkillDashboardViewProps) {
  const [scope, setScope] = useState<string>('global'); // 'global' | tripId
  const [timeWindow, setTimeWindow] = useState<'all' | '30d' | '90d'>('all');
  const [tripViewInCny, setTripViewInCny] = useState(false);
  const [showStakes, setShowStakes] = useState(true);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const selectedTrip = useMemo(
    () => (scope === 'global' ? undefined : trips.find((t) => t.id === scope)),
    [scope, trips]
  );

  const viewMode: 'cny' | 'trip' =
    selectedTrip && selectedTrip.currency.toUpperCase() !== 'CNY' && !tripViewInCny
      ? 'trip'
      : 'cny';

  const { filteredSessions, filteredExpenses } = useMemo(() => {
    const cutoffDate = (() => {
      if (timeWindow === 'all') return null;
      const days = timeWindow === '30d' ? 30 : 90;
      const d = new Date(Date.now() - days * 86400_000);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    })();

    const sList = sessions.filter((s) => {
      if (scope !== 'global' && s.tripId !== scope) return false;
      if (cutoffDate && s.date < cutoffDate) return false;
      return true;
    });

    const eList = expenses.filter((e) => {
      if (scope !== 'global' && e.tripId !== scope) return false;
      if (cutoffDate && e.date < cutoffDate) return false;
      return true;
    });

    return { filteredSessions: sList, filteredExpenses: eList };
  }, [sessions, expenses, scope, timeWindow]);

  const metrics = useMemo(
    () => computeDashboardMetrics(filteredSessions, filteredExpenses, viewMode, selectedTrip),
    [filteredSessions, filteredExpenses, viewMode, selectedTrip]
  );

  const dataFingerprint = useMemo(
    () => computeDataFingerprint(filteredSessions, filteredExpenses),
    [filteredSessions, filteredExpenses]
  );

  const reviewScopeKey = scope === 'global' ? 'global' : scope;
  const cachedReview = useMemo(
    () => aiReviews.find((r) => r.scopeKey === reviewScopeKey),
    [aiReviews, reviewScopeKey]
  );
  const reviewIsStale = Boolean(cachedReview && cachedReview.dataFingerprint !== dataFingerprint);

  const maxAbsHourly = useMemo(() => {
    const vals = [
      metrics.cash.hourlyRate ?? 0,
      metrics.mtt.hourlyRate ?? 0,
      metrics.combinedTableHourly ?? 0,
      metrics.combinedNetHourly ?? 0
    ].map((v) => Math.abs(v));
    return Math.max(1, ...vals);
  }, [metrics]);

  const overallObservation =
    (metrics.cash.sessionsCount > 0 && metrics.cash.stage === 'observation') ||
    (metrics.mtt.sessionsCount > 0 && metrics.mtt.stage === 'observation') ||
    (metrics.cash.sessionsCount === 0 && metrics.mtt.sessionsCount === 0);

  const handleGenerateReview = async () => {
    if (aiLoading) return;
    setAiError(null);
    if (!aiSettings || !aiSettings.apiKey.trim()) {
      setAiError('未配置 API Key，请前往设置页填入。');
      return;
    }
    setAiLoading(true);
    try {
      const scopeLabel = selectedTrip ? selectedTrip.name : '全部跨国总账';
      const content = await generateAiReviewSummary(scopeLabel, metrics, aiSettings, fetchImpl);
      await onSaveAiReview({
        scopeKey: reviewScopeKey,
        content,
        generatedAt: Date.now(),
        dataFingerprint
      });
    } catch (err) {
      setAiError(err instanceof Error ? err.message : '生成复盘失败');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <>
      <header className="topbar">
        <h1 className="topbar-title">综合水平</h1>
        <div className="inline-row">
          {selectedTrip && selectedTrip.currency.toUpperCase() !== 'CNY' && (
            <button
              type="button"
              className="btn-soft tnum"
              style={{ minHeight: 34, fontSize: 12 }}
              onClick={() => setTripViewInCny((v) => !v)}
            >
              <ArrowLeftRight size={13} />
              {metrics.displayCurrency}
            </button>
          )}
          <select
            aria-label="时间范围筛选"
            value={timeWindow}
            onChange={(e) => setTimeWindow(e.target.value as 'all' | '30d' | '90d')}
            style={{
              padding: '6px 10px',
              borderRadius: 999,
              border: '1px solid var(--line-subtle)',
              background: 'var(--bg-surface)',
              fontSize: 12.5,
              fontWeight: 600
            }}
          >
            <option value="all">全部时间</option>
            <option value="30d">近 30 天</option>
            <option value="90d">近 90 天</option>
          </select>
        </div>
      </header>

      {/* Linked Scope Filter Pills */}
      <div className="filter-strip" role="tablist" aria-label="范围筛选">
        <button
          type="button"
          className={`filter-pill ${scope === 'global' ? 'active' : ''}`}
          onClick={() => { setScope('global'); setTripViewInCny(false); }}
        >
          全部跨国 · CNY
        </button>
        {trips.map((t) => (
          <button
            type="button"
            key={t.id}
            className={`filter-pill ${scope === t.id ? 'active' : ''}`}
            onClick={() => { setScope(t.id); setTripViewInCny(false); }}
          >
            {t.id === DAILY_TRIP_ID ? '仅日常' : t.name}
          </button>
        ))}
      </div>

      <main className="page-scroll">
        {/* Global Dual-Ledger Summary + Curve */}
        <section className="card">
          <div className="card-head">
            <span className="card-title">双口径总账（{metrics.displayCurrency}）</span>
            <span className="card-note tnum">
              {metrics.totalHours.toFixed(1)}h · 约 {metrics.totalHands.toLocaleString('zh-CN')} 手
            </span>
          </div>
          <div className="dual-grid tnum">
            <div>
              <div className="card-note">纯牌桌总盈利</div>
              <div
                className={`track-big ${metrics.totalTableProfit >= 0 ? 'val-pos' : 'val-neg'}`}
                data-testid="dash-table-profit"
              >
                {formatMoney(metrics.totalTableProfit, metrics.displayCurrency, { signed: true })}
              </div>
            </div>
            <div>
              <div className="card-note">扣差旅净盈利</div>
              <div
                className={`track-big ${metrics.netProfit >= 0 ? 'val-neutral' : 'val-neg'}`}
                data-testid="dash-net-profit"
              >
                {formatMoney(metrics.netProfit, metrics.displayCurrency, { signed: true })}
              </div>
            </div>
          </div>
          <DualLineChart curve={metrics.curve} />
        </section>

        {/* Dimension 4: Sample Confidence Lamp (placed prominently to protect mindset) */}
        <div
          className={`conf-banner ${overallObservation ? 'observation' : 'reference'}`}
          data-testid="confidence-banner"
        >
          {overallObservation ? (
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          ) : (
            <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          )}
          <div>
            <strong>
              样本置信度：现金{' '}
              {metrics.cash.stage === 'observation'
                ? '观察期'
                : metrics.cash.stage === 'reference'
                  ? '参考期'
                  : '定性期'}
              （{metrics.cash.totalHands.toLocaleString('zh-CN')} 手） · 锦标赛{' '}
              {metrics.mtt.stage === 'observation'
                ? '观察期'
                : metrics.mtt.stage === 'reference'
                  ? '参考期'
                  : '定性期'}
              （{metrics.mtt.sessionsCount} 场）
            </strong>
            <div style={{ marginTop: 2 }}>
              {overallObservation
                ? '样本尚浅，短期结果受运气波动主导，观察期制式已自动灰锁段位标签，仅作行程复盘参考。'
                : '样本已脱离观察期，已解锁行业参考分档；仍建议结合 95% 置信区间与回撤综合判断。'}
            </div>
          </div>
        </div>

        {/* Dimension 1: Unified Effective Hourly Rate */}
        <section className="card">
          <div className="card-head">
            <span className="card-title">1. 统一有效时薪（跨制式共同标尺）</span>
            <span className="card-note">{metrics.displayCurrency} / 小时</span>
          </div>
          <div className="bar-list tnum">
            {[
              {
                label: `现金桌纯时薪（${metrics.cash.totalHours.toFixed(1)}h）`,
                val: metrics.cash.hourlyRate,
                cls: ''
              },
              {
                label: `锦标赛纯时薪（${metrics.mtt.totalHours.toFixed(1)}h）`,
                val: metrics.mtt.hourlyRate,
                cls: 'mtt'
              },
              {
                label: `综合纯牌桌时薪（${metrics.totalHours.toFixed(1)}h）`,
                val: metrics.combinedTableHourly,
                cls: ''
              },
              {
                label: `综合扣差旅真实时薪（${metrics.totalHours.toFixed(1)}h）`,
                val: metrics.combinedNetHourly,
                cls: 'net'
              }
            ].map((row) => {
              const pct = row.val !== null ? Math.min(100, (Math.abs(row.val) / maxAbsHourly) * 100) : 0;
              return (
                <div className="bar-item" key={row.label}>
                  <div className="bar-meta">
                    <span>{row.label}</span>
                    <strong>
                      {row.val !== null
                        ? `${formatMoney(row.val, metrics.displayCurrency, { signed: true })}/h`
                        : '—'}
                    </strong>
                  </div>
                  <div className="bar-track">
                    <div
                      className={`bar-fill ${row.val !== null && row.val < 0 ? 'loss' : row.cls}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Dimension 2: Dual-Track Performance & Tier (NO naive combined score) */}
        <section className="card">
          <div className="card-head">
            <span className="card-title">2. 双轨独立表现与参考段位</span>
          </div>
          <div className="dual-grid tnum">
            {/* Cash Track */}
            <div className="track-box" data-testid="cash-track-box">
              <div className="track-top">
                <span className="track-name">现金桌</span>
                {metrics.cash.sessionsCount === 0 ? (
                  <span className="tier-badge locked">无记录</span>
                ) : metrics.cash.tierLocked ? (
                  <span className="tier-badge locked" data-testid="cash-tier-badge">
                    <Lock size={10} style={{ verticalAlign: -1, marginRight: 2 }} />
                    观察期灰锁
                  </span>
                ) : (
                  <span
                    className={`tier-badge unlocked ${(metrics.cash.bbPer100 ?? 0) < 0 ? 'loss' : ''}`}
                    data-testid="cash-tier-badge"
                  >
                    {metrics.cash.tierLabel}
                  </span>
                )}
              </div>
              <div
                className={`track-big ${
                  metrics.cash.bbPer100 === null
                    ? 'val-neutral'
                    : metrics.cash.bbPer100 >= 0
                      ? 'val-pos'
                      : 'val-neg'
                }`}
                data-testid="cash-bb100-value"
              >
                {metrics.cash.bbPer100 !== null
                  ? `${metrics.cash.bbPer100 >= 0 ? '+' : ''}${metrics.cash.bbPer100.toFixed(1)}`
                  : '—'}
                {metrics.cash.bbPer100 !== null && (
                  <span style={{ fontSize: 12, fontWeight: 600, marginLeft: 3 }}>BB/100</span>
                )}
              </div>
              <div className="track-sub">
                {metrics.cash.ciLow !== null && metrics.cash.ciHigh !== null ? (
                  <>
                    95% 区间 [{metrics.cash.ciLow >= 0 ? '+' : ''}
                    {metrics.cash.ciLow.toFixed(1)}, {metrics.cash.ciHigh >= 0 ? '+' : ''}
                    {metrics.cash.ciHigh.toFixed(1)}]
                    <br />
                    约 {metrics.cash.totalHands.toLocaleString('zh-CN')} 手 · {metrics.cash.sessionsCount} 场
                  </>
                ) : (
                  '暂无现金桌记录'
                )}
              </div>
            </div>

            {/* MTT Track */}
            <div className="track-box" data-testid="mtt-track-box">
              <div className="track-top">
                <span className="track-name">锦标赛</span>
                {metrics.mtt.sessionsCount === 0 ? (
                  <span className="tier-badge locked">无记录</span>
                ) : metrics.mtt.tierLocked ? (
                  <span className="tier-badge locked" data-testid="mtt-tier-badge">
                    <Lock size={10} style={{ verticalAlign: -1, marginRight: 2 }} />
                    观察期灰锁
                  </span>
                ) : (
                  <span
                    className={`tier-badge unlocked ${(metrics.mtt.roi ?? 0) <= 0 ? 'loss' : ''}`}
                    data-testid="mtt-tier-badge"
                  >
                    {metrics.mtt.tierLabel}
                  </span>
                )}
              </div>
              <div
                className={`track-big ${
                  metrics.mtt.roi === null
                    ? 'val-neutral'
                    : metrics.mtt.roi >= 0
                      ? 'val-pos'
                      : 'val-neg'
                }`}
                data-testid="mtt-roi-value"
              >
                {metrics.mtt.roi !== null
                  ? `${metrics.mtt.roi >= 0 ? '+' : ''}${metrics.mtt.roi.toFixed(1)}%`
                  : '—'}
              </div>
              <div className="track-sub">
                {metrics.mtt.sessionsCount > 0 ? (
                  <>
                    进圈率 ITM {metrics.mtt.itmRate?.toFixed(1)}% ({metrics.mtt.itmCount}/{metrics.mtt.sessionsCount})
                    <br />
                    均投 {formatMoney(metrics.mtt.avgBuyIn ?? 0, metrics.displayCurrency)}
                  </>
                ) : (
                  '暂无锦标赛记录'
                )}
              </div>
            </div>
          </div>

          {/* Cash Breakdown by Currency + Big Blind */}
          {metrics.cash.stakeGroups.length > 0 && (
            <>
              <button
                type="button"
                className="text-link-btn"
                style={{ color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 4, alignSelf: 'flex-start' }}
                onClick={() => setShowStakes((v) => !v)}
              >
                按「币种 + 大盲注」拆看现金级别
                {showStakes ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
              {showStakes && (
                <div style={{ borderTop: '1px solid var(--line-subtle)', paddingTop: 6 }} className="tnum">
                  {metrics.cash.stakeGroups.map((g) => (
                    <div className="stab-row" key={g.key}>
                      <span>
                        {g.label}（{g.totalHands.toLocaleString('zh-CN')} 手 · {g.sessionsCount} 场）
                      </span>
                      <strong className={g.bbPer100 >= 0 ? 'val-pos' : 'val-neg'}>
                        {g.bbPer100 >= 0 ? '+' : ''}
                        {g.bbPer100.toFixed(1)} BB/100
                      </strong>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </section>

        {/* Dimension 3: Format-specific Drawdown & Stability */}
        <section className="card">
          <div className="card-head">
            <span className="card-title">3. 分制式回撤与场次稳定性</span>
          </div>
          <div className="tnum">
            <div className="stab-row">
              <span>现金 · 盈利场次占比</span>
              <strong>
                {metrics.cash.winSessionRate !== null
                  ? `${metrics.cash.winSessionRate.toFixed(1)}%（${metrics.cash.winSessionsCount}/${metrics.cash.sessionsCount} 场）`
                  : '—'}
              </strong>
            </div>
            <div className="stab-row">
              <span>现金 · 最大金额 / 大盲回撤</span>
              <strong>
                {metrics.cash.sessionsCount > 0
                  ? `${metrics.cash.maxDrawdownAmount > 0 ? formatMoney(-metrics.cash.maxDrawdownAmount, metrics.displayCurrency, { signed: true }) : '0'} / -${metrics.cash.maxDrawdownBB.toFixed(0)} BB`
                  : '—'}
              </strong>
            </div>
            <div className="stab-row">
              <span>锦标赛 · 最大连续未进圈</span>
              <strong>{metrics.mtt.sessionsCount > 0 ? `${metrics.mtt.maxConsecutiveMisses} 场` : '—'}</strong>
            </div>
            <div className="stab-row">
              <span>锦标赛 · 最大回撤 / 均投倍数</span>
              <strong>
                {metrics.mtt.sessionsCount > 0
                  ? `${metrics.mtt.maxDrawdownAmount > 0 ? formatMoney(-metrics.mtt.maxDrawdownAmount, metrics.displayCurrency, { signed: true }) : '0'}（${(metrics.mtt.maxDrawdownBI ?? 0).toFixed(1)} BI）`
                  : '—'}
              </strong>
            </div>
            <div className="stab-row">
              <span>锦标赛 · 3 倍以上高额回报占比</span>
              <strong>{metrics.mtt.bigHitRate !== null ? `${metrics.mtt.bigHitRate.toFixed(1)}%` : '—'}</strong>
            </div>
          </div>
        </section>

        {/* Optional AI Trip/Global Review Summary */}
        <section className="card" style={{ border: '1px solid rgba(15, 76, 62, 0.16)' }}>
          <div className="card-head">
            <span className="card-title">AI 复盘诊断（可选增强）</span>
            {cachedReview && (
              <span className="card-note tnum">
                {new Date(cachedReview.generatedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </div>

          {reviewIsStale && (
            <div className="notice-banner" style={{ margin: 0 }} data-testid="ai-review-stale-banner">
              <span>账目已更新，当前简报基于旧账生成</span>
              <button type="button" className="text-link-btn" onClick={handleGenerateReview}>
                重新生成
              </button>
            </div>
          )}

          {cachedReview ? (
            <p style={{ fontSize: 13.5, lineHeight: 1.65, color: 'var(--ink-secondary)' }} data-testid="ai-review-content">
              {cachedReview.content}
            </p>
          ) : (
            <p style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.5 }}>
              仅将上方本地代码算好的汇总指标交由国内大模型翻译成大白话诊断简报，绝不让 AI 裸算数。
            </p>
          )}

          {aiError && <div className="field-error-text">{aiError}</div>}

          <div className="inline-row">
            <button
              type="button"
              className="btn-soft"
              disabled={aiLoading}
              onClick={aiSettings?.apiKey.trim() ? handleGenerateReview : onNavigateToAiSettings}
            >
              <Sparkles size={15} strokeWidth={2} />
              {!aiSettings?.apiKey.trim()
                ? '前往配置 API Key 开启'
                : aiLoading
                  ? '正在生成复盘…'
                  : cachedReview
                    ? '重新生成简报'
                    : '生成 AI 复盘简报'}
            </button>
          </div>
        </section>
      </main>
    </>
  );
}
