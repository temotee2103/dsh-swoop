/** Same-origin routes on the DSH web server: /api/swoop/* */
import { getSettings, updateSettings } from './settings.js';
import { transcribeWithWhisper } from './local-whisper.js';
import { createRealtimeSession, DEFAULT_REALTIME_MODEL, encodeWsFrame, createWsDecoder, wsAcceptKey } from './live.js';

const PREFIX = '/api/swoop';

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

function readBody(req, maxBytes = 65536) {
  return new Promise((resolve) => {
    let data = '';
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      data += chunk;
      if (data.length > maxBytes) { done = true; resolve(''); }
    });
    req.on('end', () => { if (!done) resolve(data); });
    req.on('error', () => { if (!done) resolve(''); });
  });
}

export function registerRoutes(ctx, engine, helpers) {
  const webServer = ctx.get('webServer');
  if (!webServer || typeof webServer.register !== 'function') {
    helpers.log('swoop: webServer unavailable — routes not registered');
    return () => {};
  }
  const disposers = [];
  const add = (kind, path, handler) => {
    disposers.push(webServer.register({ kind, path, handler }));
  };
  const log = typeof helpers.log === 'function' ? helpers.log : () => {};
  let wsBridge = false;
  // BYO key + explicit opt-in; available only means the env key exists (never exposes the key itself).
  const realtimeInfo = () => {
    const s = getSettings();
    return { available: !!process.env.OPENAI_API_KEY, mode: s.realtimeMode, model: s.realtimeModel, ws: wsBridge };
  };

  add('exact', `${PREFIX}/status`, async (req, res) => {
    if (req.method !== 'GET') return json(res, 405, { error: 'method' });
    try {
      const snap = engine.snapshot();
      const sel = engine.modelSelection();
      const modelInfo = sel ? await engine.detectModelInfo(sel) : null;
      json(res, 200, { ok: true, ...snap, platform: process.platform, modelInfo, settings: getSettings(), realtime: realtimeInfo() });
    } catch (err) {
      json(res, 500, { ok: false, error: String(err?.message || err) });
    }
  });

  add('exact', `${PREFIX}/realtime`, (req, res) => {
    if (req.method !== 'GET') return json(res, 405, { error: 'method' });
    json(res, 200, { ok: true, ...realtimeInfo() });
  });

  // Real-time voice relay: browser ⇄ this process ⇄ OpenAI Realtime (the API key stays server-side).
  if (typeof webServer.registerUpgrade === 'function') {
    try {
      disposers.push(webServer.registerUpgrade({
        path: `${PREFIX}/realtime`,
        handler: (req, socket, head) => {
          try { relayRealtime(req, socket, head, helpers || {}); }
          catch (err) { log(`swoop: realtime relay failed (${String(err?.message || err)})`); try { socket.destroy(); } catch {} }
        },
      }));
      wsBridge = true;
    } catch (err) {
      log(`swoop: realtime upgrade route not registered (${String(err?.message || err)}) — segmented STT stays active`);
    }
  } else {
    log('swoop: webServer has no registerUpgrade — realtime bridge unavailable, segmented STT stays active');
  }

  add('exact', `${PREFIX}/settings`, async (req, res) => {
    if (req.method === 'GET') return json(res, 200, { ok: true, settings: getSettings() });
    if (req.method !== 'PUT') return json(res, 405, { error: 'method' });
    const raw = await readBody(req);
    let body;
    try { body = JSON.parse(raw); } catch { return json(res, 400, { ok: false, error: 'invalid json' }); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { ok: false, error: 'object required' });
    try {
      const settings = updateSettings(body);
      json(res, 200, { ok: true, settings });
    } catch (err) {
      json(res, 500, { ok: false, error: String(err?.message || err) });
    }
  });

  add('exact', `${PREFIX}/command`, async (req, res) => {
    if (req.method !== 'POST') return json(res, 405, { error: 'method' });
    const raw = await readBody(req);
    let body = {};
    try { body = JSON.parse(raw); } catch {}
    const text = typeof body.text === 'string' ? body.text : '';
    if (!text.trim()) return json(res, 400, { error: 'text required' });
    const r = await engine.command(text);
    json(res, 200, { ok: true, ...r });
  });

  add('exact', `${PREFIX}/stop`, async (req, res) => {
    if (req.method !== 'POST') return json(res, 405, { error: 'method' });
    engine.stop();
    json(res, 200, { ok: true });
  });

  add('exact', `${PREFIX}/confirm`, async (req, res) => {
    if (req.method !== 'POST') return json(res, 405, { error: 'method' });
    const raw = await readBody(req);
    let body = {};
    try { body = JSON.parse(raw); } catch {}
    const r = engine.resolveConfirm(Boolean(body.allow));
    json(res, 200, { ok: true, resolved: r });
  });

  add('exact', `${PREFIX}/frame`, async (req, res) => {
    if (req.method !== 'GET') return json(res, 405, { error: 'method' });
    try {
      const shot = await engine.capture({ maxWidth: 1400, quality: 60, grid: false });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'Content-Length': shot.data.length });
      res.end(shot.data);
    } catch (err) {
      json(res, 503, { error: String(err?.message || err) });
    }
  });

  add('exact', `${PREFIX}/voice`, async (req, res) => {
    if (req.method !== 'POST') return json(res, 405, { error: 'method' });
    const raw = await readBody(req, 8 * 1024 * 1024);
    let body = {};
    try { body = JSON.parse(raw); } catch {}
    if (typeof body.wav !== 'string' || !body.wav) return json(res, 400, { error: 'wav (base64) required' });
    const audio = Buffer.from(body.wav, 'base64');
    if (audio.length < 44) return json(res, 400, { error: 'audio too short' });
    let language = typeof body.language === 'string' && body.language ? body.language : undefined;
    if (language === 'auto') language = undefined;
    const whisperUrl = String(getSettings().whisperUrl || '').trim();
    if (whisperUrl) {
      try {
        return json(res, 200, await transcribeWithWhisper(new Uint8Array(audio), whisperUrl, language, 8000));
      } catch (err) {
        helpers.log(`swoop: local whisper failed (${String(err?.message || err)}) — falling back to DSH STT`);
      }
    }
    const stt = ctx.get('speechToText');
    if (!stt || typeof stt.resolve !== 'function') return json(res, 503, { error: 'speechToText 服务不可用' });
    try {
      const snapshot = stt.snapshot?.();
      const spec = stt.resolve({ audio: new Uint8Array(audio), language });
      let transcript = null, lastErr = null;
      for (let i = 0; i < 3 && !transcript; i++) {
        try { transcript = await stt.transcribe(spec, AbortSignal.timeout(60000)); }
        catch (e) {
          lastErr = e;
          const m = String(e?.message || e);
          if (!/ENOTFOUND|fetch failed|EAI_AGAIN|ECONNRESET|network|timeout/i.test(m)) throw e;
          await new Promise((r) => setTimeout(r, 500 * (i + 1)));
        }
      }
      if (!transcript) throw lastErr;
      json(res, 200, { ok: true, engine: 'dsh', text: transcript.text, audioSeconds: transcript.audioSeconds, inferenceSeconds: transcript.inferenceSeconds, providers: (snapshot?.providers || []).map((p) => ({ id: p.id, name: p.name, location: p.location })) });
    } catch (err) {
      json(res, 500, { ok: false, error: String(err?.message || err) });
    }
  });

  add('exact', `${PREFIX}/speak`, async (req, res) => {
    if (req.method !== 'POST') return json(res, 405, { error: 'method' });
    const raw = await readBody(req);
    let body = {};
    try { body = JSON.parse(raw); } catch {}
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) return json(res, 400, { error: 'text required' });
    const tts = ctx.get('textToSpeech');
    if (!tts || typeof tts.resolve !== 'function') return json(res, 503, { error: 'textToSpeech 服务不可用' });
    try {
      const spec = tts.resolve({ text });
      const chunks = [];
      let total = 0;
      for await (const chunk of tts.synthesize(spec, AbortSignal.timeout(60000))) {
        chunks.push(Buffer.from(chunk));
        total += chunk.length;
        if (total > 6 * 1024 * 1024) break;
      }
      const pcm = Buffer.concat(chunks);
      if (!pcm.length) return json(res, 500, { error: 'empty audio' });
      const info = spec.provider && spec.provider.info ? spec.provider.info : null;
      const sampleRate = (info && info.audio && info.audio.sampleRate) || 24000;
      json(res, 200, { ok: true, sampleRate: sampleRate, encoding: 'pcm-s16le', pcm: pcm.toString('base64') });
    } catch (err) {
      json(res, 500, { ok: false, error: String(err?.message || err) });
    }
  });

  add('exact', `${PREFIX}/events`, (req, res) => {
    if (req.method !== 'GET') return json(res, 405, { error: 'method' });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write(`data: ${JSON.stringify({ type: 'hello', snapshot: engine.snapshot() })}\n\n`);
    const off = engine.subscribe((ev) => {
      try { res.write(`data: ${JSON.stringify(ev)}\n\n`); } catch {}
    });
    const ping = setInterval(() => { try { res.write(`: ping\n\n`); } catch {} }, 15000);
    req.on('close', () => { clearInterval(ping); off(); });
  });

  return () => { for (const d of disposers) { try { d(); } catch {} } };
}

function wsHttpError(socket, status, reason, message) {
  const body = JSON.stringify({ ok: false, error: message });
  try {
    socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  } catch {}
}

function relayRealtime(req, socket, head, helpers) {
  const log = typeof helpers.log === 'function' ? helpers.log : () => {};
  const key = req.headers['sec-websocket-key'];
  if (req.method !== 'GET' || typeof key !== 'string' || String(req.headers.upgrade || '').toLowerCase() !== 'websocket') {
    return wsHttpError(socket, 400, 'Bad Request', 'websocket upgrade required');
  }
  const settings = getSettings();
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return wsHttpError(socket, 503, 'Service Unavailable', 'OPENAI_API_KEY is not set');
  if (settings.realtimeMode !== 'openai') return wsHttpError(socket, 409, 'Conflict', 'realtimeMode is not openai');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${wsAcceptKey(key)}\r\n\r\n`,
  );

  let closed = false;
  let session = null;
  const pendingAudio = []; // mic frames that arrive while the upstream session is still connecting (bounded)

  function finish() {
    if (closed) return;
    closed = true;
    pendingAudio.length = 0;
    if (session) { try { session.close(); } catch {} }
  }
  function destroy() { finish(); try { socket.destroy(); } catch {} }
  function sendFrame(opcode, payload) {
    if (closed) return false;
    try { socket.write(encodeWsFrame(opcode, payload)); return true; } catch { return false; }
  }
  function sendJson(obj) { return sendFrame(1, Buffer.from(JSON.stringify(obj), 'utf8')); }
  function closeClient(code = 1000, reason = '') {
    if (closed) return;
    const reasonBuf = Buffer.from(String(reason || ''), 'utf8').subarray(0, 123);
    const payload = Buffer.alloc(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    reasonBuf.copy(payload, 2);
    try { socket.write(encodeWsFrame(8, payload)); } catch {}
    try { socket.end(); } catch {}
    finish();
  }

  socket.on('close', destroy);
  socket.on('error', destroy);
  socket.on('end', destroy);

  function onUpstream(ev) {
    if (closed || !ev || typeof ev !== 'object') return;
    switch (ev.type) {
      case 'response.audio.delta':
        if (typeof ev.delta === 'string' && ev.delta) {
          const pcm = Buffer.from(ev.delta, 'base64');
          if (pcm.length) sendFrame(2, pcm);
        }
        return;
      case 'response.audio_transcript.delta':
      case 'response.text.delta':
        if (typeof ev.delta === 'string' && ev.delta) sendJson({ type: 'text', delta: ev.delta });
        return;
      case 'response.audio_transcript.done':
        sendJson({ type: 'text_done', text: typeof ev.transcript === 'string' ? ev.transcript : '' });
        return;
      case 'response.text.done':
        sendJson({ type: 'text_done', text: typeof ev.text === 'string' ? ev.text : '' });
        return;
      case 'response.done':
        sendJson({ type: 'response_done' });
        return;
      case 'error': {
        const message = String((ev.error && ev.error.message) || ev.message || 'realtime error');
        sendJson({ type: 'error', message });
        if (ev.source === 'connection') closeClient(1011, 'upstream connection error');
        return;
      }
      default:
        return;
    }
  }

  try {
    const make = typeof helpers.createRealtimeSession === 'function' ? helpers.createRealtimeSession : createRealtimeSession;
    const model = typeof settings.realtimeModel === 'string' && settings.realtimeModel.trim() ? settings.realtimeModel.trim() : DEFAULT_REALTIME_MODEL;
    session = make({
      apiKey, model,
      url: helpers.realtimeUrl, WebSocketImpl: helpers.realtimeWebSocketImpl,
      onEvent: onUpstream,
    });
  } catch (err) {
    log(`swoop: realtime session failed (${String(err?.message || err)})`);
    sendJson({ type: 'error', message: String(err?.message || err) });
    closeClient(1011, 'upstream init failed');
    return;
  }

  if (session && session.ready && typeof session.ready.then === 'function') {
    session.ready.then(() => {
      if (closed) return;
      while (pendingAudio.length) {
        const buf = pendingAudio.shift();
        if (!session.sendAudio(buf)) break;
      }
    }).catch((err) => {
      if (closed) return;
      log(`swoop: realtime upstream failed (${String(err?.message || err)})`);
      closeClient(1011, 'upstream failed');
    });
  }

  const decoder = createWsDecoder({
    onMessage(opcode, data) {
      if (closed || opcode !== 2 || !data || !data.length) return; // browser → server: binary PCM16 frames only
      if (session && session.state === 'open') session.sendAudio(data);
      else if (pendingAudio.length < 64) pendingAudio.push(data);
    },
    onControl(opcode, payload) {
      if (opcode === 8) { // close handshake
        if (!closed) {
          try { socket.write(encodeWsFrame(8, Buffer.from([0x03, 0xe8]))); } catch {}
          try { socket.end(); } catch {}
        }
        finish();
      } else if (opcode === 9) {
        sendFrame(10, payload);
      }
    },
  });

  socket.on('data', (chunk) => {
    if (closed) return;
    try { decoder.push(chunk); }
    catch (err) { log(`swoop: realtime client frame error (${String(err?.message || err)})`); closeClient(1002, 'bad frame'); }
  });
  try {
    if (head && head.length) decoder.push(head);
  } catch (err) { closeClient(1002, 'bad frame'); }
}
