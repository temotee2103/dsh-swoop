/** Persistent Swoop settings: ~/.dsh/dsh-swoop-settings.json (atomic writes, cached in memory). */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  autoListen: true,
  wakeWord: '',
  vadThreshold: 0.022,
  endSilenceMs: 1400,
  minSpeechMs: 350,
  maxUtteranceMs: 45000,
  ttsEnabled: true,
  memoryEnabled: true,
  whisperUrl: '',
  realtimeMode: 'off',
  realtimeModel: 'gpt-realtime-2.1-mini',
  language: 'auto',
  modelMode: 'follow',
  provider: '',
  model: '',
  reasoningEffort: 'low',
  maxTokensPerStep: 140,
  screenshotWidth: 1100,
  screenshotQuality: 60,
  gridOverlay: true,
  maxTokensPerTask: 0,
  maxModelCalls: 0,
  maxSteps: 24,
  taskTimeoutSec: 120,
  noChangeStopSteps: 4,
  sameActionStopCount: 3,
  confirmMode: 'risky',
  blockedApps: [],
  emergencyHotkey: 'Ctrl+Alt+Esc',
  uiLanguage: 'auto',
  orbSize: 58,
  reduceMotion: false,
  showStatusChip: true,
});

export const SETTINGS_FILE = path.join(os.homedir(), '.dsh', 'dsh-swoop-settings.json');

const bool = { kind: 'boolean' };
const num = (min, max, int = false) => ({ kind: 'number', min, max, int });
const str = (max = 200, values = null) => ({ kind: 'string', max, values });

const RULES = {
  enabled: bool,
  autoListen: bool,
  wakeWord: str(64),
  vadThreshold: num(0.008, 0.08),
  endSilenceMs: num(500, 4000, true),
  minSpeechMs: num(50, 5000, true),
  maxUtteranceMs: num(5000, 120000, true),
  ttsEnabled: bool,
  memoryEnabled: bool,
  whisperUrl: str(300),
  realtimeMode: str(8, ['off', 'openai']),
  realtimeModel: str(64),
  language: str(8, ['auto', 'zh', 'en', 'ms']),
  modelMode: str(8, ['follow', 'custom']),
  provider: str(200),
  model: str(200),
  reasoningEffort: str(8, ['low', 'medium', 'high']),
  maxTokensPerStep: num(64, 800, true),
  screenshotWidth: num(600, 1920, true),
  screenshotQuality: num(30, 90, true),
  gridOverlay: bool,
  maxTokensPerTask: num(0, 5000000, true),
  maxModelCalls: num(0, 500, true),
  maxSteps: num(1, 60, true),
  taskTimeoutSec: num(20, 600, true),
  noChangeStopSteps: num(1, 50, true),
  sameActionStopCount: num(1, 20, true),
  confirmMode: str(8, ['risky', 'all', 'never']),
  blockedApps: { kind: 'stringArray', maxItems: 100, maxLen: 200 },
  emergencyHotkey: str(100),
  uiLanguage: str(8, ['auto', 'zh', 'en']),
  orbSize: num(40, 96, true),
  reduceMotion: bool,
  showStatusChip: bool,
};

function clone(settings) {
  return { ...settings, blockedApps: settings.blockedApps.slice() };
}

function defaults() {
  return { ...DEFAULT_SETTINGS, blockedApps: [] };
}

/** Validated value, or undefined when the value must be ignored. */
function clean(rule, value) {
  if (!rule) return undefined;
  if (rule.kind === 'boolean') return typeof value === 'boolean' ? value : undefined;
  if (rule.kind === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
    const n = Math.min(rule.max, Math.max(rule.min, value));
    return rule.int ? Math.round(n) : n;
  }
  if (rule.kind === 'string') {
    if (typeof value !== 'string') return undefined;
    if (rule.values && rule.values.indexOf(value) < 0) return undefined;
    return value.trim().slice(0, rule.max);
  }
  if (rule.kind === 'stringArray') {
    if (!Array.isArray(value)) return undefined;
    return value
      .filter((x) => typeof x === 'string')
      .map((x) => x.trim().slice(0, rule.maxLen))
      .filter(Boolean)
      .slice(0, rule.maxItems);
  }
  return undefined;
}

/** Known keys only; bad values and unknown keys are ignored. */
function applyPatch(base, patch) {
  const out = clone(base);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return out;
  for (const key of Object.keys(RULES)) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
    const value = clean(RULES[key], patch[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function readFileSettings() {
  try {
    if (!existsSync(SETTINGS_FILE)) return {};
    const parsed = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8').replace(/^\uFEFF/, ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

function writeAtomic(settings) {
  const dir = path.dirname(SETTINGS_FILE);
  mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.dsh-swoop-settings.${process.pid}.${Date.now()}.tmp`);
  try {
    writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n', 'utf8');
    renameSync(tmp, SETTINGS_FILE);
  } catch (err) {
    try { unlinkSync(tmp); } catch {}
    throw err;
  }
}

let cache = null;
const subscribers = new Set();

export function getSettings() {
  if (!cache) cache = applyPatch(defaults(), readFileSettings());
  return clone(cache);
}

export function updateSettings(patch) {
  const current = getSettings();
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return current;
  const next = applyPatch(current, patch);
  writeAtomic(next);
  cache = next;
  for (const fn of Array.from(subscribers)) {
    try { fn(clone(next)); } catch {}
  }
  return clone(next);
}

export function subscribeSettings(fn) {
  if (typeof fn !== 'function') return () => {};
  subscribers.add(fn);
  return () => { subscribers.delete(fn); };
}
