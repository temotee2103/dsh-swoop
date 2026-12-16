# Swoop for DeepSeek Harness

Real-time computer use inside DSH: a small floating orb in the Web UI watches your
screen continuously and drives the mouse and keyboard from a typed instruction.

## What it does

- **One loop, not a chat round-trip per step.** Capture → model → act runs on the
  Host, so the model sees the screen again immediately after every action instead of
  waiting for a new agent turn.
- **Any vision-capable model DSH already has.** It uses the profile's default model
  (`agentDefaultModel.currentSelection()`); the model is swapped in the normal DSH
  settings, nothing is hard-coded.
- **Cross-platform.** Windows, macOS, Linux. Screen capture and input go through
  `native/swoop_bridge.py` — a single Python process, JSON lines over stdio:
  Windows uses Pillow's `ImageGrab` + Win32 `mouse_event`/`keybd_event`/`SetCursorPos`;
  macOS uses `screencapture` + Quartz (or AppleScript); Linux uses Wayland `grim`,
  X11 `scrot`/`import` and `xdotool` (or `ydotool`).
- **Safety gate.** Before an irreversible or externally visible step (sending a
  message, submitting a form, deleting a file, granting a permission) the model marks
  the action with `"confirm": "…"` and the loop pauses: the overlay shows what is about
  to happen and waits for 执行 / 不要.
- **Stop.** The 停 button, or pressing Esc twice within one second.
- **Live view.** The panel shows the current screen (refreshed about every 0.7 s) plus
  the model's one-line narration and the last action it took.

## How to use

1. Open the orb at the bottom-right of the Web UI (the 外观 settings panel lists the
   bundle under Plugins).
2. Type what you want done — e.g. *"open Chrome, search for tomorrow's weather in
   Kuala Lumpur and read me the top result"* — and press Enter.
3. Watch. You can send another instruction at any time; it is queued and replaces the
   running task at the next step.
4. When the model wants to do something irreversible, the overlay asks first.

## Requirements

- A vision-capable default model. If the default model cannot take images the overlay
  reports `不支持图片输入` and suggests switching model.
- `python` (or `python3`) on the Host with Pillow. Windows: `pip install pillow`.
  macOS/Linux: `python3 -m pip install pillow`.
- macOS additionally needs Screen Recording and Accessibility permissions for
  `python3`; Linux needs `xdotool` (X11) or `ydotool` (Wayland); Wayland capture
  needs `grim`.

## Limits (v0.1)

- Voice input uses DSH speech-to-text (tap mic, speak, tap again); a silent clip yields “没听清，再说一次”.
- One task at a time, at most 50 steps.
- Each step is one model call — the continuous stream is the screen *preview*; the
  model sees a fresh screenshot per step (not a model-native video stream).
- Coordinates are sent in real-screen pixels; the model is told the screenshot and
  screen sizes.
- No API: it lives entirely in the DSH Web UI and drives the Host's own desktop.
