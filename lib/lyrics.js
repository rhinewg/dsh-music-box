/**
 * Shared LRC parsing helpers (host side).
 *
 * The browser client keeps a mirrored copy inside client.js (it is a single
 * artifact and cannot import this module), so tests keep the two in sync: see
 * the parity test in tests/client-logic.test.js which runs identical fixtures
 * through both implementations.
 */

/** Parse LRC-style lyrics into timed lines; unsynced text yields t=null lines. */
export function parseLyrics(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const parsed = [];
  let synced = false;
  const tagRe = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,2}))?\]/g;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const times = [...line.matchAll(tagRe)];
    const body = line.replace(tagRe, '').trim();
    if (times.length && body) {
      synced = true;
      for (const m of times) {
        const frac = m[3] ? Number(m[3]) / (m[3].length === 2 ? 100 : 1000) : 0;
        parsed.push({ t: Number(m[1]) * 60 + Number(m[2]) + frac, text: body });
      }
    } else {
      parsed.push({ t: null, text: line });
    }
  }
  parsed.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
  return { synced, lines: parsed };
}

/** Index of the timed line active at position seconds (-1 when none yet). */
export function activeLyricIndex(lines, position) {
  let idx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const t = lines[i].t;
    if (t === null) continue;
    if (t <= position) idx = i;
    else break;
  }
  return idx;
}

/** Return the synced lyric line active at position seconds ('' when none). */
export function lyricLineAt(text, position) {
  const { lines } = parseLyrics(text);
  let best = '';
  let bestT = -1;
  for (const line of lines) {
    if (line.t === null) continue;
    if (line.t <= position && line.t >= bestT) { bestT = line.t; best = line.text; }
  }
  return best;
}