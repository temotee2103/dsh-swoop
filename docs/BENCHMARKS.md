# Swoop 基准与公开参考（Benchmarks）

> 核对日期：2026-12-17。本文分两部分，**不要混着读**：
> 1. **我们测过的** —— 每条都指向本仓库里的记录或可复现命令；单机/单次样本会明确写出。
> 2. **第三方公开数字** —— 来自 Opensky README（2026-12-17 读取），**不是我们测的**，没有复现，不能拿来证明 Swoop 的性能，也不能与第 1 节数字直接相减。
> 文末列出未验证项。所有价格都只是公开估算，**以官方定价为准**。

## 1. 我们测过什么（本仓库证据）

| 项目 | 数字 | 证据 / 来源 | 怎么复现 |
|---|---|---|---|
| 本地测试套件（v0.15.0 基线，加入 live 测试之前） | **63 pass / 0 fail**（engine 56 + bridge e2e 7） | README「Field verification (v0.15.0)」；本次核对分别运行 engine → 56 pass、bridge → 7 pass | `node --test tests/`（只发现 `*.test.mjs` 测试文件）。加入 `tests/live.test.mjs` 后总数 = 63 + live 用例数，以实际输出为准 |
| 旧的一键验证（v0.15.0 当时） | **`node scripts/verify.mjs` → 9/9 steps passed，exit 0** | [docs/VERIFICATION.md](VERIFICATION.md) §E 原文（6 个 JS 语法检查 + Python 编译 + engine 测试 + bridge E2E） | `node scripts/verify.mjs`。注意：脚本用 `readdirSync(host)` 自动发现 `host/*.js`，每新增一个 host JS 就多一步 `node --check`，所以步数会随文件数增长（加入 `host/live.js` 后不再恰好是 9，实际步数以输出为准） |
| 桥 E2E（真实 Python 子进程 `native/swoop_bridge.py`，只读 op） | **7 pass / 0 fail** | [docs/VERIFICATION.md](VERIFICATION.md) §C：ready / ping / 真实截屏 JPEG（约 0.2–0.3 s）/ foreground / monitors / 坏 JSON 行后仍存活 / quit 退出码 0 | `node --test tests/bridge.e2e.test.mjs`（需要 Python + Pillow；CI 会安装 Pillow） |
| 真机拖拽与粘贴（Windows 真桌面，脚本自建临时 Tk 窗口） | 拖拽 **端点误差 0.00 px**（press=1 / moves=24 / release=1）；粘贴中文+emoji+换行**逐字匹配**，剪贴板已恢复 | [docs/VERIFICATION.md](VERIFICATION.md)「Lead verification update — 2026-12-17」：`python scripts/e2e_input.py` → drag PASS、paste PASS | `python scripts/e2e_input.py`（需 Windows 桌面会话；脚本会开自己的临时 Tk 窗口；若正在运行的插件占着 Ctrl+Alt+Esc，热键项会 SKIP，需先临时停用插件）。**单次样本**，不是统计分布。注：README v0.14 摘要写 moves=20 / 剪贴板 488 字符，VERIFICATION 的 Lead 复核写 moves=24 / 410 字符；端点误差 0.00 px 两处一致，细节以重跑脚本的输出为准 |
| 全局急停热键真实按下 | 从 `keybd_event` 发出 Ctrl+Alt+Esc 到桥回报 `emergency` 事件：**172.3 ms**（单次） | [docs/VERIFICATION.md](VERIFICATION.md)「Lead verification update」原文：`latency_ms=172.3 -> PASS`；README Field verification 同 | 同上：先临时停用插件释放热键，再 `python scripts/e2e_input.py`；结束后重新启用插件。仅 Windows 有全局热键 |
| 真实模型（observe-only，经运行中的 DSH host，默认 `deepseek-official/deepseek-flash`） | 成功一次：**1 step**，`lastError: null`，返回合法 JSON `{"action":"done","summary":"当前前台是 Microsoft Edge 浏览器，正在显示 GitHub 上的 temotee2103/dsh-swoop 仓库页面。"}`；同一 session 之前失败一次：`model did not return a JSON action`（steps=2, elapsedMs=4792, modelMs=4009，原始文本未捕获） | [docs/VERIFICATION.md](VERIFICATION.md)「Real-model end-to-end」；README Field verification | 需要运行中的 DSH host + 配置好的视觉模型 + 真实模型账单；**本仓库没有可一键离线复现的命令**。n=1 成功、1 失败，不是受控基准，不能据此推算平均延迟或成功率 |
| CI 三平台 | windows-latest / ubuntu-latest / macos-latest 三个 job **全部 success** | GitHub Actions：push v0.14.0 的 **run 49992875098**（main，<https://github.com/temotee2103/dsh-swoop/actions/runs/49992875098>）；tag 的 run **49992900557** 也 success。记录见 [docs/VERIFICATION.md](VERIFICATION.md) | 在 GitHub 打开上述 run 看三个 job 结论。注意：runner 上没有显示器/权限时 capture 等用例可能被 skip，**job success ≠ 三平台真机输入/截屏都验证过** |
| 回合制每步延迟（v0.9 日志基线） | **1.5–4 s/步**（PLAN 记录的日志实测 step→step 间隔：1.5 / 2.0 / 2.4 / 4.0 s） | [docs/PLAN.md](PLAN.md) §P1「基线（日志实测）」；README Limits「roughly 1.5–4 s (measured)」 | 查 `host/swoop-debug.log` 里相邻带 `step` 字段记录的时间差（`t` 为 ISO 时间）：每行 `JSON.parse`，过滤含 `step` 的行，用 `Date.parse(下一行.t) - Date.parse(上一行.t)`。该日志 git-ignored、不入库且混合了后续运行，按自己的日志时间段取。本机当前日志开头两条相邻步差约 1.968 s 与 4.039 s，与既有记录同量级（仅旁证，不是入库证据） |
| 本次新增：`host/live.js` 协议单元测试 | **12 pass / 0 fail**（假 WebSocket，无网络、无 API key） | `tests/live.test.mjs`（本次实际运行，2026-12-17） | `node --test tests/live.test.mjs`。**只证明事件形状与发送序列**：握手首帧 `session.update`、`input_audio_buffer.append` 的 base64、close 清理、onEvent 解析与容错；**不证明**真实 Realtime 服务能连通、能计费或有任何延迟数字 |

## 2. 参考对比（第三方公开数字，不是我们测的）

> 来源：**Opensky README**（第三方项目文档，2026-12-17 读取）。下表全部是对方公开的数字，我们**没有复现、没有独立验证**；测试机器、模型、网络、计费口径都不同，不能与第 1 节数字直接比较或相减。
> 延迟类指标的精确口径（首 token / 首动作 / scroll 往返等）以 Opensky README 原文为准；价格是对方公开的**估算**，**以各自官方定价为准**。

| 项目 | 公开数字 | 性质 |
|---|---|---|
| Opensky scroll | 266 ms | 第三方公开数字，未由我们复现 |
| Gemini Live（延迟） | 1.31 s | 第三方公开数字，未由我们复现 |
| Ollama `qwen3-vl:2b`（延迟） | 1.14 s | 第三方公开数字，未由我们复现 |
| OpenAI Realtime mini（成本估算） | ~$0.22 / 小时 | 第三方公开估算，非账单 |
| Gemini Live（成本估算） | ~$0.63 / 小时 | 第三方公开估算，非账单 |

## 3. 未验证 / 不要从这些数字推出什么

- **真实 Realtime 连接未验证**：`host/live.js` 没有接进 `host/engine.js`，没有用真实 API key 连过 OpenAI，没有收发过真实音频/图片，也没有拿过真实账单。`gpt-realtime-2.1-mini` ≈ $0.22/h、`gpt-realtime-2.1` ≈ $1.33/h 是 Opensky README 的第三方公开估算，只是被转抄进 `REALTIME_MODELS` 常量，不是我们的测量。
- **没有 Swoop 端到端语音延迟基准**（说完 → 首个动作 / 任务完成）：PLAN 里的「单步中位 ≤1.0 s」「说完→首动作 ≤1.5 s」「简单任务 ≤3 s」是**目标**，不是实测。现有实测只有回合制每步 1.5–4 s 的旧日志基线。
- **真实模型只跑过 1 个 observe-only 任务**（1 次成功、1 次非 JSON 失败），不覆盖多步操作、错误恢复或成功率；也没有逐条统计真实 token 用量。
- **macOS / Linux 没有真机输入/截屏验证**：只有 GitHub runner 上的单元/桥 E2E job success（runner 上部分 capture 用例可能 skip，未逐 job 核对）。
- **多显示器、TTS 实际出声、真实麦克风链路**：未验证。
- 单次样本（hotkey 172.3 ms、drag 0.00 px）不构成分布：没有中位数、p95、方差或重复测量数据。
- 第三方数字随时会变；本文抄录的是 2026-12-17 读到的 Opensky README 内容。
