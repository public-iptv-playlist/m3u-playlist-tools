import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { parseM3U, probeURL, probeChannels, summarizeProbe } from '../src/index.js';

let server;
let base;

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/ok.m3u8') return res.writeHead(200).end('#EXTM3U');
    if (req.url === '/no-head.m3u8') return req.method === 'HEAD' ? res.writeHead(405).end() : res.writeHead(206).end('x');
    if (req.url === '/moved') return res.writeHead(302, { Location: '/ok.m3u8' }).end();
    if (req.url === '/slow') return; // never answers
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.closeAllConnections() || server.close());

test('a 200 stream is alive', async () => {
  const r = await probeURL(`${base}/ok.m3u8`);
  assert.equal(r.alive, true);
  assert.equal(r.status, 200);
});

test('falls back to GET when HEAD is rejected', async () => {
  const r = await probeURL(`${base}/no-head.m3u8`);
  assert.equal(r.alive, true);
  assert.equal(r.status, 206);
});

test('follows redirects', async () => {
  assert.equal((await probeURL(`${base}/moved`)).alive, true);
});

test('404 is dead', async () => {
  const r = await probeURL(`${base}/gone.m3u8`);
  assert.equal(r.alive, false);
  assert.equal(r.status, 404);
});

test('a hanging server times out', async () => {
  const r = await probeURL(`${base}/slow`, { timeoutMs: 300 });
  assert.equal(r.alive, false);
  assert.equal(r.error, 'timeout');
});

test('probes a playlist and summarises by group', async () => {
  const channels = parseM3U(`#EXTM3U
#EXTINF:-1 group-title="News",A
${base}/ok.m3u8
#EXTINF:-1 group-title="News",B
${base}/gone.m3u8
#EXTINF:-1 group-title="Sports",C
${base}/no-head.m3u8
`);
  const results = await probeChannels(channels, { concurrency: 2, timeoutMs: 1000 });
  assert.deepEqual(results.map((r) => r.alive), [true, false, true]);
  const s = summarizeProbe(results);
  assert.equal(s.alive, 2);
  assert.deepEqual(s.byGroup.News, { alive: 1, total: 2 });
  assert.deepEqual(s.byGroup.Sports, { alive: 1, total: 1 });
});
