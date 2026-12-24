import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createMusicHandler } from '../lib/http.js';
import { MusicStore } from '../lib/music-store.js';
import { PlaybackCommands } from '../lib/playback-commands.js';
import { createMusicBoxTool } from '../lib/music-tools.js';

const fixture = (name) => readFile(new URL(`./fixtures/${name}`, import.meta.url));

async function start(options = {}) {
  const dataDir = options.dataDir ?? await mkdtemp(path.join(os.tmpdir(), 'dsh-music-agent-test-'));
  const store = new MusicStore({ dataDir, maxUploadBytes: 8 * 1024 * 1024 });
  const playback = new PlaybackCommands();
  const router = createMusicHandler(store, { admission: () => undefined, playback });
  const server = createServer(router.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    dataDir,
    store,
    playback,
    token: router.token,
    base,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await store.ready.catch(() => {});
      if (!options.keepData) await rm(dataDir, { recursive: true, force: true });
    },
  };
}

async function api(ctx, pathname, { method = 'GET', token = ctx.token, body } = {}) {
  const headers = {};
  if (token && method !== 'GET' && method !== 'HEAD') headers['x-dsh-music-box-token'] = token;
  let payload;
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${ctx.base}/api/dsh-music-box${pathname}`, { method, headers, body: payload });
  const json = await response.json().catch(() => null);
  return { response, json };
}

async function importFixture(tool, ctx, name) {
  const bytes = await fixture(name);
  const src = path.join(ctx.dataDir, `src-${name}`);
  await writeFile(src, bytes);
  return tool.execute({ action: 'import', paths: [src] });
}

test('lyrics action: synced current line, unsynced full text, and missing lyrics', async () => {
  const ctx = await start();
  try {
    const tool = createMusicBoxTool({ store: ctx.store, playback: ctx.playback });
    const imp = await importFixture(tool, ctx, 'tone-a.mp3');
    const trackId = imp.imported[0].id;
    const none = await tool.execute({ action: 'lyrics', trackId });
    assert.equal(none.lyrics, null);
    await ctx.store.setLyrics(trackId, '[00:00.00]first\n[00:30.00]second');
    const synced = await tool.execute({ action: 'lyrics', trackId });
    assert.equal(synced.synced, true);
    assert.equal(synced.line, 'first');
    await ctx.store.setLyrics(trackId, 'just words');
    const unsynced = await tool.execute({ action: 'lyrics', trackId });
    assert.equal(unsynced.synced, false);
    assert.equal(unsynced.lyrics, 'just words');
    await ctx.store.setLyrics(trackId, '');
    const cleared = await tool.execute({ action: 'lyrics', trackId });
    assert.equal(cleared.lyrics, null);
  } finally {
    await ctx.close();
  }
});

test('PlaybackCommands: enqueue, cap, ack, TTL expiry and reported state', async () => {
  const pc = new PlaybackCommands({ ttlMs: 60, maxPending: 3 });
  const first = pc.enqueue({ kind: 'play', trackId: 't1' });
  pc.enqueue({ kind: 'pause' });
  pc.enqueue({ kind: 'next' });
  pc.enqueue({ kind: 'previous' }); // over the cap → the oldest (first) is dropped
  let pending = pc.pendingCommands();
  assert.equal(pending.length, 3);
  assert.equal(pending.some((c) => c.id === first.id), false);
  pc.ack(pending[0].id);
  assert.equal(pc.pendingCommands().length, 2);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(pc.pendingCommands().length, 0, 'expired commands are dropped');
  assert.equal(pc.getState(), null);
  pc.reportState({ trackId: 't1', trackTitle: 'Song', isPlaying: true, currentTime: 3 });
  assert.equal(pc.getState().trackId, 't1');
  assert.equal(pc.getState().isPlaying, true);
});

test('music_box tool: list / state / unknown action on an empty library', async () => {
  const ctx = await start();
  try {
    const tool = createMusicBoxTool({ store: ctx.store, playback: ctx.playback });
    assert.equal(tool.name, 'music_box');
    const list = await tool.execute({ action: 'list' });
    assert.equal(list.ok, true);
    assert.equal(list.total, 0);
    const state = await tool.execute({ action: 'state' });
    assert.equal(state.ok, true);
    assert.equal(state.trackCount, 0);
    const unknown = await tool.execute({ action: 'not_a_real_action' });
    assert.equal(unknown.ok, false);
    assert.match(unknown.error, /未知操作/);
  } finally {
    await ctx.close();
  }
});

test('music_box tool: import a local file, then play it by id', async () => {
  const ctx = await start();
  try {
    const tool = createMusicBoxTool({ store: ctx.store, playback: ctx.playback });
    const imp = await importFixture(tool, ctx, 'tone-a.mp3');
    assert.equal(imp.ok, true);
    assert.equal(imp.imported.length, 1);
    const trackId = imp.imported[0].id;
    assert.match(trackId, /^trk_/);

    const play = await tool.execute({ action: 'play', trackId });
    assert.equal(play.ok, true);
    assert.equal(play.queued, true);
    const pending = ctx.playback.pendingCommands();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].kind, 'play');
    assert.equal(pending[0].trackId, trackId);

    const missing = await tool.execute({ action: 'play', trackId: 'trk_does_not_exist' });
    assert.equal(missing.ok, false);

    const search = await tool.execute({ action: 'search', query: imp.imported[0].title });
    assert.ok(search.total >= 1, 'imported track is searchable by its title');
  } finally {
    await ctx.close();
  }
});

test('music_box tool: import rejects non-audio and reports duplicates', async () => {
  const ctx = await start();
  try {
    const tool = createMusicBoxTool({ store: ctx.store, playback: ctx.playback });
    const notAudio = path.join(ctx.dataDir, 'notes.txt');
    await writeFile(notAudio, 'just some text, not audio');
    const bad = await tool.execute({ action: 'import', paths: [notAudio] });
    assert.equal(bad.ok, false);
    assert.equal(bad.errors.length, 1);
    assert.match(bad.errors[0].message, /音频|格式/);

    const imp = await importFixture(tool, ctx, 'tone-b.mp3');
    assert.equal(imp.imported.length, 1);
    const again = await importFixture(tool, ctx, 'tone-b.mp3');
    assert.equal(again.duplicates.length, 1, 'same bytes import as a duplicate');
    assert.equal(again.imported.length, 0);
  } finally {
    await ctx.close();
  }
});

test('music_box tool: update metadata and remove a track', async () => {
  const ctx = await start();
  try {
    const tool = createMusicBoxTool({ store: ctx.store, playback: ctx.playback });
    const imp = await importFixture(tool, ctx, 'tone-a.mp3');
    const trackId = imp.imported[0].id;
    const upd = await tool.execute({ action: 'update', trackId, title: '新标题', artist: '新艺术家' });
    assert.equal(upd.ok, true);
    assert.equal(upd.track.title, '新标题');
    assert.equal(upd.track.artist, '新艺术家');
    const rem = await tool.execute({ action: 'remove', trackId });
    assert.equal(rem.ok, true);
    const list = await tool.execute({ action: 'list' });
    assert.equal(list.total, 0);
  } finally {
    await ctx.close();
  }
});

test('music_box tool: playlist create + list', async () => {
  const ctx = await start();
  try {
    const tool = createMusicBoxTool({ store: ctx.store, playback: ctx.playback });
    const created = await tool.execute({ action: 'create_playlist', name: '我的歌单', description: '测试' });
    assert.equal(created.ok, true);
    const list = await tool.execute({ action: 'playlists' });
    assert.equal(list.playlists.length, 1);
    assert.equal(list.playlists[0].name, '我的歌单');
  } finally {
    await ctx.close();
  }
});

test('HTTP playback bridge: list commands, ack, report and read state', async () => {
  const ctx = await start();
  try {
    ctx.playback.enqueue({ kind: 'play', trackId: 't1' });
    const cmds = await api(ctx, '/playback/commands');
    assert.equal(cmds.response.status, 200);
    assert.equal(cmds.json.ok, true);
    assert.equal(cmds.json.commands.length, 1);
    const commandId = cmds.json.commands[0].id;

    const ack = await api(ctx, '/playback/ack', { method: 'POST', body: { commandId } });
    assert.equal(ack.json.ok, true);
    const after = await api(ctx, '/playback/commands');
    assert.equal(after.json.commands.length, 0);

    const rep = await api(ctx, '/playback/state', {
      method: 'POST',
      body: { trackId: 't1', trackTitle: 'X', isPlaying: true, currentTime: 5 },
    });
    assert.equal(rep.json.ok, true);
    const st = await api(ctx, '/playback/state');
    assert.equal(st.json.state.trackId, 't1');
    assert.equal(st.json.state.isPlaying, true);
  } finally {
    await ctx.close();
  }
});

test('HTTP playback mutations require the CSRF token', async () => {
  const ctx = await start();
  try {
    const noToken = await api(ctx, '/playback/ack', { method: 'POST', token: null, body: { commandId: 'x' } });
    assert.equal(noToken.response.status, 403);
    const stateNoToken = await api(ctx, '/playback/state', { method: 'POST', token: null, body: { isPlaying: false } });
    assert.equal(stateNoToken.response.status, 403);
  } finally {
    await ctx.close();
  }
});

test('PlaybackCommands: bridge traffic drives clientOnline liveness', async () => {
  const pc = new PlaybackCommands({ onlineMs: 60 });
  assert.equal(pc.clientOnline(), false);
  assert.deepEqual(pc.getLiveness(), { clientOnline: false, lastSeenAt: null });
  pc.recordPoll();
  assert.equal(pc.clientOnline(), true);
  assert.ok(pc.getLiveness().lastSeenAt > 0);
  await new Promise((resolve) => setTimeout(resolve, 90));
  assert.equal(pc.clientOnline(), false, 'a stale heartbeat marks the client offline');
});

test('HTTP playback bridge: polling and acking act as liveness heartbeats', async () => {
  const ctx = await start();
  try {
    const before = await api(ctx, '/playback/state');
    assert.equal(before.json.client.clientOnline, false);
    await api(ctx, '/playback/commands');
    const after = await api(ctx, '/playback/state');
    assert.equal(after.json.client.clientOnline, true);
    assert.ok(after.json.client.lastSeenAt > 0);
    await api(ctx, '/playback/ack', { method: 'POST', body: { commandId: 'x' } });
    const afterAck = await api(ctx, '/playback/state');
    assert.equal(afterAck.json.client.clientOnline, true);
  } finally {
    await ctx.close();
  }
});

test('music_box tool: playback actions report client liveness and offline notes', async () => {
  const ctx = await start();
  try {
    const tool = createMusicBoxTool({ store: ctx.store, playback: ctx.playback });
    const imp = await importFixture(tool, ctx, 'tone-a.mp3');
    const trackId = imp.imported[0].id;

    const offlinePlay = await tool.execute({ action: 'play', trackId });
    assert.equal(offlinePlay.ok, true);
    assert.equal(offlinePlay.clientOnline, false);
    assert.match(offlinePlay.note, /不在线/);

    const offlinePlayback = await tool.execute({ action: 'playback' });
    assert.equal(offlinePlayback.clientOnline, false);
    assert.match(offlinePlayback.note, /不在线/);

    ctx.playback.recordPoll(); // the client polls for commands
    const onlinePlay = await tool.execute({ action: 'play', trackId });
    assert.equal(onlinePlay.clientOnline, true);
    assert.equal(onlinePlay.note, undefined);

    const onlinePlayback = await tool.execute({ action: 'playback' });
    assert.equal(onlinePlayback.clientOnline, true);

    const st = await tool.execute({ action: 'state' });
    assert.equal(st.client.clientOnline, true);
  } finally {
    await ctx.close();
  }
});
