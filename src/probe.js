/**
 * Dead-link checker: ask every stream URL in a playlist whether it answers.
 *
 * A stream counts as alive when its URL returns HTTP 2xx (after redirects)
 * within the timeout. That proves the server and the path exist right now;
 * it does not prove the video decodes, and a geo-blocked stream can look dead
 * from one country and alive from another.
 */

const DEFAULTS = { concurrency: 16, timeoutMs: 8000, userAgent: 'm3u-playlist-tools (+https://github.com/public-iptv-playlist/m3u-playlist-tools)' };

async function request(url, method, opts, fetchImpl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
  const started = Date.now();
  try {
    const res = await fetchImpl(url, {
      method,
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'User-Agent': opts.userAgent, ...(method === 'GET' ? { Range: 'bytes=0-1023' } : {}) },
    });
    // Free the socket: we only need the status line.
    if (res.body && typeof res.body.cancel === 'function') res.body.cancel().catch(() => {});
    return { status: res.status, ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Check one stream URL. Tries HEAD first; many IPTV servers reject HEAD
 * (405/403/400) but answer GET, so a non-2xx HEAD falls back to a ranged GET.
 * @param {string} url
 * @param {{ timeoutMs?: number, userAgent?: string, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<{ url: string, alive: boolean, status: number|null, ms: number|null, error: string|null }>}
 */
export async function probeURL(url, options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const fetchImpl = opts.fetchImpl || fetch;
  let last = { status: null, ms: null, error: null };
  for (const method of ['HEAD', 'GET']) {
    try {
      const r = await request(url, method, opts, fetchImpl);
      last = { status: r.status, ms: r.ms, error: null };
      if (r.status >= 200 && r.status < 300) return { url, alive: true, ...last };
    } catch (e) {
      last = { status: null, ms: null, error: e.name === 'AbortError' ? 'timeout' : (e.cause && e.cause.code) || e.message };
      if (last.error === 'timeout') break; // a server that hangs on HEAD will hang on GET too
    }
  }
  return { url, alive: false, ...last };
}

/**
 * Check every channel, a few at a time.
 * @param {import('./index.js').Channel[]} channels
 * @param {{ concurrency?: number, timeoutMs?: number, userAgent?: string, fetchImpl?: typeof fetch, onResult?: (r: object, done: number, total: number) => void }} [options]
 * @returns {Promise<Array<{ channel: object, alive: boolean, status: number|null, ms: number|null, error: string|null }>>}
 */
export async function probeChannels(channels, options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const results = new Array(channels.length);
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < channels.length) {
      const i = next++;
      const { url, ...r } = await probeURL(channels[i].url, opts);
      results[i] = { channel: channels[i], ...r };
      done++;
      if (opts.onResult) opts.onResult(results[i], done, channels.length);
    }
  }
  const n = Math.max(1, Math.min(opts.concurrency, channels.length));
  await Promise.all(Array.from({ length: n }, worker));
  return results;
}

/** Summarise probe results: totals plus alive count per group-title. */
export function summarizeProbe(results) {
  const byGroup = {};
  for (const r of results) {
    const g = r.channel.group || 'Ungrouped';
    byGroup[g] ??= { alive: 0, total: 0 };
    byGroup[g].total++;
    if (r.alive) byGroup[g].alive++;
  }
  const alive = results.filter((r) => r.alive).length;
  return { total: results.length, alive, dead: results.length - alive, byGroup };
}
