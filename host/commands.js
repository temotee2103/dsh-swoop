/** Pure matchers for local (no-model) Swoop commands: scroll / click / type / press. */

const SCROLL_DEFAULT = 600;
const SCROLL_MIN = 1;
const SCROLL_MAX = 3000;
const SCROLL_STEP = 200;

function norm(text) {
  return String(text).trim().replace(/\s+/g, ' ').replace(/[。.!！?？]+$/g, '').trim().toLowerCase();
}

function amountIn(raw) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= SCROLL_MIN && n <= SCROLL_MAX ? n : null;
}

function scrollCmd(direction, amount) {
  return { kind: 'scroll', direction, amount, dy: direction === 'down' ? -amount : amount };
}

/**
 * Match one local command. Returns null when the text is not a local command
 * (or carries an invalid argument such as an out-of-range scroll amount).
 *
 * Shapes:
 *   { kind: 'scroll', direction: 'down'|'up', amount, dy }
 *   { kind: 'scroll-more', amount: 200 }   // engine resolves direction from the last scroll within 15s
 *   { kind: 'click' } | { kind: 'double-click' }
 *   { kind: 'type', text }
 *   { kind: 'press', keys }                // primary → ctrl (win/linux) or cmd (darwin)
 */
export function matchLocalCommand(text, platform = process.platform) {
  if (typeof text !== 'string') return null;
  const raw = text.trim();
  if (!raw) return null;
  let m;

  // type keeps the payload's case and inner spacing; only the keyword is case-insensitive.
  // Whitespace is required after Chinese verbs too, so an instruction like "输入文字" stays a model task.
  if ((m = raw.match(/^(?:type|taip)\s+([\s\S]+)$/i)) || (m = raw.match(/^(?:输入|打字|键入)\s+([\s\S]+)$/))) {
    const payload = m[1].trim();
    return payload ? { kind: 'type', text: payload } : null;
  }

  const t = norm(raw);
  if (!t) return null;

  if ((m = t.match(/^(?:press|tekan)\s+(.+)$/)) || (m = t.match(/^(?:按键|按下|按)\s*(.+)$/))) {
    const tokens = m[1].split('+').map((s) => s.trim());
    if (!tokens.length || tokens.some((s) => !/^[a-z0-9]+$/.test(s))) return null;
    const mac = /^(darwin|mac|macos|osx)/i.test(String(platform || ''));
    const keys = tokens.map((s) => (s === 'primary' ? (mac ? 'cmd' : 'ctrl') : s)).join('+');
    return { kind: 'press', keys };
  }

  // Direction-less "keep scrolling" follow-ups: the engine remembers the last direction.
  if (/^(?:再滚(?:动)?一点|sikit\s+lagi|lagi\s+sikit)$/.test(t)) return { kind: 'scroll-more', amount: SCROLL_STEP };

  // Small scrolls with an explicit direction are self-contained.
  if ((m = t.match(/^scroll\s+(down|up)\s+(?:a\s+)?(?:bit|little)$/))) return scrollCmd(m[1], SCROLL_STEP);

  if ((m = t.match(/^scroll\s+(down|up)(?:\s+(\d+))?$/))) {
    const amount = m[2] === undefined ? SCROLL_DEFAULT : amountIn(m[2]);
    return amount === null ? null : scrollCmd(m[1], amount);
  }
  if ((m = t.match(/^(向下|往下)滚(?:动)?\s*(\d+)?$/))) {
    const amount = m[2] === undefined ? SCROLL_DEFAULT : amountIn(m[2]);
    return amount === null ? null : scrollCmd('down', amount);
  }
  if ((m = t.match(/^(向上|往上)滚(?:动)?\s*(\d+)?$/))) {
    const amount = m[2] === undefined ? SCROLL_DEFAULT : amountIn(m[2]);
    return amount === null ? null : scrollCmd('up', amount);
  }
  if ((m = t.match(/^(?:tatal|skrol|scroll)\s+ke\s+(bawah|atas)(?:\s+(\d+))?$/))) {
    const amount = m[2] === undefined ? SCROLL_DEFAULT : amountIn(m[2]);
    return amount === null ? null : scrollCmd(m[1] === 'bawah' ? 'down' : 'up', amount);
  }

  if (/^(?:double[-\s]?click|双击|klik\s+dua\s+kali)$/.test(t)) return { kind: 'double-click' };
  if (/^(?:click|点击|点一下|klik)$/.test(t)) return { kind: 'click' };
  return null;
}
