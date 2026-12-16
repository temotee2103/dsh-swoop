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

.sw-mode{ position:fixed; inset:0; z-index:80; pointer-events:none; background:transparent; overflow:hidden;
  font:inherit; color:#f2f5fb; animation:sw-in .22s ease both; }
@keyframes sw-in{ from{ opacity:0; transform:scale(.992) } to{ opacity:1; transform:none } }
.sw-stage{ position:absolute; inset:0; width:100%; height:100%; object-fit:contain; background:#05070d; }
.sw-vig{ position:absolute; inset:0; pointer-events:none;
  background: radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,.45) 100%); }
.sw-top{ position:absolute; left:0; right:0; top:0; display:flex; align-items:center; gap:10px; padding:10px 18px;
  background:rgba(8,11,18,.78); backdrop-filter:blur(20px) saturate(1.4); -webkit-backdrop-filter:blur(20px); border-bottom:1px solid rgba(255,255,255,.08); pointer-events:auto; z-index:3; }
.sw-top > *{ pointer-events:auto; }
.sw-orb-sm{ width:30px; height:30px; border-radius:50%;
  background: radial-gradient(circle at 34% 28%, #f2fbff 0%, #9fd8ff 22%, #4f9dff 55%, #2f63e8 82%, #1b3fb8 100%);
  box-shadow:0 0 16px rgba(79,157,255,.55); }
.sw-name{ font-size:14px; font-weight:650; letter-spacing:.02em; }
.sw-tag{ font-size:11px; color:rgba(242,245,251,.5); }
.sw-chip{ display:inline-flex; align-items:center; gap:5px; padding:3px 9px; border-radius:20px; font-size:11.5px;
  background:rgba(255,255,255,.08); border:1px solid rgba(255,255,255,.12); }
.sw-dot{ width:6px; height:6px; border-radius:50%; }
.sw-exit{ margin-left:auto; display:inline-flex; align-items:center; gap:6px; padding:5px 12px; border-radius:18px;
  border:1px solid rgba(255,255,255,.18); background:rgba(10,14,24,.5); color:#f2f5fb; font:inherit; font-size:12px; cursor:pointer; }
.sw-exit:hover{ background:rgba(255,255,255,.12); }

.sw-caption{ position:absolute; left:50%; bottom:104px; transform:translateX(-50%); width:min(640px, calc(100vw - 40px));
  display:flex; flex-direction:column; align-items:center; gap:6px; pointer-events:none; z-index:3; }
.sw-say{ font-size:15px; line-height:1.45; text-align:center; color:#fff; padding:5px 12px; border-radius:12px;
  background:rgba(6,8,14,.74); backdrop-filter:blur(12px); max-width:640px; animation:sw-fade .2s ease both; }
.sw-act{ font-family:Consolas,'SF Mono',monospace; font-size:11.5px; color:rgba(242,245,251,.7); text-shadow:0 1px 6px rgba(0,0,0,.8); }
.sw-log{ display:flex; flex-direction:column; gap:2px; align-items:center; max-height:70px; overflow-y:auto; width:100%; }
.sw-log::-webkit-scrollbar{ width:4px } .sw-log::-webkit-scrollbar-thumb{ background:rgba(255,255,255,.2) }
.sw-ok{ font-size:14px; color:#5ff0a0; text-shadow:0 2px 12px rgba(0,0,0,.8); }
.sw-err{ font-size:13px; color:#ff8e84; padding:4px 10px; border-radius:10px; background:rgba(6,8,14,.74); text-align:center; max-width:640px; word-break:break-word; }
.sw-ok{ padding:4px 10px; border-radius:10px; background:rgba(6,8,14,.74); }
.sw-mirror{ position:absolute; right:18px; top:60px; width:300px; max-width:32vw; border-radius:12px; border:1px solid rgba(255,255,255,.16); box-shadow:0 18px 50px rgba(0,0,0,.55); overflow:hidden; z-index:3; background:#05070d; }
.sw-mirror img{ display:block; width:100%; }
@keyframes sw-fade{ from{ opacity:0; transform:translateY(4px) } to{ opacity:1; transform:none } }

.sw-pill{ position:absolute; left:50%; bottom:28px; transform:translateX(-50%); display:flex; align-items:center; gap:6px;
  width:min(560px, calc(100vw - 40px)); padding:7px; border-radius:34px; z-index:4;
  background:rgba(22,26,36,.72); backdrop-filter:blur(26px) saturate(1.5); -webkit-backdrop-filter:blur(26px) saturate(1.5);
  border:1px solid rgba(255,255,255,.14); box-shadow:0 20px 60px rgba(0,0,0,.55); }
.sw-pill input{ flex:1; min-width:0; height:38px; padding:0 12px; border-radius:19px; border:1px solid transparent; outline:none;
  background:transparent; color:#f2f5fb; font:inherit; font-size:14px; }
.sw-pill input::placeholder{ color:rgba(242,245,251,.42); }
.sw-ic{ width:38px; height:38px; flex:none; border-radius:50%; border:1px solid rgba(255,255,255,.16); background:rgba(255,255,255,.06);
  color:#f2f5fb; display:flex; align-items:center; justify-content:center; cursor:pointer; padding:0; font:inherit; font-size:12px;
  transition:background .15s ease, transform .1s ease; }
.sw-ic:hover{ background:rgba(255,255,255,.14); }
.sw-ic:active{ transform:scale(.94); }
.sw-ic.rec{ background:rgba(255,80,70,.2); border-color:rgba(255,80,70,.6); color:#ff8a80; animation:sw-rec .8s ease-in-out infinite; }
@keyframes sw-rec{ 0%,100%{ transform:scale(1) } 50%{ transform:scale(1.07) } }
.sw-ic.send{ border:none; color:#fff; background:linear-gradient(135deg,#4f9dff,#6a6bff); box-shadow:0 4px 16px rgba(79,157,255,.5); }

.sw-confirm{ position:absolute; left:50%; top:50%; transform:translate(-50%,-50%); width:min(420px, calc(100vw - 40px));
  background:rgba(24,22,14,.86); border:1px solid rgba(224,138,0,.55); border-radius:16px; padding:14px 16px; z-index:5;
  display:flex; flex-direction:column; gap:10px; box-shadow:0 24px 70px rgba(0,0,0,.6); animation:sw-fade .18s ease both; }
.sw-confirm .t{ font-size:13.5px; color:#ffc266; line-height:1.45; }
.sw-confirm .row{ display:flex; gap:8px; }
.sw-btn{ flex:1; padding:8px 0; border-radius:10px; border:1px solid rgba(255,255,255,.18); background:transparent; color:#f2f5fb;
  font:inherit; font-size:13px; cursor:pointer; }
.sw-btn.go{ border:none; background:#18b26b; color:#04140b; font-weight:650; }

.sw-start{ position:absolute; left:50%; top:50%; transform:translate(-50%,-50%); display:flex; flex-direction:column; align-items:center; gap:14px; z-index:3; padding:26px 30px; border-radius:22px; background:rgba(8,11,18,.74); backdrop-filter:blur(22px) saturate(1.3); border:1px solid rgba(255,255,255,.1); box-shadow:0 30px 80px rgba(0,0,0,.45); pointer-events:auto; }
.sw-start .big{ width:86px; height:86px; border-radius:50%;
  background: radial-gradient(circle at 34% 28%, #f2fbff 0%, #9fd8ff 22%, #4f9dff 55%, #2f63e8 82%, #1b3fb8 100%);
  box-shadow:0 0 60px rgba(79,157,255,.55), inset 0 -8px 18px rgba(10,30,90,.35); animation:sw-breathe 2.4s ease-in-out infinite; }
.sw-start .t1{ font-size:19px; font-weight:600; letter-spacing:.01em; }
.sw-start .t2{ font-size:12.5px; color:rgba(242,245,251,.55); }
.sw-ex{ display:flex; flex-wrap:wrap; gap:8px; justify-content:center; max-width:520px; }
.sw-ex button{ padding:7px 13px; border-radius:20px; border:1px solid rgba(255,255,255,.16); background:rgba(255,255,255,.06);
  color:rgba(242,245,251,.8); font:inherit; font-size:12.5px; cursor:pointer; }
.sw-ex button:hover{ background:rgba(255,255,255,.14); color:#fff; }
@media (prefers-reduced-motion: reduce){ .sw-orb, .sw-core, .sw-start .big, .sw-ic.rec { animation:none !important; } }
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
      const [mirror, setMirror] = useState(false);
      const [snap, setSnap] = useState(null);
      const [say, setSay] = useState('');
      const [confirmReq, setConfirmReq] = useState(null);
      const [ask, setAsk] = useState(null);
      const [error, setError] = useState('');
      const [done, setDone] = useState('');
      const [input, setInput] = useState('');
      const [tick, setTick] = useState(0);
      const [feed, setFeed] = useState([]);
      const [recording, setRecording] = useState(false);
      const [recSecs, setRecSecs] = useState(0);
      const [pos, setPos] = useState(function () {
        try { var v = localStorage.getItem('swoop-orb-x'); if (v != null) return Number(v); } catch (e) {}
        return Math.round((typeof window !== 'undefined' ? window.innerWidth : 1200) / 2 - 29);
      });
      const dragRef = useRef(null);
      const lastEsc = useRef(0);
      const recRef = useRef(null);
      const logEnd = useRef(null);
      const modeRef = useRef(false);
      modeRef.current = mode;

      function pushFeed(kind, text) {
        setFeed(function (f) { return f.concat([{ kind: kind, text: text, at: Date.now() }]).slice(-40); });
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
          if (ev.type === 'assistant' && ev.say) { setSay(ev.say); pushFeed('say', ev.say); }
          if (ev.type === 'action' && ev.action) pushFeed('act', actionLine(ev.action));
          if (ev.type === 'confirm-request') setConfirmReq({ text: ev.confirm });
          if (ev.type === 'ask') setAsk(ev.question || '');
          if (ev.type === 'done') { setDone(ev.summary || '完成'); setConfirmReq(null); pushFeed('done', ev.summary || '完成'); }
          if (ev.type === 'error') { setError(ev.error || 'error'); pushFeed('err', ev.error || 'error'); }
          if (ev.type === 'confirm') setConfirmReq(null);
          if (ev.type === 'stop') { setSay(''); setAsk(null); setConfirmReq(null); }
          if (ev.type === 'declined') setSay('已取消该动作');
          if (ev.type === 'task') { setDone(''); setFeed([]); setError(''); }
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
          const active = snap && snap.status !== 'idle';
          if (active) {
            if (now - lastEsc.current < 1000) { post('stop'); lastEsc.current = 0; }
            else lastEsc.current = now;
          } else {
            setMode(false);
          }
        }
        window.addEventListener('keydown', onKey, true);
        return function () { window.removeEventListener('keydown', onKey, true); };
      }, [snap]);

      useEffect(function () {
        if (logEnd.current) logEnd.current.scrollTop = logEnd.current.scrollHeight;
      }, [feed]);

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

      const sendText = useCallback(function (text0) {
        const text = String(text0 == null ? input : text0).trim();
        if (!text) return;
        setInput(''); setConfirmReq(null); setAsk(null);
        post('command', { text: text });
      }, [input]);

      const startRec = useCallback(async function () {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const AC = window.AudioContext || window.webkitAudioContext;
          const ac = new AC();
          const src = ac.createMediaStreamSource(stream);
          const proc = ac.createScriptProcessor(4096, 1, 1);
          const chunks = [];
          proc.onaudioprocess = function (e) { chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
          src.connect(proc); proc.connect(ac.destination);
          recRef.current = { stream: stream, ac: ac, src: src, proc: proc, chunks: chunks, rate: ac.sampleRate };
          setRecording(true); setError('');
        } catch (err) {
          setError('无法使用麦克风：' + (err && err.message ? err.message : err));
        }
      }, []);

      const stopRec = useCallback(async function () {
        const r = recRef.current; recRef.current = null;
        setRecording(false);
        if (!r) return;
        try { r.proc.disconnect(); r.src.disconnect(); r.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
        try { await r.ac.close(); } catch (e) {}
        if (!r.chunks.length) return;
        const wav = encodeWav(r.chunks, r.rate);
        const j = await post('voice', { wav: bytesToBase64(wav), language: 'auto' });
        if (j && j.ok && j.text) { sendText(j.text); }
        else if (j && j.ok) setError('没听清，再说一次');
        else setError((j && j.error) || '语音识别失败');
      }, [sendText]);

      const status = snap ? snap.status : 'idle';
      const stInfo = st(status);
      const active = status !== 'idle';
      const orbClass = 'sw-orb' + (recording ? ' rec' : '') + (status === 'thinking' ? ' busy' : '') + (status === 'acting' ? ' busy ok' : '') + (status === 'confirming' ? ' busy warn' : '');

      const orb = h('button', {
        type: 'button', className: orbClass, 'aria-label': 'Swoop', title: '点击进入 Swoop Mode · 拖动可移动',
        onPointerDown: function (e) {
          if (e.button !== 0) return;
          dragRef.current = { offset: e.clientX - pos, start: pos, last: pos };
        },
        onClick: function () {
          if (dragRef.current && dragRef.current.moved) return;
          setMode(true);
        },
        style: { left: pos + 'px', top: '14px' },
      }, h('span', { className: 'sw-core' }));

      if (!mode) {
        return h('div', { className: 'sw-root' }, h('style', null, CSS), orb);
      }

      const examples = ['把刚才那段总结成三条要点', '帮我打开浏览器搜索 明天吉隆坡天气', '在这页里找到“保存”并点它'];

      const hasWork = active || feed.length || error || done || ask || confirmReq;

      const caption = !hasWork ? null : h('div', { className: 'sw-caption' },
        h('div', { className: 'sw-log', ref: logEnd },
          feed.map(function (it, i) {
            if (it.kind === 'say') return h('div', { key: i, className: 'sw-say' }, '“' + it.text + '”');
            if (it.kind === 'act') return h('div', { key: i, className: 'sw-act' }, '▸ ' + it.text);
            if (it.kind === 'done') return h('div', { key: i, className: 'sw-ok' }, '✓ ' + it.text);
            return h('div', { key: i, className: 'sw-err' }, it.text);
          })
        ),
        (!feed.length && say) ? h('div', { className: 'sw-say' }, '“' + say + '”') : null,
        done ? h('div', { className: 'sw-ok' }, '✓ ' + done) : null,
        error ? h('div', { className: 'sw-err' }, error) : null
      );

      const pill = h('div', { className: 'sw-pill' },
        h('button', {
          type: 'button', className: 'sw-ic' + (recording ? ' rec' : ''), onClick: function () { if (recording) stopRec(); else startRec(); },
          title: recording ? '停止并发送' : '点击说话',
        }, recording ? (recSecs + 's') : h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('path', { d: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z' }), h('path', { d: 'M19 11a7 7 0 0 1-14 0' }), h('path', { d: 'M12 18v3' })
        )),
        h('input', {
          value: input,
          placeholder: recording ? '正在听…' : '告诉 Swoop 要做什么…',
          onChange: function (e) { setInput(e.target.value); },
          onKeyDown: function (e) { if (e.key === 'Enter') { e.preventDefault(); sendText(); } },
        }),
        h('button', { type: 'button', className: 'sw-ic send', title: '发送 (Enter)', onClick: function () { sendText(); } },
          h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'currentColor' }, h('path', { d: 'M3.4 20.4l17.45-7.48a1 1 0 0 0 0-1.84L3.4 3.6a.993.993 0 0 0-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z' }))
        ),
        h('button', { type: 'button', className: 'sw-ic', title: '停止 (Esc Esc)', onClick: function () { post('stop'); } }, '停')
      );

      const starter = !hasWork ? h('div', { className: 'sw-start' },
        h('div', { className: 'big' }),
        h('div', { className: 't1' }, 'Swoop Mode'),
        h('div', { className: 't2' }, '说句话，或者打一行字 —— 它会在你的电脑上照做'),
        h('div', { className: 'sw-ex' }, examples.map(function (ex) {
          return h('button', { key: ex, type: 'button', onClick: function () { sendText(ex); } }, ex);
        }))
      ) : null;

      const confirmCard = confirmReq ? h('div', { className: 'sw-confirm' },
        h('div', { className: 't' }, '下一步要执行：' + confirmReq.text),
        h('div', { className: 'row' },
          h('button', { type: 'button', className: 'sw-btn go', onClick: function () { post('confirm', { allow: true }); setConfirmReq(null); } }, '执行'),
          h('button', { type: 'button', className: 'sw-btn', onClick: function () { post('confirm', { allow: false }); setConfirmReq(null); } }, '不要')
        )
      ) : null;

      return h('div', { className: 'sw-mode' },
        h('style', null, CSS),
        h('div', { className: 'sw-top' },
          h('span', { className: 'sw-orb-sm' }),
          h('span', { className: 'sw-name' }, 'Swoop Mode'),
          h('span', { className: 'sw-chip' }, h('span', { className: 'sw-dot', style: { background: stInfo.color } }), stInfo.label),
          (snap && snap.model) ? h('span', { className: 'sw-tag' }, snap.model) : null,
          h('span', { style: { flex: 1 } }),
          h('button', { type: 'button', className: 'sw-exit', onClick: function () { setMirror(function (m) { return !m; }); }, title: '实时屏幕预览' }, mirror ? '关闭预览' : '预览'),
          h('button', { type: 'button', className: 'sw-exit', style: { marginLeft: 0 }, onClick: function () { setMode(false); }, title: 'Esc 退出' }, '退出'), 
        ),
        mirror ? h('div', { className: 'sw-mirror' }, h('img', { alt: '', src: API + 'frame?t=' + tick })) : null,
        starter,
        confirmCard,
        caption,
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
