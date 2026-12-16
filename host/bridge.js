/** Spawns native/swoop_bridge.py and talks JSON-lines to it. */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BRIDGE_SCRIPT = path.join(HERE, '..', 'native', 'swoop_bridge.py');

function pythonCandidates() {
  const env = process.env.SKYDIVE_PYTHON;
  if (env) return [env];
  return process.platform === 'win32'
    ? ['python', 'py', 'python3']
    : ['python3', 'python'];
}

export class NativeBridge {
  constructor(options = {}) {
    this.log = options.log || (() => {});
    this.proc = null;
    this.ready = null; // { platform, input, error, python }
    this.nextId = 1;
    this.pending = new Map();
    this.buf = '';
    this.stderr = '';
    this.closed = false;
  }

  async start() {
    if (this.proc) return this.ready;
    const errors = [];
    for (const cmd of pythonCandidates()) {
      try {
        await this.#spawnOne(cmd);
        return this.ready;
      } catch (err) {
        errors.push(`${cmd}: ${err.message}`);
      }
    }
    throw new Error(`找不到可用的 Python 解释器（${errors.join('; ')}）。Swoop 需要 python3 + Pillow。`);
  }

  #spawnOne(cmd) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let proc;
      try {
        proc = spawn(cmd, [BRIDGE_SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      } catch (err) {
        reject(err);
        return;
      }
      this.proc = proc;
      this.buf = '';
      const onData = (chunk) => {
        this.buf += chunk.toString('utf8');
        let idx;
        while ((idx = this.buf.indexOf('\n')) >= 0) {
          const line = this.buf.slice(0, idx).trim();
          this.buf = this.buf.slice(idx + 1);
          if (!line) continue;
          let msg;
          try { msg = JSON.parse(line); } catch { continue; }
          if (!msg || typeof msg !== 'object') continue;
          if (msg.ready && !this.ready) {
            this.ready = msg;
            if (msg.error) this.log('swoop bridge warning: ' + msg.error);
            if (!settled) { settled = true; resolve(); }
            continue;
          }
          if ((msg.id === undefined || msg.id === null) && msg.event) {
            if (typeof this.onEvent === 'function') {
              try { this.onEvent(msg); } catch (err) {
                this.log('swoop bridge event handler error: ' + (err?.message || err));
              }
            }
            continue;
          }
          if (msg.id && this.pending.has(msg.id)) {
            const p = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.ok) p.resolve(msg);
            else p.reject(new Error(msg.error || 'bridge error'));
          }
        }
      };
      proc.stdout.on('data', onData);
      proc.stderr.on('data', (c) => { this.stderr += c.toString('utf8'); });
      proc.on('error', (err) => {
        if (!settled) { settled = true; reject(err); }
      });
      proc.on('exit', (code) => {
        const wasReady = Boolean(this.ready);
        this.proc = null;
        for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('bridge exited')); }
        this.pending.clear();
        if (!settled) { settled = true; reject(new Error(`exit ${code}: ${this.stderr.slice(-200)}`)); }
        else if (wasReady) this.log('swoop bridge exited');
        this.ready = null;
      });
      setTimeout(() => {
        if (!settled) {
          settled = true;
          try { proc.kill(); } catch {}
          reject(new Error('bridge did not become ready in 15s'));
        }
      }, 15000).unref?.();
    });
  }

  request(op, params = {}, timeoutMs = 30000) {
    if (!this.proc) return Promise.reject(new Error('bridge not running'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`bridge timeout on ${op}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(JSON.stringify({ id, op, ...params }) + '\n');
    });
  }

  async capture({ maxWidth = 1400, quality = 72, grid = false } = {}) {
    const r = await this.request('capture', { maxWidth, quality, grid: !!grid }, 20000);
    return { data: Buffer.from(r.data, 'base64'), width: r.w, height: r.h, screenWidth: r.sw, screenHeight: r.sh, mime: r.mime };
  }

  dispose() {
    try { this.proc?.stdin.write(JSON.stringify({ id: ++this.nextId, op: 'quit' }) + '\n'); } catch {}
    try { this.proc?.kill(); } catch {}
    this.proc = null;
    this.ready = null;
  }
}
