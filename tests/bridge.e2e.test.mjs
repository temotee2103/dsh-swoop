// tests/bridge.e2e.mjs — spawns the real native bridge and speaks its JSON-lines stdio protocol.
// Read-only ops only (capture, ping, foreground, monitors, quit): this file never sends an input op.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BRIDGE_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'native', 'swoop_bridge.py');
const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const IS_WIN = process.platform === 'win32';
const PLATFORM_NAME = { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform];
const START_TIMEOUT_MS = 20000;
const REQUEST_TIMEOUT_MS = 15000;
const CAPTURE_TIMEOUT_MS = 30000;
const FOREGROUND_TIMEOUT_MS = 25000; // osascript can block for 15s inside the bridge before it reports a failure

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms: ${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** JPEG frame size from the SOF marker, so the test checks the bytes and not only the reported fields. */
function jpegSize(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('not a JPEG');
  let i = 2;
  while (i + 3 < buf.length) {
    if (buf[i] !== 0xff) throw new Error(`bad JPEG marker at offset ${i}`);
    const marker = buf[i + 1];
    if (marker === 0xff) { i += 1; continue; } // fill byte
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; } // standalone markers
    if (marker === 0xd9 || marker === 0xda) break; // EOI / scan without a frame header
    const len = buf.readUInt16BE(i + 2);
    if (len < 2) throw new Error(`bad JPEG segment length at offset ${i}`);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (i + 9 > buf.length) break;
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  throw new Error('JPEG has no SOF marker');
}

class BridgeClient {
  constructor(command, script) {
    this.command = command;
    this.script = script;
    this.proc = null;
    this.exit = null;
    this.nextId = 1;
    this.buf = '';
    this.stderr = '';
    this.waiters = [];
    this.exited = false;
    this.exitInfo = null;
  }

  async start(timeoutMs = START_TIMEOUT_MS) {
    const proc = spawn(this.command, [this.script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.proc = proc;
    this.exit = new Promise((resolve) => {
      proc.on('exit', (code, signal) => {
        this.exited = true;
        this.exitInfo = { code, signal };
        this._failWaiters(new Error(`bridge exited (code ${code}, signal ${signal})${this._stderrNote()}`));
        resolve({ code, signal });
      });
    });
    proc.on('error', (err) => {
      this.exited = true;
      this._failWaiters(new Error(`bridge process error: ${err.message}`));
    });
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => this._onData(chunk));
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => { this.stderr = (this.stderr + chunk).slice(-4000); });
    proc.stdin.on('error', () => {}); // EPIPE after the bridge dies; the exit handler reports that
    try {
      return await this._wait((m) => m.ready === true, timeoutMs, 'ready line');
    } catch (err) {
      err.message = `starting "${this.command} ${this.script}": ${err.message}`;
      this.kill();
      throw err;
    }
  }

  _wait(predicate, timeoutMs, label) {
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, reject };
      waiter.timer = setTimeout(() => {
        const i = this.waiters.indexOf(waiter);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`timed out after ${timeoutMs}ms waiting for ${label}${this._stderrNote()}`));
      }, timeoutMs);
      this.waiters.push(waiter);
      if (this.exited) {
        clearTimeout(waiter.timer);
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        const how = this.exitInfo ? ` (code ${this.exitInfo.code}, signal ${this.exitInfo.signal})` : '';
        reject(new Error(`bridge is not running${how}${this._stderrNote()}`));
      }
    });
  }

  /** Writes one JSON request line and resolves with the reply that echoes its id (whatever its ok value). */
  request(op, params = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
    const id = this.nextId++;
    const reply = this._wait((m) => m.id === id, timeoutMs, `${op} reply (id ${id})`);
    if (!this.exited) this.proc.stdin.write(JSON.stringify({ id, op, ...params }) + '\n');
    return reply;
  }

  sendRaw(line) {
    if (!this.exited) this.proc.stdin.write(line + '\n');
  }

  _onData(chunk) {
    this.buf += chunk;
    let idx;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, idx).trim();
      this.buf = this.buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; } // the bridge only writes JSON lines to stdout
      if (!msg || typeof msg !== 'object') continue;
      const i = this.waiters.findIndex((w) => w.predicate(msg));
      if (i < 0) continue; // unsolicited events (e.g. the hotkey) are not used by this read-only test
      const [w] = this.waiters.splice(i, 1);
      clearTimeout(w.timer);
      w.resolve(msg);
    }
  }

  _failWaiters(err) {
    const waiters = this.waiters.splice(0);
    for (const w of waiters) { clearTimeout(w.timer); w.reject(err); }
  }

  _stderrNote() {
    const text = this.stderr.trim();
    return text ? `; stderr: ${text.slice(-500)}` : '';
  }

  kill() {
    if (!this.proc || this.exited) return;
    try { this.proc.kill(); } catch { /* already gone */ }
  }
}

let bridge;
let ready;

before(async () => {
  bridge = new BridgeClient(PYTHON, BRIDGE_SCRIPT);
  ready = await bridge.start();
});

after(async () => {
  if (!bridge || !bridge.proc || bridge.exited) return;
  bridge.kill();
  try { await withTimeout(bridge.exit, 5000, 'bridge exit after kill'); } catch { /* best-effort cleanup */ }
});

test('ready line: platform is non-empty and python matches x.y', () => {
  assert.equal(ready.ready, true);
  assert.equal(typeof ready.platform, 'string');
  assert.ok(ready.platform.trim().length > 0, 'platform must be non-empty');
  if (PLATFORM_NAME) assert.equal(ready.platform, PLATFORM_NAME);
  assert.equal(typeof ready.python, 'string');
  assert.match(ready.python, /\d+\.\d+/);
  assert.equal(ready.input, true, `bridge reported no input backend: ${ready.error}`);
});

test('ping -> {id, ok:true, pong:true}', async () => {
  const r = await bridge.request('ping');
  assert.equal(r.ok, true);
  assert.equal(r.pong, true);
  assert.ok(Number.isInteger(r.id) && r.id >= 1, `id must echo the request id, got ${r.id}`);
});

test('capture: a real JPEG capped at maxWidth 800', async (t) => {
  let r;
  try {
    r = await bridge.request('capture', { maxWidth: 800, quality: 50, grid: false }, CAPTURE_TIMEOUT_MS);
  } catch (err) {
    t.skip(`capture unavailable: ${err.message}`);
    return;
  }
  if (!r.ok) {
    // No display / no screen-recording permission: an environment limit, not a bridge regression.
    t.skip(`capture unavailable: ${r.error}`);
    return;
  }
  assert.equal(r.mime, 'image/jpeg');
  assert.equal(typeof r.data, 'string');
  assert.ok(r.data.length > 100, 'capture data should be base64 JPEG text');
  const buf = Buffer.from(r.data, 'base64');
  assert.ok(buf.length > 16, `decoded JPEG too small: ${buf.length} bytes`);
  assert.deepEqual([...buf.subarray(0, 3)], [0xff, 0xd8, 0xff], 'JPEG magic must be FF D8 FF');
  for (const k of ['w', 'h', 'sw', 'sh']) {
    assert.ok(Number.isInteger(r[k]) && r[k] > 0, `${k} must be a positive integer, got ${r[k]}`);
  }
  assert.ok(r.w <= 800, `w ${r.w} exceeds maxWidth 800`);
  if (r.sw >= r.sh) assert.ok(r.h <= 800, `h ${r.h} exceeds 800 on a landscape screen`);
  assert.ok(r.sw >= r.w && r.sh >= r.h, 'reported screen size must be at least the resized frame');
  const actual = jpegSize(buf);
  assert.equal(actual.width, r.w, 'JPEG SOF width must match reported w');
  assert.equal(actual.height, r.h, 'JPEG SOF height must match reported h');
});

test('foreground: ok:true with a string title (required on Windows, skipped elsewhere if unsupported)', async (t) => {
  let r;
  try {
    r = await bridge.request('foreground', {}, FOREGROUND_TIMEOUT_MS);
  } catch (err) {
    if (IS_WIN) throw err;
    t.skip(`foreground unavailable on ${process.platform}: ${err.message}`);
    return;
  }
  if (!r.ok) {
    if (IS_WIN) assert.fail(`foreground failed on Windows: ${r.error}`);
    t.skip(`foreground unavailable on ${process.platform}: ${r.error}`);
    return;
  }
  assert.equal(typeof r.title, 'string');
});

test('monitors: ok is a boolean; Windows returns non-empty x/y/w/h rectangles', async () => {
  const r = await bridge.request('monitors');
  assert.equal(typeof r.ok, 'boolean');
  assert.ok(Number.isInteger(r.id) && r.id >= 1);
  if (IS_WIN) assert.equal(r.ok, true, `monitors failed on Windows: ${r.error}`);
  if (!r.ok) return; // Windows-only op; the other platforms answer ok:false by design
  assert.ok(Array.isArray(r.monitors) && r.monitors.length > 0, 'monitors must be a non-empty array');
  for (const m of r.monitors) {
    for (const k of ['x', 'y', 'w', 'h']) assert.ok(Number.isFinite(m[k]), `monitors[].${k} must be a number`);
    assert.ok(m.w > 0 && m.h > 0, 'monitor w/h must be positive');
  }
});

test('malformed JSON line -> ok:false, the process survives and still answers ping', async () => {
  const reply = bridge._wait((m) => m.ok === false && /bad json/i.test(String(m.error)), REQUEST_TIMEOUT_MS, 'bad json reply');
  bridge.sendRaw('{"op": "ping", this is not json');
  const r = await reply;
  assert.equal(r.ok, false);
  assert.match(String(r.error), /bad json/i);
  assert.equal(bridge.exited, false, 'bridge must stay alive after a malformed line');
  const pong = await bridge.request('ping');
  assert.equal(pong.ok, true);
  assert.equal(pong.pong, true);
});

test('quit: acknowledged, then the process exits with code 0', async () => {
  const r = await bridge.request('quit');
  assert.equal(r.ok, true);
  const { code, signal } = await withTimeout(bridge.exit, 10000, 'bridge exit after quit');
  assert.equal(code, 0, `expected exit code 0, got code ${code}, signal ${signal}`);
});
