import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createMusicHandler } from '../lib/http.js';
import { looksLikeMp3Bytes, parseId3v1, readMp3Tags } from '../lib/mp3.js';
import { MusicStore } from '../lib/music-store.js';

const fixture = (name) => readFile(new URL(`./fixtures/${name}`, import.meta.url));

async function start(options = {}) {
  const dataDir = options.dataDir ?? await mkdtemp(path.join(os.tmpdir(), 'dsh-music-box-test-'));
  const store = new MusicStore({
    dataDir,
    maxUploadBytes: options.maxUploadBytes ?? 8 * 1024 * 1024,
  });
  const router = createMusicHandler(store, 'admission' in options ? { admission: options.admission } : { admission: () => undefined });
  const server = createServer(router.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  return {
    dataDir,
    store,
    token: router.token,
    base,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await store.ready.catch(() => {});
      if (!options.keepData) await rm(dataDir, { recursive: true, force: true });
    },
  };
}

async function api(ctx, pathname, { method = 'GET', token = ctx.token, body, headers = {}, rawBody } = {}) {
  const finalHeaders = { ...headers };
  if (token && method !== 'GET' && method !== 'HEAD') finalHeaders['x-dsh-music-box-token'] = token;
  let payload;
  if (rawBody !== undefined) {
    payload = rawBody;
  } else if (body !== undefined) {
    finalHeaders['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${ctx.base}/api/dsh-music-box${pathname}`, { method, headers: finalHeaders, body: payload });
  const contentType = response.headers.get('content-type') ?? '';
  const json = contentType.includes('application/json') ? await response.json() : null;
  return { response, json };
}

async function upload(ctx, name, bytes) {
  return api(ctx, `/tracks?filename=${encodeURIComponent(name)}`, {
    method: 'POST',
    rawBody: bytes,
    headers: { 'content-type': 'audio/mpeg' },
  });
}

test('MP3 sniffing and tag extraction', async () => {
  const a = await fixture('tone-a.mp3');
  assert.equal(looksLikeMp3Bytes(a), true);
  assert.equal(looksLikeMp3Bytes(Buffer.from('not an mp3 at all')), false);
  const tags = await readMp3Tags(new URL('./fixtures/tone-a.mp3', import.meta.url));
  assert.equal(tags.title, '晨光测试曲');
  assert.equal(tags.artist, 'DSH 音乐盒');
  assert.equal(tags.album, '验收单曲');

  const v1 = Buffer.alloc(128, 0);
  v1.write('TAG', 0, 'latin1');
  v1.write('Legacy title', 3, 'latin1');
  v1.write('Legacy artist', 33, 'latin1');
  v1.write('Legacy album', 63, 'latin1');
  assert.deepEqual(parseId3v1(v1), {
    title: 'Legacy title',
    artist: 'Legacy artist',
    album: 'Legacy album',
    version: 1,
  });
});

test('HTTP lifecycle: auth, upload, edit, playlists, range streaming and cleanup', async () => {
  let rejection;
  const ctx = await start({ admission: () => rejection });
  try {
    const health = await api(ctx, '/health');
    assert.equal(health.response.status, 200);
    assert.equal(health.json.name, 'dsh-music-box');

    const initial = await api(ctx, '/state');
    assert.equal(initial.response.status, 200);
    assert.equal(initial.json.state.tracks.length, 0);
    assert.equal(initial.json.state.playlists.length, 0);
    assert.equal(initial.json.state.revision, 0);
    assert.ok(initial.json.token.length >= 24);
    assert.equal(initial.json.limits.maxUploadBytes, 8 * 1024 * 1024);

    for (const [status, code] of [[401, 'authentication_required'], [403, 'forbidden'], [503, 'admission_unavailable']]) {
      rejection = status;
      const denied = await api(ctx, '/state');
      assert.equal(denied.response.status, status);
      assert.equal(denied.json.error.code, code);
    }
    rejection = undefined;

    const missingToken = await api(ctx, '/playlists', { method: 'POST', token: '', body: { name: 'Blocked' } });
    assert.equal(missingToken.response.status, 403);
    assert.equal(missingToken.json.error.code, 'forbidden_token');

    const crossSite = await api(ctx, '/playlists', {
      method: 'POST',
      body: { name: 'Cross-site' },
      headers: { origin: 'https://evil.example' },
    });
    assert.equal(crossSite.response.status, 403);
    assert.equal(crossSite.json.error.code, 'forbidden_origin');

    const textFile = await upload(ctx, 'notes.txt', Buffer.from('hello'));
    assert.equal(textFile.response.status, 400);
    assert.equal(textFile.json.error.code, 'invalid_file');

    const fakeMp3 = await upload(ctx, 'fake.mp3', Buffer.from('this is definitely not an mpeg frame'));
    assert.equal(fakeMp3.response.status, 415);
    assert.equal(fakeMp3.json.error.code, 'unsupported_media');

    const aBytes = await fixture('tone-a.mp3');
    const bBytes = await fixture('tone-b.mp3');
    const first = await upload(ctx, '晨光.mp3', aBytes);
    assert.equal(first.response.status, 201, JSON.stringify(first.json));
    assert.equal(first.json.duplicate, false);
    assert.equal(first.json.track.title, '晨光测试曲');
    assert.equal(first.json.track.artist, 'DSH 音乐盒');
    assert.equal(first.json.track.album, '验收单曲');
    assert.equal(first.json.track.size, aBytes.length);
    assert.equal(first.json.state.revision, 1);
    const trackA = first.json.track.id;

    const duplicate = await upload(ctx, '晨光副本.mp3', aBytes);
    assert.equal(duplicate.response.status, 200);
    assert.equal(duplicate.json.duplicate, true);
    assert.equal(duplicate.json.state.tracks.length, 1);
    assert.equal(duplicate.json.track.id, trackA);
    assert.equal(duplicate.json.state.revision, 2);

    const second = await upload(ctx, 'second.mp3', bBytes);
    assert.equal(second.response.status, 201);
    assert.equal(second.json.state.tracks.length, 2);
    assert.equal(second.json.state.revision, 3);
    const trackB = second.json.track.id;
    const newestFirst = second.json.state.tracks;
    assert.equal(newestFirst[0].id, trackB);

    const edited = await api(ctx, `/tracks/${trackA}`, {
      method: 'PATCH',
      body: { title: '  新标题  ', artist: 'New Artist', album: '', durationSec: 12.34567 },
    });
    assert.equal(edited.response.status, 200);
    assert.equal(edited.json.track.title, '新标题');
    assert.equal(edited.json.track.artist, 'New Artist');
    assert.equal(edited.json.track.album, '');
    assert.equal(edited.json.track.durationSec, 12.346);

    const emptyTitle = await api(ctx, `/tracks/${trackA}`, { method: 'PATCH', body: { title: '   ' } });
    assert.equal(emptyTitle.response.status, 400);
    assert.equal(emptyTitle.json.error.code, 'invalid_input');

    const created = await api(ctx, '/playlists', { method: 'POST', body: { name: '通勤', description: '地铁上听' } });
    assert.equal(created.response.status, 201);
    const playlistId = created.json.playlist.id;
    assert.deepEqual(created.json.playlist.trackIds, []);

    const added = await api(ctx, `/playlists/${playlistId}/tracks`, { method: 'POST', body: { trackIds: [trackB, trackA] } });
    assert.equal(added.response.status, 200);
    assert.equal(added.json.added, 2);
    assert.deepEqual(added.json.state.playlists[0].trackIds, [trackB, trackA]);

    const addedAgain = await api(ctx, `/playlists/${playlistId}/tracks`, {
      method: 'POST',
      body: { trackIds: [trackA, 'does-not-exist'] },
    });
    assert.equal(addedAgain.response.status, 200);
    assert.equal(addedAgain.json.added, 0);

    const reordered = await api(ctx, `/playlists/${playlistId}/tracks`, {
      method: 'PUT',
      body: { trackIds: [trackA, trackB] },
    });
    assert.equal(reordered.response.status, 200);
    assert.deepEqual(reordered.json.state.playlists[0].trackIds, [trackA, trackB]);

    const badOrder = await api(ctx, `/playlists/${playlistId}/tracks`, {
      method: 'PUT',
      body: { trackIds: [trackA, trackA] },
    });
    assert.equal(badOrder.response.status, 400);
    assert.equal(badOrder.json.error.code, 'invalid_input');

    const renamed = await api(ctx, `/playlists/${playlistId}`, {
      method: 'PATCH',
      body: { name: '夜间通勤', description: '更新后的描述' },
    });
    assert.equal(renamed.response.status, 200);
    assert.equal(renamed.json.playlist.name, '夜间通勤');
    assert.equal(renamed.json.playlist.description, '更新后的描述');

    const removed = await api(ctx, `/playlists/${playlistId}/tracks/${trackB}`, { method: 'DELETE' });
    assert.equal(removed.response.status, 200);
    assert.deepEqual(removed.json.state.playlists[0].trackIds, [trackA]);
    const missingMembership = await api(ctx, `/playlists/${playlistId}/tracks/${trackB}`, { method: 'DELETE' });
    assert.equal(missingMembership.response.status, 200);
    assert.deepEqual(missingMembership.json.state.playlists[0].trackIds, [trackA]);

    const ranged = await api(ctx, `/tracks/${trackA}/audio`, { headers: { range: 'bytes=0-99' } });
    assert.equal(ranged.response.status, 206);
    assert.equal(ranged.response.headers.get('content-type'), 'audio/mpeg');
    assert.equal(ranged.response.headers.get('accept-ranges'), 'bytes');
    assert.equal(ranged.response.headers.get('content-range'), `bytes 0-99/${aBytes.length}`);
    assert.equal(Number(ranged.response.headers.get('content-length')), 100);
    const rangeBytes = Buffer.from(await ranged.response.arrayBuffer());
    assert.deepEqual(rangeBytes, aBytes.subarray(0, 100));

    const full = await api(ctx, `/tracks/${trackA}/audio`);
    assert.equal(full.response.status, 200);
    assert.equal(Number(full.response.headers.get('content-length')), aBytes.length);
    assert.deepEqual(Buffer.from(await full.response.arrayBuffer()), aBytes);

    const suffix = await api(ctx, `/tracks/${trackA}/audio`, { headers: { range: 'bytes=-32' } });
    assert.equal(suffix.response.status, 206);
    assert.deepEqual(Buffer.from(await suffix.response.arrayBuffer()), aBytes.subarray(-32));

    const badRange = await api(ctx, `/tracks/${trackA}/audio`, { headers: { range: `bytes=${aBytes.length}-` } });
    assert.equal(badRange.response.status, 416);
    assert.equal(badRange.response.headers.get('content-range'), `bytes */${aBytes.length}`);

    const head = await api(ctx, `/tracks/${trackA}/audio`, { method: 'HEAD' });
    assert.equal(head.response.status, 200);
    assert.equal(Number(head.response.headers.get('content-length')), aBytes.length);
    assert.equal((await head.response.arrayBuffer()).byteLength, 0);

    const traversal = await api(ctx, '/tracks/..%2F..%2Fstate/audio');
    assert.equal(traversal.response.status, 404);

    const invalidJson = await fetch(`${ctx.base}/api/dsh-music-box/playlists`, {
      method: 'POST',
      headers: { 'x-dsh-music-box-token': ctx.token, 'content-type': 'application/json' },
      body: '{broken',
    });
    assert.equal(invalidJson.status, 400);
    assert.equal((await invalidJson.json()).error.code, 'invalid_json');

    const deletedTrack = await api(ctx, `/tracks/${trackA}`, { method: 'DELETE' });
    assert.equal(deletedTrack.response.status, 200);
    assert.equal(deletedTrack.json.state.tracks.length, 1);
    assert.deepEqual(deletedTrack.json.state.playlists[0].trackIds, []);
    await assert.rejects(stat(path.join(ctx.store.tracksDir, `${trackA}.mp3`)));

    const deletedPlaylist = await api(ctx, `/playlists/${playlistId}`, { method: 'DELETE' });
    assert.equal(deletedPlaylist.response.status, 200);
    assert.equal(deletedPlaylist.json.state.playlists.length, 0);

    // Persistence: a fresh store over the same directory sees the surviving track.
    const reopened = new MusicStore({ dataDir: ctx.dataDir });
    const persisted = await reopened.read();
    assert.equal(persisted.tracks.length, 1);
    assert.equal(persisted.tracks[0].id, trackB);
    assert.equal(persisted.tracks[0].title, 'Second Tone');
  } finally {
    await ctx.close();
  }
});

test('upload limit and corrupt state recovery', async () => {
  const ctx = await start({ maxUploadBytes: 1024 });
  try {
    const uploadResult = await upload(ctx, 'too-big.mp3', await fixture('tone-a.mp3'));
    assert.equal(uploadResult.response.status, 413);
    assert.equal(uploadResult.json.error.code, 'file_too_large');
  } finally {
    await ctx.close();
  }

  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-music-corrupt-'));
  try {
    const { writeFile, readdir } = await import('node:fs/promises');
    await writeFile(path.join(dir, 'state.json'), '{not valid json', 'utf8');
    const store = new MusicStore({ dataDir: dir });
    const state = await store.read();
    assert.deepEqual(state.tracks, []);
    const files = await readdir(dir);
    assert.ok(files.some((name) => name.startsWith('state.json.corrupt-')));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('concurrent mutations serialize without lost updates', async () => {
  const ctx = await start();
  try {
    const a = await upload(ctx, 'first.mp3', await fixture('tone-a.mp3'));
    const b = await upload(ctx, 'second.mp3', await fixture('tone-b.mp3'));
    const trackA = a.json.track.id;
    const trackB = b.json.track.id;
    const created = await api(ctx, '/playlists', { method: 'POST', body: { name: '并发测试' } });
    const playlistId = created.json.playlist.id;
    const [one, two] = await Promise.all([
      api(ctx, `/playlists/${playlistId}/tracks`, { method: 'POST', body: { trackIds: [trackA] } }),
      api(ctx, `/playlists/${playlistId}/tracks`, { method: 'POST', body: { trackIds: [trackB] } }),
    ]);
    assert.equal(one.response.status, 200);
    assert.equal(two.response.status, 200);
    assert.deepEqual([one.json.state.revision, two.json.state.revision].sort((x, y) => x - y), [4, 5]);
    const final = await api(ctx, '/state');
    assert.equal(final.json.state.revision, 5);
    assert.deepEqual([...final.json.state.playlists[0].trackIds].sort(), [trackA, trackB].sort());
    const edits = await Promise.all([
      api(ctx, `/tracks/${trackA}`, { method: 'PATCH', body: { title: 'A title' } }),
      api(ctx, `/tracks/${trackB}`, { method: 'PATCH', body: { title: 'B title' } }),
    ]);
    assert.ok(edits.every((item) => item.response.status === 200));
    const titles = new Map((await api(ctx, '/state')).json.state.tracks.map((track) => [track.id, track.title]));
    assert.equal(titles.get(trackA), 'A title');
    assert.equal(titles.get(trackB), 'B title');
  } finally {
    await ctx.close();
  }
});

test('host admission fails closed when no gate is available', async () => {
  const ctx = await start({ admission: undefined });
  try {
    const denied = await api(ctx, '/state');
    assert.equal(denied.response.status, 503);
    assert.equal(denied.json.error.code, 'admission_unavailable');
  } finally {
    await ctx.close();
  }
});
