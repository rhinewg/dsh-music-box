import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMusicHandler } from './lib/http.js';
import { DEFAULT_MAX_UPLOAD_BYTES, MusicStore } from './lib/music-store.js';
import { PlaybackCommands } from './lib/playback-commands.js';
import { createMusicBoxTool } from './lib/music-tools.js';

const PACKAGE_DIR = path.dirname(fileURLToPath(import.meta.url));

export const inject = ['webServer'];

function resolveDataDir(config = {}) {
  const configuredDir = typeof config?.dataDir === 'string' ? config.dataDir.trim() : '';
  if (configuredDir) {
    return path.isAbsolute(configuredDir) ? configuredDir : path.resolve(PACKAGE_DIR, configuredDir);
  }
  const bundledDataDir = path.join(PACKAGE_DIR, 'data');
  // A local development checkout (or a previous npm install that already has
  // user music in its old location) keeps using its bundled data directory.
  if (existsSync(path.join(bundledDataDir, 'state.json'))) return bundledDataDir;
  const explicitUserDir = typeof process.env.DSH_MUSIC_BOX_DATA_DIR === 'string' ? process.env.DSH_MUSIC_BOX_DATA_DIR.trim() : '';
  if (explicitUserDir) return path.resolve(explicitUserDir);
  const dshHome = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim()
    ? process.env.DSH_HOME.trim()
    : path.join(os.homedir(), '.dsh');
  return path.join(dshHome, 'music-box');
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ dataDir?: string, maxUploadBytes?: number }} [config]
 */
export function apply(ctx, config = {}) {
  const dataDir = resolveDataDir(config);
  const requestedLimit = Number(config?.maxUploadBytes);
  const maxUploadBytes = Number.isFinite(requestedLimit) && requestedLimit >= 1024 * 1024
    ? Math.min(Math.round(requestedLimit), 2 * 1024 * 1024 * 1024)
    : DEFAULT_MAX_UPLOAD_BYTES;

  const store = new MusicStore({ dataDir, maxUploadBytes });
  const playback = new PlaybackCommands();
  let advertisedOrigin = '';
  try {
    advertisedOrigin = ctx.webServer.getOrigin?.() ?? ctx.get?.('webApp')?.getAdvertisedUrl?.() ?? '';
  } catch {
    advertisedOrigin = '';
  }
  let admissionGate;
  ctx.inject(['connection', 'connection.authentication'], (loginCtx) => {
    const check = (req) => {
      const connection = loginCtx.get?.('connection') ?? loginCtx.connection;
      if (!connection) return 503;
      if (typeof connection.requestRejection === 'function') {
        return connection.requestRejection(req);
      }
      if (typeof connection.admit === 'function') {
        let absoluteUrl;
        try {
          const host = req.headers?.host ?? 'localhost';
          const scheme = req.socket?.encrypted === true ? 'https' : 'http';
          absoluteUrl = new URL(req.url ?? '/', `${scheme}://${host}`).href;
        } catch {
          absoluteUrl = 'http://localhost/';
        }
        const answer = connection.admit({
          method: req.method ?? 'GET',
          headers: req.headers,
          socket: req.socket,
          url: absoluteUrl,
        });
        if (typeof answer?.rejection === 'number') return answer.rejection;
        if (answer?.peer) return undefined;
        return 403;
      }
      return 503;
    };
    admissionGate = check;
    return () => {
      if (admissionGate === check) admissionGate = undefined;
    };
  });
  const router = createMusicHandler(store, {
    advertisedOrigin,
    admission: (req) => (admissionGate ? admissionGate(req) : 503),
    playback,
  });

  ctx.effect(
    () => ctx.webServer.register({
      kind: 'prefix',
      path: router.prefix,
      handler: router.handler,
    }),
    'dsh-music-box: HTTP routes',
  );
  // Expose the music box to the agent as a single tool. `tools` is optional,
  // so the plugin keeps serving its HTTP API in profiles without it.
  const tools = ctx.get('tools');
  if (tools && typeof tools.register === 'function') {
    const tool = createMusicBoxTool({ store, playback });
    ctx.effect(() => tools.register(tool), 'dsh-music-box: agent tool');
  }
  ctx.logger?.info?.(`[dsh-music-box] music library ready at ${dataDir}`);
}
