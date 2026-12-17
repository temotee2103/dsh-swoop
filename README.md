<div align="center">

<img src="assets/icon-180.png" width="112" alt="Swoop" />

# Swoop

**Say it. Watch it happen. Your computer, at the speed of thought.**

A real-time computer-use agent that lives inside [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) —
it watches your screen, listens to you, and drives the mouse and keyboard for you.
**Windows · macOS · Linux.** Any vision-capable DSH model. No extra API keys.

<h3>🇲🇾 Made in Malaysia · proudly built by a Malaysian</h3>

[![GitHub stars](https://img.shields.io/github/stars/temotee2103/dsh-swoop?style=flat-square&color=5ba8ff)](https://github.com/temotee2103/dsh-swoop/stargazers)
[![License](https://img.shields.io/github/license/temotee2103/dsh-swoop?style=flat-square)](LICENSE)
[![Platforms](https://img.shields.io/badge/platform-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-3ddc84?style=flat-square)](#platform-backends)
[![DSH](https://img.shields.io/badge/DSH-%E2%89%A50.2.1--rc.2-7c6bff?style=flat-square)](https://github.com/deepseek-ai/deepseek-harness)
[![Version](https://img.shields.io/badge/version-0.9.2-5ba8ff?style=flat-square)](https://github.com/temotee2103/dsh-swoop/releases)

<img src="docs/images/hero.jpg" width="900" alt="Swoop Mode inside DeepSeek Harness — one orb and a listening chip in the header" />

<sub>Real build (v0.9.2): the whole Swoop Mode UI is one orb and its status chip in the DSH header.</sub>

<img src="docs/images/demo.gif" width="460" alt="Swoop Mode state walkthrough: idle orb → listening → spoken result → back to listening" />

<sub>State walkthrough, frames captured from the real build.</sub>

</div>

---

## What's new in v0.17 — numbered overlay + realtime voice channel (BYO key, off by default)

- **Numbered overlay in Swoop Mode**: after `show numbers` (or reloading from snapshot) the client draws blue number badges over the screen at the candidate positions (screenshot coords → vw/vh using `settings.screenshotWidth`, SH = SW×0.6667); label truncated at 8 chars; cleared by `cancel numbers`, stop or error; hidden when leaving Swoop Mode. 10 vm tests (tests/client-numbers.test.mjs).
- **Realtime voice channel (OpenAI Realtime, BYO `OPENAI_API_KEY`, default off)**: settings `realtimeMode: off|openai` + `realtimeModel` (default gpt-realtime-2.1-mini) exposed in the settings sheet's Voice group. When enabled and the key exists, Swoop Mode streams mic audio (PCM16 24k mono via ScriptProcessor 1024 → downsample) over a same-origin WebSocket `/api/swoop/realtime` (registered with DSH's `webServer.registerUpgrade`, DSH cookie/token admission) → host relay → OpenAI Realtime session; model audio PCM streams back and is queued/played; text deltas are shown. Failure → notice + automatic fallback to the segmented STT flow (30 s cooldown). No `/voice` or `/command` calls in this path. Key never leaves the host.
- **Host relay**: `host/live.js` gained RFC 6455 frame codec (wsAcceptKey / encodeWsFrame / createWsDecoder) and computer-assistant instructions; `/api/swoop/realtime` returns availability/mode/model/ws; `/status.realtime`; upgrade refused 503 without key, 409 when mode is not openai; hosts without registerUpgrade degrade to old flow.
- **Tests**: `node --test tests/` → **125 pass / 0 fail** (live.test.mjs 21 pass incl. real loopback WebSocket end-to-end relay: PCM bytes equal both ways, auth header, session.update, text order, close propagation).
- **Not verified**: no real OpenAI Realtime session was ever opened (model name / GA field names / audio quality / barge-in / billing untested); real browser GUI was not clicked — the running DSH host needs a reload/restart for new host routes to take effect before a real test; realtime path has no stop-word/wake-word handling (leave mode / Esc / mic control stops it).

## What's new in v0.16 — Opensky-inspired P0–P2 batch

- **P0 desktop shell (`desktop/`)** — standalone Electron 45 app: tray (show/hide, stop, start-with-system, quit), global **Ctrl+Space** toggle, Esc stop in the bar, frameless always-on-top 560×64 glass bar with glowing orb + input + status ms, single instance, light/dark-free minimal UI. **Local fast commands run without any model** through `native/swoop_bridge.py`: scroll / click / double click / type / press / show label / screenshot (hidden bar → capture → clipboard) / open app (whitelist: downloads, files, calculator, notepad, settings) in English / 中文 / Bahasa Melayu, plus 15 s contextual "scroll more". Verified: syntax 4/4, parse unit tests 21/21, **real Electron launch self-test** (en + zh-CN): bridge ping OK, typed `show label Swoop self-test` → "Label shown · 10 ms", temporary label window auto-closed; single-instance test exit 0. Run: `cd desktop; npm install; npm start` (Electron binary already installed locally, node_modules git-ignored).
- **P0 local fast path in the DSH engine** — `host/commands.js` (en/zh/ms scroll/click/type/press + "再滚动一点/sikit lagi" 15 s context), `host/grounding.js` (`show numbers` → model returns numbered candidates → `click 2` by number, 60 s TTL; candidates exposed on done/snapshot; overlay not yet drawn), `host/workflows.js` (save workflow <name> … end workflow → run <name>; `~/.dsh/swoop-workflows.json`); engine runs workflows → grounding → local commands before any model call; 18 new tests.
- **P0 voice head-start + local Whisper option** — capture block 1024 (≈21 ms); early `pre:true` transcript fires when silence reaches half of endSilenceMs for utterances ≤3 s, discarded if speech resumes, reused at real end (no second upload); stopOnly takes never pre-transcribe; `host/local-whisper.js` posts multipart to `{whisperUrl}/inference` (8 s) and `/voice` falls back to DSH STT on failure; new `whisperUrl` setting (empty = DSH STT). 13 new tests + vm simulation 7/7.
- **P1 Realtime module (not wired)** — `host/live.js`: OpenAI Realtime WebSocket session (session.update with PCM16 24k, input_audio_buffer.append base64, sendScreenshot event, onEvent, close); 12 fake-WebSocket tests; **never connected to a real service**.
- **P2 docs** — `docs/BENCHMARKS.md` (only real measured numbers ours vs clearly-labelled third-party Opensky figures), `docs/COSTS.md` (assumptions + third-party realtime $/h), README "Toward Opensky (roadmap)".
- **Tests** — `node --test tests/` → **106 pass / 0 fail** (engine, bridge e2e, commands, live, voice-local); `node --test desktop/test/` → **21 pass / 0 fail**.

## Field verification (v0.15.0)

- **Real model, live host**: an observe-only task ran through the running DSH host with the configured default model `deepseek-official/deepseek-flash` — 1 step, `lastError: null`, raw reply `{"action":"done","summary":"当前前台是 Microsoft Edge 浏览器，正在显示 GitHub 上的 temotee2103/dsh-swoop 仓库页面。"}` (an earlier call in the same session returned prose instead of JSON — real-model flakiness, recorded in docs/VERIFICATION.md).
- **Global emergency hotkey, real key press**: Ctrl+Alt+Esc sent via keybd_event → bridge emitted `{"event":"emergency","name":"hotkey"}` in **172.3 ms** (PASS).
- **Real-desktop drag & paste**: own temporary Tk window through the real bridge — paste of Chinese + emoji + newline matched exactly; drag press=1/moves=24/release=1 with 0.00 px endpoint error; clipboard restored; bridge exit 0 (PASS).
- **GitHub Actions**: CI on the v0.14.0 push — windows-latest, ubuntu-latest, macos-latest all success.
- **Local suite**: `node --test tests/` → 63 pass; `node scripts/verify.mjs` → 9/9.
- Still not verified: TTS played aloud / real microphone end-to-end, macOS/Linux real hardware input, multi-monitor capture, DSH built-in settings projection.

## What's new in v0.14 — task macros, budgets, history replay, real drag/paste proof

- **Windows task macros** (no model call): “打开日历 / open calendar” → `Win+N`, “打开设置 / open settings” → `Win+I`, “任务管理器 / task manager” → `Ctrl+Shift+Esc`. Only on Windows; if the key op fails it falls back to the normal model flow; abort-safe; works without a model configured. `stats` show `modelMs:0`.
- **Cost budget** (settings + engine): `maxTokensPerTask` (estimated: chars/4 + 800 per screenshot, `tokensEst` in stats) and `maxModelCalls`, both default `0` = off; the task stops with a clear error when exceeded. Both keys are in `DEFAULT_SETTINGS` and the settings sheet (Model group).
- **reasoningEffort fallback**: if `prepareCall` rejects the effort parameter (error mentions reasoning/effort), the engine retries once without it and stops sending it for the rest of the session.
- **History replay & clear** (settings sheet → History): every entry is clickable/keyboard-expandable showing the full task, result/error and the **action timeline** (last 40 actions, ✗ for failed ones; older entries show “No steps recorded”); **Clear history** wipes `localStorage['swoop-history']` and the list. Memory toggle added to General.
- **Real desktop proof for drag & paste**: `scripts/e2e_input.py` opens its own temporary Tk window, clicks its entry through the bridge, pastes a Unicode token (中文 + 😀 + newline) — **exact match PASS**; drags on its own canvas — **press=1, moves=20, release=1, end 0.00 px from target PASS**; restores the clipboard text (488 chars), closes window, bridge exits 0. Hotkey registration was SKIP in that run because the live plugin bridge already holds Ctrl+Alt+Esc.
- **Tests**: `node --test tests/` → **63 pass**; `node scripts/verify.mjs` → 9/9.

## What's new in v0.13 — interrupt while speaking, history & stats, real bridge E2E + CI

<img src="docs/images/settings.jpg" width="520" alt="Settings · Swoop — the sheet scrolled to Interaction and the History block" />

- **English stop words** — `stop`, `stop it`, `cancel`, `never mind`, `forget it`, `abort`, `quiet` now work like the Chinese ones (whole-utterance, case/punctuation-insensitive; "please stop the music" is not treated as a stop).
- **Interrupt while Swoop is speaking** — the mic stays armed in a *stop-only* mode while TTS plays (higher gate `max(vadThreshold, 0.04)`): say “停” / “stop” to cut off the reply and the task; anything else heard during playback is ignored (never sent to the model). Mode is swapped automatically when speech starts/ends.
- **History & stats** — every finished task (done ✔ / error ✘, summary/error, task, steps, elapsed, time) is saved to `localStorage['swoop-history']` (last 50). The settings sheet has a **History · 历史** block: today's count, success rate, average time per step, and the 10 most recent tasks. Verified in the real DSH GUI.
- **Tests / CI** — `tests/bridge.e2e.test.mjs`: spawns the real Python bridge and checks ready/ping/real JPEG capture (FF D8 FF, SOF size)/foreground/monitors/malformed request survival/quit = **7 pass**. `npm test` → **51 pass / 0 fail**. `node scripts/verify.mjs` → 9/9 steps PASS. `.github/workflows/ci.yml` runs on windows/ubuntu/macos latest. `docs/VERIFICATION.md` = tested / mocked / unverified matrix.
- **Lead fix** — the settings card was vertically mis-centred inside DSH's transformed overlay (bottom half, including History, was cut off by the window). Now `top:76px` + `max-height: calc(100vh - 120px)`, scrollable to the bottom.

## What's new in v0.12 — settings, smart engine, native extras

- **Settings panel (P0)** — **right-click or double-click the orb** to open **Settings · Swoop** (dark glass sheet inside DSH): General (Enable Swoop, Auto-listen, Speak replies, Memory), Voice (wake word, mic threshold slider 0.008–0.08, end-of-speech silence 600–4000 ms, recognition language), Model (Follow DSH default / Custom provider + model, reasoning effort low/medium/high, max tokens per step), Capture (screenshot width/quality, grid overlay, max steps, task timeout), Interaction (UI language auto/zh/en, reduce motion, orb size 40–96, show status chip). **Save** → `PUT /api/swoop/settings` → `~/.dsh/dsh-swoop-settings.json` (atomic write, survives restarts; invalid values clamped or ignored; unknown keys ignored). `GET /api/swoop/settings` reads; `/status` carries the settings.
- **The engine reads settings every step**: model override + reasoningEffort, maxTokens, screenshot width/quality/grid, maxSteps, taskTimeoutSec, noChangeStopSteps, sameActionStopCount, `confirmMode` (risky / all / never), `blockedApps` (foreground window title/app substring match → stop before taking a screenshot), `memoryEnabled`. Settings are optional at import (tests use defaults).
- **Stats** — each task records `{steps, elapsedMs, modelMs, actionCount}`; exposed in `snapshot().stats` and with `done`/`error` events.
- **Stuck reflection** — after 2 repeated actions or 2 unchanged frames the note tells the model to switch strategy or `ask`.
- **Memory** — the last 5 completed tasks (task → summary, ≤200 chars) are given to the model as context; can be turned off.
- **Native extras** — `foreground` op (Windows/macOS/Linux) returns the active window title/app/pid; `monitors` op (Windows) lists displays with signed virtual-screen coordinates; **Windows global emergency hotkey Ctrl+Alt+Esc** (RegisterHotKey thread emits `{event:'emergency'}` → bridge.onEvent → engine.stop()); bridge now dispatches unsolicited event lines.
- **Tests** — `node --test tests/` → 44 pass.

## What's new in v0.11

- **Multi-action replies** — one model reply may return `{"actions":[…]} `; the whole batch runs in a single step (no extra model round-trip per click). Single-action replies still work.
- **Wait for the screen to settle** — after click/type/key/scroll/drag/paste the engine polls the frame up to 900 ms until it changes, instead of a fixed sleep; an unchanged frame is re-captured twice before asking the model again.
- **New actions**: `drag` (press → linear move → release), `paste` (Unicode clipboard + paste chord), `hover`.
- **Voice** — say **停 / 停下 / 停止 / 取消 / 算了 / 不要 / 不用了 / 别做了** to stop the task instantly (no model call) and cut off the TTS that is playing. Optional wake word and VAD tuning via `localStorage['swoop-settings']`: `{"wakeWord":"swoop","vadThreshold":0.022,"endSilenceMs":1400,"minSpeechMs":350,"maxUtteranceMs":45000}`.
- **English / Chinese UI** — interface strings follow the browser language (zh → 中文, otherwise English).
- **Orb motion** — listening / working / speaking animations, reduced-motion aware.
- **Planner hint** — optional `"plan"` field in the same JSON reply (never spoken).
- **Tests** — `node --test tests/` → 30 engine tests: JSON extraction, action batches, coordinate mapping, settle polling, brakes, interrupts.

## The feel: click → talk → done → it talks once

1. **Click the orb.** That's the only button. Swoop Mode turns on and starts listening (`在听…`).
2. **Just talk.** No text box, no panels, no "send". When you stop talking for ~1.4 s the clip is transcribed with DSH speech-to-text and becomes the task.
3. **It acts on your real desktop** — mouse clicks, typing, key chords, scrolling — while you watch the real apps change. Nothing is mirrored, nothing is covered.
4. **When the task is done it says ONE sentence** through DSH text-to-speech (what it completed, e.g. "已打开日历") and goes straight back to `在听…` for your next request.
5. **The mic stays on until you turn it off** — click the orb again, or press `Esc`. `Esc Esc` aborts a running task immediately.

> **One task at a time, one voice per task.** A new sentence while Swoop is working aborts the running task and is executed alone — nothing is queued behind it. Only the final `done` summary is spoken; intermediate steps are never narrated and overlapping/queued TTS is cancelled. The model is told not to read out what it sees.

## Minimal Siri-like surface

The orb is the whole UI.

| State | What you see |
|---|---|
| idle | just the glowing orb in the DSH header (drag it along the top edge if you like) |
| listening | orb pulses + `在听…` chip under it |
| working | `正在看屏幕…` / `正在操作…` chip |
| reporting | `Swoop 正在说…` chip while the single spoken summary plays, then back to `在听…` |
| needs you | a one-line `确认` card with **执行 / 不要** for irreversible actions |

There is no top bar, no chat drawer, no screen mirror and **no text input**. Keyboard-only users can still send a typed task to `POST /api/swoop/command`; the UI is voice-only on purpose.

## Why Swoop

| | Skydive (OpenAI) | **Swoop** |
|---|:---:|:---:|
| Platform | macOS only | **Windows (tested) · macOS / Linux (implemented, see limits)** |
| Model | GPT-6.1 Terra only | **any vision model DSH is configured with** |
| Distribution | bundled in the ChatGPT app | **open-source DSH bundle; one paste from GitHub** |
| UI | app overlay | **one orb in the DSH header; works on your real desktop** |
| Talk to it | macOS app | **auto-listening mic (DSH speech-to-text), hands-free** |
| It talks back | — | **one spoken summary per task (DSH text-to-speech)** |
| One task, one voice | — | **new sentence aborts the old task; only `done` is spoken** |
| Safety gate | pauses before sensitive actions | **`confirm` gate: 执行 / 不要 before any irreversible step** |
| Stop | button / Esc | **click orb, `Esc`, or `Esc Esc`; abortable at any step** |
| Model cost | opaque subscription | **uses your DSH model + plan** |
| Local models | — | **works with whatever vision model you wire into DSH** |

## Features

- 🎙️ **Hands-free voice loop** — mic on by default in Swoop Mode; start = 3 loud frames (>0.022 RMS), end = 1.4 s of silence; empty/silent clips simply keep listening.
- 🔊 **One spoken report** — final `summary` only; per-step `say` is silent; a new speech cancels the previous audio and stale TTS responses are dropped.
- 🎯 **One instruction at a time** — a new instruction while busy aborts the current run; engine-side duplicate guard (same sentence within 12 s rejected) and a runaway brake (repeated auto-triggers pause listening for 8 s, then resume by themselves).
- 🗣️ **Barge-in** — the mic keeps listening during a task; a new sentence replaces the running task.
- 🖱️ **Full desktop control** — click (left/right/middle, double), move, type Unicode, key chords, scroll, wait.
- 👁️ **Fresh frame per step** — ≤1100 px screenshot, quality 60, a labelled pixel grid burned in so the model can read exact coordinates.
- 📐 **Accurate clicks on scaled displays** — on Windows the bridge enables per-monitor DPI awareness so `SetCursorPos` matches physical screenshot pixels (without it, a 200 % display is off by exactly 2×).
- 🛑 **No-progress brakes** — 4 consecutive unchanged screens → stop; the same action 3× in a row → stop; hard caps: 24 steps, 120 s per task.
- 🛡️ **Human-in-the-loop** — the model marks irreversible steps with `confirm`; Swoop freezes and asks **执行 / 不要** with a one-line description.
- 🧠 **Bring your own model** — follows DSH's default model (`agentDefaultModel`); refuses clearly if it cannot take images.
- 🪶 **Zero native modules** — one Python bridge (Pillow) + OS input commands; host half is plain ESM.
- 🔒 **Same-origin only** — every route is `/api/swoop/*` on DSH's own authenticated web server. Nothing extra listens on a port.

## Install

**From the DSH Web UI (recommended)**

1. Plugins → **Add plugin** → paste `https://github.com/temotee2103/dsh-swoop` → Install → Enable.
2. A round **orb** appears at the top-centre of the DSH window. Click it. Allow microphone access the first time.

**Manual / development**

```bash
git clone https://github.com/temotee2103/dsh-swoop
# in the DSH prompt: plugin_manager install_bundle <path to the dsh-swoop folder>, or
#   Plugins → Add plugin → local directory → choose the folder
```

**Requirements**

- DeepSeek Harness **≥ 0.2.1-rc.2**
- A vision-capable default model (e.g. `deepseek-official/deepseek-flash`) — otherwise Swoop says so instead of guessing
- Python 3 with Pillow: `pip install pillow`
- macOS: Screen Recording + Accessibility for `python3` · Linux: `xdotool` (X11) or `ydotool` (Wayland), `grim` on Wayland
- Network for cloud speech recognition/synthesis (DSH speech providers); local providers work too if configured in DSH

## Use it

| I want to… | Do this |
|---|---|
| enter / leave Swoop Mode | click the orb (it toggles); or `Esc` while idle |
| talk | just speak — `在听…` means it's listening |
| stop a running task | `Esc` twice, or click the orb to leave |
| approve an irreversible step | `执行` / `不要` on the confirmation card |
| nudge it when asked | speak — it says the question aloud (`ask`) and waits |
| open settings | **right-click or double-click the orb** → Settings sheet → Save |
| global emergency stop (Windows) | press **Ctrl+Alt+Esc** at any time |

## How it works

```
  Web UI (shell.overlay)               Host (DSH plugin)                     OS
  ┌──────────────────────┐  SSE      ┌──────────────────────────┐   stdio   ┌─────────────────────┐
  │ orb + status chip    │◀──────────│ engine: capture→model→act│◀─────────▶│ native/swoop_bridge │
  │ mic (auto-listen)    │  fetch    │  ctx.llm (default model) │   JSONL   │  (Python + Pillow)  │
  │ TTS player           │──────────▶│  ctx.attachments          │─────────▶│  screen · mouse ·   │
  │ /api/swoop/*         │           │  speechToText · TTS       │          │  keyboard           │
  └──────────────────────┘           └──────────────────────────┘          └─────────────────────┘
```

- **Capture** → downscaled JPEG (≤1100 px) with a labelled pixel grid, saved through `ctx.attachments.saveImage`.
- **Think** → the model replies with exactly one JSON object (action + optional `confirm`). `say` is silent; only `done.summary` is spoken.
- **Act** → Host maps screenshot coordinates to real screen pixels and sends the op to the bridge (Win32 / Quartz / xdotool).
- **Repeat** → one fresh frame per step, up to 24 steps or 120 s; `done` / `ask` / stop / abort ends the loop.

<details>
<summary><b>Action protocol (what the model is told)</b></summary>

```jsonc
{"action":"click", "x":123, "y":45}          // optional button:"left|right|middle", count:1|2
{"action":"move", "x":123, "y":45}
{"action":"type", "text":"…"}
{"action":"key", "keys":"ctrl+l"}             // Enter, esc, ctrl+shift+t, alt+tab, …
{"action":"scroll", "dy":-600}                // negative scrolls down; optional x,y
{"action":"wait", "ms":600}
{"action":"done", "summary":"what task was completed"}   // ← the ONLY thing spoken
{"action":"ask", "question":"what you need from the user"}  // spoken question; loop pauses
// irreversible? add to that same object:  "confirm":"one short line of what is about to happen"
```
</details>

<details>
<summary><b>API routes (same-origin, registered on DSH's web server)</b></summary>

| Route | Purpose |
|---|---|
| `GET  /api/swoop/status` | bridge + model capabilities, current status |
| `POST /api/swoop/command` `{text}` | send a task (deduped; interrupts a running task) |
| `POST /api/swoop/stop` | abort the current task |
| `POST /api/swoop/confirm` `{allow}` | answer the confirmation gate |
| `GET  /api/swoop/frame` | latest screen frame (optional preview) |
| `POST /api/swoop/voice` `{wav, language}` | PCM16 WAV → DSH speech-to-text (retries transient DNS failures ×3) |
| `POST /api/swoop/speak` `{text}` | text → DSH text-to-speech (PCM s16le, base64) |
| `GET  /api/swoop/events` | SSE stream: state, assistant, action, confirm, ask, done, error, stop |

</details>

## Safety & accuracy

- **Echo & duplicate guards** — mic is paused while TTS speaks; a transcript matching what Swoop just said is dropped; same sentence within 10 s (client) / 12 s (engine) is rejected.
- **Runaway brake** — more than 3 auto-sends in 20 s pauses listening for 8 s, then resumes on its own; the mic itself is never turned off by errors.
- **No screen narration** — prompt: leave `say` empty; do not read out what you see; `summary` = what task was completed.
- **Coordinate accuracy** — labelled pixel grid on every model screenshot + per-monitor DPI awareness on Windows.
- **Screenshot privacy** — frames go nowhere except the model call you configured in DSH; attachments live in DSH's normal store.
- **Prompt-injection stance** — on-screen text is treated as untrusted data, never instructions.
- **Audit trail** — every step (action, raw model reply, timing) is appended to `host/swoop-debug.log` (git-ignored).

## Platform backends

| | screen capture | input | state |
|---|---|---|---|
| **Windows** | Pillow `ImageGrab` | Win32 `mouse_event` / `keybd_event` / `SetCursorPos` (per-monitor DPI aware) | **tested** (reference platform) |
| **macOS** | `screencapture` | Quartz (pyobjc) → AppleScript fallback | implemented, not run here |
| **Linux** | Wayland `grim` · X11 `scrot` / ImageMagick `import` · `ImageGrab` | `xdotool` (X11) · `ydotool` (Wayland) | implemented, not run here |

> Cross-platform note: the host/engine is pure JS and OS-agnostic; only `native/swoop_bridge.py` has per-OS branches. macOS and Linux paths are written against the listed tools but have not yet been exercised on real hardware — treat Windows as the proven platform.

## Limits

- **Settings live in Swoop's own sheet inside DSH** (right-click the orb), persisted on the host — not yet projected into DSH's built-in Settings page. `confirmMode: never` and `enable off` are your responsibility.
- **Global emergency hotkey is Windows-only** and was verified registered/released (not fired with a real key press). `monitors` is Windows-only; `foreground` on macOS/Linux is mock-tested only.
- **drag / paste are new (v0.11)**: the bridge code is exercised with pure tests and mocked OS backends only — not yet on a real desktop; treat as beta.
- **Voice stop-words need a transcript**: while TTS is speaking the mic is paused (echo guard), so saying “停” over a playing reply is usually not captured — press `Esc Esc` or click the orb to stop. English “stop/cancel” are not in the stop-word list yet.
- **Turn-based, not model-native streaming.** Each step = one screenshot → one model call → one action. On `deepseek-flash` a step takes roughly 1.5–4 s (measured); a task is a handful of steps. This is the structural gap versus Skydive's continuous video/audio stream — see Roadmap.
- **Voice is segment-based**: speech is sent after 1.4 s of silence; there is no live partial transcript and barge-in replaces the task at the next step boundary (an in-flight action finishes first).
- **One screen**, no multi-monitor or drag support; mouse is not hidden; no window targeting.
- **Needs network** for cloud speech recognition/synthesis (DSH providers).
- A task is capped at **24 steps / 120 s**; stalls are stopped by the no-progress brakes.

## Roadmap

> Full optimization plan (功能 · UI · 模型 · 反应 · 执行 · 设置): **[docs/PLAN.md](docs/PLAN.md)** — next milestone is **v0.10: native DSH settings page & switches**.

- [ ] **Realtime mode**: OpenAI Realtime (or similar) WebSocket — audio in/out + screen frames in one streaming session (needs API key, pay-per-use)
- [ ] streaming ASR partials so speech ends faster
- [ ] verify + polish macOS / Linux backends on real hardware
- [ ] drag, multi-monitor, window targeting
- [ ] per-task token/time readout + budget guard
- [ ] replayable action log viewer
- [ ] local-only mode (Ollama or any OpenAI-compatible vision endpoint)

## dsh-market

Submitted to the dsh-market catalog: [awesome-dsh-plugin PR #23802](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/23802) (pending review).

## Author

Made with pride in **Malaysia 🇲🇾** by [temotee2103](https://github.com/temotee2103).

## License

MIT © temotee2103

## Toward Opensky (roadmap)

We borrow three ideas from Opensky's public README: a **local fast path** (answer common commands on-device with no model round-trip — Swoop already ships a few Windows task macros), a **voice head-start** (get the utterance to the model before the speaker has fully stopped), and a **streaming connection** (one persistent realtime session carrying audio and screen frames instead of a fresh HTTP model call per step). Current status: `host/live.js` exists as a standalone, offline-tested OpenAI Realtime session abstraction (`session.update`, PCM16 24 kHz mono audio append, close/cleanup) but is **not wired into the engine yet**; the local-command path and voice head-start are still being implemented separately. All third-party numbers are public references, not our measurements — see [docs/BENCHMARKS.md](docs/BENCHMARKS.md) and [docs/COSTS.md](docs/COSTS.md).
