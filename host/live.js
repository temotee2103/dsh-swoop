// host/live.js — standalone OpenAI Realtime (WebSocket) session abstraction.
// Deliberately NOT wired into host/engine.js: this module only shapes and sends realtime events so the
// handshake / audio / close sequence is testable offline with a fake WebSocket (no key, no network).
// Audio carried here is PCM16 little-endian, 24 kHz, mono = OpenAI `audio/pcm` at rate 24000.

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
      instructions: 'You are Swoop, a realtime desktop assistant. Keep spoken replies short.',
      output_modalities: ['audio'],
      audio: {
        input: { format: { type: 'audio/pcm', rate: 24000 } },
        output: { format: { type: 'audio/pcm', rate: 24000 }, voice: 'alloy' },
      },
    },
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
