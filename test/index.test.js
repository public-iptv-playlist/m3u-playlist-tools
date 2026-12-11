import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseM3U, validateM3U, toM3U, toJSON, toCSV, toURLList, mergePlaylists, countByGroup } from '../src/index.js';

const SAMPLE = `#EXTM3U
#EXTINF:-1 tvg-id="news.us" tvg-logo="https://example.com/n.png" group-title="News",Example News
https://example.com/news.m3u8
#EXTINF:-1 group-title="Sports",Sports, Live
http://example.com/sports.m3u8
`;

test('parses channels and attributes', () => {
  const ch = parseM3U(SAMPLE);
  assert.equal(ch.length, 2);
  assert.equal(ch[0].tvgId, 'news.us');
  assert.equal(ch[0].group, 'News');
  assert.equal(ch[1].name, 'Sports, Live');
});

test('strips a BOM', () => {
  assert.equal(parseM3U('﻿' + SAMPLE).length, 2);
});

test('validator flags BOM, missing header, orphan URL and duplicates', () => {
  const { issues } = validateM3U('﻿#EXTINF:-1,A\nhttps://a/1\nhttps://a/1\n#EXTINF:-1,B\n');
  const msgs = issues.map((i) => i.message).join(' | ');
  assert.match(msgs, /BOM/);
  assert.match(msgs, /Missing #EXTM3U/);
  assert.match(msgs, /without a preceding #EXTINF/);
  assert.match(msgs, /Duplicate stream URL/);
  assert.match(msgs, /has no stream URL/);
});

test('validator warns about http and passes a clean file', () => {
  const { issues, channels } = validateM3U(SAMPLE);
  assert.equal(channels.length, 2);
  assert.equal(issues.filter((i) => i.severity === 'error').length, 0);
  assert.equal(issues.filter((i) => /Insecure/.test(i.message)).length, 1);
});

test('round-trips through toM3U', () => {
  const again = parseM3U(toM3U(parseM3U(SAMPLE)));
  assert.deepEqual(again.map((c) => c.url), ['https://example.com/news.m3u8', 'http://example.com/sports.m3u8']);
});

test('converts to JSON, CSV and URL list', () => {
  const ch = parseM3U(SAMPLE);
  assert.equal(JSON.parse(toJSON(ch))[0].tvgId, 'news.us');
  assert.match(toCSV(ch), /"Sports, Live"/);
  assert.equal(toURLList(ch).trim().split('\n').length, 2);
});

test('merges and de-duplicates', () => {
  const b = '#EXTM3U\n#EXTINF:-1,Example News\nhttps://example.com/news.m3u8\n#EXTINF:-1,Other\nhttps://example.com/o.m3u8\n';
  const { channels, duplicates } = mergePlaylists([SAMPLE, b]);
  assert.equal(channels.length, 3);
  assert.equal(duplicates, 1);
});

test('counts by group', () => {
  assert.deepEqual(countByGroup(parseM3U(SAMPLE)), { News: 1, Sports: 1 });
});

test('ignores commas inside quoted attributes', () => {
  const ch = parseM3U('#EXTM3U\n#EXTINF:-1 http-user-agent="Mozilla/5.0 (KHTML, like Gecko)" group-title="News",Real Name, HD\nhttps://example.com/a.m3u8\n');
  assert.equal(ch[0].name, 'Real Name, HD');
  assert.equal(ch[0].group, 'News');
});

test('accepts a header with attributes such as x-tvg-url', () => {
  const { issues, hasHeader } = validateM3U('#EXTM3U x-tvg-url="https://example.com/epg.xml.gz"\n#EXTINF:-1,A\nhttps://example.com/a.m3u8\n');
  assert.equal(hasHeader, true);
  assert.equal(issues.filter((i) => i.severity === 'error').length, 0);
});
