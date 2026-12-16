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

    const LANG_ZH = typeof navigator !== 'undefined' && String(navigator.language || '').toLowerCase().indexOf('zh') === 0;
    function t(zh, en) { return LANG_ZH ? zh : en; }

    // ── pure voice helpers (no DOM/React; node self-check extracts this block) ──
    const STOP_WORDS = ['停', '停下', '停止', '取消', '算了', '不要', '不用了', '别做了'];
    const DEFAULT_CFG = { vadThreshold: 0.022, endSilenceMs: 1400, minSpeechMs: 350, maxUtteranceMs: 45000, wakeWord: '' };
    function normText(s) { return String(s == null ? '' : s).replace(/[\s\p{P}]/gu, ''); }
    function isStopWord(s) { return STOP_WORDS.indexOf(normText(s)) >= 0; }
    function parseCfg(raw) {
      const out = Object.assign({}, DEFAULT_CFG);
      let j;
      try { j = JSON.parse(raw); } catch (e) { return out; }
      if (!j || typeof j !== 'object' || Array.isArray(j)) return out;
      ['vadThreshold', 'endSilenceMs', 'minSpeechMs', 'maxUtteranceMs'].forEach(function (k) {
        if (typeof j[k] === 'number' && isFinite(j[k])) out[k] = j[k];
      });
      if (typeof j.wakeWord === 'string') out.wakeWord = j.wakeWord;
      return out;
    }
    function loadCfg() {
      let raw = null;
      try { raw = localStorage.getItem('swoop-settings'); } catch (e) {}
      return parseCfg(raw);
    }
    function hasWakeWord(text, wakeWord) {
      const w = String(wakeWord == null ? '' : wakeWord).trim().toLowerCase();
      if (!w) return true;
      return String(text == null ? '' : text).toLowerCase().indexOf(w) >= 0;
    }
    // ── end pure voice helpers ──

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
.sw-orb.working::before{ border-color:rgba(91,168,255,.22); border-top-color:rgba(170,215,255,.95); border-right-color:rgba(100,170,255,.7); animation:sw-spin 1.05s linear infinite; }
.sw-orb.ok.working::before{ border-color:rgba(24,178,107,.22); border-top-color:rgba(120,245,180,.95); border-right-color:rgba(40,200,125,.7); }
.sw-orb.speaking::before{ content:''; position:absolute; inset:-6px; border-radius:50%; border:2px solid rgba(120,190,255,.65); animation:sw-say 1.25s ease-out infinite; }
.sw-orb.rec{ animation:sw-pulse-rec 1s ease-out infinite; }
@keyframes sw-breathe{ 0%,100%{ transform:scale(.8); opacity:.7 } 50%{ transform:scale(1.12); opacity:1 } }
@keyframes sw-ring{ 0%{ transform:scale(.95); opacity:.9 } 100%{ transform:scale(1.55); opacity:0 } }
@keyframes sw-pulse-rec{ 0%{ box-shadow:0 0 0 0 rgba(255,80,70,.55), 0 10px 34px rgba(60,120,255,.45) } 70%{ box-shadow:0 0 0 22px rgba(255,80,70,0), 0 10px 34px rgba(60,120,255,.45) } 100%{ box-shadow:0 0 0 0 rgba(255,80,70,0), 0 10px 34px rgba(60,120,255,.45) } }
@keyframes sw-spin{ to{ transform:rotate(360deg); } }
@keyframes sw-say{ 0%{ transform:scale(.95); opacity:.85; box-shadow:0 0 0 0 rgba(120,190,255,.42); } 100%{ transform:scale(1.9); opacity:0; box-shadow:0 0 0 16px rgba(120,190,255,0); } }

.sw-mode{ position:fixed; inset:0; z-index:80; pointer-events:none; background:transparent; overflow:hidden;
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
.sw-mini-status{ position:absolute; transform:translateX(-50%); background:rgba(8,11,18,.72); color:#f2f5fb; font-size:12px; padding:3px 10px; border-radius:12px; white-space:nowrap; pointer-events:none; backdrop-filter:blur(10px); }
.sw-mini-say{ position:fixed; left:50%; bottom:42px; transform:translateX(-50%); max-width:640px; text-align:center; background:rgba(8,11,18,.74); color:#fff; font-size:15px; line-height:1.45; padding:8px 16px; border-radius:16px; pointer-events:none; z-index:81; backdrop-filter:blur(12px); }
@media (prefers-reduced-motion: reduce){ .sw-orb, .sw-orb::before, .sw-core, .sw-empty .orb, .sw-ic, .sw-msg, .sw-ring { animation:none !important; } }
`;

    const STATUS = {
      idle: { label: t('待命', 'Idle'), color: '#8b93a3' },
      thinking: { label: t('正在看屏幕', 'Looking at the screen'), color: '#5ba8ff' },
      acting: { label: t('正在操作', 'Working'), color: '#3ddc84' },
      confirming: { label: t('等你确认', 'Waiting for you'), color: '#ffb020' },
      error: { label: t('出错了', 'Something went wrong'), color: '#ff5a4d' },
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
      const [error, setError] = useState('');
      const [input, setInput] = useState('');
      const [tick, setTick] = useState(0);
      const [conv, setConv] = useState([]);
      const [recording, setRecording] = useState(false);
      const [recSecs, setRecSecs] = useState(0);
      const [level, setLevel] = useState(0);
      const [voiceOff, setVoiceOff] = useState(false);
      const [coolUntil, setCoolUntil] = useState(0);
      const [stage, setStage] = useState(false);
      const [speaking, setSpeaking] = useState(false);
      const [notice, setNotice] = useState('');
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
      const noticeTimer = useRef(null);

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
          if (ev.type === 'assistant' && ev.say) { setSay(ev.say); addMsg('bot', ev.say); }
          if (ev.type === 'action' && ev.action) addMsg('act', actionLine(ev.action));
          if (ev.type === 'confirm-request') setConfirmReq({ text: ev.confirm });
          if (ev.type === 'ask') { setAsk(ev.question || ''); addMsg('bot', ev.question || ''); if (speakRef.current) speakRef.current(ev.question || ''); }
          if (ev.type === 'done') { setConfirmReq(null); var doneText = (ev.summary && String(ev.summary).trim()) ? String(ev.summary).trim() : t('完成啦', 'Done'); addMsg('ok', '✓ ' + doneText); if (speakRef.current) speakRef.current(doneText); }
          if (ev.type === 'error') { addMsg('err', ev.error || 'error'); }
          if (ev.type === 'confirm') setConfirmReq(null);
          if (ev.type === 'stop') { setSay(''); setAsk(null); setConfirmReq(null); addMsg('sys', t('已停止', 'Stopped')); }
          if (ev.type === 'declined') addMsg('sys', t('已取消该动作', 'Action cancelled'));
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

      useEffect(function () {
        return function () { if (noticeTimer.current) clearTimeout(noticeTimer.current); };
      }, []);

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

      const speakSeq = useRef(0);
      const playingRef = useRef(null);
      const speak = useCallback(async function (text) {
        const t = String(text || '').trim();
        if (!t) return;
        const my = ++speakSeq.current;
        try {
          // one voice at a time: cancel anything already playing or about to play
          if (playingRef.current) { try { playingRef.current.stop(); } catch (e) {} playingRef.current = null; }
          echoRef.current.push({ n: normText(t), at: Date.now() });
          if (echoRef.current.length > 10) echoRef.current.shift();
          discardRec();
          const j = await post('speak', { text: t });
          if (my !== speakSeq.current) return;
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
          playingRef.current = src;
          setSpeaking(true);
          await new Promise(function (res) { src.onended = res; src.start(); });
          ac.close().catch(function () {});
        } catch (e) {
        } finally {
          if (my === speakSeq.current) { playingRef.current = null; setSpeaking(false); }
        }
      }, [discardRec]);
      const speakRef = useRef(speak); speakRef.current = speak;

      const stopSpeaking = useCallback(function () {
        speakSeq.current++;
        const p = playingRef.current; playingRef.current = null;
        if (p) { try { p.stop(); } catch (e) {} }
        setSpeaking(false);
      }, []);

      const triggerStop = useCallback(function () {
        post('stop');
        stopSpeaking();
        setNotice(t('已停止', 'Stopped'));
        if (noticeTimer.current) clearTimeout(noticeTimer.current);
        noticeTimer.current = setTimeout(function () { noticeTimer.current = null; setNotice(''); }, 1500);
      }, [stopSpeaking]);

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
          if (j && j.ok) { /* silence / nothing heard — just keep listening */ }
          else { addMsg('err', (j && j.error) || t('语音识别失败', 'Speech recognition failed')); setCoolUntil(Date.now() + 3000); }
          return;
        }
        const text = String(j.text).trim();
        const nt = normText(text);
        // stop words never reach the model: stop the task and hush TTS right away
        if (isStopWord(text)) { triggerStop(); return; }
        if (!hasWakeWord(text, r.cfg && r.cfg.wakeWord)) return;
        const now = Date.now();
        // echo guard: ignore what TTS just said
        if (echoRef.current.some(function (x) { return now - x.at < 15000 && x.n && (x.n.indexOf(nt) >= 0 || nt.indexOf(x.n) >= 0); })) return;
        // duplicate guard
        if (lastSentRef.current && lastSentRef.current.text === nt && now - lastSentRef.current.at < 10000) return;
        // runaway guard
        sendTimesRef.current.push(now);
        sendTimesRef.current = sendTimesRef.current.filter(function (t) { return now - t < 20000; });
        if (sendTimesRef.current.length > 3) { addMsg('sys', t('检测到重复触发，暂停 8 秒后继续听', 'Repeated triggers detected — pausing for 8 seconds')); sendTimesRef.current = []; setCoolUntil(Date.now() + 8000); return; }
        lastSentRef.current = { text: nt, at: now };
        // barge-in: if Swoop is busy the engine replaces its task at the next step
        sendTextRef.current(text);
      }, [triggerStop]);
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
        const cfg = loadCfg();
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const AC = window.AudioContext || window.webkitAudioContext;
          const ac = new AC();
          const src = ac.createMediaStreamSource(stream);
          const proc = ac.createScriptProcessor(4096, 1, 1);
          const chunks = [];
          const rec = { stream: stream, ac: ac, src: src, proc: proc, chunks: chunks, rate: ac.sampleRate, cfg: cfg,
            vad: { speaking: false, lastVoice: 0, startAt: Date.now(), lastLevel: 0 } };
          proc.onaudioprocess = function (e) {
            const buf = e.inputBuffer.getChannelData(0);
            chunks.push(new Float32Array(buf));
            var sum = 0;
            for (var i = 0; i < buf.length; i += 2) sum += buf[i] * buf[i];
            const rms = Math.sqrt(sum / (buf.length / 2));
            const now = Date.now();
            const v = rec.vad;
            if (rms > cfg.vadThreshold) {
              v.loud = (v.loud || 0) + 1;
              if (!v.speaking && v.loud >= 3) { v.speaking = true; v.speechStart = now; }
              v.lastVoice = now;
            } else { v.loud = 0; }
            if (now - v.lastLevel > 110) {
              v.lastLevel = now;
              setLevel(Math.min(1, rms * 9));
            }
            if (v.speaking && now - v.lastVoice > cfg.endSilenceMs) { finalizeRec.current && finalizeRec.current(); return; }
            if (v.speaking && now - v.startAt > cfg.maxUtteranceMs) { finalizeRec.current && finalizeRec.current(); }
            if (!v.speaking && now - v.startAt > 20000) { discardRef.current && discardRef.current(); }
          };
          src.connect(proc); proc.connect(ac.destination);
          recRef.current = rec;
          setRecording(true);
        } catch (err) {
          addMsg('err', t('无法使用麦克风：', 'Cannot use microphone: ') + (err && err.message ? err.message : err));
          setCoolUntil(Date.now() + 5000);
        }
      }, []);

      // auto-listen: when Swoop Mode opens, and again after each task settles
      const autoRef = useRef(false);
      useEffect(function () {
        if (!mode) return undefined;
        if (voiceOff || speaking) return undefined;
        if (recRef.current) return undefined;
        const wait = Math.max(400, (coolUntil || 0) - Date.now());
        const t = setTimeout(function () { if (!recRef.current) startRec(); }, wait);
        return function () { clearTimeout(t); };
      }, [mode, voiceOff, speaking, status, recording, coolUntil, startRec]);

      const toggleMic = useCallback(function () {
        if (recRef.current) { stopRec(); setVoiceOff(true); }
        else { setVoiceOff(false); startRec(); }
      }, [startRec, stopRec]);

      const working = !speaking && (status === 'thinking' || status === 'acting');
      const orbClass = 'sw-orb' + (recording ? ' rec' : '') + (status === 'thinking' ? ' busy' : '') + (status === 'acting' ? ' busy ok' : '') + (status === 'confirming' ? ' busy warn' : '') + (working ? ' working' : '') + (speaking ? ' speaking' : '');

      const orb = h('button', {
        type: 'button', className: orbClass, 'aria-label': 'Swoop', title: t('点击进入 Swoop Mode · 拖动可移动', 'Click for Swoop Mode · drag to move'),
        onPointerDown: function (e) {
          if (e.button !== 0) return;
          dragRef.current = { offset: e.clientX - pos, start: pos, last: pos };
        },
        onClick: function () {
          if (dragRef.current && dragRef.current.moved) return;
          if (mode) { setMode(false); if (recRef.current) discardRec(); return; }
          setVoiceOff(false); setMode(true);
        },
        style: { left: pos + 'px', top: '14px' },
      }, h('span', { className: 'sw-core' }));

      if (!mode) {
        return h('div', { className: 'sw-root' }, h('style', null, CSS), orb);
      }

      const confirmCard = confirmReq ? h('div', { className: 'sw-confirm' },
        h('div', { className: 't' }, t('下一步要执行：', 'About to run: ') + confirmReq.text),
        h('div', { className: 'row' },
          h('button', { type: 'button', className: 'sw-btn go', onClick: function () { post('confirm', { allow: true }); setConfirmReq(null); } }, t('执行', 'Run')),
          h('button', { type: 'button', className: 'sw-btn', onClick: function () { post('confirm', { allow: false }); setConfirmReq(null); } }, t('不要', 'Cancel'))
        )
      ) : null;

      const statusText = speaking ? t('Swoop 正在说…', 'Speaking…') : recording ? t('在听…', 'Listening…') : voiceOff ? t('麦克风已关，点浮球开', 'Mic off — click the orb') : (active ? stInfo.label : t('说句话就行…', 'Say something…'));
      const lineText = notice ? notice : (ask ? (t('需要你：', 'Input needed: ') + ask) : (error ? (t('错误：', 'Error: ') + error) : (say && !active ? '“' + say + '”' : '')));

      return h('div', { className: 'sw-root', style: { zIndex: 80, pointerEvents: 'none' } },
        h('style', null, CSS),
        orb,
        statusText ? h('div', { className: 'sw-mini-status', style: { left: (pos + 29) + 'px', top: '78px' } }, statusText) : null,
        lineText ? h('div', { className: 'sw-mini-say' }, lineText) : null,
        confirmCard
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
