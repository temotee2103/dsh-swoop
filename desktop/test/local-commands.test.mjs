import test from 'node:test';
import assert from 'node:assert/strict';
import commands from '../local-commands.js';

const {
  parseLocalCommand,
  normalizeKeys,
  APP_ALIASES,
  SCROLL_STEP,
  SCROLL_BIT,
  SCROLL_MAX_STEPS,
  CONTEXT_TTL_MS,
  MAX_INPUT_LENGTH,
} = commands;

const NOW = 1_700_000_000_000;
const ctx = (over = {}) => ({ now: NOW, lastScroll: null, platform: 'win32', ...over });
const parse = (text, over) => parseLocalCommand(text, ctx(over));
const scroll = (dy) => ({ type: 'scroll', dy });
const lastScroll = (dir, age) => ({ lastScroll: { dir, at: NOW - age } });

test('exports: constants and canonical app ids', () => {
  assert.equal(SCROLL_STEP, 600);
  assert.equal(SCROLL_BIT, 240);
  assert.equal(SCROLL_MAX_STEPS, 20);
  assert.equal(CONTEXT_TTL_MS, 15000);
  assert.equal(MAX_INPUT_LENGTH, 4000);
  assert.deepEqual(new Set(Object.values(APP_ALIASES)), new Set(['downloads', 'files', 'calculator', 'notepad', 'settings']));
});

test('English scroll: down/up, step counts, case and extra whitespace', () => {
  assert.deepEqual(parse('scroll down'), scroll(-600));
  assert.deepEqual(parse('scroll up'), scroll(600));
  assert.deepEqual(parse('scroll down 3'), scroll(-1800));
  assert.deepEqual(parse('scroll up 2'), scroll(1200));
  assert.deepEqual(parse('  SCROLL   DOWN   4  '), scroll(-2400));
  assert.deepEqual(parse('Scroll Up 1'), scroll(600));
  assert.deepEqual(parse('scroll down a bit'), scroll(-240));
  assert.deepEqual(parse('scroll up a bit'), scroll(240));
  assert.deepEqual(parse('scroll down a little'), scroll(-240));
});

test('Chinese scroll: 向下/向上, optional 动, optional space before the count', () => {
  assert.deepEqual(parse('向下滚动'), scroll(-600));
  assert.deepEqual(parse('向下滚动 3'), scroll(-1800));
  assert.deepEqual(parse('向下滚动3'), scroll(-1800));
  assert.deepEqual(parse('向下滚 2'), scroll(-1200));
  assert.deepEqual(parse('下滚'), scroll(-600));
  assert.deepEqual(parse('向上滚动'), scroll(600));
  assert.deepEqual(parse('向上滚动 2'), scroll(1200));
  assert.deepEqual(parse('向上滚1'), scroll(600));
  assert.deepEqual(parse('上滚'), scroll(600));
  assert.deepEqual(parse('向下滚动一点'), scroll(-240));
  assert.deepEqual(parse('往下滚动一点'), scroll(-240));
  assert.deepEqual(parse('向上滚动一点'), scroll(240));
  assert.deepEqual(parse('往上滚动一点'), scroll(240));
});

test('Malay scroll: skrol bawah/atas, step counts and sikit', () => {
  assert.deepEqual(parse('skrol bawah'), scroll(-600));
  assert.deepEqual(parse('skrol atas'), scroll(600));
  assert.deepEqual(parse('skrol bawah 3'), scroll(-1800));
  assert.deepEqual(parse('skrol atas 2'), scroll(1200));
  assert.deepEqual(parse('skrol ke bawah 2'), scroll(-1200));
  assert.deepEqual(parse('SKROL BAWAH 5'), scroll(-3000));
  assert.deepEqual(parse('skrol bawah sikit'), scroll(-240));
  assert.deepEqual(parse('skrol atas sikit'), scroll(240));
});

test('context: direction-less "a bit more" repeats a scroll within 15 s', () => {
  assert.deepEqual(parse('再滚动一点', lastScroll('up', 0)), scroll(240));
  assert.deepEqual(parse('再滚动一点', lastScroll('down', 1000)), scroll(-240));
  assert.deepEqual(parse('再滚一点', lastScroll('up', 14999)), scroll(240));
  assert.deepEqual(parse('多滚一点', lastScroll('up', 100)), scroll(240));
  assert.deepEqual(parse('sikit lagi', lastScroll('up', 1000)), scroll(240));
  assert.deepEqual(parse('sikit lagi', lastScroll('down', 1000)), scroll(-240));
  assert.deepEqual(parse('skrol sikit lagi', lastScroll('up', 2000)), scroll(240));
  assert.deepEqual(parse('skrol lagi', lastScroll('up', 2000)), scroll(240));
  assert.deepEqual(parse('scroll a bit more', lastScroll('up', 1000)), scroll(240));
  assert.deepEqual(parse('scroll more', lastScroll('down', 1000)), scroll(-240));
});

test('context: expired (>= 15000 ms), missing, malformed or future context falls back to down', () => {
  assert.deepEqual(parse('再滚动一点', lastScroll('up', 15000)), scroll(-240));
  assert.deepEqual(parse('再滚动一点', lastScroll('up', 20000)), scroll(-240));
  assert.deepEqual(parse('再滚动一点', lastScroll('up', -5000)), scroll(-240)); // timestamp in the future
  assert.deepEqual(parse('再滚动一点'), scroll(-240));
  assert.deepEqual(parseLocalCommand('sikit lagi'), scroll(-240));
  assert.deepEqual(parse('sikit lagi', { lastScroll: { dir: 'left', at: NOW - 10 } }), scroll(-240));
  assert.deepEqual(parse('sikit lagi', { lastScroll: { dir: 'up', at: NaN } }), scroll(-240));
  assert.deepEqual(parse('sikit lagi', { lastScroll: null }), scroll(-240));
  assert.deepEqual(parseLocalCommand('再滚动一点', { now: NaN, lastScroll: { dir: 'up', at: NOW } }), scroll(-240));
});

test('context: explicit direction wins over the remembered direction', () => {
  assert.deepEqual(parse('scroll down a bit', lastScroll('up', 100)), scroll(-240));
  assert.deepEqual(parse('scroll up a bit', lastScroll('down', 100)), scroll(240));
});

test('context: parser is pure and never mutates a frozen context', () => {
  const context = Object.freeze({
    now: NOW,
    lastScroll: Object.freeze({ dir: 'up', at: NOW - 5 }),
    platform: 'win32',
  });
  assert.deepEqual(parseLocalCommand('再滚动一点', context), scroll(240));
  assert.deepEqual(parseLocalCommand('再滚动一点', context), scroll(240));
  assert.equal(context.lastScroll.at, NOW - 5);
});

test('click and double click in all three languages', () => {
  for (const s of ['click', 'klik', '点击', '单击', '点一下', 'CLICK']) {
    assert.deepEqual(parse(s), { type: 'click', count: 1 }, s);
  }
  for (const s of ['double click', 'double-click', 'doubleclick', 'Double Click', 'klik dua kali', '双击']) {
    assert.deepEqual(parse(s), { type: 'click', count: 2 }, s);
  }
  assert.equal(parse('click twice'), null);
  assert.equal(parse('triple click'), null);
});

test('type: keeps text verbatim (case, Unicode, inner spacing) across languages', () => {
  assert.deepEqual(parse('type hello world'), { type: 'type', text: 'hello world' });
  assert.deepEqual(parse('type   hello   world  '), { type: 'type', text: 'hello   world' });
  assert.deepEqual(parse('TYPE Hello World'), { type: 'type', text: 'Hello World' });
  assert.deepEqual(parse('type 你好 😀'), { type: 'type', text: '你好 😀' });
  assert.deepEqual(parse('输入 你好，世界！'), { type: 'type', text: '你好，世界！' });
  assert.deepEqual(parse('打字 Hello 世界'), { type: 'type', text: 'Hello 世界' });
  assert.deepEqual(parse('taip Selamat pagi'), { type: 'type', text: 'Selamat pagi' });
  assert.deepEqual(parse('type  spaced\ttext '), { type: 'type', text: 'spaced\ttext' });
});

test('type: missing text or keyword-inside-a-word is not a command', () => {
  assert.equal(parse('type'), null);
  assert.equal(parse('type   '), null);
  assert.equal(parse('typewriter'), null);
  assert.equal(parse('typing hello'), null);
  assert.equal(parse('输入'), null);
  assert.equal(parse('输入法 你好'), null);
  assert.equal(parse('taip'), null);
});

test('show label in all three languages; empty label rejected', () => {
  assert.deepEqual(parse('show label Hello 世界'), { type: 'label', text: 'Hello 世界' });
  assert.deepEqual(parse('show   label   Hi there'), { type: 'label', text: 'Hi there' });
  assert.deepEqual(parse('SHOW LABEL Big'), { type: 'label', text: 'Big' });
  assert.deepEqual(parse('显示标签 你好'), { type: 'label', text: '你好' });
  assert.deepEqual(parse('显示文字 完成了'), { type: 'label', text: '完成了' });
  assert.deepEqual(parse('tunjuk label Hai'), { type: 'label', text: 'Hai' });
  assert.deepEqual(parse('papar label Hai'), { type: 'label', text: 'Hai' });
  assert.equal(parse('show label'), null);
  assert.equal(parse('show label   '), null);
  assert.equal(parse('label hi'), null);
  assert.equal(parse('show labels hi'), null);
  assert.equal(parse('显示标签'), null);
});

test('press: normalises chords; primary maps to ctrl on win32/linux and cmd on macOS', () => {
  assert.deepEqual(parse('press ctrl+c'), { type: 'press', keys: 'ctrl+c' });
  assert.deepEqual(parse('press primary+c'), { type: 'press', keys: 'ctrl+c' });
  assert.deepEqual(parse('press primary+c', { platform: 'darwin' }), { type: 'press', keys: 'cmd+c' });
  assert.deepEqual(parse('press primary+p', { platform: 'darwin' }), { type: 'press', keys: 'cmd+p' });
  assert.deepEqual(parse('press primary+p', { platform: 'linux' }), { type: 'press', keys: 'ctrl+p' });
  assert.deepEqual(parse('press primary+shift+t'), { type: 'press', keys: 'ctrl+shift+t' });
  assert.deepEqual(parse('press Ctrl + Alt + Delete'), { type: 'press', keys: 'ctrl+alt+delete' });
  assert.deepEqual(parse('press enter'), { type: 'press', keys: 'enter' });
  assert.deepEqual(parse('press return'), { type: 'press', keys: 'enter' });
  assert.deepEqual(parse('press escape'), { type: 'press', keys: 'esc' });
  assert.deepEqual(parse('press control+v'), { type: 'press', keys: 'ctrl+v' });
  assert.deepEqual(parse('press win+d'), { type: 'press', keys: 'win+d' });
  assert.deepEqual(parse('press f5'), { type: 'press', keys: 'f5' });
  assert.deepEqual(parse('press f12'), { type: 'press', keys: 'f12' });
  assert.deepEqual(parse('press a'), { type: 'press', keys: 'a' });
  assert.deepEqual(parse('按键 primary+v'), { type: 'press', keys: 'ctrl+v' });
  assert.deepEqual(parse('按下 ctrl+z'), { type: 'press', keys: 'ctrl+z' });
  assert.deepEqual(parse('按 shift+tab'), { type: 'press', keys: 'shift+tab' });
  assert.deepEqual(parse('tekan primary+s'), { type: 'press', keys: 'ctrl+s' });
  assert.deepEqual(parse('tekan primary+s', { platform: 'darwin' }), { type: 'press', keys: 'cmd+s' });
});

test('press: malformed or unknown chords are rejected', () => {
  for (const s of [
    'press', 'press   ', 'press ctrl+', 'press +c', 'press ctrl++c', 'press foo+c',
    'press ctrl+foo', 'press f13', 'press f0', 'press ctrl+ä', 'press the button', '按键', 'tekan',
  ]) {
    assert.equal(parse(s), null, s);
  }
  assert.equal(normalizeKeys(123, 'win32'), null);
  assert.equal(normalizeKeys('primary+c', undefined), 'ctrl+c');
  assert.equal(normalizeKeys('primary+c', 'darwin'), 'cmd+c');
  assert.equal(normalizeKeys('shift+tab', 'win32'), 'shift+tab');
});

test('screenshot in all three languages', () => {
  for (const s of [
    'screenshot', 'Screenshot', 'take screenshot', 'take a screenshot', 'capture screen', 'capture the screen',
    '截图', '截屏', '屏幕截图', 'tangkap layar', 'tangkapan layar', 'tangkapan skrin', 'tangkap skrin', 'skrin tangkapan',
  ]) {
    assert.deepEqual(parse(s), { type: 'screenshot' }, s);
  }
  assert.equal(parse('screenshot please'), null);
  assert.equal(parse('截图给我'), null);
});

test('open app: English, Chinese and Malay aliases map to canonical ids', () => {
  const cases = [
    ['open calculator', 'calculator'], ['open calc', 'calculator'], ['open notepad', 'notepad'],
    ['open downloads', 'downloads'], ['open download folder', 'downloads'], ['open files', 'files'],
    ['open file explorer', 'files'], ['open explorer', 'files'], ['open settings', 'settings'], ['OPEN CALCULATOR', 'calculator'],
    ['打开计算器', 'calculator'], ['打开 计算器', 'calculator'], ['打开记事本', 'notepad'], ['打开设置', 'settings'],
    ['打开下载', 'downloads'], ['打开下载文件夹', 'downloads'], ['打开文件', 'files'], ['打开资源管理器', 'files'], ['开启计算器', 'calculator'],
    ['buka kalkulator', 'calculator'], ['buka notepad', 'notepad'], ['buka muat turun', 'downloads'],
    ['buka fail', 'files'], ['buka tetapan', 'settings'], ['BUKA KALKULATOR', 'calculator'],
  ];
  for (const [input, app] of cases) {
    assert.deepEqual(parse(input), { type: 'open', app }, input);
  }
  for (const s of ['open chrome', 'open', 'buka', '打开', '打开不存在', 'opencalculator', 'open the calculator', 'open calculator please', 'buka kalkulator sekarang']) {
    assert.equal(parse(s), null, s);
  }
});

test('scroll count bounds: clamped to 1..20', () => {
  assert.deepEqual(parse('scroll down 0'), scroll(-600));
  assert.deepEqual(parse('scroll down 1'), scroll(-600));
  assert.deepEqual(parse('scroll down 20'), scroll(-12000));
  assert.deepEqual(parse('scroll down 21'), scroll(-12000));
  assert.deepEqual(parse('scroll down 999999'), scroll(-12000));
  assert.deepEqual(parse('scroll up 0'), scroll(600));
  assert.deepEqual(parse('scroll up 25'), scroll(12000));
  assert.deepEqual(parse('scroll down 03'), scroll(-1800));
  assert.deepEqual(parse('向下滚动 0'), scroll(-600));
  assert.deepEqual(parse('向下滚动 99'), scroll(-12000));
  assert.deepEqual(parse('skrol atas 0'), scroll(600));
  assert.deepEqual(parse('skrol atas 99'), scroll(12000));
  assert.deepEqual(parse('scroll down 9007199254740993'), scroll(-12000));
});

test('scroll count: non-integer, negative, missing or unknown direction rejected', () => {
  for (const s of [
    'scroll down 3.5', 'scroll down -2', 'scroll down abc', 'scroll down 3x', 'scroll down 三',
    'scroll 3', 'scroll', 'scroll sideways', 'scroll down up', 'scroll down 1e3', 'scroll down ３',
    '向下滚动 -1', '向下滚动 2.5', '向下滚动 很多', 'skrol bawah abc', 'skrol 3',
  ]) {
    assert.equal(parse(s), null, s);
  }
});

test('invalid input returns null and never throws', () => {
  for (const bad of [null, undefined, 42, true, {}, [], () => {}, '', '   ', '\n\t', 'hello', 'what is the weather in Tokyo', '帮我写一篇文章', 'click twice', 'open the pod bay doors', 'type: hello']) {
    assert.equal(parseLocalCommand(bad, ctx()), null, String(bad));
  }
  assert.equal(parse(' ' + ' '.repeat(5000)), null);
});

test('input length limit: 4000 characters is the boundary', () => {
  const atLimit = 'type ' + 'a'.repeat(MAX_INPUT_LENGTH - 5);
  assert.equal(atLimit.length, 4000);
  const ok = parse(atLimit);
  assert.equal(ok.type, 'type');
  assert.equal(ok.text.length, 3995);
  assert.equal(parse('type ' + 'a'.repeat(MAX_INPUT_LENGTH - 4)), null);
  assert.equal(parse('type ' + 'a'.repeat(5000)), null);
});

test('results are plain JSON-safe objects', () => {
  for (const s of ['scroll down 2', 'click', 'type hi', 'press primary+c', 'show label hi', 'screenshot', 'open calculator']) {
    const cmd = parse(s);
    assert.ok(cmd && typeof cmd === 'object');
    assert.deepEqual(JSON.parse(JSON.stringify(cmd)), cmd);
  }
});
