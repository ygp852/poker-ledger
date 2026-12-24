import { BookOpen, LineChart, Plus, User } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  addCashSession,
  addExpense,
  addMttSession,
  batchCommitRecords,
  clearDemoData,
  createTrip,
  db,
  deleteExpense,
  deleteSession,
  deleteTripCascade,
  dismissBackupReminder,
  ensureInitialized,
  importBackupPayload,
  markBackupExported,
  removePresetItem,
  resolveDefaultTripId,
  restoreExpense,
  restoreSession,
  setTripStatus,
  shouldShowBackupReminder,
  updateExpense,
  updateSession,
  updateTrip,
  type PokerLedgerDB
} from './db/database';
import { buildBackupJson, buildUnifiedCsv } from './domain/exportImport';
import { todayIsoDate } from './domain/currencies';
import {
  DAILY_TRIP_ID,
  type AiReviewCache,
  type AiSettings,
  type BackupPayload,
  type Expense,
  type PresetMemory,
  type Session,
  type Trip
} from './domain/types';
import { LogDrawer } from './components/LogDrawer';
import { MineSettingsView } from './components/MineSettingsView';
import { RecordEditModal } from './components/RecordEditModal';
import { SkillDashboardView } from './components/SkillDashboardView';
import { TripFormModal } from './components/TripFormModal';
import { TripHomeView } from './components/TripHomeView';

type MainTab = 'trip' | 'skill' | 'mine';

interface ToastState {
  message: string;
  undoAction?: () => Promise<void>;
}

interface AppProps {
  database?: PokerLedgerDB;
  seedDemo?: boolean;
  fetchImpl?: typeof fetch;
}

function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function App({ database = db, seedDemo = true, fetchImpl }: AppProps) {
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<MainTab>('trip');

  const [trips, setTrips] = useState<Trip[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [presets, setPresets] = useState<PresetMemory[]>([]);
  const [aiSettings, setAiSettings] = useState<AiSettings | null>(null);
  const [aiReviews, setAiReviews] = useState<AiReviewCache[]>([]);
  const [currentTripId, setCurrentTripId] = useState<string>(DAILY_TRIP_ID);
  const [defaultLogTripId, setDefaultLogTripId] = useState<string>(DAILY_TRIP_ID);
  const [hasDemo, setHasDemo] = useState(false);
  const [showBackupReminder, setShowBackupReminder] = useState(false);

  const [logDrawerOpen, setLogDrawerOpen] = useState(false);
  const [tripModalState, setTripModalState] = useState<{ open: boolean; mode: 'create' | 'edit'; trip?: Trip }>({
    open: false,
    mode: 'create'
  });
  const [editTarget, setEditTarget] = useState<{ session?: Session; expense?: Expense } | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = useCallback((message: string, undoAction?: () => Promise<void>) => {
    setToast({ message, undoAction });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const reloadAll = useCallback(
    async (overrideTripId?: string) => {
      const [tList, sList, eList, pList, aiSet, aiRev, demoMeta, remind, resolvedDefaultId] = await Promise.all([
        database.trips.toArray(),
        database.sessions.toArray(),
        database.expenses.toArray(),
        database.presets.toArray(),
        database.aiSettings.get('default'),
        database.aiReviews.toArray(),
        database.meta.get('hasDemo'),
        shouldShowBackupReminder(database),
        resolveDefaultTripId(database)
      ]);

      // Sort trips: active non-daily newest first, ended non-daily next, daily last
      tList.sort((a, b) => {
        if (a.isDaily !== b.isDaily) return a.isDaily ? 1 : -1;
        if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
        return b.createdAt - a.createdAt;
      });

      setTrips(tList);
      setSessions(sList);
      setExpenses(eList);
      setPresets(pList);
      setAiSettings(aiSet ?? null);
      setAiReviews(aiRev);
      setHasDemo(demoMeta?.value === '1');
      setShowBackupReminder(remind);
      setDefaultLogTripId(resolvedDefaultId);

      if (overrideTripId) {
        setCurrentTripId(overrideTripId);
      } else {
        setCurrentTripId((prev) => {
          if (tList.some((t) => t.id === prev)) return prev;
          return resolvedDefaultId;
        });
      }
    },
    [database]
  );

  useEffect(() => {
    let mounted = true;
    (async () => {
      const init = await ensureInitialized(database, { seedDemo });
      if (!mounted) return;
      await reloadAll(init.defaultTripId);
      if (mounted) setReady(true);
    })();
    return () => {
      mounted = false;
    };
  }, [database, seedDemo, reloadAll]);

  const currentTrip = useMemo(
    () => trips.find((t) => t.id === currentTripId) ?? trips[0],
    [trips, currentTripId]
  );

  const defaultLogTrip = useMemo(
    () => trips.find((t) => t.id === defaultLogTripId) ?? currentTrip,
    [trips, defaultLogTripId, currentTrip]
  );

  const handleExportJson = async () => {
    const json = buildBackupJson(trips, sessions, expenses, presets);
    downloadTextFile(`poker-ledger-backup-${todayIsoDate()}.json`, json, 'application/json;charset=utf-8');
    await markBackupExported(database);
    await reloadAll();
    showToast('JSON 备份已导出（不含 API Key）');
  };

  const handleExportCsv = () => {
    const csv = buildUnifiedCsv(trips, sessions, expenses);
    downloadTextFile(`poker-ledger-明细-${todayIsoDate()}.csv`, csv, 'text/csv;charset=utf-8');
    showToast('CSV 账单已导出（支持 Excel 中文打开）');
  };

  if (!ready || !currentTrip) {
    return (
      <div className="app-shell" style={{ alignItems: 'center', justifyContent: 'center', padding: 32 }}>
        <span style={{ fontSize: 14, color: 'var(--ink-secondary)' }}>正在打开本地账本…</span>
      </div>
    );
  }

  return (
    <div className="app-shell">
      {tab === 'trip' && (
        <TripHomeView
          trips={trips}
          currentTrip={currentTrip}
          sessions={sessions}
          expenses={expenses}
          hasDemo={hasDemo}
          showBackupReminder={showBackupReminder}
          onSelectTrip={(id) => setCurrentTripId(id)}
          onOpenNewTrip={() => setTripModalState({ open: true, mode: 'create' })}
          onOpenEditTrip={(trip) => setTripModalState({ open: true, mode: 'edit', trip })}
          onClearDemo={async () => {
            await clearDemoData(database);
            await reloadAll(DAILY_TRIP_ID);
            showToast('已清空示例行程，现在可以记真账了');
          }}
          onQuickExportJson={handleExportJson}
          onDismissBackupReminder={async () => {
            await dismissBackupReminder(database);
            setShowBackupReminder(false);
          }}
          onSelectSession={(session) => setEditTarget({ session })}
          onSelectExpense={(expense) => setEditTarget({ expense })}
          onOpenLogDrawer={() => setLogDrawerOpen(true)}
        />
      )}

      {tab === 'skill' && (
        <SkillDashboardView
          trips={trips}
          sessions={sessions}
          expenses={expenses}
          aiSettings={aiSettings}
          aiReviews={aiReviews}
          onSaveAiReview={async (cache) => {
            await database.aiReviews.put(cache);
            await reloadAll();
            showToast('AI 复盘简报已更新并缓存到本地');
          }}
          onNavigateToAiSettings={() => setTab('mine')}
          fetchImpl={fetchImpl}
        />
      )}

      {tab === 'mine' && (
        <MineSettingsView
          trips={trips}
          sessions={sessions}
          expenses={expenses}
          aiSettings={aiSettings}
          onOpenNewTrip={() => setTripModalState({ open: true, mode: 'create' })}
          onOpenEditTrip={(trip) => setTripModalState({ open: true, mode: 'edit', trip })}
          onToggleTripStatus={async (id, nextStatus) => {
            await setTripStatus(id, nextStatus, database);
            const nextDefault = await resolveDefaultTripId(database);
            await reloadAll(nextDefault);
            showToast(nextStatus === 'ended' ? '行程已标记结束' : '行程已重新打开');
          }}
          onDeleteTrip={async (id) => {
            const res = await deleteTripCascade(id, database);
            await reloadAll(res.fallbackTripId);
            showToast(`已删除行程及 ${res.deletedSessions + res.deletedExpenses} 条关联记录`);
          }}
          onExportJson={handleExportJson}
          onExportCsv={handleExportCsv}
          onImportBackup={async (payload: BackupPayload, mode) => {
            const stats = await importBackupPayload(payload, mode, database);
            const nextDefault = await resolveDefaultTripId(database);
            await reloadAll(mode === 'overwrite' ? nextDefault : undefined);
            return stats;
          }}
          onSaveAiSettings={async (settings) => {
            await database.aiSettings.put(settings);
            await reloadAll();
          }}
          onClearAiKey={async () => {
            await database.aiSettings.delete('default');
            await reloadAll();
          }}
          fetchImpl={fetchImpl}
        />
      )}

      {/* Floating Bottom Dock: 3 Primary Tabs + Single Solid Primary CTA */}
      <nav className="bottom-dock" aria-label="主导航">
        <button
          type="button"
          className={`nav-tab ${tab === 'trip' ? 'active' : ''}`}
          onClick={() => setTab('trip')}
        >
          <BookOpen size={20} strokeWidth={tab === 'trip' ? 2.1 : 1.7} />
          <span>行程</span>
        </button>
        <button
          type="button"
          className={`nav-tab ${tab === 'skill' ? 'active' : ''}`}
          onClick={() => setTab('skill')}
        >
          <LineChart size={20} strokeWidth={tab === 'skill' ? 2.1 : 1.7} />
          <span>水平</span>
        </button>
        <button
          type="button"
          className={`nav-tab ${tab === 'mine' ? 'active' : ''}`}
          onClick={() => setTab('mine')}
        >
          <User size={20} strokeWidth={tab === 'mine' ? 2.1 : 1.7} />
          <span>我的</span>
        </button>
        <button
          type="button"
          className="cta-log"
          onClick={() => setLogDrawerOpen(true)}
          data-testid="open-log-drawer-btn"
        >
          <Plus size={17} strokeWidth={2.4} />
          <span>记一笔</span>
        </button>
      </nav>

      {/* P02: Quick Log Drawer */}
      {logDrawerOpen && defaultLogTrip && (
        <LogDrawer
          trips={trips}
          defaultTrip={defaultLogTrip}
          presets={presets}
          aiSettings={aiSettings}
          onClose={() => setLogDrawerOpen(false)}
          onRemovePreset={async (key, val) => {
            await removePresetItem(key, val, database);
            await reloadAll();
          }}
          onAddCash={async (input) => {
            await addCashSession(input, database);
            await reloadAll(input.tripId);
            showToast('现金桌已入账');
          }}
          onAddMtt={async (input) => {
            await addMttSession(input, database);
            await reloadAll(input.tripId);
            showToast('锦标赛已入账');
          }}
          onAddExpense={async (input) => {
            await addExpense(input, database);
            await reloadAll(input.tripId);
            showToast('差旅支出已入账');
          }}
          onBatchCommitAi={async (sList, eList) => {
            await batchCommitRecords(sList, eList, database);
            await reloadAll();
            showToast(`已确认入账 ${sList.length + eList.length} 条记录`);
          }}
          onNavigateToAiSettings={() => {
            setLogDrawerOpen(false);
            setTab('mine');
          }}
          fetchImpl={fetchImpl}
        />
      )}

      {/* P05: Create / Edit Trip Modal */}
      {tripModalState.open && (
        <TripFormModal
          mode={tripModalState.mode}
          initialTrip={tripModalState.trip}
          onClose={() => setTripModalState({ open: false, mode: 'create' })}
          onSaveCreate={async (params) => {
            const created = await createTrip(params, database);
            await reloadAll(created.id);
            showToast(`已创建行程：${created.name}`);
          }}
          onSaveEdit={async (id, params) => {
            await updateTrip(id, params, database);
            await reloadAll(id);
            showToast('行程修改已保存');
          }}
        />
      )}

      {/* P06: Edit / Reassign / Delete Record Modal */}
      {editTarget && (
        <RecordEditModal
          trips={trips}
          session={editTarget.session}
          expense={editTarget.expense}
          onClose={() => setEditTarget(null)}
          onSaveSession={async (updated) => {
            await updateSession(updated, database);
            await reloadAll();
            showToast('牌局修改已保存');
          }}
          onSaveExpense={async (updated) => {
            await updateExpense(updated, database);
            await reloadAll();
            showToast('差旅修改已保存');
          }}
          onDeleteSession={async (id) => {
            const removed = await deleteSession(id, database);
            await reloadAll();
            if (removed) {
              showToast('已删除牌局记录', async () => {
                await restoreSession(removed, database);
                await reloadAll();
              });
            }
          }}
          onDeleteExpense={async (id) => {
            const removed = await deleteExpense(id, database);
            await reloadAll();
            if (removed) {
              showToast('已删除差旅记录', async () => {
                await restoreExpense(removed, database);
                await reloadAll();
              });
            }
          }}
        />
      )}

      {/* Toast with optional Undo */}
      {toast && (
        <div className="toast-bar" role="status">
          <span>{toast.message}</span>
          {toast.undoAction && (
            <button
              type="button"
              className="toast-undo-btn"
              onClick={async () => {
                const fn = toast.undoAction;
                setToast(null);
                if (fn) await fn();
              }}
            >
              撤销
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default App;
