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

    const CSS = [
      '@keyframes swoop-spin{to{transform:rotate(360deg)}}',
      '@keyframes swoop-breathe{0%,100%{transform:scale(.92);opacity:.75}50%{transform:scale(1.06);opacity:1}}',
      '@keyframes swoop-pulse{0%{box-shadow:0 0 0 0 rgba(91,168,255,.55)}70%{box-shadow:0 0 0 18px rgba(91,168,255,0)}100%{box-shadow:0 0 0 0 rgba(91,168,255,0)}}',
      '@keyframes swoop-pulse-act{0%{box-shadow:0 0 0 0 rgba(61,220,132,.55)}70%{box-shadow:0 0 0 16px rgba(61,220,132,0)}100%{box-shadow:0 0 0 0 rgba(61,220,132,0)}}',
      '@keyframes swoop-switch{0%{box-shadow:0 0 0 0 rgba(255,176,32,.6)}70%{box-shadow:0 0 0 14px rgba(255,176,32,0)}100%{box-shadow:0 0 0 0 rgba(255,176,32,0)}}',
      '@keyframes swoop-scan{0%{transform:translateY(-110%)}100%{transform:translateY(410%)}}',
      '@keyframes swoop-dots{0%,60%,100%{opacity:.25}30%{opacity:1}}',
      '@keyframes swoop-fade{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}',
      '@keyframes swoop-rec{0%,100%{transform:scale(1)}50%{transform:scale(1.25)}}',
      '.swoop-orb{transition:transform .18s ease, filter .18s ease}',
      '.swoop-orb:hover{transform:scale(1.07) translateY(-1px)}',
      '.swoop-btn{transition:background .15s ease, transform .1s ease, opacity .15s ease}',
      '.swoop-btn:hover{filter:brightness(1.15)}',
      '.swoop-btn:active{transform:scale(.96)}',
      '.swoop-chip{transition:background .15s ease, border-color .15s ease}',
      '.swoop-chip:hover{background:rgba(255,255,255,.1);border-color:rgba(255,255,255,.28)}',
      '.swoop-rec{animation:swoop-rec .8s ease-in-out infinite}',
      '.swoop-fade{animation:swoop-fade .22s ease both}',
      '.swoop-scroll::-webkit-scrollbar{width:6px}.swoop-scroll::-webkit-scrollbar-thumb{background:rgba(255,255,255,.14);border-radius:3px}',
      '.swoop-in::placeholder{color:rgba(242,244,247,.42)}',
    ].join('\n');

    const C = {
      bg0: '#0b0d12',
      bg1: '#12151c',
      line: 'rgba(255,255,255,.10)',
      line2: 'rgba(255,255,255,.16)',
      text: '#f3f5f8',
      dim: 'rgba(243,245,248,.6)',
      dim2: 'rgba(243,245,248,.42)',
      blue: '#5ba8ff',
      blue2: '#7c6bff',
      green: '#3ddc84',
      amber: '#ffb020',
      red: '#ff5a4d',
    };

    const STATUS = {
      idle: { label: '待命', color: '#8b93a3' },
      thinking: { label: '正在看屏幕', color: C.blue },
      acting: { label: '正在操作', color: C.green },
      confirming: { label: '等你确认', color: C.amber },
      error: { label: '出错了', color: C.red },
    };
    function st(s) { return STATUS[s] || STATUS.idle; }

    function orbGradient(status) {
      if (status === 'thinking') return 'conic-gradient(from 0deg,#5ba8ff,#7c6bff,#5ba8ff,#7c6bff,#5ba8ff)';
      if (status === 'acting') return 'conic-gradient(from 0deg,#3ddc84,#19b4a6,#3ddc84,#19b4a6,#3ddc84)';
      if (status === 'confirming') return 'conic-gradient(from 0deg,#ffb020,#ff7a3d,#ffb020,#ff7a3d,#ffb020)';
      if (status === 'error') return 'conic-gradient(from 0deg,#ff5a4d,#b23cff,#ff5a4d)';
      return 'conic-gradient(from 0deg,#3a4252,#1c212b,#3a4252)';
    }

    function actionLine(a) {
      if (!a || !a.action) return '';
      if (a.action === 'click') return 'click  (' + a.x + ', ' + a.y + ')' + (a.button && a.button !== 'left' ? ' ' + a.button : '') + (a.count > 1 ? ' ×' + a.count : '');
      if (a.action === 'move') return 'move  (' + a.x + ', ' + a.y + ')';
      if (a.action === 'type') return 'type  "' + String(a.text || '').slice(0, 24) + (String(a.text || '').length > 24 ? '…' : '') + '"';
      if (a.action === 'key') return 'key  ' + (a.keys || '');
      if (a.action === 'scroll') return 'scroll  ' + (a.dy > 0 ? 'up ' : 'down ') + Math.abs(a.dy || 0);
      if (a.action === 'wait') return 'wait  ' + a.ms + ' ms';
      return a.action;
    }


    function encodeWav(chunks, inRate) {
      // mix to mono, downsample to 16 kHz, PCM16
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
      var bin = '';
      var chunk = 0x8000;
      for (var i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      return btoa(bin);
    }

    function SwoopOverlay() {
      const [open, setOpen] = useState(false);
      const [snap, setSnap] = useState(null);
      const [say, setSay] = useState('');
      const [lastAction, setLastAction] = useState(null);
      const [confirmReq, setConfirmReq] = useState(null);
      const [ask, setAsk] = useState(null);
      const [error, setError] = useState('');
      const [done, setDone] = useState('');
      const [input, setInput] = useState('');
      const [tick, setTick] = useState(0);
      const [feed, setFeed] = useState([]);
      const [recording, setRecording] = useState(false);
      const lastEsc = useRef(0);
      const recRef = useRef(null);
      const feedEnd = useRef(null);

      function pushFeed(kind, text) {
        setFeed(function (f) {
          var next = f.concat([{ kind: kind, text: text, at: Date.now() }]).slice(-30);
          return next;
        });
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
          if (ev.type === 'action') { setLastAction(ev.action || null); if (ev.action) pushFeed('act', actionLine(ev.action)); }
          if (ev.type === 'confirm-request') setConfirmReq({ text: ev.confirm, action: ev.action });
          if (ev.type === 'ask') setAsk(ev.question || '');
          if (ev.type === 'done') { setDone(ev.summary || '完成'); setConfirmReq(null); pushFeed('done', ev.summary || '完成'); }
          if (ev.type === 'error') { setError(ev.error || 'error'); pushFeed('err', ev.error || 'error'); }
          if (ev.type === 'confirm' || ev.type === 'stop') setConfirmReq(null);
          if (ev.type === 'stop') { setSay(''); setAsk(null); }
          if (ev.type === 'declined') setSay('已取消该动作');
          if (ev.type === 'task') { setDone(''); setFeed([]); }
        };
        es.onerror = function () { /* EventSource auto reconnects */ };
        return function () { alive = false; es.close(); };
      }, []);

      useEffect(function () {
        if (!open) return undefined;
        let alive = true;
        const load = function () {
          fetch(API + 'status').then(function (r) { return r.json(); }).then(function (j) {
            if (alive && j && j.ok) setSnap(j);
          }).catch(function () {});
        };
        load();
        const a = setInterval(load, 2000);
        const b = setInterval(function () { setTick(function (t) { return t + 1; }); }, 800);
        return function () { alive = false; clearInterval(a); clearInterval(b); };
      }, [open]);

      useEffect(function () {
        function onKey(e) {
          if (e.key !== 'Escape') return;
          const now = Date.now();
          if (now - lastEsc.current < 1000) { post('stop'); lastEsc.current = 0; }
          else lastEsc.current = now;
        }
        window.addEventListener('keydown', onKey, true);
        return function () { window.removeEventListener('keydown', onKey, true); };
      }, []);

      useEffect(function () {
        if (feedEnd.current) feedEnd.current.scrollTop = feedEnd.current.scrollHeight;
      }, [feed]);

      const sendText = useCallback(function (text0) {
        const text = String(text0 == null ? input : text0).trim();
        if (!text) return;
        setInput(''); setError(''); setDone(''); setAsk(null); setFeed([]);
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
          recRef.current = { stream: stream, ac: ac, src: src, proc: proc, chunks: chunks, rate: ac.sampleRate, startedAt: Date.now() };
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
        const j = await post('voice', { wav: bytesToBase64(wav), language: 'zh' });
        if (j && j.ok && j.text) { sendText(j.text); }
        else if (j && j.ok) setError('没听清，再说一次');
        else setError((j && j.error) || '语音识别失败');
      }, [sendText]);

      const status = snap ? snap.status : 'idle';
      const stInfo = st(status);
      const active = status !== 'idle';

      const orb = h('button', {
        type: 'button', className: 'swoop-orb', 'aria-label': 'Swoop',
        onClick: function () { setOpen(function (o) { return !o; }); },
        style: {
          position: 'absolute', right: 24, bottom: 24, width: 58, height: 58, borderRadius: '50%', clipPath: 'circle(50%)', padding: 0, border: 'none',
          background: orbGradient(status), cursor: 'pointer', pointerEvents: 'auto', zIndex: 60,
          boxShadow: active ? '0 8px 32px rgba(60,120,255,.45), 0 0 0 1px rgba(255,255,255,.14) inset' : '0 8px 26px rgba(0,0,0,.45)',
          animation: status === 'thinking' ? 'swoop-pulse 1.6s ease-out infinite' : status === 'acting' ? 'swoop-pulse-act 1.5s ease-out infinite' : status === 'confirming' ? 'swoop-switch 1.3s ease-out infinite' : 'none',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        },
      },
        h('span', { style: { position: 'absolute', inset: 3, borderRadius: '50%', background: status === 'thinking' ? '#0d1120' : status === 'acting' ? '#08160f' : status === 'confirming' ? '#1d1405' : '#0f1218', boxShadow: 'inset 0 0 12px rgba(0,0,0,.55)' } }),
        h('span', { style: { position: 'absolute', inset: 3, borderRadius: '50%', background: orbGradient(status), opacity: 0.9, animation: active ? 'swoop-spin 2.4s linear infinite' : 'none', filter: 'blur(1.5px)' } }),
        h('span', { style: { position: 'relative', width: 14, height: 14, borderRadius: '50%', clipPath: 'circle(50%)', background: status === 'idle' ? '#8b93a3' : '#fff', boxShadow: '0 0 10px ' + (status === 'idle' ? 'transparent' : 'rgba(255,255,255,.85)'), animation: active && status !== 'confirming' ? 'swoop-breathe 1.1s ease-in-out infinite' : 'none' } })
      );

      if (!open) {
        return h('div', { style: { position: 'fixed', right: 0, bottom: 0, width: 0, height: 0, zIndex: 60 } }, h('style', null, CSS), orb);
      }

      const examples = ['把刚才那段总结成三条要点', '帮我打开浏览器搜索 明天吉隆坡天气', '在这页里找到“保存”并点它'];

      const preview = h('div', { style: { position: 'relative', borderRadius: 14, overflow: 'hidden', border: '1px solid ' + C.line, background: '#000', boxShadow: '0 8px 24px rgba(0,0,0,.35)' } },
        h('img', {
          alt: '', src: API + 'frame?t=' + tick,
          style: { display: 'block', width: '100%', height: 196, objectFit: 'cover', opacity: 0.96 },
          onError: function (e) { e.currentTarget.style.opacity = 0.25; },
          onLoad: function (e) { e.currentTarget.style.opacity = 0.96; },
        }),
        h('div', { style: { position: 'absolute', left: 10, top: 10, display: 'flex', alignItems: 'center', gap: 6, padding: '3px 8px', borderRadius: 20, background: 'rgba(8,10,14,.62)', backdropFilter: 'blur(8px)', border: '1px solid ' + C.line, fontSize: 10.5, letterSpacing: '.08em', color: C.text } },
          h('span', { style: { width: 6, height: 6, borderRadius: 3, background: stInfo.color, boxShadow: active ? '0 0 8px ' + stInfo.color : 'none' } }),
          'LIVE'
        ),
        active ? h('div', { style: { position: 'absolute', left: 0, right: 0, top: 0, height: '26%', background: 'linear-gradient(180deg, transparent, rgba(91,168,255,.22), transparent)', animation: 'swoop-scan 2.2s linear infinite', pointerEvents: 'none' } }) : null
      );

      const statusChip = h('span', {
        style: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 9px', borderRadius: 20, background: 'rgba(255,255,255,.06)', border: '1px solid ' + C.line, fontSize: 11.5, color: stInfo.color },
      }, h('span', { style: { width: 6, height: 6, borderRadius: 3, background: stInfo.color } }), stInfo.label);

      const feedBox = h('div', {
        ref: feedEnd, className: 'swoop-scroll',
        style: { maxHeight: 120, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4, paddingRight: 2 },
      },
        feed.length === 0
          ? h('div', { style: { color: C.dim2, fontSize: 12, lineHeight: 1.5 } },
              say ? '“' + say + '”' : '点下面的麦克风说话，或者直接打字。它会在你看得见的地方操作，危险动作会先问你。')
          : feed.map(function (it, i) {
              if (it.kind === 'say') return h('div', { key: i, className: 'swoop-fade', style: { fontSize: 12.5, color: C.text, lineHeight: 1.45 } }, '“' + it.text + '”');
              if (it.kind === 'act') return h('div', { key: i, className: 'swoop-fade', style: { fontSize: 11.5, color: C.dim, fontFamily: 'Consolas, monospace' } }, '▸ ' + it.text);
              if (it.kind === 'done') return h('div', { key: i, className: 'swoop-fade', style: { fontSize: 12.5, color: C.green } }, '✓ ' + it.text);
              return h('div', { key: i, className: 'swoop-fade', style: { fontSize: 12, color: C.red, wordBreak: 'break-word' } }, it.text);
            })
      );

      const confirmCard = confirmReq ? h('div', { className: 'swoop-fade', style: { border: '1px solid rgba(255,176,32,.5)', background: 'rgba(255,176,32,.08)', borderRadius: 12, padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: 8 } },
        h('div', { style: { fontSize: 12.5, color: C.amber, lineHeight: 1.45 } }, '下一步要执行：' + confirmReq.text),
        h('div', { style: { display: 'flex', gap: 8 } },
          h('button', { type: 'button', className: 'swoop-btn', onClick: function () { post('confirm', { allow: true }); setConfirmReq(null); }, style: { flex: 1, padding: '6px 0', borderRadius: 9, border: 'none', background: C.green, color: '#07140c', fontWeight: 700, cursor: 'pointer', fontSize: 12.5 } }, '执行'),
          h('button', { type: 'button', className: 'swoop-btn', onClick: function () { post('confirm', { allow: false }); setConfirmReq(null); }, style: { flex: 1, padding: '6px 0', borderRadius: 9, border: '1px solid ' + C.line2, background: 'transparent', color: C.text, cursor: 'pointer', fontSize: 12.5 } }, '不要')
        )
      ) : null;

      const panel = h('div', { className: 'swoop-panel', style: {
          position: 'absolute', right: 24, bottom: 24, width: 368, maxWidth: 'calc(100vw - 48px)',
          background: 'linear-gradient(165deg, ' + C.bg1 + ', ' + C.bg0 + ')', color: C.text,
          border: '1px solid ' + C.line2, borderRadius: 20, overflow: 'hidden', pointerEvents: 'auto',
          boxShadow: '0 30px 80px rgba(0,0,0,.55), 0 0 0 1px rgba(255,255,255,.04) inset, 0 0 60px rgba(91,168,255,.08)',
          fontFamily: 'inherit', fontSize: 13,
        } },
        // header
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, padding: '13px 14px 11px' } },
          h('span', { style: { width: 24, height: 24, borderRadius: '50%', clipPath: 'circle(50%)', background: orbGradient(status), boxShadow: '0 0 14px rgba(91,168,255,.35)' } }),
          h('span', { style: { fontWeight: 700, fontSize: 15, letterSpacing: '.01em' } }, 'Swoop'),
          h('span', { style: { color: C.dim2, fontSize: 11.5 } }, 'realtime computer use'),
          h('span', { style: { flex: 1 } }),
          statusChip,
          h('button', { type: 'button', className: 'swoop-btn', onClick: function () { setOpen(false); }, title: '收起', style: { width: 26, height: 26, borderRadius: 8, border: 'none', background: 'transparent', color: C.dim, cursor: 'pointer', fontSize: 16, lineHeight: 1 } }, '×')
        ),

        // body
        h('div', { style: { padding: '0 14px 10px', display: 'flex', flexDirection: 'column', gap: 9 } },
          preview,
          snap && snap.model ? h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: C.dim2 } },
            h('span', { style: { padding: '2px 7px', borderRadius: 6, background: 'rgba(255,255,255,.06)', border: '1px solid ' + C.line, fontFamily: 'Consolas, monospace', fontSize: 11 } }, snap.model)
          ) : null,
          feedBox,
          ask ? h('div', { style: { border: '1px solid rgba(255,176,32,.45)', borderRadius: 11, padding: '8px 10px', color: C.amber, fontSize: 12.5 } }, '需要你：' + ask) : null,
          confirmCard,
          done ? h('div', { style: { fontSize: 12.5, color: C.green } }, '✓ ' + done) : null,
          error ? h('div', { style: { fontSize: 12, color: C.red, wordBreak: 'break-word' } }, error) : null,
          (!active && !feed.length && !error && !done) ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
            examples.map(function (ex) {
              return h('button', { key: ex, type: 'button', className: 'swoop-chip', onClick: function () { sendText(ex); }, style: { padding: '5px 9px', borderRadius: 16, background: 'rgba(255,255,255,.05)', border: '1px solid ' + C.line, color: C.dim, fontSize: 11.5, cursor: 'pointer' } }, ex);
            })
          ) : null
        ),

        // footer
        h('div', { style: { padding: '4px 12px 12px', display: 'flex', alignItems: 'center', gap: 7 } },
          h('button', {
            type: 'button', title: recording ? '停止并发送' : '按住说话（点击开始，再点结束）',
            onClick: function () { if (recording) stopRec(); else startRec(); },
            style: {
              width: 38, height: 38, borderRadius: 19, border: '1px solid ' + (recording ? 'rgba(255,90,77,.6)' : C.line2),
              background: recording ? 'rgba(255,90,77,.18)' : 'rgba(255,255,255,.05)', color: recording ? C.red : C.text,
              cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0,
              animation: recording ? 'swoop-rec .8s ease-in-out infinite' : 'none',
            },
          }, recording
            ? h('span', { style: { width: 11, height: 11, borderRadius: 3, background: C.red, display: 'block' } })
            : h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' },
                h('path', { d: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z' }),
                h('path', { d: 'M19 11a7 7 0 0 1-14 0' }),
                h('path', { d: 'M12 18v3' })
              )
          ),
          h('input', {
            className: 'swoop-in', value: input,
            placeholder: recording ? '正在听… 再点一次结束' : '告诉 Swoop 要做什么…',
            onChange: function (e) { setInput(e.target.value); },
            onKeyDown: function (e) { if (e.key === 'Enter') { e.preventDefault(); sendText(); } },
            style: { flex: 1, minWidth: 0, height: 38, padding: '0 12px', borderRadius: 19, border: '1px solid ' + C.line, background: 'rgba(255,255,255,.05)', color: C.text, outline: 'none', fontSize: 12.5 },
          }),
          h('button', { type: 'button', className: 'swoop-btn', title: '发送 (Enter)', onClick: function () { sendText(); }, style: { width: 38, height: 38, borderRadius: 19, border: 'none', background: 'linear-gradient(135deg,#5ba8ff,#7c6bff)', color: '#06101f', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 } },
            h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'currentColor' }, h('path', { d: 'M3.4 20.4l17.45-7.48a1 1 0 0 0 0-1.84L3.4 3.6a.993.993 0 0 0-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z' }))
          ),
          h('button', { type: 'button', className: 'swoop-btn', title: '停止 (Esc Esc)', onClick: function () { post('stop'); }, style: { width: 38, height: 38, borderRadius: 19, border: '1px solid ' + C.line2, background: 'transparent', color: C.dim, cursor: 'pointer', fontSize: 12, padding: 0 } }, '停')
        )
      );

      return h('div', { style: { position: 'fixed', right: 0, bottom: 0, width: 0, height: 0, zIndex: 60 } }, h('style', null, CSS), panel);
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
