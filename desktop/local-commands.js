'use strict';

/**
 * Pure local quick-command parser for the Swoop desktop bar.
 *
 * parseLocalCommand(text, ctx) returns a plain command object, or null when the
 * input is not a local quick command (invalid, empty, or too long).
 *
 * ctx = { now: epoch ms, lastScroll: { dir: 'up'|'down', at: epoch ms } | null,
 *         platform: 'win32' | 'darwin' | 'linux' }
 *
 * Commands (English / 中文 / Bahasa Melayu):
 *   scroll down|up [n]        向下滚动 [n]             skrol bawah|atas [n]
 *   scroll down|up a bit      向下|向上滚动一点         skrol bawah|atas sikit
 *   scroll a bit more         再滚动一点 / 再滚一点     sikit lagi / skrol sikit lagi
 *       (direction-less "a bit more" repeats the last scroll direction if that
 *        scroll happened less than 15 s ago; otherwise it defaults to down)
 *   click / double click      点击 / 双击              klik / klik dua kali
 *   type <text>               输入 <text>              taip <text>
 *   press <combo>             按键 <combo>             tekan <combo>
 *   show label <text>         显示标签 <text>          tunjuk label <text>
 *   screenshot                截图                     tangkapan skrin
 *   open <app>                打开 <app>               buka <app>
 *       apps: downloads, files, calculator, notepad, settings (+ aliases)
 */

const SCROLL_STEP = 600; // bridge pixel delta per explicit step (positive = up)
const SCROLL_BIT = 240; // one "a bit" nudge
const SCROLL_MAX_STEPS = 20;
const CONTEXT_TTL_MS = 15000;
const MAX_INPUT_LENGTH = 4000;

/** alias (lowercase) -> canonical app id */
const APP_ALIASES = Object.freeze({
  // downloads
  'downloads': 'downloads', 'download': 'downloads', 'download folder': 'downloads', 'downloads folder': 'downloads',
  'my downloads': 'downloads', '下载': 'downloads', '下载文件夹': 'downloads', '下载目录': 'downloads',
  'muat turun': 'downloads', 'folder muat turun': 'downloads', 'fail muat turun': 'downloads',
  // files
  'files': 'files', 'file': 'files', 'file manager': 'files', 'file explorer': 'files', 'explorer': 'files',
  '文件': 'files', '文件管理器': 'files', '资源管理器': 'files', '我的文件': 'files',
  'fail': 'files', 'pengurus fail': 'files', 'penjelajah fail': 'files',
  // calculator
  'calculator': 'calculator', 'calc': 'calculator', '计算器': 'calculator', '计算机': 'calculator', 'kalkulator': 'calculator',
  // notepad
  'notepad': 'notepad', 'note pad': 'notepad', '记事本': 'notepad', 'nota': 'notepad',
  // settings
  'settings': 'settings', 'setting': 'settings', 'preferences': 'settings', '设置': 'settings', '设定': 'settings',
  '系统设置': 'settings', 'tetapan': 'settings', 'seting': 'settings',
});

const KEY_ALIASES = Object.freeze({
  control: 'ctrl',
  return: 'enter',
  escape: 'esc',
  del: 'delete',
});

const NAMED_KEYS = new Set([
  'ctrl', 'shift', 'alt', 'win', 'cmd', 'meta',
  'enter', 'esc', 'tab', 'backspace', 'delete', 'space',
  'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown',
]);

/**
 * Normalise a key chord for native/swoop_bridge.py's `key` op.
 * `primary` maps to cmd on macOS and ctrl everywhere else.
 * Returns null for unknown keys or malformed chords.
 */
function normalizeKeys(combo, platform) {
  if (typeof combo !== 'string') return null;
  const raw = combo.trim();
  if (!raw || raw.length > 80) return null;
  const parts = raw.split('+').map((p) => p.trim().toLowerCase());
  if (parts.some((p) => !p)) return null;
  const mac = platform === 'darwin';
  const out = [];
  for (const part of parts) {
    let k = KEY_ALIASES[part] || part;
    if (k === 'primary') k = mac ? 'cmd' : 'ctrl';
    else if (k === 'win' || k === 'meta') k = mac ? 'cmd' : k;
    const known = NAMED_KEYS.has(k) || /^f([1-9]|1[0-2])$/.test(k) || /^[a-z0-9]$/.test(k);
    if (!known) return null;
    out.push(k);
  }
  return out.join('+');
}

// Explicit-direction "a bit" nudges; checked before the numeric scroll form.
const SCROLL_BIT_EXPLICIT = [
  { dir: 'down', re: /^(?:scroll\s+down\s+a\s+(?:bit|little)|skrol\s+(?:ke\s+)?bawah\s+sikit|向下滚动?一点|往下滚动?一点)$/ },
  { dir: 'up', re: /^(?:scroll\s+up\s+a\s+(?:bit|little)|skrol\s+(?:ke\s+)?atas\s+sikit|向上滚动?一点|往上滚动?一点)$/ },
];

// Direction-less "a bit more": repeat the recent scroll direction.
const SCROLL_BIT_CONTEXT = /^(?:再滚动?一点|再滚一点|多滚一点|继续滚动?一点|滚动?一点|滚一点|滚一下|(?:scroll|skrol)\s+(?:a\s+bit\s+more|a\s+little\s+more|more)|skrol\s+(?:sikit(?:\s+lagi)?|lagi)|sikit\s+lagi)$/;

const SCROLL_NUMERIC = [
  { dir: 'down', re: /^(?:scroll\s+down|skrol\s+(?:ke\s+)?bawah|向下滚动?|下滚)\s*(\d+)?$/ },
  { dir: 'up', re: /^(?:scroll\s+up|skrol\s+(?:ke\s+)?atas|向上滚动?|上滚)\s*(\d+)?$/ },
];

function scrollDirFromContext(ctx) {
  if (!ctx || typeof ctx !== 'object') return null;
  const last = ctx.lastScroll;
  if (!last || typeof last !== 'object') return null;
  if (last.dir !== 'up' && last.dir !== 'down') return null;
  if (!Number.isFinite(last.at) || !Number.isFinite(ctx.now)) return null;
  const age = ctx.now - last.at;
  if (age < 0 || age >= CONTEXT_TTL_MS) return null;
  return last.dir;
}

function scrollResult(dir, amount) {
  return { type: 'scroll', dy: (dir === 'down' ? -1 : 1) * amount };
}

function parseLocalCommand(input, ctx) {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw || raw.length > MAX_INPUT_LENGTH) return null;

  // Text-carrying commands keep the user's original casing and spacing.
  let m = /^(?:type|taip|输入|打字)\s+([\s\S]+)$/i.exec(raw);
  if (m) {
    const text = m[1];
    return text.length > 0 ? { type: 'type', text } : null;
  }

  m = /^(?:show\s+label|tunjuk\s+label|papar\s+label|显示标签|显示文字)\s+([\s\S]+)$/i.exec(raw);
  if (m) {
    const text = m[1].trim();
    return text.length > 0 ? { type: 'label', text } : null;
  }

  m = /^(?:press|tekan|按键|按下|按)\s+([\s\S]+)$/i.exec(raw);
  if (m) {
    const keys = normalizeKeys(m[1], ctx && ctx.platform);
    return keys ? { type: 'press', keys } : null;
  }

  // Fixed-vocabulary commands match case-insensitively with collapsed spaces.
  const s = raw.replace(/\s+/g, ' ').toLowerCase();

  const openEn = /^(?:open|buka)\s+([\s\S]+)$/i.exec(raw) || /^(?:打开|开启)\s*([\s\S]+)$/i.exec(raw);
  if (openEn) {
    const alias = openEn[1].trim().toLowerCase().replace(/\s+/g, ' ');
    const app = APP_ALIASES[alias];
    return app ? { type: 'open', app } : null;
  }

  if (/^(?:double[\s-]?click|klik\s+dua\s+kali|双击)$/.test(s)) return { type: 'click', count: 2 };
  if (/^(?:click|klik|点击|单击|点一下)$/.test(s)) return { type: 'click', count: 1 };

  if (/^(?:screenshot|take\s+(?:a\s+)?screenshot|capture\s+(?:the\s+)?screen|tangkap(?:an)?\s+(?:layar|skrin)|skrin\s+tangkapan|截图|截屏|屏幕截图)$/.test(s)) {
    return { type: 'screenshot' };
  }

  for (const rule of SCROLL_BIT_EXPLICIT) {
    if (rule.re.test(s)) return scrollResult(rule.dir, SCROLL_BIT);
  }
  if (SCROLL_BIT_CONTEXT.test(s)) {
    return scrollResult(scrollDirFromContext(ctx) || 'down', SCROLL_BIT);
  }
  for (const rule of SCROLL_NUMERIC) {
    const mm = rule.re.exec(s);
    if (!mm) continue;
    let steps = 1;
    if (mm[1] !== undefined) {
      steps = Number.parseInt(mm[1], 10);
      if (!Number.isFinite(steps)) return null;
      if (steps < 1) steps = 1;
      if (steps > SCROLL_MAX_STEPS) steps = SCROLL_MAX_STEPS;
    }
    return scrollResult(rule.dir, SCROLL_STEP * steps);
  }

  return null;
}

module.exports = {
  parseLocalCommand,
  normalizeKeys,
  APP_ALIASES,
  SCROLL_STEP,
  SCROLL_BIT,
  SCROLL_MAX_STEPS,
  CONTEXT_TTL_MS,
  MAX_INPUT_LENGTH,
};
