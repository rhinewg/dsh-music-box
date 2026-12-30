// Node-side tests for the pure client-side logic (M3U parsing/matching, search
// filtering, sorting). client.js is a single browser artifact loaded through
// window.__ModuleLoader__; to test its real code without a browser or a build
// step, we run its factory here with a mocked module loader + React, then pull
// the pure functions out via the factory's __testables hook. This exercises the
// exact code the browser runs — no duplicated logic, no drift.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { lyricLineAt as hostLineAt, parseLyrics as hostParse } from "../lib/lyrics.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(path.join(root, "client.js"), "utf8");

let factory = null;
const fakeWindow = { __ModuleLoader__: { load(config) { factory = config.factory; } } };
new Function("window", source)(fakeWindow);
assert.equal(typeof factory, "function", "client.js should register a lazy factory");

const mockReact = {
  createElement: () => null,
  useState: () => [null, () => {}],
  useEffect: () => {},
  useRef: () => ({ current: null }),
  useMemo: (fn) => fn(),
  useId: () => "id",
  useSyncExternalStore: () => null,
};
const mod = factory((id) => (id === "react" ? mockReact : {}));
const T = mod && mod.__testables;
assert.ok(T && typeof T.parseM3u === "function", "factory should expose __testables pure logic");

const TRACKS = [
  { id: "t1", originalName: "Canon in D.mp3", title: "Canon in D", artist: "Pachelbel" },
  { id: "t2", originalName: "rec0001.wav", title: "Rec 0001", artist: "" },
  { id: "t3", originalName: "aria.flac", title: "Aria", artist: "Handel", album: "Music" },
];

test("parseM3u parses EXTINF entries, tolerating comments, blanks and CRLF", () => {
  const text = [
    "#EXTM3U",
    "# a comment",
    "",
    "#EXTINF:200,Canon in D",
    "/music/Canon in D.mp3",
    "#EXTINF:-1",
    "rec0001.wav",
    "#EXTINF:180,Aria",
    "aria.flac",
    "",
  ].join("\r\n");
  const entries = T.parseM3u(text);
  assert.equal(entries.length, 3);
  assert.deepEqual(entries[0], { duration: 200, title: "Canon in D", path: "/music/Canon in D.mp3" });
  assert.equal(entries[1].duration, null);
  assert.equal(entries[1].path, "rec0001.wav");
  assert.equal(entries[2].duration, 180);
  assert.equal(entries[2].title, "Aria");
});

test("parseM3u ignores comment/blank-only input and null, treats plain lines as paths", () => {
  assert.deepEqual(T.parseM3u("# only comment\n\n   \n"), []);
  assert.deepEqual(T.parseM3u(null), []);
  const entries = T.parseM3u("justsomefile.mp3");
  assert.equal(entries.length, 1);
  assert.equal(entries[0].path, "justsomefile.mp3");
  assert.equal(entries[0].duration, null);
});

test("matchEntries matches by basename, dedupes, and reports unmatched", () => {
  const entries = [
    { duration: 200, title: "Canon", path: "/x/canon in d.mp3" },
    { duration: null, title: "Rec", path: "rec0001.wav" },
    { duration: 10, title: "Ghost", path: "/y/ghost.mp3" },
    { duration: 10, title: "Canon dup", path: "other/Canon in D.mp3" },
  ];
  const result = T.matchEntries(entries, TRACKS);
  assert.deepEqual(result.matchedIds, ["t1", "t2"]);
  assert.equal(result.matched, 2);
  assert.deepEqual(result.unmatched, ["Ghost"]);
});

test("matchEntries tolerates empty entries and empty library", () => {
  assert.deepEqual(T.matchEntries([], TRACKS), { matchedIds: [], matched: 0, unmatched: [] });
  assert.deepEqual(
    T.matchEntries([{ path: "a.mp3", title: "A" }], []),
    { matchedIds: [], matched: 0, unmatched: ["A"] },
  );
});

test("filterTracks is case-insensitive across title/artist/album/originalName", () => {
  assert.equal(T.filterTracks(TRACKS, "").length, 3);
  assert.equal(T.filterTracks(TRACKS, "   ").length, 3);
  assert.deepEqual(T.filterTracks(TRACKS, "HANDEL").map((t) => t.id), ["t3"]);
  assert.deepEqual(T.filterTracks(TRACKS, "rec").map((t) => t.id), ["t2"]);
  assert.deepEqual(T.filterTracks(TRACKS, "pachelbel").map((t) => t.id), ["t1"]);
  assert.deepEqual(T.filterTracks(TRACKS, "zzz"), []);
});

test("sortTracks orders by title / artist / duration and leaves 'recent' untouched", () => {
  assert.deepEqual(T.sortTracks(TRACKS, "title", "en", "?").map((t) => t.id), ["t3", "t1", "t2"]);
  assert.deepEqual(
    T.sortTracks(TRACKS, "artist", "en", "").map((t) => t.id),
    ["t2", "t3", "t1"],
  );
  assert.deepEqual(
    T.sortTracks(
      [{ id: "a", durationSec: 10 }, { id: "b", durationSec: 300 }, { id: "c", durationSec: 60 }],
      "duration", "en", "?",
    ).map((t) => t.id),
    ["b", "c", "a"],
  );
  assert.deepEqual(T.sortTracks(TRACKS, "recent", "en", "?").map((t) => t.id), ["t1", "t2", "t3"]);
});

test("lyricLineAt picks the synced line active at a position", () => {
  const lrc = "[00:00.00]第一行\n[00:12.50]第二行\n[00:30.00]第三行";
  assert.equal(T.lyricLineAt(lrc, 0), "第一行");
  assert.equal(T.lyricLineAt(lrc, 5), "第一行");
  assert.equal(T.lyricLineAt(lrc, 12.4), "第一行");
  assert.equal(T.lyricLineAt(lrc, 13), "第二行");
  assert.equal(T.lyricLineAt(lrc, 999), "第三行");
  assert.equal(T.lyricLineAt("no timestamps here", 3), "");
});

test("client and host LRC parsers agree on the same fixtures", () => {
  const fixtures = [
    "[00:00.00]一\n[00:12.50]二\n[00:30.00]三",
    "plain text only",
    "",
    "[01:02.03]x",
    "#EXTM3U-ish\n[00:01.00]a\n[00:02.00]b",
  ];
  const positions = [0, 5, 12.4, 13, 62.04, 999];
  for (const fx of fixtures) {
    for (const pos of positions) {
      assert.equal(T.lyricLineAt(fx, pos), hostLineAt(fx, pos), `lyricLineAt mismatch ${JSON.stringify(fx)} @ ${pos}`);
    }
    const client = T.parseLyricsClient(fx);
    const host = hostParse(fx);
    assert.equal(client.synced, host.synced, `synced mismatch ${JSON.stringify(fx)}`);
    assert.deepEqual(
      client.lines.map((l) => [l.t, l.text]),
      host.lines.map((l) => [l.t, l.text]),
      `lines mismatch ${JSON.stringify(fx)}`,
    );
  }
});

test("isRemoteEntry detects http(s) URLs", () => {
  assert.equal(T.isRemoteEntry("https://example.com/a.mp3"), true);
  assert.equal(T.isRemoteEntry("http://example.com/a.mp3"), true);
  assert.equal(T.isRemoteEntry("HTTPS://EXAMPLE.COM/A.MP3"), true);
  assert.equal(T.isRemoteEntry("/local/path/a.mp3"), false);
  assert.equal(T.isRemoteEntry("a.mp3"), false);
  assert.equal(T.isRemoteEntry(""), false);
  assert.equal(T.isRemoteEntry(null), false);
});

test("client ZH/EN dictionaries stay key-aligned", () => {
  const { zh, en } = T.localeDicts;
  assert.ok(zh.length > 0 && en.length > 0);
  const zhSet = new Set(zh);
  const enSet = new Set(en);
  const onlyZh = zh.filter((k) => !enSet.has(k));
  const onlyEn = en.filter((k) => !zhSet.has(k));
  assert.deepEqual(onlyZh, [], `zh-only keys: ${onlyZh.join(", ")}`);
  assert.deepEqual(onlyEn, [], `en-only keys: ${onlyEn.join(", ")}`);
});