// Client-side "show numbers" overlay checks: loads client.js in a vm with a tiny hook renderer
// (no browser, no React install) and drives SSE events / status polls through the real component.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const CODE = fs.readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8');

function makeClient() {
  const hooks = [];
  let cursor = 0;
  let pending = [];
  let Component = null;
  let config = null;
  let clock = 1800000000000;
  const timers = new Map();
  const intervals = new Map();
  let tseq = 0;
  const storage = {};
  let lastES = null;

  function useState(init) {
    const i = cursor++;
    let slot = hooks[i];
    if (!slot) slot = hooks[i] = { kind: 'state', value: typeof init === 'function' ? init() : init };
    return [slot.value, function (v) { slot.value = typeof v === 'function' ? v(slot.value) : v; }];
  }
  function useEffect(fn, deps) {
    const i = cursor++;
    let slot = hooks[i];
    if (!slot) slot = hooks[i] = { kind: 'effect', mounted: false, deps: undefined, cleanup: undefined };
    const changed = !slot.mounted || deps === undefined || !slot.deps || deps.length !== slot.deps.length || deps.some((d, k) => !Object.is(d, slot.deps[k]));
    if (changed) pending.push({ slot: slot, fn: fn, deps: deps });
  }
  function useRef(init) {
    const i = cursor++;
    let slot = hooks[i];
    if (!slot) slot = hooks[i] = { kind: 'ref', current: init };
    return slot;
  }
  function useCallback(fn) { cursor++; return fn; }

  const React = {
    createElement: function (type, props) {
      const children = [];
      for (let i = 2; i < arguments.length; i++) {
        const c = arguments[i];
        if (Array.isArray(c)) children.push.apply(children, c);
        else if (c != null && c !== false && c !== true) children.push(c);
      }
      return { type: type, props: props || {}, children: children };
    },
    useState: useState, useEffect: useEffect, useRef: useRef, useCallback: useCallback,
  };

  function render() {
    cursor = 0;
    pending = [];
    const tree = Component();
    const ps = pending;
    pending = [];
    for (const p of ps) {
      if (p.slot.cleanup) { try { p.slot.cleanup(); } catch (e) { throw e; } }
      p.slot.mounted = true;
      p.slot.deps = p.deps;
      p.slot.cleanup = p.fn();
    }
    return tree;
  }

  function setTimeoutStub(fn, ms) { const id = ++tseq; timers.set(id, { fn: fn, ms: ms }); return id; }
  function clearTimeoutStub(id) { timers.delete(id); }
  function setIntervalStub(fn, ms) { const id = ++tseq; intervals.set(id, { fn: fn, ms: ms }); return id; }
  function clearIntervalStub(id) { intervals.delete(id); }
  function runTimers() {
    let guard = 0;
    while (timers.size && guard++ < 20) {
      const batch = Array.from(timers.entries());
      timers.clear();
      for (const [, t] of batch) t.fn();
    }
  }
  function fireInterval(ms) {
    const batch = Array.from(intervals.values()).filter(function (x) { return x.ms === ms; });
    batch.forEach(function (x) { x.fn(); });
    return batch.length;
  }

  function ES(url) { this.url = url; this.onmessage = null; this.closed = false; lastES = this; }
  ES.prototype.close = function () { this.closed = true; };
  class FakeDate extends Date { constructor() { super(...arguments); } static now() { return clock; } }

  const server = {
    settings: { enabled: true, autoListen: false, ttsEnabled: false, screenshotWidth: 1100, uiLanguage: 'en', reduceMotion: false, showStatusChip: true },
    status: { status: 'idle', candidates: null },
  };
  function payloadFor(url) {
    if (url.endsWith('/settings')) return { ok: true, settings: Object.assign({}, server.settings) };
    if (url.endsWith('/status')) return Object.assign({ ok: true, status: 'idle', settings: Object.assign({}, server.settings) }, server.status);
    return { ok: true };
  }
  const windowObj = {
    innerWidth: 1400, innerHeight: 900,
    __ModuleLoader__: { load: function (c) { config = c; } },
    addEventListener: function () {}, removeEventListener: function () {},
    setTimeout: setTimeoutStub, clearTimeout: clearTimeoutStub,
  };
  const sandbox = {
    window: windowObj,
    navigator: { language: 'en-US' },
    localStorage: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null; },
      setItem: function (k, v) { storage[k] = String(v); },
      removeItem: function (k) { delete storage[k]; },
    },
    fetch: function (url) { return Promise.resolve({ json: function () { return Promise.resolve(payloadFor(String(url))); } }); },
    EventSource: ES,
    setTimeout: setTimeoutStub, clearTimeout: clearTimeoutStub, setInterval: setIntervalStub, clearInterval: clearIntervalStub,
    Date: FakeDate,
    btoa: function (s) { return Buffer.from(s, 'binary').toString('base64'); },
    atob: function (s) { return Buffer.from(s, 'base64').toString('binary'); },
    console: console,
  };
  vm.runInNewContext(CODE, sandbox, { filename: 'client.js' });
  const plugin = config.factory(function (name) { if (name === 'react') return React; throw new Error('unexpected require ' + name); });
  plugin.apply({ slots: { inject: function (_n, fn) { fn(); }, register: function (_meta, comp) { Component = comp; return function () {}; } } });
  assert.equal(typeof Component, 'function', 'component registered');

  function findAll(node, cls, out) {
    out = out || [];
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach(function (n) { findAll(n, cls, out); }); return out; }
    const cn = node.props && node.props.className;
    if (typeof cn === 'string' && cn.split(/\s+/).indexOf(cls) >= 0) out.push(node);
    if (node.children) node.children.forEach(function (n) { findAll(n, cls, out); });
    return out;
  }
  function textOf(node) {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join('');
    return (node.children || []).map(textOf).join('');
  }
  function findTag(node, tag, out) {
    out = out || [];
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach(function (n) { findTag(n, tag, out); }); return out; }
    if (node.type === tag) out.push(node);
    if (node.children) node.children.forEach(function (n) { findTag(n, tag, out); });
    return out;
  }
  async function flush() {
    for (let i = 0; i < 12; i++) await Promise.resolve();
    await new Promise(function (r) { setImmediate(r); });
  }
  function sse(ev) { lastES.onmessage({ data: JSON.stringify(ev) }); }

  return { render: render, runTimers: runTimers, fireInterval: fireInterval, flush: flush, sse: sse, server: server,
    storage: storage, findAll: findAll, findTag: findTag, textOf: textOf, es: function () { return lastES; }, advance: function (ms) { clock += ms; } };
}

async function mountInMode(c) {
  let tree = c.render();
  await c.flush();
  tree = c.render();
  const orb = c.findAll(tree, 'sw-orb')[0];
  assert.ok(orb, 'orb rendered');
  orb.props.onClick();
  c.runTimers();
  tree = c.render();
  await c.flush();
  return c.render();
}

test('done with candidates updates state and renders numbered badges at mapped positions', async function () {
  const c = makeClient();
  let tree = await mountInMode(c);
  assert.equal(c.findAll(tree, 'sw-num-layer').length, 0, 'no overlay before candidates');
  assert.equal(c.findAll(tree, 'sw-orb').length, 1, 'single orb kept');

  c.sse({ type: 'done', summary: 'marked', candidates: [
    { n: 1, label: 'Save', x: 825, y: 293.348 },
    { n: 2, label: '一个非常长的按钮名称', x: 110, y: 73.337 },
  ] });
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num-layer').length, 1);
  const badges = c.findAll(tree, 'sw-num');
  assert.equal(badges.length, 2);
  // SW=1100, SH=1100*0.6667=733.37; 825/1100*100=75vw; 293.348/733.37*100=40vh
  assert.equal(badges[0].props.style.left, '75vw');
  assert.equal(badges[0].props.style.top, '40vh');
  assert.equal(badges[1].props.style.left, '10vw');
  assert.equal(badges[1].props.style.top, '10vh');
  assert.equal(c.textOf(badges[0]), '1Save');
  const labels = c.findAll(tree, 'sw-num-label');
  assert.equal(labels.length, 2);
  assert.equal(c.textOf(labels[0]), 'Save');
  assert.equal(c.textOf(labels[1]), '一个非常长的按钮…', 'label truncated to 8 chars + ellipsis');
  assert.ok(c.textOf(badges[1]).startsWith('2'));
  // history still recorded by the untouched done handling
  assert.equal(JSON.parse(c.storage['swoop-history']).length, 1);
  console.log('done badges:', badges.map(function (b) { return c.textOf(b) + ' @ ' + b.props.style.left + ',' + b.props.style.top; }).join(' | '));

  const css = c.findTag(tree, 'style')[0].children[0];
  assert.match(css, /\.sw-num-layer\{ position:fixed; inset:0; z-index:9999; pointer-events:none;/);
  assert.match(css, /\.sw-num\{ position:absolute; transform:translate\(-50%,-50%\); pointer-events:none;/);
  assert.match(css, /\.sw-num-label\{ position:absolute; left:100%; top:50%;/);
  assert.ok(css.indexOf('.sw-num-layer') > css.indexOf('.sw-mini-say') && css.indexOf('.sw-num-layer') < css.indexOf('@media (prefers-reduced-motion'), 'number CSS sits with the overlay rules');
});

test('cancel numbers (done with empty candidates) clears the overlay', async function () {
  const c = makeClient();
  let tree = await mountInMode(c);
  c.sse({ type: 'done', summary: 'marked', candidates: [{ n: 1, label: 'A', x: 550, y: 366.685 }] });
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 1);
  c.sse({ type: 'done', summary: '已取消编号', candidates: [] });
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 0);
  assert.equal(c.findAll(tree, 'sw-num-layer').length, 0);
});

test('done without a candidates field (click N / normal task) leaves markers in place', async function () {
  const c = makeClient();
  let tree = await mountInMode(c);
  c.sse({ type: 'done', summary: 'marked', candidates: [{ n: 4, label: 'Next', x: 550, y: 366.685 }] });
  c.sse({ type: 'done', summary: '已点击 4', stats: { steps: 1 } });
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 1);
  assert.equal(c.findAll(tree, 'sw-num')[0].props.style.left, '50vw');
  assert.equal(c.findAll(tree, 'sw-num')[0].props.style.top, '50vh');
});

test('stop event clears candidates', async function () {
  const c = makeClient();
  let tree = await mountInMode(c);
  c.sse({ type: 'done', summary: 'marked', candidates: [{ n: 1, label: 'A', x: 550, y: 366.685 }] });
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 1);
  c.sse({ type: 'stop' });
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 0);
  assert.equal(c.findAll(tree, 'sw-num-layer').length, 0);
});

test('error event clears candidates', async function () {
  const c = makeClient();
  let tree = await mountInMode(c);
  c.sse({ type: 'done', summary: 'marked', candidates: [{ n: 1, label: 'A', x: 550, y: 366.685 }] });
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 1);
  c.sse({ type: 'error', error: 'boom' });
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 0);
  assert.equal(c.findAll(tree, 'sw-num-layer').length, 0);
});

test('status poll candidates sync when no done candidates; done candidates win over polls and expire after 60s', async function () {
  const c = makeClient();
  const list = [{ n: 1, label: 'Save', x: 825, y: 293.348 }, { n: 2, label: 'Cancel', x: 110, y: 73.337 }];
  c.server.status = { status: 'acting', candidates: list };
  let tree = await mountInMode(c);
  assert.equal(c.findAll(tree, 'sw-num').length, 2, 'synced from /status snapshot');
  console.log('status-synced badge:', c.textOf(c.findAll(tree, 'sw-num')[0]), c.findAll(tree, 'sw-num')[0].props.style.left, c.findAll(tree, 'sw-num')[0].props.style.top);

  c.sse({ type: 'done', summary: 'marked', candidates: list });
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 2);
  // a status poll without candidates within 60s of done must not wipe done-sourced markers
  c.server.status = { status: 'idle', candidates: null };
  assert.ok(c.fireInterval(2000) > 0, 'status poll interval registered');
  await c.flush();
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 2, 'kept before TTL');
  // a poll with a different candidate list also must not override done-sourced markers
  c.server.status = { status: 'idle', candidates: [{ n: 9, label: 'Other', x: 10, y: 10 }] };
  c.fireInterval(2000);
  await c.flush();
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 2);
  assert.ok(c.textOf(c.findAll(tree, 'sw-num')[0]).startsWith('1'));
  // past the host TTL (60s) the null snapshot clears them
  c.server.status = { status: 'idle', candidates: null };
  c.advance(60001);
  c.fireInterval(2000);
  await c.flush();
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 0, 'expired at 60s');
});

test('refresh recovery: hello snapshot candidates are restored (snapshot-sourced clears on null)', async function () {
  const c = makeClient();
  const list = [{ n: 5, label: 'Reload', x: 110, y: 73.337 }];
  let tree = c.render();
  c.sse({ type: 'hello', snapshot: { status: 'idle', candidates: list } });
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num-layer').length, 0, 'not shown outside Swoop Mode');
  c.server.status = { status: 'idle', candidates: list };
  await c.flush();
  tree = c.render();
  const orb = c.findAll(tree, 'sw-orb')[0];
  orb.props.onClick();
  c.runTimers();
  tree = c.render();
  await c.flush();
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 1, 'restored after entering mode');
  assert.equal(c.textOf(c.findAll(tree, 'sw-num')[0]), '5Reload');
  // a null status snapshot clears snapshot-sourced markers immediately
  c.server.status = { status: 'idle', candidates: null };
  c.fireInterval(2000);
  await c.flush();
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 0);
});

test('snap settings.screenshotWidth overrides the 1100 default for the viewport mapping', async function () {
  const c = makeClient();
  c.server.settings.screenshotWidth = 800;
  let tree = await mountInMode(c);
  c.sse({ type: 'done', summary: 'marked', candidates: [{ n: 1, label: 'OK', x: 600, y: 266.68 }] });
  tree = c.render();
  const b = c.findAll(tree, 'sw-num')[0];
  // SW=800, SH=800*0.6667=533.36; 600/800*100=75vw; 266.68/533.36*100=50vh
  assert.equal(b.props.style.left, '75vw');
  assert.equal(b.props.style.top, '50vh');
});

test('leaving Swoop Mode hides the overlay but keeps candidates; re-entering shows them again', async function () {
  const c = makeClient();
  const list = [{ n: 1, label: 'Save', x: 825, y: 293.348 }];
  let tree = await mountInMode(c);
  c.sse({ type: 'done', summary: 'marked', candidates: list });
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 1);
  // click orb again -> exit mode
  c.findAll(tree, 'sw-orb')[0].props.onClick();
  c.runTimers();
  tree = c.render();
  assert.equal(tree.props.className.indexOf('sw-root') >= 0, true);
  assert.equal(c.findAll(tree, 'sw-num').length, 0, 'hidden outside mode');
  assert.ok(c.storage['swoop-history'], 'history untouched');
  // re-enter: state retained, markers render immediately
  c.findAll(tree, 'sw-orb')[0].props.onClick();
  c.runTimers();
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 1, 'retained across mode exit');
  c.server.status = { status: 'idle', candidates: list };
  await c.flush();
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-num').length, 1);
});

test('existing settings sheet still opens via right-click with the orb intact', async function () {
  const c = makeClient();
  let tree = c.render();
  await c.flush();
  tree = c.render();
  c.findAll(tree, 'sw-orb')[0].props.onContextMenu({ preventDefault: function () {} });
  tree = c.render();
  assert.equal(c.findAll(tree, 'sw-set-card').length, 1);
  assert.equal(c.findAll(tree, 'sw-orb').length, 1);
});
