# TDD 验收结果 · 扑克行程账本（poker-ledger）

> 对应契约：`output/tests/TDD验收契约.md`
> 完整测试与构建日志：`output/tests/visual/verify-run.log`
> 上线前独立复核：已完成零记忆只读子 Agent 复核（抓出 4 处实锤 P1 真 Bug：同帧双击并发写重、结束默认行程后 UI 未回落、AI 复盘指纹漏字段、自定义币种下拉缺项；已全部 8D 全仓修复并固化 4 个回归测试，复跑 14/14 全绿）。

| 验收 ID | 分级 | 状态 | 对应 Commit | 实际验证动作与真实证据 |
|---|---|---|---|---|
| `SMOKE-01` | L1 | `pass` | `23332dd` | `npm run typecheck && npm run build` 退出码 0，0 TS 错误，`dist/` 生成 `manifest.webmanifest`、`sw.js`、`workbox-*.js`，`grep fonts.googleapis.com dist/` 为 0（见 `verify-run.log`） |
| `SMOKE-02` | L1 | `pass` | `23332dd` | `npx vite preview --host 0.0.0.0 --port 4173`（PID `939266`）环回 `curl --noproxy '*' http://127.0.0.1:4173/` 返回 `HTTP/1.1 200 OK`；`dbAndBackup.test.ts` 实测空库自动建 `trip_daily` 与 5+2 条澳门示例数据并支持一键清空 |
| `FLOW-01` | L1 | `pass` | `23332dd` | `dbAndBackup.test.ts` + `aiAndUi.test.tsx` 实测新建澳门 `HKD` 行程（汇率 `0.9285`）持久化、首页双账主卡切换 `HKD ↔ CNY` 准确重算、内置 `trip_daily` 不可删 |
| `FLOW-02` | L1 | `pass` | `23332dd` | `domain.test.ts` + `dbAndBackup.test.ts` + `aiAndUi.test.tsx` 实测跨午夜 `22:00→03:30` 自动算 `5.5h`、`165` 手、`+57.6 BB/100`、LRU 快捷标签上限 8 个且可单点移除、刷新持久化回读一致 |
| `FLOW-03` | L1 | `pass` | `23332dd` | `dbAndBackup.test.ts` + `aiAndUi.test.tsx` 实测锦标赛手改含 Add-on 总投入 `6,000` 后点 `+1 次重买` 叠加为 `11,000`、`ROI +100%`；新增差旅 `1,450` 后现金 `BB/100`、锦标赛 `ROI` 与纯时薪 100% 未受污染 |
| `FLOW-04` | L1 | `pass` | `23332dd` | `domain.test.ts` 实测跨币种总账与四维面板：`HKD 100` 与 `PHP 100` 独立分组不混算、`2.5 BB/100` 准确落入 `[0, 3)` 无空洞、95% CI（`SD=90`）精准、观察期灰锁与参考期/定性期解锁、时间顺序回撤与连败未进圈准确 |
| `FLOW-05` | L1 | `pass` | `23332dd` | `dbAndBackup.test.ts` 实测 JSON 含 `schemaVersion: 1` 且零包含 Key、CSV 带 UTF-8 BOM `\uFEFF` 与三类行、覆盖导入 100% 还原、增量合并精确新增 1 条并跳过重复项且 `trip_daily` 保持唯一 |
| `FLOW-06` | L2 | `pass` | `23332dd` | `dbAndBackup.test.ts` + `aiAndUi.test.tsx`（含独立复核回归 `AUDIT-REG-2/4`）实测多行程并行、结束/重开、改挂日常记录补齐目标行程汇率快照、改汇率二选一仅重算 `followsTripFx=true`、级联删除与结束行程后默认挂载自动回落、自定义 `MOP` 币种切换正常 |
| `FLOW-07` | L2 | `pass` | `23332dd` | `aiAndUi.test.tsx` + `domain.test.ts`（含独立复核回归 `AUDIT-REG-3`）实测设置页 Key 掩码仅显前后 4 位、一句话拆解显式优先于默认、确认后事务入账、复盘缓存且改账（含改大盲/速率/等盈亏总投入）即弹出过期轻提示 |
| `RISK-01` | L2 | `pass` | `23332dd` | `domain.test.ts` 实测非法值（时长 0/25、带入 ≤0、大盲 0、速率 4/81）均被 Zod 拒绝；`0.1h × 5` 估算手数强制 `1` 不除零；空库与纯差旅视图返回 `null`/展示 `—`，0 `NaN`/`Infinity` |
| `RISK-02` | L2 | `pass` | `23332dd` | `domain.test.ts` 实测越南盾 `0.000285` 与韩元 `0.005250` 6 位小数无截断、折算误差 `< 0.1%`；改行程汇率选「仅管后续」后旧跨币种 `USD` 记录在 `HKD` 与 `CNY` 两个视角下 100% 不变 |
| `RISK-03` | L2 | `pass` | `23332dd` | `aiAndUi.test.tsx`（含独立复核回归 `AUDIT-REG-1`）实测残缺 AI 草稿禁用确认并标红、CORS/断网保留原话并给转手点按钮、同帧同步双提交 `fireEvent.submit` 由 `useRef` 锁拦截仅写入 1 条 |
| `RISK-04` | L2 | `pass` | `23332dd` | `dbAndBackup.test.ts` 实测损坏 JSON 与孤立外键整包拒绝且现有数据 100% 不变；API Key `sk-test-secret-987654321` 在 JSON/CSV 中 0 出现；满 10 条未导出及超 14 天均正确触发提醒且可关闭 |
| `RISK-05` | L2 | `pass` | `23332dd` | `domain.test.ts` 实测 `200` 场现金 + `60` 场锦标赛 + `50` 笔跨 4 国差旅全量聚合耗时 `2ms`（远低于 `100ms` 阈值），与独立手算公式误差 `< 0.01` |
| `DESIGN-01` | L1 | `pass`（自动化合规通过；真机目视待用户确认） | `23332dd` | `aiAndUi.test.tsx` 静态审计通过：单源引入 `../output/tokens.css`、0 Google Fonts、0 禁用 Emoji 图标、`vite preview` 200 就绪。因宿主机缺 `libasound.so.2` 无法自动截屏，最终界面观感请用户在真实浏览器访问 `http://127.0.0.1:4173` 目视确认 |
| `DESIGN-02` | L2 | `pass`（自动化合规通过；真机目视待用户确认） | `23332dd` | `aiAndUi.test.tsx` 实测水平页观察期灰锁段位且无拍脑袋总分圆环、设置页默认折叠自定义 `Base URL` 不露开发者表单。真浏览器目视核验同上 |
