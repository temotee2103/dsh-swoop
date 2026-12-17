# Swoop 验证矩阵（Verification）

> 最近一次本机实测：**2026-12-17**，Windows 11 Home Single Language（10.0.26300），Node v26.10.0，Python 3.13.5，Pillow 12.3.0。
> 本文只写实际执行过的结果；模拟、推断和未测项分开列出。

## 一键验证

| 命令 | 作用 |
|---|---|
| `node scripts/verify.mjs` | 本地全量：逐个 `node --check`（index.js、client.js、host/*.js）→ `python -m py_compile native/swoop_bridge.py` → `node --test tests/engine.test.mjs` → `node --test tests/bridge.e2e.mjs`；每步打印 PASS/FAIL 与退出码，任一失败非零退出 |
| `npm test` | 显式运行两个测试文件（44 + 7 = 51 个测试） |
| `node --test tests/engine.test.mjs` | 44 个纯 JS 引擎单测（假桥、假模型） |
| `node --test tests/bridge.e2e.mjs` | 拉起真实 `python native/swoop_bridge.py`，只发只读 op |
| `node scripts/verify.mjs js` | 只做 JS 语法检查（CI 使用） |

Python 解释器选择：`process.env.PYTHON` 优先；否则 Windows 用 `python`，其它平台用 `python3`。

> **注意：`node --test tests/` 不会跑到 `bridge.e2e.mjs`。**
> 实测 Node 26 对目录参数只按默认测试文件模式（`*.test.*` 等）发现文件，`bridge.e2e.mjs` 不匹配，所以 `node --test tests/` 只输出 44 个测试（全部来自 `engine.test.mjs`）。要跑全部，用 `npm test`、`node scripts/verify.mjs`，或显式写出两个文件。CI 里两个文件也是显式列出的。

## 本机实测（真实执行）

### A. 语法与编译

| 检查 | 命令 | 结果 |
|---|---|---|
| JS 语法 ×6 | `node --check` index.js / client.js / host/bridge.js / host/engine.js / host/server.js / host/settings.js | 6/6 PASS，exit 0 |
| Python 编译 | `python -m py_compile native/swoop_bridge.py` | PASS，exit 0 |
| package.json 严格解析 | `JSON.parse` | 通过；`version` 仍为 0.12.0，`scripts` 新增 4 条 |

### B. 引擎单元测试（纯 JS，假后端）

`node --test tests/engine.test.mjs` → **44 pass / 0 fail / 0 skipped，exit 0**。

覆盖内容：`extractJson`、`normalizeActions`、`mapPoint`，以及引擎 runtime 的动作批次、确认门、刹车、打断、每步设置读取、foreground 黑名单、记忆、统计。所用的 `bridge` 与 `ctx.llm` 都是测试内注入的假对象，不读真实屏幕、不调用模型。

### C. 桥 E2E（真实子进程 `python native/swoop_bridge.py`，仅只读 op）

`node --test tests/bridge.e2e.mjs` → **7 pass / 0 fail / 0 skipped，exit 0**（Windows 本机）。

| 用例 | 断言 | 本机结果 |
|---|---|---|
| ready 行 | `ready:true`、platform 非空且与当前 OS 一致、`python` 匹配 `/\d+\.\d+/`、`input:true` | PASS |
| ping | `{id, ok:true, pong:true}`，id 为整数且与请求 id 回显匹配 | PASS |
| capture（`maxWidth:800, quality:50, grid:false`） | `ok:true`、`mime:image/jpeg`；base64 解码后首 3 字节为 `FF D8 FF`；从 JPEG SOF 段读出的真实宽高等于回报的 `w/h`；`w/h > 0`，横向屏幕下 `w ≤ 800` 且 `h ≤ 800`；`sw ≥ w`、`sh ≥ h` | PASS（真实截屏，约 0.2–0.3 s） |
| foreground | `ok:true` 且 `title` 为字符串（Windows 必过；标题内容不打印） | PASS |
| monitors | `ok` 为布尔；Windows 上必须 `ok:true`、`monitors` 为非空数组且每项 `x/y/w/h` 为数字、`w/h > 0`；非 Windows 允许 `ok:false` | PASS |
| 坏 JSON 行 | 发一行 `{"op": "ping", this is not json` → 收到 `ok:false` 且 `error` 匹配 `bad json`；进程仍存活，随后 ping 正常 | PASS |
| quit | 先收到 `{id, ok:true}`，进程以退出码 **0** 结束 | PASS |

失败语义：capture 返回 `ok:false`（无显示/无权限）或超时 → 该用例 `t.skip(...)`，不算失败；foreground 仅非 Windows 失败时 skip，Windows 上失败算失败；monitors 与 quit 超时/失败一律算失败。若 capture 超时把桥卡死，后面的 monitors/quit 会超时失败，不会整体假绿。测试结束在 `after` 钩子里 kill 子进程兜底。

### D. 负对照（证明不会假绿、不会挂起）

| 实验 | 结果 |
|---|---|
| `PYTHON=no-such-python-swoop node --test tests/bridge.e2e.mjs` | 0 pass / 7 fail，exit 1，约 92 ms 快速失败（找不到解释器是真实失败，不是 skip） |
| 同上环境变量下 `node scripts/verify.mjs` | `py_compile` FAIL、`bridge.e2e` FAIL，其余 7 步 PASS → `7/9 steps passed`，exit 1 |
| node:test 的 `t.skip()` 临时用例 | 输出 `﹣ ... # capture unavailable: screen grab failed`，`skipped 1`，exit 0。只证明 skip 的呈现与退出码，**不代表** CI 上真的发生过 skip |

### E. 本次命令输出尾部（原文）

```text
$ node scripts/verify.mjs          # exit 0
=== summary ===
PASS  exit=0  node --check index.js
PASS  exit=0  node --check client.js
PASS  exit=0  node --check host\bridge.js
PASS  exit=0  node --check host\engine.js
PASS  exit=0  node --check host\server.js
PASS  exit=0  node --check host\settings.js
PASS  exit=0  python -m py_compile native/swoop_bridge.py
PASS  exit=0  node --test tests/engine.test.mjs
PASS  exit=0  node --test tests/bridge.e2e.mjs
9/9 steps passed
```

```text
$ node --test tests/              # exit 0（只发现 engine.test.mjs）
ℹ tests 44
ℹ suites 0
ℹ pass 44
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 7457.5794
```

```text
$ node --test tests/bridge.e2e.mjs   # exit 0
✔ ready line: platform is non-empty and python matches x.y (109.4676ms)
✔ ping -> {id, ok:true, pong:true} (1.6807ms)
✔ capture: a real JPEG capped at maxWidth 800 (272.1274ms)
✔ foreground: ok:true with a string title (required on Windows, skipped elsewhere if unsupported) (1.0188ms)
✔ monitors: ok is a boolean; Windows returns non-empty x/y/w/h rectangles (0.9246ms)
✔ malformed JSON line -> ok:false, the process survives and still answers ping (0.9394ms)
✔ quit: acknowledged, then the process exits with code 0 (16.6305ms)
ℹ tests 7
ℹ suites 0
ℹ pass 7
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 513.2481
```

```text
$ npm test                        # exit 0
ℹ tests 51
ℹ pass 51
ℹ fail 0
ℹ skipped 0
```

## 模拟 / Mock 覆盖的部分（不算真机证据）

| 项目 | 现状 |
|---|---|
| 引擎 runtime 全链路 | `engine.test.mjs` 注入假 bridge（`capture` 返回 `Buffer.from('frame:...')`，`request` 记录 op 后返回 `{ok:true}`）与假 `ctx.llm`；不读屏、不调模型、不写附件 |
| click / type / key / scroll / move | 仅验证引擎侧动作解析、坐标映射、透传给 `bridge.request`、刹车与统计；本仓库自动化测试没有向真实桌面发送这些输入 |
| drag / paste / hover | 仅验证引擎侧坐标映射后透传，以及坏参数返回 `ok:false` 且不中断批次；`native/swoop_bridge.py` 里的真实 OS 输入实现未在真实桌面执行验证（E2E 刻意不发输入 op） |
| foreground（macOS / Linux 分支） | 引擎测试里是 mock（假 bridge 返回预设 `title/app`、`ok:false` 或抛错）；真实调用只在本机 Windows 跑过 |
| monitors 多屏布局 | 只断言返回非空数组且每项 `x/y/w/h` 形状正确；没有在真实多显示器（含负坐标虚拟屏）布局上验证 |
| 设置读取 | 引擎测试注入 settings 函数（含非法值/抛错回落默认值）；`host/settings.js` 的文件读写、原子落盘未被 `tests/` 覆盖 |

## 未验证（明确没有证据）

- **真实语音端到端**：麦克风 → STT → 任务 → TTS，未测。
- **真实模型调用 / 视觉能力**：未发起任何 API 调用（零费用）。
- **macOS / Linux 真机**：本机只有 Windows；CI 矩阵已写好但尚未在 GitHub Actions 真实运行。
- **多显示器**：见上。
- **全局热键真实按下**：跑 E2E 时桥在 Windows 启动会注册 Ctrl+Alt+Esc、quit 时注销（若被其它程序占用只会向 stderr 打警告），但测试从不发送按键，没有验证真实按下触发 `emergency` 事件。
- **GitHub Actions runner 行为**：各 `actions/*` 的拉取执行、Node 20 / Python 3.11 下的结果、ubuntu 无显示时 capture/foreground 是否按预期 `ok:false` 并 skip、macOS `screencapture`/`osascript` 无权限时是否按预期失败并 skip —— 全部待首次 CI 运行确认。YAML 仅在本地用 PyYAML 6.0.3 解析并断言矩阵与步骤存在，不等于 CI 已通过。
- **`host/server.js` HTTP 路由、`host/bridge.js` 的 NativeBridge 封装、`host/settings.js` 持久化、`client.js` UI 行为**：本套件只对它们做 `node --check`，没有行为测试。
- **PLAN P6 里的真实桌面任务 E2E**（打开记事本→输入→保存等）：未包含在本次改动内。

## CI 步骤与本地可验证性对照

`.github/workflows/ci.yml`：`push` / `pull_request` 触发，矩阵 `windows-latest` / `ubuntu-latest` / `macos-latest`，`fail-fast: false`，`permissions: contents: read`。

| CI 步骤 | 本地能否验证 | 本地结果 / 说明 |
|---|---|---|
| `actions/checkout@v4` | 否 | GitHub 托管动作，本地无法验证 |
| `actions/setup-node@v4`（node 20） | 否 | 本机是 Node v26.10.0；未在 Node 20 实跑，待首次 CI 确认 |
| `actions/setup-python@v5`（3.11）+ `python -m pip install pillow` | 部分 | 本机 Python 3.13.5 + Pillow 12.3.0；pip 联网安装与 3.11 兼容性未在本地复现 |
| `node scripts/verify.mjs js` | 是 | 6/6 PASS，exit 0（本机 Node 26） |
| `python -m py_compile native/swoop_bridge.py` | 是 | PASS，exit 0 |
| `node --test tests/engine.test.mjs` | 是 | 44 pass，exit 0 |
| `node --test tests/bridge.e2e.mjs` | Windows 是；ubuntu / macOS 否 | Windows：7 pass，exit 0。ubuntu（无显示）预期 capture `ok:false` → skip、foreground `ok:false` → skip、monitors `ok:false` 只断言布尔；macOS 预期 `screencapture` / `osascript` 无权限失败 → skip。这两条是读代码得出的预期，**待首次 CI 运行验证** |

平台命令差异说明：CI 各步骤统一用 `python`（setup-python 在三个 runner 上都提供该命令；本地 E2E 脚本在非 Windows 默认用 `python3`，也可用 `PYTHON` 覆盖）；JS 语法检查走 `scripts/verify.mjs js`，不依赖 pwsh/bash 的 glob 写法。

## E2E 的副作用说明

- 启动真实桥：Windows 上桥启动时会尝试注册全局热键 Ctrl+Alt+Esc，quit 时注销。
- `capture` 抓取一帧真实屏幕，只在内存中解码校验 JPEG 魔数、SOF 尺寸与字段范围，**不打印、不写盘**。
- E2E 只发送 `capture` / `ping` / `foreground` / `monitors` / `quit` 和一个故意损坏的 JSON 行，**绝不发送任何输入类 op**。
- 进程清理：正常路径由 `quit` 退出（断言退出码 0）；异常路径由 `after` 钩子 `kill` 兜底。

## 本次改动范围

| 文件 | 变更 |
|---|---|
| `tests/bridge.e2e.mjs` | 新增：真实桥 JSON-lines E2E（7 个测试） |
| `.github/workflows/ci.yml` | 新增：三平台 CI 矩阵 |
| `scripts/verify.mjs` | 新增：本地一键验证（`js` 子模式只跑语法检查） |
| `docs/VERIFICATION.md` | 新增：本文件 |
| `package.json` | 仅在 `scripts` 增加 `test` / `test:unit` / `test:e2e` / `verify`；`version` 等其它字段未改 |

未改动：`client.js`、`host/*`、`native/*`、`tests/engine.test.mjs`、`README.md`、`docs/PLAN.md`；未执行 git commit / push。

---

## Lead verification update — 2026-12-17 (after v0.14.0)

- **GitHub Actions CI really ran** on the v0.14.0 push (run 49992875098, main): jobs `test (windows-latest)`, `test (ubuntu-latest)`, `test (macos-latest)` all **success**; tag run 49992900557 also success. (Runner-side capture may have been skipped where no display/permission; the job status is from GitHub.)
- **Global emergency hotkey real key press PASS**: with the live plugin temporarily disabled (so it released Ctrl+Alt+Esc), `python scripts/e2e_input.py` on Windows 11 got:
  `[hotkey] sent Ctrl+Alt+Esc once via keybd_event(...)` → `event=[{"event":"emergency","name":"hotkey"}] latency_ms=172.3 -> PASS`; paste PASS (exact, clipboard restored 410 chars), drag PASS (press=1 moves=24 release=1, end distance 0.00 px), bridge exit 0. Plugin re-enabled afterwards (`applied`).
- Still unverified: real paid-model end-to-end task, real microphone/TTS echo, macOS/Linux real hardware (only GitHub runner unit/bridge jobs), multi-monitor capture, DSH built-in Settings projection.

## Real-model end-to-end (Lead, 2026-12-17 ~15:31 local)

Triggered through the live DSH host (temporary dev file hook, reverted right after) with the configured default model `deepseek-official/deepseek-flash`, observe-only task “只观察，不要点击、不要输入任何东西。用一句中文告诉我现在前台是哪个应用，然后立刻 done。”
- Run 1 (steps=2, elapsedMs=4792, modelMs=4009): `lastError: "model did not return a JSON action"` — the real model answered in prose/no parseable JSON on that call (flaky first call; raw text was not captured).
- Run 2 (steps=1, lastError null, status idle): raw `lastModelText = {"action":"done","summary":"当前前台是 Microsoft Edge 浏览器，正在显示 GitHub 上的 temotee2103/dsh-swoop 仓库页面。"}` — real vision + JSON action + done summary worked end to end (tiny cost on the user's DSH model bill).
- TTS playback of the summary was not observed/heard by the Lead; real microphone path not exercised.
