import {
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Plus,
  RotateCcw,
  Trash2,
  Upload
} from 'lucide-react';
import { useRef, useState } from 'react';
import { formatFx } from '../domain/currencies';
import { parseAndValidateBackupJson } from '../domain/exportImport';
import type {
  AiProviderId,
  AiSettings,
  BackupPayload,
  Expense,
  Session,
  Trip
} from '../domain/types';
import {
  AI_PROVIDER_PRESETS,
  maskApiKey,
  testAiConnection
} from '../services/aiClient';

interface MineSettingsViewProps {
  trips: readonly Trip[];
  sessions: readonly Session[];
  expenses: readonly Expense[];
  aiSettings: AiSettings | null;
  onOpenNewTrip: () => void;
  onOpenEditTrip: (trip: Trip) => void;
  onToggleTripStatus: (tripId: string, nextStatus: 'active' | 'ended') => Promise<void>;
  onDeleteTrip: (tripId: string) => Promise<void>;
  onExportJson: () => Promise<void>;
  onExportCsv: () => void;
  onImportBackup: (payload: BackupPayload, mode: 'overwrite' | 'merge') => Promise<{
    addedTrips: number;
    addedSessions: number;
    addedExpenses: number;
    skippedCount: number;
  }>;
  onSaveAiSettings: (settings: AiSettings) => Promise<void>;
  onClearAiKey: () => Promise<void>;
  fetchImpl?: typeof fetch;
}

export function MineSettingsView({
  trips,
  sessions,
  expenses,
  aiSettings,
  onOpenNewTrip,
  onOpenEditTrip,
  onToggleTripStatus,
  onDeleteTrip,
  onExportJson,
  onExportCsv,
  onImportBackup,
  onSaveAiSettings,
  onClearAiKey,
  fetchImpl
}: MineSettingsViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Trip delete double confirmation
  const [confirmDeleteTrip, setConfirmDeleteTrip] = useState<Trip | null>(null);

  // Backup import modal state
  const [pendingBackup, setPendingBackup] = useState<BackupPayload | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResultMsg, setImportResultMsg] = useState<string | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [importing, setImporting] = useState(false);
  const importingRef = useRef(false);

  // AI settings state (progressive disclosure: custom endpoint collapsed by default)
  const [provider, setProvider] = useState<AiProviderId>(aiSettings?.provider ?? 'deepseek');
  const [keyInput, setKeyInput] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(aiSettings?.provider === 'custom');
  const [customBaseUrl, setCustomBaseUrl] = useState(aiSettings?.customBaseUrl ?? '');
  const [customModel, setCustomModel] = useState(aiSettings?.customModel ?? '');
  const [aiStatusMsg, setAiStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingAi, setTestingAi] = useState(false);

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError(null);
    setImportResultMsg(null);
    setConfirmOverwrite(false);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    const res = parseAndValidateBackupJson(text);
    if (!res.ok) {
      setImportError(res.error);
      return;
    }
    setPendingBackup(res.data);
  };

  const executeImport = async (mode: 'overwrite' | 'merge') => {
    if (!pendingBackup || importingRef.current) return;
    importingRef.current = true;
    setImporting(true);
    try {
      const stats = await onImportBackup(pendingBackup, mode);
      setImportResultMsg(
        mode === 'overwrite'
          ? `已覆盖还原：${stats.addedTrips} 个行程、${stats.addedSessions} 场牌局、${stats.addedExpenses} 笔差旅`
          : `增量合并完成：新增 ${stats.addedTrips + stats.addedSessions + stats.addedExpenses} 条，跳过已存在 ${stats.skippedCount} 条`
      );
      setPendingBackup(null);
      setConfirmOverwrite(false);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '导入失败');
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  };

  const buildCandidateAiSettings = (): AiSettings => ({
    id: 'default',
    provider,
    apiKey: keyInput.trim() || aiSettings?.apiKey || '',
    customBaseUrl: provider === 'custom' ? customBaseUrl.trim() : undefined,
    customModel: provider === 'custom' ? customModel.trim() : undefined
  });

  const handleSaveAndTestAi = async (runTest: boolean) => {
    const candidate = buildCandidateAiSettings();
    if (!candidate.apiKey.trim()) {
      setAiStatusMsg({ ok: false, text: '请先粘贴 API Key' });
      return;
    }
    await onSaveAiSettings(candidate);
    setKeyInput('');
    if (!runTest) {
      setAiStatusMsg({ ok: true, text: 'API Key 已保存在本机（不会随备份导出）' });
      return;
    }
    setTestingAi(true);
    setAiStatusMsg(null);
    try {
      const res = await testAiConnection(candidate, fetchImpl);
      setAiStatusMsg(res.ok ? { ok: true, text: res.message } : { ok: false, text: res.error });
    } finally {
      setTestingAi(false);
    }
  };

  const handleClearKeyClick = async () => {
    await onClearAiKey();
    setKeyInput('');
    setAiStatusMsg({ ok: true, text: '已清空本机保存的 API Key' });
  };

  const selectedPreset = AI_PROVIDER_PRESETS.find((p) => p.id === provider);

  return (
    <>
      <header className="topbar">
        <div className="inline-row" style={{ gap: 10 }}>
          <img
            src={`${import.meta.env.BASE_URL}app-icon.jpg`}
            alt="老杨盈利榜图标"
            width={42}
            height={42}
            style={{
              borderRadius: 12,
              objectFit: 'cover',
              border: '1px solid rgba(20, 28, 25, 0.08)',
              flexShrink: 0
            }}
          />
          <div>
            <h1 className="topbar-title" style={{ lineHeight: 1.15 }}>老杨盈利榜</h1>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>行程管理 · 备份 · AI 助手</div>
          </div>
        </div>
        <button type="button" className="btn-soft" style={{ minHeight: 36 }} onClick={onOpenNewTrip}>
          <Plus size={15} strokeWidth={2.2} />
          新建行程
        </button>
      </header>

      <main className="page-scroll">
        {/* Section 1: Trips Management */}
        <section className="card">
          <div className="card-head">
            <span className="card-title">全部行程与日常分组</span>
            <span className="card-note tnum">{trips.length} 个</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {trips.map((t) => {
              const sCount = sessions.filter((s) => s.tripId === t.id).length;
              const eCount = expenses.filter((e) => e.tripId === t.id).length;
              return (
                <div
                  key={t.id}
                  style={{
                    background: 'var(--bg-canvas)',
                    borderRadius: 'var(--r-inner)',
                    padding: '12px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8
                  }}
                >
                  <div className="sheet-head">
                    <div>
                      <div style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--ink-primary)' }}>
                        {t.name}
                      </div>
                      <div className="tnum" style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                        {t.currency} (1={formatFx(t.fxToCny)} CNY) · {sCount} 场牌局 · {eCount} 笔差旅
                      </div>
                    </div>
                    <span className="tier-badge locked">
                      {t.isDaily ? '常驻' : t.status === 'active' ? '进行中' : '已结束'}
                    </span>
                  </div>
                  {!t.isDaily && (
                    <div className="inline-row" style={{ flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ minHeight: 34, fontSize: 12.5 }}
                        onClick={() => onOpenEditTrip(t)}
                      >
                        编辑 / 改汇率
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ minHeight: 34, fontSize: 12.5 }}
                        onClick={() => onToggleTripStatus(t.id, t.status === 'active' ? 'ended' : 'active')}
                      >
                        {t.status === 'active' ? '标记已结束' : '重新打开'}
                      </button>
                      <button
                        type="button"
                        className="btn-danger"
                        style={{ minHeight: 34, fontSize: 12.5 }}
                        onClick={() => setConfirmDeleteTrip(t)}
                      >
                        <Trash2 size={13} />
                        删除
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Section 2: Local Backup & CSV Export */}
        <section className="card">
          <div className="card-head">
            <span className="card-title">数据备份与账单导出</span>
            <span className="card-note">纯本地离线 · 不含密钥</span>
          </div>
          <div className="inline-row" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="btn-soft" style={{ flex: 1 }} onClick={onExportJson}>
              <Download size={15} strokeWidth={2} />
              导出 JSON 备份
            </button>
            <button type="button" className="btn-secondary" style={{ flex: 1 }} onClick={onExportCsv}>
              <Download size={15} strokeWidth={2} />
              导出 CSV 表格
            </button>
          </div>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={15} strokeWidth={2} />
            导入 JSON 备份恢复 / 合并
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleFileSelected}
            style={{ display: 'none' }}
            data-testid="backup-file-input"
          />

          {importError && <div className="field-error-text" role="alert">{importError}</div>}
          {importResultMsg && (
            <div style={{ fontSize: 13, color: 'var(--profit)', fontWeight: 600 }}>{importResultMsg}</div>
          )}
        </section>

        {/* Section 3: Optional AI Engine Settings (Progressive Disclosure) */}
        <section className="card">
          <div className="card-head">
            <span className="card-title">AI 助手设置（可选）</span>
            <span className="card-note">
              {aiSettings?.apiKey ? `已保存 ${maskApiKey(aiSettings.apiKey)}` : '未配置'}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {AI_PROVIDER_PRESETS.map((p) => (
              <button
                type="button"
                key={p.id}
                className={`provider-card ${provider === p.id ? 'selected' : ''}`}
                onClick={() => setProvider(p.id)}
              >
                <div>
                  <div style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--ink-primary)' }}>{p.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>{p.tagline}</div>
                </div>
                {provider === p.id && <Check size={17} color="var(--accent)" strokeWidth={2.4} />}
              </button>
            ))}
          </div>

          <div className="field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label htmlFor="ai-api-key">API Key（仅存于本机）</label>
              {selectedPreset && (
                <a
                  href={selectedPreset.keyPortalUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: 'var(--accent)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 12 }}
                >
                  获取 Key <ExternalLink size={11} />
                </a>
              )}
            </div>
            <input
              id="ai-api-key"
              type="password"
              placeholder={aiSettings?.apiKey ? `当前已保存 ${maskApiKey(aiSettings.apiKey)}（粘贴新 Key 可替换）` : '粘贴你的 API Key'}
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
            />
          </div>

          {/* Folded Advanced Custom Endpoint */}
          <button
            type="button"
            className="text-link-btn"
            style={{ color: 'var(--ink-secondary)', display: 'inline-flex', alignItems: 'center', gap: 4, alignSelf: 'flex-start' }}
            onClick={() => setShowAdvanced((v) => !v)}
          >
            高级设置（自定义兼容服务商）
            {showAdvanced ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>

          {showAdvanced && (
            <div className="form-grid" style={{ background: 'var(--bg-canvas)', padding: 12, borderRadius: 12 }}>
              <div className="field full">
                <label>
                  <input
                    type="checkbox"
                    checked={provider === 'custom'}
                    onChange={(e) => setProvider(e.target.checked ? 'custom' : 'deepseek')}
                    style={{ width: 'auto', marginRight: 6 }}
                  />
                  启用自定义 OpenAI 兼容端点（需目标端点支持浏览器 CORS）
                </label>
              </div>
              {provider === 'custom' && (
                <>
                  <div className="field full">
                    <label htmlFor="custom-url">接口地址</label>
                    <input
                      id="custom-url"
                      type="url"
                      placeholder="https://example.com/v1"
                      value={customBaseUrl}
                      onChange={(e) => setCustomBaseUrl(e.target.value)}
                    />
                  </div>
                  <div className="field full">
                    <label htmlFor="custom-model">模型名称</label>
                    <input
                      id="custom-model"
                      type="text"
                      placeholder="如：gpt-4o-mini"
                      value={customModel}
                      onChange={(e) => setCustomModel(e.target.value)}
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {aiStatusMsg && (
            <div
              role="status"
              style={{
                fontSize: 12.5,
                fontWeight: 600,
                color: aiStatusMsg.ok ? 'var(--profit)' : 'var(--loss)'
              }}
            >
              {aiStatusMsg.text}
            </div>
          )}

          <div className="inline-row">
            <button
              type="button"
              className="btn-soft"
              style={{ flex: 1 }}
              disabled={testingAi}
              onClick={() => handleSaveAndTestAi(true)}
            >
              {testingAi ? '测试连接中…' : '保存并测试连接'}
            </button>
            {aiSettings?.apiKey && (
              <button type="button" className="btn-secondary" onClick={handleClearKeyClick}>
                <RotateCcw size={14} />
                清空 Key
              </button>
            )}
          </div>
        </section>
      </main>

      {/* Cascade Delete Confirmation Modal */}
      {confirmDeleteTrip && (
        <div className="overlay-backdrop centered" onClick={() => setConfirmDeleteTrip(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="确认删除行程">
            <div className="sheet-title">确认永久删除行程？</div>
            <p style={{ fontSize: 14, color: 'var(--ink-secondary)', lineHeight: 1.55 }}>
              即将永久删除「<strong>{confirmDeleteTrip.name}</strong>」及其关联的{' '}
              <strong>{sessions.filter((s) => s.tripId === confirmDeleteTrip.id).length} 场牌局</strong> 和{' '}
              <strong>{expenses.filter((e) => e.tripId === confirmDeleteTrip.id).length} 笔差旅</strong>，此操作不可恢复。
            </p>
            <div className="inline-row">
              <button type="button" className="btn-secondary" style={{ flex: 1 }} onClick={() => setConfirmDeleteTrip(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn-danger"
                style={{ flex: 1 }}
                onClick={async () => {
                  await onDeleteTrip(confirmDeleteTrip.id);
                  setConfirmDeleteTrip(null);
                }}
              >
                确认永久删除
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Backup Import Strategy Modal */}
      {pendingBackup && (
        <div className="overlay-backdrop centered" onClick={() => { setPendingBackup(null); setConfirmOverwrite(false); }}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="选择导入方式">
            <div className="sheet-title">备份文件校验通过</div>
            <p className="tnum" style={{ fontSize: 13.5, color: 'var(--ink-secondary)' }}>
              备份包含 {pendingBackup.trips.length} 个行程、{pendingBackup.sessions.length} 场牌局、
              {pendingBackup.expenses.length} 笔差旅。请选择导入方式：
            </p>

            {confirmOverwrite ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="notice-banner" style={{ margin: 0 }}>
                  <span>
                    不可逆警告：覆盖模式将清空本机现有的 {sessions.length} 场牌局与 {expenses.length} 笔差旅，并替换为备份中的记录！
                  </span>
                </div>
                <div className="inline-row">
                  <button type="button" className="btn-secondary" style={{ flex: 1 }} onClick={() => setConfirmOverwrite(false)}>
                    返回
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    style={{ flex: 1 }}
                    disabled={importing}
                    onClick={() => executeImport('overwrite')}
                  >
                    确认覆盖全部数据
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <button
                  type="button"
                  className="provider-card"
                  disabled={importing}
                  onClick={() => executeImport('merge')}
                >
                  <div>
                    <div style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--ink-primary)' }}>
                      增量追加合并（推荐）
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                      仅追加本机不存在的新记录 ID，自动跳过重复项与内置日常分组
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  className="provider-card"
                  disabled={importing}
                  onClick={() => setConfirmOverwrite(true)}
                >
                  <div>
                    <div style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--loss)' }}>
                      覆盖当前全部数据
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                      清空本机既有账本并以备份文件完整还原（需二次确认）
                    </div>
                  </div>
                </button>
                <button type="button" className="btn-secondary" onClick={() => setPendingBackup(null)}>
                  取消
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
