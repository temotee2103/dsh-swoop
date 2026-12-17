'use strict';

// Standalone Electron shell for Swoop's local quick commands.
// No DSH and no model: commands are parsed locally and sent as JSON lines to
// native/swoop_bridge.py (or launched directly with child_process for apps).

const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, screen, clipboard, nativeImage } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { spawn, execFile } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { parseLocalCommand } = require('./local-commands.js');

const BAR_WIDTH = 560;
const BAR_HEIGHT = 64;
const BAR_TOP = 12;
const LABEL_MS = 2000;
const LABEL_WIDTH = 520;
const LABEL_HEIGHT = 56;
const MAX_IPC_TEXT = 4000;

const ICON_PATH = path.join(__dirname, 'icon.png');
const BRIDGE_SCRIPT = path.join(__dirname, '..', 'native', 'swoop_bridge.py');
const PYTHON = process.env.SWOOP_PYTHON || process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const AUTOCLOSE_MS = Number(process.env.SWOOP_DESKTOP_AUTOCLOSE_MS || 0);

const TRAY_TEXT = {
  zh: { tooltip: 'Swoop 桌面快命令', toggle: '显示 / 隐藏', stop: '停止', autostart: '开机自启', quit: '退出' },
  en: { tooltip: 'Swoop quick commands', toggle: 'Show / Hide', stop: 'Stop', autostart: 'Start with system', quit: 'Quit' },
};

let lang = 'en';
let barWin = null;
let tray = null;
let labelWin = null;
let labelTimer = null;
let scrollCtx = null; // { dir: 'up' | 'down', at: epoch ms } — source for "a bit more"
let runToken = 0; // bumped by every command and by stop; stale runs stay silent
let rendererAlive = false;
let quitting = false;

// ───────────────────────────── native bridge client ─────────────────────────────

class Bridge {
  constructor() {
    this.proc = null;
    this.buf = '';
    this.nextId = 1;
    this.pending = new Map();
    this.stderr = '';
  }

  start() {
    if (this.proc) return;
    const proc = spawn(PYTHON, ['-u', BRIDGE_SCRIPT], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });
    this.proc = proc;
    this.buf = '';
    this.stderr = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => this.onData(proc, chunk));
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => { this.stderr = (this.stderr + chunk).slice(-2000); });
    proc.stdin.on('error', () => { /* handled by exit/error */ });
    proc.on('error', (err) => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.failAll(new Error(`python (${PYTHON}) failed: ${err.message}`));
    });
    proc.on('exit', (code, signal) => {
      if (this.proc !== proc) return;
      this.proc = null;
      const tail = this.stderr.trim().split(/\r?\n/).slice(-2).join(' | ');
      this.failAll(new Error(`bridge exited (${code ?? signal})${tail ? ': ' + tail : ''}`));
    });
  }

  onData(proc, chunk) {
    if (this.proc !== proc) return;
    this.buf += chunk;
    let idx;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, idx).trim();
      this.buf = this.buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (!msg || typeof msg !== 'object') continue;
      if (msg.event === 'emergency') { stopEverything(); continue; }
      if (msg.ready === true) continue; // capability banner has no id
      if (msg.id == null) continue;
      const p = this.pending.get(msg.id);
      if (!p) continue;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok === false) p.reject(new Error(msg.error || 'bridge error'));
      else p.resolve(msg);
    }
  }

  request(op, params = {}, timeoutMs = 10000) {
    try {
      this.start();
    } catch (err) {
      return Promise.reject(new Error(`cannot start python (${PYTHON}): ${err.message}`));
    }
    const proc = this.proc;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error(`bridge timeout after ${timeoutMs} ms (${op})`));
        if (this.proc === proc) this.kill('bridge timeout');
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        proc.stdin.write(JSON.stringify({ id, op, ...params }) + '\n');
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(new Error(`bridge write failed: ${err.message}`));
      }
    });
  }

  failAll(err) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  kill(reason = 'stopped') {
    this.failAll(new Error(reason));
    if (!this.proc) return;
    const proc = this.proc;
    this.proc = null;
    try { proc.kill(); } catch { /* already gone */ }
  }
}

const bridge = new Bridge();

// ───────────────────────────── app launcher ─────────────────────────────

const WIN_APPS = {
  downloads: ['explorer.exe', 'shell:Downloads'],
  files: ['explorer.exe'],
  calculator: ['calc'],
  notepad: ['notepad'],
  settings: ['ms-settings:'],
};
const MAC_APPS = {
  downloads: ['open', path.join(os.homedir(), 'Downloads')],
  files: ['open', os.homedir()],
  calculator: ['open', '-a', 'Calculator'],
  notepad: ['open', '-a', 'TextEdit'],
  settings: ['open', 'x-apple.systempreferences:'],
};
const LINUX_APPS = {
  downloads: ['xdg-open', path.join(os.homedir(), 'Downloads')],
  files: ['xdg-open', os.homedir()],
  calculator: ['gnome-calculator'],
  notepad: ['gedit'],
  settings: ['gnome-control-center'],
};

function openApp(appId) {
  return new Promise((resolve, reject) => {
    let file;
    let args;
    if (process.platform === 'win32') {
      const target = WIN_APPS[appId];
      if (!target) return reject(new Error(`unknown app: ${appId}`));
      file = process.env.ComSpec || 'cmd.exe';
      args = ['/c', 'start', '', ...target];
    } else {
      const table = process.platform === 'darwin' ? MAC_APPS : LINUX_APPS;
      const cmd = table[appId];
      if (!cmd) return reject(new Error(`unknown app: ${appId}`));
      [file, ...args] = cmd;
    }
    try {
      execFile(file, args, { windowsHide: true, timeout: 6000 }, (err) => (err ? reject(err) : resolve()));
    } catch (err) {
      reject(err);
    }
  });
}

// ───────────────────────────── command execution ─────────────────────────────

async function runCommand(text) {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const cmd = parseLocalCommand(text, { now: Date.now(), lastScroll: scrollCtx, platform: process.platform });
  if (!cmd) return { ok: true, kind: 'nonlocal', ms: elapsed() };

  const token = ++runToken;
  const live = () => token === runToken;
  try {
    let detail;
    switch (cmd.type) {
      case 'scroll':
        await bridge.request('scroll', { dy: cmd.dy }, 8000);
        if (!live()) return { ok: false, kind: 'stopped', ms: elapsed() };
        scrollCtx = { dir: cmd.dy < 0 ? 'down' : 'up', at: Date.now() };
        detail = cmd.dy < 0 ? 'down' : 'up';
        break;
      case 'click':
        await bridge.request('click', { count: cmd.count }, 8000);
        detail = cmd.count === 2 ? 'double' : 'single';
        break;
      case 'type':
        // Keystrokes go to the focused window: hide the bar so focus returns to the user's app.
        await withBarHidden(() => bridge.request('type', { text: cmd.text }, 20000), live);
        break;
      case 'press':
        await withBarHidden(() => bridge.request('key', { keys: cmd.keys }, 10000), live);
        break;
      case 'label':
        showLabel(cmd.text);
        break;
      case 'screenshot': {
        let res;
        await withBarHidden(async () => {
          res = await bridge.request('capture', { maxWidth: 8192, quality: 95 }, 20000);
        }, live);
        if (!live()) return { ok: false, kind: 'stopped', ms: elapsed() };
        const img = nativeImage.createFromBuffer(Buffer.from(String(res.data || ''), 'base64'));
        if (img.isEmpty()) throw new Error('capture returned no image');
        clipboard.writeImage(img);
        break;
      }
      case 'open':
        await openApp(cmd.app);
        detail = cmd.app;
        break;
      default:
        return { ok: true, kind: 'nonlocal', ms: elapsed() };
    }
    if (!live()) return { ok: false, kind: 'stopped', ms: elapsed() };
    return { ok: true, kind: cmd.type, detail, ms: elapsed() };
  } catch (err) {
    if (!live()) return { ok: false, kind: 'stopped', ms: elapsed() };
    return { ok: false, kind: 'error', ms: elapsed(), message: String((err && err.message) || err) };
  }
}

async function withBarHidden(work, stillValid) {
  const win = barWin;
  const hidden = !!(win && !win.isDestroyed() && win.isVisible());
  if (hidden) {
    win.hide();
    // Let the OS hand focus (or the repaint) back to the user's window first.
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  try {
    return await work();
  } finally {
    if (hidden && win && !win.isDestroyed() && stillValid() && !win.isVisible()) {
      win.show();
      win.focus();
    }
  }
}

function stopEverything() {
  runToken++;
  scrollCtx = null;
  bridge.kill('stopped');
  closeLabel();
  if (barWin && !barWin.isDestroyed()) barWin.hide();
}

// ───────────────────────────── windows ─────────────────────────────

function primaryArea() {
  return screen.getPrimaryDisplay().workArea;
}

function positionBar() {
  if (!barWin || barWin.isDestroyed()) return;
  const area = primaryArea();
  barWin.setPosition(
    Math.round(area.x + (area.width - BAR_WIDTH) / 2),
    Math.round(area.y + BAR_TOP),
    false,
  );
}

function createBar() {
  barWin = new BrowserWindow({
    width: BAR_WIDTH,
    height: BAR_HEIGHT,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    title: 'Swoop',
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  positionBar();
  barWin.setAlwaysOnTop(true, 'screen-saver');
  if (process.platform !== 'win32') barWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  barWin.loadFile(path.join(__dirname, 'bar.html'));
  barWin.once('ready-to-show', () => { if (!quitting) showBar(true); });
  barWin.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      barWin.hide();
    }
  });
  barWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  barWin.webContents.on('will-navigate', (event) => event.preventDefault());
  barWin.webContents.on('render-process-gone', (_event, details) => {
    console.error('[swoop-desktop] renderer gone: ' + (details && details.reason));
  });
}

function showBar(reset = true) {
  if (!barWin || barWin.isDestroyed()) return;
  if (!barWin.isVisible()) {
    positionBar();
    barWin.show();
  }
  barWin.focus();
  if (reset) barWin.webContents.send('swoop:shown');
}

function hideBar() {
  if (barWin && !barWin.isDestroyed()) barWin.hide();
}

function toggleBar() {
  if (!barWin || barWin.isDestroyed()) return;
  if (barWin.isVisible()) hideBar();
  else showBar(true);
}

// ───────────────────────────── temporary top label ─────────────────────────────

const LABEL_CSS = [
  'html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden;user-select:none;}',
  'body{padding:4px;box-sizing:border-box;font-family:"Segoe UI Variable Text","Segoe UI","Microsoft YaHei UI","PingFang SC",system-ui,sans-serif;}',
  '.pill{height:48px;line-height:48px;padding:0 22px;box-sizing:border-box;border-radius:24px;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;',
  'font-size:15px;font-weight:600;letter-spacing:.2px;color:#eaf2ff;background:linear-gradient(180deg,rgba(18,26,43,.94),rgba(8,12,22,.94));',
  'border:1px solid rgba(96,165,250,.5);box-shadow:0 8px 28px rgba(0,0,0,.5),0 0 26px rgba(59,130,246,.4);}',
].join('');

function escHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function closeLabel() {
  if (labelTimer) {
    clearTimeout(labelTimer);
    labelTimer = null;
  }
  const win = labelWin;
  labelWin = null;
  if (win && !win.isDestroyed()) win.destroy();
}

function showLabel(text) {
  closeLabel();
  const win = new BrowserWindow({
    width: LABEL_WIDTH,
    height: LABEL_HEIGHT,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    title: 'Swoop label',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  labelWin = win;
  const area = primaryArea();
  win.setPosition(
    Math.round(area.x + (area.width - LABEL_WIDTH) / 2),
    Math.round(area.y + BAR_TOP + BAR_HEIGHT + 4),
    false,
  );
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true);
  const html = '<!doctype html><html><head><meta charset="utf-8"><style>' + LABEL_CSS + '</style></head><body><div class="pill">' + escHtml(text) + '</div></body></html>';
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  win.once('ready-to-show', () => {
    if (labelWin !== win) return;
    win.showInactive();
    labelTimer = setTimeout(() => { if (labelWin === win) closeLabel(); }, LABEL_MS);
  });
  win.on('closed', () => {
    if (labelWin === win) {
      labelWin = null;
      if (labelTimer) {
        clearTimeout(labelTimer);
        labelTimer = null;
      }
    }
  });
}

// ───────────────────────────── tray / shortcuts / login item ─────────────────────────────

function loginItemOptions(on) {
  const opts = { openAtLogin: !!on };
  if (process.platform === 'win32' && !app.isPackaged) {
    // Unpackaged runs must point at electron.exe plus the app directory.
    opts.path = process.execPath;
    opts.args = [app.getAppPath()];
  }
  return opts;
}

function currentAutoStart() {
  try { return !!app.getLoginItemSettings(loginItemOptions(false)).openAtLogin; } catch { return false; }
}

function applyAutoStart(enabled) {
  try {
    app.setLoginItemSettings(loginItemOptions(enabled));
  } catch (err) {
    console.error('[swoop-desktop] setLoginItemSettings failed: ' + err.message);
    return false;
  }
  return currentAutoStart();
}

function refreshTray() {
  if (!tray) return;
  const t = TRAY_TEXT[lang];
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t.toggle, click: () => toggleBar() },
    { label: t.stop, click: () => stopEverything() },
    { type: 'separator' },
    {
      label: t.autostart,
      type: 'checkbox',
      checked: currentAutoStart(),
      click: (item) => { applyAutoStart(item.checked); refreshTray(); },
    },
    { type: 'separator' },
    { label: t.quit, click: () => { quitting = true; app.quit(); } },
  ]));
}

function createTray() {
  tray = new Tray(ICON_PATH);
  tray.setToolTip(TRAY_TEXT[lang].tooltip);
  refreshTray();
  tray.on('double-click', () => showBar(true));
}

function registerShortcuts() {
  let ok = false;
  try {
    ok = globalShortcut.register('Control+Space', toggleBar);
  } catch (err) {
    console.error('[swoop-desktop] shortcut register threw: ' + err.message);
  }
  if (!ok) {
    console.warn('[swoop-desktop] global shortcut Ctrl+Space unavailable; use the tray icon to show/hide.');
  } else {
    console.log('[swoop-desktop] global shortcut Ctrl+Space registered');
  }
  return ok;
}

// ───────────────────────────── IPC ─────────────────────────────

function fromBar(event) {
  return !!(barWin && !barWin.isDestroyed() && event.sender === barWin.webContents);
}

function registerIpc() {
  ipcMain.handle('swoop:env', (event) => {
    if (!fromBar(event)) throw new Error('forbidden');
    rendererAlive = true;
    return { lang, platform: process.platform };
  });
  ipcMain.handle('swoop:submit', async (event, text) => {
    if (!fromBar(event)) throw new Error('forbidden');
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_IPC_TEXT) {
      return { ok: false, kind: 'error', ms: 0, message: 'invalid input' };
    }
    return runCommand(text);
  });
  ipcMain.handle('swoop:stop', (event) => {
    if (!fromBar(event)) throw new Error('forbidden');
    stopEverything();
    return { ok: true };
  });
}

// ───────────────────────────── self-test / lifecycle ─────────────────────────────

function selfTestLog(line) {
  console.log(line);
  const out = process.env.SWOOP_DESKTOP_SELFTEST_OUT;
  if (out) {
    try { fs.appendFileSync(out, line + '\n', 'utf8'); } catch { /* best effort */ }
  }
}

async function runSelfTest() {
  let failed = false;
  try {
    await new Promise((r) => setTimeout(r, 900));
    if (!rendererAlive) throw new Error('bar renderer did not call swoop:env (bar.js may not have run)');
    selfTestLog('[swoop-desktop] selftest renderer=alive');
    const shotPath = process.env.SWOOP_DESKTOP_SELFTEST_SHOT;
    if (shotPath) {
      const shot = await barWin.webContents.capturePage();
      fs.writeFileSync(shotPath, shot.toPNG());
      selfTestLog('[swoop-desktop] selftest shot=' + shotPath + ' size=' + JSON.stringify(shot.getSize()));
    }
    const pong = await bridge.request('ping', {}, 5000);
    selfTestLog('[swoop-desktop] selftest bridge ping=' + JSON.stringify(pong));
    // Drive the real bar UI path: renderer keydown -> preload -> IPC -> parser -> main -> status text.
    const probe = await barWin.webContents.executeJavaScript(`(async () => {
      const input = document.getElementById('cmd');
      const status = document.getElementById('status');
      input.value = 'show label Swoop self-test';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline && status.dataset.kind === 'busy') await new Promise((r) => setTimeout(r, 20));
      return { text: status.textContent, kind: status.dataset.kind, input: input.value };
    })()`);
    selfTestLog('[swoop-desktop] selftest ui=' + JSON.stringify(probe) + ' window=' + !!labelWin);
    if (!probe || probe.kind !== 'ok' || !/\d+ ms/.test(probe.text) || !labelWin) throw new Error('bar submit path did not produce a label + ms status');
    await new Promise((r) => setTimeout(r, LABEL_MS + 400));
    if (labelWin) throw new Error('label window still open after ' + LABEL_MS + ' ms');
    selfTestLog('[swoop-desktop] selftest label auto-closed=true');
  } catch (err) {
    failed = true;
    selfTestLog('[swoop-desktop] selftest FAILED: ' + ((err && err.message) || err));
  }
  quitting = true;
  bridge.kill('selftest');
  closeLabel();
  app.exit(failed ? 1 : 0);
}

function onReady() {
  app.setAppUserModelId('com.dsh.swoop.desktop');
  lang = app.getLocale().toLowerCase().startsWith('zh') ? 'zh' : 'en';
  registerIpc();
  createBar();
  createTray();
  registerShortcuts();
  if (process.env.SWOOP_AUTOSTART === '1') applyAutoStart(true);
  else if (process.env.SWOOP_AUTOSTART === '0') applyAutoStart(false);
  console.log(`[swoop-desktop] ready lang=${lang} platform=${process.platform} electron=${process.versions.electron}`);
  if (AUTOCLOSE_MS > 0) {
    setTimeout(() => { quitting = true; app.quit(); }, AUTOCLOSE_MS);
  }
  if (process.env.SWOOP_DESKTOP_SELFTEST === '1') runSelfTest();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showBar(true));
  app.on('window-all-closed', () => { /* tray app keeps running */ });
  app.on('activate', () => showBar(true));
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    bridge.kill('quit');
    closeLabel();
  });
  app.whenReady().then(onReady).catch((err) => {
    console.error('[swoop-desktop] startup failed: ' + ((err && err.message) || err));
    app.exit(1);
  });
}
