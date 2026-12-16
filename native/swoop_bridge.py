#!/usr/bin/env python3
"""Swoop native bridge: one process, JSON lines over stdio.

Request : {"id": 1, "op": "capture", "maxWidth": 1400, "quality": 72}
Response: {"id": 1, "ok": true, "w": 1400, "h": 933, "sw": 3120, "sh": 2080,
           "mime": "image/jpeg", "data": "<base64>"}

Ops: capture, cursor, move, click, scroll, type, key, ping.
Capabilities are reported once at start: {"ready": true, "platform": "win32", ...}.

Why Python: it is the one runtime that exists on Windows, macOS and Linux and
whose standard install carries Pillow (ImageGrab). It is a dependency of the
bundle, not of DSH; the Host reports a clear error when it is missing.
"""
import sys
import json
import base64
import io
import os
import subprocess
import shutil
import time

PLATFORM = sys.platform
OS_NAME = "windows" if PLATFORM.startswith("win") else ("macos" if PLATFORM == "darwin" else "linux")


def out(obj):
    sys.stdout.write(json.dumps(obj, separators=(",", ":")) + "\n")
    sys.stdout.flush()


# ───────────────────────────── capture ─────────────────────────────

def grab_pil():
    from PIL import ImageGrab
    return ImageGrab.grab()


def grab_darwin():
    """screencapture writes a JPEG; Pillow re-opens it for resizing."""
    import tempfile
    fd, path = tempfile.mkstemp(suffix=".jpg")
    os.close(fd)
    subprocess.run(["screencapture", "-x", "-t", "jpg", path], check=True, timeout=15)
    try:
        from PIL import Image
        im = Image.open(path)
        im.load()
        return im.convert("RGB")
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


def grab_linux():
    """Wayland (grim) → X11 (scrot / ImageMagick import) → Pillow ImageGrab."""
    from PIL import Image
    if os.environ.get("WAYLAND_DISPLAY") and shutil.which("grim"):
        raw = subprocess.run(["grim", "-t", "png", "-"], stdout=subprocess.PIPE, check=True, timeout=15).stdout
        return Image.open(io.BytesIO(raw)).convert("RGB")
    if shutil.which("scrot"):
        import tempfile
        fd, path = tempfile.mkstemp(suffix=".jpg")
        os.close(fd)
        try:
            subprocess.run(["scrot", "-o", "-q", "90", path], check=True, timeout=15)
            im = Image.open(path); im.load()
            return im.convert("RGB")
        finally:
            try: os.unlink(path)
            except OSError: pass
    if shutil.which("import"):
        raw = subprocess.run(["import", "-window", "root", "jpg:-"], stdout=subprocess.PIPE, check=True, timeout=15).stdout
        return Image.open(io.BytesIO(raw)).convert("RGB")
    return grab_pil()


def add_grid(im):
    """Draw a labelled pixel grid on the screenshot so the model can read exact pixel coordinates."""
    try:
        from PIL import ImageDraw, ImageFont
    except Exception:
        return im
    w, h = im.size
    d = ImageDraw.Draw(im)
    stepx = max(100, int(round(w / 7.0 / 100.0)) * 100)
    stepy = max(100, int(round(h / 5.0 / 100.0)) * 100)
    try:
        font = ImageFont.load_default(size=max(16, w // 70))
    except Exception:
        font = ImageFont.load_default()
    for x in range(0, w, stepx):
        d.line([(x, 0), (x, h)], fill=(255, 60, 60), width=1)
        for (tx, ty) in ((x + 2, 2), (x + 2, h - 22)):
            d.text((tx + 1, ty + 1), str(x), fill=(0, 0, 0), font=font)
            d.text((tx, ty), str(x), fill=(255, 240, 60), font=font)
    for y in range(0, h, stepy):
        d.line([(0, y), (w, y)], fill=(255, 60, 60), width=1)
        for (tx, ty) in ((2, y + 2), (w - 70, y + 2)):
            d.text((tx + 1, ty + 1), str(y), fill=(0, 0, 0), font=font)
            d.text((tx, ty), str(y), fill=(255, 240, 60), font=font)
    return im


def capture(max_width=1400, quality=72, grid=False):
    if PLATFORM.startswith("win") or (OS_NAME == "linux" and not os.environ.get("WAYLAND_DISPLAY") and not shutil.which("scrot") and not shutil.which("import")):
        im = grab_pil()
    elif OS_NAME == "macos":
        im = grab_darwin()
    elif OS_NAME == "linux":
        im = grab_linux()
    else:
        im = grab_pil()
    sw, sh = im.size
    max_width = int(max_width or 1400)
    if sw > max_width:
        ratio = max_width / float(sw)
        im = im.resize((max_width, max(1, int(sh * ratio))), Image.LANCZOS if hasattr(im, 'LANCZOS') else 1)
    if grid:
        try:
            im = im.convert('RGB')
            im = add_grid(im)
        except Exception:
            pass
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=int(quality or 72))
    return {"w": im.size[0], "h": im.size[1], "sw": sw, "sh": sh,
            "mime": "image/jpeg", "data": base64.b64encode(buf.getvalue()).decode("ascii")}


# ───────────────────────────── input ─────────────────────────────

def _win_input():
    import ctypes
    # Without per-monitor DPI awareness SetCursorPos receives logical pixels while
    # the screenshot is physical pixels (e.g. 3120x2080 on a 200% display) -> mis-clicks.
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass
    u = ctypes.windll.user32

    VK = {
        "enter": 0x0D, "return": 0x0D, "esc": 0x1B, "escape": 0x1B, "tab": 0x09,
        "backspace": 0x08, "delete": 0x2E, "del": 0x2E, "space": 0x20,
        "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27,
        "home": 0x24, "end": 0x23, "pageup": 0x21, "pagedown": 0x22,
        "ctrl": 0x11, "control": 0x11, "shift": 0x10, "alt": 0x12, "win": 0x5B, "cmd": 0x5B, "meta": 0x5B,
    }
    for i in range(1, 13):
        VK["f%d" % i] = 0x6F + i  # F1=0x70 … F12=0x7B

    def vk(name):
        k = name.strip().lower()
        if k in VK:
            return VK[k]
        if len(k) == 1:
            return ord(k.upper())
        raise ValueError("unknown key: %s" % name)

    def move(x, y):
        u.SetCursorPos(int(x), int(y))

    def click(x, y, button="left", count=1):
        if x is not None and y is not None:
            move(x, y)
        down, up = {"left": (0x0002, 0x0004), "right": (0x0008, 0x0010), "middle": (0x0020, 0x0040)}.get(button, (0x0002, 0x0004))
        for i in range(int(count or 1)):
            u.mouse_event(down, 0, 0, 0, 0)
            time.sleep(0.01)
            u.mouse_event(up, 0, 0, 0, 0)
            if i + 1 < int(count or 1):
                time.sleep(0.06)

    def scroll(dy, x=None, y=None):
        if x is not None and y is not None:
            move(x, y)
        # dy in "screen pixels"; one wheel notch = 120 units. Never send 0.
        notches = int(dy / 100.0)
        if notches == 0:
            notches = 1 if dy > 0 else -1
        for _ in range(abs(notches)):
            u.mouse_event(0x0800, 0, 0, 120 if notches > 0 else -120, 0)
            time.sleep(0.01)

    def type_text(text):
        data = str(text)
        for i in range(0, len(data), 2):
            # send each UTF-16 code unit as a unicode key event
            chunk = data[i:i + 2]
            code = int.from_bytes(chunk.encode("utf-16-le"), "little")
            u.keybd_event(0, code, 0x0004, 0)
            u.keybd_event(0, code, 0x0004 | 0x0002, 0)
            time.sleep(0.002)

    def key(combo):
        parts = [p.strip() for p in str(combo).split("+") if p.strip()]
        codes = [vk(p) for p in parts]
        for c in codes:
            u.keybd_event(c, 0, 0, 0)
            time.sleep(0.005)
        for c in reversed(codes):
            u.keybd_event(c, 0, 0x0002, 0)
            time.sleep(0.005)

    def cursor():
        pt = ctypes.wintypes.POINT() if hasattr(ctypes, "wintypes") else None
        if pt is None:
            import ctypes.wintypes as wt
            pt = wt.POINT()
        u.GetCursorPos(ctypes.byref(pt))
        return pt.x, pt.y

    return {"move": move, "click": click, "scroll": scroll, "type": type_text, "key": key, "cursor": cursor}


def _mac_input():
    try:
        import Quartz
    except Exception:
        Quartz = None

    if Quartz is not None:
        def move(x, y):
            ev = Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventMouseMoved, (x, y), Quartz.kCGMouseButtonLeft)
            Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev)

        def click(x, y, button="left", count=1):
            move(x, y)
            if button == "right":
                down_ev, up_ev, btn = Quartz.kCGEventRightMouseDown, Quartz.kCGEventRightMouseUp, Quartz.kCGMouseButtonRight
            else:
                down_ev, up_ev, btn = Quartz.kCGEventLeftMouseDown, Quartz.kCGEventLeftMouseUp, Quartz.kCGMouseButtonLeft
            for i in range(int(count or 1)):
                for kind in (down_ev, up_ev):
                    ev = Quartz.CGEventCreateMouseEvent(None, kind, (x, y), btn)
                    Quartz.CGEventSetIntegerValueField(ev, Quartz.kCGMouseEventClickState, (i + 1) if int(count or 1) > 1 else 1)
                    Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev)
                    time.sleep(0.01)
                if i + 1 < int(count or 1):
                    time.sleep(0.06)

        def scroll(dy, x=None, y=None):
            if x is not None and y is not None:
                move(x, y)
            ev = Quartz.CGEventCreateScrollWheelEvent(None, Quartz.kCGScrollEventUnitLine, 1, int(dy / 100.0) or (1 if dy > 0 else -1))
            Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev)

        _KC = {"a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
               "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20,
               "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29, "]": 30,
               "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "enter": 36, "l": 37, "j": 38, "'": 39,
               "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "tab": 48, "space": 49,
               "`": 50, "backspace": 51, "esc": 53, "delete": 117, "home": 115, "end": 119,
               "pageup": 116, "pagedown": 121, "left": 123, "right": 124, "down": 125, "up": 126}
        _MOD = {"ctrl": 0x100000, "control": 0x100000, "shift": 0x20000, "alt": 0x80000, "cmd": 0x100000, "meta": 0x100000}

        def key(combo):
            parts = [p.strip().lower() for p in str(combo).split("+") if p.strip()]
            flags = 0
            main = None
            for p in parts:
                if p in _MOD:
                    flags |= _MOD[p]
                else:
                    main = p
            if main is None:
                return
            code = _KC.get(main)
            if code is None:
                return
            for down in (True, False):
                ev = Quartz.CGEventCreateKeyboardEvent(None, code, down)
                if flags:
                    Quartz.CGEventSetFlags(ev, flags)
                Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev)
                time.sleep(0.005)

        def type_text(text):
            s = str(text)
            # create one key event then set its unicode string in chunks ≤ 20 utf-16 units
            units = s.encode("utf-16-le")
            for i in range(0, len(units), 40):
                chunk = units[i:i + 40]
                text16 = chunk.decode("utf-16-le", errors="ignore")
                for down in (True, False):
                    ev = Quartz.CGEventCreateKeyboardEvent(None, 0, down)
                    Quartz.CGEventKeyboardSetUnicodeString(ev, len(text16.encode("utf-16-le")) // 2, text16)
                    Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev)
                    time.sleep(0.004)

        def cursor():
            loc = Quartz.CGEventGetLocation(Quartz.CGEventCreate(None))
            return loc.x, loc.y

        return {"move": move, "click": click, "scroll": scroll, "type": type_text, "key": key, "cursor": cursor}

    # Fallback: AppleScript via System Events (needs Accessibility permission).
    def osa(script):
        subprocess.run(["osascript", "-e", script], check=True, timeout=15)

    def move(x, y):
        pass  # osascript cannot move the pointer without cliclick

    def click(x, y, button="left", count=1):
        btn = "right" if button == "right" else "left"
        times = int(count or 1)
        osa('tell application "System Events" to repeat %d times\n click at {%s, %s}\n end repeat' % (times, x, y))

    def type_text(text):
        esc = str(text).replace("\\", "\\\\").replace('"', '\\"')
        osa('tell application "System Events" to keystroke "%s"' % esc)

    def key(combo):
        parts = [p.strip().lower() for p in str(combo).split("+") if p.strip()]
        mods = [p for p in parts if p in ("command", "cmd", "shift", "option", "alt", "control", "ctrl")]
        main = [p for p in parts if p not in mods]
        mod = ", ".join({"cmd": "command down", "command": "command down", "shift": "shift down",
                         "option": "option down", "alt": "option down", "control": "control down",
                         "ctrl": "control down"}[m] for m in mods)
        kc = main[-1] if main else ""
        osa('tell application "System Events" to key code 53' if not kc else
            'tell application "System Events" to key code %d using {%s}' % (_KC.get(kc, 53), mod))

    def scroll(dy, x=None, y=None):
        osa('tell application "System Events" to scroll down 1' if dy < 0 else 'tell application "System Events" to scroll up 1')

    def cursor():
        return -1, -1

    return {"move": move, "click": click, "scroll": scroll, "type": type_text, "key": key, "cursor": cursor}


def _linux_input():
    tool = "xdotool" if shutil.which("xdotool") else ("ydotool" if shutil.which("ydotool") else None)

    def run(*args):
        if tool is None:
            raise RuntimeError("no input backend: install xdotool (X11) or ydotool (Wayland)")
        subprocess.run([tool] + list(args), check=True, timeout=15)

    if tool == "xdotool":
        def move(x, y): run("mousemove", str(int(x)), str(int(y)))
        def click(x, y, button="left", count=1):
            if x is not None and y is not None: move(x, y)
            btn = {"left": "1", "middle": "2", "right": "3"}.get(button, "1")
            for _ in range(int(count or 1)):
                run("click", btn); time.sleep(0.05)
        def scroll(dy, x=None, y=None):
            if x is not None and y is not None: move(x, y)
            n = int(abs(dy) / 100.0) or 1
            btn = "4" if dy > 0 else "5"
            for _ in range(n): run("click", btn)
        def type_text(text): run("type", "--delay", "3", "--", str(text))
        def key(combo): run("key", str(combo))
        def cursor():
            r = subprocess.run(["xdotool", "getmouselocation", "--shell"], stdout=subprocess.PIPE, check=True, timeout=10).stdout.decode()
            d = dict(line.split("=", 1) for line in r.strip().splitlines() if "=" in line)
            return int(d.get("X", -1)), int(d.get("Y", -1))
    else:
        # ydotool (Wayland): minimal subset; text typing not supported there.
        def move(x, y): run("mousemove", "--absolute", "-x", str(int(x)), "-y", str(int(y)))
        def click(x, y, button="left", count=1):
            if x is not None and y is not None: move(x, y)
            code = {"left": "0xC0", "right": "0xC1", "middle": "0xC2"}.get(button, "0xC0")
            for _ in range(int(count or 1)): run("click", code)
        def scroll(dy, x=None, y=None):
            if x is not None and y is not None: move(x, y)
            run("mousemove", "--wheel", "-y", "-1" if dy > 0 else "1")
        def type_text(text): run("type", "--", str(text))
        def key(combo): run("key", str(combo))
        def cursor(): return -1, -1

    return {"move": move, "click": click, "scroll": scroll, "type": type_text, "key": key, "cursor": cursor}


def make_input():
    if PLATFORM.startswith("win"):
        return _win_input()
    if PLATFORM == "darwin":
        return _mac_input()
    return _linux_input()


def main():
    try:
        inp = make_input()
    except Exception as e:  # pragma: no cover - surfaced to the Host
        inp = None
        init_error = str(e)
    else:
        init_error = None
    out({"ready": True, "platform": OS_NAME, "input": inp is not None,
         "error": init_error, "python": sys.version.split()[0]})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception as e:
            out({"ok": False, "error": "bad json: %s" % e})
            continue
        rid = req.get("id")
        op = req.get("op")
        try:
            if op == "ping":
                res = {"pong": True}
            elif op == "capture":
                res = capture(req.get("maxWidth", 1400), req.get("quality", 72), bool(req.get("grid", False)))
            elif op == "cursor":
                x, y = inp["cursor"]()
                res = {"x": x, "y": y}
            elif op == "move":
                inp["move"](req["x"], req["y"]); res = {"ok": True}
            elif op == "click":
                inp["click"](req.get("x"), req.get("y"), req.get("button", "left"), req.get("count", 1)); res = {"ok": True}
            elif op == "scroll":
                inp["scroll"](req.get("dy", 0), req.get("x"), req.get("y")); res = {"ok": True}
            elif op == "type":
                inp["type"](req.get("text", "")); res = {"ok": True}
            elif op == "key":
                inp["key"](req.get("keys", "")); res = {"ok": True}
            elif op == "quit":
                out({"id": rid, "ok": True}); break
            else:
                raise ValueError("unknown op: %s" % op)
            out({"id": rid, "ok": True, **res})
        except Exception as e:
            out({"id": rid, "ok": False, "error": str(e)})


if __name__ == "__main__":
    main()
