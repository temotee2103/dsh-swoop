(() => {
  'use strict';

  const STRINGS = {
    zh: {
      placeholder: '输入快命令：向下滚动 3、点击、打开计算器…',
      inputLabel: 'Swoop 本地快命令',
      ready: '就绪 · Ctrl+Space',
      working: '执行中…',
      scrollDown: '向下滚动',
      scrollUp: '向上滚动',
      click: '已点击',
      doubleClick: '已双击',
      type: '已输入文字',
      press: '已发送按键',
      label: '已显示标签',
      screenshot: '截图已复制到剪贴板',
      open: '已打开应用',
      nonlocal: '复杂任务请在 DSH 里使用 Swoop',
      stopped: '已停止',
      error: '出错',
      invalid: '无法执行的输入',
    },
    en: {
      placeholder: 'Quick command: scroll down 3, click…',
      inputLabel: 'Swoop quick command',
      ready: 'Ready · Ctrl+Space',
      working: 'Working…',
      scrollDown: 'Scrolled down',
      scrollUp: 'Scrolled up',
      click: 'Clicked',
      doubleClick: 'Double-clicked',
      type: 'Typed text',
      press: 'Pressed keys',
      label: 'Label shown',
      screenshot: 'Screenshot copied',
      open: 'Opened app',
      nonlocal: 'For complex tasks, use Swoop inside DSH',
      stopped: 'Stopped',
      error: 'Error',
      invalid: 'Invalid input',
    },
  };

  const bar = document.getElementById('bar');
  const orb = document.getElementById('orb');
  const input = document.getElementById('cmd');
  const statusEl = document.getElementById('status');

  let t = STRINGS.en;
  let busy = false;

  function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.dataset.kind = kind || '';
    statusEl.title = text;
  }

  function format(result) {
    if (!result || typeof result !== 'object') return { text: t.error, kind: 'error' };
    if (result.kind === 'nonlocal') return { text: t.nonlocal, kind: 'warn' };
    if (result.kind === 'stopped') return { text: t.stopped, kind: 'busy' };
    if (!result.ok) {
      return { text: `${t.error}: ${result.message || t.invalid} · ${result.ms ?? 0} ms`, kind: 'error' };
    }
    let label;
    switch (result.kind) {
      case 'scroll': label = result.detail === 'up' ? t.scrollUp : t.scrollDown; break;
      case 'click': label = result.detail === 'double' ? t.doubleClick : t.click; break;
      case 'type': label = t.type; break;
      case 'press': label = t.press; break;
      case 'label': label = t.label; break;
      case 'screenshot': label = t.screenshot; break;
      case 'open': label = t.open; break;
      default: label = t.ready;
    }
    return { text: `${label} · ${result.ms} ms`, kind: 'ok' };
  }

  async function submit() {
    if (busy) return;
    const text = input.value.trim();
    if (!text) {
      setStatus(t.ready, '');
      return;
    }
    busy = true;
    setStatus(t.working, 'busy');
    try {
      const result = await window.swoop.submit(text);
      const shown = format(result);
      setStatus(shown.text, shown.kind);
      input.value = '';
    } catch (err) {
      setStatus(`${t.error}: ${(err && err.message) || err}`, 'error');
    } finally {
      busy = false;
      input.focus();
    }
  }

  async function stop() {
    input.value = '';
    busy = false;
    setStatus(t.stopped, 'busy');
    try {
      await window.swoop.stop();
    } catch {
      /* main hides the bar on stop; nothing to report here */
    }
  }

  async function init() {
    let lang = 'en';
    try {
      const env = await window.swoop.env();
      if (env && env.lang === 'zh') lang = 'zh';
    } catch {
      lang = (navigator.language || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }
    t = STRINGS[lang];
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    input.placeholder = t.placeholder;
    input.setAttribute('aria-label', t.inputLabel);
    setStatus(t.ready, '');

    window.swoop.onShown(() => {
      busy = false;
      input.value = '';
      setStatus(t.ready, '');
      input.focus();
    });

    input.addEventListener('input', () => {
      if (!busy && statusEl.dataset.kind !== '') setStatus(t.ready, '');
    });

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submit();
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        stop();
      }
    });

    // Clicking the orb / status / empty bar returns the caret to the input without breaking drag.
    const focusInput = (event) => {
      if (event.target !== input) input.focus();
    };
    bar.addEventListener('click', focusInput);
    orb.addEventListener('click', focusInput);
    statusEl.addEventListener('click', focusInput);

    input.focus();
  }

  init();
})();
