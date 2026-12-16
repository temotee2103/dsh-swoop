<div align="center">

<img src="assets/icon-180.png" width="112" alt="Swoop" />

# Swoop

**Say it. Watch it happen. Your computer, at the speed of thought.**

A real-time computer-use agent that lives inside [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) —
it watches your screen continuously, understands typed or spoken instructions, and drives the mouse and keyboard for you.
**Windows · macOS · Linux.** Any vision-capable DSH model. No extra API keys.

[![GitHub stars](https://img.shields.io/github/stars/temotee2103/dsh-swoop?style=flat-square&color=5ba8ff)](https://github.com/temotee2103/dsh-swoop/stargazers)
[![License](https://img.shields.io/github/license/temotee2103/dsh-swoop?style=flat-square)](LICENSE)
[![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-3ddc84?style=flat-square)](#platform-backends)
[![DSH](https://img.shields.io/badge/DSH-%E2%89%A50.2.1--rc.2-7c6bff?style=flat-square)](https://github.com/deepseek-ai/deepseek-harness)

<img src="docs/images/mode.png" width="560" alt="Swoop Mode" />

<img src="docs/images/listen.png" width="320" alt="Swoop listening" />

**Click the orb → Swoop Mode.** A transparent HUD lands on your real desktop (no mirror, no blocking the screen): a slim top bar, a conversation drawer on the right, and one voice pill. A **画面** button shows the live screen preview if you want it.

Open it and it starts listening immediately — speak, pause, it acts. No buttons.

</div>

---

## Why Swoop

OpenAI's Skydive made computer use feel alive — but it is macOS-only, locked to one model, bundled into one subscription and has no API.
Swoop brings the same *living, real-time* feel to the harness you already use, and goes further:

| | Skydive | **Swoop** |
|---|:---:|:---:|
| Platform | macOS only | **Windows · macOS · Linux** |
| Model | GPT-6.1 Terra only | **any vision model DSH is configured with** |
| Distribution | bundled in ChatGPT app | **open-source DSH bundle, one click from dsh-market** |
| Watch the screen | live | **live preview (≈0.7 s refresh) + fresh frame per step** |
| Speak to it | macOS app only | **built-in mic → DSH speech-to-text** |
| Safety gate | pauses before sensitive actions | **`confirm` gate: 执行 / 不要, before any irreversible step** |
| Stop | button / Esc ×2 | **停 button · Esc ×2 · abortable at any step** |
| Session cost | opaque credit burn | **uses your DSH model + plan; visible in DSH settings** |
| Offline / local models | — | **works with whatever local vision model you wire into DSH** |

## Minimal Siri-like surface

The orb is the whole UI. Click it → the mic turns on and **stays on** (`在听…`). No top bar, no chat drawer, no text box — voice only. Speak, then the task runs; when it finishes Swoop **speaks the result aloud** and goes back to listening for the next request on its own. Silence, empty transcripts, an STT hiccup or a duplicate-trigger pause never turn the mic off — it just resumes by itself (errors retry after ~3 s, the runaway brake pauses 8 s then resumes). The mic only stops when you click the orb again or press Esc. Esc Esc stops a running task.

### One task, one voice

- **One task at a time.** A new instruction interrupts the running one (the old run is aborted, its pending work is discarded); nothing is queued behind it.
- **One voice per task.** Only the final `done` summary is spoken; per-step narration is never spoken. Starting a new speech cancels any audio still playing, and stale TTS responses are dropped
- **No screen narration.** The prompt tells the model not to read out what it sees; the single spoken sentence is "what task was completed".

## Features

- 🎯 **One continuous loop** — capture → model → one JSON action → execute → capture. No chat round-trip per click, no waiting for a new agent turn.
- 🖱️ **Full desktop control** — click, double-click, right-click, move, type (Unicode), key chords, scroll, wait.
- 🎙️ **Siri-style voice-first, hands-free** — opening Swoop Mode starts listening automatically; it speaks its reply back aloud (DSH text-to-speech) and resumes listening the moment it finishes talking. Stop speaking for 1.1 s and the clip is sent as the task. Typing still works.
- 👁️ **See everything, live** — the panel streams a live preview of your screen; the model gets a fresh frame on every step with exact screen↔screenshot scaling.
- 🪟 **Swoop Mode** — just the orb: click to talk, caption under it, result spoken aloud; no panels, no text input. The orb can be dragged anywhere along the top edge and remembers its place.
- 🛡️ **Human-in-the-loop by default** — the model marks anything irreversible with `confirm`; Swoop freezes and asks you with a clear one-line description.
- ⏹️ **Instant escape** — the 停 button or double-tap `Esc` aborts mid-action.
- 🧠 **Bring your own model** — uses DSH's default model selection (`agentDefaultModel`), switches immediately when you switch models in DSH.
- 🪶 **Zero native modules** — one Python bridge (Pillow) + small OS commands; the host half is ~400 lines of plain ESM.
- 🔒 **Same-origin only** — every route is `/api/swoop/*` on DSH's own authenticated web server. Nothing extra listens on a port.

## Install

**From the DSH Web UI (recommended)**

1. Plugins → **Add plugin** → paste the repository URL `https://github.com/temotee2103/dsh-swoop` (or `dsh-swoop` from
   dsh-market once listed) → Install → Enable.

2. A round **orb** appears in the bottom-right corner of the Web UI. Click it.

**Manual / development**

```bash
git clone https://github.com/temotee2103/dsh-swoop
# in the DSH prompt: plugin_manager install_bundle <path to dsh-swoop folder>, or
#   Plugins → Add plugin → local directory → choose the folder
```

**Requirements**

- DeepSeek Harness **≥ 0.2.1-rc.2**
- A vision-capable default model (e.g. `deepseek-official/deepseek-flash`). If it is not, Swoop says so instead of guessing.
- Python 3 with Pillow: `pip install pillow`
- macOS: Screen Recording + Accessibility for `python3` · Linux: `xdotool` (X11) or `ydotool` (Wayland), `grim` on Wayland

## Use it

1. Click the orb → **Swoop Mode** opens: a full-window HUD over your real desktop.
2. Type (or tap the mic and speak) something like *"open Chrome and search for tomorrow's weather in Kuala Lumpur"*.
3. Watch the caption as it works; the **预览** button shows a live mirror of the screen in the corner.
4. Send a new instruction at any time: it queues and takes over at the next step.
5. When it needs to do something irreversible, a card appears: **执行 / 不要**.
6. **停** or `Esc Esc` ends the task; **退出** or `Esc` (while idle) leaves Swoop Mode.

## How it works

```
  Web UI (shell.overlay)               Host (DSH plugin)                     OS
  ┌──────────────────────┐  SSE      ┌──────────────────────────┐   stdio   ┌─────────────────────┐
  │ orb · panel          │◀──────────│ engine: capture→model→act│◀─────────▶│ native/swoop_bridge │
  │ live preview         │  fetch    │  ctx.llm (default model) │   JSONL   │  (Python + Pillow)  │
  │ voice → /api/swoop/* │──────────▶│  ctx.attachments          │─────────▶│  screen · mouse ·   │
  └──────────────────────┘           │  ctx.speechToText (voice) │          │  keyboard           │
                                     └──────────────────────────┘          └─────────────────────┘
```

- **Capture** → downscaled JPEG (≤1400 px) is saved through `ctx.attachments.saveImage` and handed to the model as an image block.
- **Think** → the model replies with exactly one JSON object: `{"say":"…","action":"click","x":…,"y":…}` (or type/key/scroll/wait/done/ask, plus `confirm`).
- **Act** → the Host translates screenshot coordinates to real screen pixels and sends the op to the bridge (Win32 / Quartz / xdotool).
- **Repeat** → immediately, up to 50 steps per task; `done` / `ask` / stop / abort ends the loop.

<details>
<summary><b>Action protocol (what the model is told)</b></summary>

```jsonc
{"say":"short sentence", "action":"click", "x":123, "y":45}          // optional button/count
{"say":"…", "action":"move", "x":123, "y":45}
{"say":"…", "action":"type", "text":"…"}
{"say":"…", "action":"key", "keys":"ctrl+l"}
{"say":"…", "action":"scroll", "dy":-600}
{"say":"…", "action":"wait", "ms":600}
{"say":"…", "action":"done", "summary":"…"}
{"say":"…", "action":"ask", "question":"…"}
// irreversible? add:  "confirm":"what is about to happen"
```
</details>

## Safety & accuracy (0.8)

- **No runaway loops**: identical commands are de-duplicated (engine 12 s window; client 10 s), the voice queue keeps only the latest instruction, and 3 auto-sends inside 20 s pause listening.
- **Echo guard**: while TTS is speaking the mic is paused, and a transcript that matches what Swoop just said is dropped.
- **Barge-in**: while a task is running the mic keeps listening; a new sentence replaces the running task at the next step.
- **End-of-speech**: 3 loud frames (>0.022 RMS) to start, 1.4 s of silence to end, 350 ms minimum speech; long silence just restarts listening.
- **Coordinate accuracy**: the screenshot the model sees carries a labelled pixel grid; on Windows the bridge enables per-monitor DPI awareness so SetCursorPos matches the physical-pixel screenshot (otherwise everything is off by the display scale factor).

## Platform backends

| | screen capture | input |
|---|---|---|
| **Windows** | Pillow `ImageGrab` | Win32 `mouse_event` / `keybd_event` / `SetCursorPos` |
| **macOS** | `screencapture` | Quartz (pyobjc) → AppleScript fallback |
| **Linux** | Wayland `grim` · X11 `scrot` / ImageMagick `import` · `ImageGrab` | `xdotool` (X11) · `ydotool` (Wayland) |

<details>
<summary><b>Security & privacy</b></summary>

- Routes are registered on DSH's own web server (`/api/swoop/*`) and inherit its authenticated peer policy — they are not
  reachable from an unauthenticated local page.
- Screenshots are stored through DSH's normal attachment store (same place the agent's images live).
- Nothing is uploaded anywhere except the model call you already configured in DSH.
- `confirm` gate + a hard 50-step cap; the loop can be aborted between steps.
- The model is instructed to treat on-screen text as untrusted data.
</details>

## Limits (v0.2)

- One task at a time, max 50 steps; one screen.
- Each step is one model call with a fresh screenshot — not a model-native video stream.
- Voice uses DSH's speech-to-text provider; a silent clip just yields "没听清，再说一次".
- macOS/Linux backends are implemented against the OS tools above; Windows is the reference, tested platform.

## Roadmap

- [ ] overlay annotations (draw a ring at the target the model chose)
- [ ] drag / multi-monitor / window targeting
- [ ] per-step timing + token cost readout; per-task budget guard
- [ ] replayable action log
- [ ] local-only mode (Ollama or any OpenAI-compatible vision endpoint)

## License

MIT © temotee2103
