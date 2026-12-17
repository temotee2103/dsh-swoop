#!/usr/bin/env python3
"""Real-desktop E2E for native/swoop_bridge.py: paste, drag, emergency hotkey.

Only clicks/drags inside the temporary Tk window this script creates (guarded by
WindowFromPoint: aborts instead of touching a foreign window), restores the
clipboard text it overwrote, closes the window and quits the bridge.
Run: python scripts/e2e_input.py   (exit 0 only when paste and drag both PASS)
"""
import ctypes
import ctypes.wintypes as wt
import json
import math
import os
import secrets
import subprocess
import sys
import threading
import time
import tkinter as tk
from pathlib import Path
from tkinter import ttk

ROOT_DIR = Path(__file__).resolve().parent.parent
BRIDGE = ROOT_DIR / "native" / "swoop_bridge.py"
CANVAS_W, CANVAS_H = 480, 180
A_REL, B_REL = (60, 90), (380, 90)
CF_UNICODETEXT = 13


def compact(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def dpi_aware():
    # Same pixel space as the bridge (per-monitor DPI aware -> physical pixels).
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


def owns_point(x, y):
    """True when the window under screen (x, y) belongs to this process."""
    u = ctypes.windll.user32
    u.WindowFromPoint.argtypes = [wt.POINT]
    u.WindowFromPoint.restype = wt.HWND
    u.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
    u.GetWindowThreadProcessId.restype = wt.DWORD
    hwnd = u.WindowFromPoint(wt.POINT(int(x), int(y)))
    if not hwnd:
        return False
    pid = wt.DWORD(0)
    u.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return pid.value == os.getpid()


def win_clipboard_text():
    """Read CF_UNICODETEXT straight from Win32 (verifies the restore after Tk is gone)."""
    u = ctypes.windll.user32
    k = ctypes.windll.kernel32
    u.OpenClipboard.argtypes = [ctypes.c_void_p]
    u.OpenClipboard.restype = ctypes.c_int
    u.GetClipboardData.argtypes = [ctypes.c_uint]
    u.GetClipboardData.restype = ctypes.c_void_p
    u.CloseClipboard.argtypes = []
    k.GlobalLock.argtypes = [ctypes.c_void_p]
    k.GlobalLock.restype = ctypes.c_void_p
    k.GlobalUnlock.argtypes = [ctypes.c_void_p]
    if not u.OpenClipboard(None):
        return None
    try:
        h = u.GetClipboardData(CF_UNICODETEXT)
        if not h:
            return None
        p = k.GlobalLock(h)
        if not p:
            return None
        try:
            return ctypes.wstring_at(p)
        finally:
            k.GlobalUnlock(h)
    finally:
        u.CloseClipboard()


def win_clipboard_clear():
    u = ctypes.windll.user32
    u.OpenClipboard.argtypes = [ctypes.c_void_p]
    u.OpenClipboard.restype = ctypes.c_int
    u.EmptyClipboard.argtypes = []
    u.CloseClipboard.argtypes = []
    if u.OpenClipboard(None):
        try:
            u.EmptyClipboard()
        finally:
            u.CloseClipboard()


class Bridge:
    """JSON-lines client; reader threads drain pipes while the main thread pumps Tk."""

    def __init__(self):
        self.proc = subprocess.Popen(
            [sys.executable, str(BRIDGE)], cwd=str(ROOT_DIR),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, encoding="utf-8", errors="replace", bufsize=1,
        )
        self.ready = None
        self.next_id = 0
        self.replies = {}
        self.events = []
        self.stderr = []
        threading.Thread(target=self._read_stdout, daemon=True).start()
        threading.Thread(target=self._read_stderr, daemon=True).start()

    def _read_stdout(self):
        try:
            for line in self.proc.stdout:
                line = line.strip()
                if not line:
                    continue
                try:
                    msg = json.loads(line)
                except ValueError:
                    continue
                if msg.get("ready") and self.ready is None:
                    self.ready = msg
                elif msg.get("id") is not None:
                    self.replies[msg["id"]] = msg
                elif msg.get("event"):
                    self.events.append(msg)
        except Exception as e:  # pragma: no cover - surfaced in the report
            self.stderr.append("stdout reader: %s" % e)

    def _read_stderr(self):
        try:
            for line in self.proc.stderr:
                self.stderr.append(line.rstrip("\r\n"))
        except Exception:
            pass

    def call(self, root, op, timeout=15.0, **params):
        self.next_id += 1
        rid = self.next_id
        self.proc.stdin.write(compact({"id": rid, "op": op, **params}) + "\n")
        self.proc.stdin.flush()
        deadline = time.perf_counter() + timeout
        while rid not in self.replies:
            if self.proc.poll() is not None:
                raise RuntimeError("bridge exited (code %s) during %s; stderr=%s"
                                   % (self.proc.poll(), op, " | ".join(self.stderr[-5:])))
            if time.perf_counter() > deadline:
                raise RuntimeError("bridge timeout on %s after %.1fs" % (op, timeout))
            if root is not None:
                root.update()
            time.sleep(0.004)
        return self.replies.pop(rid)

    def alive(self):
        return self.proc.poll() is None


def pump(root, seconds):
    end = time.perf_counter() + seconds
    while time.perf_counter() < end:
        root.update()
        time.sleep(0.005)
    root.update()


def wait_for(predicate, timeout, root=None):
    end = time.perf_counter() + timeout
    while True:
        if root is not None:
            root.update()
        if predicate():
            return True
        if time.perf_counter() >= end:
            return False
        time.sleep(0.005)


def make_window():
    root = tk.Tk()
    title = "swoop-e2e-" + secrets.token_hex(4)
    root.title(title)
    root.attributes("-topmost", True)
    root.resizable(False, False)
    frame = ttk.Frame(root, padding=12)
    frame.pack(fill="both", expand=True)
    entry = ttk.Entry(frame, font=("Segoe UI", 11))
    entry.pack(fill="x")
    # highlightthickness=0 / bd=0: canvas item coordinates == event.x == root - winfo_rootx.
    canvas = tk.Canvas(frame, width=CANVAS_W, height=CANVAS_H, bg="white", highlightthickness=0, bd=0)
    canvas.pack(pady=(14, 0))
    canvas.create_line(A_REL[0], A_REL[1] - 20, B_REL[0], B_REL[1] - 20, dash=(4, 4), fill="#999999")
    canvas.create_oval(A_REL[0] - 5, A_REL[1] - 5, A_REL[0] + 5, A_REL[1] + 5, outline="#cc3333", fill="#cc3333")
    canvas.create_oval(B_REL[0] - 6, B_REL[1] - 6, B_REL[0] + 6, B_REL[1] + 6, outline="#3366cc", fill="#3366cc")
    drag = {"press": [], "moves": [], "releases": []}
    canvas.bind("<ButtonPress-1>", lambda e: drag["press"].append((e.x_root, e.y_root)))
    canvas.bind("<B1-Motion>", lambda e: drag["moves"].append((e.x_root, e.y_root)))
    canvas.bind("<ButtonRelease-1>", lambda e: drag["releases"].append((e.x_root, e.y_root)))
    w, h = 520, 300
    root.update_idletasks()
    sw, sh = root.winfo_screenwidth(), root.winfo_screenheight()
    x, y = max(0, (sw - w) // 2), max(0, (sh - h) // 2)
    root.geometry("%dx%d+%d+%d" % (w, h, x, y))
    root.deiconify()
    root.update()
    root.lift()
    root.update()
    return root, title, entry, canvas, drag


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    dpi_aware()
    results = {"paste": "FAIL", "drag": "FAIL", "hotkey": "SKIP"}
    bridge = None
    root = None
    original_text = None
    clip_touched = False
    need_restore = False
    restored_ok = False
    cursor_home = None

    def restore_clipboard(stage):
        nonlocal need_restore, restored_ok
        if not need_restore or original_text is None:
            return
        root.clipboard_clear()
        root.clipboard_append(original_text)
        root.update()
        ok = root.clipboard_get() == original_text
        print("[clipboard] %s: original text restored via tk: %s (%d chars)" % (stage, ok, len(original_text)))
        restored_ok = ok
        if ok:
            need_restore = False

    try:
        bridge = Bridge()
        wait_for(lambda: bridge.ready is not None or bridge.proc.poll() is not None, 20.0)
        if bridge.ready is None:
            raise RuntimeError("no ready line within 20s (exit=%s); stderr=%s"
                               % (bridge.proc.poll(), " | ".join(bridge.stderr[-5:])))
        ready = bridge.ready
        print("[ready] " + compact(ready))
        if ready.get("platform") != "windows" or ready.get("input") is not True:
            raise RuntimeError("bridge ready line is not platform=windows with input=true")

        hotkey_registered = True
        if any("RegisterHotKey" in line for line in bridge.stderr):
            hotkey_registered = False
            results["hotkey"] = "SKIP"
            print("[hotkey] bridge could not register Ctrl+Alt+Esc -> SKIP (key was NOT pressed): "
                  + bridge.stderr[-1])

        root, title, entry, canvas, drag = make_window()
        print("[window] title=%s screen=%dx%d geometry=%s"
              % (title, root.winfo_screenwidth(), root.winfo_screenheight(), root.geometry()))
        pump(root, 0.2)
        try:
            cursor_home = bridge.call(root, "cursor")
            print("[cursor] original=" + compact(cursor_home))
        except Exception as e:
            print("[cursor] read failed: %s: %s" % (type(e).__name__, e))

        try:
            original_text = root.clipboard_get()
            print("[clipboard] snapshot: text, %d chars" % len(original_text))
        except tk.TclError:
            original_text = None
            print("[clipboard] snapshot: no text on clipboard (empty or non-text)")

        # ---------------- paste ----------------
        token = "swoop-e2e-%s 中文输入测试 😀🚀\n第二行：with ASCII & spaces 尾部" % secrets.token_hex(4)
        variants = (
            ("exact", token),
            ("newline->space", token.replace("\n", " ")),
            ("newline dropped", token.replace("\n", "")),
            ("first line only", token.split("\n")[0]),
        )
        entry.delete(0, "end")
        root.update()
        prefill = entry.get()
        ex = entry.winfo_rootx() + entry.winfo_width() // 2
        ey = entry.winfo_rooty() + entry.winfo_height() // 2
        print("[entry] screen=(%d,%d) size=%dx%d prefill=%r center=(%d,%d)"
              % (entry.winfo_rootx(), entry.winfo_rooty(), entry.winfo_width(), entry.winfo_height(), prefill, ex, ey))
        if not owns_point(ex, ey):
            raise RuntimeError("entry center (%d,%d) is not owned by this test process; refusing to click" % (ex, ey))
        click_reply = bridge.call(root, "click", x=ex, y=ey)
        print("[click] " + compact(click_reply))
        pump(root, 0.15)
        fg = bridge.call(root, "foreground")
        focused = root.focus_get() is entry
        print("[foreground] " + compact(fg) + " entry_focused=%s" % focused)
        if fg.get("pid") != os.getpid() or fg.get("title") != title:
            raise RuntimeError("test window is not foreground after click (%s); paste skipped so nothing is typed into another window"
                               % compact(fg))
        if not focused:
            entry.focus_set()
            root.update()
            print("[entry] click did not focus entry; focus_set fallback -> focused=%s" % (root.focus_get() is entry))
        clip_touched = True
        need_restore = original_text is not None
        paste_reply = bridge.call(root, "paste", text=token)
        print("[paste] reply=" + compact(paste_reply))
        pump(root, 0.4)
        actual = entry.get()
        normalized = actual.replace("\r\n", "\n").replace("\r", "\n")
        variant = next((name for name, val in variants if normalized == val), None)
        ok = paste_reply.get("ok") is True and variant is not None
        results["paste"] = "PASS" if ok else "FAIL"
        print("[paste] expected=%s" % compact(token))
        print("[paste] actual  =%s" % compact(actual))
        print("[paste] entry_len=%d variant=%s -> %s" % (len(actual), variant, results["paste"]))
        try:
            restore_clipboard("after paste")
        except Exception as e:
            print("[clipboard] restore attempt failed: %s: %s" % (type(e).__name__, e))

        # ---------------- drag ----------------
        root.update()
        cx0, cy0 = canvas.winfo_rootx(), canvas.winfo_rooty()
        ax, ay = cx0 + A_REL[0], cy0 + A_REL[1]
        bx, by = cx0 + B_REL[0], cy0 + B_REL[1]
        print("[canvas] origin=(%d,%d) size=%dx%d A=(%d,%d) B=(%d,%d)"
              % (cx0, cy0, canvas.winfo_width(), canvas.winfo_height(), ax, ay, bx, by))
        for name, (px, py) in (("A", (ax, ay)), ("B", (bx, by))):
            if not owns_point(px, py):
                raise RuntimeError("canvas point %s (%d,%d) is not owned by this test process; refusing to drag" % (name, px, py))
        drag["press"].clear()
        drag["moves"].clear()
        drag["releases"].clear()
        t0 = time.perf_counter()
        drag_reply = bridge.call(root, "drag", timeout=20.0, x1=ax, y1=ay, x2=bx, y2=by, duration=400)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        pump(root, 0.25)
        press, moves, releases = drag["press"], drag["moves"], drag["releases"]
        end = releases[-1] if releases else (moves[-1] if moves else None)
        dist = math.hypot(end[0] - bx, end[1] - by) if end else float("inf")
        press_dist = math.hypot(press[0][0] - ax, press[0][1] - ay) if press else None
        ok = (drag_reply.get("ok") is True and len(press) >= 1 and len(moves) >= 3
              and len(releases) >= 1 and dist <= 6.0)
        results["drag"] = "PASS" if ok else "FAIL"
        print("[drag] reply=%s elapsed_ms=%.1f" % (compact(drag_reply), elapsed_ms))
        print("[drag] press=%d moves=%d release=%d press_dist=%s end=%s target=(%d,%d) dist=%.2fpx -> %s"
              % (len(press), len(moves), len(releases),
                 ("%.2fpx" % press_dist) if press_dist is not None else "n/a",
                 end, bx, by, dist, results["drag"]))

        # ---------------- global hotkey: Ctrl+Alt+Esc, pressed exactly once ----------------
        if hotkey_registered:
            u = ctypes.windll.user32
            n_events = len(bridge.events)
            t0 = time.perf_counter()
            try:
                u.keybd_event(0x11, 0, 0, 0)  # Ctrl down
                time.sleep(0.03)
                u.keybd_event(0x12, 0, 0, 0)  # Alt down
                time.sleep(0.03)
                u.keybd_event(0x1B, 0, 0, 0)  # Esc down
                time.sleep(0.06)
            finally:
                u.keybd_event(0x1B, 0, 2, 0)  # Esc up
                time.sleep(0.02)
                u.keybd_event(0x12, 0, 2, 0)  # Alt up
                time.sleep(0.02)
                u.keybd_event(0x11, 0, 2, 0)  # Ctrl up
            print("[hotkey] sent Ctrl+Alt+Esc once via keybd_event(0x11,0x12,0x1B)")
            def got_event():
                return any(e.get("event") == "emergency" and e.get("name") == "hotkey"
                           for e in bridge.events[n_events:])
            if wait_for(got_event, 2.0, root=root):
                latency_ms = (time.perf_counter() - t0) * 1000.0
                results["hotkey"] = "PASS"
                print("[hotkey] event=%s latency_ms=%.1f -> PASS" % (compact(bridge.events[n_events:]), latency_ms))
            else:
                results["hotkey"] = "FAIL"
                print("[hotkey] no emergency event within 2000ms; events=%s stderr=%s -> FAIL"
                      % (compact(bridge.events), " | ".join(bridge.stderr[-3:])))
    except Exception as e:
        print("[error] %s: %s" % (type(e).__name__, e))
    finally:
        if bridge is not None:
            try:
                if bridge.alive():
                    if cursor_home is not None and root is not None:
                        try:
                            bridge.call(root, "move", x=cursor_home["x"], y=cursor_home["y"])
                        except Exception:
                            pass
                    q = bridge.call(root, "quit", timeout=5.0)
                    print("[quit] reply=" + compact(q))
                if not wait_for(lambda: bridge.proc.poll() is not None, 3.0):
                    bridge.proc.kill()
                    wait_for(lambda: bridge.proc.poll() is not None, 2.0)
                    print("[quit] bridge did not exit in 3s; killed")
                print("[quit] bridge exit code=%s" % bridge.proc.poll())
            except Exception as e:
                print("[quit] error: %s: %s" % (type(e).__name__, e))
                try:
                    bridge.proc.kill()
                except Exception:
                    pass
        if root is not None:
            try:
                restore_clipboard("cleanup")
            except Exception as e:
                print("[clipboard] restore error: %s: %s" % (type(e).__name__, e))
            try:
                root.destroy()
            except tk.TclError:
                pass
            root = None
            if clip_touched and original_text is not None:
                # Win32 CF_UNICODETEXT stores CRLF where Tk's clipboard_get returns LF.
                def norm(s):
                    return s.replace("\r\n", "\n").replace("\r", "\n")
                expected = norm(original_text)
                final = None
                for _ in range(20):
                    raw = win_clipboard_text()
                    final = None if raw is None else norm(raw)
                    if final == expected:
                        break
                    time.sleep(0.05)
                print("[clipboard] after window close: %s"
                      % ("matches original (line endings normalized)" if final == expected else "MISMATCH"))
            elif clip_touched:
                win_clipboard_clear()
                print("[clipboard] original had no text; cleared test token")
    print("==== SUMMARY ====")
    for key in ("paste", "drag", "hotkey"):
        print("%-6s : %s" % (key, results[key]))
    code = 0 if (results["paste"] == "PASS" and results["drag"] == "PASS") else 1
    print("exit=%d" % code)
    sys.exit(code)


if __name__ == "__main__":
    main()
