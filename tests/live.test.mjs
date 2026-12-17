// tests/live.test.mjs — offline tests for host/live.js with a fake WebSocket (no API key, no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRealtimeSession,
  REALTIME_MODELS,
  DEFAULT_REALTIME_MODEL,
  estimateRealtimeCost,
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
