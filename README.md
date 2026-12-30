# Media search for HFS

Search audio files by their existing title, artist, album, genre, musical key and BPM tags, or by duration. Text matching is a case-insensitive substring within title, artist, album and genre. Filenames are a separate HFS search filter.

Requires HFS 3.5.0-alpha2 or newer and Node.js 22 or newer.

## Installation

Once published, open HFS Admin → Plugins → Get more, search for **Media search**, and install it.
Open frontend **Search → More filters → Media tags** to combine text, duration, musical key and BPM filters. Duration bounds accept seconds, `m:ss` or `h:mm:ss` (for example `3:00` to `5:00`). Duration also works on audio without tags. Key matches the complete stored value regardless of case (for example `Am` or `8A`). Duration and BPM bounds are inclusive and optional. BPM accepts positive numbers such as `128` or `128.5`.
Use the **Options button on this plugin's row** in Admin's installed plugins list to clean old index records.

MP3 (ID3), FLAC, Ogg/Opus, M4A/M4B, AAC, WAV, AIFF and WMA are recognized. Key and BPM support depends on how the tags are stored, such as embedded ID3 in WAV or Vorbis comments in FLAC. Files missing a requested tag do not match. If a trailing APEv2 tag is damaged, the plugin retries with the leading ID3v2 tags. Files that still cannot be read cause partial results and can be retried by repeating the search.
The plugin reads existing metadata; it never edits the audio or its tags. FFmpeg is not required. The parser is bundled for the server only; no parsing library is downloaded by the browser.

## Index and partial results

Tags and duration are stored persistently by physical path, modification time and file size. Unchanged files reuse the index across plugin/server restarts. Older records are refreshed in the background so they can answer key and BPM searches. Changes that preserve both timestamp and size cannot be detected.

With Directory cache enabled, completed directory snapshots and watcher updates feed a serial background queue. A plugin started after the cache is built receives existing directories too.
Without Directory cache, only media-tag searches discover and queue candidates; browsing and name-only searches do not parse files.

Searches return available matches immediately and flag partial results while data is missing. Files whose duration cannot be determined remain partial for duration searches. The field shows updates or errors, with **Repeat search** when needed; there is no idle message. An idle queue is not proof that every shared file was indexed. ZIP searches apply the same criterion and may also be partial.

The parser may read the entire audio file when necessary to determine duration; this runs in the background queue.

HFS still checks the user's VFS permissions. Private paths, tags and index counts are not exposed through the public status API. The plugin's storage is excluded.

Records never expire automatically, so disconnected drives retain their tags. In the plugin's **Options**, choose a filesystem root and click **Clean removed files**. Only Admin users may clean. A successful directory read must prove absence; offline or unreadable trees are retained. File contents are never deleted.

Stopping the plugin discards queued work and waits for the active file parser to finish; no record is published after stopping.

## Languages

English and Italian are included for search and Admin controls. HFS's selected language is used with English fallback. Add a `dist/hfs-lang-XX.json` file using the existing `mediaTags_` keys and preserving placeholders.

## Development

Run `npm ci` and `npm run build`. The build bundles `music-metadata` and includes dependency license notices in `dist/THIRD_PARTY_LICENSES.txt`. All distributed files live under `dist/`.

For a local checkout, link `dist` into `~/.hfs/plugins/media-search`, then enable it in Admin.
Run `npm test` with a built HFS checkout at `../../hfs`, or set `HFS_ROOT`. Integration fixtures use real tagged audio generated with FFmpeg (needed for tests only).

Run `npm install` and `npx playwright install` once, then `npm run test-ui` for browser integration tests.
These tests use this repository’s `dist` and a built HFS checkout at `../../hfs`; set `HFS_ROOT` to use another checkout.
