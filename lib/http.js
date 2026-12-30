import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  SUPPORTED_FORMAT_TEXT,
  UPLOAD_EXTENSIONS,
  detectAudioFormatFile,
  formatForExtension,
  mimeForFormat,
  readAudioCover,
  readAudioTags,
} from './audio-formats.js';
import { MusicError } from './music-store.js';

export const ROUTE_PREFIX = '/api/dsh-music-box';
const JSON_LIMIT = 256 * 1024;

function securityHeaders() {
  return {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
}

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.writableEnded || res.destroyed) return;
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    ...securityHeaders(),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    ...extraHeaders,
  });
  res.end(body);
}

function sendError(res, status, code, message) {
  sendJson(res, status, { ok: false, error: { code, message } });
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > JSON_LIMIT) throw new MusicError('请求内容过大', 413, 'payload_too_large');
    chunks.push(chunk);
  }
  if (size === 0) return {};
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new MusicError('请求内容不是有效的 JSON', 400, 'invalid_json');
  }
  if (!isPlainObject(parsed)) throw new MusicError('请求内容必须是一个对象', 400, 'invalid_input');
  return parsed;
}

function parseRange(header, size) {
  if (typeof header !== 'string' || !header.startsWith('bytes=')) return null;
  const spec = header.slice(6).split(',')[0].trim();
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match || size <= 0) return 'invalid';
  const [, startText, endText] = match;
  let start;
  let end;
  if (startText === '') {
    if (endText === '') return 'invalid';
    const suffix = Number(endText);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(startText);
    end = endText === '' ? size - 1 : Number(endText);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) {
      return 'invalid';
    }
    end = Math.min(end, size - 1);
  }
  return { start, end };
}

/**
 * Build the host-side route handler.
 *
 * Every request first passes the DSH host admission gate (`connection.admit`
 * or the legacy `connection.requestRejection`), supplied through
 * `options.admission`. It must return a rejection HTTP status, or
 * `undefined` when admitted. The gate fails closed when absent or throwing.
 * The token handed out by GET /state is an additional CSRF/fence layer for
 * mutations, and Origin is checked to be same-origin.
 */
export function createMusicHandler(store, options = {}) {
  const token = options.token ?? randomBytes(24).toString('base64url');
  const admission = typeof options.admission === 'function' ? options.admission : () => 503;
  const advertisedOrigin = (() => {
    try {
      return options.advertisedOrigin ? new URL(options.advertisedOrigin).origin : null;
    } catch {
      return null;
    }
  })();
  const advertisedHost = advertisedOrigin ? new URL(advertisedOrigin).host.toLowerCase() : '';
  const limits = { maxUploadBytes: store.maxUploadBytes };
  const playback = options.playback ?? null;

  async function handle(req, res) {
    let url;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      sendError(res, 400, 'bad_request', '请求地址无效');
      return;
    }
    if (url.pathname !== ROUTE_PREFIX && !url.pathname.startsWith(`${ROUTE_PREFIX}/`)) {
      sendError(res, 404, 'not_found', '接口不存在');
      return;
    }

    const method = (req.method ?? 'GET').toUpperCase();
    let rejection;
    try {
      rejection = admission(req);
    } catch {
      rejection = 503;
    }
    if (typeof rejection === 'number' && rejection !== 0) {
      const status = rejection === 401 || rejection === 403 || rejection === 503 ? rejection : 403;
      const code = status === 401 ? 'authentication_required' : status === 403 ? 'forbidden' : 'admission_unavailable';
      const message = status === 401
        ? '需要先登录 DSH 后访问音乐盒'
        : status === 403
          ? 'DSH 宿主认证拒绝了这次音乐盒请求'
          : 'DSH 宿主登录检查尚未就绪或暂时出错，请稍后重试';
      sendError(res, status, code, message);
      return;
    }

    const host = String(req.headers.host ?? '').toLowerCase();
    const origin = req.headers.origin;
    if (typeof origin === 'string' && origin.length > 0) {
      let originHost = '';
      try {
        originHost = new URL(origin).host.toLowerCase();
      } catch {
        originHost = '';
      }
      if (!originHost || (originHost !== host && originHost !== advertisedHost)) {
        sendError(res, 403, 'forbidden_origin', '不允许跨站访问音乐库');
        return;
      }
    }
    if (method !== 'GET' && method !== 'HEAD') {
      const supplied = req.headers['x-dsh-music-box-token'];
      if (typeof supplied !== 'string' || supplied.length !== token.length || supplied !== token) {
        sendError(res, 403, 'forbidden_token', '缺少或无效的音乐库操作令牌');
        return;
      }
    }

    let segments;
    try {
      segments = url.pathname.slice(ROUTE_PREFIX.length).split('/').filter(Boolean).map((part) => decodeURIComponent(part));
    } catch {
      sendError(res, 400, 'bad_request', '请求路径编码无效');
      return;
    }

    try {
      if (segments.length === 1 && segments[0] === 'health' && (method === 'GET' || method === 'HEAD')) {
        sendJson(res, 200, { ok: true, name: 'dsh-music-box', version: 1 });
        return;
      }

      if (segments.length === 1 && segments[0] === 'state' && method === 'GET') {
        const state = await store.read();
        sendJson(res, 200, { ok: true, token, state, limits });
        return;
      }

      // Playback bridge for the agent tool: the client polls `commands`,
      // executes them against its audio element, acks, and reports state back.
      // Any bridge request doubles as a liveness heartbeat (recordPoll), so
      // agent tool results can tell the model whether a client is online.
      if (segments[0] === 'playback') {
        if (!playback) {
          sendError(res, 503, 'playback_unavailable', '播放控制暂不可用');
          return;
        }
        if (segments.length === 2 && segments[1] === 'commands' && (method === 'GET' || method === 'HEAD')) {
          playback.recordPoll();
          sendJson(res, 200, { ok: true, commands: playback.pendingCommands() });
          return;
        }
        if (segments.length === 2 && segments[1] === 'state' && method === 'GET') {
          sendJson(res, 200, { ok: true, state: playback.getState(), client: playback.getLiveness() });
          return;
        }
        if (segments.length === 2 && segments[1] === 'ack' && method === 'POST') {
          const body = await readJsonBody(req);
          playback.recordPoll();
          if (typeof body.commandId === 'string' && body.commandId) playback.ack(body.commandId);
          sendJson(res, 200, { ok: true });
          return;
        }
        if (segments.length === 2 && segments[1] === 'state' && method === 'POST') {
          const body = await readJsonBody(req);
          playback.recordPoll();
          playback.reportState({
            trackId: typeof body.trackId === 'string' ? body.trackId : null,
            trackTitle: typeof body.trackTitle === 'string' ? body.trackTitle.slice(0, 200) : '',
            isPlaying: body.isPlaying === true,
            currentTime: Number.isFinite(Number(body.currentTime)) ? Number(body.currentTime) : 0,
          });
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      if (segments[0] === 'tracks' && segments.length === 3 && segments[2] === 'audio' && (method === 'GET' || method === 'HEAD')) {
        const { filePath, size, format } = await store.audioFile(segments[1]);
        const range = parseRange(req.headers.range, size);
        if (range === 'invalid') {
          res.writeHead(416, {
            ...securityHeaders(),
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Range': `bytes */${size}`,
          });
          res.end(JSON.stringify({ ok: false, error: { code: 'range_not_satisfiable', message: '请求的音频范围无效' } }));
          return;
        }
        const start = range?.start ?? 0;
        const end = range?.end ?? size - 1;
        const status = range ? 206 : 200;
        res.writeHead(status, {
          ...securityHeaders(),
          'Content-Type': mimeForFormat(format),
          'Accept-Ranges': 'bytes',
          'Content-Length': String(end - start + 1),
          ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
        });
        if (method === 'HEAD') {
          res.end();
          return;
        }
        const stream = createReadStream(filePath, { start, end });
        stream.on('error', () => res.destroy());
        stream.pipe(res);
        return;
      }

      if (segments[0] === 'tracks' && segments.length === 3 && segments[2] === 'lyrics' && (method === 'GET' || method === 'HEAD')) {
        const lyrics = await store.getLyrics(segments[1]);
        sendJson(res, 200, { ok: true, lyrics });
        return;
      }

      if (segments[0] === 'tracks' && segments.length === 3 && segments[2] === 'lyrics' && method === 'PUT') {
        const body = await readJsonBody(req);
        sendJson(res, 200, await store.setLyrics(segments[1], body?.lyrics));
        return;
      }

      if (segments[0] === 'tracks' && segments.length === 3 && segments[2] === 'cover' && (method === 'GET' || method === 'HEAD')) {
        const { track, filePath, format } = await store.audioFile(segments[1]);
        let mime = typeof track.coverMime === 'string' ? track.coverMime : '';
        let coverPath = null;
        if (mime) {
          const candidate = store.coverFilePath(track.id, mime);
          try {
            const info = await stat(candidate);
            if (info.isFile()) coverPath = candidate;
          } catch { /* fall through to lazy extraction */ }
        }
        if (!coverPath) {
          // Migration path: records imported before covers existed get a
          // one-shot lazy extraction, persisted so later requests are cheap.
          const cover = await readAudioCover(filePath, format);
          if (cover) {
            try {
              await store.setCover(track.id, cover);
              coverPath = store.coverFilePath(track.id, cover.mime);
              mime = cover.mime;
            } catch { /* serve 404 below if persistence fails */ }
          }
        }
        if (!coverPath) {
          sendError(res, 404, 'not_found', '这首歌曲没有内嵌封面');
          return;
        }
        const info = await stat(coverPath);
        res.writeHead(200, {
          ...securityHeaders(),
          'Content-Type': mime,
          'Content-Length': String(info.size),
          'Cache-Control': 'private, max-age=86400',
        });
        if (method === 'HEAD') {
          res.end();
          return;
        }
        const stream = createReadStream(coverPath);
        stream.on('error', () => res.destroy());
        stream.pipe(res);
        return;
      }

      if (segments.length === 1 && segments[0] === 'tracks' && method === 'POST') {
        const contentType = req.headers['content-type'];
        if (typeof contentType === 'string' && contentType.includes('application/json')) {
          const body = await readJsonBody(req);
          await store.ready;
          const outcome = await store.addRemoteTrack({ url: body?.url, title: body?.title });
          sendJson(res, outcome.result.duplicate ? 200 : 201, {
            ok: true,
            duplicate: outcome.result.duplicate,
            track: outcome.result.track,
            state: outcome.state,
          });
          return;
        }
        const filename = url.searchParams.get('filename') ?? '';
        const originalName = filename.replaceAll('\\', '/').split('/').pop() ?? '';
        if (!originalName || originalName.length > 240 || !formatForExtension(originalName)) {
          sendError(res, 400, 'invalid_file', `只支持 ${SUPPORTED_FORMAT_TEXT} 音频文件`);
          return;
        }
        const declaredLength = Number(req.headers['content-length']);
        if (Number.isFinite(declaredLength) && declaredLength > store.maxUploadBytes) {
          sendError(res, 413, 'file_too_large', `单个文件不能超过 ${Math.round(store.maxUploadBytes / 1024 / 1024)} MB`);
          return;
        }
        await store.ready;
        await mkdir(store.tmpDir, { recursive: true });
        const attempt = store.newUploadAttempt();
        const tmpPath = path.join(store.tmpDir, `${attempt}.part`);
        let size = 0;
        const hash = createHash('sha256');
        const limiter = new Transform({
          transform(chunk, _encoding, callback) {
            size += chunk.length;
            if (size > store.maxUploadBytes) {
              callback(new MusicError(`单个文件不能超过 ${Math.round(store.maxUploadBytes / 1024 / 1024)} MB`, 413, 'file_too_large'));
              return;
            }
            hash.update(chunk);
            callback(null, chunk);
          },
        });
        try {
          await pipeline(req, limiter, (await import('node:fs')).createWriteStream(tmpPath, { flags: 'wx' }));
        } catch (error) {
          await rm(tmpPath, { force: true }).catch(() => {});
          throw error;
        }
        if (size === 0) {
          await rm(tmpPath, { force: true }).catch(() => {});
          throw new MusicError('音频内容为空', 400, 'empty_file');
        }
        const format = await detectAudioFormatFile(tmpPath);
        if (!format) {
          await rm(tmpPath, { force: true }).catch(() => {});
          throw new MusicError(`文件内容不是受支持的音频格式（${SUPPORTED_FORMAT_TEXT}）`, 415, 'unsupported_media');
        }
        const tags = await readAudioTags(tmpPath, format);
        const cover = await readAudioCover(tmpPath, format);
        const outcome = await store.commitUpload({
          tmpPath,
          originalName,
          size,
          sha256: hash.digest('hex'),
          tags,
          format,
          cover,
        });
        sendJson(res, outcome.result.duplicate ? 200 : 201, {
          ok: true,
          duplicate: outcome.result.duplicate,
          track: outcome.result.track,
          state: outcome.state,
        });
        return;
      }

      if (segments[0] === 'tracks' && segments.length === 2 && method === 'PATCH') {
        const body = await readJsonBody(req);
        const outcome = await store.updateTrack(segments[1], body);
        sendJson(res, 200, { ok: true, track: outcome.result, state: outcome.state });
        return;
      }

      if (segments[0] === 'tracks' && segments.length === 2 && method === 'DELETE') {
        const outcome = await store.deleteTrack(segments[1]);
        sendJson(res, 200, { ok: true, state: outcome.state });
        return;
      }

      if (segments[0] === 'playlists' && segments.length === 1 && method === 'POST') {
        const body = await readJsonBody(req);
        const outcome = await store.createPlaylist(body);
        sendJson(res, 201, { ok: true, playlist: outcome.result, state: outcome.state });
        return;
      }

      if (segments[0] === 'playlists' && segments.length === 2 && method === 'PATCH') {
        const body = await readJsonBody(req);
        const outcome = await store.updatePlaylist(segments[1], body);
        sendJson(res, 200, { ok: true, playlist: outcome.result, state: outcome.state });
        return;
      }

      if (segments[0] === 'playlists' && segments.length === 2 && method === 'DELETE') {
        const outcome = await store.deletePlaylist(segments[1]);
        sendJson(res, 200, { ok: true, state: outcome.state });
        return;
      }

      if (segments[0] === 'playlists' && segments.length === 3 && segments[2] === 'tracks' && method === 'POST') {
        const body = await readJsonBody(req);
        const outcome = await store.addTracksToPlaylist(segments[1], body.trackIds);
        sendJson(res, 200, { ok: true, state: outcome.state, added: outcome.result.added });
        return;
      }

      if (segments[0] === 'playlists' && segments.length === 3 && segments[2] === 'tracks' && method === 'PUT') {
        const body = await readJsonBody(req);
        const outcome = await store.replacePlaylistTracks(segments[1], body.trackIds);
        sendJson(res, 200, { ok: true, state: outcome.state });
        return;
      }

      if (segments[0] === 'playlists' && segments.length === 4 && segments[2] === 'tracks' && method === 'DELETE') {
        const outcome = await store.removeTrackFromPlaylist(segments[1], segments[3]);
        sendJson(res, 200, { ok: true, state: outcome.state });
        return;
      }

      sendError(res, 404, 'not_found', '接口不存在');
    } catch (error) {
      if (error instanceof MusicError) {
        sendError(res, error.status, error.code, error.message);
        return;
      }
      const code = typeof error?.code === 'string' ? error.code : '';
      if (code === 'ERR_STREAM_PREMATURE_CLOSE' || code === 'ECONNRESET' || res.destroyed) {
        res.destroy();
        return;
      }
      sendError(res, 500, 'internal_error', '音乐库操作失败，请稍后重试');
    }
  }

  return {
    prefix: ROUTE_PREFIX,
    token,
    handler(req, res) {
      Promise.resolve(handle(req, res)).catch((error) => {
        if (!res.headersSent && !res.destroyed) sendError(res, 500, 'internal_error', '音乐库请求失败');
        else res.destroy();
      });
    },
  };
}
