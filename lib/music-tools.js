import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { detectAudioFormatFile, readAudioCover, readAudioTags, SUPPORTED_FORMAT_TEXT } from './audio-formats.js';
import { MusicError } from './music-store.js';

/** The single `music_box` tool's accepted actions. */
export const MUSIC_BOX_ACTIONS = [
  'list', 'search', 'state', 'import', 'update', 'remove',
  'playlists', 'create_playlist', 'add_to_playlist', 'remove_from_playlist',
  'play', 'pause', 'stop', 'next', 'previous', 'playback', 'lyrics',
];

const LIST_LIMIT = 60;
const IMPORT_LIMIT = 20;

/** Appended to playback tool results when no client has touched the bridge recently. */
const CLIENT_OFFLINE_NOTE = '客户端不在线：命令已入队（约 2 分钟内有效），客户端上线（打开 DSH 的音乐面板）后会立即领取执行。';

function trackSummary(track) {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist || '',
    album: track.album || '',
    trackNumber: track.trackNumber || '',
    year: track.year || '',
    genre: track.genre || '',
    format: track.format || 'mp3',
    durationSec: Number.isFinite(track.durationSec) ? track.durationSec : null,
  };
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.round(seconds);
  const min = Math.floor(total / 60);
  const sec = total % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
}

/**
 * Import one local audio file into the library, reusing the same detect →
 * read-tags → commit pipeline as the HTTP upload route. The source file is
 * copied into the store's tmp dir (never moved), so the user's original stays
 * untouched; the copy is renamed to the canonical tracks/ path on commit.
 */
async function importFile(store, sourcePath) {
  if (typeof sourcePath !== 'string' || sourcePath.trim() === '') {
    throw new MusicError('文件路径不能为空', 400, 'invalid_input');
  }
  const resolved = path.resolve(sourcePath.trim());
  let info;
  try {
    info = await stat(resolved);
  } catch {
    throw new MusicError(`文件不存在或无法访问：${resolved}`, 404, 'not_found');
  }
  if (!info.isFile()) throw new MusicError(`不是普通文件：${resolved}`, 400, 'invalid_input');
  if (info.size === 0) throw new MusicError(`文件内容为空：${resolved}`, 400, 'empty_file');
  if (info.size > store.maxUploadBytes) {
    throw new MusicError(`文件超过上限 ${Math.round(store.maxUploadBytes / 1024 / 1024)} MB：${resolved}`, 413, 'file_too_large');
  }
  await store.ready;
  await mkdir(store.tmpDir, { recursive: true });
  const originalName = path.basename(resolved);
  const attempt = store.newUploadAttempt();
  const tmpPath = path.join(store.tmpDir, `${attempt}.part`);
  let size = 0;
  const hash = createHash('sha256');
  const limiter = new Transform({
    transform(chunk, _encoding, callback) {
      size += chunk.length;
      if (size > store.maxUploadBytes) {
        callback(new MusicError(`文件超过上限 ${Math.round(store.maxUploadBytes / 1024 / 1024)} MB`, 413, 'file_too_large'));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  try {
    await pipeline(createReadStream(resolved), limiter, createWriteStream(tmpPath, { flags: 'wx' }));
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw error;
  }
  const format = await detectAudioFormatFile(tmpPath);
  if (!format) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw new MusicError(`文件内容不是受支持的音频格式（${SUPPORTED_FORMAT_TEXT}）：${originalName}`, 415, 'unsupported_media');
  }
  const tags = await readAudioTags(tmpPath, format);
  // Sidecar .lrc (same basename, .lrc extension) is the usual synced-lyric source.
  if (!tags.lyrics) {
    const lrcPath = path.join(path.dirname(resolved), `${path.basename(resolved, path.extname(resolved))}.lrc`);
    try {
      const lrc = await readFile(lrcPath, 'utf8');
      if (lrc.trim()) tags.lyrics = lrc.slice(0, 20000);
    } catch { /* no sidecar */ }
  }
  const cover = await readAudioCover(tmpPath, format);
  return store.commitUpload({ tmpPath, originalName, size, sha256: hash.digest('hex'), tags, format, cover });
}

function trackLine(track) {
  const dur = formatDuration(track.durationSec);
  const artist = track.artist ? ` — ${track.artist}` : '';
  return `${track.title}${artist} [${track.format}${dur ? `, ${dur}` : ''}] (id: ${track.id})`;
}

/** Parse LRC-style lyrics into timed lines; unsynced text yields t=null lines. */
function parseLyrics(text) {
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
function activeLyricIndex(lines, position) {
  let idx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const t = lines[i].t;
    if (t === null) continue;
    if (t <= position + 0.2) idx = i;
    else break;
  }
  return idx;
}

/** Compact, bounded text the model reads as the tool result. */
function formatResult(args, value) {
  if (!value || typeof value !== 'object') return String(value ?? '');
  if (value.ok === false) return `操作失败：${value.error || '未知错误'}`;
  const action = typeof args?.action === 'string' ? args.action : '';
  switch (action) {
    case 'list':
    case 'search': {
      if (!value.tracks || value.tracks.length === 0) return '曲库为空，没有匹配的歌曲。可用 action=import 导入本地音频文件。';
      const head = action === 'search' ? `搜索「${value.query}」命中 ${value.total} 首：` : `曲库共 ${value.total} 首，显示前 ${value.shown} 首：`;
      return head + '\n' + value.tracks.map(trackLine).join('\n') + (value.total > value.tracks.length ? `\n…（其余 ${value.total - value.tracks.length} 首未显示）` : '');
    }
    case 'state':
      return `曲库：${value.trackCount} 首 / ${value.playlistCount} 个歌单，总时长约 ${Math.round((value.totalDurationSec || 0) / 60)} 分钟。` +
        (value.playback
          ? ` 播放状态：${value.playback.trackTitle || value.playback.trackId || '未知'}${value.playback.isPlaying ? '（播放中）' : '（暂停）'}`
          : value.client && value.client.clientOnline === false
            ? ' 播放状态：客户端不在线（打开 DSH 的音乐面板即上线）。'
            : ' 播放状态：客户端在线，尚未上报播放状态。');
    case 'import': {
      const parts = [];
      if (value.imported?.length) parts.push(`已导入 ${value.imported.length} 首：${value.imported.map((t) => t.title).join('、')}`);
      if (value.duplicates?.length) parts.push(`已存在（跳过）${value.duplicates.length} 首：${value.duplicates.map((t) => t.title).join('、')}`);
      if (value.errors?.length) parts.push(`失败 ${value.errors.length} 个：${value.errors.map((e) => `${e.path}（${e.message}）`).join('；')}`);
      return parts.length ? parts.join('\n') : '没有导入任何文件。';
    }
    case 'lyrics': {
      if (!value.trackId) return value.note || '当前没有正在播放的歌曲。';
      const head = `《${value.title || '未知'}》${value.artist ? ` — ${value.artist}` : ''}`;
      if (value.lyrics === null || value.lyrics === undefined) return `${head}：这首歌没有歌词（内嵌或侧车 .lrc）。`;
      if (value.synced) return `${head}（同步歌词）\n当前行：${value.line || '（间奏/前奏）'}\n下一行：${value.next || '—'}`;
      return `${head}（非同步歌词）\n${String(value.lyrics).slice(0, 1500)}`;
    }
    case 'update':
      return `已更新《${value.track?.title}》的元数据。`;
    case 'remove':
      return `已删除歌曲（id: ${value.removed}）。`;
    case 'playlists':
      return value.playlists?.length
        ? `共 ${value.playlists.length} 个歌单：\n` + value.playlists.map((pl) => `${pl.name}（${pl.trackCount} 首，id: ${pl.id}）${pl.description ? ` — ${pl.description}` : ''}`).join('\n')
        : '还没有歌单。可用 action=create_playlist 创建。';
    case 'create_playlist':
      return `已创建歌单「${value.playlist?.name}」（id: ${value.playlist?.id}）。`;
    case 'add_to_playlist':
      return `已向歌单添加 ${value.added} 首歌曲。`;
    case 'remove_from_playlist':
      return value.removed ? '已从歌单移除该歌曲。' : '该歌曲不在此歌单中。';
    case 'play':
      return value.clientOnline === false
        ? `播放命令已入队。${CLIENT_OFFLINE_NOTE}`
        : '播放命令已下发：客户端在线，通常数秒内开始播放。';
    case 'pause':
      return value.clientOnline === false
        ? `暂停命令已入队。${CLIENT_OFFLINE_NOTE}`
        : '暂停命令已下发：客户端在线，通常数秒内生效。';
    case 'stop':
      return value.clientOnline === false
        ? `停止命令已入队。${CLIENT_OFFLINE_NOTE}`
        : '停止命令已下发：客户端在线，通常数秒内生效。';
    case 'next':
      return value.clientOnline === false
        ? `下一首命令已入队。${CLIENT_OFFLINE_NOTE}`
        : '下一首命令已下发：客户端在线，通常数秒内生效。';
    case 'previous':
      return value.clientOnline === false
        ? `上一首命令已入队。${CLIENT_OFFLINE_NOTE}`
        : '上一首命令已下发：客户端在线，通常数秒内生效。';
    case 'playback':
      if (value.playing === null || value.playing === undefined) {
        return value.clientOnline === false
          ? '客户端不在线（音乐盒客户端可能未运行）：打开 DSH 的音乐面板即上线。'
          : '客户端在线，但尚未上报播放状态。';
      }
      return `正在播放：${value.trackTitle || value.trackId || '未知'}${value.isPlaying ? '（播放中）' : '（暂停）'}${Number.isFinite(value.currentTime) ? `，进度约 ${Math.round(value.currentTime)}s` : ''}。${value.clientOnline === false ? ' 注意：客户端已离线，以上为最后一次上报的状态。' : ''}`;
    default:
      return JSON.stringify(value);
  }
}

/**
 * Build the single `music_box` agent tool. Library actions run immediately
 * against the MusicStore; playback actions enqueue a command for the client.
 * @param {{ store: import('./music-store.js').MusicStore, playback: import('./playback-commands.js').PlaybackCommands }} deps
 */
export function createMusicBoxTool({ store, playback }) {
  /** Enqueue a playback command and report client liveness alongside it. */
  const enqueueCommand = (command) => {
    const item = playback.enqueue(command);
    const clientOnline = playback.clientOnline();
    return { ok: true, queued: true, commandId: item.id, clientOnline, ...(clientOnline ? {} : { note: CLIENT_OFFLINE_NOTE }) };
  };

  async function dispatch(args) {
    const action = typeof args?.action === 'string' ? args.action : '';
    switch (action) {
      case 'list': {
        const state = await store.read();
        const tracks = state.tracks.slice(0, LIST_LIMIT).map(trackSummary);
        return { ok: true, total: state.tracks.length, shown: tracks.length, tracks };
      }
      case 'search': {
        const query = typeof args?.query === 'string' ? args.query.trim().toLowerCase() : '';
        const state = await store.read();
        if (!query) {
          const tracks = state.tracks.slice(0, LIST_LIMIT).map(trackSummary);
          return { ok: true, query: '', total: state.tracks.length, shown: tracks.length, tracks, note: '未提供关键词，返回全部（截断）' };
        }
        const matches = state.tracks.filter((track) =>
          [track.title, track.artist, track.album].some((field) => (field || '').toLowerCase().includes(query)));
        const tracks = matches.slice(0, LIST_LIMIT).map(trackSummary);
        return { ok: true, query: args.query.trim(), total: matches.length, shown: tracks.length, tracks };
      }
      case 'state': {
        const state = await store.read();
        const totalDuration = state.tracks.reduce((sum, track) => sum + (track.durationSec || 0), 0);
        return {
          ok: true,
          trackCount: state.tracks.length,
          playlistCount: state.playlists.length,
          totalDurationSec: Math.round(totalDuration),
          revision: state.revision,
          playback: playback.getState(),
          client: playback.getLiveness(),
        };
      }
      case 'import': {
        const rawPaths = Array.isArray(args?.paths) ? args.paths : (args?.paths ? [args.paths] : (typeof args?.path === 'string' ? [args.path] : []));
        const paths = rawPaths.filter((p) => typeof p === 'string' && p.trim()).slice(0, IMPORT_LIMIT);
        if (paths.length === 0) throw new MusicError('请提供至少一个本地音频文件路径（paths）', 400, 'invalid_input');
        const imported = [];
        const duplicates = [];
        const errors = [];
        for (const filePath of paths) {
          try {
            const outcome = await importFile(store, filePath);
            if (outcome.result.duplicate) duplicates.push(trackSummary(outcome.result.track));
            else imported.push(trackSummary(outcome.result.track));
          } catch (error) {
            errors.push({ path: filePath, message: error instanceof MusicError ? error.message : String(error?.message || error) });
          }
        }
        return { ok: errors.length === 0, imported, duplicates, errors };
      }
      case 'update': {
        const trackId = typeof args?.trackId === 'string' ? args.trackId.trim() : '';
        if (!trackId) throw new MusicError('请提供 trackId', 400, 'invalid_input');
        const patch = {};
        if (args?.title !== undefined) patch.title = args.title;
        if (args?.artist !== undefined) patch.artist = args.artist;
        if (args?.album !== undefined) patch.album = args.album;
        if (args?.trackNumber !== undefined) patch.trackNumber = args.trackNumber;
        if (args?.year !== undefined) patch.year = args.year;
        if (args?.genre !== undefined) patch.genre = args.genre;
        if (Object.keys(patch).length === 0) throw new MusicError('没有可更新的字段（title/artist/album/trackNumber/year/genre）', 400, 'invalid_input');
        const outcome = await store.updateTrack(trackId, patch);
        return { ok: true, track: trackSummary(outcome.result) };
      }
      case 'remove': {
        const trackId = typeof args?.trackId === 'string' ? args.trackId.trim() : '';
        if (!trackId) throw new MusicError('请提供 trackId', 400, 'invalid_input');
        await store.deleteTrack(trackId);
        return { ok: true, removed: trackId };
      }
      case 'playlists': {
        const state = await store.read();
        return {
          ok: true,
          playlists: state.playlists.map((playlist) => ({
            id: playlist.id, name: playlist.name, description: playlist.description, trackCount: playlist.trackIds.length,
          })),
        };
      }
      case 'create_playlist': {
        const name = typeof args?.name === 'string' ? args.name.trim() : '';
        if (!name) throw new MusicError('请提供歌单名称（name）', 400, 'invalid_input');
        const outcome = await store.createPlaylist({ name, description: typeof args?.description === 'string' ? args.description : '' });
        return { ok: true, playlist: { id: outcome.result.id, name: outcome.result.name } };
      }
      case 'add_to_playlist': {
        const playlistId = typeof args?.playlistId === 'string' ? args.playlistId.trim() : '';
        const trackIds = Array.isArray(args?.trackIds) ? args.trackIds : [];
        if (!playlistId) throw new MusicError('请提供 playlistId', 400, 'invalid_input');
        const outcome = await store.addTracksToPlaylist(playlistId, trackIds);
        return { ok: true, added: outcome.result.added };
      }
      case 'remove_from_playlist': {
        const playlistId = typeof args?.playlistId === 'string' ? args.playlistId.trim() : '';
        const trackId = typeof args?.trackId === 'string' ? args.trackId.trim() : '';
        if (!playlistId || !trackId) throw new MusicError('请提供 playlistId 和 trackId', 400, 'invalid_input');
        const outcome = await store.removeTrackFromPlaylist(playlistId, trackId);
        return { ok: true, removed: outcome.result.removed };
      }
      case 'play': {
        const trackId = typeof args?.trackId === 'string' ? args.trackId.trim() : '';
        if (trackId) {
          const state = await store.read();
          if (!state.tracks.some((track) => track.id === trackId)) {
            throw new MusicError(`歌曲不存在：${trackId}（可先用 action=list 查看可用歌曲）`, 404, 'not_found');
          }
        }
        return enqueueCommand({ kind: 'play', ...(trackId ? { trackId } : {}), ...(args?.shuffle === true ? { shuffle: true } : {}) });
      }
      case 'pause':
        return enqueueCommand({ kind: 'pause' });
      case 'stop':
        return enqueueCommand({ kind: 'stop' });
      case 'next':
        return enqueueCommand({ kind: 'next' });
      case 'previous':
        return enqueueCommand({ kind: 'previous' });
      case 'playback': {
        const state = playback.getState();
        const liveness = playback.getLiveness();
        if (!state) {
          return {
            ok: true,
            playing: null,
            ...liveness,
            note: liveness.clientOnline
              ? '客户端在线，但尚未上报播放状态。'
              : '客户端不在线（音乐盒客户端可能未运行）：打开 DSH 的音乐面板即上线。',
          };
        }
        return { ok: true, ...state, ...liveness };
      }
      case 'lyrics': {
        const requested = typeof args?.trackId === 'string' ? args.trackId.trim() : '';
        const state = playback.getState();
        const trackId = requested || (state && typeof state.trackId === 'string' ? state.trackId : '');
        if (!trackId) {
          return { ok: true, trackId: null, note: '当前没有正在播放的歌曲，也没有指定 trackId；先用 play 播放或传 trackId。' };
        }
        const track = (store.state?.tracks || []).find((t) => t.id === trackId);
        const lyrics = await store.getLyrics(trackId);
        const title = track?.title || '';
        const artist = track?.artist || '';
        if (!lyrics) return { ok: true, trackId, title, artist, lyrics: null, note: '这首歌没有内嵌或侧车歌词。' };
        const position = Number(state?.currentTime ?? state?.position ?? 0) || 0;
        const parsed = parseLyrics(lyrics);
        if (!parsed.synced) {
          return { ok: true, trackId, title, artist, synced: false, lyrics: lyrics.slice(0, 4000) };
        }
        const idx = activeLyricIndex(parsed.lines, position);
        return {
          ok: true, trackId, title, artist, synced: true, position,
          line: idx >= 0 ? parsed.lines[idx].text : '',
          next: idx >= 0 && parsed.lines[idx + 1] && parsed.lines[idx + 1].t !== null ? parsed.lines[idx + 1].text : '',
        };
      }
      default:
        throw new MusicError(`未知操作：${action || '(空)'}。可用操作：${MUSIC_BOX_ACTIONS.join(', ')}`, 400, 'unknown_action');
    }
  }

  return {
    name: 'music_box',
    description:
      '操作本地 DSH 音乐盒（dsh-music-box）的曲库与播放。用 action 选择操作：\n' +
      '- 曲库（立即生效）：list 列出歌曲、search 按关键词搜（query）、state 曲库与播放概览、import 从本地路径导入音频（paths，支持 MP3/FLAC/WAV/OGG/Opus/M4A）、update 改元数据（trackId+title/artist/album/trackNumber/year/genre）、remove 删除（trackId）。\n' +
      '- 歌单（立即生效）：playlists 列出、create_playlist 创建（name）、add_to_playlist 加歌（playlistId+trackIds）、remove_from_playlist 移出一首（playlistId+trackId）。\n' +
      '- 播放（经命令队列下发；结果含 clientOnline 在线状态——在线时数秒内执行，不在线时命令入队（约 2 分钟有效）、客户端上线即执行，请告知用户打开 DSH 的音乐面板）：play 播放（可带 trackId，或 shuffle 随机）、pause 暂停、stop 停止、next 下一首、previous 上一首、playback 查询当前播放。\n' +
      '- 歌词：lyrics 查询当前（或指定 trackId）歌曲的歌词——同步歌词按播放进度返回当前行/下一行，非同步返回全文；无歌词时说明。\n' +
      '先用 list/search 拿到 trackId 再做 update/remove/play 等操作。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: MUSIC_BOX_ACTIONS,
          description: '要执行的操作，见工具描述。',
        },
        query: { type: 'string', description: 'search 的关键词，匹配标题/艺术家/专辑。' },
        trackId: { type: 'string', description: '目标歌曲 id（update/remove/play/add_to_playlist 等）。' },
        trackIds: { type: 'array', items: { type: 'string' }, description: '歌曲 id 数组（add_to_playlist）。' },
        paths: { type: 'array', items: { type: 'string' }, description: 'import 用的本地音频文件绝对路径数组。' },
        title: { type: 'string', description: 'update 修改标题。' },
        artist: { type: 'string', description: 'update 修改艺术家。' },
        album: { type: 'string', description: 'update 修改专辑。' },
        trackNumber: { type: 'string', description: 'update 修改曲目号（如 "3" 或 "3/12"）。' },
        year: { type: 'string', description: 'update 修改年份（如 "2024"）。' },
        genre: { type: 'string', description: 'update 修改流派。' },
        playlistId: { type: 'string', description: '目标歌单 id。' },
        name: { type: 'string', description: 'create_playlist 的歌单名称。' },
        description: { type: 'string', description: 'create_playlist 的歌单描述。' },
        shuffle: { type: 'boolean', description: 'play 时随机播放整个曲库。' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render(toolArgs, value) {
        return [{ type: 'text', text: formatResult(toolArgs, value) }];
      },
    },
    async execute(args) {
      try {
        return await dispatch(args || {});
      } catch (error) {
        if (error instanceof MusicError) return { ok: false, error: error.message, code: error.code };
        throw error;
      }
    },
  };
}
