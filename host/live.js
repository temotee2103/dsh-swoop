// host/live.js — OpenAI Realtime (WebSocket) session + the tiny RFC 6455 frame codec the
// same-origin relay in host/server.js needs (no ws dependency). Session events stay testable
// offline with a fake WebSocket (no key, no network).
// Audio carried here is PCM16 little-endian, 24 kHz, mono = OpenAI `audio/pcm` at rate 24000.
import { createHash, randomBytes } from 'node:crypto';

const REALTIME_URL = 'wss://api.openai.com/v1/realtime';

// Third-party public estimates (Opensky README, read 2026-12-17), NOT measured or billed by us.
// USD per hour of an open realtime session; official pricing is authoritative.
const ESTIMATE_SOURCE = 'Opensky README public estimate (third-party, read 2026-12-17)';
export const REALTIME_MODELS = Object.freeze([
  Object.freeze({ id: 'gpt-realtime-2.1-mini', estimatedUsdPerHour: 0.22, estimateSource: ESTIMATE_SOURCE }),
  Object.freeze({ id: 'gpt-realtime-2.1', estimatedUsdPerHour: 1.33, estimateSource: ESTIMATE_SOURCE }),
]);
export const DEFAULT_REALTIME_MODEL = 'gpt-realtime-2.1-mini';

/** Linear estimate only: usdPerHour × hours (default 1). Not a bill. */
export function estimateRealtimeCost({ usdPerHour, hours = 1 } = {}) {
  if (typeof usdPerHour !== 'number' || !Number.isFinite(usdPerHour) || usdPerHour < 0) {
    throw new TypeError('estimateRealtimeCost: usdPerHour must be a finite number >= 0');
  }
  if (typeof hours !== 'number' || !Number.isFinite(hours) || hours < 0) {
    throw new TypeError('estimateRealtimeCost: hours must be a finite number >= 0');
  }
  return usdPerHour * hours;
}

// GA Realtime session config. PCM16 24 kHz mono is `format: { type: 'audio/pcm', rate: 24000 }`.
function buildSessionUpdate(model) {
  return {
    type: 'session.update',
    session: {
      model,
      instructions: 'You are Swoop, a realtime computer-operation assistant embedded in the user\'s desktop. You have no tools in this session: do not claim to click or type. Reply briefly by voice with what the user should do; keep spoken replies short.',
      output_modalities: ['audio'],
      audio: {
        input: { format: { type: 'audio/pcm', rate: 24000 } },
        output: { format: { type: 'audio/pcm', rate: 24000 }, voice: 'alloy' },
      },
    },
  };
}

// ── RFC 6455 helpers for the server-side client bridge (server↔browser) ──

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** Sec-WebSocket-Accept value for a client's Sec-WebSocket-Key. */
export function wsAcceptKey(clientKey) {
  return createHash('sha1').update(String(clientKey) + WS_GUID).digest('base64');
}

/** One unmasked (server) or masked (client) WebSocket frame. opcode: 1 text, 2 binary, 8 close, 9 ping, 10 pong. */
export function encodeWsFrame(opcode, payload = Buffer.alloc(0), { mask = false, maskKey } = {}) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(typeof payload === 'string' ? payload : payload);
  const len = data.length;
  let header;
  if (len < 126) { header = Buffer.alloc(2); header[1] = len; }
  else if (len < 65536) { header = Buffer.alloc(4); header[1] = 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2); }
  header[0] = 0x80 | (opcode & 0x0f);
  if (!mask) return Buffer.concat([header, data]);
  const key = maskKey || randomBytes(4);
  header[1] |= 0x80;
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked[i] = data[i] ^ key[i & 3];
  return Buffer.concat([header, key, masked]);
}

/** Incremental WebSocket frame decoder. push(chunk) feeds bytes; data messages → onMessage(opcode, Buffer), control frames → onControl(opcode, Buffer). */
export function createWsDecoder({ onMessage = () => {}, onControl = () => {} } = {}) {
  let buf = Buffer.alloc(0);
  let fragments = [];
  let fragOpcode = 0;
  return {
    push(chunk) {
      if (chunk && chunk.length) buf = buf.length ? Buffer.concat([buf, chunk]) : Buffer.from(chunk);
      while (buf.length >= 2) {
        const b0 = buf[0]; const b1 = buf[1];
        const fin = (b0 & 0x80) !== 0; const opcode = b0 & 0x0f; const masked = (b1 & 0x80) !== 0;
        let len = b1 & 0x7f; let offset = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); offset = 4; }
        else if (len === 127) {
          if (buf.length < 10) return;
          const big = buf.readBigUInt64BE(2);
          if (big > 0x7fffffffn) throw new Error('ws frame too large');
          len = Number(big); offset = 10;
        }
        let maskKey = null;
        if (masked) { if (buf.length < offset + 4) return; maskKey = buf.subarray(offset, offset + 4); offset += 4; }
        if (buf.length < offset + len) return;
        const payload = Buffer.from(buf.subarray(offset, offset + len));
        if (maskKey) for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i & 3];
        buf = buf.subarray(offset + len);
        if (opcode >= 0x8) { onControl(opcode, payload); continue; }
        if (opcode === 0x0) {
          if (!fragOpcode) throw new Error('unexpected ws continuation frame');
          fragments.push(payload);
          if (fin) { const all = Buffer.concat(fragments); const op = fragOpcode; fragments = []; fragOpcode = 0; onMessage(op, all); }
          continue;
        }
        if (opcode === 0x1 || opcode === 0x2) {
          if (fin) onMessage(opcode, payload); else { fragOpcode = opcode; fragments = [payload]; }
          continue;
        }
        throw new Error('unsupported ws opcode ' + opcode);
      }
    },
    get buffered() { return buf.length; },
  };
}

function pcmToBase64(pcm16) {
  let buf;
  if (pcm16 instanceof ArrayBuffer) buf = Buffer.from(pcm16);
  else if (ArrayBuffer.isView(pcm16)) buf = Buffer.from(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength);
  else throw new TypeError('sendAudio: pcm16Buffer must be a Buffer, TypedArray or ArrayBuffer');
  if (buf.byteLength === 0) return null;
  if (buf.byteLength % 2 !== 0) throw new RangeError('sendAudio: PCM16 buffer length must be even (16-bit samples)');
  return buf.toString('base64');
}

export function createRealtimeSession({
  apiKey,
  model = DEFAULT_REALTIME_MODEL,
  url,
  WebSocketImpl = globalThis.WebSocket,
  onEvent = () => {},
} = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('createRealtimeSession: apiKey is required');
  if (typeof model !== 'string' || !model.trim()) throw new Error('createRealtimeSession: model must be a non-empty string');
  if (typeof WebSocketImpl !== 'function') throw new Error('createRealtimeSession: no WebSocket implementation available (pass WebSocketImpl)');
  if (typeof onEvent !== 'function') throw new Error('createRealtimeSession: onEvent must be a function');

  const endpoint = url || `${REALTIME_URL}?model=${encodeURIComponent(model)}`;
  let ws;
  let state = 'connecting'; // connecting | open | closed

  let resolveReady; let rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  ready.catch(() => {}); // connection errors also reach onEvent; never an unhandled rejection if nobody awaits `ready`

  function emit(event) {
    try { onEvent(event); } catch {} // a consumer callback must not break socket dispatch
  }

  try {
    ws = new WebSocketImpl(endpoint, { headers: { Authorization: `Bearer ${apiKey}` } });
  } catch (err) {
    throw new Error(`createRealtimeSession: connection failed: ${err?.message || err}`, { cause: err });
  }

  function listen(type, fn) {
    if (typeof ws.addEventListener === 'function') ws.addEventListener(type, fn);
    else ws['on' + type] = fn;
  }

  function unlisten(type, fn) {
    if (typeof ws.removeEventListener === 'function') ws.removeEventListener(type, fn);
    else if (ws['on' + type] === fn) ws['on' + type] = null;
  }

  function unlistenAll() {
    unlisten('open', onOpen);
    unlisten('message', onMessage);
    unlisten('error', onError);
    unlisten('close', onClose);
  }

  function send(payload) {
    if (state !== 'open') return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch (err) {
      state = 'closed';
      unlistenAll();
      emit({ type: 'error', source: 'connection', error: { type: 'send_error', message: `Realtime send failed: ${err?.message || err}` } });
      return false;
    }
  }

  const onOpen = () => {
    if (state !== 'connecting') return;
    state = 'open';
    // First frame must be the session config (session.update) before any audio is appended.
    if (send(buildSessionUpdate(model))) resolveReady();
    else rejectReady(new Error('Realtime session handshake failed: could not send session.update'));
  };

  const onMessage = (ev) => {
    if (state === 'closed') return;
    let raw = ev && typeof ev === 'object' && 'data' in ev ? ev.data : ev;
    if (typeof raw !== 'string') {
      if (raw instanceof ArrayBuffer) raw = Buffer.from(raw).toString('utf8');
      else if (ArrayBuffer.isView(raw)) raw = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString('utf8');
      else return; // Blob / unknown frame types are not JSON events we handle
    }
    let event;
    try { event = JSON.parse(raw); } catch { return; } // malformed or unknown non-JSON frames are ignored
    if (!event || typeof event !== 'object') return;
    emit(event);
  };

  const onError = (ev) => {
    if (state === 'closed') return;
    const detail = (ev && (ev.message || ev.error?.message)) || 'unknown error';
    const wasConnecting = state === 'connecting';
    state = 'closed';
    unlistenAll();
    const err = new Error(`Realtime connection error: ${detail}`);
    if (wasConnecting) rejectReady(err);
    emit({ type: 'error', source: 'connection', error: { type: 'connection_error', message: err.message } });
    try { ws.close(); } catch {}
  };

  const onClose = (ev) => {
    if (state === 'closed') return;
    const wasConnecting = state === 'connecting';
    state = 'closed';
    unlistenAll();
    const info = `code ${ev?.code ?? 'n/a'}${ev?.reason ? ` (${ev.reason})` : ''}`;
    if (wasConnecting) {
      const err = new Error(`Realtime connection closed before open (${info})`);
      rejectReady(err);
      emit({ type: 'error', source: 'connection', error: { type: 'connection_error', message: err.message } });
    } else {
      emit({ type: 'error', source: 'connection', error: { type: 'connection_closed', message: `Realtime connection closed (${info})` } });
    }
  };

  listen('open', onOpen);
  listen('message', onMessage);
  listen('error', onError);
  listen('close', onClose);

  return {
    get state() { return state; },
    ready,

    /** Append PCM16 24 kHz mono audio (Buffer / TypedArray / ArrayBuffer). Returns false when not open. */
    sendAudio(pcm16Buffer) {
      if (state !== 'open') return false;
      const audio = pcmToBase64(pcm16Buffer);
      if (audio === null) return false;
      return send({ type: 'input_audio_buffer.append', audio });
    },

    /** Add one JPEG screen frame as a conversation item (`input_image` data URL). Does not request a reply. */
    sendScreenshot(jpegBase64) {
      if (typeof jpegBase64 !== 'string' || !jpegBase64) throw new TypeError('sendScreenshot: jpegBase64 must be a non-empty string');
      if (state !== 'open') return false;
      const b64 = jpegBase64.replace(/^data:image\/jpeg;base64,/, '');
      return send({
        type: 'conversation.item.create',
        item: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_image', image_url: `data:image/jpeg;base64,${b64}` }],
        },
      });
    },

    /** Close the socket, detach listeners, and stop accepting sends. Idempotent. */
    close() {
      if (state === 'closed') return;
      const wasConnecting = state === 'connecting';
      state = 'closed';
      unlistenAll();
      try { ws.close(1000, 'client closed'); } catch {}
      if (wasConnecting) rejectReady(new Error('Realtime session closed before open'));
    },
  };
}
