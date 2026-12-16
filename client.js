window.__ModuleLoader__.load({
  id: 'dsh-swoop',
  factory(require) {
    'use strict';

    const React = require('react');
    const h = React.createElement;
    const useState = React.useState;
    const useEffect = React.useEffect;
    const useRef = React.useRef;
    const useCallback = React.useCallback;

    const API = '/api/swoop/';

    function post(path, body) {
      return fetch(API + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
      }).then(function (r) { return r.json().catch(function () { return null; }); });
    }

    const CSS = `
.sw-root{ position:fixed; inset:0; z-index:70; pointer-events:none; }
.sw-orb{ position:absolute; width:58px; height:58px; border-radius:50%; border:none; padding:0; cursor:pointer;
  pointer-events:auto; background: radial-gradient(circle at 34% 28%, #f2fbff 0%, #9fd8ff 22%, #4f9dff 55%, #2f63e8 82%, #1b3fb8 100%);
  box-shadow: 0 10px 34px rgba(60,120,255,.45), inset 0 -6px 14px rgba(10,30,90,.35), inset 0 4px 10px rgba(255,255,255,.55);
  transition: transform .18s ease, filter .18s ease; }
.sw-orb:hover{ transform:scale(1.06); filter:brightness(1.05); }
.sw-orb:active{ transform:scale(.97); }
.sw-orb::after{ content:''; position:absolute; left:14%; top:12%; width:34%; height:22%; border-radius:50%;
  background:linear-gradient(180deg, rgba(255,255,255,.85), rgba(255,255,255,0)); filter:blur(2px); transform:rotate(-18deg); }
.sw-core{ position:absolute; left:50%; top:50%; width:14px; height:14px; margin:-7px 0 0 -7px; border-radius:50%;
  background:#fff; box-shadow:0 0 14px 4px rgba(255,255,255,.9); }
.sw-orb.busy .sw-core{ animation:sw-breathe 1.05s ease-in-out infinite; }
.sw-orb.busy::before{ content:''; position:absolute; inset:-6px; border-radius:50%; border:2px solid rgba(91,168,255,.55);
  animation:sw-ring 1.6s ease-out infinite; }
.sw-orb.ok::before{ border-color:rgba(24,178,107,.55); animation-duration:1.3s; }
.sw-orb.warn::before{ border-color:rgba(224,138,0,.6); animation-duration:1.1s; }
.sw-orb.rec{ animation:sw-pulse-rec 1s ease-out infinite; }
@keyframes sw-breathe{ 0%,100%{ transform:scale(.8); opacity:.7 } 50%{ transform:scale(1.12); opacity:1 } }
@keyframes sw-ring{ 0%{ transform:scale(.95); opacity:.9 } 100%{ transform:scale(1.55); opacity:0 } }
@keyframes sw-pulse-rec{ 0%{ box-shadow:0 0 0 0 rgba(255,80,70,.55), 0 10px 34px rgba(60,120,255,.45) } 70%{ box-shadow:0 0 0 22px rgba(255,80,70,0), 0 10px 34px rgba(60,120,255,.45) } 100%{ box-shadow:0 0 0 0 rgba(255,80,70,0), 0 10px 34px rgba(60,120,255,.45) } }

.sw-mode{ position:fixed; inset:0; z-index:80; pointer-events:auto; background:rgba(6,10,18,.6); backdrop-filter:blur(24px) saturate(1.15); -webkit-backdrop-filter:blur(24px) saturate(1.15); overflow:hidden;
  font:inherit; color:#f2f5fb; animation:sw-in .22s ease both; }
@keyframes sw-in{ from{ opacity:0 } to{ opacity:1 } }
.sw-stage{ position:absolute; inset:0; width:100%; height:100%; object-fit:contain; background:#05070d; }
.sw-top{ position:absolute; pointer-events:auto; left:50%; top:12px; transform:translateX(-50%); display:flex; align-items:center; gap:10px;
  padding:8px 12px 8px 10px; border-radius:26px; z-index:5; max-width:calc(100vw - 24px);
  background:rgba(10,14,24,.72); backdrop-filter:blur(22px) saturate(1.4); -webkit-backdrop-filter:blur(22px);
  border:1px solid rgba(255,255,255,.12); box-shadow:0 14px 40px rgba(0,0,0,.45); }
.sw-orb-sm{ width:26px; height:26px; border-radius:50%; flex:none; transition:transform .12s ease, box-shadow .12s ease;
  background: radial-gradient(circle at 34% 28%, #f2fbff 0%, #9fd8ff 22%, #4f9dff 55%, #2f63e8 82%, #1b3fb8 100%);
  box-shadow:0 0 14px rgba(79,157,255,.55); }
.sw-orb-sm.live{ box-shadow:0 0 0 3px rgba(255,80,70,.25), 0 0 24px rgba(255,90,80,.65); }
.sw-name{ font-size:13.5px; font-weight:650; letter-spacing:.02em; white-space:nowrap; }
.sw-tag{ font-size:11px; color:rgba(242,245,251,.5); max-width:180px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.sw-chip{ display:inline-flex; align-items:center; gap:5px; padding:2px 8px; border-radius:20px; font-size:11px; white-space:nowrap;
  background:rgba(255,255,255,.08); border:1px solid rgba(255,255,255,.12); }
.sw-dot{ width:6px; height:6px; border-radius:50%; }
.sw-exit{ padding:5px 12px; border-radius:18px; border:1px solid rgba(255,255,255,.16); background:rgba(255,255,255,.06);
  color:#f2f5fb; font:inherit; font-size:12px; cursor:pointer; white-space:nowrap; }
.sw-exit:hover{ background:rgba(255,255,255,.14); }

.sw-chat{ position:absolute; pointer-events:auto; right:16px; top:64px; bottom:96px; width:372px; max-width:calc(100vw - 32px); z-index:4;
  display:flex; flex-direction:column; border-radius:20px; overflow:hidden;
  background:rgba(10,14,24,.66); backdrop-filter:blur(26px) saturate(1.4); -webkit-backdrop-filter:blur(26px);
  border:1px solid rgba(255,255,255,.1); box-shadow:0 24px 70px rgba(0,0,0,.5); }
.sw-chat-head{ display:flex; align-items:center; gap:8px; padding:10px 14px; border-bottom:1px solid rgba(255,255,255,.08);
  font-size:12px; color:rgba(242,245,251,.55); }
.sw-chat-body{ flex:1; overflow-y:auto; padding:12px 12px 8px; display:flex; flex-direction:column; gap:8px; }
.sw-chat-body::-webkit-scrollbar{ width:5px } .sw-chat-body::-webkit-scrollbar-thumb{ background:rgba(255,255,255,.18); border-radius:3px }
.sw-msg{ max-width:88%; padding:8px 12px; border-radius:16px; font-size:13px; line-height:1.5; word-break:break-word;
  animation:sw-pop .2s ease both; }
@keyframes sw-pop{ from{ opacity:0; transform:translateY(6px) scale(.98) } to{ opacity:1; transform:none } }
.sw-msg.user{ align-self:flex-end; background:linear-gradient(135deg,#4f9dff,#6a6bff); color:#fff;
  border-bottom-right-radius:6px; box-shadow:0 6px 18px rgba(79,157,255,.3); }
.sw-msg.bot{ align-self:flex-start; background:rgba(255,255,255,.08); border:1px solid rgba(255,255,255,.08);
  border-bottom-left-radius:6px; color:#f2f5fb; }
.sw-msg.act{ align-self:flex-start; max-width:100%; padding:2px 10px; font-family:Consolas,'SF Mono',monospace;
  font-size:11px; color:rgba(242,245,251,.55); }
.sw-msg.ok{ align-self:flex-start; padding:4px 10px; font-size:12.5px; color:#5ff0a0; }
.sw-msg.err{ align-self:flex-start; padding:6px 10px; font-size:12px; color:#ff8e84; background:rgba(255,90,77,.1);
  border:1px solid rgba(255,90,77,.25); }
.sw-msg.sys{ align-self:center; font-size:11.5px; color:rgba(242,245,251,.42); padding:2px 8px; }
.sw-empty{ margin:auto; display:flex; flex-direction:column; align-items:center; gap:12px; text-align:center; padding:16px 8px; }
.sw-empty .orb{ width:64px; height:64px; border-radius:50%;
  background: radial-gradient(circle at 34% 28%, #f2fbff 0%, #9fd8ff 22%, #4f9dff 55%, #2f63e8 82%, #1b3fb8 100%);
  box-shadow:0 0 44px rgba(79,157,255,.5); animation:sw-breathe 2.6s ease-in-out infinite; }
.sw-empty .t1{ font-size:15px; font-weight:600; }
.sw-empty .t2{ font-size:12px; color:rgba(242,245,251,.5); line-height:1.5; }
.sw-empty .ex{ display:flex; flex-direction:column; gap:6px; width:100%; }
.sw-empty .ex button{ padding:7px 11px; border-radius:12px; border:1px solid rgba(255,255,255,.12); background:rgba(255,255,255,.05);
  color:rgba(242,245,251,.82); font:inherit; font-size:12px; cursor:pointer; text-align:left; }
.sw-empty .ex button:hover{ background:rgba(255,255,255,.12); color:#fff; }
.sw-typing{ align-self:flex-start; display:flex; gap:4px; padding:9px 12px; border-radius:16px; border-bottom-left-radius:6px;
  background:rgba(255,255,255,.08); }
.sw-typing i{ width:6px; height:6px; border-radius:50%; background:rgba(242,245,251,.7); animation:sw-typing 1.1s ease-in-out infinite; }
.sw-typing i:nth-child(2){ animation-delay:.15s } .sw-typing i:nth-child(3){ animation-delay:.3s }
@keyframes sw-typing{ 0%,60%,100%{ opacity:.25; transform:translateY(0) } 30%{ opacity:1; transform:translateY(-2px) } }

.sw-pill{ position:absolute; pointer-events:auto; left:50%; bottom:24px; transform:translateX(-50%); display:flex; align-items:center; gap:6px;
  width:min(620px, calc(100vw - 40px)); padding:7px; border-radius:34px; z-index:6;
  background:rgba(16,20,30,.78); backdrop-filter:blur(26px) saturate(1.5); -webkit-backdrop-filter:blur(26px);
  border:1px solid rgba(255,255,255,.14); box-shadow:0 20px 60px rgba(0,0,0,.55); }
.sw-pill input{ flex:1; min-width:0; height:38px; padding:0 12px; border-radius:19px; border:1px solid transparent; outline:none;
  background:transparent; color:#f2f5fb; font:inherit; font-size:14px; }
.sw-pill input::placeholder{ color:rgba(242,245,251,.42); }
.sw-ic{ width:38px; height:38px; flex:none; border-radius:50%; border:1px solid rgba(255,255,255,.16); background:rgba(255,255,255,.06);
  color:#f2f5fb; display:flex; align-items:center; justify-content:center; cursor:pointer; padding:0; font:inherit; font-size:12px;
  transition:background .15s ease, transform .1s ease; position:relative; }
.sw-ic:hover{ background:rgba(255,255,255,.14); }
.sw-ic:active{ transform:scale(.94); }
.sw-ic.rec{ background:rgba(255,80,70,.2); border-color:rgba(255,80,70,.6); color:#ff8a80; }
.sw-ic.live{ box-shadow:0 0 0 0 rgba(255,80,70,.5); }
.sw-ring{ position:absolute; inset:-6px; border-radius:50%; border:2px solid rgba(255,90,80,.5); pointer-events:none;
  animation:sw-ring 1.4s ease-out infinite; }
.sw-ic.send{ border:none; color:#fff; background:linear-gradient(135deg,#4f9dff,#6a6bff); box-shadow:0 4px 16px rgba(79,157,255,.5); }
.sw-listen{ font-size:12px; color:rgba(242,245,251,.55); white-space:nowrap; padding:0 3px 0 6px; display:flex; align-items:center; gap:5px; }
.sw-listen i{ width:5px; height:5px; border-radius:50%; background:#ff6a5f; animation:sw-blink 1s ease-in-out infinite; }
@keyframes sw-blink{ 0%,100%{ opacity:.25 } 50%{ opacity:1 } }

.sw-confirm{ position:absolute; pointer-events:auto; left:50%; top:50%; transform:translate(-50%,-50%); width:min(420px, calc(100vw - 40px));
  background:rgba(24,22,14,.9); border:1px solid rgba(224,138,0,.55); border-radius:16px; padding:14px 16px; z-index:7;
  display:flex; flex-direction:column; gap:10px; box-shadow:0 24px 70px rgba(0,0,0,.6); animation:sw-pop .18s ease both; }
.sw-confirm .t{ font-size:13.5px; color:#ffc266; line-height:1.45; }
.sw-confirm .row{ display:flex; gap:8px; }
.sw-btn{ flex:1; padding:8px 0; border-radius:10px; border:1px solid rgba(255,255,255,.18); background:transparent; color:#f2f5fb;
  font:inherit; font-size:13px; cursor:pointer; }
.sw-btn.go{ border:none; background:#18b26b; color:#04140b; font-weight:650; }
.sw-caption{ position:absolute; left:50%; bottom:96px; transform:translateX(-50%); max-width:min(620px, calc(100vw - 40px));
  padding:6px 14px; border-radius:14px; background:rgba(6,8,14,.72); backdrop-filter:blur(12px); font-size:14px; z-index:4;
  pointer-events:none; animation:sw-fade .2s ease both; }
@keyframes sw-fade{ from{ opacity:0; transform:translateY(4px) } to{ opacity:1; transform:none } }

.sw-center{ position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:18px; pointer-events:none; z-index:2; }
.sw-big{ width:150px; height:150px; border-radius:50%; position:relative; transition:transform .12s ease;
  background: radial-gradient(circle at 34% 28%, #f2fbff 0%, #9fd8ff 22%, #4f9dff 55%, #2f63e8 82%, #1b3fb8 100%);
  box-shadow:0 0 80px rgba(79,157,255,.55), inset 0 -14px 30px rgba(10,30,90,.4); }
.sw-big.live{ box-shadow:0 0 90px rgba(255,90,80,.55), inset 0 -14px 30px rgba(90,10,20,.4); }
.sw-big-glow{ position:absolute; inset:-30px; border-radius:50%; border:2px solid rgba(120,180,255,.35); animation:sw-ring 2.6s ease-out infinite; }
.sw-status{ font-size:15px; color:rgba(242,245,251,.88); text-shadow:0 2px 12px rgba(0,0,0,.6); }
.sw-last{ max-width:620px; text-align:center; font-size:15.5px; color:#fff; padding:6px 14px; border-radius:14px; background:rgba(6,8,14,.66); backdrop-filter:blur(12px); }
.sw-hintline{ font-size:12.5px; color:rgba(242,245,251,.55); text-shadow:0 2px 10px rgba(0,0,0,.6); }
.sw-mode button, .sw-mode [role="button"], .sw-orb { cursor:pointer !important; }
.sw-mode button *, .sw-mode [role="button"] * { cursor:inherit !important; }
.sw-mode input { cursor:text; }
.sw-mode button:disabled { cursor:default !important; }
@media (prefers-reduced-motion: reduce){ .sw-orb, .sw-core, .sw-empty .orb, .sw-ic, .sw-msg, .sw-ring { animation:none !important; } }
`;

    const STATUS = {
      idle: { label: '待命', color: '#8b93a3' },
      thinking: { label: '正在看屏幕', color: '#5ba8ff' },
      acting: { label: '正在操作', color: '#3ddc84' },
      confirming: { label: '等你确认', color: '#ffb020' },
      error: { label: '出错了', color: '#ff5a4d' },
    };
    function st(s) { return STATUS[s] || STATUS.idle; }

    function actionLine(a) {
      if (!a || !a.action) return '';
      if (a.action === 'click') return 'click  (' + a.x + ', ' + a.y + ')' + (a.button && a.button !== 'left' ? ' ' + a.button : '') + (a.count > 1 ? ' ×' + a.count : '');
      if (a.action === 'move') return 'move  (' + a.x + ', ' + a.y + ')';
      if (a.action === 'type') return 'type  "' + String(a.text || '').slice(0, 30) + (String(a.text || '').length > 30 ? '…' : '') + '"';
      if (a.action === 'key') return 'key  ' + (a.keys || '');
      if (a.action === 'scroll') return 'scroll  ' + (a.dy > 0 ? 'up ' : 'down ') + Math.abs(a.dy || 0);
      if (a.action === 'wait') return 'wait  ' + a.ms + ' ms';
      return a.action;
    }

    function encodeWav(chunks, inRate) {
      var total = 0;
      for (var i = 0; i < chunks.length; i++) total += chunks[i].length;
      var mono = new Float32Array(total);
      var off = 0;
      for (var i2 = 0; i2 < chunks.length; i2++) { mono.set(chunks[i2], off); off += chunks[i2].length; }
      var outRate = 16000;
      var ratio = inRate / outRate;
      var outLen = Math.floor(total / ratio);
      var samples = new Int16Array(outLen);
      for (var j = 0; j < outLen; j++) {
        var src = Math.floor(j * ratio);
        var s = Math.max(-1, Math.min(1, mono[src] || 0));
        samples[j] = s < 0 ? s * 0x8000 : s * 0x7FFF;
      }
      var buf = new ArrayBuffer(44 + outLen * 2);
      var view = new DataView(buf);
      function ws(o, str) { for (var k = 0; k < str.length; k++) view.setUint8(o + k, str.charCodeAt(k)); }
      ws(0, 'RIFF'); view.setUint32(4, 36 + outLen * 2, true); ws(8, 'WAVE'); ws(12, 'fmt ');
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, outRate, true); view.setUint32(28, outRate * 2, true);
      view.setUint16(32, 2, true); view.setUint16(34, 16, true); ws(36, 'data'); view.setUint32(40, outLen * 2, true);
      for (var k2 = 0; k2 < outLen; k2++) view.setInt16(44 + k2 * 2, samples[k2], true);
      return new Uint8Array(buf);
    }

    function bytesToBase64(bytes) {
      var bin = ''; var chunk = 0x8000;
      for (var i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      return btoa(bin);
    }

    function SwoopOverlay() {
      const [mode, setMode] = useState(false);
      const [snap, setSnap] = useState(null);
      const [say, setSay] = useState('');
      const [confirmReq, setConfirmReq] = useState(null);
      const [ask, setAsk] = useState(null);
      const [input, setInput] = useState('');
      const [tick, setTick] = useState(0);
      const [conv, setConv] = useState([]);
      const [recording, setRecording] = useState(false);
      const [recSecs, setRecSecs] = useState(0);
      const [level, setLevel] = useState(0);
      const [voiceOff, setVoiceOff] = useState(false);
      const [stage, setStage] = useState(false);
      const [speaking, setSpeaking] = useState(false);
      const [transcriptOpen, setTranscriptOpen] = useState(false);
      const [pos, setPos] = useState(function () {
        try { var v = localStorage.getItem('swoop-orb-x'); if (v != null) return Number(v); } catch (e) {}
        return Math.round((typeof window !== 'undefined' ? window.innerWidth : 1200) / 2 - 29);
      });
      const dragRef = useRef(null);
      const lastEsc = useRef(0);
      const recRef = useRef(null);
      const chatEnd = useRef(null);
      const modeRef = useRef(false);
      const statusRef = useRef('idle');
      modeRef.current = mode;
      const seq = useRef(0);
      const echoRef = useRef([]);
      const lastSentRef = useRef(null);
      const sendTimesRef = useRef([]);
      const discardRef = useRef(null);

      function addMsg(role, text) {
        const id = ++seq.current;
        setConv(function (c) { return c.concat([{ id: id, role: role, text: text }]).slice(-80); });
      }

      useEffect(function () {
        let alive = true;
        const es = new EventSource(API + 'events');
        es.onmessage = function (e) {
          if (!alive) return;
          let ev;
          try { ev = JSON.parse(e.data); } catch (err) { return; }
          if (ev.snapshot) setSnap(ev.snapshot);
          if (ev.type === 'state') setSnap(function (s) { return s ? Object.assign({}, s, { status: ev.state, task: ev.task || s.task }) : s; });
          if (ev.type === 'assistant' && ev.say) { setSay(ev.say); addMsg('bot', ev.say); if (speakRef.current) speakRef.current(ev.say); }
          if (ev.type === 'action' && ev.action) addMsg('act', actionLine(ev.action));
          if (ev.type === 'confirm-request') setConfirmReq({ text: ev.confirm });
          if (ev.type === 'ask') { setAsk(ev.question || ''); addMsg('bot', ev.question || ''); if (speakRef.current) speakRef.current(ev.question || ''); }
          if (ev.type === 'done') { setConfirmReq(null); addMsg('ok', '✓ ' + (ev.summary || '完成')); if (ev.summary && speakRef.current) speakRef.current(ev.summary); }
          if (ev.type === 'error') { addMsg('err', ev.error || 'error'); }
          if (ev.type === 'confirm') setConfirmReq(null);
          if (ev.type === 'stop') { setSay(''); setAsk(null); setConfirmReq(null); addMsg('sys', '已停止'); }
          if (ev.type === 'declined') addMsg('sys', '已取消该动作');
        };
        return function () { alive = false; es.close(); };
      }, []);

      useEffect(function () {
        if (!mode) return undefined;
        let alive = true;
        const load = function () {
          fetch(API + 'status').then(function (r) { return r.json(); }).then(function (j) {
            if (alive && j && j.ok) setSnap(j);
          }).catch(function () {});
        };
        load();
        const a = setInterval(load, 2000);
        const b = setInterval(function () { setTick(function (t) { return t + 1; }); }, 700);
        return function () { alive = false; clearInterval(a); clearInterval(b); };
      }, [mode]);

      useEffect(function () {
        function onKey(e) {
          if (e.key !== 'Escape' || !modeRef.current) return;
          const now = Date.now();
          const active = statusRef.current !== 'idle';
          if (active) {
            if (now - lastEsc.current < 1000) { post('stop'); lastEsc.current = 0; }
            else lastEsc.current = now;
          } else {
            setMode(false);
          }
        }
        window.addEventListener('keydown', onKey, true);
        return function () { window.removeEventListener('keydown', onKey, true); };
      }, []);

      useEffect(function () {
        if (chatEnd.current) chatEnd.current.scrollTop = chatEnd.current.scrollHeight;
      }, [conv]);

      useEffect(function () {
        if (!recording) return undefined;
        const t0 = Date.now(); setRecSecs(0);
        const iv = setInterval(function () { setRecSecs(Math.floor((Date.now() - t0) / 1000)); }, 250);
        return function () { clearInterval(iv); };
      }, [recording]);

      useEffect(function () {
        function onMove(e) {
          if (!dragRef.current) return;
          const x = Math.max(8, Math.min(window.innerWidth - 66, e.clientX - dragRef.current.offset));
          dragRef.current.last = x;
          setPos(x);
        }
        function onUp() {
          if (!dragRef.current) return;
          dragRef.current.moved = Math.abs((dragRef.current.last || 0) - dragRef.current.start) > 4;
          window.setTimeout(function () { dragRef.current = null; }, 0);
        }
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        return function () { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
      }, []);

      useEffect(function () {
        try { localStorage.setItem('swoop-orb-x', String(Math.round(pos))); } catch (e) {}
      }, [pos]);

      const status = snap ? snap.status : 'idle';
      statusRef.current = status;
      const stInfo = st(status);
      const active = status !== 'idle';

      // ── voice: continuous listening with silence detection (hands-free) ──

      const discardRec = useCallback(function () {
        const r = recRef.current; recRef.current = null;
        setRecording(false); setLevel(0);
        if (!r) return;
        clearInterval(r.timer);
        try { r.proc.disconnect(); r.src.disconnect(); r.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
        try { r.ac.close(); } catch (e) {}
      }, []);
      discardRef.current = discardRec;

      const lastSpokenRef = useRef('');
      const speak = useCallback(async function (text) {
        const t = String(text || '').trim();
        if (!t || t === lastSpokenRef.current) return;
        lastSpokenRef.current = t;
        try {
          echoRef.current.push({ n: String(t).replace(/\s+/g, '').replace(/[，。！？,.!?、；;：:]/g, ''), at: Date.now() });
          if (echoRef.current.length > 10) echoRef.current.shift();
          discardRec();
          const j = await post('speak', { text: t });
          if (!j || !j.ok || !j.pcm) return;
          const bin = atob(j.pcm);
          const n = Math.floor(bin.length / 2);
          const i16 = new Int16Array(n);
          for (let i = 0; i < n; i++) i16[i] = ((bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8)) << 16) >> 16;
          const AC = window.AudioContext || window.webkitAudioContext;
          const ac = new AC();
          const buf = ac.createBuffer(1, n, j.sampleRate || 24000);
          const f = buf.getChannelData(0);
          for (let i = 0; i < n; i++) f[i] = i16[i] / 32768;
          const src = ac.createBufferSource(); src.buffer = buf; src.connect(ac.destination);
          setSpeaking(true);
          await new Promise(function (res) { src.onended = res; src.start(); });
          ac.close().catch(function () {});
        } catch (e) {
        } finally { setSpeaking(false); }
      }, [discardRec]);
      const speakRef = useRef(speak); speakRef.current = speak;

      const finalizeRec = useRef(null);

      const stopRec = useCallback(async function () {
        const r = recRef.current; recRef.current = null;
        setRecording(false); setLevel(0);
        if (!r) return;
        clearInterval(r.timer);
        try { r.proc.disconnect(); r.src.disconnect(); r.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
        try { await r.ac.close(); } catch (e) {}
        if (!r.chunks.length) return;
        const wav = encodeWav(r.chunks, r.rate);
        const j = await post('voice', { wav: bytesToBase64(wav), language: 'auto' });
        if (!(j && j.ok && j.text)) {
          if (j && j.ok) { addMsg('sys', '没听清，点一下麦克风继续说'); setVoiceOff(true); }
          else { addMsg('err', (j && j.error) || '语音识别失败'); setVoiceOff(true); }
          return;
        }
        const text = String(j.text).trim();
        const norm = function (t) { return String(t || '').replace(/\s+/g, '').replace(/[，。！？,.!?、；;：:]/g, ''); };
        const nt = norm(text);
        const now = Date.now();
        // echo guard: ignore what TTS just said
        if (echoRef.current.some(function (x) { return now - x.at < 15000 && x.n && (x.n.indexOf(nt) >= 0 || nt.indexOf(x.n) >= 0); })) return;
        // duplicate guard
        if (lastSentRef.current && lastSentRef.current.text === nt && now - lastSentRef.current.at < 10000) return;
        // runaway guard
        sendTimesRef.current.push(now);
        sendTimesRef.current = sendTimesRef.current.filter(function (t) { return now - t < 20000; });
        if (sendTimesRef.current.length > 3) { addMsg('sys', '语音已暂停：检测到重复触发，点一下麦克风继续'); setVoiceOff(true); return; }
        lastSentRef.current = { text: nt, at: now };
        // barge-in: if Swoop is busy the engine replaces its task at the next step
        sendTextRef.current(text);
      }, []);
      finalizeRec.current = stopRec;

      const sendText = useCallback(function (text0) {
        const text = String(text0 == null ? input : text0).trim();
        if (!text) return;
        setInput(''); setConfirmReq(null); setAsk(null);
        addMsg('user', text);
        post('command', { text: text });
      }, [input]);
      const sendTextRef = useRef(sendText);
      sendTextRef.current = sendText;

      const startRec = useCallback(async function () {
        if (recRef.current) return;
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const AC = window.AudioContext || window.webkitAudioContext;
          const ac = new AC();
          const src = ac.createMediaStreamSource(stream);
          const proc = ac.createScriptProcessor(4096, 1, 1);
          const chunks = [];
          const rec = { stream: stream, ac: ac, src: src, proc: proc, chunks: chunks, rate: ac.sampleRate,
            vad: { speaking: false, lastVoice: 0, startAt: Date.now(), lastLevel: 0 } };
          proc.onaudioprocess = function (e) {
            const buf = e.inputBuffer.getChannelData(0);
            chunks.push(new Float32Array(buf));
            var sum = 0;
            for (var i = 0; i < buf.length; i += 2) sum += buf[i] * buf[i];
            const rms = Math.sqrt(sum / (buf.length / 2));
            const now = Date.now();
            const v = rec.vad;
            if (rms > 0.022) {
              v.loud = (v.loud || 0) + 1;
              if (!v.speaking && v.loud >= 3) { v.speaking = true; v.speechStart = now; }
              v.lastVoice = now;
            } else { v.loud = 0; }
            if (now - v.lastLevel > 110) {
              v.lastLevel = now;
              setLevel(Math.min(1, rms * 9));
            }
            if (v.speaking && now - v.lastVoice > 1400) { finalizeRec.current && finalizeRec.current(); return; }
            if (v.speaking && now - v.startAt > 45000) { finalizeRec.current && finalizeRec.current(); }
            if (!v.speaking && now - v.startAt > 20000) { discardRef.current && discardRef.current(); }
          };
          src.connect(proc); proc.connect(ac.destination);
          recRef.current = rec;
          setRecording(true);
        } catch (err) {
          addMsg('err', '无法使用麦克风：' + (err && err.message ? err.message : err));
          setVoiceOff(true);
        }
      }, []);

      // auto-listen: when Swoop Mode opens, and again after each task settles
      const autoRef = useRef(false);
      useEffect(function () {
        if (!mode) return undefined;
        if (voiceOff || speaking) return undefined;
        if (recRef.current) return undefined;
        const t = setTimeout(function () { if (!recRef.current) startRec(); }, 400);
        return function () { clearTimeout(t); };
      }, [mode, voiceOff, speaking, status, recording, startRec]);

      const toggleMic = useCallback(function () {
        if (recRef.current) { stopRec(); setVoiceOff(true); }
        else { setVoiceOff(false); startRec(); }
      }, [startRec, stopRec]);

      const orbClass = 'sw-orb' + (recording ? ' rec' : '') + (status === 'thinking' ? ' busy' : '') + (status === 'acting' ? ' busy ok' : '') + (status === 'confirming' ? ' busy warn' : '');

      const orb = h('button', {
        type: 'button', className: orbClass, 'aria-label': 'Swoop', title: '点击进入 Swoop Mode · 拖动可移动',
        onPointerDown: function (e) {
          if (e.button !== 0) return;
          dragRef.current = { offset: e.clientX - pos, start: pos, last: pos };
        },
        onClick: function () {
          if (dragRef.current && dragRef.current.moved) return;
          setVoiceOff(false); setMode(true);
        },
        style: { left: pos + 'px', top: '14px' },
      }, h('span', { className: 'sw-core' }));

      if (!mode) {
        return h('div', { className: 'sw-root' }, h('style', null, CSS), orb);
      }

      const examples = ['把刚才那段总结成三条要点', '帮我打开浏览器搜索 明天吉隆坡天气', '在这页里找到“保存”并点它'];

      const chat = h('div', { className: 'sw-chat' },
        h('div', { className: 'sw-chat-head' },
          h('span', '对话'), h('span', { style: { flex: 1 } }),
          h('span', { style: { color: 'rgba(242,245,251,.38)' } }, 'Swoop × 你')
        ),
        h('div', { className: 'sw-chat-body', ref: chatEnd },
          conv.length === 0 ? h('div', { className: 'sw-empty' },
            h('div', { className: 'orb' }),
            h('div', { className: 't1' }, recording ? '我在听… 说完我直接做' : '直接说，它就在你的电脑上动手'),
            h('div', { className: 't2' }, recording ? '不用按键 · 说完自动发送 · 做完自动再听' : '看得到屏幕 · 动得了鼠标键盘 · 危险动作先问你'),
            h('div', { className: 'ex' }, examples.map(function (ex) {
              return h('button', { key: ex, type: 'button', onClick: function () { sendText(ex); } }, ex);
            }))
          ) : conv.map(function (m) {
            const cls = 'sw-msg ' + (m.role === 'user' ? 'user' : m.role === 'bot' ? 'bot' : m.role === 'act' ? 'act' : m.role === 'ok' ? 'ok' : m.role === 'err' ? 'err' : 'sys');
            return h('div', { key: m.id, className: cls }, m.text);
          }),
          (active && !confirmReq && (status === 'thinking' || status === 'acting')) ? h('div', { className: 'sw-typing' }, h('i'), h('i'), h('i')) : null,
          ask ? h('div', { className: 'sw-msg sys', style: { color: '#ffc266' } }, '需要你：' + ask) : null
        )
      );

      const pill = h('div', { className: 'sw-pill' },
        h('button', {
          type: 'button', className: 'sw-ic' + (recording ? ' rec live' : ''), onClick: toggleMic,
          title: recording ? '停止（会结束连续语音）' : '继续语音',
        }, recording ? h('span', { style: { width: 11, height: 11, borderRadius: 3, background: '#ff6a5f', display: 'block' } })
          : h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' },
            h('path', { d: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z' }), h('path', { d: 'M19 11a7 7 0 0 1-14 0' }), h('path', { d: 'M12 18v3' })
          ),
          recording ? h('span', { className: 'sw-ring', style: { transform: 'scale(' + (1 + level * 0.5) + ')', opacity: 0.25 + level * 0.75 } }) : null
        ),
        h('input', {
          value: input,
          placeholder: recording ? '在听…' : '也可以打字…',
          onChange: function (e) { setInput(e.target.value); },
          onKeyDown: function (e) { if (e.key === 'Enter') { e.preventDefault(); sendText(); } },
        }),
        h('button', { type: 'button', className: 'sw-ic send', title: '发送 (Enter)', onClick: function () { sendText(); } },
          h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'currentColor' }, h('path', { d: 'M3.4 20.4l17.45-7.48a1 1 0 0 0 0-1.84L3.4 3.6a.993.993 0 0 0-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z' }))
        ),
        h('button', { type: 'button', className: 'sw-ic', title: '停止 (Esc Esc)', onClick: function () { post('stop'); } }, '停')
      );

      const confirmCard = confirmReq ? h('div', { className: 'sw-confirm' },
        h('div', { className: 't' }, '下一步要执行：' + confirmReq.text),
        h('div', { className: 'row' },
          h('button', { type: 'button', className: 'sw-btn go', onClick: function () { post('confirm', { allow: true }); setConfirmReq(null); } }, '执行'),
          h('button', { type: 'button', className: 'sw-btn', onClick: function () { post('confirm', { allow: false }); setConfirmReq(null); } }, '不要')
        )
      ) : null;

      return h('div', { className: 'sw-mode' },
        h('style', null, CSS),
        stage ? h('img', {
          className: 'sw-stage', alt: '', src: API + 'frame?t=' + tick,
          onError: function (e) { e.currentTarget.style.opacity = 0.25; },
          onLoad: function (e) { e.currentTarget.style.opacity = 1; },
        }) : null,
        h('div', { className: 'sw-top' },
          h('span', { className: 'sw-orb-sm' + (recording ? ' live' : ''), style: recording ? { transform: 'scale(' + (1 + level * 0.35) + ')' } : undefined }),
          h('span', { className: 'sw-name' }, 'Swoop Mode'),
          h('span', { className: 'sw-chip' }, h('span', { className: 'sw-dot', style: { background: stInfo.color } }), stInfo.label),
          (snap && snap.model) ? h('span', { className: 'sw-tag' }, snap.model) : null,
          h('button', { type: 'button', className: 'sw-exit', onClick: function () { setStage(function (v) { return !v; }); }, title: '实时屏幕画面（可选）' }, stage ? '收起画面' : '画面'),
          h('button', { type: 'button', className: 'sw-exit', onClick: function () { setTranscriptOpen(function (v) { return !v; }); }, title: '文字记录' }, transcriptOpen ? '收起记录' : '记录'),
          h('button', { type: 'button', className: 'sw-exit', onClick: function () { setMode(false); }, title: 'Esc 退出' }, '退出')
        ),
        transcriptOpen ? chat : h('div', { className: 'sw-center' },
          h('div', { className: 'sw-big' + (recording ? ' live' : ''), style: recording ? { transform: 'scale(' + (1 + level * 0.22) + ')' } : undefined }, h('span', { className: 'sw-big-glow' })),
          h('div', { className: 'sw-status' }, speaking ? 'Swoop 正在说…' : recording ? '在听…' : (active ? stInfo.label : '说句话就行')),
          (say && !active) ? h('div', { className: 'sw-last' }, '“' + say + '”') : null,
          (!conv.length && !recording && !active) ? h('div', { className: 'sw-hintline' }, '点浮球进来说话 — 说完自动做，做完自动再听') : null
        ),
        confirmCard,
        (say && !active) ? h('div', { className: 'sw-caption' }, say) : null,
        recording ? h('div', { className: 'sw-listen', style: { position: 'absolute', left: '50%', bottom: 74, transform: 'translateX(-50%)', zIndex: 6 } }, h('i'), '在听…') : null,
        pill
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('shell.overlay', function () {
          return ctx.slots.register({ name: 'shell.overlay', id: 'swoop.overlay', order: 80 }, SwoopOverlay);
        });
      },
    };
  },
});
