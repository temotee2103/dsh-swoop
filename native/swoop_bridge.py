#!/usr/bin/env python3
"""Swoop native bridge: one process, JSON lines over stdio.

Request : {"id": 1, "op": "capture", "maxWidth": 1400, "quality": 72}
Response: {"id": 1, "ok": true, "w": 1400, "h": 933, "sw": 3120, "sh": 2080,
           "mime": "image/jpeg", "data": "<base64>"}

Ops: capture, cursor, move, hover, drag, click, scroll, type, key, paste,
foreground, monitors, ping.
Capabilities are reported once at start: {"ready": true, "platform": "win32", ...}.
On Windows the bridge also registers Ctrl+Alt+Esc and emits {"event":"emergency","name":"hotkey"}.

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
import math
import threading

PLATFORM = sys.platform
OS_NAME = "windows" if PLATFORM.startswith("win") else ("macos" if PLATFORM == "darwin" else "linux")


OUT_LOCK = threading.Lock()


def out(obj):
    line = json.dumps(obj, separators=(",", ":")) + "\n"
    with OUT_LOCK:
        sys.stdout.write(line)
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


# ───────────────────────────── foreground / monitors ─────────────────────────────

def _win_foreground():
    import ctypes
    import ctypes.wintypes as wt

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    user32.GetForegroundWindow.argtypes = []
    user32.GetForegroundWindow.restype = wt.HWND
    user32.GetWindowTextLengthW.argtypes = [wt.HWND]
    user32.GetWindowTextLengthW.restype = ctypes.c_int
    user32.GetWindowTextW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
    user32.GetWindowTextW.restype = ctypes.c_int
    user32.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
    user32.GetWindowThreadProcessId.restype = wt.DWORD
    kernel32.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
    kernel32.OpenProcess.restype = wt.HANDLE
    kernel32.QueryFullProcessImageNameW.argtypes = [wt.HANDLE, wt.DWORD, wt.LPWSTR, ctypes.POINTER(wt.DWORD)]
    kernel32.QueryFullProcessImageNameW.restype = wt.BOOL
    kernel32.CloseHandle.argtypes = [wt.HANDLE]
    kernel32.CloseHandle.restype = wt.BOOL

    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        raise RuntimeError("foreground: no foreground window")
    length = user32.GetWindowTextLengthW(hwnd)
    buf = ctypes.create_unicode_buffer(max(1, length + 1))
    if length > 0:
        user32.GetWindowTextW(hwnd, buf, length + 1)
    res = {"title": buf.value, "app": ""}
    pid = wt.DWORD(0)
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    if not pid.value:
        return res
    res["pid"] = int(pid.value)
    handle = kernel32.OpenProcess(0x1000, False, pid.value)  # PROCESS_QUERY_LIMITED_INFORMATION
    if handle:
        try:
            path = ctypes.create_unicode_buffer(32768)
            size = wt.DWORD(len(path))
            if kernel32.QueryFullProcessImageNameW(handle, 0, path, ctypes.byref(size)):
                res["app"] = os.path.basename(path.value)
        finally:
            kernel32.CloseHandle(handle)
    return res


def _foreground_mac():
    script = 'tell application "System Events" to get name of first application process whose frontmost is true'
    try:
        p = subprocess.run(["osascript", "-e", script], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15)
    except Exception as e:
        raise RuntimeError("foreground: osascript failed: %s" % e)
    if p.returncode != 0:
        detail = p.stderr.decode("utf-8", "replace").strip()
        raise RuntimeError("foreground: osascript failed: %s" % (detail or "exit %d" % p.returncode))
    app = p.stdout.decode("utf-8", "replace").strip()
    if not app:
        raise RuntimeError("foreground: osascript returned no application name")
    return {"title": "", "app": app}


def _foreground_linux():
    if not shutil.which("xdotool"):
        raise RuntimeError("foreground: xdotool not found")
    p = subprocess.run(["xdotool", "getactivewindow", "getwindowname"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15)
    if p.returncode != 0:
        detail = p.stderr.decode("utf-8", "replace").strip()
        raise RuntimeError("foreground: xdotool failed: %s" % (detail or "exit %d" % p.returncode))
    res = {"title": p.stdout.decode("utf-8", "replace").rstrip("\r\n"), "app": ""}
    p = subprocess.run(["xdotool", "getactivewindow", "getwindowpid"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15)
    if p.returncode != 0:
        return res
    raw = p.stdout.decode("utf-8", "replace").strip()
    if not raw.isdigit():
        return res
    res["pid"] = int(raw)
    try:
        with open("/proc/%d/comm" % res["pid"], "r", encoding="utf-8", errors="replace") as f:
            res["app"] = f.read().strip()
    except OSError:
        pass
    return res


def foreground():
    if PLATFORM.startswith("win"):
        return _win_foreground()
    if PLATFORM == "darwin":
        return _foreground_mac()
    return _foreground_linux()


def _win_monitors():
    import ctypes
    import ctypes.wintypes as wt

    class MONITORINFO(ctypes.Structure):
        _fields_ = [("cbSize", wt.DWORD), ("rcMonitor", wt.RECT), ("rcWork", wt.RECT), ("dwFlags", wt.DWORD)]

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    MONITORENUMPROC = ctypes.WINFUNCTYPE(wt.BOOL, wt.HMONITOR, wt.HDC, ctypes.POINTER(wt.RECT), wt.LPARAM)
    user32.EnumDisplayMonitors.argtypes = [wt.HDC, ctypes.POINTER(wt.RECT), MONITORENUMPROC, wt.LPARAM]
    user32.EnumDisplayMonitors.restype = wt.BOOL
    user32.GetMonitorInfoW.argtypes = [wt.HMONITOR, ctypes.POINTER(MONITORINFO)]
    user32.GetMonitorInfoW.restype = wt.BOOL

    found = []

    def collect(hmonitor, hdc, rect, lparam):
        info = MONITORINFO()
        info.cbSize = ctypes.sizeof(MONITORINFO)
        if user32.GetMonitorInfoW(hmonitor, ctypes.byref(info)):
            r = info.rcMonitor
            found.append({"x": int(r.left), "y": int(r.top), "w": int(r.right - r.left),
                          "h": int(r.bottom - r.top), "primary": bool(info.dwFlags & 0x1)})
        return 1

    callback = MONITORENUMPROC(collect)
    if not user32.EnumDisplayMonitors(None, None, callback, 0):
        raise OSError("monitors: EnumDisplayMonitors failed (winerror %d)" % ctypes.get_last_error())
    if not found:
        raise RuntimeError("monitors: no monitors found")
    return {"monitors": found}


def monitors():
    if PLATFORM.startswith("win"):
        return _win_monitors()
    raise RuntimeError("monitors: not supported on %s" % OS_NAME)


# ───────────────────────────── input ─────────────────────────────

DRAG_MIN_MS = 50
DRAG_MAX_MS = 3000
DRAG_DEFAULT_MS = 500


def _num(value, name):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("%s must be a number" % name)
    value = float(value)
    if not math.isfinite(value):
        raise ValueError("%s must be finite" % name)
    return value


def parse_point(req):
    if req.get("x") is None or req.get("y") is None:
        raise ValueError("hover needs x and y")
    return _num(req["x"], "x"), _num(req["y"], "y")


def parse_drag(req):
    for k in ("x1", "y1", "x2", "y2"):
        if req.get(k) is None:
            raise ValueError("drag needs x1, y1, x2, y2")
    x1, y1, x2, y2 = (_num(req[k], k) for k in ("x1", "y1", "x2", "y2"))
    d = req.get("duration")
    if d is None:
        duration = DRAG_DEFAULT_MS
    else:
        duration = int(max(DRAG_MIN_MS, min(DRAG_MAX_MS, round(_num(d, "duration")))))
    return x1, y1, x2, y2, duration


def parse_paste(req):
    text = req.get("text")
    if not isinstance(text, str):
        raise ValueError("paste needs text (string)")
    return text


def drag_plan(duration_ms):
    """Steps and delay per step (seconds) for a drag lasting about duration_ms."""
    steps = max(8, int(duration_ms / 20))
    return steps, duration_ms / 1000.0 / steps


def drag_path(x1, y1, x2, y2, steps):
    """Linear drag points; the last one is exactly the end point."""
    for i in range(1, steps + 1):
        t = i / float(steps)
        yield int(round(x1 + (x2 - x1) * t)), int(round(y1 + (y2 - y1) * t))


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

    def drag(x1, y1, x2, y2, duration_ms=DRAG_DEFAULT_MS):
        move(x1, y1)
        u.mouse_event(0x0002, 0, 0, 0, 0)  # left button down
        try:
            steps, delay = drag_plan(duration_ms)
            for px, py in drag_path(x1, y1, x2, y2, steps):
                move(px, py)
                time.sleep(delay)
        finally:
            u.mouse_event(0x0004, 0, 0, 0, 0)  # left button up, even if a step failed

    def clipboard_set(text):
        # 64-bit safe signatures: HANDLE / HGLOBAL / LPVOID are pointers.
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        user32.OpenClipboard.argtypes = [ctypes.c_void_p]
        user32.OpenClipboard.restype = ctypes.c_int
        user32.EmptyClipboard.argtypes = []
        user32.EmptyClipboard.restype = ctypes.c_int
        user32.SetClipboardData.argtypes = [ctypes.c_uint, ctypes.c_void_p]
        user32.SetClipboardData.restype = ctypes.c_void_p
        user32.CloseClipboard.argtypes = []
        user32.CloseClipboard.restype = ctypes.c_int
        k32.GlobalAlloc.argtypes = [ctypes.c_uint, ctypes.c_size_t]
        k32.GlobalAlloc.restype = ctypes.c_void_p
        k32.GlobalLock.argtypes = [ctypes.c_void_p]
        k32.GlobalLock.restype = ctypes.c_void_p
        k32.GlobalUnlock.argtypes = [ctypes.c_void_p]
        k32.GlobalUnlock.restype = ctypes.c_int
        k32.GlobalFree.argtypes = [ctypes.c_void_p]
        k32.GlobalFree.restype = ctypes.c_void_p
        for _ in range(10):
            if user32.OpenClipboard(None):
                break
            time.sleep(0.02)
        else:
            raise OSError("OpenClipboard failed (winerror %d)" % ctypes.get_last_error())
        h = None
        try:
            if not user32.EmptyClipboard():
                raise OSError("EmptyClipboard failed (winerror %d)" % ctypes.get_last_error())
            data = (str(text) + "\0").encode("utf-16-le", "surrogatepass")
            h = k32.GlobalAlloc(0x0002, len(data))  # GMEM_MOVEABLE
            if not h:
                raise OSError("GlobalAlloc failed (winerror %d)" % ctypes.get_last_error())
            p = k32.GlobalLock(h)
            if not p:
                raise OSError("GlobalLock failed (winerror %d)" % ctypes.get_last_error())
            try:
                ctypes.memmove(p, data, len(data))
            finally:
                k32.GlobalUnlock(h)
            if not user32.SetClipboardData(13, h):  # CF_UNICODETEXT
                raise OSError("SetClipboardData failed (winerror %d)" % ctypes.get_last_error())
            h = None  # clipboard owns the block now
        finally:
            if h:
                k32.GlobalFree(h)
            user32.CloseClipboard()

    def paste(text):
        clipboard_set(text)
        key("ctrl+v")

    return {"move": move, "click": click, "scroll": scroll, "type": type_text, "key": key, "cursor": cursor,
            "drag": drag, "paste": paste}


def _mac_input():
    try:
        import Quartz
    except Exception:
        Quartz = None

    _KC = {"a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
           "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20,
           "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29, "]": 30,
           "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "enter": 36, "l": 37, "j": 38, "'": 39,
           "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "tab": 48, "space": 49,
           "`": 50, "backspace": 51, "esc": 53, "delete": 117, "home": 115, "end": 119,
           "pageup": 116, "pagedown": 121, "left": 123, "right": 124, "down": 125, "up": 126}

    def copy_clipboard(text):
        subprocess.run(["pbcopy"], input=str(text).encode("utf-8"), check=True, timeout=15)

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

        def drag(x1, y1, x2, y2, duration_ms=DRAG_DEFAULT_MS):
            def post(kind, x, y):
                ev = Quartz.CGEventCreateMouseEvent(None, kind, (x, y), Quartz.kCGMouseButtonLeft)
                Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev)

            move(x1, y1)
            post(Quartz.kCGEventLeftMouseDown, x1, y1)
            try:
                steps, delay = drag_plan(duration_ms)
                for px, py in drag_path(x1, y1, x2, y2, steps):
                    post(Quartz.kCGEventLeftMouseDragged, px, py)
                    time.sleep(delay)
            finally:
                post(Quartz.kCGEventLeftMouseUp, x2, y2)

        def paste(text):
            copy_clipboard(text)
            key("cmd+v")

        return {"move": move, "click": click, "scroll": scroll, "type": type_text, "key": key, "cursor": cursor,
                "drag": drag, "paste": paste}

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

    def drag(x1, y1, x2, y2, duration_ms=DRAG_DEFAULT_MS):
        raise RuntimeError("unsupported on macos without Quartz (pyobjc); drag not sent")

    def paste(text):
        copy_clipboard(text)
        key("cmd+v")

    return {"move": move, "click": click, "scroll": scroll, "type": type_text, "key": key, "cursor": cursor,
            "drag": drag, "paste": paste}


def _linux_input():
    tool = "xdotool" if shutil.which("xdotool") else ("ydotool" if shutil.which("ydotool") else None)

    def run(*args):
        if tool is None:
            raise RuntimeError("no input backend: install xdotool (X11) or ydotool (Wayland)")
        subprocess.run([tool] + list(args), check=True, timeout=15)

    def copy_clipboard(text, allow_wl=False):
        data = str(text).encode("utf-8")
        if allow_wl and shutil.which("wl-copy"):
            subprocess.run(["wl-copy"], input=data, check=True, timeout=15)
        elif shutil.which("xclip"):
            subprocess.run(["xclip", "-selection", "clipboard"], input=data, check=True, timeout=15)
        elif shutil.which("xsel"):
            subprocess.run(["xsel", "--clipboard", "--input"], input=data, check=True, timeout=15)
        else:
            raise RuntimeError("unsupported on linux: paste needs xclip or xsel" + (" or wl-copy" if allow_wl else ""))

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
        def drag(x1, y1, x2, y2, duration_ms=DRAG_DEFAULT_MS):
            run("mousemove", "--sync", str(int(x1)), str(int(y1)))
            run("mousedown", "1")
            try:
                steps, delay = drag_plan(duration_ms)
                for px, py in drag_path(x1, y1, x2, y2, steps):
                    run("mousemove", "--sync", str(px), str(py))
                    time.sleep(delay)
            finally:
                run("mouseup", "1")
        def paste(text):
            copy_clipboard(text)
            key("ctrl+v")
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
        def drag(x1, y1, x2, y2, duration_ms=DRAG_DEFAULT_MS):
            run("mousemove", "--absolute", "-x", str(int(x1)), "-y", str(int(y1)))
            run("click", "0x40")  # left button down
            try:
                steps, delay = drag_plan(duration_ms)
                for px, py in drag_path(x1, y1, x2, y2, steps):
                    run("mousemove", "--absolute", "-x", str(px), "-y", str(py))
                    time.sleep(delay)
            finally:
                run("click", "0x80")  # left button up
        def paste(text):
            if tool is None:
                raise RuntimeError("no input backend: install xdotool (X11) or ydotool (Wayland)")
            copy_clipboard(text, allow_wl=True)
            key("ctrl+v")

    return {"move": move, "click": click, "scroll": scroll, "type": type_text, "key": key, "cursor": cursor,
            "drag": drag, "paste": paste}


def make_input():
    if PLATFORM.startswith("win"):
        return _win_input()
    if PLATFORM == "darwin":
        return _mac_input()
    return _linux_input()


# ───────────────────────────── global hotkey ─────────────────────────────

HOTKEY_ID = 1
HOTKEY_MODS = 0x0003        # MOD_CONTROL | MOD_ALT
HOTKEY_VK = 0x1B            # VK_ESCAPE
WM_HOTKEY = 0x0312
WM_QUIT = 0x0012

_HOTKEY_THREAD = None
_HOTKEY_TID = None


def _stderr(msg):
    try:
        sys.stderr.write(msg + "\n")
        sys.stderr.flush()
    except Exception:
        pass


def start_hotkey():
    """Windows: register Ctrl+Alt+Esc on a background thread and listen for WM_HOTKEY."""
    global _HOTKEY_THREAD, _HOTKEY_TID
    if not PLATFORM.startswith("win"):
        return
    import ctypes
    import ctypes.wintypes as wt

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    user32.RegisterHotKey.argtypes = [wt.HWND, ctypes.c_int, wt.UINT, wt.UINT]
    user32.RegisterHotKey.restype = wt.BOOL
    user32.UnregisterHotKey.argtypes = [wt.HWND, ctypes.c_int]
    user32.UnregisterHotKey.restype = wt.BOOL
    user32.GetMessageW.argtypes = [ctypes.POINTER(wt.MSG), wt.HWND, wt.UINT, wt.UINT]
    user32.GetMessageW.restype = ctypes.c_int
    kernel32.GetCurrentThreadId.restype = wt.DWORD

    registered = threading.Event()

    def worker():
        global _HOTKEY_TID
        _HOTKEY_TID = int(kernel32.GetCurrentThreadId())
        try:
            ok = bool(user32.RegisterHotKey(None, HOTKEY_ID, HOTKEY_MODS, HOTKEY_VK))
            error = ctypes.get_last_error() if not ok else 0
        except Exception as e:
            ok = False
            error = e
        if not ok:
            _stderr("swoop bridge: RegisterHotKey Ctrl+Alt+Esc failed (winerror %s); global emergency hotkey disabled" % error)
            registered.set()
            return
        registered.set()
        try:
            msg = wt.MSG()
            while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                if msg.message == WM_HOTKEY and msg.wParam == HOTKEY_ID:
                    out({"event": "emergency", "name": "hotkey"})
        finally:
            user32.UnregisterHotKey(None, HOTKEY_ID)

    _HOTKEY_THREAD = threading.Thread(target=worker, name="swoop-hotkey", daemon=True)
    _HOTKEY_THREAD.start()
    registered.wait(timeout=2)


def stop_hotkey():
    global _HOTKEY_THREAD
    thread, tid = _HOTKEY_THREAD, _HOTKEY_TID
    _HOTKEY_THREAD = None
    if thread is None or not thread.is_alive() or not PLATFORM.startswith("win"):
        return
    try:
        import ctypes
        ctypes.windll.user32.PostThreadMessageW(tid, WM_QUIT, 0, 0)
    except Exception:
        pass
    thread.join(timeout=1)


def main():
    try:
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    try:
        inp = make_input()
    except Exception as e:  # pragma: no cover - surfaced to the Host
        inp = None
        init_error = str(e)
    else:
        init_error = None
    try:
        start_hotkey()
    except Exception as e:
        _stderr("swoop bridge: hotkey setup failed: %s" % e)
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
        if not isinstance(req, dict):
            out({"ok": False, "error": "bad request: expected a JSON object"})
            continue
        rid = req.get("id")
        op = req.get("op")
        try:
            if op == "ping":
                res = {"pong": True}
            elif op == "foreground":
                res = foreground()
            elif op == "monitors":
                res = monitors()
            elif op == "capture":
                res = capture(req.get("maxWidth", 1400), req.get("quality", 72), bool(req.get("grid", False)))
            elif op == "cursor":
                x, y = inp["cursor"]()
                res = {"x": x, "y": y}
            elif op == "move":
                inp["move"](req["x"], req["y"]); res = {"ok": True}
            elif op == "hover":
                x, y = parse_point(req)
                inp["move"](x, y); res = {"ok": True}
            elif op == "drag":
                x1, y1, x2, y2, duration = parse_drag(req)
                inp["drag"](x1, y1, x2, y2, duration); res = {"ok": True}
            elif op == "paste":
                inp["paste"](parse_paste(req)); res = {"ok": True}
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
    stop_hotkey()


if __name__ == "__main__":
    main()
