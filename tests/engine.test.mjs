import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { extractJson, normalizeActions, mapPoint, createEngine } from '../host/engine.js';

// ---------------------------------------------------------------- extractJson

test('extractJson: single JSON object', () => {
  assert.deepEqual(extractJson('{"action":"click","x":10,"y":20}'), { action: 'click', x: 10, y: 20 });
});

test('extractJson: prose before and after the object', () => {
  const text = 'Sure! Here is the next step:\n{"action":"key","keys":"ctrl+l"}\nThanks.';
  assert.deepEqual(extractJson(text), { action: 'key', keys: 'ctrl+l' });
});

test('extractJson: two objects -> the first one wins', () => {
  const text = '{"action":"click","x":1,"y":2} {"action":"type","text":"hi"}';
  assert.deepEqual(extractJson(text), { action: 'click', x: 1, y: 2 });
});

test('extractJson: braces and escaped quotes inside strings do not end the object early', () => {
  const text = '{"action":"type","text":"a } b { \\"quoted\\""} trailing';
  assert.deepEqual(extractJson(text), { action: 'type', text: 'a } b { "quoted"' });
});

test('extractJson: actions wrapper is parsed whole', () => {
  const text = '{"plan":"click then type","actions":[{"action":"click","x":1,"y":2},{"action":"type","text":"hi"}]}';
  assert.deepEqual(extractJson(text), {
    plan: 'click then type',
    actions: [{ action: 'click', x: 1, y: 2 }, { action: 'type', text: 'hi' }],
  });
});

test('extractJson: top-level array format', () => {
  const text = '[{"action":"click","x":1,"y":2},{"action":"done","summary":"ok"}]';
  assert.deepEqual(extractJson(text), [{ action: 'click', x: 1, y: 2 }, { action: 'done', summary: 'ok' }]);
  assert.deepEqual(extractJson('  [{"a":1},{"a":2}]  '), [{ a: 1 }, { a: 2 }]);
});

test('extractJson: bracketed prose before an object falls back to the object', () => {
  assert.deepEqual(extractJson('Use the [main] menu: {"action":"click","x":5,"y":6}'), { action: 'click', x: 5, y: 6 });
});

test('extractJson: fenced json block', () => {
  assert.deepEqual(extractJson('```json\n{"action":"done","summary":"done"}\n```'), { action: 'done', summary: 'done' });
});

test('extractJson: rejects non-JSON and non-strings', () => {
  assert.equal(extractJson('no json here'), null);
  assert.equal(extractJson('{broken'), null);
  assert.equal(extractJson(''), null);
  assert.equal(extractJson(null), null);
  assert.equal(extractJson(undefined), null);
  assert.equal(extractJson({ action: 'click' }), null);
});

// ------------------------------------------------------------ normalizeActions

test('normalizeActions: single action object stays backwards compatible', () => {
  const reply = { say: 'hi', action: 'click', x: 1, y: 2 };
  assert.deepEqual(normalizeActions(reply), [{ say: 'hi', action: 'click', x: 1, y: 2 }]);
});

test('normalizeActions: {"actions":[...]} keeps order and drops wrapper fields like plan', () => {
  const out = normalizeActions({
    plan: 'click then type',
    actions: [{ action: 'click', x: 1, y: 2 }, { action: 'type', text: 'hi' }, { action: 'done', summary: 'ok' }],
  });
  assert.deepEqual(out, [
    { action: 'click', x: 1, y: 2 },
    { action: 'type', text: 'hi' },
    { action: 'done', summary: 'ok' },
  ]);
});

test('normalizeActions: top-level array of actions', () => {
  assert.deepEqual(normalizeActions([{ action: 'hover', x: 1, y: 2 }]), [{ action: 'hover', x: 1, y: 2 }]);
});

test('normalizeActions: wrapper say is inherited by items without say, without mutating input', () => {
  const first = { action: 'done', summary: 'ok' };
  const second = { action: 'ask', question: 'q', say: 'own' };
  const out = normalizeActions({ say: 'hello', actions: [first, second] });
  assert.deepEqual(out, [
    { action: 'done', summary: 'ok', say: 'hello' },
    { action: 'ask', question: 'q', say: 'own' },
  ]);
  assert.equal('say' in first, false);
});

test('normalizeActions: invalid replies are rejected', () => {
  const bad = [
    null, undefined, 'click', 42, {},
    { action: '' }, { action: '   ' }, { action: 123 },
    { action: '[object]' , actions: undefined },
    { actions: [] }, { actions: 'click' }, { actions: {} }, { actions: null },
    { actions: [null] }, { actions: ['click'] }, { actions: [{ action: 'click' }, { x: 1 }] },
    { actions: [{ action: 'click' }, 'click'] }, { actions: [{ action: '' }] },
    { action: 'click', actions: [] },
    [],
  ];
  for (const reply of bad) {
    assert.equal(normalizeActions(reply), null, 'should reject: ' + JSON.stringify(reply));
  }
});

// -------------------------------------------------------------------- mapPoint

const desktops = {
  hidpi: { width: 1400, height: 933, screenWidth: 3120, screenHeight: 2080 },
  identity: { width: 1400, height: 933, screenWidth: 1400, screenHeight: 933 },
  down: { width: 1400, height: 933, screenWidth: 700, screenHeight: 466 },
  fullhd: { width: 1100, height: 733, screenWidth: 1920, screenHeight: 1080 },
};

test('mapPoint: corners and mid-points on 1400x933 -> 3120x2080', () => {
  assert.deepEqual(mapPoint(0, 0, desktops.hidpi), { x: 0, y: 0 });
  assert.deepEqual(mapPoint(1399, 932, desktops.hidpi), { x: 3118, y: 2078 });
  assert.deepEqual(mapPoint(1400, 933, desktops.hidpi), { x: 3120, y: 2080 });
  assert.deepEqual(mapPoint(700, 466.5, desktops.hidpi), { x: 1560, y: 1040 });
  assert.deepEqual(mapPoint(123, 45, desktops.hidpi), { x: 274, y: 100 });
  assert.deepEqual(mapPoint(350, 233, desktops.hidpi), { x: 780, y: 519 });
});

test('mapPoint: identity, downscale and 1920x1080 rounding', () => {
  assert.deepEqual(mapPoint(699, 466, desktops.identity), { x: 699, y: 466 });
  assert.deepEqual(mapPoint(1, 1, desktops.down), { x: 1, y: 0 });
  assert.deepEqual(mapPoint(1399, 932, desktops.down), { x: 700, y: 466 });
  assert.deepEqual(mapPoint(2, 2, desktops.down), { x: 1, y: 1 });
  assert.deepEqual(mapPoint(0, 0, desktops.fullhd), { x: 0, y: 0 });
  assert.deepEqual(mapPoint(550, 366.5, desktops.fullhd), { x: 960, y: 540 });
  assert.deepEqual(mapPoint(1099, 732, desktops.fullhd), { x: 1918, y: 1079 });
});

// ------------------------------------------------------------- engine runtime

function harness(opts = {}) {
  const events = [];
  const requests = [];
  const requestTimes = [];
  const prepareCalls = [];
  const systems = [];
  const callTimes = [];
  const captureParams = [];
  const foregroundCalls = [];
  let replyIndex = 0;
  let captureN = 0;
  const replies = opts.replies || ['{"action":"done","summary":"ok"}'];
  const frames = opts.frames || (() => 'A');
  const api = { engine: null };
  const ctx = {
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'm', reasoningEffort: 'low' }) };
      if (name === 'attachments') return { saveImage: async (x) => ({ id: 'img', ...x }) };
      if (name === 'llm') {
        return {
          resolveModelInfo: async () => ({ inputModalities: opts.modalities || ['text', 'image'], context: { contextWindow: 8192 } }),
          prepareCall: async (params) => {
            if (opts.prepareCall) await opts.prepareCall(params, api);
            return {
              config: { ...params },
              stream: async function* (options) {
                prepareCalls.push(params);
                systems.push(options.system);
                callTimes.push(Date.now());
                const r = replies[Math.min(replyIndex++, replies.length - 1)];
                const text = typeof r === 'function' ? await r(options, api) : r;
                await delay(0);
                options.signal?.throwIfAborted();
                yield { type: 'text-delta', text };
                yield { type: 'finish', reason: 'stop' };
              },
            };
          },
        };
      }
      return undefined;
    },
  };
  const bridge = {
    proc: { fake: true },
    capture: async (params = {}) => {
      captureParams.push(params);
      captureN++;
      const { grid } = params;
      const tag = typeof frames === 'function' ? frames(captureN, grid) : 'A';
      return { data: Buffer.from('frame:' + tag), width: 1400, height: 933, screenWidth: 3120, screenHeight: 2080, mime: 'image/jpeg' };
    },
    request: async (op, params) => {
      if (op === 'foreground') {
        foregroundCalls.push(params);
        const fg = opts.foreground;
        if (typeof fg === 'function') return fg(api);
        if (fg === 'throw') throw new Error('bridge unsupported: foreground');
        return fg === undefined ? { ok: false } : fg;
      }
      requests.push({ op, params });
      requestTimes.push(Date.now());
      if (opts.onRequest) await opts.onRequest(op, params, api);
      return { ok: true };
    },
  };
  // Default to an empty settings object so the constants/defaults are deterministic even after host/settings.js lands.
  const engine = createEngine({ ctx, bridge, log: () => {}, settings: opts.settings || (() => ({})) });
  api.engine = engine;
  if (opts.platform) engine.setInfo({ platform: opts.platform });
  engine.subscribe((ev) => events.push(ev));
  return {
    engine, api, events, requests, requestTimes, prepareCalls, systems, callTimes, captureParams, foregroundCalls,
    get captures() { return captureN; },
    get modelCalls() { return replyIndex; },
  };
}

async function until(pred, ms = 8000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error('timed out waiting for condition');
    await delay(10);
  }
}

const isDone = (h) => h.events.some((e) => e.type === 'done') && h.engine.snapshot().status === 'idle';

test('runtime: one batch reply runs actions in order, emits each result, and speaks only done.summary', async () => {
  const h = harness({
    replies: ['{"plan":"click then type","actions":[{"action":"click","x":123,"y":45},{"action":"type","text":"hello"},{"action":"done","summary":"已输入 hello"}]}'],
    frames: (n) => ['A', 'B', 'C'][n - 1] || 'C',
  });
  await h.engine.command('测试批量');
  await until(() => isDone(h));
  assert.equal(h.modelCalls, 1);
  assert.equal(h.prepareCalls[0].maxTokens, 140);
  assert.deepEqual(h.requests, [
    { op: 'click', params: { x: 274, y: 100, button: 'left', count: 1 } },
    { op: 'type', params: { text: 'hello' } },
  ]);
  const actions = h.events.filter((e) => e.type === 'action');
  assert.deepEqual(actions.map((e) => [e.action.action, e.action.result.ok]), [['click', true], ['type', true]]);
  const done = h.events.filter((e) => e.type === 'done');
  assert.equal(done.length, 1);
  assert.equal(done[0].summary, '已输入 hello');
  // plan is never read aloud: no assistant/say event carries it
  assert.equal(h.events.some((e) => e.type === 'assistant' && String(e.say).includes('click then type')), false);
  assert.ok(h.systems[0].includes('"actions"'));
  assert.ok(h.systems[0].includes('"plan"'));
  assert.ok(h.systems[0].includes('"action":"paste"'));
  assert.ok(h.systems[0].includes('"action":"drag"'));
  assert.ok(h.systems[0].includes('"action":"hover"'));
});

test('runtime: confirm inside a batch pauses; accepting runs the rest of the batch', async () => {
  const h = harness({
    replies: ['{"actions":[{"action":"click","x":10,"y":20,"confirm":"send it"},{"action":"type","text":"after"},{"action":"done","summary":"sent"}]}'],
    frames: (n) => ['A', 'B', 'C'][n - 1] || 'C',
  });
  await h.engine.command('确认测试');
  await until(() => h.events.some((e) => e.type === 'confirm-request'));
  assert.equal(h.requests.length, 0);
  assert.equal(h.engine.resolveConfirm(true), true);
  await until(() => isDone(h));
  assert.deepEqual(h.requests.map((r) => r.op), ['click', 'type']);
  assert.equal(h.events.find((e) => e.type === 'done').summary, 'sent');
});

test('runtime: declining confirm skips the rest of the batch and lets the model choose the next step', async () => {
  const h = harness({
    replies: [
      '{"actions":[{"action":"click","x":10,"y":20,"confirm":"send it"},{"action":"type","text":"after"}]}',
      '{"action":"done","summary":"cancelled"}',
    ],
    frames: (n) => (n === 1 ? 'A' : 'B'),
  });
  await h.engine.command('拒绝测试');
  await until(() => h.events.some((e) => e.type === 'confirm-request'));
  assert.equal(h.engine.resolveConfirm(false), true);
  await until(() => isDone(h));
  assert.equal(h.requests.length, 0);
  assert.equal(h.events.filter((e) => e.type === 'declined').length, 1);
  assert.equal(h.modelCalls, 2);
  assert.equal(h.events.find((e) => e.type === 'done').summary, 'cancelled');
});

test('runtime: done in the middle of a batch stops the remaining actions', async () => {
  const h = harness({
    replies: ['{"actions":[{"action":"type","text":"x"},{"action":"done","summary":"early"},{"action":"type","text":"never"}]}'],
    frames: (n) => ['A', 'B', 'C'][n - 1] || 'C',
  });
  await h.engine.command('提前结束');
  await until(() => isDone(h));
  assert.deepEqual(h.requests.map((r) => r.op), ['type']);
  assert.equal(h.requests[0].params.text, 'x');
  assert.equal(h.events.find((e) => e.type === 'done').summary, 'early');
});

test('runtime: drag / paste / hover pass through to bridge.request with mapped coordinates', async () => {
  const h = harness({
    replies: ['{"actions":[{"action":"hover","x":123,"y":45},{"action":"drag","x1":123,"y1":45,"x2":700,"y2":466.5,"duration":500},{"action":"paste","text":"你好 world"},{"action":"done","summary":"ok"}]}'],
    frames: (n) => ['A', 'B', 'C'][n - 1] || 'C',
  });
  await h.engine.command('新动作');
  await until(() => isDone(h));
  assert.deepEqual(h.requests, [
    { op: 'hover', params: { x: 274, y: 100 } },
    { op: 'drag', params: { x1: 274, y1: 100, x2: 1560, y2: 1040, duration: 500 } },
    { op: 'paste', params: { text: '你好 world' } },
  ]);
  assert.equal(h.events.find((e) => e.type === 'done').summary, 'ok');
});

test('runtime: bad drag/paste parameters return ok:false results without aborting the batch', async () => {
  const h = harness({
    replies: ['{"actions":[{"action":"drag","x1":1,"y1":2,"x2":3},{"action":"paste"},{"action":"hover","x":10,"y":20},{"action":"done","summary":"ok"}]}'],
    frames: (n) => ['A', 'B', 'C'][n - 1] || 'C',
  });
  await h.engine.command('坏参数');
  await until(() => isDone(h));
  assert.deepEqual(h.requests, [{ op: 'hover', params: { x: 22, y: 45 } }]);
  const actions = h.events.filter((e) => e.type === 'action');
  assert.deepEqual(actions.map((e) => [e.action.action, e.action.result.ok]), [['drag', false], ['paste', false], ['hover', true]]);
  assert.equal(actions[0].action.result.error, 'drag needs x1, y1, x2, y2');
  assert.equal(actions[1].action.result.error, 'paste needs text');
  assert.equal(h.events.find((e) => e.type === 'done').summary, 'ok');
});

test('runtime: after click it polls until the frame changes and then calls the model on the new frame', async () => {
  const h = harness({
    replies: ['{"action":"click","x":1,"y":1}', '{"action":"done","summary":"ok"}'],
    frames: (n) => (n <= 2 ? 'A' : 'B'),
  });
  await h.engine.command('稳定轮询');
  await until(() => isDone(h));
  assert.deepEqual(h.requests, [{ op: 'click', params: { x: 2, y: 2, button: 'left', count: 1 } }]);
  assert.equal(h.captures, 4); // step1 + poll(same) + poll(changed) + step2
  const pollMs = h.callTimes[1] - h.requestTimes[0];
  assert.ok(pollMs >= 180, 'expected at least two ~120ms polls, got ' + pollMs + 'ms');
  assert.ok(pollMs < 900, 'expected the poll to stop on change before the 900ms cap, got ' + pollMs + 'ms');
  assert.equal(h.systems[1].includes('screenshot has not changed'), false);
  assert.ok(h.systems[1].includes('Step 2/24'));
});

test('runtime: no change after an action -> poll capped ~900ms, 2 extra ~200ms re-captures, then model is still called with unchanged note', async () => {
  const h = harness({
    replies: ['{"action":"key","keys":"enter"}', '{"action":"done","summary":"ok"}'],
    frames: () => 'A',
  });
  await h.engine.command('画面不变');
  await until(() => isDone(h));
  assert.deepEqual(h.requests, [{ op: 'key', params: { keys: 'enter' } }]);
  const waitMs = h.callTimes[1] - h.requestTimes[0];
  assert.ok(waitMs >= 1250, 'expected ~900ms settle + 2x200ms re-capture, got ' + waitMs + 'ms');
  assert.ok(waitMs < 2600, 'expected bounded wait, got ' + waitMs + 'ms');
  assert.ok(h.captures >= 10 && h.captures <= 13, 'unexpected capture count ' + h.captures);
  assert.ok(h.systems[1].includes('screenshot has not changed'), 'note should carry the unchanged warning');
});

test('runtime: stop() during the settle poll aborts promptly without another model call', async () => {
  const h = harness({
    replies: ['{"action":"key","keys":"enter"}', '{"action":"done","summary":"should not happen"}'],
    frames: () => 'A',
  });
  await h.engine.command('中止轮询');
  await until(() => h.requestTimes.length === 1);
  const tStop = Date.now();
  h.engine.stop();
  await until(() => h.engine.snapshot().status === 'idle');
  assert.ok(Date.now() - tStop < 500, 'stop should not wait out the poll');
  assert.equal(h.modelCalls, 1);
  assert.equal(h.events.some((e) => e.type === 'done'), false);
});

test('runtime: invalid reply (empty actions array) is reported and retried on the next step', async () => {
  const h = harness({
    replies: ['{"actions":[]}', '{"action":"done","summary":"ok"}'],
    frames: (n) => (n === 1 ? 'A' : 'B'),
  });
  await h.engine.command('空数组');
  await until(() => isDone(h));
  const invalid = h.events.filter((e) => e.type === 'action' && e.action.action === 'invalid');
  assert.equal(invalid.length, 1);
  assert.equal(invalid[0].action.raw, '{"actions":[]}');
  assert.equal(h.modelCalls, 2);
  assert.deepEqual(h.requests, []);
  assert.equal(h.events.find((e) => e.type === 'done').summary, 'ok');
});

test('runtime: repeating the same action still stops the task on the fourth identical reply (existing brake)', async () => {
  const h = harness({
    replies: ['{"action":"move","x":5,"y":6}'],
    frames: (n) => 'F' + n,
  });
  await h.engine.command('重复动作');
  await until(() => h.events.some((e) => e.type === 'error') && h.engine.snapshot().status === 'idle');
  // unchanged from the original code: the first reply sets the baseline (sameAct=0), then 1, 2, 3 -> stop before the 4th execute
  assert.equal(h.requests.length, 3);
  assert.equal(h.modelCalls, 4);
  assert.ok(h.events.find((e) => e.type === 'error').error.includes('同一个动作重复了 3 次'));
});

test('runtime: four unchanged steps still stop the task via the unchanged brake', async () => {
  const h = harness({
    replies: ['{"action":"move","x":1,"y":1}', '{"action":"move","x":2,"y":2}', '{"action":"move","x":3,"y":3}', '{"action":"move","x":4,"y":4}', '{"action":"done","summary":"never"}'],
    frames: () => 'A',
  });
  await h.engine.command('不变刹车');
  await until(() => h.events.some((e) => e.type === 'error') && h.engine.snapshot().status === 'idle');
  assert.equal(h.modelCalls, 4);
  assert.equal(h.requests.length, 4);
  assert.ok(h.events.find((e) => e.type === 'error').error.includes('画面连续 4 步没有变化'));
});

test('runtime: vision capability is still validated before any model call', async () => {
  const h = harness({ replies: ['{"action":"done","summary":"ok"}'], modalities: ['text'] });
  const r = await h.engine.command('视觉校验');
  assert.equal(r.accepted, true);
  await until(() => h.engine.snapshot().status === 'error');
  assert.equal(h.systems.length, 0);
  assert.ok(h.engine.snapshot().lastError.includes('不支持图片'));
});

test('runtime: a new instruction aborts the running task and the pending one runs next', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const h = harness({
    replies: [
      async () => { await gate; return '{"action":"done","summary":"first"}'; },
      '{"action":"done","summary":"second"}',
    ],
    frames: (n) => 'F' + n,
  });
  await h.engine.command('第一个任务');
  await until(() => h.modelCalls === 1);
  const r = await h.engine.command('第二个任务');
  assert.equal(r.interrupted, true);
  release();
  await until(() => h.events.some((e) => e.type === 'done' && e.summary === 'second') && h.engine.snapshot().status === 'idle');
  assert.equal(h.events.some((e) => e.type === 'done' && e.summary === 'first'), false);
  assert.equal(h.engine.snapshot().task, '第二个任务');
});

// ------------------------------------------------------- settings / smart loop

test('smart: settings are re-read per call/step — maxTokens, reasoningEffort, capture options and prompt limit', async () => {
  const live = {};
  const h = harness({
    settings: () => live,
    replies: [
      () => { live.maxTokensPerStep = 77; live.reasoningEffort = 'high'; return '{"action":"click","x":10,"y":20}'; },
      '{"action":"done","summary":"ok"}',
    ],
    frames: (n) => 'F' + n,
  });
  await h.engine.command('热更新');
  await until(() => isDone(h));
  assert.equal(h.prepareCalls.length, 2);
  assert.equal(h.prepareCalls[0].maxTokens, 140);
  assert.equal(h.prepareCalls[0].reasoningEffort, 'low');
  assert.equal(h.prepareCalls[1].maxTokens, 77);
  assert.equal(h.prepareCalls[1].reasoningEffort, 'high');
  assert.deepEqual(h.captureParams[0], { maxWidth: 1100, quality: 60, grid: true });
  assert.ok(h.systems[0].includes('Step 1/24.'));
  assert.ok(h.systems[1].includes('Step 2/24.'));

  const h2 = harness({
    settings: () => ({ maxTokensPerStep: 200, screenshotWidth: 900, screenshotQuality: 45, gridOverlay: false, maxSteps: 7 }),
    replies: ['{"action":"done","summary":"ok"}'],
  });
  await h2.engine.command('显式设置');
  await until(() => isDone(h2));
  assert.equal(h2.prepareCalls[0].maxTokens, 200);
  assert.deepEqual(h2.captureParams[0], { maxWidth: 900, quality: 45, grid: false });
  assert.ok(h2.systems[0].includes('Step 1/7.'));
});

test('smart: missing, invalid or throwing settings fall back to defaults without breaking the task', async () => {
  const bad = {
    maxTokensPerStep: -5, maxSteps: 'many', taskTimeoutSec: 0, screenshotWidth: NaN, screenshotQuality: 500,
    gridOverlay: 'yes', noChangeStopSteps: 0, sameActionStopCount: null, confirmMode: 'bogus',
    reasoningEffort: 'turbo', modelMode: 'custom', provider: '', model: '',
  };
  const h = harness({
    settings: () => bad,
    replies: ['{"action":"click","x":10,"y":20}', '{"action":"done","summary":"ok"}'],
    frames: (n) => 'F' + n,
  });
  await h.engine.command('非法设置');
  await until(() => isDone(h));
  assert.equal(h.prepareCalls[0].maxTokens, 140);
  assert.equal(h.prepareCalls[0].reasoningEffort, 'low');
  assert.equal(h.prepareCalls[0].provider, 'p');
  assert.deepEqual(h.captureParams[0], { maxWidth: 1100, quality: 60, grid: true });
  assert.ok(h.systems[0].includes('Step 1/24.'));
  assert.equal(h.events.some((e) => e.type === 'confirm-request'), false);

  const h2 = harness({
    settings: () => { throw new Error('settings broken'); },
    replies: ['{"action":"done","summary":"ok"}'],
  });
  await h2.engine.command('设置抛错');
  await until(() => isDone(h2));
  assert.equal(h2.prepareCalls[0].maxTokens, 140);
  assert.equal(h2.events.find((e) => e.type === 'done').summary, 'ok');
});

test('smart: custom modelMode overrides provider/model and passes reasoningEffort', async () => {
  const h = harness({
    settings: () => ({ modelMode: 'custom', provider: 'q', model: 'n', reasoningEffort: 'medium' }),
    replies: ['{"action":"done","summary":"ok"}'],
  });
  await h.engine.command('指定模型');
  await until(() => isDone(h));
  assert.deepEqual(h.engine.modelSelection(), { provider: 'q', model: 'n', reasoningEffort: 'medium' });
  assert.equal(h.prepareCalls[0].provider, 'q');
  assert.equal(h.prepareCalls[0].model, 'n');
  assert.equal(h.prepareCalls[0].reasoningEffort, 'medium');
  assert.equal(h.prepareCalls[0].maxTokens, 140);
  assert.equal(h.engine.snapshot().model, 'q/n');

  const h2 = harness({
    settings: () => ({ modelMode: 'custom', provider: '  ', model: 'n' }),
    replies: ['{"action":"done","summary":"ok"}'],
  });
  await h2.engine.command('不完整自定义');
  await until(() => isDone(h2));
  assert.deepEqual(h2.engine.modelSelection(), { provider: 'p', model: 'm', reasoningEffort: 'low' });
  assert.equal(h2.prepareCalls[0].provider, 'p');

  const h3 = harness({
    settings: () => ({ modelMode: 'custom', provider: 'q', model: 'n', reasoningEffort: 'ultra' }),
    replies: ['{"action":"done","summary":"ok"}'],
  });
  await h3.engine.command('非法思考强度');
  await until(() => isDone(h3));
  assert.equal(h3.prepareCalls[0].reasoningEffort, 'low'); // falls back to the agent default model's original effort
});

test('smart: reasoningEffort from settings (low/medium/high) is forwarded to prepareCall', async () => {
  const h = harness({ settings: () => ({ reasoningEffort: 'high' }), replies: ['{"action":"done","summary":"ok"}'] });
  await h.engine.command('思考强度');
  await until(() => isDone(h));
  assert.equal(h.prepareCalls[0].provider, 'p');
  assert.equal(h.prepareCalls[0].model, 'm');
  assert.equal(h.prepareCalls[0].reasoningEffort, 'high');

  const h2 = harness({ settings: () => ({ reasoningEffort: 'turbo' }), replies: ['{"action":"done","summary":"ok"}'] });
  await h2.engine.command('无效强度');
  await until(() => isDone(h2));
  assert.equal(h2.prepareCalls[0].reasoningEffort, 'low');
});

test('smart: confirmMode all gates every action except done/ask/wait and auto-generates confirm text', async () => {
  const h = harness({
    settings: () => ({ confirmMode: 'all' }),
    replies: [
      '{"actions":[{"action":"hover","x":10,"y":20},{"action":"click","x":10,"y":20,"confirm":"send it"},{"action":"type","text":"hi"},{"action":"ask","question":"done?"}]}',
      '{"actions":[{"action":"wait","ms":10},{"action":"done","summary":"ok"}]}',
    ],
    frames: (n) => 'F' + n,
  });
  await h.engine.command('全部确认');
  await until(() => h.events.filter((e) => e.type === 'confirm-request').length === 1);
  assert.equal(h.events.filter((e) => e.type === 'confirm-request')[0].confirm, '执行 hover');
  assert.equal(h.events.filter((e) => e.type === 'confirm-request')[0].action.action, 'hover');
  assert.equal(h.requests.length, 0);
  assert.equal(h.engine.resolveConfirm(true), true);
  await until(() => h.events.filter((e) => e.type === 'confirm-request').length === 2);
  assert.equal(h.events.filter((e) => e.type === 'confirm-request')[1].confirm, 'send it');
  assert.deepEqual(h.requests.map((r) => r.op), ['hover']);
  assert.equal(h.engine.resolveConfirm(true), true);
  await until(() => h.events.filter((e) => e.type === 'confirm-request').length === 3);
  assert.equal(h.events.filter((e) => e.type === 'confirm-request')[2].confirm, '执行 type');
  assert.equal(h.engine.resolveConfirm(true), true);
  await until(() => h.events.some((e) => e.type === 'ask') && h.engine.snapshot().status === 'idle');
  assert.deepEqual(h.requests.map((r) => r.op), ['hover', 'click', 'type']);
  assert.equal(h.events.filter((e) => e.type === 'confirm-request').length, 3); // ask was not gated

  await h.engine.command('等待与完成不确认');
  await until(() => h.events.some((e) => e.type === 'done') && h.engine.snapshot().status === 'idle');
  assert.equal(h.events.filter((e) => e.type === 'confirm-request').length, 3); // wait and done were not gated
  assert.equal(h.events.find((e) => e.type === 'done').summary, 'ok');
});

test('smart: confirmMode never ignores model confirm; invalid confirmMode falls back to risky', async () => {
  const h = harness({
    settings: () => ({ confirmMode: 'never' }),
    replies: ['{"actions":[{"action":"click","x":10,"y":20,"confirm":"send it"},{"action":"done","summary":"ok"}]}'],
    frames: (n) => 'F' + n,
  });
  await h.engine.command('从不确认');
  await until(() => isDone(h));
  assert.equal(h.events.some((e) => e.type === 'confirm-request'), false);
  assert.deepEqual(h.requests.map((r) => r.op), ['click']);
  assert.equal(h.events.find((e) => e.type === 'done').summary, 'ok');

  const h2 = harness({
    settings: () => ({ confirmMode: 'yolo' }),
    replies: ['{"action":"click","x":10,"y":20,"confirm":"sure?"}', '{"action":"done","summary":"ok"}'],
    frames: (n) => 'F' + n,
  });
  await h2.engine.command('非法确认策略');
  await until(() => h2.events.some((e) => e.type === 'confirm-request'));
  assert.equal(h2.events.find((e) => e.type === 'confirm-request').confirm, 'sure?');
  assert.equal(h2.requests.length, 0);
  assert.equal(h2.engine.resolveConfirm(true), true);
  await until(() => isDone(h2));
  assert.deepEqual(h2.requests.map((r) => r.op), ['click']);
});

test('smart: blockedApps matching title or app (case-insensitive) stops before capture/model and records stats', async () => {
  const h = harness({
    settings: () => ({ blockedApps: ['Bank'] }),
    foreground: { ok: true, title: 'My BANK - Chrome', app: 'chrome.exe' },
    replies: ['{"action":"done","summary":"should not run"}'],
  });
  await h.engine.command('登录银行');
  await until(() => h.events.some((e) => e.type === 'error') && h.engine.snapshot().status === 'idle');
  assert.equal(h.modelCalls, 0);
  assert.equal(h.captures, 0);
  assert.equal(h.foregroundCalls.length, 1);
  assert.deepEqual(h.foregroundCalls[0], {});
  const err = h.events.find((e) => e.type === 'error');
  assert.equal(err.error, '当前窗口在黑名单中，已停止');
  assert.equal(h.engine.snapshot().lastError, '当前窗口在黑名单中，已停止');
  assert.equal(err.stats.steps, 0);
  assert.equal(h.engine.snapshot().stats.steps, 0);
  assert.ok(h.engine.snapshot().stats.elapsedMs >= 0);

  const h2 = harness({
    settings: () => ({ blockedApps: ['1Password'] }),
    foreground: { ok: true, title: 'Sign in', app: '1PASSWORD.EXE' },
    replies: ['{"action":"done","summary":"should not run"}'],
  });
  await h2.engine.command('打开密码管理器');
  await until(() => h2.events.some((e) => e.type === 'error') && h2.engine.snapshot().status === 'idle');
  assert.equal(h2.modelCalls, 0);
  assert.equal(h2.events.find((e) => e.type === 'error').error, '当前窗口在黑名单中，已停止');

  const h3 = harness({
    settings: () => ({ blockedApps: 'Bank, 支付宝' }),
    foreground: { ok: true, title: '支付宝 - 付款', app: 'chrome.exe' },
    replies: ['{"action":"done","summary":"should not run"}'],
  });
  await h3.engine.command('支付宝');
  await until(() => h3.events.some((e) => e.type === 'error') && h3.engine.snapshot().status === 'idle');
  assert.equal(h3.modelCalls, 0);
});

test('smart: blockedApps probe failure/unsupported is ignored; empty list skips the probe', async () => {
  const failHarness = harness({
    settings: () => ({ blockedApps: ['Bank'] }),
    foreground: { ok: false },
    replies: ['{"action":"done","summary":"ok"}'],
  });
  await failHarness.engine.command('探测失败仍继续-1');
  await until(() => isDone(failHarness));
  assert.equal(failHarness.foregroundCalls.length, 1);
  assert.equal(failHarness.modelCalls, 1);
  assert.equal(failHarness.events.some((e) => e.type === 'error'), false);

  const throwHarness = harness({
    settings: () => ({ blockedApps: ['Bank'] }),
    foreground: 'throw',
    replies: ['{"action":"done","summary":"ok"}'],
  });
  await throwHarness.engine.command('探测抛错仍继续');
  await until(() => isDone(throwHarness));
  assert.equal(throwHarness.modelCalls, 1);
  assert.equal(throwHarness.events.some((e) => e.type === 'error'), false);

  const emptyHarness = harness({
    settings: () => ({}),
    foreground: { ok: true, title: 'Bank', app: 'bank.exe' },
    replies: ['{"action":"done","summary":"ok"}'],
  });
  await emptyHarness.engine.command('无黑名单不探测');
  await until(() => isDone(emptyHarness));
  assert.equal(emptyHarness.foregroundCalls.length, 0);
  assert.equal(emptyHarness.modelCalls, 1);
});

test('smart: completed task summaries appear in the next task system prompt, once, and respect memoryEnabled=false', async () => {
  const h = harness({ replies: ['{"action":"done","summary":"已打开日历"}', '{"action":"done","summary":"已输入文字"}'] });
  await h.engine.command('打开日历');
  await until(() => isDone(h));
  assert.equal(h.systems[0].includes('Recent completed tasks'), false);
  await h.engine.command('输入文字');
  await until(() => h.events.filter((e) => e.type === 'done').length === 2 && h.engine.snapshot().status === 'idle');
  assert.equal(h.systems.length, 2);
  assert.ok(h.systems[1].includes('Recent completed tasks:'));
  assert.ok(h.systems[1].includes('已打开日历'));
  assert.equal(h.systems[1].includes('已输入文字'), false);

  const off = harness({ settings: () => ({ memoryEnabled: false }), replies: ['{"action":"done","summary":"summary-old-AAA"}', '{"action":"done","summary":"summary-new-BBB"}'] });
  await off.engine.command('第一件事');
  await until(() => isDone(off));
  await off.engine.command('第二件事');
  await until(() => off.events.filter((e) => e.type === 'done').length === 2 && off.engine.snapshot().status === 'idle');
  assert.equal(off.systems[1].includes('Recent completed tasks'), false);
  assert.equal(off.systems[1].includes('summary-old-AAA'), false);
  assert.equal(off.events.filter((e) => e.type === 'done').pop().summary, 'summary-new-BBB');
});

test('smart: memory keeps only the last 5 completed tasks and caps the line at 200 chars', async () => {
  const replies = Array.from({ length: 8 }, (_, i) => JSON.stringify({ action: 'done', summary: 'summary-' + (i + 1) }));
  const h = harness({ replies });
  for (let i = 1; i <= 7; i++) {
    await h.engine.command('t' + i);
    await until(() => h.events.filter((e) => e.type === 'done').length === i && h.engine.snapshot().status === 'idle');
  }
  await h.engine.command('t8');
  await until(() => h.events.filter((e) => e.type === 'done').length === 8 && h.engine.snapshot().status === 'idle');
  const mem8 = h.systems[7];
  assert.ok(mem8.includes('summary-3'));
  assert.ok(mem8.includes('summary-7'));
  assert.equal(mem8.includes('summary-1'), false);
  assert.equal(mem8.includes('summary-2'), false);

  const longSummary = 'S'.repeat(260);
  const h2 = harness({ replies: [JSON.stringify({ action: 'done', summary: longSummary }), '{"action":"done","summary":"second"}'] });
  await h2.engine.command('long-one');
  await until(() => isDone(h2));
  await h2.engine.command('next-one');
  await until(() => h2.events.filter((e) => e.type === 'done').length === 2 && h2.engine.snapshot().status === 'idle');
  const line = h2.systems[1].split('\n').find((l) => l.startsWith('Recent completed tasks:'));
  assert.ok(line);
  assert.ok(line.length <= 200, 'memory line length ' + line.length);
  assert.ok(line.includes('Recent completed tasks: long-one → SSS'));
});

test('smart: stuck reflection hint appears after 2 repeats / 2 unchanged steps; brakes still stop with stats', async () => {
  const h = harness({ replies: ['{"action":"move","x":5,"y":6}'], frames: (n) => 'F' + n });
  await h.engine.command('重复反思');
  await until(() => h.events.some((e) => e.type === 'error') && h.engine.snapshot().status === 'idle');
  assert.equal(h.modelCalls, 4);
  assert.equal(h.systems[1].includes('You appear stuck'), false);
  assert.equal(h.systems[2].includes('You appear stuck'), false); // sameAct was still 1 when this note was built
  assert.ok(h.systems[3].includes('You appear stuck'));
  const err = h.events.find((e) => e.type === 'error');
  assert.ok(err.error.includes('同一个动作重复了 3 次'));
  assert.equal(err.stats.steps, 4);
  assert.equal(err.stats.actionCount, 3);
  assert.ok(err.stats.elapsedMs >= 0 && err.stats.modelMs >= 0);

  const h2 = harness({
    replies: ['{"action":"move","x":1,"y":1}', '{"action":"move","x":2,"y":2}', '{"action":"move","x":3,"y":3}', '{"action":"move","x":4,"y":4}', '{"action":"done","summary":"never"}'],
    frames: () => 'A',
  });
  await h2.engine.command('不变反思');
  await until(() => h2.events.some((e) => e.type === 'error') && h2.engine.snapshot().status === 'idle');
  assert.equal(h2.modelCalls, 4);
  assert.equal(h2.systems[1].includes('You appear stuck'), false);
  assert.ok(h2.systems[2].includes('You appear stuck'));
  assert.ok(h2.events.find((e) => e.type === 'error').error.includes('画面连续 4 步没有变化'));
});

test('smart: brake thresholds honour noChangeStopSteps and sameActionStopCount; maxSteps caps the loop', async () => {
  const h = harness({
    settings: () => ({ noChangeStopSteps: 2 }),
    replies: ['{"action":"move","x":1,"y":1}', '{"action":"move","x":2,"y":2}', '{"action":"done","summary":"never"}'],
    frames: () => 'A',
  });
  await h.engine.command('不变刹车参数');
  await until(() => h.events.some((e) => e.type === 'error') && h.engine.snapshot().status === 'idle');
  assert.equal(h.modelCalls, 2);
  assert.equal(h.requests.length, 2);
  assert.ok(h.events.find((e) => e.type === 'error').error.includes('画面连续 2 步没有变化'));

  const h2 = harness({
    settings: () => ({ sameActionStopCount: 2 }),
    replies: ['{"action":"move","x":5,"y":6}'],
    frames: (n) => 'F' + n,
  });
  await h2.engine.command('重复参数');
  await until(() => h2.events.some((e) => e.type === 'error') && h2.engine.snapshot().status === 'idle');
  assert.equal(h2.modelCalls, 3);
  assert.equal(h2.requests.length, 2);
  assert.ok(h2.events.find((e) => e.type === 'error').error.includes('同一个动作重复了 2 次'));

  const h3 = harness({
    settings: () => ({ maxSteps: 2 }),
    replies: ['{"action":"move","x":1,"y":1}', '{"action":"move","x":2,"y":2}', '{"action":"done","summary":"never"}'],
    frames: (n) => 'F' + n,
  });
  await h3.engine.command('步数上限参数');
  await until(() => h3.events.some((e) => e.type === 'error') && h3.engine.snapshot().status === 'idle');
  assert.equal(h3.modelCalls, 2);
  assert.equal(h3.requests.length, 2);
  assert.ok(h3.systems[0].includes('Step 1/2.'));
  assert.ok(h3.systems[1].includes('Step 2/2.'));
  assert.ok(h3.events.find((e) => e.type === 'error').error.includes('达到单次任务步数上限 (2)'));
});

test('smart: taskTimeoutSec from settings aborts a slow task', async () => {
  const h = harness({
    settings: () => ({ taskTimeoutSec: 0.2 }),
    replies: [
      async () => { await delay(240); return '{"action":"move","x":1,"y":1}'; },
      '{"action":"done","summary":"never"}',
    ],
    frames: (n) => 'F' + n,
  });
  await h.engine.command('超时参数');
  await until(() => h.events.some((e) => e.type === 'error') && h.engine.snapshot().status === 'idle');
  assert.equal(h.modelCalls, 1);
  assert.ok(h.events.find((e) => e.type === 'error').error.includes('任务超时'));
});

test('smart: task stats (steps, elapsedMs, modelMs, actionCount, tokensEst) are saved on snapshot and emitted with done', async () => {
  const h = harness({
    replies: ['{"actions":[{"action":"click","x":123,"y":45},{"action":"type","text":"hello"},{"action":"done","summary":"ok"}]}'],
    frames: (n) => ['A', 'B', 'C'][n - 1] || 'C',
  });
  await h.engine.command('统计');
  await until(() => isDone(h));
  const snap = h.engine.snapshot();
  const doneEv = h.events.find((e) => e.type === 'done');
  assert.deepEqual(Object.keys(snap.stats).sort(), ['actionCount', 'elapsedMs', 'modelMs', 'steps', 'tokensEst']);
  assert.equal(snap.stats.steps, 1);
  assert.equal(snap.stats.actionCount, 2);
  assert.ok(snap.stats.elapsedMs >= 0);
  assert.ok(snap.stats.modelMs >= 0);
  assert.equal(doneEv.stats.steps, 1);
  assert.equal(doneEv.stats.actionCount, 2);
  assert.ok(doneEv.stats.elapsedMs >= 0);
  assert.ok(doneEv.stats.modelMs >= 0);
  assert.ok(doneEv.stats.tokensEst > 0);
});

// ----------------------------------------------------------- quick-task macros

test('macros: Windows quick tasks run bridge keys directly, no model call, correct summaries', async () => {
  const cases = [
    ['打开日历', 'win+n', '已打开日历'],
    ['帮我打开日历看看', 'win+n', '已打开日历'],
    ['open the calendar', 'win+n', '已打开日历'],
    ['calendar', 'win+n', '已打开日历'],
    ['打开设置', 'win+i', '已打开设置'],
    ['打开系统设定', 'win+i', '已打开设置'],
    ['open settings', 'win+i', '已打开设置'],
    ['打开任务管理器', 'ctrl+shift+esc', '已打开任务管理器'],
    ['Task Manager', 'ctrl+shift+esc', '已打开任务管理器'],
  ];
  for (const [task, keys, summary] of cases) {
    const h = harness({ platform: 'win32', replies: ['{"action":"done","summary":"模型不该被调用"}'] });
    await h.engine.command(task);
    await until(() => isDone(h));
    assert.equal(h.modelCalls, 0, task);
    assert.equal(h.prepareCalls.length, 0, task);
    assert.deepEqual(h.requests, [{ op: 'key', params: { keys } }], task);
    const done = h.events.filter((e) => e.type === 'done');
    assert.equal(done.length, 1, task);
    assert.equal(done[0].summary, summary, task);
    assert.equal(done[0].stats.steps, 1, task);
    assert.equal(done[0].stats.actionCount, 1, task);
    assert.equal(done[0].stats.modelMs, 0, task);
    assert.equal(done[0].stats.tokensEst, 0, task);
    assert.ok(done[0].stats.elapsedMs >= 0, task);
    assert.ok(h.events.some((e) => e.type === 'assistant'), task);
    assert.ok(h.events.some((e) => e.type === 'action' && e.action.action === 'key' && e.action.result.ok === true), task);
    assert.ok(h.events.some((e) => e.type === 'state' && e.state === 'acting'), task);
    assert.equal(h.events.filter((e) => e.type === 'state').pop().state, 'idle', task);
    assert.equal(h.engine.snapshot().status, 'idle', task);
    assert.equal(h.engine.snapshot().stats.tokensEst, 0, task);
    assert.equal(h.captures, 0, task);
    assert.equal(h.foregroundCalls.length, 0, task);
  }
  // the native bridge reports platform "windows"; matching is case-insensitive
  for (const platform of ['windows', 'Windows']) {
    const h = harness({ platform, replies: ['{"action":"done","summary":"模型不该被调用"}'] });
    await h.engine.command('Open Calendar');
    await until(() => isDone(h));
    assert.equal(h.modelCalls, 0, platform);
    assert.deepEqual(h.requests, [{ op: 'key', params: { keys: 'win+n' } }], platform);
    assert.equal(h.events.find((e) => e.type === 'done').summary, '已打开日历');
  }
});

test('macros: non-matching task on Windows still goes through the model normally', async () => {
  const h = harness({ platform: 'win32', replies: ['{"action":"done","summary":"模型结果"}'] });
  await h.engine.command('帮我写一封信');
  await until(() => isDone(h));
  assert.equal(h.modelCalls, 1);
  assert.equal(h.prepareCalls.length, 1);
  assert.deepEqual(h.requests, []);
  assert.equal(h.events.find((e) => e.type === 'done').summary, '模型结果');
});

test('macros: non-Windows platforms skip the macro and use the model', async () => {
  for (const platform of ['linux', 'darwin', undefined, '']) {
    const h = harness({ platform, replies: ['{"action":"done","summary":"模型完成"}'] });
    await h.engine.command('打开日历');
    await until(() => isDone(h));
    assert.equal(h.modelCalls, 1, String(platform));
    assert.deepEqual(h.requests, [], String(platform));
    assert.equal(h.events.find((e) => e.type === 'done').summary, '模型完成');
    assert.ok(h.prepareCalls[0]);
  }
});

test('macros: execute failure falls back to the normal model flow', async () => {
  const h = harness({
    platform: 'win32',
    replies: ['{"action":"done","summary":"模型兜底"}'],
    onRequest: async (op) => { if (op === 'key') throw new Error('bridge key failed'); },
  });
  await h.engine.command('打开日历');
  await until(() => isDone(h));
  assert.equal(h.modelCalls, 1);
  assert.equal(h.events.some((e) => e.type === 'done' && e.summary === '已打开日历'), false);
  const done = h.events.filter((e) => e.type === 'done');
  assert.equal(done.length, 1);
  assert.equal(done[0].summary, '模型兜底');
  assert.equal(h.engine.snapshot().lastError, null);
});

test('macros: abort during macro execution stops without calling the model or reporting done', async () => {
  const h = harness({
    platform: 'win32',
    replies: ['{"action":"done","summary":"should not run"}'],
    onRequest: async (op, params, api) => { if (op === 'key') api.engine.stop(); },
  });
  await h.engine.command('打开设置');
  await until(() => h.engine.snapshot().status === 'idle' && h.requestTimes.length === 1);
  await delay(50);
  assert.equal(h.modelCalls, 0);
  assert.equal(h.events.some((e) => e.type === 'done'), false);
  assert.equal(h.events.some((e) => e.type === 'error'), false);
});

test('macros: work without any model configured; platform comes from bridge.start()', async () => {
  const events = [];
  const requests = [];
  let started = 0;
  const bridge = {
    proc: null,
    start: async () => { started++; bridge.proc = { fake: true }; return { ready: true, platform: 'win32' }; },
    request: async (op, params) => { requests.push({ op, params }); return { ok: true }; },
    capture: async () => { throw new Error('capture should not be called'); },
  };
  const engine = createEngine({ ctx: { get: () => undefined }, bridge, log: () => {}, settings: () => ({}) });
  engine.subscribe((e) => events.push(e));
  await engine.command('打开日历');
  await until(() => events.some((e) => e.type === 'done') && engine.snapshot().status === 'idle');
  assert.equal(started, 1);
  assert.deepEqual(requests, [{ op: 'key', params: { keys: 'win+n' } }]);
  const done = events.find((e) => e.type === 'done');
  assert.equal(done.summary, '已打开日历');
  assert.equal(done.stats.steps, 1);
  assert.equal(done.stats.actionCount, 1);
  assert.equal(done.stats.tokensEst, 0);
  assert.equal(events.some((e) => e.type === 'error'), false);
});

test('macros: no model and no matching macro still fails with the original error status', async () => {
  const events = [];
  const bridge = { proc: { fake: true }, request: async () => ({ ok: true }), capture: async () => { throw new Error('no capture'); } };
  const engine = createEngine({ ctx: { get: () => undefined }, bridge, log: () => {}, settings: () => ({}) });
  engine.subscribe((e) => events.push(e));
  await engine.command('随便做点什么');
  await until(() => events.some((e) => e.type === 'error'));
  await delay(30);
  assert.equal(engine.snapshot().status, 'error');
  assert.equal(engine.snapshot().lastError, '未找到默认模型（agentDefaultModel 为空）');
  assert.equal(events.some((e) => e.type === 'done'), false);
});

// ----------------------------------------------------------------- cost budget

test('budget: maxModelCalls stops before the next model call with the exact error', async () => {
  const h = harness({
    settings: () => ({ maxModelCalls: 2 }),
    replies: ['{"action":"move","x":1,"y":1}'],
    frames: (n) => 'F' + n,
  });
  await h.engine.command('调用次数上限');
  await until(() => h.events.some((e) => e.type === 'error') && h.engine.snapshot().status === 'idle');
  assert.equal(h.modelCalls, 2);
  assert.equal(h.requests.length, 2);
  const err = h.events.find((e) => e.type === 'error');
  assert.equal(err.error, '达到模型调用次数预算 (2)');
  assert.equal(h.engine.snapshot().lastError, '达到模型调用次数预算 (2)');
  assert.equal(err.stats.steps, 2);
  assert.equal(err.stats.actionCount, 2);
  assert.ok(err.stats.tokensEst > 0);
  assert.equal(h.events.some((e) => e.type === 'done'), false);

  // reaching the limit on the final call is fine when the reply is done
  const h2 = harness({ settings: () => ({ maxModelCalls: 1 }), replies: ['{"action":"done","summary":"ok"}'] });
  await h2.engine.command('一次就完成');
  await until(() => isDone(h2));
  assert.equal(h2.modelCalls, 1);
  assert.equal(h2.events.some((e) => e.type === 'error'), false);
});

test('budget: maxTokensPerTask stops before the next step once the estimate exceeds it', async () => {
  const h = harness({
    settings: () => ({ maxTokensPerTask: 900 }),
    replies: ['{"action":"move","x":1,"y":1}', '{"action":"done","summary":"never"}'],
    frames: (n) => 'F' + n,
  });
  await h.engine.command('token 上限');
  await until(() => h.events.some((e) => e.type === 'error') && h.engine.snapshot().status === 'idle');
  assert.equal(h.modelCalls, 1);
  assert.equal(h.requests.length, 1);
  const err = h.events.find((e) => e.type === 'error');
  assert.equal(err.error, '达到 token 预算上限（估算）');
  assert.ok(err.stats.tokensEst > 900);
  assert.equal(h.events.some((e) => e.type === 'done'), false);

  const h2 = harness({
    settings: () => ({ maxTokensPerTask: 1000000 }),
    replies: ['{"action":"move","x":1,"y":1}', '{"action":"done","summary":"budget ok"}'],
    frames: (n) => 'F' + n,
  });
  await h2.engine.command('宽松预算');
  await until(() => isDone(h2));
  assert.equal(h2.modelCalls, 2);
  assert.equal(h2.events.some((e) => e.type === 'error'), false);
  assert.equal(h2.events.find((e) => e.type === 'done').summary, 'budget ok');

  const h3 = harness({
    settings: () => ({ maxTokensPerTask: 0, maxModelCalls: 0 }),
    replies: ['{"action":"move","x":1,"y":1}', '{"action":"move","x":2,"y":2}', '{"action":"done","summary":"unlimited"}'],
    frames: (n) => 'F' + n,
  });
  await h3.engine.command('零预算不限');
  await until(() => isDone(h3));
  assert.equal(h3.modelCalls, 3);
});

test('budget: stats.tokensEst matches the per-call estimate and resets on each new task', async () => {
  const expectedUserText = 'Current screen: ' + JSON.stringify({ image: { width: 1400, height: 933 }, screen: { width: 3120, height: 2080 } });
  const estimate = (sys) => Math.floor((sys.length + expectedUserText.length) / 4) + 800;
  const h = harness({
    replies: [
      '{"action":"move","x":1,"y":1}',
      '{"action":"done","summary":"ok"}',
      '{"action":"done","summary":"second"}',
    ],
    frames: (n) => 'F' + n,
  });
  await h.engine.command('第一次');
  await until(() => isDone(h));
  assert.equal(h.modelCalls, 2);
  assert.equal(h.systems.length, 2);
  const first = h.events.filter((e) => e.type === 'done')[0];
  const exp1 = estimate(h.systems[0]) + estimate(h.systems[1]);
  assert.equal(first.stats.tokensEst, exp1);
  assert.equal(h.engine.snapshot().stats.tokensEst, exp1);
  await h.engine.command('第二次');
  await until(() => h.events.filter((e) => e.type === 'done').length === 2 && h.engine.snapshot().status === 'idle');
  assert.equal(h.modelCalls, 3);
  const second = h.events.filter((e) => e.type === 'done')[1];
  assert.equal(second.stats.tokensEst, estimate(h.systems[2]));
  assert.notEqual(second.stats.tokensEst, exp1);
  assert.equal(h.engine.snapshot().stats.tokensEst, estimate(h.systems[2]));
});

// --------------------------------------------------------- reasoningEffort fallback

test('effort: prepareCall reasoning error retries without reasoningEffort, and later calls/tasks omit it', async () => {
  let failures = 0;
  const h = harness({
    settings: () => ({ reasoningEffort: 'high' }),
    prepareCall: async (params) => {
      if ('reasoningEffort' in params) { failures++; throw new Error('Unsupported parameter: reasoningEffort'); }
    },
    replies: ['{"action":"move","x":1,"y":1}', '{"action":"done","summary":"first task ok"}', '{"action":"done","summary":"second task ok"}'],
    frames: (n) => 'F' + n,
  });
  await h.engine.command('第一个任务');
  await until(() => isDone(h));
  assert.equal(failures, 1);
  assert.equal(h.modelCalls, 2);
  assert.equal(h.prepareCalls.length, 2);
  for (const p of h.prepareCalls) {
    assert.equal('reasoningEffort' in p, false);
    assert.equal(p.provider, 'p');
    assert.equal(p.model, 'm');
    assert.equal(p.maxTokens, 140);
  }
  assert.equal(h.events.find((e) => e.type === 'done').summary, 'first task ok');

  await h.engine.command('第二个任务');
  await until(() => h.events.filter((e) => e.type === 'done').length === 2 && h.engine.snapshot().status === 'idle');
  assert.equal(failures, 1);
  assert.equal(h.modelCalls, 3);
  assert.equal(h.prepareCalls.length, 3);
  assert.equal('reasoningEffort' in h.prepareCalls[2], false);
  assert.equal(h.events.some((e) => e.type === 'error'), false);
});

test('effort: failed retry rethrows the original error and non-reasoning errors are not retried', async () => {
  let attempts = 0;
  const h = harness({
    settings: () => ({ reasoningEffort: 'high' }),
    prepareCall: async (params) => {
      attempts++;
      if ('reasoningEffort' in params) throw new Error('reasoning effort not allowed');
      throw new Error('quota exceeded');
    },
  });
  await h.engine.command('重试失败');
  await until(() => h.events.some((e) => e.type === 'error') && h.engine.snapshot().status === 'idle');
  assert.equal(attempts, 2);
  assert.equal(h.modelCalls, 0);
  assert.equal(h.events.find((e) => e.type === 'error').error, 'reasoning effort not allowed');
  assert.equal(h.events.filter((e) => e.type === 'error')[0].stats.tokensEst, 0);
  assert.equal(h.events.some((e) => e.type === 'done'), false);

  let attempts2 = 0;
  const h2 = harness({
    settings: () => ({ reasoningEffort: 'high' }),
    prepareCall: async () => { attempts2++; throw new Error('network unreachable'); },
  });
  await h2.engine.command('别的原因');
  await until(() => h2.events.some((e) => e.type === 'error') && h2.engine.snapshot().status === 'idle');
  assert.equal(attempts2, 1);
  assert.equal(h2.events.find((e) => e.type === 'error').error, 'network unreachable');
});
