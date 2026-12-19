import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMusicHandler } from './lib/http.js';
import { DEFAULT_MAX_UPLOAD_BYTES, MusicStore } from './lib/music-store.js';

const PACKAGE_DIR = path.dirname(fileURLToPath(import.meta.url));

export const inject = ['webServer'];

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ dataDir?: string, maxUploadBytes?: number }} [config]
 */
export function apply(ctx, config = {}) {
  const configuredDir = typeof config?.dataDir === 'string' ? config.dataDir.trim() : '';
  const dataDir = configuredDir
    ? (path.isAbsolute(configuredDir) ? configuredDir : path.resolve(PACKAGE_DIR, configuredDir))
    : path.join(PACKAGE_DIR, 'data');
  const requestedLimit = Number(config?.maxUploadBytes);
  const maxUploadBytes = Number.isFinite(requestedLimit) && requestedLimit >= 1024 * 1024
    ? Math.min(Math.round(requestedLimit), 2 * 1024 * 1024 * 1024)
    : DEFAULT_MAX_UPLOAD_BYTES;

  const store = new MusicStore({ dataDir, maxUploadBytes });
  let advertisedOrigin = '';
  try {
    advertisedOrigin = ctx.webServer.getOrigin?.() ?? ctx.get?.('webApp')?.getAdvertisedUrl?.() ?? '';
  } catch {
    advertisedOrigin = '';
  }
  const router = createMusicHandler(store, { advertisedOrigin });

  ctx.effect(
    () => ctx.webServer.register({
      kind: 'prefix',
      path: router.prefix,
      handler: router.handler,
    }),
    'dsh-music-box: HTTP routes',
  );
  ctx.logger?.info?.(`[dsh-music-box] music library ready at ${dataDir}`);
}
