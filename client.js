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

    function resolveUiZh(lang, navLang) {
      if (lang === 'zh') return true;
      if (lang === 'en') return false;
      const l = String(navLang != null ? navLang : (typeof navigator !== 'undefined' ? navigator.language : '') || '').toLowerCase();
      return l.indexOf('zh') === 0;
    }
    let LANG_ZH = resolveUiZh('auto');
    function t(zh, en) { return LANG_ZH ? zh : en; }

    const DEFAULT_UI_SETTINGS = {
      enabled: true, autoListen: true, wakeWord: '', vadThreshold: 0.022, endSilenceMs: 1400, minSpeechMs: 350, maxUtteranceMs: 45000,
      ttsEnabled: true, memoryEnabled: true, maxTokensPerTask: 0, maxModelCalls: 0, language: 'auto',
      realtimeMode: 'off', realtimeModel: 'gpt-realtime-2.1-mini',
      modelMode: 'follow', provider: '', model: '', reasoningEffort: 'low', maxTokensPerStep: 140,
      screenshotWidth: 1100, screenshotQuality: 60, gridOverlay: true,
      maxSteps: 24, taskTimeoutSec: 120, noChangeStopSteps: 4, sameActionStopCount: 3,
      confirmMode: 'risky', blockedApps: [], emergencyHotkey: 'Ctrl+Alt+Esc',
      uiLanguage: 'auto', orbSize: 58, reduceMotion: false, showStatusChip: true,
    };
    const NUMERIC_SETTING_KEYS = ['vadThreshold', 'endSilenceMs', 'minSpeechMs', 'maxUtteranceMs', 'maxTokensPerStep', 'maxTokensPerTask', 'maxModelCalls', 'screenshotWidth', 'screenshotQuality', 'maxSteps', 'taskTimeoutSec', 'noChangeStopSteps', 'sameActionStopCount', 'orbSize'];

    // ── pure voice helpers (no DOM/React; node self-check extracts this block) ──
    const STOP_WORDS = ['停', '停下', '停止', '取消', '算了', '不要', '不用了', '别做了', 'stop', 'stop it', 'cancel', 'never mind', 'forget it', 'abort', 'quiet'].map(normText);
    const DEFAULT_CFG = { vadThreshold: 0.022, endSilenceMs: 1400, minSpeechMs: 350, maxUtteranceMs: 45000, wakeWord: '' };
    function normText(s) { return String(s == null ? '' : s).replace(/[\s\p{P}]/gu, '').toLowerCase(); }
    // exact whole-utterance match only: "Stop!" yes, "please stop the music" no
    function isStopWord(s) { return STOP_WORDS.indexOf(normText(s)) >= 0; }
    const HISTORY_KEY = 'swoop-history';
    const HISTORY_MAX = 50;
    const TASK_ACTIONS_MAX = 40;
    function loadHistory() {
      try {
        const j = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
        return Array.isArray(j) ? j.filter(function (x) { return x && typeof x === 'object'; }) : [];
      } catch (e) { return []; }
    }
    function pushHistory(entry) {
      const list = loadHistory();
      list.push(entry);
      const out = list.slice(-HISTORY_MAX);
      try { localStorage.setItem(HISTORY_KEY, JSON.stringify(out)); } catch (e) {}
      return out;
    }
    function clearHistory() {
      try { localStorage.removeItem(HISTORY_KEY); } catch (e) {}
    }
    // action timeline for the running task: keep only the latest TASK_ACTIONS_MAX lines
    function pushActionLine(list, line) {
      const out = (Array.isArray(list) ? list : []).concat([String(line == null ? '' : line)]);
      return out.slice(-TASK_ACTIONS_MAX);
    }
    // expanded records in the History block: stable key -> true
    function toggleExpanded(map, key) {
      const out = Object.assign({}, map && typeof map === 'object' ? map : {});
      if (out[key]) delete out[key]; else out[key] = true;
      return out;
    }
    // stats over the whole history; entries missing elapsedMs/steps are left out of the per-step average
    function makeSummary(history, now) {
      const list = Array.isArray(history) ? history.filter(function (x) { return x && typeof x === 'object'; }) : [];
      const d0 = new Date(typeof now === 'number' ? now : Date.now());
      let today = 0, ok = 0, elapsed = 0, steps = 0;
      list.forEach(function (x) {
        if (x.ok) ok++;
        const tt = Number(x.t);
        if (isFinite(tt)) {
          const d = new Date(tt);
          if (d.getFullYear() === d0.getFullYear() && d.getMonth() === d0.getMonth() && d.getDate() === d0.getDate()) today++;
        }
        const e = Number(x.elapsedMs), s = Number(x.steps);
        if (x.elapsedMs != null && x.steps != null && isFinite(e) && e >= 0 && isFinite(s) && s > 0) { elapsed += e; steps += s; }
      });
      return { total: list.length, today: today, ok: ok, failed: list.length - ok,
        rate: list.length ? Math.round(ok / list.length * 100) : null,
        avgStepMs: steps > 0 ? Math.round(elapsed / steps) : null };
    }
    function fmtWhen(ts, now) {
      const n = typeof now === 'number' ? now : Date.now();
      const x = Number(ts);
      if (!isFinite(x)) return '';
      const diff = n - x;
      if (diff >= 0 && diff < 60000) return t('刚刚', 'just now');
      if (diff >= 0 && diff < 3600000) { const m = Math.floor(diff / 60000); return t(m + ' 分钟前', m + ' min ago'); }
      const d = new Date(x), d0 = new Date(n);
      const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      if (d.getFullYear() === d0.getFullYear() && d.getMonth() === d0.getMonth() && d.getDate() === d0.getDate()) return hm;
      return String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + hm;
    }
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
    // precedence: DEFAULT_CFG <- localStorage['swoop-settings'] <- server settings
    function mergeCfg(local, server) {
      const out = Object.assign({}, DEFAULT_CFG, local && typeof local === 'object' ? local : {});
      if (server && typeof server === 'object') {
        ['vadThreshold', 'endSilenceMs', 'minSpeechMs', 'maxUtteranceMs'].forEach(function (k) {
          if (typeof server[k] === 'number' && isFinite(server[k])) out[k] = server[k];
        });
        if (typeof server.wakeWord === 'string') out.wakeWord = server.wakeWord;
      }
      return out;
    }
    function loadCfg(server) {
      let raw = null;
      try { raw = localStorage.getItem('swoop-settings'); } catch (e) {}
      return mergeCfg(parseCfg(raw), server);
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
.sw-num-layer{ position:fixed; inset:0; z-index:9999; pointer-events:none; overflow:hidden; }
.sw-num{ position:absolute; transform:translate(-50%,-50%); pointer-events:none; display:inline-flex; align-items:center; justify-content:center;
  min-width:24px; height:24px; padding:0 6px; box-sizing:border-box; border-radius:999px; white-space:nowrap; font-variant-numeric:tabular-nums;
  background:#2f7bff; color:#fff; font:700 12.5px/1 ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;
  border:1.5px solid rgba(255,255,255,.92); box-shadow:0 2px 8px rgba(8,20,60,.45), 0 0 0 1px rgba(10,30,90,.35); }
.sw-num-label{ position:absolute; left:100%; top:50%; transform:translateY(-50%); margin-left:6px; max-width:96px; overflow:hidden; text-overflow:ellipsis;
  padding:2px 6px; border-radius:6px; background:rgba(10,14,24,.84); color:#f2f5fb; border:1px solid rgba(255,255,255,.12);
  font-weight:500; font-size:11px; line-height:1.35; box-shadow:0 2px 8px rgba(0,0,0,.35); }
@media (prefers-reduced-motion: reduce){ .sw-orb, .sw-orb::before, .sw-core, .sw-empty .orb, .sw-ic, .sw-msg, .sw-ring { animation:none !important; } }
.sw-root.sw-reduce-motion *, .sw-root.sw-reduce-motion *::before, .sw-root.sw-reduce-motion *::after { animation:none !important; transition:none !important; }
.sw-orb.off{ filter:grayscale(.75); opacity:.62; }
.sw-listen-btn{ position:absolute; transform:translateX(-50%); pointer-events:auto; padding:5px 12px; border-radius:14px; border:1px solid rgba(255,255,255,.16);
  background:rgba(10,14,24,.78); color:#f2f5fb; font:inherit; font-size:12px; cursor:pointer; z-index:5; white-space:nowrap; }
.sw-listen-btn:hover{ background:rgba(255,255,255,.14); }
.sw-set-backdrop{ position:fixed; inset:0; background:rgba(3,6,12,.45); z-index:89; pointer-events:auto; }
.sw-set-card{ position:fixed; left:50%; top:76px; transform:translateX(-50%); z-index:90; pointer-events:auto;
  width:min(460px, calc(100vw - 28px)); max-height:min(calc(100vh - 120px), 680px); overflow-y:auto; border-radius:20px; padding:16px 18px 14px;
  background:rgba(12,16,26,.86); backdrop-filter:blur(26px) saturate(1.4); -webkit-backdrop-filter:blur(26px);
  border:1px solid rgba(255,255,255,.13); box-shadow:0 28px 80px rgba(0,0,0,.6); color:#f2f5fb; font:inherit; font-size:13px;
  animation:sw-pop .18s ease both; }
.sw-set-card::-webkit-scrollbar{ width:5px } .sw-set-card::-webkit-scrollbar-thumb{ background:rgba(255,255,255,.18); border-radius:3px }
.sw-set-head{ display:flex; align-items:center; justify-content:space-between; margin-bottom:8px; }
.sw-set-head h3{ margin:0; font-size:15px; font-weight:650; letter-spacing:.02em; }
.sw-set-x{ width:28px; height:28px; border-radius:50%; border:1px solid rgba(255,255,255,.16); background:rgba(255,255,255,.06);
  color:#f2f5fb; cursor:pointer; font:inherit; font-size:14px; line-height:1; }
.sw-set-x:hover{ background:rgba(255,255,255,.14); }
.sw-set-group{ margin:12px 0 4px; font-size:11.5px; letter-spacing:.08em; color:rgba(242,245,251,.45); }
.sw-set-row{ display:flex; align-items:center; justify-content:space-between; gap:12px; padding:6px 0; border-bottom:1px solid rgba(255,255,255,.05); }
.sw-set-checkrow{ cursor:pointer; user-select:none; }
.sw-set-label{ flex:1; min-width:0; color:#f2f5fb; }
.sw-set-ctl{ display:flex; align-items:center; gap:8px; flex:none; }
.sw-set-ctl input[type=text], .sw-set-ctl input[type=number], .sw-set-ctl select{ height:28px; padding:0 8px; border-radius:8px;
  border:1px solid rgba(255,255,255,.14); background:rgba(255,255,255,.06); color:#f2f5fb; font:inherit; font-size:12.5px; outline:none; }
.sw-set-ctl input[type=text]{ width:150px; } .sw-set-ctl input[type=number]{ width:84px; }
.sw-set-ctl select option{ background:#141a28; color:#f2f5fb; }
.sw-set-ctl input[type=range]{ width:130px; accent-color:#4f9dff; }
.sw-set-ctl input[type=checkbox]{ accent-color:#4f9dff; margin:0; }
.sw-set-val{ min-width:52px; text-align:right; font-variant-numeric:tabular-nums; color:rgba(242,245,251,.75); font-size:12px; }
.sw-set-foot{ display:flex; align-items:center; justify-content:flex-end; gap:8px; margin-top:14px; }
.sw-set-note{ margin-right:auto; font-size:12px; color:#5ff0a0; }
.sw-set-note.err{ color:#ff8e84; }
.sw-set-btn{ padding:7px 16px; border-radius:12px; border:1px solid rgba(255,255,255,.16); background:rgba(255,255,255,.06); color:#f2f5fb;
  font:inherit; font-size:12.5px; cursor:pointer; }
.sw-set-btn:hover{ background:rgba(255,255,255,.14); }
.sw-set-btn.primary{ border:none; background:linear-gradient(135deg,#4f9dff,#6a6bff); color:#fff; font-weight:600; }
.sw-set-btn:disabled{ opacity:.55; cursor:default; }
.sw-hist-sum{ margin:2px 0 8px; font-size:12px; color:rgba(242,245,251,.65); line-height:1.5; font-variant-numeric:tabular-nums; }
.sw-hist-empty{ padding:10px 0 4px; font-size:12.5px; color:rgba(242,245,251,.45); }
.sw-hist-list{ display:flex; flex-direction:column; gap:6px; }
.sw-hist-item{ padding:8px 10px; border-radius:10px; background:rgba(255,255,255,.05); border:1px solid rgba(255,255,255,.07); }
.sw-hist-item.fail{ border-color:rgba(255,90,77,.22); background:rgba(255,90,77,.07); }
.sw-hist-line{ display:flex; align-items:baseline; gap:6px; font-size:12.5px; line-height:1.45; }
.sw-hist-ic{ flex:none; font-weight:700; color:#5ff0a0; }
.sw-hist-item.fail .sw-hist-ic{ color:#ff8e84; }
.sw-hist-main{ flex:1; min-width:0; color:#f2f5fb; word-break:break-word; }
.sw-hist-when{ flex:none; font-size:11px; color:rgba(242,245,251,.45); white-space:nowrap; font-variant-numeric:tabular-nums; }
.sw-hist-sub{ margin-top:3px; display:flex; gap:8px; font-size:11px; color:rgba(242,245,251,.5); }
.sw-hist-task{ flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.sw-hist-meta{ flex:none; font-variant-numeric:tabular-nums; }
.sw-hist-head{ display:flex; align-items:baseline; justify-content:space-between; gap:10px; }
.sw-hist-head .sw-hist-sum{ flex:1; min-width:0; }
.sw-hist-clear{ flex:none; padding:0; border:none; background:none; color:#ff8e84; font:inherit; font-size:11.5px; cursor:pointer; }
.sw-hist-clear:hover{ color:#ffb3ab; text-decoration:underline; }
.sw-hist-item{ cursor:pointer; }
.sw-hist-item.open{ background:rgba(255,255,255,.08); }
.sw-hist-item.fail.open{ background:rgba(255,90,77,.1); }
.sw-hist-toggle:hover .sw-hist-main, .sw-hist-item.open .sw-hist-main{ color:#fff; }
.sw-hist-caret{ flex:none; font-size:10px; line-height:1.45; color:rgba(242,245,251,.42); }
.sw-hist-detail{ margin-top:8px; padding-top:8px; border-top:1px dashed rgba(255,255,255,.1); display:flex; flex-direction:column; gap:4px; font-size:12px; line-height:1.5; cursor:auto; }
.sw-hist-k{ margin-top:4px; font-size:10.5px; letter-spacing:.06em; color:rgba(242,245,251,.42); }
.sw-hist-k:first-child{ margin-top:0; }
.sw-hist-full{ color:#f2f5fb; white-space:pre-wrap; word-break:break-word; }
.sw-hist-steps{ margin:0; padding:0; list-style:none; display:flex; flex-direction:column; gap:2px; font-family:Consolas,'SF Mono',monospace; font-size:11px; color:rgba(242,245,251,.68); }
.sw-hist-steps li{ word-break:break-word; }
.sw-hist-na{ font-size:11.5px; color:rgba(242,245,251,.42); }
`;

    const STATUS = {
      idle: { zh: '待命', en: 'Idle', color: '#8b93a3' },
      thinking: { zh: '正在看屏幕', en: 'Looking at the screen', color: '#5ba8ff' },
      acting: { zh: '正在操作', en: 'Working', color: '#3ddc84' },
      confirming: { zh: '等你确认', en: 'Waiting for you', color: '#ffb020' },
      error: { zh: '出错了', en: 'Something went wrong', color: '#ff5a4d' },
    };
    function st(s) { const x = STATUS[s] || STATUS.idle; return { label: t(x.zh, x.en), color: x.color }; }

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

    // candidates arrive in screenshot pixels: shot width = settings.screenshotWidth (default 1100), height ratio 0.6667
    function numShotWidth(snap) {
      const w = snap && snap.settings ? Number(snap.settings.screenshotWidth) : NaN;
      return isFinite(w) && w > 0 ? w : 1100;
    }
    function shortNumLabel(label) {
      const chars = Array.from(String(label == null ? '' : label));
      return chars.length > 8 ? chars.slice(0, 8).join('') + '…' : chars.join('');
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

    // ── realtime voice helpers (pure; no DOM) ──
    // Server /api/swoop/realtime: opt-in mode + env key present + WS upgrade route really registered.
    function realtimeReady(j) { return !!(j && j.mode === 'openai' && j.available && j.ws !== false); }
    // Mono float32 at the AudioContext rate → PCM16LE 24 kHz mono (OpenAI `audio/pcm` @24000).
    function downsampleToPcm16(input, rate) {
      var ratio = rate / 24000;
      var outLen = rate === 24000 ? input.length : Math.floor(input.length / ratio);
      var out = new Int16Array(outLen);
      for (var i = 0; i < outLen; i++) {
        var s;
        if (rate === 48000) s = (input[i * 2] + input[i * 2 + 1]) / 2; // 48k→24k: average each pair, cheap anti-alias
        else if (rate === 24000) s = input[i];
        else if (rate > 24000) {
          var a0 = Math.floor(i * ratio);
          s = (input[a0] + (input[a0 + 1] == null ? input[a0] : input[a0 + 1])) / 2;
        } else {
          var pos = i * ratio; var i0 = Math.floor(pos); var frac = pos - i0;
          var a = input[i0] || 0; var b = input[i0 + 1] == null ? a : input[i0 + 1];
          s = a + (b - a) * frac;
        }
        if (s < -1) s = -1; else if (s > 1) s = 1;
        out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7FFF);
      }
      return out;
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
      const [srvSettings, setSrvSettings] = useState(null);
      const [sheetOpen, setSheetOpen] = useState(false);
      const [draft, setDraft] = useState(null);
      const [saving, setSaving] = useState(false);
      const [saveNote, setSaveNote] = useState('');
      const [saveErr, setSaveErr] = useState(false);
      const [history, setHistory] = useState(function () { return loadHistory(); });
      const [expanded, setExpanded] = useState({});
      const [candidates, setCandidates] = useState([]);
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
      const lastTaskRef = useRef('');
      const taskActiveRef = useRef(false);
      const currentActionsRef = useRef([]);
      const discardRef = useRef(null);
      const noticeTimer = useRef(null);
      const sheetOpenRef = useRef(false);
      const dirtyRef = useRef(false);
      const saveTimer = useRef(null);
      const orbSizeRef = useRef(58);
      const remoteRef = useRef(null);
      const uiRef = useRef(DEFAULT_UI_SETTINGS);
      const clickTimer = useRef(null);
      const rtFailRef = useRef(false);
      const rtTextRef = useRef('');
      const rtFinalRef = useRef(false);
      const startingRef = useRef(false);
      const candSrcRef = useRef(null);
      const candAtRef = useRef(0);

      const ui = srvSettings || DEFAULT_UI_SETTINGS;
      const enabled = ui.enabled !== false;
      const orbSize = ui.orbSize || 58;
      sheetOpenRef.current = sheetOpen;
      orbSizeRef.current = orbSize;
      remoteRef.current = srvSettings;
      uiRef.current = ui;
      LANG_ZH = resolveUiZh(ui.uiLanguage);

      // fresh check at the mic decision point (the status poll may be stale)
      const checkRealtime = useCallback(function () {
        return fetch(API + 'realtime').then(function (r) { return r.json(); }).then(realtimeReady).catch(function () { return false; });
      }, []);

      function addMsg(role, text) {
        const id = ++seq.current;
        setConv(function (c) { return c.concat([{ id: id, role: role, text: text }]).slice(-80); });
      }

      // done candidates win over polls; snapshot/status candidates restore them after a reload or a missed event.
      // No live candidates on the host: done-sourced markers expire with the host TTL (60s), snapshot-sourced clear at once.
      function syncCand(list) {
        if (Array.isArray(list)) {
          if (list.length) {
            if (candSrcRef.current !== 'done') { candSrcRef.current = 'snap'; candAtRef.current = Date.now(); setCandidates(list); }
          } else { candSrcRef.current = null; setCandidates([]); }
          return;
        }
        if (candSrcRef.current === 'done') {
          if (Date.now() - candAtRef.current > 60000) { candSrcRef.current = null; setCandidates([]); }
        } else if (candSrcRef.current === 'snap') { candSrcRef.current = null; setCandidates([]); }
      }

      const openSettings = useCallback(function () {
        dirtyRef.current = false;
        setSaveNote(''); setSaveErr(false); setSaving(false);
        setDraft(Object.assign({}, DEFAULT_UI_SETTINGS, (remoteRef.current || uiRef.current || DEFAULT_UI_SETTINGS)));
        setSheetOpen(true);
        // refresh from the server (best effort; never blocks opening the sheet)
        fetch(API + 'settings').then(function (r) { return r.json(); }).then(function (j) {
          if (!j || !j.ok || !j.settings) return;
          const merged = Object.assign({}, DEFAULT_UI_SETTINGS, j.settings);
          setSrvSettings(merged);
          if (!dirtyRef.current) setDraft(merged);
        }).catch(function () {});
      }, []);
      const closeSettings = useCallback(function () {
        sheetOpenRef.current = false;
        dirtyRef.current = false;
        if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
        setSheetOpen(false); setDraft(null); setSaving(false); setSaveNote(''); setSaveErr(false);
      }, []);
      const updateDraft = useCallback(function (key, value) {
        dirtyRef.current = true;
        setSaveNote('');
        setDraft(function (d) { if (!d) return d; const o = Object.assign({}, d); o[key] = value; return o; });
      }, []);

      useEffect(function () {
        let alive = true;
        fetch(API + 'settings').then(function (r) { return r.json(); }).then(function (j) {
          if (alive && j && j.ok && j.settings) setSrvSettings(Object.assign({}, DEFAULT_UI_SETTINGS, j.settings));
        }).catch(function () {});
        return function () { alive = false; };
      }, []);

      useEffect(function () {
        let alive = true;
        const es = new EventSource(API + 'events');
        es.onmessage = function (e) {
          if (!alive) return;
          let ev;
          try { ev = JSON.parse(e.data); } catch (err) { return; }
          if (ev.snapshot) {
            setSnap(function (s) { return s && s.settings && !ev.snapshot.settings ? Object.assign({}, ev.snapshot, { settings: s.settings }) : ev.snapshot; });
            syncCand(ev.snapshot.candidates);
          }
          if (ev.type === 'state') setSnap(function (s) { return s ? Object.assign({}, s, { status: ev.state, task: ev.task || s.task }) : s; });
          if (ev.type === 'assistant' && ev.say) { setSay(ev.say); addMsg('bot', ev.say); }
          if (ev.type === 'task') { currentActionsRef.current = []; if (ev.task) lastTaskRef.current = String(ev.task); }
          if (ev.type === 'action' && ev.action) {
            const base = actionLine(ev.action);
            if (base) {
              const line = base + (ev.action.result && ev.action.result.ok === false ? ' ✗' : '');
              addMsg('act', line);
              currentActionsRef.current = pushActionLine(currentActionsRef.current, line);
            }
          }
          if (ev.type === 'confirm-request') setConfirmReq({ text: ev.confirm });
          if (ev.type === 'ask') { setAsk(ev.question || ''); addMsg('bot', ev.question || ''); if (speakRef.current) speakRef.current(ev.question || ''); }
          if (ev.type === 'done') {
            setConfirmReq(null);
            if (Array.isArray(ev.candidates)) {
              if (ev.candidates.length) { candSrcRef.current = 'done'; candAtRef.current = Date.now(); setCandidates(ev.candidates); }
              else { candSrcRef.current = null; setCandidates([]); }
            }
            var doneText = (ev.summary && String(ev.summary).trim()) ? String(ev.summary).trim() : t('完成啦', 'Done');
            addMsg('ok', '✓ ' + doneText);
            taskActiveRef.current = false;
            var doneActions = currentActionsRef.current.slice();
            currentActionsRef.current = [];
            setHistory(pushHistory({ t: Date.now(), task: lastTaskRef.current, summary: doneText, ok: true, actions: doneActions, steps: ev.stats?.steps, elapsedMs: ev.stats?.elapsedMs }));
            if (speakRef.current) speakRef.current(doneText);
          }
          if (ev.type === 'error') {
            candSrcRef.current = null; setCandidates([]);
            addMsg('err', ev.error || 'error');
            if (taskActiveRef.current) {
              taskActiveRef.current = false;
              var errActions = currentActionsRef.current.slice();
              currentActionsRef.current = [];
              setHistory(pushHistory({ t: Date.now(), task: lastTaskRef.current, ok: false, error: ev.error || '', actions: errActions, steps: ev.stats?.steps }));
            }
          }
          if (ev.type === 'confirm') setConfirmReq(null);
          if (ev.type === 'stop') { taskActiveRef.current = false; currentActionsRef.current = []; candSrcRef.current = null; setCandidates([]); setSay(''); setAsk(null); setConfirmReq(null); addMsg('sys', t('已停止', 'Stopped')); }
          if (ev.type === 'declined') addMsg('sys', t('已取消该动作', 'Action cancelled'));
        };
        return function () { alive = false; es.close(); };
      }, []);

      useEffect(function () {
        if (!mode) return undefined;
        let alive = true;
        const load = function () {
          fetch(API + 'status').then(function (r) { return r.json(); }).then(function (j) {
            if (alive && j && j.ok) { setSnap(j); syncCand(j.candidates); }
            // realtime switched off while streaming: drop the realtime socket; auto-listen falls back to segmented STT
            if (alive && j && j.ok && !realtimeReady(j.realtime) && recRef.current && recRef.current.realtime) discardRef.current && discardRef.current();
          }).catch(function () {});
        };
        load();
        const a = setInterval(load, 2000);
        const b = setInterval(function () { setTick(function (t) { return t + 1; }); }, 700);
        return function () { alive = false; clearInterval(a); clearInterval(b); };
      }, [mode]);

      useEffect(function () {
        function onKey(e) {
          if (e.key !== 'Escape') return;
          if (sheetOpenRef.current) { e.stopPropagation(); closeSettings(); return; }
          if (!modeRef.current) return;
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
          const x = Math.max(8, Math.min(window.innerWidth - (orbSizeRef.current || 58) - 8, e.clientX - dragRef.current.offset));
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
        setPos(function (p) { return Math.max(8, Math.min(p, Math.max(8, window.innerWidth - orbSize - 8))); });
      }, [orbSize]);

      useEffect(function () {
        return function () {
          if (noticeTimer.current) clearTimeout(noticeTimer.current);
          if (saveTimer.current) clearTimeout(saveTimer.current);
          if (clickTimer.current) clearTimeout(clickTimer.current);
        };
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
        r.closed = true;
        clearInterval(r.timer);
        // realtime bypass: close the relay socket and stop queued model audio (legacy rec has neither)
        try { if (r.ws) r.ws.close(); } catch (e) {}
        try { (r.sources || []).forEach(function (s) { try { s.stop(); } catch (e) {} }); } catch (e) {}
        if (r.realtime) setSpeaking(false);
        try { r.proc.disconnect(); r.src.disconnect(); r.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
        try { r.ac.close(); } catch (e) {}
      }, []);
      discardRef.current = discardRec;

      // master switch off: leave Swoop Mode, drop the mic, never auto-listen
      useEffect(function () {
        if (!enabled) {
          if (modeRef.current) setMode(false);
          if (discardRef.current) discardRef.current();
        }
      }, [enabled]);

      const speakSeq = useRef(0);
      const playingRef = useRef(null);
      const speak = useCallback(async function (text) {
        if (uiRef.current.ttsEnabled === false) return;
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
        r.closed = true;
        clearInterval(r.timer);
        if (r.realtime) {
          // realtime bypass: hush the model voice + close the relay; no chunks → returns before /voice, never /command
          try { if (r.ws) r.ws.close(); } catch (e) {}
          try { (r.sources || []).forEach(function (s) { try { s.stop(); } catch (e) {} }); } catch (e) {}
          setSpeaking(false);
        }
        try { r.proc.disconnect(); r.src.disconnect(); r.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
        try { await r.ac.close(); } catch (e) {}
        if (!r.chunks.length) return;
        const lang = (uiRef.current && uiRef.current.language) || 'auto';
        let j;
        // early /voice already answered for this exact take: skip the second upload
        if (!r.stopOnly && r.earlyText) j = { ok: true, text: r.earlyText };
        else j = await post('voice', { wav: bytesToBase64(encodeWav(r.chunks, r.rate)), language: lang });
        if (!(j && j.ok && j.text)) {
          if (j && j.ok) { /* silence / nothing heard — just keep listening */ }
          else { addMsg('err', (j && j.error) || t('语音识别失败', 'Speech recognition failed')); setCoolUntil(Date.now() + 3000); }
          return;
        }
        const text = String(j.text).trim();
        const nt = normText(text);
        // speaking-time mic is stop-only: echo/noise/commands are dropped before wake/echo/dup guards
        if (r.stopOnly) {
          if (isStopWord(text)) triggerStop();
          return;
        }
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
        lastTaskRef.current = text;
        taskActiveRef.current = true;
        currentActionsRef.current = [];
        setInput(''); setConfirmReq(null); setAsk(null);
        addMsg('user', text);
        post('command', { text: text });
      }, [input]);
      const sendTextRef = useRef(sendText);
      sendTextRef.current = sendText;

      // realtime bypass: mic PCM16@24k → /api/swoop/realtime → OpenAI; model audio (PCM16@24k) back to the speakers,
      // transcript text goes to `say`. No VAD segmentation, no /voice, no /command; stopping closes the socket + mic.
      const startRealtime = useCallback(function (stream) {
        const AC = window.AudioContext || window.webkitAudioContext;
        const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/swoop/realtime');
        const rec = { stream: stream, ac: null, src: null, proc: null, realtime: true, ws: ws, sources: [], playAt: 0, closed: false, failed: false };
        try {
          rec.ac = new AC();
          rec.src = rec.ac.createMediaStreamSource(stream);
          rec.proc = rec.ac.createScriptProcessor(1024, 1, 1);
        } catch (e) {
          try { ws.close(); } catch (e2) {}
          try { if (rec.proc) rec.proc.disconnect(); if (rec.src) rec.src.disconnect(); } catch (e2) {}
          try { if (rec.ac) rec.ac.close(); } catch (e2) {}
          throw e;
        }
        const ac = rec.ac, src = rec.src, proc = rec.proc;
        if (ac.state === 'suspended' && ac.resume) { try { ac.resume(); } catch (e) {} }
        ws.binaryType = 'arraybuffer';
        rtTextRef.current = ''; rtFinalRef.current = false;
        recRef.current = rec;
        setRecording(true);

        function release() {
          rec.closed = true;
          try { proc.disconnect(); src.disconnect(); } catch (e) {}
          try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
          try { ac.close(); } catch (e) {}
        }
        // realtime failure → one-line error + back to the existing segmented STT path (never /command from here)
        function fallback(reason) {
          if (rec.failed) return;
          rec.failed = true;
          rtFailRef.current = true;
          const wasCurrent = recRef.current === rec;
          release();
          try { ws.close(); } catch (e) {}
          if (wasCurrent) {
            recRef.current = null;
            setRecording(false); setLevel(0); setSpeaking(false);
            if (reason) {
              setNotice(t('实时语音出错，已回退到分段语音：', 'Realtime voice failed, using segmented voice: ') + reason);
              if (noticeTimer.current) clearTimeout(noticeTimer.current);
              noticeTimer.current = setTimeout(function () { noticeTimer.current = null; setNotice(''); }, 5000);
            }
            if (modeRef.current && uiRef.current.enabled) startRec(false);
          }
        }
        function playPcm(ab) {
          var n = Math.floor(ab.byteLength / 2);
          if (!n || rec.closed) return;
          var i16 = new Int16Array(ab, 0, n);
          var buf = ac.createBuffer(1, n, 24000);
          var f = buf.getChannelData(0);
          for (var i = 0; i < n; i++) f[i] = i16[i] / 32768;
          var s = ac.createBufferSource(); s.buffer = buf; s.connect(ac.destination);
          var t0 = Math.max(ac.currentTime + 0.05, rec.playAt || 0);
          rec.playAt = t0 + buf.duration;
          rec.sources.push(s);
          setSpeaking(true);
          s.onended = function () {
            var idx = rec.sources.indexOf(s); if (idx >= 0) rec.sources.splice(idx, 1);
            if (!rec.sources.length && !rec.closed) setSpeaking(false);
          };
          try { s.start(t0); } catch (e) {}
        }
        ws.onopen = function () {
          if (rec.closed) { try { ws.close(); } catch (e) {} return; }
          proc.onaudioprocess = function (e) {
            if (rec.closed || ws.readyState !== 1) return;
            const buf = e.inputBuffer.getChannelData(0);
            try { ws.send(downsampleToPcm16(buf, ac.sampleRate).buffer); } catch (err) {}
            var sum = 0;
            for (var i = 0; i < buf.length; i += 2) sum += buf[i] * buf[i];
            setLevel(Math.min(1, Math.sqrt(sum / (buf.length / 2)) * 9));
          };
          // ScriptProcessor only fires while connected; it outputs silence, so only model audio reaches the speakers
          src.connect(proc); proc.connect(ac.destination);
        };
        ws.onmessage = function (ev) {
          if (rec.closed || recRef.current !== rec) return;
          if (typeof ev.data === 'string') {
            var msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
            if (!msg) return;
            if (msg.type === 'text' && typeof msg.delta === 'string') {
              if (rtFinalRef.current) { rtTextRef.current = ''; rtFinalRef.current = false; }
              rtTextRef.current += msg.delta;
              setSay(rtTextRef.current);
            } else if (msg.type === 'text_done') {
              if (typeof msg.text === 'string' && msg.text) { rtTextRef.current = msg.text; setSay(msg.text); }
              if (rtTextRef.current && !rtFinalRef.current) { addMsg('bot', rtTextRef.current); rtFinalRef.current = true; }
            } else if (msg.type === 'response_done') {
              if (rtTextRef.current && !rtFinalRef.current) { addMsg('bot', rtTextRef.current); rtFinalRef.current = true; }
            } else if (msg.type === 'error') {
              fallback(String(msg.message || 'error'));
            }
            return;
          }
          if (ev.data instanceof ArrayBuffer) playPcm(ev.data);
          else if (ev.data && typeof ev.data.arrayBuffer === 'function') ev.data.arrayBuffer().then(function (ab) { if (!rec.closed) playPcm(ab); }).catch(function () {});
        };
        ws.onerror = function () {}; // onclose always follows and carries the fallback
        ws.onclose = function (ev) {
          if (rec.closed || rec.failed) return;
          fallback(ev && ev.code && ev.code !== 1000 ? 'connection closed (' + ev.code + ')' : 'connection closed');
        };
      }, []);

      const startRec = useCallback(async function (stopOnly) {
        if (recRef.current || startingRef.current || !uiRef.current.enabled) return;
        startingRef.current = true;
        const cfg = loadCfg(remoteRef.current);
        try {
          // realtime bypass: normal listening only (never while TTS-speaking stopOnly), and not right after a realtime failure
          const useRealtime = !stopOnly && !rtFailRef.current && await checkRealtime();
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          // Swoop Mode was left (or Swoop disabled) while the permission prompt / fetch was pending: release the mic
          if (!modeRef.current || uiRef.current.enabled === false) { try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} return; }
          if (useRealtime) {
            try { startRealtime(stream); return; }
            catch (e) {
              rtFailRef.current = true;
              addMsg('err', t('实时语音启动失败，回退到分段语音：', 'Realtime voice failed to start, using segmented voice: ') + (e && e.message ? e.message : e));
            }
          }
          const AC = window.AudioContext || window.webkitAudioContext;
          const ac = new AC();
          const src = ac.createMediaStreamSource(stream);
          // 1024 samples (~21ms @48k): finer silence steps so the early cut lands close to half of endSilenceMs
          const proc = ac.createScriptProcessor(1024, 1, 1);
          const chunks = [];
          const rec = { stream: stream, ac: ac, src: src, proc: proc, chunks: chunks, rate: ac.sampleRate, cfg: cfg,
            stopOnly: !!stopOnly,
            earlyTried: false, earlySeq: 0, earlyText: '',
            vad: { speaking: false, lastVoice: 0, startAt: Date.now(), lastLevel: 0 } };
          proc.onaudioprocess = function (e) {
            const buf = e.inputBuffer.getChannelData(0);
            chunks.push(new Float32Array(buf));
            var sum = 0;
            for (var i = 0; i < buf.length; i += 2) sum += buf[i] * buf[i];
            const rms = Math.sqrt(sum / (buf.length / 2));
            const now = Date.now();
            const v = rec.vad;
            // while Swoop is speaking, a higher gate keeps TTS echo from re-arming the take constantly
            const gate = rec.stopOnly ? Math.max(cfg.vadThreshold, 0.04) : cfg.vadThreshold;
            if (rms > gate) {
              v.loud = (v.loud || 0) + 1;
              if (!v.speaking) {
                if (v.loud === 1) v.firstLoudAt = now;
                if (v.loud >= 3) { v.speaking = true; v.speechStart = v.firstLoudAt || now; }
              } else { rec.earlySeq++; rec.earlyText = ''; } // kept talking: any early result for this take is stale
              v.lastVoice = now;
            } else { v.loud = 0; }
            if (now - v.lastLevel > 110) {
              v.lastLevel = now;
              setLevel(Math.min(1, rms * 9));
            }
            // early /voice at half the end silence: short takes only, once per take, never for stopOnly.
            // It is not a send: sendTimesRef/lastSentRef stay untouched until stopRec consumes earlyText.
            if (v.speaking && !rec.stopOnly && !rec.earlyTried && now - v.lastVoice >= cfg.endSilenceMs / 2
                && now - v.speechStart <= 3000 && v.lastVoice - v.speechStart >= cfg.minSpeechMs) {
              rec.earlyTried = true;
              const mySeq = ++rec.earlySeq;
              const myVoice = v.lastVoice;
              try {
                const preWav = encodeWav(chunks, rec.rate);
                post('voice', { wav: bytesToBase64(preWav), language: (uiRef.current && uiRef.current.language) || 'auto', pre: true }).then(function (j) {
                  // only land if this is still the same take, same utterance end, still in silence
                  if (recRef.current !== rec || !rec.vad.speaking || rec.vad.lastVoice !== myVoice || rec.earlySeq !== mySeq) return;
                  if (j && j.ok && typeof j.text === 'string' && j.text.trim()) rec.earlyText = j.text;
                }).catch(function () {});
              } catch (e) {}
            }
            if (v.speaking && now - v.lastVoice > cfg.endSilenceMs) {
              if (v.lastVoice - v.speechStart < cfg.minSpeechMs) {
                // voiced span too short: treat as noise, drop the chunks and keep listening
                chunks.length = 0;
                v.speaking = false; v.loud = 0; v.startAt = now; v.lastVoice = 0;
                return;
              }
              finalizeRec.current && finalizeRec.current(); return;
            }
            if (v.speaking && now - v.startAt > cfg.maxUtteranceMs) { finalizeRec.current && finalizeRec.current(); }
            if (!v.speaking && now - v.startAt > 20000) { discardRef.current && discardRef.current(); }
          };
          src.connect(proc); proc.connect(ac.destination);
          recRef.current = rec;
          setRecording(true);
        } catch (err) {
          addMsg('err', t('无法使用麦克风：', 'Cannot use microphone: ') + (err && err.message ? err.message : err));
          setCoolUntil(Date.now() + 5000);
        } finally { startingRef.current = false; }
      }, []);

      // auto-listen: when Swoop Mode opens, and again after each task settles
      const autoRef = useRef(false);
      useEffect(function () {
        if (!mode || !enabled) {
          if (recRef.current && recRef.current.realtime) discardRef.current && discardRef.current();
          return undefined;
        }
        if (!ui.autoListen) return undefined;
        if (voiceOff) return undefined;
        // one mic take at a time: normal when idle, stopOnly while Swoop speaks; swap it on state change
        if (recRef.current) {
          if (recRef.current.realtime) return undefined; // realtime streams continuously; model voice must not swap/discard it
          if (!!recRef.current.stopOnly !== !!speaking) discardRec();
          else return undefined;
        }
        const wait = Math.max(400, (coolUntil || 0) - Date.now());
        const t = setTimeout(function () { if (!recRef.current) startRec(!!speaking); }, wait);
        return function () { clearTimeout(t); };
      }, [mode, enabled, ui.autoListen, voiceOff, speaking, status, recording, coolUntil, startRec, discardRec]);

      const toggleMic = useCallback(function () {
        if (!uiRef.current.enabled) return;
        if (recRef.current) { stopRec(); setVoiceOff(true); }
        else { setVoiceOff(false); startRec(false); }
      }, [startRec, stopRec]);

      const saveSettings = useCallback(function () {
        if (!draft || saving) return;
        const payload = Object.assign({}, draft);
        NUMERIC_SETTING_KEYS.forEach(function (k) {
          const n = typeof payload[k] === 'number' ? payload[k] : Number(payload[k]);
          if (payload[k] !== '' && payload[k] != null && isFinite(n)) payload[k] = n; else delete payload[k];
        });
        setSaving(true);
        fetch(API + 'settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
          .then(function (r) { return r.json().catch(function () { return null; }); })
          .then(function (j) {
            if (!j || !j.ok) throw new Error((j && j.error) || 'save failed');
            const merged = Object.assign({}, DEFAULT_UI_SETTINGS, j.settings || {});
            setSaving(false); setSrvSettings(merged); setDraft(merged); dirtyRef.current = false; setSaveErr(false);
            setSaveNote('__saved__');
            if (saveTimer.current) clearTimeout(saveTimer.current);
            saveTimer.current = setTimeout(function () { saveTimer.current = null; setSaveNote(''); }, 1800);
          })
          .catch(function (err) {
            setSaving(false); setSaveErr(true);
            setSaveNote(t('保存失败：', 'Save failed: ') + String(err && err.message ? err.message : err));
          });
      }, [draft, saving]);

      const clearHist = useCallback(function () {
        clearHistory();
        setHistory([]);
        setExpanded({});
      }, []);

      // ── settings sheet (only rendered while open; draft never touches live state until Save) ──
      function row(label, ctl) {
        return h('div', { className: 'sw-set-row' }, h('div', { className: 'sw-set-label' }, label), h('div', { className: 'sw-set-ctl' }, ctl));
      }
      function checkRow(label, key) {
        return h('label', { className: 'sw-set-row sw-set-checkrow' },
          h('span', { className: 'sw-set-label' }, label),
          h('span', { className: 'sw-set-ctl' },
            h('input', { type: 'checkbox', checked: !!draft[key], onChange: function (e) { updateDraft(key, e.target.checked); } })));
      }
      function textInput(key, placeholder) {
        return h('input', { type: 'text', value: draft[key] == null ? '' : draft[key], placeholder: placeholder || '', onChange: function (e) { updateDraft(key, e.target.value); } });
      }
      function numInput(key, min, max) {
        return h('input', { type: 'number', min: min, max: max, value: draft[key] == null ? '' : draft[key],
          onChange: function (e) { const v = e.target.value; updateDraft(key, v === '' ? '' : Number(v)); } });
      }
      function selectInput(key, options) {
        return h('select', { value: draft[key], onChange: function (e) { updateDraft(key, e.target.value); } },
          options.map(function (o) { return h('option', { key: o[0], value: o[0] }, o[1]); }));
      }
      function rangeRow(label, key, min, max, step, fmt) {
        const v = Number(draft[key]);
        return h('div', { className: 'sw-set-row' },
          h('div', { className: 'sw-set-label' }, label),
          h('div', { className: 'sw-set-ctl' },
            h('input', { type: 'range', min: min, max: max, step: step, value: isFinite(v) ? v : min, onChange: function (e) { updateDraft(key, Number(e.target.value)); } }),
            h('span', { className: 'sw-set-val' }, fmt ? fmt(v) : String(v))));
      }
      const histSum = makeSummary(history);
      const histRecent = history.slice(-10).reverse();
      const sheet = sheetOpen && draft ? h('div', { className: 'sw-set-root' },
        h('div', { className: 'sw-set-backdrop', onClick: closeSettings }),
        h('div', { className: 'sw-set-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('设置', 'Settings') },
          h('div', { className: 'sw-set-head' },
            h('h3', null, t('设置', 'Settings') + ' · Swoop'),
            h('button', { type: 'button', className: 'sw-set-x', 'aria-label': t('关闭', 'Close'), onClick: closeSettings }, '×')),
          h('div', { className: 'sw-set-group' }, t('总开关', 'General')),
          checkRow(t('启用 Swoop', 'Enable Swoop'), 'enabled'),
          checkRow(t('自动监听', 'Auto-listen'), 'autoListen'),
          checkRow(t('语音播报', 'Speak replies'), 'ttsEnabled'),
          checkRow(t('记住最近任务', 'Remember recent tasks'), 'memoryEnabled'),
          h('div', { className: 'sw-set-group' }, t('语音', 'Voice')),
          row(t('唤醒词（留空 = 不限制）', 'Wake word (blank = any)'), textInput('wakeWord', 'Swoop')),
          rangeRow(t('开口灵敏度', 'Mic threshold'), 'vadThreshold', 0.008, 0.08, 0.002, function (v) { return v.toFixed(3); }),
          rangeRow(t('说完后静音多久发送', 'End-of-speech silence'), 'endSilenceMs', 600, 4000, 100, function (v) { return v + ' ms'; }),
          row(t('识别语言', 'Recognition language'), selectInput('language', [['auto', t('自动', 'Auto')], ['zh', '中文'], ['en', 'English'], ['ms', 'Bahasa Melayu']])),
          row(t('实时语音（BYO OpenAI Key）', 'Realtime voice (BYO OpenAI key)'), selectInput('realtimeMode', [['off', t('关闭（分段 STT）', 'Off (segmented STT)')], ['openai', 'OpenAI Realtime']])),
          draft.realtimeMode === 'openai' ? row(t('实时模型', 'Realtime model'), textInput('realtimeModel', 'gpt-realtime-2.1-mini')) : null,
          h('div', { className: 'sw-set-group' }, t('模型', 'Model')),
          row(t('模型来源', 'Model source'), selectInput('modelMode', [['follow', t('跟随 DSH 默认', 'Follow DSH default')], ['custom', t('指定模型', 'Custom')]])),
          draft.modelMode === 'custom' ? row(t('Provider', 'Provider'), textInput('provider', 'provider')) : null,
          draft.modelMode === 'custom' ? row(t('模型', 'Model'), textInput('model', 'model')) : null,
          row(t('思考强度', 'Reasoning effort'), selectInput('reasoningEffort', [['low', 'low'], ['medium', 'medium'], ['high', 'high']])),
          row(t('每步最大 tokens', 'Max tokens per step'), numInput('maxTokensPerStep', 64, 800)),
          row(t('单任务 token 预算 (0=不限)', 'Token budget per task (0 = off)'), numInput('maxTokensPerTask', 0, 5000000)),
          row(t('单任务模型调用次数预算 (0=不限)', 'Model calls budget per task (0 = off)'), numInput('maxModelCalls', 0, 500)),
          h('div', { className: 'sw-set-group' }, t('画面', 'Screen')),
          row(t('截图宽度 (px)', 'Screenshot width (px)'), numInput('screenshotWidth', 600, 1920)),
          row(t('截图质量', 'Screenshot quality'), numInput('screenshotQuality', 30, 90)),
          checkRow(t('坐标网格', 'Coordinate grid'), 'gridOverlay'),
          row(t('单任务最多步数', 'Max steps per task'), numInput('maxSteps', 1, 60)),
          row(t('单任务超时 (秒)', 'Task timeout (s)'), numInput('taskTimeoutSec', 20, 600)),
          h('div', { className: 'sw-set-group' }, t('交互', 'Interaction')),
          row(t('界面语言', 'Interface language'), selectInput('uiLanguage', [['auto', t('自动', 'Auto')], ['zh', '中文'], ['en', 'English']])),
          checkRow(t('减弱动画', 'Reduce motion'), 'reduceMotion'),
          rangeRow(t('浮球大小', 'Orb size'), 'orbSize', 40, 96, 1, function (v) { return v + ' px'; }),
          checkRow(t('状态标签', 'Status chip'), 'showStatusChip'),
          h('div', { className: 'sw-set-group' }, t('历史 · History', 'History · 历史')),
          h('div', { className: 'sw-hist-head' },
            h('div', { className: 'sw-hist-sum' },
              t('今日 ', 'Today ') + histSum.today + t(' 次', '') + ' · ' +
              t('成功率 ', 'Success ') + (histSum.rate == null ? '—' : histSum.rate + '%') + ' · ' +
              t('平均每步 ', 'Avg/step ') + (histSum.avgStepMs == null ? '—' : (histSum.avgStepMs / 1000).toFixed(2) + 's')),
            h('button', { type: 'button', className: 'sw-hist-clear', onClick: clearHist }, t('清除历史', 'Clear history'))),
          histRecent.length === 0
            ? h('div', { className: 'sw-hist-empty' }, t('暂无任务记录', 'No tasks yet'))
            : h('div', { className: 'sw-hist-list' }, histRecent.map(function (x, i) {
                const ok = !!x.ok;
                const main = ok ? (x.summary || '') : (x.error || '');
                const task = String(x.task == null ? '' : x.task);
                const taskShort = task.length > 40 ? task.slice(0, 40) + '…' : task;
                const hasSteps = x.steps != null && isFinite(Number(x.steps));
                const hasMs = x.elapsedMs != null && isFinite(Number(x.elapsedMs));
                const meta = (hasSteps ? Number(x.steps) + t(' 步', ' steps') : '') +
                  (hasSteps && hasMs ? ' · ' : '') + (hasMs ? (Math.max(0, Number(x.elapsedMs)) / 1000).toFixed(1) + 's' : '');
                const key = (x.t || 0) + '-' + (history.length - 1 - i);
                const open = !!expanded[key];
                const acts = Array.isArray(x.actions) ? x.actions : [];
                const toggle = function () { setExpanded(function (m) { return toggleExpanded(m, key); }); };
                return h('div', { key: key, className: 'sw-hist-item' + (ok ? '' : ' fail') + (open ? ' open' : ''), onClick: toggle },
                  h('div', { className: 'sw-hist-line sw-hist-toggle', role: 'button', tabIndex: 0, 'aria-expanded': open,
                      onKeyDown: function (e) { if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); toggle(); } } },
                    h('span', { className: 'sw-hist-caret', 'aria-hidden': 'true' }, open ? '▾' : '▸'),
                    h('span', { className: 'sw-hist-ic' }, ok ? '✓' : '✗'),
                    h('span', { className: 'sw-hist-main' }, main),
                    h('span', { className: 'sw-hist-when' }, fmtWhen(x.t, Date.now()))),
                  (taskShort || meta) ? h('div', { className: 'sw-hist-sub' },
                    h('span', { className: 'sw-hist-task' }, taskShort),
                    meta ? h('span', { className: 'sw-hist-meta' }, meta) : null) : null,
                  open ? h('div', { className: 'sw-hist-detail', onClick: function (e) { e.stopPropagation(); } },
                    h('div', { className: 'sw-hist-k' }, t('任务', 'Task')),
                    h('div', { className: 'sw-hist-full sw-hist-task-full' }, task || '—'),
                    h('div', { className: 'sw-hist-k' }, ok ? t('结果', 'Result') : t('错误', 'Error')),
                    h('div', { className: 'sw-hist-full sw-hist-result-full' }, main || '—'),
                    h('div', { className: 'sw-hist-k' }, t('动作时间线', 'Action timeline')),
                    acts.length === 0
                      ? h('div', { className: 'sw-hist-na' }, t('无步骤记录', 'No steps recorded'))
                      : h('ol', { className: 'sw-hist-steps' }, acts.map(function (a, j) { return h('li', { key: j }, String(a == null ? '' : a)); }))) : null);
              })),
          h('div', { className: 'sw-set-foot' },
            h('span', { className: 'sw-set-note' + (saveErr ? ' err' : '') }, saveNote === '__saved__' ? t('已保存', 'Saved') : saveNote),
            h('button', { type: 'button', className: 'sw-set-btn', onClick: closeSettings }, t('取消', 'Cancel')),
            h('button', { type: 'button', className: 'sw-set-btn primary', disabled: saving, onClick: saveSettings }, saving ? t('保存中…', 'Saving…') : t('保存', 'Save')))
        )) : null;

      const working = !speaking && (status === 'thinking' || status === 'acting');
      const orbClass = 'sw-orb' + (enabled ? '' : ' off') + (recording ? ' rec' : '') + (status === 'thinking' ? ' busy' : '') + (status === 'acting' ? ' busy ok' : '') + (status === 'confirming' ? ' busy warn' : '') + (working ? ' working' : '') + (speaking ? ' speaking' : '');
      const rootClass = 'sw-root' + (ui.reduceMotion ? ' sw-reduce-motion' : '');

      const orb = h('button', {
        type: 'button', className: orbClass, 'aria-label': 'Swoop',
        title: enabled ? t('点击进入 Swoop Mode · 拖动可移动 · 右键设置', 'Click for Swoop Mode · drag to move · right-click for settings') : t('Swoop 已关闭 · 点击打开设置', 'Swoop is off · click for settings'),
        onPointerDown: function (e) {
          if (e.button !== 0) return;
          dragRef.current = { offset: e.clientX - pos, start: pos, last: pos };
        },
        onClick: function () {
          if (dragRef.current && dragRef.current.moved) return;
          if (clickTimer.current) { clearTimeout(clickTimer.current); clickTimer.current = null; return; }
          // short delay so a double-click opens settings without toggling Swoop Mode
          clickTimer.current = setTimeout(function () {
            clickTimer.current = null;
            if (uiRef.current.enabled === false) { openSettings(); return; }
            if (modeRef.current) { setMode(false); if (recRef.current) discardRef.current && discardRef.current(); return; }
            rtFailRef.current = false; setVoiceOff(false); setMode(true);
          }, 220);
        },
        onDoubleClick: function (e) {
          e.preventDefault();
          if (clickTimer.current) { clearTimeout(clickTimer.current); clickTimer.current = null; }
          openSettings();
        },
        onContextMenu: function (e) {
          e.preventDefault();
          if (clickTimer.current) { clearTimeout(clickTimer.current); clickTimer.current = null; }
          openSettings();
        },
        style: { left: pos + 'px', top: '14px', width: orbSize + 'px', height: orbSize + 'px' },
      }, h('span', { className: 'sw-core' }));

      if (!mode) {
        return h('div', { className: rootClass }, h('style', null, CSS), orb, sheet);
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
      const numW = numShotWidth(snap);
      const numSh = numW * 0.6667;
      const numList = candidates.filter(function (c) { return c && c.n != null && isFinite(Number(c.x)) && isFinite(Number(c.y)); });
      const numLayer = numList.length ? h('div', { className: 'sw-num-layer', 'aria-hidden': 'true' },
        numList.map(function (c, i) {
          const label = shortNumLabel(c.label);
          return h('div', { key: 'num-' + i + '-' + c.n, className: 'sw-num',
              style: { left: (Number(c.x) / numW * 100) + 'vw', top: (Number(c.y) / numSh * 100) + 'vh' } },
            String(c.n), label ? h('span', { className: 'sw-num-label' }, label) : null);
        })) : null;

      return h('div', { className: rootClass, style: { zIndex: 80, pointerEvents: 'none' } },
        h('style', null, CSS),
        orb,
        (enabled && !ui.autoListen) ? h('button', { type: 'button', className: 'sw-listen-btn',
          style: { left: (pos + orbSize / 2) + 'px', top: (14 + orbSize + (ui.showStatusChip ? 34 : 10)) + 'px' }, onClick: toggleMic },
          recording ? t('停止聆听', 'Stop listening') : t('开始聆听', 'Start listening')) : null,
        (ui.showStatusChip && statusText) ? h('div', { className: 'sw-mini-status', style: { left: (pos + orbSize / 2) + 'px', top: (14 + orbSize + 6) + 'px' } }, statusText) : null,
        lineText ? h('div', { className: 'sw-mini-say' }, lineText) : null,
        confirmCard,
        numLayer,
        sheet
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
