import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEngine } from '../host/engine.js';
import { matchLocalCommand } from '../host/commands.js';
import { matchGroundingCommand, parseCandidates } from '../host/grounding.js';
import { matchWorkflowCommand, readWorkflows, defaultWorkflowsPath } from '../host/workflows.js';

// ------------------------------------------------------------------- harness

function harness(opts = {}) {
  const events = [];
  const requests = [];
  const prepareCalls = [];
  const systems = [];
  const userTexts = [];
  const callTimes = [];
  const captureParams = [];
  let replyIndex = 0;
  let captureN = 0;
  const replies = opts.replies || ['{"action":"done","summary":"ok"}'];
  const dir = mkdtempSync(path.join(os.tmpdir(), 'swoop-cmd-'));
  const workflowsPath = opts.workflowsPath || path.join(dir, 'swoop-workflows.json');
  const api = { engine: null };
  const ctx = {
    get(name) {
      if (opts.noModel) return undefined;
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'm', reasoningEffort: 'low' }) };
      if (name === 'attachments') return { saveImage: async (x) => ({ id: 'img', ...x }) };
      if (name === 'llm') {
        return {
          resolveModelInfo: async () => ({ inputModalities: opts.modalities || ['text', 'image'], context: { contextWindow: 8192 } }),
          prepareCall: async (params) => ({
            config: { ...params },
            stream: async function* (options) {
              prepareCalls.push(params);
              systems.push(options.system);
              const utext = (options.messages?.[0]?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
              userTexts.push(utext);
              callTimes.push(Date.now());
              const r = replies[Math.min(replyIndex++, replies.length - 1)];
              const text = typeof r === 'function' ? await r(options, api) : r;
              await delay(0);
              options.signal?.throwIfAborted();
              yield { type: 'text-delta', text };
              yield { type: 'finish', reason: 'stop' };
            },
          }),
        };
      }
      return undefined;
    },
  };
  const bridge = {
    proc: { fake: true },
    ready: null,
    capture: async (params = {}) => {
      captureParams.push(params);
      captureN++;
      return { data: Buffer.from('frame:' + captureN), width: 1400, height: 933, screenWidth: 3120, screenHeight: 2080, mime: 'image/jpeg' };
    },
    request: async (op, params = {}) => {
      if (opts.onRequest) {
        const override = await opts.onRequest(op, params, api);
        if (override !== undefined) { requests.push({ op, params }); return override; }
      }
      if (op === 'cursor') { requests.push({ op, params }); return opts.cursor || { ok: true, x: 555, y: 444 }; }
      requests.push({ op, params });
      return { ok: true };
    },
  };
  const settings = () => ({ workflowsPath, ...(opts.settings || {}) });
  const engine = createEngine({ ctx, bridge, log: () => {}, settings });
  api.engine = engine;
  if (opts.platform) engine.setInfo({ platform: opts.platform });
  engine.subscribe((e) => events.push(e));
  return {
    engine, api, events, requests, prepareCalls, systems, userTexts, callTimes, captureParams, workflowsPath, dir,
    cleanup() { try { rmSync(dir, { recursive: true, force: true }); } catch {} },
    get captures() { return captureN; },
    get modelCalls() { return replyIndex; },
  };
}

async function until(pred, ms = 4000) {
  const t0 = performance.now();
  while (!pred()) {
    if (performance.now() - t0 > ms) throw new Error('timed out waiting for condition');
    await delay(5);
  }
}

const doneEvents = (h) => h.events.filter((e) => e.type === 'done');
const errorEvents = (h) => h.events.filter((e) => e.type === 'error');

/** Submit one command and wait for its done event + idle. */
async function task(h, text) {
  const before = doneEvents(h).length;
  const r = await h.engine.command(text);
  assert.equal(r.accepted, true, 'accepted: ' + text);
  await until(() => doneEvents(h).length === before + 1 && h.engine.snapshot().status === 'idle');
  return doneEvents(h)[before];
}

/** Submit one command and wait for its error event + idle. */
async function taskErr(h, text) {
  const before = errorEvents(h).length;
  const r = await h.engine.command(text);
  assert.equal(r.accepted, true, 'accepted: ' + text);
  await until(() => errorEvents(h).length === before + 1 && h.engine.snapshot().status === 'idle');
  return errorEvents(h)[before];
}

const CANDIDATES_REPLY = '```json\n[{"n":1,"label":"Cancel","x":100,"y":200},{"n":2,"label":"Save","x":700,"y":466.5}]\n```';

// --------------------------------------------------------- matchLocalCommand

test('matchLocalCommand: scroll in EN/ZH/MS with default, bounds and small explicit steps', () => {
  assert.deepEqual(matchLocalCommand('scroll down'), { kind: 'scroll', direction: 'down', amount: 600, dy: -600 });
  assert.deepEqual(matchLocalCommand('  Scroll   Down 250  '), { kind: 'scroll', direction: 'down', amount: 250, dy: -250 });
  assert.deepEqual(matchLocalCommand('scroll up 3000'), { kind: 'scroll', direction: 'up', amount: 3000, dy: 3000 });
  assert.deepEqual(matchLocalCommand('scroll down 1'), { kind: 'scroll', direction: 'down', amount: 1, dy: -1 });
  assert.equal(matchLocalCommand('scroll down 0'), null);
  assert.equal(matchLocalCommand('scroll down 3001'), null);
  assert.equal(matchLocalCommand('scroll up 1.5'), null);
  assert.equal(matchLocalCommand('scroll up -3'), null);
  assert.equal(matchLocalCommand('scroll down 600 please'), null);
  assert.deepEqual(matchLocalCommand('向下滚动'), { kind: 'scroll', direction: 'down', amount: 600, dy: -600 });
  assert.deepEqual(matchLocalCommand('往上滚 120'), { kind: 'scroll', direction: 'up', amount: 120, dy: 120 });
  assert.deepEqual(matchLocalCommand('往下滚300。'), { kind: 'scroll', direction: 'down', amount: 300, dy: -300 });
  assert.deepEqual(matchLocalCommand('tatal ke bawah'), { kind: 'scroll', direction: 'down', amount: 600, dy: -600 });
  assert.deepEqual(matchLocalCommand('skrol ke atas 250'), { kind: 'scroll', direction: 'up', amount: 250, dy: 250 });
  assert.deepEqual(matchLocalCommand('scroll down a bit'), { kind: 'scroll', direction: 'down', amount: 200, dy: -200 });
  assert.deepEqual(matchLocalCommand('scroll up a little'), { kind: 'scroll', direction: 'up', amount: 200, dy: 200 });
  for (const p of ['再滚动一点', '再滚一点', 'sikit lagi', ' Sikit   Lagi! ']) {
    assert.deepEqual(matchLocalCommand(p), { kind: 'scroll-more', amount: 200 }, p);
  }
});

test('matchLocalCommand: click, double click, type and press (primary maps per platform)', () => {
  for (const p of ['click', 'Click', '点击', 'klik']) assert.deepEqual(matchLocalCommand(p), { kind: 'click' }, p);
  for (const p of ['double click', 'double-click', 'Double Click', '双击', 'klik dua kali']) assert.deepEqual(matchLocalCommand(p), { kind: 'double-click' }, p);
  assert.equal(matchLocalCommand('click 2'), null);
  assert.deepEqual(matchLocalCommand('type Hello World'), { kind: 'type', text: 'Hello World' });
  assert.deepEqual(matchLocalCommand('  TYPE   Hello  World  '), { kind: 'type', text: 'Hello  World' });
  assert.deepEqual(matchLocalCommand('输入 你好，世界'), { kind: 'type', text: '你好，世界' });
  assert.deepEqual(matchLocalCommand('taip Selamat pagi'), { kind: 'type', text: 'Selamat pagi' });
  assert.equal(matchLocalCommand('type   '), null);
  assert.equal(matchLocalCommand('type'), null);
  assert.equal(matchLocalCommand('输入文字'), null, 'a plain instruction must stay a model task');
  assert.deepEqual(matchLocalCommand('press primary+a', 'win32'), { kind: 'press', keys: 'ctrl+a' });
  assert.deepEqual(matchLocalCommand('press primary+a', 'linux'), { kind: 'press', keys: 'ctrl+a' });
  assert.deepEqual(matchLocalCommand('press primary+a', 'darwin'), { kind: 'press', keys: 'cmd+a' });
  assert.deepEqual(matchLocalCommand('Press  CTRL + SHIFT + Esc!', 'win32'), { kind: 'press', keys: 'ctrl+shift+esc' });
  assert.deepEqual(matchLocalCommand('按 primary+a', 'win32'), { kind: 'press', keys: 'ctrl+a' });
  assert.deepEqual(matchLocalCommand('tekan ctrl+c', 'win32'), { kind: 'press', keys: 'ctrl+c' });
  assert.equal(matchLocalCommand('press'), null);
  assert.equal(matchLocalCommand('press ctrl+?'), null);
  assert.equal(matchLocalCommand('打开浏览器'), null);
  assert.equal(matchLocalCommand(''), null);
  assert.equal(matchLocalCommand(null), null);
  assert.equal(matchLocalCommand(42), null);
});

// ------------------------------------------------------------- engine fast path

test('engine: scroll down/up is a local fast path (no model call, bridge gets dy, events/stats)', async (t) => {
  const h = harness({ platform: 'win32', noModel: true });
  t.after(() => h.cleanup());
  const done = await task(h, 'Scroll Down 300');
  assert.equal(h.modelCalls, 0);
  assert.equal(h.prepareCalls.length, 0);
  assert.equal(h.captures, 0);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].op, 'scroll');
  assert.equal(h.requests[0].params.dy, -300);
  assert.equal(done.summary, '已向下滚动');
  assert.equal(done.stats.steps, 1);
  assert.equal(done.stats.modelMs, 0);
  assert.equal(done.stats.actionCount, 1);
  assert.equal(done.stats.tokensEst, 0);
  assert.ok(done.stats.elapsedMs >= 0);
  const types = h.events.map((e) => e.type);
  assert.ok(types.includes('assistant') && types.includes('action') && types.includes('done'));
  assert.ok(h.events.some((e) => e.type === 'state' && e.state === 'acting'));
  assert.equal(h.events.filter((e) => e.type === 'state').pop().state, 'idle');
  assert.equal(h.engine.snapshot().stats.steps, 1);
  const acts = h.events.filter((e) => e.type === 'action');
  assert.equal(acts[0].action.action, 'scroll');
  assert.equal(acts[0].action.dy, -300);
  assert.equal(acts[0].action.result.ok, true);

  const done2 = await task(h, 'scroll up');
  assert.equal(h.requests[1].params.dy, 600);
  assert.equal(done2.summary, '已向上滚动');
  assert.equal(done2.stats.steps, 1);
  assert.equal(done2.stats.modelMs, 0);
  assert.equal(done2.stats.actionCount, 1);
  assert.equal(done2.stats.tokensEst, 0);
  assert.equal(h.modelCalls, 0);
});

test('engine: scroll follow-up keeps the last direction for 15s and is rejected after expiry', async (t) => {
  const realNow = Date.now;
  let fake = realNow();
  Date.now = () => fake;
  try {
    const h = harness({ platform: 'win32', noModel: true });
    t.after(() => h.cleanup());
    await task(h, 'scroll up 250');
    assert.equal(h.requests[0].params.dy, 250);
    fake += 15000; // exactly 15s: still valid
    const d1 = await task(h, '再滚一点');
    assert.equal(h.requests[1].params.dy, 200);
    assert.equal(d1.summary, '已向上滚动');
    assert.equal(d1.stats.steps, 1);
    fake += 15001; // 15s+ since the last scroll
    const err = await taskErr(h, 'sikit lagi');
    assert.ok(err.error.includes('15'));
    assert.equal(h.requests.length, 2);
    assert.equal(h.modelCalls, 0);
    assert.equal(h.prepareCalls.length, 0);
    // a fresh explicit scroll re-arms the memory; down stays down
    await task(h, 'scroll down 100');
    fake += 1000;
    const d2 = await task(h, '再滚动一点');
    assert.equal(h.requests[3].params.dy, -200);
    assert.equal(d2.summary, '已向下滚动');
    assert.equal(h.modelCalls, 0);
  } finally { Date.now = realNow; }
});

test('engine: scroll follow-up without a previous scroll fails cleanly, no model call', async (t) => {
  const h = harness({ platform: 'win32' });
  t.after(() => h.cleanup());
  const err = await taskErr(h, 'sikit lagi');
  assert.ok(err.error.includes('滚动'));
  assert.equal(h.requests.length, 0);
  assert.equal(h.modelCalls, 0);
  assert.equal(h.prepareCalls.length, 0);
  assert.equal(doneEvents(h).length, 0);
});

test('engine: type, press, click and double click reach the bridge with exact parameters', async (t) => {
  const h = harness({ platform: 'win32', noModel: true });
  t.after(() => h.cleanup());
  const dType = await task(h, 'type Hello 世界');
  assert.equal(dType.summary, '已输入');
  assert.deepEqual(h.requests, [{ op: 'type', params: { text: 'Hello 世界' } }]);
  const dPress = await task(h, 'press primary+a');
  assert.deepEqual(h.requests[1], { op: 'key', params: { keys: 'ctrl+a' } });
  assert.equal(dPress.summary, '已按键 ctrl+a');
  const dClick = await task(h, 'click');
  assert.deepEqual(h.requests.slice(2), [
    { op: 'cursor', params: {} },
    { op: 'click', params: { x: 555, y: 444, button: 'left', count: 1 } },
  ]);
  assert.equal(dClick.summary, '已点击');
  const dDbl = await task(h, '双击');
  assert.deepEqual(h.requests.slice(4), [
    { op: 'cursor', params: {} },
    { op: 'click', params: { x: 555, y: 444, button: 'left', count: 2 } },
  ]);
  assert.equal(dDbl.summary, '已双击');
  for (const d of [dType, dPress, dClick, dDbl]) {
    assert.equal(d.stats.steps, 1);
    assert.equal(d.stats.modelMs, 0);
    assert.equal(d.stats.actionCount, 1);
    assert.equal(d.stats.tokensEst, 0);
    assert.ok(d.stats.elapsedMs >= 0);
  }
  assert.equal(h.modelCalls, 0);
  assert.equal(h.events.filter((e) => e.type === 'state').pop().state, 'idle');
});

test('engine: press primary+a resolves to cmd+a on macOS', async (t) => {
  const h = harness({ platform: 'darwin', noModel: true });
  t.after(() => h.cleanup());
  const done = await task(h, 'press primary+a');
  assert.deepEqual(h.requests, [{ op: 'key', params: { keys: 'cmd+a' } }]);
  assert.equal(done.summary, '已按键 cmd+a');
});

test('engine: stop() during a local command is abort-safe (no done, no error, no model)', async (t) => {
  const h = harness({ platform: 'win32', onRequest: (op, params, api) => { if (op === 'scroll') api.engine.stop(); } });
  t.after(() => h.cleanup());
  await h.engine.command('scroll down');
  await until(() => h.requests.length === 1 && h.engine.snapshot().status === 'idle');
  await delay(30);
  assert.equal(h.modelCalls, 0);
  assert.equal(doneEvents(h).length, 0);
  assert.equal(errorEvents(h).length, 0);

  // abort while fetching the cursor must not send the click
  const h2 = harness({ platform: 'win32', onRequest: (op, params, api) => { if (op === 'cursor') api.engine.stop(); } });
  t.after(() => h2.cleanup());
  await h2.engine.command('click');
  await until(() => h2.requests.length >= 1 && h2.engine.snapshot().status === 'idle');
  await delay(30);
  assert.deepEqual(h2.requests.map((r) => r.op), ['cursor']);
  assert.equal(h2.modelCalls, 0);
  assert.equal(doneEvents(h2).length, 0);
  assert.equal(errorEvents(h2).length, 0);
});

test('engine: a failing local command emits error, never falls back to the model, and the next command still runs', async (t) => {
  const h = harness({
    platform: 'win32',
    replies: ['{"action":"done","summary":"模型不该被调用"}'],
    onRequest: (op) => {
      if (op === 'scroll') throw new Error('scroll exploded');
      if (op === 'key') return { ok: false, error: 'key denied' };
    },
  });
  t.after(() => h.cleanup());
  const err = await taskErr(h, 'scroll down');
  assert.equal(err.error, 'scroll exploded');
  assert.equal(h.modelCalls, 0);
  assert.equal(h.prepareCalls.length, 0);
  assert.equal(doneEvents(h).length, 0);
  assert.ok(err.stats && err.stats.tokensEst === 0);
  assert.equal(h.engine.snapshot().lastError, 'scroll exploded');

  const err2 = await taskErr(h, 'press ctrl+c');
  assert.equal(err2.error, 'key denied');
  assert.equal(h.modelCalls, 0);
  assert.equal(h.prepareCalls.length, 0);
  assert.equal(doneEvents(h).length, 0);
  assert.ok(h.requests.some((r) => r.op === 'key'));

  // ok:false for a command without a dedicated return value (scroll) is also an error
  const h2 = harness({ platform: 'win32', replies: ['{"action":"done","summary":"模型不该被调用"}'], onRequest: (op) => (op === 'scroll' ? { ok: false, error: 'scroll rejected' } : undefined) });
  t.after(() => h2.cleanup());
  const err3 = await taskErr(h2, 'scroll up 50');
  assert.equal(err3.error, 'scroll rejected');
  assert.equal(h2.modelCalls, 0);
  assert.equal(doneEvents(h2).length, 0);
});

// ------------------------------------------------------------------ grounding

test('matchGroundingCommand / matchWorkflowCommand: parsing and non-matches', () => {
  assert.deepEqual(matchGroundingCommand('show numbers'), { kind: 'show' });
  assert.deepEqual(matchGroundingCommand('显示编号'), { kind: 'show' });
  assert.deepEqual(matchGroundingCommand('Tunjuk Nombor'), { kind: 'show' });
  assert.deepEqual(matchGroundingCommand('click 2'), { kind: 'click', n: 2 });
  assert.deepEqual(matchGroundingCommand('点 2'), { kind: 'click', n: 2 });
  assert.deepEqual(matchGroundingCommand('klik 12'), { kind: 'click', n: 12 });
  assert.deepEqual(matchGroundingCommand('cancel numbers'), { kind: 'cancel' });
  assert.deepEqual(matchGroundingCommand('取消编号'), { kind: 'cancel' });
  assert.equal(matchGroundingCommand('点 0'), null);
  assert.equal(matchGroundingCommand('show numbers now'), null);
  assert.equal(matchGroundingCommand('scroll down'), null);
  assert.equal(matchGroundingCommand('click 2 now'), null);

  assert.deepEqual(matchWorkflowCommand('Save Workflow My Flow'), { kind: 'save', name: 'My Flow' });
  assert.deepEqual(matchWorkflowCommand('end workflow'), { kind: 'end' });
  assert.deepEqual(matchWorkflowCommand('run workflow My Flow'), { kind: 'run', name: 'My Flow' });
  assert.deepEqual(matchWorkflowCommand('list workflows'), { kind: 'list' });
  assert.deepEqual(matchWorkflowCommand('run My Flow'), { kind: 'run', name: 'My Flow' });
  assert.equal(matchWorkflowCommand('run workflow'), null);
  assert.equal(matchWorkflowCommand('save workflow'), null);
  assert.equal(matchWorkflowCommand('scroll down'), null);
  assert.equal(defaultWorkflowsPath(), path.join(os.homedir(), '.dsh', 'swoop-workflows.json'));
});

test('parseCandidates: clamps to the screenshot, drops invalid/duplicate entries, caps at 20, rejects bad JSON', () => {
  const shot = { width: 100, height: 50 };
  const raw = JSON.stringify([
    { n: 1, label: 'clamped high', x: 500, y: 999 },
    { n: 2, label: 'clamped low', x: -20, y: -3 },
    { n: 3, label: 'bad x', x: 'nope', y: 10 },
    { n: 4, label: 'hole', x: 10, y: 10 },
    { n: 4, label: 'dup', x: 11, y: 11 },
    { n: 0, label: 'zero', x: 1, y: 1 },
    { n: 5.5, label: 'float n', x: 1, y: 1 },
    null,
    { n: 6, label: 'null x', x: null, y: 2 },
    ...Array.from({ length: 30 }, (_, i) => ({ n: 100 + i, label: 'item ' + i, x: i, y: i })),
  ]);
  const out = parseCandidates('Here you go:\n' + raw + '\nDone.', shot);
  assert.equal(out.length, 20);
  assert.deepEqual(out[0], { n: 1, label: 'clamped high', x: 99, y: 49 });
  assert.deepEqual(out[1], { n: 2, label: 'clamped low', x: 0, y: 0 });
  assert.deepEqual(out[2], { n: 4, label: 'hole', x: 10, y: 10 });
  assert.equal(out.some((c) => c.label === 'dup'), false);
  assert.equal(out.some((c) => c.n === 0 || c.n === 3 || c.n === 5.5 || c.n === 6), false);
  assert.deepEqual(out[3], { n: 100, label: 'item 0', x: 0, y: 0 });
  assert.equal(out[19].n, 116);
  assert.deepEqual(parseCandidates('```json\n[{"n":7,"label":"ok","x":1.5,"y":2.5}]\n```', shot), [{ n: 7, label: 'ok', x: 1.5, y: 2.5 }]);
  assert.deepEqual(parseCandidates('{"candidates":[{"n":8,"label":"wrapped","x":1,"y":2}]}', shot), [{ n: 8, label: 'wrapped', x: 1, y: 2 }]);
  assert.deepEqual(parseCandidates('I see nothing clickable: []', shot), []);
  for (const bad of ['not json', '[{"n":1,"x":2,"y":3}', '{"n":1,"x":2,"y":3}', '', null, 42]) {
    assert.throws(() => parseCandidates(bad, shot), /编号候选/);
  }
  assert.throws(() => parseCandidates('[]', { width: 0, height: 10 }), /截图尺寸/);
});

test('grounding: show numbers calls the model once; 点 2 / click 2 / klik 1 click the mapped screen points', async (t) => {
  const h = harness({ platform: 'win32', replies: [CANDIDATES_REPLY, '{"action":"done","summary":"模型不该被调用"}'] });
  t.after(() => h.cleanup());
  const show = await task(h, '显示编号');
  assert.equal(h.modelCalls, 1);
  assert.equal(h.captures, 1);
  assert.equal(h.requests.length, 0);
  assert.equal(show.summary, '已在屏幕上标出 2 个可点击位置（说 click 编号）');
  assert.equal(show.stats.steps, 1);
  assert.equal(show.stats.actionCount, 0);
  assert.ok(show.stats.modelMs >= 0);
  assert.ok(show.stats.tokensEst > 0);
  assert.ok(h.systems[0].includes('JSON array'));
  assert.ok(h.userTexts[0].includes('"width":1400'));
  assert.deepEqual(h.engine.snapshot().candidates, [
    { n: 1, label: 'Cancel', x: 100, y: 200 },
    { n: 2, label: 'Save', x: 700, y: 466.5 },
  ]);
  assert.deepEqual(h.engine.candidates, h.engine.snapshot().candidates);

  const d1 = await task(h, '点 2');
  assert.deepEqual(h.requests, [{ op: 'click', params: { x: 1560, y: 1040, button: 'left', count: 1 } }]);
  assert.equal(d1.summary, '已点击 2');
  assert.equal(d1.stats.steps, 1);
  assert.equal(d1.stats.modelMs, 0);
  assert.equal(d1.stats.actionCount, 1);
  assert.equal(d1.stats.tokensEst, 0);

  const d2 = await task(h, 'click 2');
  assert.equal(h.requests.length, 2);
  assert.deepEqual(h.requests[1].params, { x: 1560, y: 1040, button: 'left', count: 1 });
  assert.equal(d2.summary, '已点击 2');

  const d3 = await task(h, 'klik 1');
  assert.deepEqual(h.requests[2].params, { x: 223, y: 446, button: 'left', count: 1 });
  assert.equal(d3.summary, '已点击 1');
  assert.equal(h.modelCalls, 1);
  assert.equal(h.captures, 1);
});

test('grounding: bad JSON from the model emits an error, leaves no candidates, and does not fall back', async (t) => {
  const h = harness({ platform: 'win32', replies: ['sorry, I cannot list them'] });
  t.after(() => h.cleanup());
  const err = await taskErr(h, 'show numbers');
  assert.ok(err.error.includes('编号候选'));
  assert.equal(h.modelCalls, 1);
  assert.equal(h.captures, 1);
  assert.equal(doneEvents(h).length, 0);
  assert.equal(h.engine.snapshot().candidates, null);
  assert.equal(h.requests.length, 0);
  // and the session is usable afterwards
  const err2 = await taskErr(h, '点 1');
  assert.ok(err2.error.includes('编号'));
  assert.equal(h.requests.length, 0);
  assert.equal(h.modelCalls, 1, 'neither failure falls back to the model');
});

test('grounding: click number without candidates or with an unknown number errors, no bridge call', async (t) => {
  const h = harness({ platform: 'win32', replies: [CANDIDATES_REPLY] });
  t.after(() => h.cleanup());
  const e1 = await taskErr(h, 'click 2');
  assert.ok(e1.error.includes('编号'));
  await task(h, 'show numbers');
  assert.equal(h.requests.length, 0);
  const e2 = await taskErr(h, '点 9');
  assert.ok(e2.error.includes('9') || e2.error.includes('编号'));
  assert.equal(h.requests.length, 0);
  assert.equal(h.modelCalls, 1);
  assert.equal(doneEvents(h).length, 1);
});

test('grounding: numbered candidates are valid for 60s, then expire; cancel clears them', async (t) => {
  const realNow = Date.now;
  let fake = realNow();
  Date.now = () => fake;
  try {
    const h = harness({ platform: 'win32', replies: [CANDIDATES_REPLY] });
    t.after(() => h.cleanup());
    await task(h, 'show numbers');
    fake += 60000; // exactly 60s: still valid
    const ok = await task(h, 'click 2');
    assert.equal(ok.summary, '已点击 2');
    assert.equal(h.requests.length, 1);
    fake += 60001; // 60s+ since show numbers
    const err = await taskErr(h, '点 2');
    assert.ok(err.error.includes('过期'));
    assert.equal(h.requests.length, 1);
    assert.equal(h.modelCalls, 1);
    assert.equal(h.engine.snapshot().candidates, null);

    fake += 1000;
    const show2 = await task(h, 'tunjuk nombor');
    assert.equal(h.modelCalls, 2);
    assert.equal(show2.summary, '已在屏幕上标出 2 个可点击位置（说 click 编号）');
    fake += 1000;
    const cancel = await task(h, '取消编号');
    assert.equal(cancel.summary, '已取消编号');
    assert.equal(h.engine.snapshot().candidates, null);
    assert.equal(h.engine.candidates, null);
    fake += 1000;
    const err2 = await taskErr(h, 'click 1');
    assert.ok(err2.error.includes('编号'));
    assert.equal(h.requests.length, 1);
    assert.equal(h.modelCalls, 2);
  } finally { Date.now = realNow; }
});

// ------------------------------------------------------------------ workflows

test('workflows: save → record local commands → end → run workflow / run <name> replays in order', async (t) => {
  const h = harness({ platform: 'win32', noModel: true });
  t.after(() => h.cleanup());
  const save = await task(h, 'save workflow demo');
  assert.ok(save.summary.includes('demo'));
  assert.equal(h.requests.length, 0);
  await task(h, 'scroll down 200');
  await task(h, 'type Hello');
  await task(h, 'press primary+a');
  await task(h, 'click');
  await task(h, 'double click');
  await task(h, '再滚一点');
  const end = await task(h, 'end workflow');
  assert.ok(end.summary.includes('demo'));
  assert.equal(h.modelCalls, 0);
  const saved = JSON.parse(readFileSync(h.workflowsPath, 'utf8'));
  assert.deepEqual(saved.demo, [
    { kind: 'scroll', direction: 'down', amount: 200, dy: -200 },
    { kind: 'type', text: 'Hello' },
    { kind: 'press', keys: 'ctrl+a' },
    { kind: 'click' },
    { kind: 'double-click' },
    { kind: 'scroll', direction: 'down', amount: 200, dy: -200 },
  ]);
  // end really stopped recording
  await task(h, 'type not recorded');
  assert.equal(JSON.parse(readFileSync(h.workflowsPath, 'utf8')).demo.length, 6);

  h.requests.length = 0;
  const replay = await task(h, 'run workflow demo');
  assert.equal(replay.summary, '已重放 6 步');
  assert.equal(replay.stats.steps, 1);
  assert.equal(replay.stats.modelMs, 0);
  assert.equal(replay.stats.actionCount, 6);
  assert.equal(replay.stats.tokensEst, 0);
  assert.deepEqual(h.requests.map((r) => r.op), ['scroll', 'type', 'key', 'cursor', 'click', 'cursor', 'click', 'scroll']);
  assert.equal(h.requests[0].params.dy, -200);
  assert.equal(h.requests[1].params.text, 'Hello');
  assert.equal(h.requests[2].params.keys, 'ctrl+a');
  assert.deepEqual(h.requests[4].params, { x: 555, y: 444, button: 'left', count: 1 });
  assert.deepEqual(h.requests[6].params, { x: 555, y: 444, button: 'left', count: 2 });
  assert.equal(h.requests[7].params.dy, -200);
  assert.equal(h.modelCalls, 0);

  h.requests.length = 0;
  const replay2 = await task(h, 'run demo');
  assert.equal(replay2.summary, '已重放 6 步');
  assert.deepEqual(h.requests.map((r) => r.op), ['scroll', 'type', 'key', 'cursor', 'click', 'cursor', 'click', 'scroll']);
  assert.equal(h.modelCalls, 0);
});

test('workflows: overwrite, re-save resets the buffer, list, unknown names and a corrupted store', async (t) => {
  const h = harness({ platform: 'win32', noModel: true });
  t.after(() => h.cleanup());
  // corrupt store degrades to {} and can be overwritten by a new save
  writeFileSync(h.workflowsPath, '{not json', 'utf8');
  assert.deepEqual(readWorkflows(h.workflowsPath), {});
  const emptyList = await task(h, 'list workflows');
  assert.equal(emptyList.summary, '暂无已保存的工作流');
  const missing = await taskErr(h, 'run workflow ghost');
  assert.ok(missing.error.includes('ghost'));
  assert.equal(h.modelCalls, 0);

  await task(h, 'save workflow a');
  await task(h, 'scroll down 10');
  await task(h, 'end workflow');
  await task(h, 'save workflow b');
  await task(h, 'type hi');
  await task(h, 'end workflow');
  const list = await task(h, 'list workflows');
  assert.equal(list.summary, '已保存的工作流：a、b');

  // save over an existing name
  await task(h, 'save workflow a');
  await task(h, 'press ctrl+s');
  await task(h, 'end workflow');
  let saved = JSON.parse(readFileSync(h.workflowsPath, 'utf8'));
  assert.deepEqual(saved.a, [{ kind: 'press', keys: 'ctrl+s' }]);
  assert.deepEqual(saved.b, [{ kind: 'type', text: 'hi' }]);

  // save again mid-recording resets the in-progress buffer
  await task(h, 'save workflow c');
  await task(h, 'type first');
  await task(h, 'save workflow c');
  await task(h, 'type second');
  await task(h, 'end workflow');
  saved = JSON.parse(readFileSync(h.workflowsPath, 'utf8'));
  assert.deepEqual(saved.c, [{ kind: 'type', text: 'second' }]);

  // no temp files left behind by the atomic write
  const leftovers = readdirSync(path.dirname(h.workflowsPath)).filter((f) => f.includes('.tmp'));
  assert.deepEqual(leftovers, []);

  // running an overwritten workflow replays only its single new step
  h.requests.length = 0;
  const replay = await task(h, 'run a');
  assert.equal(replay.summary, '已重放 1 步');
  assert.deepEqual(h.requests, [{ op: 'key', params: { keys: 'ctrl+s' } }]);
  assert.equal(h.modelCalls, 0);

  // end with no active recording errors cleanly
  const e = await taskErr(h, 'end workflow');
  assert.ok(e.error.includes('录制'));
  assert.equal(h.modelCalls, 0);
});

test('workflows: replay aborts mid-way without done/error', async (t) => {
  const h = harness({
    platform: 'win32',
    noModel: true,
    onRequest: (op, params, api) => { if (op === 'scroll') api.engine.stop(); },
  });
  t.after(() => h.cleanup());
  // the harness stops on the first scroll; put the two-step workflow on disk by hand
  writeFileSync(h.workflowsPath, JSON.stringify({ ab: [{ kind: 'scroll', dy: -50 }, { kind: 'type', text: 'never' }] }), 'utf8');
  h.requests.length = 0;
  const beforeDone = doneEvents(h).length;
  const beforeErr = errorEvents(h).length;
  await h.engine.command('run ab');
  await until(() => h.requests.length === 1 && h.engine.snapshot().status === 'idle');
  await delay(30);
  assert.deepEqual(h.requests.map((r) => r.op), ['scroll']);
  assert.equal(doneEvents(h).length, beforeDone);
  assert.equal(errorEvents(h).length, beforeErr);
  assert.equal(h.modelCalls, 0);
});
