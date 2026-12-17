// tests/live.test.mjs — offline tests for host/live.js, realtime settings/routes and the /api/swoop/realtime relay.
// The relay test uses real loopback sockets (browser-side WebSocket ⇄ relay ⇄ fake OpenAI upstream); no API key, no network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {
  createRealtimeSession,
  REALTIME_MODELS,
  DEFAULT_REALTIME_MODEL,
  estimateRealtimeCost,
  encodeWsFrame,
  createWsDecoder,
  wsAcceptKey,
} from '../host/live.js';

class FakeWebSocket {
  static instances = [];
  constructor(url, options) {
    this.url = url;
    this.options = options;
    this.sent = []; // parsed JSON frames
    this.listeners = new Map();
    this.closeCalls = 0;
    this.closeArgs = null;
    FakeWebSocket.instances.push(this);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter((x) => x !== fn));
  }
  listenerCount() {
    let n = 0;
    for (const fns of this.listeners.values()) n += fns.length;
    return n;
  }
  emit(type, ev = {}) {
    for (const fn of [...(this.listeners.get(type) || [])]) fn({ type, ...ev });
  }
  open() { this.emit('open'); }
  message(data) { this.emit('message', { data: typeof data === 'string' ? data : JSON.stringify(data) }); }
  send(text) { this.sent.push(JSON.parse(text)); }
  close(code, reason) { this.closeCalls++; this.closeArgs = [code, reason]; }
}

function rawSession(overrides = {}) {
  FakeWebSocket.instances.length = 0;
  const events = [];
  const session = createRealtimeSession({
    apiKey: 'test-key',
    WebSocketImpl: FakeWebSocket,
    onEvent: (event) => events.push(event),
    ...overrides,
  });
  return { session, ws: FakeWebSocket.instances[0], events };
}

function openSession(overrides = {}) {
  const out = rawSession(overrides);
  out.ws.open();
  return out;
}

test('apiKey missing or blank throws a clear error before connecting', () => {
  FakeWebSocket.instances.length = 0;
  assert.throws(() => createRealtimeSession({ WebSocketImpl: FakeWebSocket }), /apiKey is required/);
  assert.throws(() => createRealtimeSession({ apiKey: '', WebSocketImpl: FakeWebSocket }), /apiKey is required/);
  assert.throws(() => createRealtimeSession({ apiKey: '   ', WebSocketImpl: FakeWebSocket }), /apiKey is required/);
  assert.equal(FakeWebSocket.instances.length, 0);
});

test('missing WebSocket implementation throws a clear error', () => {
  assert.throws(() => createRealtimeSession({ apiKey: 'k', WebSocketImpl: null }), /no WebSocket implementation available/);
  assert.throws(() => createRealtimeSession({ apiKey: 'k', WebSocketImpl: {} }), /no WebSocket implementation available/);
});

test('a WebSocket constructor failure is wrapped as a clear connection error', () => {
  class ThrowingWebSocket {
    constructor() { throw new Error('ECONNREFUSED'); }
  }
  assert.throws(
    () => createRealtimeSession({ apiKey: 'k', WebSocketImpl: ThrowingWebSocket }),
    (err) => /createRealtimeSession: connection failed/.test(err.message)
      && /ECONNREFUSED/.test(err.message)
      && err.cause instanceof Error && err.cause.message === 'ECONNREFUSED',
  );
});

test('after open the first frame is session.update with model, PCM16 24 kHz audio formats and reply audio', async () => {
  const { session, ws } = openSession();
  assert.equal(ws.url, 'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini');
  assert.equal(ws.options.headers.Authorization, 'Bearer test-key');
  assert.equal(ws.sent.length, 1);
  const first = ws.sent[0];
  assert.equal(first.type, 'session.update');
  assert.equal(first.session.model, 'gpt-realtime-2.1-mini');
  assert.deepEqual(first.session.audio.input.format, { type: 'audio/pcm', rate: 24000 });
  assert.deepEqual(first.session.audio.output.format, { type: 'audio/pcm', rate: 24000 });
  assert.ok(Array.isArray(first.session.output_modalities) && first.session.output_modalities.includes('audio'));
  assert.equal(typeof first.session.audio.output.voice, 'string');
  assert.equal(session.state, 'open');
  assert.equal(await session.ready, undefined);
});

test('custom model and url override reach the URL / session.update', () => {
  const custom = openSession({ model: 'gpt-realtime-2.1' });
  assert.equal(custom.ws.url, 'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1');
  assert.equal(custom.ws.sent[0].session.model, 'gpt-realtime-2.1');

  const overridden = openSession({ url: 'wss://realtime.example.invalid/session?x=1' });
  assert.equal(overridden.ws.url, 'wss://realtime.example.invalid/session?x=1');
  assert.equal(overridden.ws.sent[0].session.model, DEFAULT_REALTIME_MODEL);
});

test('sendAudio sends input_audio_buffer.append with correct base64; before open it sends nothing', () => {
  const pending = rawSession();
  assert.equal(pending.session.state, 'connecting');
  assert.equal(pending.session.sendAudio(Buffer.from([1, 2])), false);
  assert.equal(pending.ws.sent.length, 0);

  const { session, ws } = openSession();
  const pcm = Buffer.from([0x00, 0x01, 0x7f, 0x80, 0xff, 0xfe]);
  assert.equal(session.sendAudio(pcm), true);
  assert.equal(ws.sent.length, 2);
  assert.deepEqual(ws.sent[1], { type: 'input_audio_buffer.append', audio: pcm.toString('base64') });
  assert.deepEqual(Buffer.from(ws.sent[1].audio, 'base64'), pcm);

  // A typed-array view must encode only its own slice, not the whole backing buffer.
  const big = Buffer.from([9, 9, 0x01, 0x02, 0x03, 0x04, 9]);
  const view = new Uint8Array(big.buffer, big.byteOffset + 2, 4);
  assert.equal(session.sendAudio(view), true);
  assert.equal(ws.sent[2].audio, Buffer.from([0x01, 0x02, 0x03, 0x04]).toString('base64'));

  assert.equal(session.sendAudio(Buffer.alloc(0)), false);
  assert.equal(ws.sent.length, 3);
  assert.throws(() => session.sendAudio(Buffer.from([1, 2, 3])), /must be even/);
});

test('close() closes the socket, detaches listeners, and blocks all later sends', () => {
  const { session, ws, events } = openSession();
  assert.ok(ws.listenerCount() >= 4);
  session.close();
  assert.equal(session.state, 'closed');
  assert.equal(ws.closeCalls, 1);
  assert.equal(ws.closeArgs[0], 1000);
  assert.equal(ws.listenerCount(), 0);
  const sentBefore = ws.sent.length;
  assert.equal(session.sendAudio(Buffer.from([0, 0])), false);
  assert.equal(session.sendScreenshot('/9j/4AAQ'), false);
  assert.equal(ws.sent.length, sentBefore);
  ws.message({ type: 'response.audio.delta', delta: 'late' });
  assert.equal(events.length, 0);
  session.close();
  assert.equal(ws.closeCalls, 1, 'close() is idempotent');
});

test('onEvent receives parsed server events (audio delta, item created, server error)', () => {
  const { session, ws, events } = openSession();
  const frames = [
    { type: 'response.audio.delta', response_id: 'resp_1', item_id: 'item_1', delta: 'AAECAw==' },
    { type: 'conversation.item.created', item: { id: 'item_1', type: 'message', role: 'assistant' } },
    { type: 'error', error: { type: 'invalid_request_error', code: 'bad_event', message: 'unknown event' } },
  ];
  for (const frame of frames) ws.message(frame);
  assert.deepEqual(events, frames);
  assert.equal(session.state, 'open', 'a server error event does not tear down the socket by itself');

  // Binary JSON frames are decoded too.
  ws.emit('message', { data: Buffer.from(JSON.stringify({ type: 'response.audio.done', response_id: 'resp_1' })) });
  assert.deepEqual(events.at(-1), { type: 'response.audio.done', response_id: 'resp_1' });
});

test('unknown or malformed JSON frames are ignored without crashing; valid events still arrive', () => {
  const { ws, events } = openSession();
  ws.message('not json at all {');
  ws.message('null');
  ws.message('42');
  ws.message({ type: 'future.unknown_event', x: 1 });
  ws.message({ type: 'response.audio.delta', delta: 'still-alive' });
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], { type: 'future.unknown_event', x: 1 });
  assert.equal(events[1].delta, 'still-alive');
});

test('sendScreenshot sends conversation.item.create with an input_image data URL', () => {
  const { ws, session } = openSession();
  assert.equal(session.sendScreenshot('/9j/4AAQSkZJRg=='), true);
  const frame = ws.sent.at(-1);
  assert.equal(frame.type, 'conversation.item.create');
  assert.equal(frame.item.type, 'message');
  assert.equal(frame.item.role, 'user');
  assert.deepEqual(frame.item.content, [
    { type: 'input_image', image_url: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' },
  ]);
  assert.equal(session.sendScreenshot('data:image/jpeg;base64,AAAA'), true);
  assert.equal(ws.sent.at(-1).item.content[0].image_url, 'data:image/jpeg;base64,AAAA');
  assert.throws(() => session.sendScreenshot(''), /jpegBase64/);
});

test('socket error before open rejects ready, reaches onEvent, and leaves the session closed', async () => {
  const { session, ws, events } = rawSession();
  assert.equal(session.state, 'connecting');
  ws.emit('error', { message: 'connect ECONNREFUSED' });
  await assert.rejects(session.ready, /Realtime connection error: connect ECONNREFUSED/);
  assert.equal(session.state, 'closed');
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'error');
  assert.equal(events[0].source, 'connection');
  assert.match(events[0].error.message, /ECONNREFUSED/);
  assert.equal(ws.closeCalls, 1);
  assert.equal(session.sendAudio(Buffer.from([0, 0])), false);
  assert.equal(ws.sent.length, 0);

  const closing = rawSession();
  closing.session.close();
  await assert.rejects(closing.session.ready, /closed before open/);
  assert.equal(closing.session.state, 'closed');
  assert.equal(closing.ws.closeCalls, 1);
});

test('REALTIME_MODELS lists both models with third-party Opensky estimates; cost helper is linear', () => {
  assert.equal(REALTIME_MODELS.length, 2);
  const byId = Object.fromEntries(REALTIME_MODELS.map((m) => [m.id, m]));
  assert.ok(byId['gpt-realtime-2.1-mini']);
  assert.ok(byId['gpt-realtime-2.1']);
  assert.equal(byId['gpt-realtime-2.1-mini'].estimatedUsdPerHour, 0.22);
  assert.equal(byId['gpt-realtime-2.1'].estimatedUsdPerHour, 1.33);
  for (const m of REALTIME_MODELS) {
    assert.match(m.estimateSource, /Opensky README/);
    assert.match(m.estimateSource, /third-party/i);
  }
  assert.equal(DEFAULT_REALTIME_MODEL, 'gpt-realtime-2.1-mini');
  assert.ok(Math.abs(estimateRealtimeCost({ usdPerHour: 0.22, hours: 2 }) - 0.44) < 1e-12);
  assert.equal(estimateRealtimeCost({ usdPerHour: 1.33 }), 1.33);
  assert.throws(() => estimateRealtimeCost({ usdPerHour: -1 }), /usdPerHour/);
  assert.throws(() => estimateRealtimeCost({}), /usdPerHour/);
});

// ───────────────────────────── RFC 6455 frame helpers (used by the same-origin relay) ─────────────────────────────

test('wsAcceptKey matches the RFC 6455 example and encodeWsFrame writes unmasked/masked frames', () => {
  assert.equal(wsAcceptKey('dGhlIHNhbXBsZSBub25jZQ=='), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
  const unmasked = encodeWsFrame(1, 'hi');
  assert.deepEqual([...unmasked], [0x81, 0x02, 0x68, 0x69]);
  const masked = encodeWsFrame(2, Buffer.from([1, 2, 3]), { mask: true, maskKey: Buffer.from([0xaa, 0xbb, 0xcc, 0xdd]) });
  assert.equal(masked[0], 0x82);
  assert.equal(masked[1], 0x80 | 3);
  assert.deepEqual([...masked.subarray(2, 6)], [0xaa, 0xbb, 0xcc, 0xdd]);
  assert.deepEqual([...masked.subarray(6)], [1 ^ 0xaa, 2 ^ 0xbb, 3 ^ 0xcc]);
  // payload lengths above 125 use the 16-bit extended length
  const big = encodeWsFrame(2, Buffer.alloc(300, 7));
  assert.equal(big[0], 0x82);
  assert.equal(big[1], 126);
  assert.equal(big.readUInt16BE(2), 300);
  assert.equal(big.length, 304);
});

test('createWsDecoder: masked client frames, byte-by-byte chunking, fragmentation, controls and big payloads', () => {
  const messages = []; const controls = [];
  const dec = createWsDecoder({ onMessage: (op, data) => messages.push({ op, data: data.toString('utf8') }), onControl: (op, data) => controls.push({ op, data }) });
  const wire = Buffer.concat([
    encodeWsFrame(1, 'hello', { mask: true }),
    encodeWsFrame(9, Buffer.from('ping', 'utf8'), { mask: true }),
    encodeWsFrame(1, 'frag-', { mask: true }), // FIN=0 (encodeWsFrame sets FIN, so craft continuation below via custom bytes)
  ]);
  // feed in tiny pieces: the decoder must buffer partial headers/payloads
  for (const byte of wire) dec.push(Buffer.from([byte]));
  assert.deepEqual(messages, [{ op: 1, data: 'hello' }, { op: 1, data: 'frag-' }]);
  assert.equal(controls.length, 1);
  assert.equal(controls[0].op, 9);
  assert.equal(controls[0].data.toString('utf8'), 'ping');

  // fragmented text message: text frame without FIN + continuation with FIN (both masked)
  const part1 = encodeWsFrame(1, 'one ', { mask: true }); part1[0] &= 0x7f;
  const part2 = encodeWsFrame(0, 'two', { mask: true });
  const dec2 = createWsDecoder({ onMessage: (op, data) => dec2out.push({ op, data: data.toString('utf8') }) });
  const dec2out = [];
  dec2.push(Buffer.concat([part1, part2]));
  assert.deepEqual(dec2out, [{ op: 1, data: 'one two' }]);

  // 300-byte masked payload round-trips, and binary opcode is preserved
  const payload = Buffer.alloc(300); for (let i = 0; i < 300; i++) payload[i] = i & 0xff;
  const got = [];
  const dec3 = createWsDecoder({ onMessage: (op, data) => got.push({ op, data }) });
  dec3.push(encodeWsFrame(2, payload, { mask: true }));
  assert.equal(got.length, 1);
  assert.equal(got[0].op, 2);
  assert.deepEqual(got[0].data, payload);
});

// ───────────────────────────── settings + HTTP routes + WS relay (isolated temp home, loopback only) ─────────────────────────────

let tmpHome = null;
let savedEnv = null;
let settingsMod = null;
let serverMod = null;
const logs = [];

before(async () => {
  tmpHome = mkdtempSync(path.join(os.tmpdir(), 'swoop-live-test-'));
  savedEnv = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME, OPENAI_API_KEY: process.env.OPENAI_API_KEY };
  process.env.USERPROFILE = tmpHome;
  process.env.HOME = tmpHome;
  delete process.env.OPENAI_API_KEY;
  settingsMod = await import('../host/settings.js');
  serverMod = await import('../host/server.js');
  assert.ok(path.resolve(settingsMod.SETTINGS_FILE).toLowerCase().startsWith(path.resolve(tmpHome).toLowerCase()),
    'settings must resolve inside the temp home, got ' + settingsMod.SETTINGS_FILE);
});

after(() => {
  if (savedEnv) {
    for (const k of ['USERPROFILE', 'HOME', 'OPENAI_API_KEY']) {
      if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k];
    }
  }
  if (tmpHome) { try { rmSync(tmpHome, { recursive: true, force: true }); } catch {} }
});

function restoreKey() {
  if (savedEnv && savedEnv.OPENAI_API_KEY === undefined) delete process.env.OPENAI_API_KEY;
  else if (savedEnv) process.env.OPENAI_API_KEY = savedEnv.OPENAI_API_KEY;
}

test('settings: realtimeMode defaults to off, realtimeModel to the mini model; enum/type validation and persistence', () => {
  assert.equal(settingsMod.DEFAULT_SETTINGS.realtimeMode, 'off');
  assert.equal(settingsMod.DEFAULT_SETTINGS.realtimeModel, 'gpt-realtime-2.1-mini');
  let s = settingsMod.getSettings();
  assert.equal(s.realtimeMode, 'off');
  assert.equal(s.realtimeModel, 'gpt-realtime-2.1-mini');

  s = settingsMod.updateSettings({ realtimeMode: 'openai', realtimeModel: ' gpt-realtime-2.1 ' });
  assert.equal(s.realtimeMode, 'openai');
  assert.equal(s.realtimeModel, 'gpt-realtime-2.1');
  const onDisk = JSON.parse(readFileSync(settingsMod.SETTINGS_FILE, 'utf8'));
  assert.equal(onDisk.realtimeMode, 'openai');
  assert.equal(onDisk.realtimeModel, 'gpt-realtime-2.1');

  s = settingsMod.updateSettings({ realtimeMode: 'auto', realtimeModel: 42 });
  assert.equal(s.realtimeMode, 'openai', 'invalid enum value must be ignored');
  assert.equal(s.realtimeModel, 'gpt-realtime-2.1', 'non-string model must be ignored');

  s = settingsMod.updateSettings({ realtimeMode: 'off' });
  assert.equal(s.realtimeMode, 'off');
});

function callRoute(handler, method = 'GET') {
  return new Promise((resolve) => {
    let status = 0; let body = ''; let contentType = '';
    const res = {
      writeHead(code, headers) { status = code; contentType = (headers && headers['Content-Type']) || ''; },
      end(text) { body = String(text || ''); resolve({ status, body, contentType, json: body ? JSON.parse(body) : null }); },
    };
    handler({ method, headers: {}, on() {}, url: '/api/swoop/realtime' }, res);
  });
}

test('GET /api/swoop/realtime + /status: availability follows OPENAI_API_KEY, mode follows settings, never leaks the key', async () => {
  const routes = new Map(); const upgrades = new Map();
  const webServer = {
    register({ path: p, handler }) { routes.set(p, handler); return () => routes.delete(p); },
    registerUpgrade({ path: p, handler }) { upgrades.set(p, handler); return () => upgrades.delete(p); },
  };
  const ctx = { get: (n) => (n === 'webServer' ? webServer : undefined) };
  const engine = { snapshot: () => ({ status: 'idle', task: null }), modelSelection: () => null, detectModelInfo: async () => null };
  const dispose = serverMod.registerRoutes(ctx, engine, { log: (m) => logs.push(String(m)) });
  assert.ok(routes.has('/api/swoop/realtime'));
  assert.ok(routes.has('/api/swoop/status'));
  assert.ok(upgrades.has('/api/swoop/realtime'), 'upgrade route must be registered when webServer.registerUpgrade exists');

  settingsMod.updateSettings({ realtimeMode: 'off', realtimeModel: 'gpt-realtime-2.1-mini' });
  let r = await callRoute(routes.get('/api/swoop/realtime'));
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, available: false, mode: 'off', model: 'gpt-realtime-2.1-mini', ws: true });

  process.env.OPENAI_API_KEY = 'sk-test-secret-value';
  settingsMod.updateSettings({ realtimeMode: 'openai' });
  r = await callRoute(routes.get('/api/swoop/realtime'));
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, available: true, mode: 'openai', model: 'gpt-realtime-2.1-mini', ws: true });
  assert.ok(!r.body.includes('sk-test-secret-value'), 'the API key must never be returned to the client');
  assert.match(r.contentType, /application\/json/);

  const sr = await callRoute(routes.get('/api/swoop/status'));
  assert.equal(sr.status, 200);
  assert.equal(sr.json.ok, true);
  assert.deepEqual(sr.json.realtime, { available: true, mode: 'openai', model: 'gpt-realtime-2.1-mini', ws: true });
  assert.ok(!sr.body.includes('sk-test-secret-value'));

  // wrong method
  const post = await callRoute(routes.get('/api/swoop/realtime'), 'POST');
  assert.equal(post.status, 405);

  dispose();
  assert.equal(routes.size, 0, 'disposer removes HTTP routes');
  assert.equal(upgrades.size, 0, 'disposer removes the upgrade route');
  restoreKey();
  settingsMod.updateSettings({ realtimeMode: 'off' });
});

test('registerRoutes without webServer.registerUpgrade degrades: ws:false, hint logged, HTTP routes still work', async () => {
  const routes = new Map();
  const webServer = { register({ path: p, handler }) { routes.set(p, handler); return () => {}; } };
  const ctx = { get: (n) => (n === 'webServer' ? webServer : undefined) };
  const engine = { snapshot: () => ({ status: 'idle' }), modelSelection: () => null, detectModelInfo: async () => null };
  const myLogs = [];
  serverMod.registerRoutes(ctx, engine, { log: (m) => myLogs.push(String(m)) });
  assert.ok(myLogs.some((m) => /registerUpgrade/.test(m)), 'missing upgrade support must be logged: ' + myLogs.join(' | '));
  const r = await callRoute(routes.get('/api/swoop/realtime'));
  assert.equal(r.status, 200);
  assert.equal(r.json.ws, false);
});

function startRelayServer({ withUpgrade = true, helpers = {}, log = () => {} } = {}) {
  const routes = new Map(); const upgrades = new Map();
  const server = http.createServer((req, res) => {
    let pathname = '/';
    try { pathname = new URL(req.url, 'http://x').pathname; } catch {}
    const handler = routes.get(pathname);
    if (!handler) { res.writeHead(404); res.end('not found'); return; }
    Promise.resolve(handler(req, res)).catch(() => { try { res.writeHead(500); res.end('error'); } catch {} });
  });
  const webServer = { register({ path: p, handler }) { routes.set(p, handler); return () => routes.delete(p); } };
  if (withUpgrade) webServer.registerUpgrade = ({ path: p, handler }) => { upgrades.set(p, handler); return () => upgrades.delete(p); };
  server.on('upgrade', (req, socket, head) => {
    let pathname = '/';
    try { pathname = new URL(req.url, 'http://x').pathname; } catch {}
    const handler = upgrades.get(pathname);
    if (!handler) { socket.destroy(); return; }
    try { handler(req, socket, head); } catch { socket.destroy(); }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const ctx = { get: (n) => (n === 'webServer' ? webServer : undefined) };
      const engine = { snapshot: () => ({ status: 'idle', task: null }), modelSelection: () => null, detectModelInfo: async () => null };
      const dispose = serverMod.registerRoutes(ctx, engine, { log, ...helpers });
      resolve({ server, port, dispose, logs: [] });
    });
  });
}

function startFakeOpenAI(onClientEvent) {
  const state = { connections: 0, received: [], auth: null, closed: false };
  const server = http.createServer();
  server.on('upgrade', (req, socket) => {
    state.connections++;
    state.auth = req.headers.authorization || null;
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${wsAcceptKey(req.headers['sec-websocket-key'])}\r\n\r\n`,
    );
    socket.on('close', () => { state.closed = true; });
    socket.on('error', () => {});
    const send = (obj) => { try { socket.write(encodeWsFrame(1, Buffer.from(JSON.stringify(obj), 'utf8'))); } catch {} };
    const decoder = createWsDecoder({
      onMessage(opcode, data) {
        if (opcode !== 1) return;
        let msg; try { msg = JSON.parse(data.toString('utf8')); } catch { return; }
        state.received.push(msg);
        if (typeof onClientEvent === 'function') onClientEvent(msg, send, socket);
      },
      onControl(opcode, payload) {
        if (opcode === 8) { try { socket.write(encodeWsFrame(8, Buffer.from([0x03, 0xe8]))); } catch {} try { socket.end(); } catch {} }
        else if (opcode === 9) { try { socket.write(encodeWsFrame(10, payload)); } catch {} }
      },
    });
    socket.on('data', (chunk) => { try { decoder.push(chunk); } catch {} });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    resolve({ server, state, url: `ws://127.0.0.1:${port}/v1/realtime` });
  }));
}

function waitFor(predicate, ms, label) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => {
      let ok = false; try { ok = !!predicate(); } catch {}
      if (ok) return resolve(true);
      if (Date.now() - t0 > ms) return reject(new Error('timed out waiting for ' + label));
      setTimeout(tick, 10);
    };
    tick();
  });
}

function closeServer(server) {
  return new Promise((resolve) => { try { server.closeAllConnections?.(); } catch {} server.close(() => resolve()); setTimeout(resolve, 300).unref?.(); });
}

test('WS relay end-to-end (loopback): binary PCM up → input_audio_buffer.append; audio.delta/transcripts down; close tears down upstream', async () => {
  process.env.OPENAI_API_KEY = 'sk-test-secret-value';
  settingsMod.updateSettings({ realtimeMode: 'openai', realtimeModel: 'gpt-realtime-2.1-mini' });
  const relayLogs = [];
  const openai = await startFakeOpenAI((msg, send) => {
    if (msg.type === 'session.update') { send({ type: 'session.updated', session: { id: 'sess_1' } }); return; }
    if (msg.type === 'input_audio_buffer.append') {
      const pcm = Buffer.from(msg.audio, 'base64');
      send({ type: 'response.audio.delta', response_id: 'r1', delta: pcm.toString('base64') }); // echo the exact PCM back
      send({ type: 'response.audio_transcript.delta', response_id: 'r1', delta: '你好' });
      send({ type: 'response.audio_transcript.delta', response_id: 'r1', delta: '，Swoop' });
      send({ type: 'response.audio_transcript.done', response_id: 'r1', transcript: '你好，Swoop' });
      send({ type: 'response.done', response: { id: 'r1' } });
    }
  });
  const relay = await startRelayServer({ helpers: { realtimeUrl: openai.url }, log: (m) => relayLogs.push(String(m)) });
  const ws = new WebSocket(`ws://127.0.0.1:${relay.port}/api/swoop/realtime`);
  ws.binaryType = 'arraybuffer';
  const binary = []; const texts = []; const errors = [];
  ws.onmessage = (ev) => {
    if (typeof ev.data === 'string') texts.push(JSON.parse(ev.data));
    else if (ev.data instanceof ArrayBuffer) binary.push(Buffer.from(ev.data));
    else if (ev.data && typeof ev.data.arrayBuffer === 'function') ev.data.arrayBuffer().then((ab) => binary.push(Buffer.from(ab)));
  };
  ws.onerror = () => {};
  const pcm = Buffer.from(new Int16Array([0, 1, -1, 12345, -32768, 32767]).buffer); // 12 bytes PCM16
  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('client websocket did not open: ' + relayLogs.join(' | '))), 3000);
      ws.onopen = () => { clearTimeout(t); ws.send(pcm); resolve(); }; // sent immediately (may land before upstream is open → queued by the relay)
    });
    await waitFor(() => texts.some((m) => m && m.type === 'response_done'), 4000, 'relayed response_done');
    await waitFor(() => binary.length > 0, 2000, 'relayed binary audio');
    assert.equal(openai.state.connections, 1);
    assert.equal(openai.state.auth, 'Bearer sk-test-secret-value', 'upstream must receive the server-side key');
    assert.equal(openai.state.received[0].type, 'session.update');
    assert.equal(openai.state.received[0].session.model, 'gpt-realtime-2.1-mini');
    assert.deepEqual(openai.state.received[0].session.audio.input.format, { type: 'audio/pcm', rate: 24000 });
    assert.deepEqual(openai.state.received[0].session.audio.output.format, { type: 'audio/pcm', rate: 24000 });
    assert.match(openai.state.received[0].session.instructions, /computer-operation assistant/);
    const append = openai.state.received.find((m) => m.type === 'input_audio_buffer.append');
    assert.ok(append, 'relay must forward the browser binary frame as input_audio_buffer.append');
    assert.deepEqual(Buffer.from(append.audio, 'base64'), pcm);
    assert.equal(Buffer.concat(binary).equals(pcm), true, 'browser must receive the decoded audio.delta bytes');
    assert.deepEqual(texts.filter((m) => m.type === 'text'), [
      { type: 'text', delta: '你好' },
      { type: 'text', delta: '，Swoop' },
    ]);
    assert.deepEqual(texts.find((m) => m.type === 'text_done'), { type: 'text_done', text: '你好，Swoop' });
    assert.ok(texts.some((m) => m.type === 'response_done'));
    assert.ok(!texts.some((m) => m.type === 'error'), 'no error frames on the happy path: ' + JSON.stringify(texts));

    // closing the browser socket must close the upstream OpenAI session too
    ws.close(1000, 'test done');
    await waitFor(() => openai.state.closed, 3000, 'upstream socket closed after client close');
  } finally {
    try { ws.close(); } catch {}
    relay.dispose();
    await closeServer(relay.server);
    await closeServer(openai.server);
    restoreKey();
    settingsMod.updateSettings({ realtimeMode: 'off' });
  }
});

test('WS relay: upstream error event → {type:"error",message} text frame; upstream connection loss closes the browser socket', async () => {
  process.env.OPENAI_API_KEY = 'sk-test-secret-value';
  settingsMod.updateSettings({ realtimeMode: 'openai' });
  const openai = await startFakeOpenAI((msg, send) => {
    if (msg.type === 'session.update') send({ type: 'error', error: { type: 'invalid_request_error', message: 'model not found' } });
    else if (msg.type === 'input_audio_buffer.append') send({ type: 'response.done', response: { id: 'r1' } });
  });
  const relay = await startRelayServer({ helpers: { realtimeUrl: openai.url } });
  const ws = new WebSocket(`ws://127.0.0.1:${relay.port}/api/swoop/realtime`);
  const texts = [];
  ws.onmessage = (ev) => { if (typeof ev.data === 'string') texts.push(JSON.parse(ev.data)); };
  ws.onerror = () => {};
  ws.onopen = () => ws.send(Buffer.from([0, 0]));
  try {
    await waitFor(() => texts.some((m) => m && m.type === 'error'), 4000, 'relayed upstream error frame');
    assert.deepEqual(texts.find((m) => m.type === 'error'), { type: 'error', message: 'model not found' });
  } finally {
    try { ws.close(); } catch {}
    relay.dispose();
    await closeServer(relay.server);
    await closeServer(openai.server);
  }
  // upstream dies right after session.update: the relay must forward an error frame and close the client socket
  const dead = await startFakeOpenAI((msg, send, socket) => { if (msg.type === 'session.update') socket.destroy(); });
  const relay2 = await startRelayServer({ helpers: { realtimeUrl: dead.url } });
  const ws2 = new WebSocket(`ws://127.0.0.1:${relay2.port}/api/swoop/realtime`);
  const texts2 = [];
  ws2.onmessage = (ev) => { if (typeof ev.data === 'string') texts2.push(JSON.parse(ev.data)); };
  ws2.onerror = () => {};
  ws2.onopen = () => ws2.send(Buffer.from([0, 0]));
  try {
    await waitFor(() => texts2.some((m) => m && m.type === 'error'), 4000, 'relayed connection error frame');
    assert.match(texts2.find((m) => m.type === 'error').message, /connection|closed|error/i);
    await waitFor(() => ws2.readyState === WebSocket.CLOSED, 3000, 'browser socket closed after upstream loss');
  } finally {
    try { ws2.close(); } catch {}
    relay2.dispose();
    await closeServer(relay2.server);
    await closeServer(dead.server);
    restoreKey();
    settingsMod.updateSettings({ realtimeMode: 'off' });
  }
});

test('WS relay rejects without key (503) or with realtimeMode off (409), keeping the old STT path available', async () => {
  const relay = await startRelayServer();
  const rawStatus = (p) => new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: relay.port, path: p, method: 'GET',
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': Buffer.alloc(16, 7).toString('base64'), 'Sec-WebSocket-Version': '13' },
    });
    req.on('upgrade', (res, socket) => { socket.destroy(); resolve(res.statusCode); });
    req.on('response', (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end();
  });
  try {
    delete process.env.OPENAI_API_KEY;
    settingsMod.updateSettings({ realtimeMode: 'openai' });
    assert.equal(await rawStatus('/api/swoop/realtime'), 503, 'missing key must reject the upgrade');
    process.env.OPENAI_API_KEY = 'sk-test-secret-value';
    settingsMod.updateSettings({ realtimeMode: 'off' });
    assert.equal(await rawStatus('/api/swoop/realtime'), 409, 'realtimeMode off must reject the upgrade');
    // the segmented STT endpoint is untouched by realtime settings
    const res = await fetch(`http://127.0.0.1:${relay.port}/api/swoop/voice`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wav: '' }) });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'wav (base64) required');
  } finally {
    relay.dispose();
    await closeServer(relay.server);
    restoreKey();
    settingsMod.updateSettings({ realtimeMode: 'off' });
  }
});

test('client pure helpers: realtimeReady gate and downsampleToPcm16 (48k→24k pair average, clip, PCM16LE)', () => {
  const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const rr = src.match(/function realtimeReady\(j\) \{[^\n]*\}/);
  assert.ok(rr, 'realtimeReady must exist in client.js');
  const realtimeReady = new Function(`${rr[0]}; return realtimeReady;`)();
  assert.equal(realtimeReady({ mode: 'openai', available: true, ws: true }), true);
  assert.equal(realtimeReady({ mode: 'openai', available: true, ws: false }), false);
  assert.equal(realtimeReady({ mode: 'off', available: true, ws: true }), false);
  assert.equal(realtimeReady({ mode: 'openai', available: false, ws: true }), false);
  assert.equal(realtimeReady(null), false);

  const ds = src.match(/function downsampleToPcm16\(input, rate\) \{[\s\S]*?\n    \}/);
  assert.ok(ds, 'downsampleToPcm16 must exist in client.js');
  const downsampleToPcm16 = new Function(`${ds[0]}; return downsampleToPcm16;`)();
  // 8 samples @48k → 4 samples @24k; each output is the average of one input pair
  const input = new Float32Array([0.5, 1.0, -0.5, -1.0, 2, -2, 0.25, 0.75]);
  const out = downsampleToPcm16(input, 48000);
  assert.ok(out instanceof Int16Array);
  assert.equal(out.length, 4);
  assert.deepEqual([...out], [
    Math.round(0.75 * 0x7fff), // 0.75
    Math.round(-0.75 * 0x8000), // -0.75
    0, // (2 + -2) / 2
    Math.round(0.5 * 0x7fff), // 0.5
  ]);
  const bytes = Buffer.from(out.buffer, out.byteOffset, out.byteLength);
  assert.equal(bytes.readInt16LE(0), out[0], 'wire bytes must be little-endian PCM16');
  assert.equal(bytes.readInt16LE(2), out[1]);
  // clipping: ±1 maps to the full int16 range (float samples outside [-1,1] are clamped, not wrapped)
  assert.deepEqual([...downsampleToPcm16(new Float32Array([1, 1, -1, -1]), 48000)], [32767, -32768]);
  // 24 kHz passes through unchanged; empty input is safe
  assert.deepEqual([...downsampleToPcm16(new Float32Array([1, -1]), 24000)], [32767, -32768]);
  assert.equal(downsampleToPcm16(new Float32Array(0), 48000).length, 0);
});
