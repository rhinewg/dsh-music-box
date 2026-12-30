import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createMusicHandler } from '../lib/http.js';
import { detectAudioFormatBytes, readAudioCover, readAudioTags } from '../lib/audio-formats.js';
import { looksLikeMp3Bytes, parseId3v1, readMp3Tags } from '../lib/mp3.js';
import { MusicStore } from '../lib/music-store.js';

const fixture = (name) => readFile(new URL(`./fixtures/${name}`, import.meta.url));

/** Minimal synthetic audio containers for format sniffing / tag-parsing tests. */
function vorbisCommentBody({ title, artist, album, trackNumber, year, genre, lyrics, picture }) {
  const comments = [];
  if (title) comments.push(`TITLE=${title}`);
  if (artist) comments.push(`ARTIST=${artist}`);
  if (album) comments.push(`ALBUM=${album}`);
  if (trackNumber) comments.push(`TRACKNUMBER=${trackNumber}`);
  if (year) comments.push(`DATE=${year}`);
  if (genre) comments.push(`GENRE=${genre}`);
  if (lyrics) comments.push(`LYRICS=${lyrics}`);
  // Per spec, METADATA_BLOCK_PICTURE holds the base64-encoded FLAC PICTURE
  // structure (type/mime/description/dimensions + image data), not the raw image.
  if (picture) comments.push(`METADATA_BLOCK_PICTURE=${flacPicturePayload('image/jpeg', picture).toString('base64')}`);
  const parts = [];
  const vendor = Buffer.from('dsh-music-box-test', 'utf8');
  const vendorLen = Buffer.alloc(4);
  vendorLen.writeUIntLE(vendor.length, 0, 4);
  parts.push(vendorLen, vendor);
  const count = Buffer.alloc(4);
  count.writeUIntLE(comments.length, 0, 4);
  parts.push(count);
  for (const comment of comments) {
    const body = Buffer.from(comment, 'utf8');
    const len = Buffer.alloc(4);
    len.writeUIntLE(body.length, 0, 4);
    parts.push(len, body);
  }
  return Buffer.concat(parts);
}

/** FLAC PICTURE block payload (type 3 = front cover). */
function flacPicturePayload(mime, data) {
  const mimeBuf = Buffer.from(mime, 'latin1');
  const type = Buffer.alloc(4);
  type.writeUIntLE(3, 0, 4);
  const mimeLen = Buffer.alloc(4);
  mimeLen.writeUIntLE(mimeBuf.length, 0, 4);
  const descLen = Buffer.alloc(4); // empty description
  const dims = Buffer.alloc(16); // width/height/depth/colors — unused here
  return Buffer.concat([type, mimeLen, mimeBuf, descLen, dims, data]);
}

/** trkn packed-binary payload: [reserved u16][track u16][total u16][reserved u16]. */
function trknPayload(value) {
  const [trackPart, totalPart] = String(value).split('/');
  const payload = Buffer.alloc(8);
  payload.writeUInt16BE(Number(trackPart) || 0, 2);
  payload.writeUInt16BE(Number(totalPart) || 0, 4);
  return payload;
}

function buildFlac(tags, picture) {
  const block = (type, payload, isLast) => {
    const header = Buffer.alloc(4);
    header[0] = (isLast ? 0x80 : 0) | type;
    header.writeUIntBE(payload.length, 1, 3);
    return Buffer.concat([header, payload]);
  };
  return Buffer.concat([
    Buffer.from('fLaC', 'latin1'),
    block(0, Buffer.alloc(34), false),
    ...(picture ? [block(6, flacPicturePayload('image/jpeg', picture), false)] : []),
    block(4, vorbisCommentBody(tags), true),
  ]);
}

function buildWav(tags) {
  const le32 = (value) => {
    const buffer = Buffer.alloc(4);
    buffer.writeUIntLE(value, 0, 4);
    return buffer;
  };
  const infoChunk = (id, text) => {
    const body = Buffer.from(`${text}\0`, 'utf8');
    const padded = body.length % 2 ? Buffer.concat([body, Buffer.from([0])]) : body;
    return Buffer.concat([Buffer.from(id, 'latin1'), le32(padded.length), padded]);
  };
  const infoBody = Buffer.concat([
    Buffer.from('INFO', 'latin1'),
    infoChunk('INAM', tags.title),
    infoChunk('IART', tags.artist),
    infoChunk('IPRD', tags.album),
    ...(tags.genre ? [infoChunk('IGNR', tags.genre)] : []),
    ...(tags.year ? [infoChunk('ICRD', tags.year)] : []),
  ]);
  const fmtBody = Buffer.alloc(16);
  fmtBody.writeUIntLE(1, 0, 2);
  fmtBody.writeUIntLE(1, 2, 2);
  fmtBody.writeUIntLE(44100, 4, 4);
  fmtBody.writeUIntLE(88200, 8, 4);
  fmtBody.writeUIntLE(2, 12, 2);
  fmtBody.writeUIntLE(16, 14, 2);
  const riffBody = Buffer.concat([
    Buffer.from('WAVE', 'latin1'),
    Buffer.from('fmt ', 'latin1'), le32(16), fmtBody,
    Buffer.from('LIST', 'latin1'), le32(infoBody.length), infoBody,
    Buffer.from('data', 'latin1'), le32(4), Buffer.alloc(4),
  ]);
  return Buffer.concat([Buffer.from('RIFF', 'latin1'), le32(riffBody.length), riffBody]);
}

function buildOggPage(payload, seq) {
  const segments = [];
  let remaining = payload.length;
  while (remaining >= 255) {
    segments.push(255);
    remaining -= 255;
  }
  segments.push(remaining);
  const header = Buffer.alloc(27);
  header.write('OggS', 0, 'latin1');
  header[4] = 0;
  header[5] = seq === 0 ? 0x01 : 0x00;
  header.writeBigUInt64LE(0n, 6);
  header.writeUInt32LE(1, 14);
  header.writeUInt32LE(seq, 18);
  header.writeUInt32LE(0, 22);
  header[26] = segments.length;
  return Buffer.concat([header, Buffer.from(segments), payload]);
}

function buildOgg({ opus, ...tags }, picture) {
  const identification = opus
    ? Buffer.concat([Buffer.from('OpusHead', 'latin1'), Buffer.from([1, 2, 0, 0, 0, 0xb8, 0xbb, 0, 0, 0])])
    : Buffer.concat([Buffer.from([0x01]), Buffer.from('vorbis', 'latin1'), Buffer.alloc(22)]);
  const marker = opus ? Buffer.from('OpusTags', 'latin1') : Buffer.concat([Buffer.from([0x03]), Buffer.from('vorbis', 'latin1')]);
  return Buffer.concat([
    buildOggPage(identification, 0),
    buildOggPage(Buffer.concat([marker, vorbisCommentBody({ ...tags, picture })]), 1),
  ]);
}

function buildM4a(tags, coverBytes) {
  const box = (type, ...payloads) => {
    const body = Buffer.concat(payloads);
    const header = Buffer.alloc(8);
    header.writeUInt32BE(body.length + 8, 0);
    header.write(type, 4, 'latin1');
    return Buffer.concat([header, body]);
  };
  const dataAtom = (text) => box('data', Buffer.alloc(8), Buffer.from(text, 'utf8'));
  const trknAtom = tags.trackNumber
    ? [box('trkn', box('data', trknPayload(tags.trackNumber)))]
    : [];
  const dayAtom = tags.year ? [box('©day', dataAtom(tags.year))] : [];
  const genAtom = tags.genre ? [box('©gen', dataAtom(tags.genre))] : [];
  const coverAtoms = coverBytes ? [box('©cov', box('data', Buffer.alloc(8), coverBytes))] : [];
  const ilst = box('ilst',
    box('\u00a9nam', dataAtom(tags.title)),
    box('\u00a9ART', dataAtom(tags.artist)),
    box('\u00a9alb', dataAtom(tags.album)),
    ...coverAtoms,
    ...trknAtom,
    ...dayAtom,
    ...genAtom,
  );
  const ftyp = box('ftyp', Buffer.from('M4A ', 'latin1'), Buffer.alloc(4), Buffer.from('M4A mp42', 'latin1'));
  const moov = box('moov', box('udta', box('meta', Buffer.alloc(4), ilst)));
  return Buffer.concat([ftyp, moov]);
}

const TEST_TAGS = { title: '测试曲', artist: '测试艺术家', album: '测试专辑', trackNumber: '', year: '', genre: '', lyrics: '' };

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

test('audio format detection and best-effort tag parsing', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-audio-formats-'));
  try {
    const flac = buildFlac(TEST_TAGS);
    const wav = buildWav(TEST_TAGS);
    const ogg = buildOgg(TEST_TAGS);
    const opus = buildOgg({ opus: true, ...TEST_TAGS });
    const m4a = buildM4a(TEST_TAGS);
    assert.equal(detectAudioFormatBytes(flac), 'flac');
    assert.equal(detectAudioFormatBytes(wav), 'wav');
    assert.equal(detectAudioFormatBytes(ogg), 'ogg');
    assert.equal(detectAudioFormatBytes(opus), 'opus');
    assert.equal(detectAudioFormatBytes(m4a), 'm4a');
    assert.equal(detectAudioFormatBytes(await fixture('tone-a.mp3')), 'mp3');
    assert.equal(detectAudioFormatBytes(Buffer.from('definitely not audio')), null);

    for (const [name, bytes, format] of [
      ['tone.flac', flac, 'flac'],
      ['tone.wav', wav, 'wav'],
      ['tone.ogg', ogg, 'ogg'],
      ['tone.opus', opus, 'opus'],
      ['tone.m4a', m4a, 'm4a'],
    ]) {
      const filePath = path.join(dir, name);
      await writeFile(filePath, bytes);
      const detected = await import('../lib/audio-formats.js').then((mod) => mod.detectAudioFormatFile(filePath));
      assert.equal(detected, format, `${name} detection`);
      assert.deepEqual(await readAudioTags(filePath, format), TEST_TAGS, `${name} tags`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('HTTP lifecycle across supported audio formats', async () => {
  const ctx = await start();
  try {
    const flac = buildFlac({ title: 'FLAC 曲', artist: 'FLAC 艺术家', album: 'FLAC 专辑' });
    const wav = buildWav({ title: 'WAV 曲', artist: 'WAV 艺术家', album: 'WAV 专辑' });
    const ogg = buildOgg({ title: 'OGG 曲', artist: 'OGG 艺术家', album: 'OGG 专辑' });
    const opus = buildOgg({ opus: true, title: 'Opus 曲', artist: 'Opus 艺术家', album: 'Opus 专辑' });
    const m4a = buildM4a({ title: 'M4A 曲', artist: 'M4A 艺术家', album: 'M4A 专辑' });

    const uploaded = [];
    for (const [name, bytes, format, mime, expectedTitle] of [
      ['song.flac', flac, 'flac', 'audio/flac', 'FLAC 曲'],
      ['song.wav', wav, 'wav', 'audio/wav', 'WAV 曲'],
      ['song.ogg', ogg, 'ogg', 'audio/ogg', 'OGG 曲'],
      ['song.opus', opus, 'opus', 'audio/ogg', 'Opus 曲'],
      ['song.m4a', m4a, 'm4a', 'audio/mp4', 'M4A 曲'],
    ]) {
      const created = await upload(ctx, name, bytes);
      assert.equal(created.response.status, 201, `${name} upload`);
      assert.equal(created.json.track.format, format, `${name} format`);
      assert.equal(created.json.track.title, expectedTitle, `${name} tag title`);
      uploaded.push(created.json.track);
      const audio = await api(ctx, `/tracks/${created.json.track.id}/audio`, { headers: { range: 'bytes=0-3' } });
      assert.equal(audio.response.status, 206, `${name} range`);
      assert.equal(audio.response.headers.get('content-type'), mime, `${name} mime`);
    }

    // Content sniffing wins over a misleading extension.
    const mislabeled = await upload(ctx, 'misleading.mp3', buildFlac({ title: '假 MP3', artist: '', album: '' }));
    assert.equal(mislabeled.response.status, 201);
    assert.equal(mislabeled.json.track.format, 'flac');

    // Unsupported extensions are rejected before content is processed.
    const rejected = await upload(ctx, 'notes.txt', Buffer.from('hello'));
    assert.equal(rejected.response.status, 400);
    assert.equal(rejected.json.error.code, 'invalid_file');

    // Deleting a non-MP3 track removes its format-specific file.
    const flacTrack = uploaded.find((track) => track.format === 'flac');
    const removed = await api(ctx, `/tracks/${flacTrack.id}`, { method: 'DELETE' });
    assert.equal(removed.response.status, 200);
    await assert.rejects(stat(path.join(ctx.store.tracksDir, `${flacTrack.id}.flac`)));
    const remaining = (await api(ctx, '/state')).json.state.tracks;
    assert.ok(!remaining.some((track) => track.id === flacTrack.id));
    assert.equal(remaining.length, 5);
  } finally {
    await ctx.close();
  }
});

test('legacy state without format fields still loads as MP3', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-music-box-legacy-'));
  try {
    await mkdir(path.join(dir, 'tracks'), { recursive: true });
    const id = 'trk_legacy000000000000000000000000';
    await writeFile(path.join(dir, 'tracks', `${id}.mp3`), await fixture('tone-a.mp3'));
    await writeFile(path.join(dir, 'state.json'), JSON.stringify({
      version: 1,
      revision: 7,
      updatedAt: new Date().toISOString(),
      tracks: [{
        id,
        title: 'Legacy',
        artist: '',
        album: '',
        originalName: 'legacy.mp3',
        size: 123,
        sha256: '',
        durationSec: null,
        addedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
      playlists: [],
    }), 'utf8');
    const store = new MusicStore({ dataDir: dir });
    const state = await store.read();
    assert.equal(state.tracks.length, 1);
    assert.equal(state.tracks[0].format, 'mp3');
    const audio = await store.audioFile(id);
    assert.equal(audio.format, 'mp3');
    assert.ok(audio.filePath.endsWith('.mp3'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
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

/** Fake-but-magic-valid cover bytes: a JPEG SOI marker plus filler. */
const FAKE_COVER = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 0x41)]);

/** ID3v2.3 tag carrying a single APIC frame (no MPEG audio needed for cover parsing). */
function buildMp3WithPicture(mime, data) {
  const apicBody = Buffer.concat([
    Buffer.from([0x03]), // text encoding: UTF-8
    Buffer.from(mime, 'latin1'),
    Buffer.from([0x00]), // MIME NUL terminator
    Buffer.from([0x03]), // picture type: front cover
    Buffer.from([0x00]), // empty UTF-8 description terminator
    data,
  ]);
  const frame = Buffer.alloc(10);
  frame.write('APIC', 0, 'latin1');
  frame.writeUInt32BE(apicBody.length, 4);
  const tagBody = Buffer.concat([frame, apicBody, Buffer.alloc(4)]);
  const header = Buffer.alloc(10);
  header.write('ID3', 0, 'latin1');
  header[3] = 3;
  const size = tagBody.length;
  header[6] = (size >> 21) & 0x7f;
  header[7] = (size >> 14) & 0x7f;
  header[8] = (size >> 7) & 0x7f;
  header[9] = size & 0x7f;
  return Buffer.concat([header, tagBody]);
}

test('readAudioCover extracts embedded covers across formats', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-music-box-cover-'));
  try {
    const cases = [
      ['cover.flac', buildFlac(TEST_TAGS, FAKE_COVER), 'flac', true],
      ['cover.ogg', buildOgg({ ...TEST_TAGS }, FAKE_COVER), 'ogg', true],
      ['cover.opus', buildOgg({ opus: true, ...TEST_TAGS }, FAKE_COVER), 'opus', true],
      ['cover.m4a', buildM4a(TEST_TAGS, FAKE_COVER), 'm4a', true],
      ['cover.mp3', buildMp3WithPicture('image/jpeg', FAKE_COVER), 'mp3', true],
      ['plain.flac', buildFlac(TEST_TAGS), 'flac', false],
      ['plain.wav', buildWav(TEST_TAGS), 'wav', false],
    ];
    for (const [name, bytes, format, hasCover] of cases) {
      const filePath = path.join(dir, name);
      await writeFile(filePath, bytes);
      const cover = await readAudioCover(filePath, format);
      if (hasCover) {
        assert.ok(cover, `${name}: readAudioCover returned null`);
        assert.equal(cover.mime, 'image/jpeg', name);
        assert.deepEqual(cover.data, FAKE_COVER, name);
      } else {
        assert.equal(cover, null, name);
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cover endpoint serves imported covers and cleans up on delete', async () => {
  const ctx = await start();
  try {
    const uploaded = await upload(ctx, 'cover.flac', buildFlac(TEST_TAGS, FAKE_COVER));
    assert.equal(uploaded.response.status, 201);
    assert.equal(uploaded.json.track.coverMime, 'image/jpeg');
    const trackId = uploaded.json.track.id;

    const cover = await api(ctx, `/tracks/${trackId}/cover`);
    assert.equal(cover.response.status, 200);
    assert.equal(cover.response.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await cover.response.arrayBuffer()), FAKE_COVER);

    const head = await api(ctx, `/tracks/${trackId}/cover`, { method: 'HEAD' });
    assert.equal(head.response.status, 200);
    assert.equal(head.response.headers.get('content-length'), String(FAKE_COVER.length));

    const deleted = await api(ctx, `/tracks/${trackId}`, { method: 'DELETE' });
    assert.equal(deleted.response.status, 200);
    const gone = await api(ctx, `/tracks/${trackId}/cover`);
    assert.equal(gone.response.status, 404);
  } finally {
    await ctx.close();
  }
});

test('cover endpoint lazily extracts for legacy records without coverMime', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-music-box-legacy-'));
  const ctx = await start({ dataDir, keepData: true });
  let trackId = null;
  try {
    const uploaded = await upload(ctx, 'legacy.flac', buildFlac(TEST_TAGS, FAKE_COVER));
    assert.equal(uploaded.response.status, 201);
    trackId = uploaded.json.track.id;

    // Simulate a pre-cover record: strip coverMime from state and remove the file.
    const statePath = path.join(dataDir, 'state.json');
    const raw = JSON.parse(await readFile(statePath, 'utf8'));
    raw.tracks[0].coverMime = '';
    await writeFile(statePath, JSON.stringify(raw, null, 2) + '\n', 'utf8');
    const coversDir = path.join(dataDir, 'covers');
    for (const name of await readdir(coversDir)) await rm(path.join(coversDir, name), { force: true });
    await ctx.close(); // keepData: true — the directory survives for the reload

    // Reload the library from disk; the first cover request must extract lazily.
    const ctx2 = await start({ dataDir, keepData: true });
    try {
      const cover = await api(ctx2, `/tracks/${trackId}/cover`);
      assert.equal(cover.response.status, 200);
      assert.equal(cover.response.headers.get('content-type'), 'image/jpeg');
      assert.deepEqual(Buffer.from(await cover.response.arrayBuffer()), FAKE_COVER);
      const state = await api(ctx2, '/state');
      assert.equal(state.json.state.tracks[0].coverMime, 'image/jpeg');
    } finally {
      await ctx2.close();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

/** ID3v2.3 tag with plain UTF-8 text frames (encoding 0x03). */
function buildMp3TextTag(frames) {
  const frameBufs = [];
  for (const [id, value] of Object.entries(frames)) {
    const body = Buffer.concat([Buffer.from([0x03]), Buffer.from(String(value), 'utf8')]);
    const header = Buffer.alloc(10);
    header.write(id, 0, 'latin1');
    header.writeUInt32BE(body.length, 4);
    frameBufs.push(Buffer.concat([header, body]));
  }
  const tagBody = Buffer.concat([...frameBufs, Buffer.alloc(4)]);
  const header = Buffer.alloc(10);
  header.write('ID3', 0, 'latin1');
  header[3] = 3;
  const size = tagBody.length;
  header[6] = (size >> 21) & 0x7f;
  header[7] = (size >> 14) & 0x7f;
  header[8] = (size >> 7) & 0x7f;
  header[9] = size & 0x7f;
  return Buffer.concat([header, tagBody]);
}

test('readAudioTags extracts trackNumber, year and genre across formats', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-music-box-meta-'));
  try {
    const richTags = { title: '测试曲', artist: '测试艺术家', album: '测试专辑', trackNumber: '3/12', year: '2024-05-01', genre: 'Rock' };
    const expected = { title: '测试曲', artist: '测试艺术家', album: '测试专辑', trackNumber: '3/12', year: '2024', genre: 'Rock', lyrics: '' };
    const cases = [
      ['meta.flac', buildFlac(richTags), 'flac', expected],
      ['meta.wav', buildWav(richTags), 'wav', { ...expected, trackNumber: '' }],
      ['meta.ogg', buildOgg({ ...richTags }), 'ogg', expected],
      ['meta.opus', buildOgg({ opus: true, ...richTags }), 'opus', expected],
      ['meta.m4a', buildM4a(richTags), 'm4a', expected],
      ['meta.mp3', buildMp3TextTag({
        TIT2: richTags.title, TPE1: richTags.artist, TALB: richTags.album,
        TRCK: richTags.trackNumber, TDRC: richTags.year, TCON: richTags.genre,
      }), 'mp3', expected],
    ];
    for (const [name, bytes, format, want] of cases) {
      const filePath = path.join(dir, name);
      await writeFile(filePath, bytes);
      assert.deepEqual(await readAudioTags(filePath, format), want, `${name} tags`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('lyrics: embedded tag is stored and served by the lyrics endpoint', async () => {
  const ctx = await start();
  try {
    const synced = '[00:00.00]第一行\n[00:12.50]第二行';
    const up = await upload(ctx, 'lyric.flac', buildFlac({ ...TEST_TAGS, lyrics: synced }));
    assert.equal(up.response.status, 201);
    const got = await api(ctx, `/tracks/${up.json.track.id}/lyrics`);
    assert.equal(got.json.ok, true);
    assert.equal(got.json.lyrics, synced);
    const plain = await upload(ctx, 'plain.flac', buildFlac(TEST_TAGS));
    const none = await api(ctx, `/tracks/${plain.json.track.id}/lyrics`);
    assert.equal(none.json.lyrics, '');
  } finally {
    await ctx.close();
  }
});

test('lyrics: PUT endpoint stores lyrics for a track', async () => {
  const ctx = await start();
  try {
    const up = await upload(ctx, 'plain.flac', buildFlac(TEST_TAGS));
    const trackId = up.json.track.id;
    const put = await api(ctx, `/tracks/${trackId}/lyrics`, { method: 'PUT', body: { lyrics: '[00:01.00]hi' } });
    assert.equal(put.json.ok, true);
    const got = await api(ctx, `/tracks/${trackId}/lyrics`);
    assert.equal(got.json.lyrics, '[00:01.00]hi');
  } finally {
    await ctx.close();
  }
});

test('remote stream tracks: add by url, dedupe, reject bad scheme, survive reload', async () => {
  const ctx = await start();
  try {
    const created = await api(ctx, '/tracks', { method: 'POST', body: { url: 'https://example.com/a.mp3', title: 'Stream A' } });
    assert.equal(created.response.status, 201);
    assert.equal(created.json.track.url, 'https://example.com/a.mp3');
    const dup = await api(ctx, '/tracks', { method: 'POST', body: { url: 'https://example.com/a.mp3' } });
    assert.equal(dup.response.status, 200);
    assert.equal(dup.json.duplicate, true);
    const bad = await api(ctx, '/tracks', { method: 'POST', body: { url: 'ftp://example.com/a.mp3' } });
    assert.equal(bad.response.status, 400);
    const reopened = new MusicStore({ dataDir: ctx.dataDir });
    await reopened.ready;
    const state = await reopened.read();
    assert.equal(state.tracks.some((t) => t.url === 'https://example.com/a.mp3'), true);
  } finally {
    await ctx.close();
  }
});
