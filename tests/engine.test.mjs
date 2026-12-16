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
          prepareCall: async (params) => ({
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
          }),
        };
      }
      return undefined;
    },
  };
  const bridge = {
    proc: { fake: true },
    capture: async ({ grid } = {}) => {
      captureN++;
      const tag = typeof frames === 'function' ? frames(captureN, grid) : 'A';
      return { data: Buffer.from('frame:' + tag), width: 1400, height: 933, screenWidth: 3120, screenHeight: 2080, mime: 'image/jpeg' };
    },
    request: async (op, params) => {
      requests.push({ op, params });
      requestTimes.push(Date.now());
      if (opts.onRequest) await opts.onRequest(op, params, api);
      return { ok: true };
    },
  };
  const engine = createEngine({ ctx, bridge, log: () => {} });
  api.engine = engine;
  engine.subscribe((ev) => events.push(ev));
  return {
    engine, api, events, requests, requestTimes, prepareCalls, systems, callTimes,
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
