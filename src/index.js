/**
 * m3u-playlist-tools: parse, validate, convert and merge M3U / M3U8 playlists.
 * Zero dependencies; runs in Node 18+ and in the browser.
 *
 * The same logic powers the free online tools at https://playlistm3u.com/m3u/
 */

/** @typedef {{ name: string, url: string, group: string, logo: string, tvgId: string, line?: number }} Channel */
/** @typedef {{ severity: 'error'|'warning', line: number, message: string }} Issue */

const URL_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;

function attr(line, name) {
  const m = line.match(new RegExp(name + '="([^"]*)"'));
  return m ? m[1] : '';
}

/** The display name: everything after the first comma that is outside quotes. */
function titleOf(line) {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ',' && !quoted) return line.slice(i + 1).trim();
  }
  return '';
}

function stripBOM(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Parse M3U text into channels. Lenient: skips entries without a stream URL.
 * @param {string} text
 * @returns {Channel[]}
 */
export function parseM3U(text) {
  const lines = stripBOM(String(text)).split(/\r?\n/);
  const out = [];
  let pending = null;
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (!line) return;
    if (line.startsWith('#EXTINF')) {
      pending = {
        name: titleOf(line),
        url: '',
        group: attr(line, 'group-title'),
        logo: attr(line, 'tvg-logo'),
        tvgId: attr(line, 'tvg-id'),
        line: idx + 1,
      };
    } else if (line.startsWith('#')) {
      // other directives (#EXTM3U, #EXTVLCOPT, #EXTGRP...) are ignored
    } else if (URL_RE.test(line) && pending) {
      pending.url = line;
      out.push(pending);
      pending = null;
    }
  });
  return out;
}

/**
 * Validate M3U text the way strict players (TiviMate, Kodi PVR) read it.
 * @param {string} text
 * @returns {{ channels: Channel[], issues: Issue[], hasHeader: boolean }}
 */
export function validateM3U(text) {
  text = String(text);
  const hadBOM = text.charCodeAt(0) === 0xfeff;
  const lines = stripBOM(text).split(/\r?\n/);
  const channels = [];
  const issues = [];
  const add = (severity, line, message) => issues.push({ severity, line, message });
  const hasHeader = lines.length > 0 && /^#EXTM3U(\s|$)/.test(lines[0].trim());
  if (hadBOM) add('error', 1, 'File starts with a BOM character before #EXTM3U; save as UTF-8 without BOM.');
  if (!hasHeader) add('error', 1, 'Missing #EXTM3U header on the first line.');
  const seen = new Map();
  let pending = null;
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    const n = idx + 1;
    if (!line) return;
    if (line.startsWith('#EXTINF')) {
      if (pending) add('error', n, `Two #EXTINF lines in a row (line ${pending.line} has no stream URL).`);
      if (!line.includes(',')) add('error', n, 'Malformed #EXTINF: missing comma before the channel name.');
      pending = {
        name: titleOf(line) || '(unnamed channel)',
        url: '',
        group: attr(line, 'group-title'),
        logo: attr(line, 'tvg-logo'),
        tvgId: attr(line, 'tvg-id'),
        line: n,
      };
    } else if (line.startsWith('#')) {
      // directive or comment
    } else if (URL_RE.test(line)) {
      if (/\s/.test(line)) add('warning', n, 'Whitespace inside the stream URL; encode spaces.');
      if (!/^https?:\/\//i.test(line)) add('warning', n, 'Non-HTTP stream protocol; only some players support it.');
      else if (/^http:\/\//i.test(line)) add('warning', n, 'Insecure http:// stream; prefer https:// when the host supports it.');
      if (seen.has(line)) add('warning', n, `Duplicate stream URL (first seen at line ${seen.get(line)}).`);
      else seen.set(line, n);
      if (pending) {
        pending.url = line;
        channels.push(pending);
        pending = null;
      } else {
        add('error', n, 'Stream URL without a preceding #EXTINF entry; players skip it.');
      }
    } else {
      add('error', n, 'Unrecognized line (not #EXTINF, a directive or a stream URL).');
    }
  });
  if (pending) add('error', pending.line, `Entry "${pending.name}" has no stream URL.`);
  return { channels, issues, hasHeader };
}

/** @param {Channel[]} channels */
export function toM3U(channels) {
  const body = channels.map((c) => {
    let attrs = '';
    if (c.tvgId) attrs += ` tvg-id="${c.tvgId}"`;
    if (c.logo) attrs += ` tvg-logo="${c.logo}"`;
    if (c.group) attrs += ` group-title="${c.group}"`;
    return `#EXTINF:-1${attrs},${c.name || ''}\n${c.url}`;
  });
  return '#EXTM3U\n' + body.join('\n') + (body.length ? '\n' : '');
}

/** @param {Channel[]} channels */
export function toJSON(channels) {
  return JSON.stringify(
    channels.map(({ name, group, logo, tvgId, url }) => ({ name, group, logo, tvgId, url })),
    null,
    2,
  );
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** @param {Channel[]} channels */
export function toCSV(channels) {
  const rows = [['name', 'group', 'logo', 'tvg_id', 'url']];
  for (const c of channels) rows.push([c.name, c.group, c.logo, c.tvgId, c.url].map(csvCell));
  return rows.map((r) => r.join(',')).join('\n') + '\n';
}

/** @param {Channel[]} channels */
export function toURLList(channels) {
  return channels.map((c) => c.url).join('\n') + (channels.length ? '\n' : '');
}

/**
 * Merge several playlists, dropping duplicate stream URLs (first one wins).
 * @param {string[]} texts M3U texts
 * @param {{ dedupeByName?: boolean }} [opts] also drop channels whose name repeats
 * @returns {{ channels: Channel[], duplicates: number }}
 */
export function mergePlaylists(texts, opts = {}) {
  const urls = new Set();
  const names = new Set();
  const channels = [];
  let duplicates = 0;
  for (const text of texts) {
    for (const c of parseM3U(text)) {
      const key = c.name.trim().toLowerCase();
      if (urls.has(c.url) || (opts.dedupeByName && key && names.has(key))) {
        duplicates++;
        continue;
      }
      urls.add(c.url);
      if (key) names.add(key);
      channels.push(c);
    }
  }
  return { channels, duplicates };
}

/**
 * Group channel counts by group-title.
 * @param {Channel[]} channels
 * @returns {Record<string, number>}
 */
export function countByGroup(channels) {
  const out = {};
  for (const c of channels) {
    const g = c.group || '(no group)';
    out[g] = (out[g] || 0) + 1;
  }
  return out;
}

export { probeURL, probeChannels, summarizeProbe } from './probe.js';
