import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { transcribeWithWhisper } from '../host/local-whisper.js';

const realFetch = globalThis.fetch;
const WAV = new Uint8Array(80).fill(7);
const URL0 = 'http://127.0.0.1:8080';

after(() => { globalThis.fetch = realFetch; });

// ------------------------------------------------------------ local-whisper module

test('local-whisper: origin url posts multipart to /inference with file/response_format/language', async () => {
  let seen = null;
  globalThis.fetch = async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify({ text: '打开日历' }), { status: 200 });
  };
  const r = await transcribeWithWhisper(WAV, URL0, 'zh', 8000);
  assert.deepEqual(r, { ok: true, text: '打开日历', engine: 'whisper' });
  assert.equal(seen.url, 'http://127.0.0.1:8080/inference');
  assert.equal(seen.init.method, 'POST');
  assert.equal(seen.init.headers, undefined, 'Content-Type must be left to fetch so the boundary is set');
  assert.ok(seen.init.signal, 'an AbortSignal timeout must be attached');
  const form = seen.init.body;
  assert.ok(form instanceof FormData);
  assert.equal(form.get('response_format'), 'json');
  assert.equal(form.get('language'), 'zh');
  const file = form.get('file');
  assert.equal(file.name, 'audio.wav');
  assert.equal(file.type, 'audio/wav');
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), WAV);
});

test('local-whisper: a url that already has a path is used as-is; origin+slash still gets /inference', async () => {
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(url); return new Response('{"text":"ok"}', { status: 200 }); };
  await transcribeWithWhisper(WAV, 'http://127.0.0.1:8080/inference', 'en', 8000);
  await transcribeWithWhisper(WAV, 'http://127.0.0.1:8080/custom/stt/', undefined, 8000);
  await transcribeWithWhisper(WAV, 'http://127.0.0.1:8080/', 'auto', 8000);
  assert.deepEqual(urls, [
    'http://127.0.0.1:8080/inference',
    'http://127.0.0.1:8080/custom/stt',
    'http://127.0.0.1:8080/inference',
  ]);
});

test('local-whisper: language is omitted when absent or "auto"', async () => {
  const forms = [];
  globalThis.fetch = async (url, init) => { forms.push(init.body); return new Response('{"text":"hi"}', { status: 200 }); };
  await transcribeWithWhisper(WAV, URL0, undefined, 8000);
  await transcribeWithWhisper(WAV, URL0, 'auto', 8000);
  await transcribeWithWhisper(WAV, URL0, '', 8000);
  for (const f of forms) {
    assert.equal(f.has('language'), false);
    assert.equal(f.get('response_format'), 'json');
  }
});

test('local-whisper: non-2xx throws (and never returns ok)', async () => {
  globalThis.fetch = async () => new Response('{"error":"model not loaded"}', { status: 500 });
  await assert.rejects(transcribeWithWhisper(WAV, URL0, 'zh', 8000), /whisper HTTP 500/);
  globalThis.fetch = async () => new Response('nope', { status: 404 });
  await assert.rejects(transcribeWithWhisper(WAV, URL0, 'zh', 8000), /whisper HTTP 404/);
});

test('local-whisper: malformed JSON throws', async () => {
  globalThis.fetch = async () => new Response('<html>not json</html>', { status: 200 });
  await assert.rejects(transcribeWithWhisper(WAV, URL0, 'zh', 8000), /invalid JSON/);
});

test('local-whisper: JSON without a string text field throws', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'oops' }), { status: 200 });
  await assert.rejects(transcribeWithWhisper(WAV, URL0, 'zh', 8000), /missing text/);
});

test('local-whisper: timeoutMs=50 aborts the request quickly', async () => {
  globalThis.fetch = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason || new Error('aborted')));
  });
  const t0 = Date.now();
  await assert.rejects(transcribeWithWhisper(WAV, URL0, 'zh', 50));
  const elapsed = Date.now() - t0;
  assert.ok(elapsed >= 40 && elapsed < 2000, `timeout should fire near 50ms, took ${elapsed}ms`);
});

test('local-whisper: injected fetchImpl is used instead of globalThis.fetch', async () => {
  globalThis.fetch = async () => { throw new Error('global fetch must not be called'); };
  let called = 0;
  const injected = async (url, init) => { called++; assert.equal(url, URL0 + '/inference'); return new Response('{"text":"注入"}', { status: 200 }); };
  const r = await transcribeWithWhisper(WAV, URL0, 'zh', 8000, injected);
  assert.deepEqual(r, { ok: true, text: '注入', engine: 'whisper' });
  assert.equal(called, 1);
});

// ------------------------------------------------------------ /voice route wiring (isolated temp home)

let tmpHome = null;
let savedEnv = null;
let routes = null;
let settingsMod = null;
let sttBox = null;
let sttCalls = null;
let logs = null;

function fakeReq(obj) {
  const payload = JSON.stringify(obj);
  return {
    method: 'POST',
    on(ev, cb) {
      queueMicrotask(() => {
        if (ev === 'data') cb(Buffer.from(payload));
        else cb();
      });
    },
  };
}

function fakeRes() {
  const out = { status: 0, body: '' };
  return {
    out,
    writeHead(status) { out.status = status; },
    end(text) { out.body = String(text || ''); },
  };
}

async function callVoice(bodyObj) {
  const res = fakeRes();
  await routes.get('/api/swoop/voice')(fakeReq(bodyObj), res);
  return { status: res.out.status, json: JSON.parse(res.out.body) };
}

const WAV64 = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(60, 1)]).toString('base64');

before(async () => {
  tmpHome = mkdtempSync(path.join(os.tmpdir(), 'swoop-voice-test-'));
  savedEnv = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME };
  process.env.USERPROFILE = tmpHome;
  process.env.HOME = tmpHome;
  try {
    settingsMod = await import('../host/settings.js');
    const server = await import('../host/server.js?voice-route-test=' + Date.now());
    assert.ok(path.resolve(settingsMod.SETTINGS_FILE).toLowerCase().startsWith(path.resolve(tmpHome).toLowerCase()),
      'settings must resolve inside the temp home, got ' + settingsMod.SETTINGS_FILE);
    const registered = new Map();
    sttCalls = [];
    logs = [];
    const stt = {
      snapshot: () => ({ providers: [{ id: 'p', name: 'P', location: 'local' }] }),
      resolve: (spec) => { sttCalls.push({ kind: 'resolve', language: spec.language, bytes: spec.audio.length }); return spec; },
      transcribe: async (spec) => { sttCalls.push({ kind: 'transcribe', language: spec.language }); return { text: 'dsh text', audioSeconds: 1, inferenceSeconds: 0.1 }; },
    };
    sttBox = { value: stt };
    const ctx = {
      get(name) {
        if (name === 'webServer') return { register({ path: p, handler }) { registered.set(p, handler); return () => {}; } };
        if (name === 'speechToText') return sttBox.value;
        return undefined;
      },
    };
    server.registerRoutes(ctx, {}, { log: (m) => logs.push(String(m)) });
    routes = registered;
  } finally {
    process.env.USERPROFILE = savedEnv.USERPROFILE;
    process.env.HOME = savedEnv.HOME;
  }
});

after(() => {
  globalThis.fetch = realFetch;
  if (tmpHome) { try { rmSync(tmpHome, { recursive: true, force: true }); } catch {} }
});

test('/voice route: whisperUrl set -> local whisper result wins, DSH STT untouched', async () => {
  settingsMod.updateSettings({ whisperUrl: 'http://127.0.0.1:9999' });
  sttCalls.length = 0; logs.length = 0;
  let seenUrl = null, seenForm = null;
  globalThis.fetch = async (url, init) => { seenUrl = url; seenForm = init.body; return new Response('{"text":"本地结果"}', { status: 200 }); };
  const r = await callVoice({ wav: WAV64, language: 'zh' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, text: '本地结果', engine: 'whisper' });
  assert.equal(seenUrl, 'http://127.0.0.1:9999/inference');
  assert.equal(seenForm.get('language'), 'zh');
  assert.equal(sttCalls.length, 0);
});

test('/voice route: whisper failure falls back to DSH STT, keeps retries and logs the fallback', async () => {
  settingsMod.updateSettings({ whisperUrl: 'http://127.0.0.1:9999' });
  sttCalls.length = 0; logs.length = 0;
  globalThis.fetch = async () => new Response('{"error":"down"}', { status: 503 });
  const r = await callVoice({ wav: WAV64, language: 'auto' });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.text, 'dsh text');
  assert.equal(r.json.engine, 'dsh');
  assert.equal(r.json.providers[0].id, 'p');
  assert.equal(sttCalls[0].kind, 'resolve');
  assert.equal(sttCalls[0].language, undefined, "'auto' must be passed as undefined, as before");
  assert.equal(sttCalls[1].kind, 'transcribe');
  assert.ok(logs.some((m) => /local whisper failed/.test(m) && /503/.test(m)), 'fallback must be logged: ' + logs.join(' | '));
});

test('/voice route: whisper failure with no DSH speechToText still returns 503', async () => {
  settingsMod.updateSettings({ whisperUrl: 'http://127.0.0.1:9999' });
  globalThis.fetch = async () => new Response('bad', { status: 500 });
  const prev = sttBox.value; sttBox.value = null;
  try {
    const r = await callVoice({ wav: WAV64 });
    assert.equal(r.status, 503);
    assert.equal(r.json.error, 'speechToText 服务不可用');
  } finally { sttBox.value = prev; }
});

test('/voice route: empty whisperUrl keeps the old DSH-only behavior (no whisper request)', async () => {
  settingsMod.updateSettings({ whisperUrl: '' });
  sttCalls.length = 0; logs.length = 0;
  let fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls++; return new Response('{"text":"should not be used"}', { status: 200 }); };
  const r = await callVoice({ wav: WAV64, language: 'en' });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.text, 'dsh text');
  assert.equal(r.json.engine, 'dsh');
  assert.equal(fetchCalls, 0);
  assert.equal(sttCalls.filter((c) => c.kind === 'transcribe').length, 1);
  assert.equal(sttCalls[0].language, 'en');
});

test('/voice route: wav validation stays in front of whisper', async () => {
  settingsMod.updateSettings({ whisperUrl: 'http://127.0.0.1:9999' });
  let fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls++; return new Response('{"text":"x"}', { status: 200 }); };
  let r = await callVoice({ wav: '' });
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'wav (base64) required');
  r = await callVoice({ wav: Buffer.from('too short').toString('base64') });
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'audio too short');
  assert.equal(fetchCalls, 0);
});
