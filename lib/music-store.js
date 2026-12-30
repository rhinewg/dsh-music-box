import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FORMAT_IDS, coverExtForMime, extForFormat } from './audio-formats.js';

export const STATE_VERSION = 1;
export const DEFAULT_MAX_UPLOAD_BYTES = 256 * 1024 * 1024;
const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

export class MusicError extends Error {
  constructor(message, status = 400, code = 'bad_request') {
    super(message);
    this.name = 'MusicError';
    this.status = status;
    this.code = code;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function newId(prefix) {
  return `${prefix}_${randomUUID().replaceAll('-', '')}`;
}

function cleanText(value, maxLength, label, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new MusicError(`${label}不能为空`, 400, 'invalid_input');
    return '';
  }
  if (typeof value !== 'string') throw new MusicError(`${label}格式不正确`, 400, 'invalid_input');
  const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (required && cleaned.length === 0) throw new MusicError(`${label}不能为空`, 400, 'invalid_input');
  if (cleaned.length > maxLength) throw new MusicError(`${label}不能超过 ${maxLength} 个字符`, 400, 'invalid_input');
  return cleaned;
}

function cleanOriginalName(value) {
  if (typeof value !== 'string') return 'audio.mp3';
  const base = value.replaceAll('\\', '/').split('/').pop() ?? 'audio.mp3';
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (cleaned || 'audio.mp3').slice(0, 240);
}

function assertArray(value, label) {
  if (!Array.isArray(value)) throw new MusicError(`${label}格式不正确`, 400, 'invalid_input');
  return value;
}

function clone(value) {
  return structuredClone(value);
}

function emptyState() {
  return { version: STATE_VERSION, revision: 0, tracks: [], playlists: [], updatedAt: nowIso() };
}

/**
 * File-backed music library. All state mutations run through one promise
 * queue; each commit is written to a temporary file and atomically renamed.
 * Audio names on disk are generated IDs with a canonical format extension,
 * never user-controlled paths. Records without a `format` field predate
 * multi-format support and are read as MP3.
 */
export class MusicStore {
  constructor({ dataDir, maxUploadBytes = DEFAULT_MAX_UPLOAD_BYTES }) {
    if (typeof dataDir !== 'string' || dataDir.length === 0) throw new Error('dataDir is required');
    this.dataDir = path.resolve(dataDir);
    this.tracksDir = path.join(this.dataDir, 'tracks');
    this.coversDir = path.join(this.dataDir, 'covers');
    this.lyricsDir = path.join(this.dataDir, 'lyrics');
    this.tmpDir = path.join(this.dataDir, 'tmp');
    this.statePath = path.join(this.dataDir, 'state.json');
    this.maxUploadBytes = maxUploadBytes;
    this.state = emptyState();
    this.lock = Promise.resolve();
    this.ready = this.init();
  }

  async init() {
    await mkdir(this.tracksDir, { recursive: true });
    await mkdir(this.coversDir, { recursive: true });
    await mkdir(this.lyricsDir, { recursive: true });
    await mkdir(this.tmpDir, { recursive: true });
    let raw;
    try {
      raw = await readFile(this.statePath, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') {
        await this.writeState(this.state);
        return;
      }
      throw error;
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tracks) || !Array.isArray(parsed.playlists)) {
        throw new Error('not a music library state');
      }
    } catch {
      const backup = `${this.statePath}.corrupt-${Date.now()}`;
      await rename(this.statePath, backup).catch(() => {});
      this.state = emptyState();
      await this.writeState(this.state);
      return;
    }

    const tracks = [];
    const seen = new Set();
    const seenUrls = new Set();
    for (const item of parsed.tracks) {
      if (!item || typeof item !== 'object') continue;
      if (typeof item.id !== 'string' || !SAFE_ID.test(item.id) || seen.has(item.id)) continue;
      const remoteUrl = this.normalizeRemoteUrl(item.url);
      if (remoteUrl) {
        if (seenUrls.has(remoteUrl)) continue;
        seenUrls.add(remoteUrl);
        seen.add(item.id);
        tracks.push({
          id: item.id,
          title: cleanText(item.title, 200, 'title') || '网络流',
          artist: cleanText(item.artist, 200, 'artist'),
          album: cleanText(item.album, 200, 'album'),
          trackNumber: cleanText(item.trackNumber, 20, 'trackNumber'),
          year: cleanText(item.year, 20, 'year'),
          genre: cleanText(item.genre, 100, 'genre'),
          originalName: '',
          size: 0,
          sha256: '',
          durationSec: Number.isFinite(item.durationSec) && item.durationSec >= 0 ? item.durationSec : null,
          addedAt: typeof item.addedAt === 'string' ? item.addedAt : nowIso(),
          updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : nowIso(),
          format: '',
          coverMime: '',
          url: remoteUrl,
        });
        continue;
      }
      const format = FORMAT_IDS.has(item.format) ? item.format : 'mp3';
      const filePath = path.join(this.tracksDir, `${item.id}.${extForFormat(format)}`);
      try {
        const info = await stat(filePath);
        if (!info.isFile() || info.size === 0) continue;
        seen.add(item.id);
        tracks.push({
          id: item.id,
          title: cleanText(item.title, 200, 'title') || cleanOriginalName(item.originalName).replace(/\.mp3$/i, '') || '未命名歌曲',
          artist: cleanText(item.artist, 200, 'artist'),
          album: cleanText(item.album, 200, 'album'),
          trackNumber: cleanText(item.trackNumber, 20, 'trackNumber'),
          year: cleanText(item.year, 20, 'year'),
          genre: cleanText(item.genre, 100, 'genre'),
          originalName: cleanOriginalName(item.originalName),
          size: info.size,
          sha256: typeof item.sha256 === 'string' ? item.sha256.slice(0, 64) : '',
          durationSec: Number.isFinite(item.durationSec) && item.durationSec >= 0 ? item.durationSec : null,
          addedAt: typeof item.addedAt === 'string' ? item.addedAt : nowIso(),
          updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : nowIso(),
          format,
          coverMime: typeof item.coverMime === 'string' && item.coverMime.startsWith('image/') ? item.coverMime.slice(0, 100) : '',
        });
      } catch {
        // A missing file is a stale library record; keep the on-disk file untouched
        // but hide the record so the UI never advertises an unplayable song.
      }
    }

    const trackIds = new Set(tracks.map((track) => track.id));
    const playlistIds = new Set();
    const playlists = [];
    for (const item of parsed.playlists) {
      if (!item || typeof item !== 'object') continue;
      if (typeof item.id !== 'string' || !SAFE_ID.test(item.id) || playlistIds.has(item.id)) continue;
      playlistIds.add(item.id);
      let name;
      try {
        name = cleanText(item.name, 80, 'name', { required: true });
      } catch {
        continue;
      }
      const ids = Array.isArray(item.trackIds) ? item.trackIds.filter((id) => typeof id === 'string' && trackIds.has(id)) : [];
      playlists.push({
        id: item.id,
        name,
        description: cleanText(item.description, 300, 'description'),
        trackIds: [...new Set(ids)],
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : nowIso(),
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : nowIso(),
      });
    }

    const revision = Number.isSafeInteger(parsed.revision) && parsed.revision >= 0 ? parsed.revision : 0;
    this.state = {
      version: STATE_VERSION,
      revision,
      tracks,
      playlists,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : nowIso(),
    };
    // Compare the full canonical document (including its trailing newline) so
    // an unchanged library is never rewritten merely because the plugin loaded.
    const canonical = `${JSON.stringify(this.state, null, 2)}\n`;
    if (canonical !== raw) await this.writeState(this.state);

    // Remove only our own leftover upload files; never touch arbitrary files.
    try {
      const { readdir } = await import('node:fs/promises');
      for (const name of await readdir(this.tmpDir)) {
        if (/^[a-f0-9]{32}\.part$/.test(name)) await rm(path.join(this.tmpDir, name), { force: true }).catch(() => {});
      }
    } catch {
      // Non-fatal cleanup.
    }
  }

  snapshot() {
    return clone(this.state);
  }

  async read() {
    await this.ready;
    await this.lock;
    return this.snapshot();
  }

  async writeState(state) {
    state.updatedAt = nowIso();
    const tmp = `${this.statePath}.${process.pid}.${randomUUID()}.tmp`;
    const json = `${JSON.stringify(state, null, 2)}\n`;
    await writeFile(tmp, json, 'utf8');
    try {
      await rename(tmp, this.statePath);
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => {});
      throw error;
    }
  }

  async mutate(operation) {
    await this.ready;
    const run = this.lock.then(async () => {
      const draft = clone(this.state);
      draft.revision = (Number.isSafeInteger(draft.revision) ? draft.revision : 0) + 1;
      const result = await operation(draft);
      await this.writeState(draft);
      this.state = draft;
      return { state: this.snapshot(), result: result === undefined ? null : clone(result) };
    });
    this.lock = run.catch(() => {});
    return run;
  }

  newUploadAttempt() {
    return randomUUID().replaceAll('-', '');
  }

  /** Validate an http(s) stream URL; returns '' when unusable. */
  normalizeRemoteUrl(value) {
    if (typeof value !== 'string') return '';
    const text = value.trim();
    if (!text) return '';
    try {
      const parsed = new URL(text);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      return text.slice(0, 2000);
    } catch {
      return '';
    }
  }

  /** Add a remote (URL-streamed) track record; no file is stored on disk. */
  async addRemoteTrack({ url, title } = {}) {
    const normalizedUrl = this.normalizeRemoteUrl(url);
    if (!normalizedUrl) throw new MusicError('请提供有效的 http(s) 音频链接', 400, 'invalid_url');
    await this.ready;
    return this.mutate(async (draft) => {
      const duplicate = draft.tracks.find((track) => track.url && track.url === normalizedUrl);
      if (duplicate) return { duplicate: true, track: duplicate };
      const now = nowIso();
      const id = newId('trk');
      const track = {
        id,
        title: cleanText(title, 200, 'title') || decodeURIComponent(normalizedUrl.split('/').pop() || '网络流'),
        artist: '',
        album: '',
        trackNumber: '',
        year: '',
        genre: '',
        originalName: '',
        size: 0,
        sha256: '',
        durationSec: null,
        addedAt: now,
        updatedAt: now,
        format: '',
        coverMime: '',
        url: normalizedUrl,
      };
      draft.tracks.unshift(track);
      return { duplicate: false, track };
    });
  }

  async commitUpload({ tmpPath, originalName, size, sha256, tags, format, cover }) {
    const safeName = cleanOriginalName(originalName);
    const safeFormat = FORMAT_IDS.has(format) ? format : 'mp3';
    let movedPath = null;
    let moved = false;
    let coverPath = null;
    let lyricsPath = null;
    try {
      const outcome = await this.mutate(async (draft) => {
        const duplicate = draft.tracks.find((track) => track.sha256 && track.sha256 === sha256);
        if (duplicate) return { duplicate: true, track: duplicate };
        const now = nowIso();
        const id = newId('trk');
        const finalPath = path.join(this.tracksDir, `${id}.${extForFormat(safeFormat)}`);
        await rename(tmpPath, finalPath);
        moved = true;
        movedPath = finalPath;
        const fallbackTitle = safeName.replace(/\.mp3$/i, '').trim() || '未命名歌曲';
        const track = {
          id,
          title: cleanText(tags?.title, 200, 'title') || fallbackTitle.slice(0, 200),
          artist: cleanText(tags?.artist, 200, 'artist'),
          album: cleanText(tags?.album, 200, 'album'),
          trackNumber: cleanText(tags?.trackNumber, 20, 'trackNumber'),
          year: cleanText(tags?.year, 20, 'year'),
          genre: cleanText(tags?.genre, 100, 'genre'),
          originalName: safeName,
          size,
          sha256,
          durationSec: null,
          addedAt: now,
          updatedAt: now,
          format: safeFormat,
          coverMime: '',
        };
        if (cover && cover.data && cover.data.length > 0 && typeof cover.mime === 'string' && cover.mime.startsWith('image/')) {
          coverPath = path.join(this.coversDir, `${id}.${coverExtForMime(cover.mime)}`);
          const tmpCover = `${coverPath}.${process.pid}.${randomUUID()}.tmp`;
          await writeFile(tmpCover, cover.data);
          await rename(tmpCover, coverPath);
          track.coverMime = cover.mime;
        }
        const lyricsText = typeof tags?.lyrics === 'string' ? tags.lyrics.trim() : '';
        if (lyricsText) {
          lyricsPath = path.join(this.lyricsDir, `${id}.lrc`);
          const tmpLyrics = `${lyricsPath}.${process.pid}.${randomUUID()}.tmp`;
          await writeFile(tmpLyrics, lyricsText, 'utf8');
          await rename(tmpLyrics, lyricsPath);
        }
        draft.tracks.unshift(track);
        return { duplicate: false, track };
      });
      return outcome;
    } catch (error) {
      if (moved && movedPath) await rm(movedPath, { force: true }).catch(() => {});
      if (coverPath) await rm(coverPath, { force: true }).catch(() => {});
      if (lyricsPath) await rm(lyricsPath, { force: true }).catch(() => {});
      throw error;
    } finally {
      if (!moved) await rm(tmpPath, { force: true }).catch(() => {});
    }
  }

  async updateTrack(id, input) {
    if (!SAFE_ID.test(String(id))) throw new MusicError('歌曲不存在', 404, 'not_found');
    const patch = {};
    if (Object.hasOwn(input ?? {}, 'title')) patch.title = cleanText(input.title, 200, '标题', { required: true });
    if (Object.hasOwn(input ?? {}, 'artist')) patch.artist = cleanText(input.artist, 200, '艺术家');
    if (Object.hasOwn(input ?? {}, 'album')) patch.album = cleanText(input.album, 200, '专辑');
    if (Object.hasOwn(input ?? {}, 'trackNumber')) patch.trackNumber = cleanText(input.trackNumber, 20, '曲目号');
    if (Object.hasOwn(input ?? {}, 'year')) patch.year = cleanText(input.year, 20, '年份');
    if (Object.hasOwn(input ?? {}, 'genre')) patch.genre = cleanText(input.genre, 100, '流派');
    if (Object.hasOwn(input ?? {}, 'durationSec')) {
      const duration = Number(input.durationSec);
      if (!Number.isFinite(duration) || duration < 0 || duration > 86400) {
        throw new MusicError('时长格式不正确', 400, 'invalid_input');
      }
      patch.durationSec = Math.round(duration * 1000) / 1000;
    }
    if (Object.keys(patch).length === 0) throw new MusicError('没有可更新的字段', 400, 'invalid_input');
    return this.mutate((draft) => {
      const track = draft.tracks.find((item) => item.id === id);
      if (!track) throw new MusicError('歌曲不存在', 404, 'not_found');
      Object.assign(track, patch, { updatedAt: nowIso() });
      return track;
    });
  }

  async deleteTrack(id) {
    if (!SAFE_ID.test(String(id))) throw new MusicError('歌曲不存在', 404, 'not_found');
    const outcome = await this.mutate((draft) => {
      const index = draft.tracks.findIndex((item) => item.id === id);
      if (index < 0) throw new MusicError('歌曲不存在', 404, 'not_found');
      const record = draft.tracks[index];
      const format = FORMAT_IDS.has(record.format) ? record.format : 'mp3';
      const coverMime = typeof record.coverMime === 'string' ? record.coverMime : '';
      draft.tracks.splice(index, 1);
      for (const playlist of draft.playlists) {
        if (playlist.trackIds.includes(id)) {
          playlist.trackIds = playlist.trackIds.filter((trackId) => trackId !== id);
          playlist.updatedAt = nowIso();
        }
      }
      return { id, format, coverMime };
    });
    await rm(path.join(this.tracksDir, `${outcome.result.id}.${extForFormat(outcome.result.format)}`), { force: true }).catch(() => {});
    if (outcome.result.coverMime) {
      await rm(this.coverFilePath(outcome.result.id, outcome.result.coverMime), { force: true }).catch(() => {});
    }
    await rm(this.lyricsFilePath(outcome.result.id), { force: true }).catch(() => {});
    return outcome;
  }

  async createPlaylist(input) {
    const name = cleanText(input?.name, 80, '歌单名称', { required: true });
    const description = cleanText(input?.description, 300, '歌单描述');
    return this.mutate((draft) => {
      const now = nowIso();
      const playlist = { id: newId('pl'), name, description, trackIds: [], createdAt: now, updatedAt: now };
      draft.playlists.push(playlist);
      return playlist;
    });
  }

  async updatePlaylist(id, input) {
    if (!SAFE_ID.test(String(id))) throw new MusicError('播放列表不存在', 404, 'not_found');
    const patch = {};
    if (Object.hasOwn(input ?? {}, 'name')) patch.name = cleanText(input.name, 80, '歌单名称', { required: true });
    if (Object.hasOwn(input ?? {}, 'description')) patch.description = cleanText(input.description, 300, '歌单描述');
    if (Object.keys(patch).length === 0) throw new MusicError('没有可更新的字段', 400, 'invalid_input');
    return this.mutate((draft) => {
      const playlist = draft.playlists.find((item) => item.id === id);
      if (!playlist) throw new MusicError('播放列表不存在', 404, 'not_found');
      Object.assign(playlist, patch, { updatedAt: nowIso() });
      return playlist;
    });
  }

  async deletePlaylist(id) {
    if (!SAFE_ID.test(String(id))) throw new MusicError('播放列表不存在', 404, 'not_found');
    return this.mutate((draft) => {
      const index = draft.playlists.findIndex((item) => item.id === id);
      if (index < 0) throw new MusicError('播放列表不存在', 404, 'not_found');
      const [removed] = draft.playlists.splice(index, 1);
      return { id: removed.id };
    });
  }

  async addTracksToPlaylist(id, trackIds) {
    if (!SAFE_ID.test(String(id))) throw new MusicError('播放列表不存在', 404, 'not_found');
    const ids = assertArray(trackIds, '歌曲列表');
    return this.mutate((draft) => {
      const playlist = draft.playlists.find((item) => item.id === id);
      if (!playlist) throw new MusicError('播放列表不存在', 404, 'not_found');
      const library = new Set(draft.tracks.map((track) => track.id));
      const additions = [];
      for (const trackId of ids) {
        if (typeof trackId !== 'string' || !library.has(trackId)) continue;
        if (playlist.trackIds.includes(trackId) || additions.includes(trackId)) continue;
        additions.push(trackId);
      }
      if (additions.length > 0) {
        playlist.trackIds.push(...additions);
        playlist.updatedAt = nowIso();
      }
      return { playlist, added: additions.length };
    });
  }

  async replacePlaylistTracks(id, trackIds) {
    if (!SAFE_ID.test(String(id))) throw new MusicError('播放列表不存在', 404, 'not_found');
    const ids = assertArray(trackIds, '歌曲列表');
    return this.mutate((draft) => {
      const playlist = draft.playlists.find((item) => item.id === id);
      if (!playlist) throw new MusicError('播放列表不存在', 404, 'not_found');
      const library = new Set(draft.tracks.map((track) => track.id));
      const next = [];
      const seen = new Set();
      for (const trackId of ids) {
        if (typeof trackId !== 'string' || !library.has(trackId)) {
          throw new MusicError('歌曲列表包含不存在的歌曲', 400, 'invalid_input');
        }
        if (seen.has(trackId)) throw new MusicError('歌曲列表包含重复歌曲', 400, 'invalid_input');
        seen.add(trackId);
        next.push(trackId);
      }
      playlist.trackIds = next;
      playlist.updatedAt = nowIso();
      return playlist;
    });
  }

  async removeTrackFromPlaylist(id, trackId) {
    if (!SAFE_ID.test(String(id))) throw new MusicError('播放列表不存在', 404, 'not_found');
    return this.mutate((draft) => {
      const playlist = draft.playlists.find((item) => item.id === id);
      if (!playlist) throw new MusicError('播放列表不存在', 404, 'not_found');
      const before = playlist.trackIds.length;
      playlist.trackIds = playlist.trackIds.filter((item) => item !== trackId);
      const removed = playlist.trackIds.length !== before;
      if (removed) playlist.updatedAt = nowIso();
      // DELETE is intentionally idempotent: a retried bulk membership edit can
      // repeat a removal that already succeeded without failing the whole save.
      return { playlist, removed };
    });
  }

  async audioFile(id) {
    if (!SAFE_ID.test(String(id))) throw new MusicError('歌曲不存在', 404, 'not_found');
    await this.ready;
    await this.lock;
    const track = this.state.tracks.find((item) => item.id === id);
    if (!track) throw new MusicError('歌曲不存在', 404, 'not_found');
    const format = FORMAT_IDS.has(track.format) ? track.format : 'mp3';
    const filePath = path.join(this.tracksDir, `${track.id}.${extForFormat(format)}`);
    try {
      const info = await stat(filePath);
      if (!info.isFile()) throw new MusicError('音频文件不可用', 404, 'not_found');
      return { track, filePath, size: info.size, format };
    } catch (error) {
      if (error instanceof MusicError) throw error;
      throw new MusicError('音频文件不可用', 404, 'not_found');
    }
  }

  /** Path of the stored cover file for a track (may not exist yet). */
  coverFilePath(id, mime) {
    return path.join(this.coversDir, `${id}.${coverExtForMime(mime)}`);
  }

  /** Path of the stored lyrics file for a track (may not exist yet). */
  lyricsFilePath(id) {
    return path.join(this.lyricsDir, `${id}.lrc`);
  }

  /** Stored lyrics text for a track, or '' when it has none. */
  async getLyrics(id) {
    if (!SAFE_ID.test(String(id))) throw new MusicError('歌曲不存在', 404, 'not_found');
    try {
      const text = await readFile(this.lyricsFilePath(id), 'utf8');
      return text.slice(0, 20000);
    } catch {
      return '';
    }
  }

  /** Persist (or clear, when empty) the lyrics text for a track. */
  async setLyrics(id, text) {
    if (!SAFE_ID.test(String(id))) throw new MusicError('歌曲不存在', 404, 'not_found');
    const body = (typeof text === 'string' ? text : '').trim().slice(0, 20000);
    const target = this.lyricsFilePath(id);
    if (!body) {
      await rm(target, { force: true }).catch(() => {});
      return { ok: true, lyrics: '' };
    }
    await mkdir(this.lyricsDir, { recursive: true });
    const tmp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(tmp, body, 'utf8');
    await rename(tmp, target);
    return { ok: true, lyrics: body };
  }

  /**
   * Persist an extracted cover: atomic file write first, then the record
   * update — a record claiming a cover whose file is missing self-heals via
   * the cover endpoint's lazy extraction, while an orphan file is harmless.
   */
  async setCover(id, cover) {
    if (!SAFE_ID.test(String(id))) throw new MusicError('歌曲不存在', 404, 'not_found');
    const mime = typeof cover?.mime === 'string' ? cover.mime.trim().toLowerCase() : '';
    if (!cover?.data || cover.data.length === 0 || !mime.startsWith('image/')) {
      throw new MusicError('封面数据无效', 400, 'invalid_input');
    }
    await this.ready;
    const target = this.coverFilePath(id, mime);
    const tmp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    await mkdir(this.coversDir, { recursive: true });
    await writeFile(tmp, cover.data);
    try {
      await rename(tmp, target);
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => {});
      throw error;
    }
    const outcome = await this.mutate((draft) => {
      const track = draft.tracks.find((item) => item.id === id);
      if (!track) throw new MusicError('歌曲不存在', 404, 'not_found');
      const previous = typeof track.coverMime === 'string' ? track.coverMime : '';
      track.coverMime = mime;
      track.updatedAt = nowIso();
      return { track, previous };
    });
    const { previous } = outcome.result;
    if (previous && previous !== mime) {
      await rm(this.coverFilePath(id, previous), { force: true }).catch(() => {});
    }
    return outcome;
  }
}
