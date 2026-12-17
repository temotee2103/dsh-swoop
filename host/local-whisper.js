/** Local whisper.cpp server STT: POST {url}/inference (multipart). Throws on any failure so /voice can fall back to DSH STT. */

// origin only (or trailing slash) -> append /inference; a url that already has a path is used as-is
function inferenceUrl(url) {
  const base = String(url || '').trim().replace(/\/+$/, '');
  try {
    const p = new URL(base).pathname;
    if (p && p !== '/') return base;
  } catch {}
  return base + '/inference';
}

export async function transcribeWithWhisper(wavBytes, url, language, timeoutMs = 8000, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const form = new FormData();
  form.append('file', new Blob([wavBytes], { type: 'audio/wav' }), 'audio.wav');
  form.append('response_format', 'json');
  const lang = typeof language === 'string' ? language.trim() : '';
  if (lang && lang !== 'auto') form.append('language', lang);
  const ms = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 8000;
  const res = await doFetch(inferenceUrl(url), { method: 'POST', body: form, signal: AbortSignal.timeout(ms) });
  if (!res || !res.ok) throw new Error('whisper HTTP ' + (res ? res.status : 'no response'));
  let data;
  try { data = await res.json(); } catch { throw new Error('whisper: invalid JSON response'); }
  if (!data || typeof data.text !== 'string') throw new Error('whisper: missing text in response');
  return { ok: true, text: data.text, engine: 'whisper' };
}
