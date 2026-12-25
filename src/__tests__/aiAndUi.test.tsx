import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { App } from '../App';
import { PokerLedgerDB } from '../db/database';
import { maskApiKey } from '../services/aiClient';

let uiDb: PokerLedgerDB;

beforeEach(() => {
  uiDb = new PokerLedgerDB(`ui_db_${Date.now()}_${Math.random().toString(36).slice(2)}`);
});

afterEach(async () => {
  await uiDb.delete();
});

function mockOpenAiFetch(content: string, delayMs = 0): typeof fetch {
  return vi.fn(async () => {
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    return new Response(
      JSON.stringify({
        id: 'chatcmpl_test',
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: 'deepseek-chat',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content },
            finish_reason: 'stop'
          }
        ]
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;
}

describe('UI E2E, AI Copilot & Design Compliance: FLOW-01~07, RISK-03, DESIGN-01~02', () => {
  it('FLOW-01~03 UI: currency toggle, overnight cash log, MTT Add-on + Re-entry & expense isolation', async () => {
    const user = userEvent.setup();
    render(<App database={uiDb} seedDemo={true} />);

    // Demo Macau trip loads cleanly
    await waitFor(() => expect(screen.getByTestId('hero-net-profit')).toBeInTheDocument());
    expect(screen.getByTestId('currency-toggle-btn')).toHaveTextContent('HKD');
    const hkdNetText = screen.getByTestId('hero-net-profit').textContent;

    // Toggle HKD -> CNY
    await user.click(screen.getByTestId('currency-toggle-btn'));
    expect(screen.getByTestId('currency-toggle-btn')).toHaveTextContent('CNY');
    expect(screen.getByTestId('hero-net-profit').textContent).not.toBe(hkdNetText);
    await user.click(screen.getByTestId('currency-toggle-btn')); // back to HKD

    // Open Log Drawer: defaults to Voice/AI tab FIRST, then switch to Cash tab for manual form
    await user.click(screen.getByTestId('open-log-drawer-btn'));
    const dialog = screen.getByRole('dialog', { name: '离桌快速记账' });
    expect(within(dialog).getByRole('tab', { name: '语音记账' })).toHaveAttribute('aria-selected', 'true');
    await user.click(within(dialog).getByRole('tab', { name: '现金桌' }));
    await user.click(within(dialog).getByRole('button', { name: /起止换算/ }));
    await user.clear(within(dialog).getByLabelText('开始时间'));
    await user.type(within(dialog).getByLabelText('开始时间'), '22:00');
    await user.clear(within(dialog).getByLabelText('结束时间'));
    await user.type(within(dialog).getByLabelText('结束时间'), '03:30');
    await user.click(within(dialog).getByRole('button', { name: '填入时长' }));
    expect(within(dialog).getByLabelText(/时长/)).toHaveValue(5.5);
    expect(within(dialog).getByLabelText('每小时手数')).toHaveValue(25);

    await user.type(within(dialog).getByLabelText(/带上桌/), '20000');
    await user.type(within(dialog).getByLabelText(/带下桌/), '29500');
    await user.click(within(dialog).getByRole('button', { name: '确认入账' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '离桌快速记账' })).not.toBeInTheDocument());

    // Open Log Drawer for MTT: unit 5000, manual total 6000 (Add-on), then click "+1 次重买" -> 11000
    await user.click(screen.getByTestId('open-log-drawer-btn'));
    const mttDialog = screen.getByRole('dialog', { name: '离桌快速记账' });
    await user.click(within(mttDialog).getByRole('tab', { name: '锦标赛' }));
    expect(within(mttDialog).getByLabelText('每小时手数')).toHaveValue(25);
    await user.type(within(mttDialog).getByLabelText(/单次买入/), '5000');
    const totalInput = within(mttDialog).getByLabelText(/总投入/);
    await user.clear(totalInput);
    await user.type(totalInput, '6000');
    await user.click(within(mttDialog).getByRole('button', { name: /1 次重买/ }));
    expect(totalInput).toHaveValue(11000);

    const payoutInput = within(mttDialog).getByLabelText(/奖金 Cash Out/);
    await user.clear(payoutInput);
    await user.type(payoutInput, '22000');
    await user.click(within(mttDialog).getByRole('button', { name: '确认入账' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '离桌快速记账' })).not.toBeInTheDocument());
    expect(await uiDb.sessions.count()).toBe(7); // 5 demo + 2 new
  });

  it('FLOW-07 & RISK-03: AI key masking, draft missing-field lock, CORS/failure fallback, batch confirm & stale review alert', async () => {
    const user = userEvent.setup();

    // 1. Test missing-field draft disables confirm button & CORS error keeps input
    const incompleteJson = JSON.stringify({
      records: [
        {
          kind: 'cash',
          date: '2026-12-23',
          durationHours: null, // missing!
          bigBlind: null, // missing!
          buyIn: 20000,
          cashOut: 32000,
          currency: 'HKD',
          venue: '永利'
        },
        {
          kind: 'expense',
          date: '2026-12-23',
          category: 'hotel',
          amount: 1500,
          currency: 'CNY',
          note: '酒店'
        }
      ]
    });

    const mockFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const bodyStr = String(init?.body ?? '');
      if (bodyStr.includes('回复 OK')) {
        return new Response(
          JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'OK' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (bodyStr.includes('触发CORS')) {
        throw new TypeError('Failed to fetch');
      }
      if (bodyStr.includes('复盘教练')) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: '本趟现金桌表现稳健，但样本处于观察期，切勿把短期波动当实力。' } }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { role: 'assistant', content: incompleteJson } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    render(<App database={uiDb} seedDemo={true} fetchImpl={mockFetch} />);
    await waitFor(() => expect(screen.getByTestId('hero-net-profit')).toBeInTheDocument());

    // Go to Mine -> Settings: progressive disclosure (Base URL NOT exposed by default!)
    await user.click(screen.getByRole('button', { name: '我的' }));
    expect(screen.queryByLabelText('接口地址')).not.toBeInTheDocument();

    const keyVal = 'sk-deepseek-1234567890abcd';
    await user.type(screen.getByLabelText(/API Key/), keyVal);
    await user.click(screen.getByRole('button', { name: '保存并测试连接' }));
    await waitFor(() => expect(screen.getByText(/连接成功/)).toBeInTheDocument());
    expect(screen.getByText(new RegExp(maskApiKey(keyVal)))).toBeInTheDocument();

    // Open AI natural language drawer (default first tab!) -> test CORS error preserves text and shows fallback button
    await user.click(screen.getByTestId('open-log-drawer-btn'));
    const dlg = screen.getByRole('dialog', { name: '离桌快速记账' });
    expect(within(dlg).getByRole('tab', { name: '语音记账' })).toHaveAttribute('aria-selected', 'true');
    const textarea = within(dlg).getByLabelText(/语音转文字/);
    await user.type(textarea, '触发CORS测试句子');
    await user.click(within(dlg).getByRole('button', { name: '智能拆解成确认卡' }));
    await waitFor(() => expect(within(dlg).getByRole('alert')).toHaveTextContent(/CORS/));
    expect(textarea).toHaveValue('触发CORS测试句子');
    expect(within(dlg).getByRole('button', { name: '转为手点录入' })).toBeInTheDocument();

    // Now test incomplete draft -> confirm button MUST be disabled until fields filled
    await user.clear(textarea);
    await user.type(textarea, '昨天在永利带2万下3万2，人民币酒店1500');
    await user.click(within(dlg).getByRole('button', { name: '智能拆解成确认卡' }));
    await waitFor(() => expect(within(dlg).getByText(/拆解草稿（共 2 条/)).toBeInTheDocument());

    const confirmBtn = within(dlg).getByRole('button', { name: /确认入账（2 条）/ });
    expect(confirmBtn).toBeDisabled();
    expect(within(dlg).getByText(/待补项/)).toBeInTheDocument();

    // Fill missing durationHours and bigBlind in draft card
    const numInputs = within(dlg).getAllByRole('spinbutton');
    // Draft 1 inputs order: fxToCny(0), durationHours(1), bigBlind(2), buyIn(3), cashOut(4)
    await user.type(numInputs[1]!, '6');
    await user.type(numInputs[2]!, '100');
    expect(confirmBtn).toBeEnabled();

    // Rapid double click -> atomic commit only writes 1 batch (idempotent!)
    const sessionsBefore = await uiDb.sessions.count();
    await user.dblClick(confirmBtn);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '离桌快速记账' })).not.toBeInTheDocument());
    expect(await uiDb.sessions.count()).toBe(sessionsBefore + 1);

    // Go to Skill Dashboard -> check Observation Lock + generate AI review -> add expense -> stale banner appears!
    await user.click(screen.getByRole('button', { name: '水平' }));
    expect(screen.getByTestId('cash-tier-badge')).toHaveTextContent('观察期灰锁');
    expect(screen.getByTestId('mtt-tier-badge')).toHaveTextContent('观察期灰锁');
    expect(screen.queryByText(/综合评分|战力分/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '生成 AI 复盘简报' }));
    await waitFor(() => expect(screen.getByTestId('ai-review-content')).toHaveTextContent(/样本处于观察期/));
    expect(screen.queryByTestId('ai-review-stale-banner')).not.toBeInTheDocument();

    // Add a new expense -> cached AI review must flag stale
    await user.click(screen.getByTestId('open-log-drawer-btn'));
    const expDlg = screen.getByRole('dialog', { name: '离桌快速记账' });
    await user.click(within(expDlg).getByRole('tab', { name: '差旅' }));
    await user.type(within(expDlg).getByLabelText(/金额/), '300');
    await user.click(within(expDlg).getByRole('button', { name: '确认入账' }));
    await waitFor(() => expect(screen.getByTestId('ai-review-stale-banner')).toBeInTheDocument());
  });

  it('DESIGN-01 & DESIGN-02 & SMOKE-01 static audit: single-source tokens, zero Google Fonts, zero emoji icons', () => {
    const mainTsx = readFileSync(resolve(process.cwd(), 'src/main.tsx'), 'utf-8');
    expect(mainTsx).toContain('../output/tokens.css');

    const indexHtml = readFileSync(resolve(process.cwd(), 'index.html'), 'utf-8');
    expect(indexHtml).not.toContain('fonts.googleapis.com');

    const files = [
      'src/App.tsx',
      'src/components/TripHomeView.tsx',
      'src/components/LogDrawer.tsx',
      'src/components/SkillDashboardView.tsx',
      'src/components/MineSettingsView.tsx'
    ];
    for (const f of files) {
      const content = readFileSync(resolve(process.cwd(), f), 'utf-8');
      expect(content).not.toMatch(/[🚀✨🔥💡🎉👍💰🏆]/);
    }
    expect(mockOpenAiFetch('ok')).toBeDefined();
  });

  it('AUDIT-REG-1,2,4: same-frame double submit guard, ended trip fallback to daily, and custom MOP currency switcher', async () => {
    const user = userEvent.setup();
    render(<App database={uiDb} seedDemo={true} />);
    await waitFor(() => expect(screen.getByTestId('hero-net-profit')).toBeInTheDocument());

    // 1. Same-frame synchronous double submit on cash form -> must write ONLY 1 session
    await user.click(screen.getByTestId('open-log-drawer-btn'));
    const cashDlg = screen.getByRole('dialog', { name: '离桌快速记账' });
    await user.click(within(cashDlg).getByRole('tab', { name: '现金桌' }));
    await user.type(within(cashDlg).getByLabelText(/带上桌/), '10000');
    await user.type(within(cashDlg).getByLabelText(/带下桌/), '12000');
    const form = cashDlg.querySelector('form')!;
    const beforeCount = await uiDb.sessions.count();
    fireEvent.submit(form);
    fireEvent.submit(form); // synchronous second submit in same tick
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '离桌快速记账' })).not.toBeInTheDocument());
    expect(await uiDb.sessions.count()).toBe(beforeCount + 1);

    // 2. End current active Macau trip -> LogDrawer defaultTrip must fallback to 日常 (trip_daily)
    await user.click(screen.getByRole('button', { name: '我的' }));
    await user.click(screen.getByRole('button', { name: '标记已结束' }));
    await waitFor(() => expect(screen.getByText('已结束')).toBeInTheDocument());

    await user.click(screen.getByTestId('open-log-drawer-btn'));
    const fallbackDlg = screen.getByRole('dialog', { name: '离桌快速记账' });
    expect(within(fallbackDlg).getByText(/记一笔 · 日常/)).toBeInTheDocument();
    await user.click(within(fallbackDlg).getByRole('button', { name: '关闭' }));

    // 4. Create custom MOP trip -> override currency select displays MOP, switches to HKD, and switches back to MOP
    await user.click(screen.getByRole('button', { name: '新建行程' }));
    const tripDlg = screen.getByRole('dialog', { name: '新建行程' });
    await user.type(within(tripDlg).getByLabelText('行程名称'), '澳门帕塔卡测试');
    await user.click(within(tripDlg).getByRole('button', { name: '自定义币种' }));
    await user.type(within(tripDlg).getByPlaceholderText(/MOP/), 'MOP');
    await user.type(within(tripDlg).getByLabelText(/锁定汇率/), '0.901200');
    await user.click(within(tripDlg).getByRole('button', { name: '创建并设为当前行程' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '新建行程' })).not.toBeInTheDocument());

    await user.click(screen.getByTestId('open-log-drawer-btn'));
    const mopDlg = screen.getByRole('dialog', { name: '离桌快速记账' });
    await user.click(within(mopDlg).getByRole('tab', { name: '现金桌' }));
    await user.click(within(mopDlg).getByRole('button', { name: /币种 MOP/ }));
    const currSelect = within(mopDlg).getByLabelText('单笔币种') as HTMLSelectElement;
    expect(currSelect.value).toBe('MOP');
    await user.selectOptions(currSelect, 'HKD');
    expect(currSelect.value).toBe('HKD');
    await user.selectOptions(currSelect, 'MOP');
    expect(currSelect.value).toBe('MOP');
  });

  it('VOICE-FIRST: opens Voice/AI tab by default and supports offline spoken parsing without API Key', async () => {
    const user = userEvent.setup();
    render(<App database={uiDb} seedDemo={true} />);
    await waitFor(() => expect(screen.getByTestId('home-voice-quick-btn')).toBeInTheDocument());

    await user.click(screen.getByTestId('home-voice-quick-btn'));
    const dlg = screen.getByRole('dialog', { name: '离桌快速记账' });
    expect(within(dlg).getByRole('tab', { name: '语音记账' })).toHaveAttribute('aria-selected', 'true');
    expect(within(dlg).getByTestId('voice-mic-btn')).toBeInTheDocument();

    const textarea = within(dlg).getByLabelText(/语音转文字/);
    await user.type(textarea, '永利 50/100 打了6小时，带2万下3万5，酒店1500');
    await user.click(within(dlg).getByRole('button', { name: '智能拆解成确认卡' }));

    await waitFor(() => expect(within(dlg).getByText(/拆解草稿（共 2 条/)).toBeInTheDocument());
    const confirmBtn = within(dlg).getByRole('button', { name: /确认入账（2 条）/ });
    expect(confirmBtn).toBeEnabled();
    await user.click(confirmBtn);

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '离桌快速记账' })).not.toBeInTheDocument());
    expect(await uiDb.sessions.count()).toBe(6); // 5 demo + 1 cash
    expect(await uiDb.expenses.count()).toBe(3); // 2 demo + 1 hotel
  });
});
