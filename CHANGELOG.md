# Changelog

## 1.1.1 (2026-12-11)

- Fix: `check` reported "Missing #EXTM3U header" for headers that carry attributes, such as `#EXTM3U x-tvg-url="..."` used by iptv-org and most providers.

## 1.1.0 (2026-12-11)

- New `probe` command and `probeChannels` / `probeURL` / `summarizeProbe` API: test every stream URL in a playlist, report dead links, and write a playlist with only the working channels (`--alive-out`).
- Fix: channel names were cut short when an attribute value contained a comma, for example `http-user-agent="... (KHTML, like Gecko) ..."` in iptv-org playlists. Names are now taken from the first comma outside quotes.

## 1.0.0

- First release: parse, validate, convert (JSON, CSV, URL list, M3U) and merge playlists; group counts; CLI.
