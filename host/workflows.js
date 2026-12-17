/** Local workflow recording: command parser + atomic JSON store in ~/.dsh/swoop-workflows.json. */
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function defaultWorkflowsPath() {
  return path.join(os.homedir(), '.dsh', 'swoop-workflows.json');
}

/**
 * Match workflow control phrases (checked before ordinary local commands):
 *   save workflow <name> | end workflow | run workflow <name> | run <name> | list workflows
 * Shapes: {kind:'save'|'run', name} | {kind:'end'} | {kind:'list'} | null
 */
export function matchWorkflowCommand(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim().replace(/\s+/g, ' ').replace(/[。.!！?？]+$/g, '').trim();
  if (!t) return null;
  let m = t.match(/^save\s+workflow\s+(.+)$/i);
  if (m) return m[1].trim() ? { kind: 'save', name: m[1].trim() } : null;
  if (/^end\s+workflow$/i.test(t)) return { kind: 'end' };
  m = t.match(/^run\s+workflow\s+(.+)$/i);
  if (m) return m[1].trim() ? { kind: 'run', name: m[1].trim() } : null;
  if (/^list\s+workflows$/i.test(t)) return { kind: 'list' };
  m = t.match(/^run\s+(.+)$/i);
  if (m) {
    const name = m[1].trim();
    if (name && !/^workflow$/i.test(name)) return { kind: 'run', name };
  }
  return null;
}

/** Read the workflow store; a missing, corrupt or non-object file degrades to {}. */
export function readWorkflows(file) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  return {};
}

function writeWorkflows(file, data) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    renameSync(tmp, file);
  } catch (err) {
    try { unlinkSync(tmp); } catch {}
    throw err;
  }
}

/** Save (or overwrite) one named workflow atomically. */
export function saveWorkflow(file, name, steps) {
  const all = readWorkflows(file);
  all[name] = (Array.isArray(steps) ? steps : []).map((s) => ({ ...s }));
  writeWorkflows(file, all);
}
