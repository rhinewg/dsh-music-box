import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => readFile(path.join(root, name), 'utf8');

const pkg = JSON.parse(await read('package.json'));
assert.equal(pkg.name, 'dsh-music-box');
assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
assert.equal(pkg.repository?.url, 'git+https://github.com/rhinewg/dsh-music-box.git');
assert.ok(pkg.homepage?.startsWith('https://github.com/rhinewg/dsh-music-box'));
assert.ok(pkg.bugs?.url?.startsWith('https://github.com/rhinewg/dsh-music-box'));
assert.ok(pkg.dsh?.bundle?.patch, 'bundle patch must be declared');
assert.equal(pkg.dsh?.client?.platform, 'web');
assert.ok(pkg.dsh?.client?.immediately, 'client should activate immediately');
assert.ok(pkg.dsh?.client?.inject?.includes('@deepseek-ai/dsh-client-ui-slots'));
assert.equal(pkg.exports['.'], './index.js');
assert.equal(pkg.exports['./client'], './client.js');
assert.equal(pkg.exports['./icon'], './icon.svg');
assert.ok(pkg.files.includes('client.js') && pkg.files.includes('lib') && pkg.files.includes('locale'));

const patch = await read('cordis.patch.yml');
assert.match(patch, /id:\s*dsh-music-box/);
assert.match(patch, /name:\s*['"]?dsh-music-box['"]?/);

for (const locale of ['zh', 'en']) {
  const data = JSON.parse(await read(`locale/${locale}.json`));
  assert.ok(data.meta?.title, `${locale} meta.title missing`);
  assert.ok(data.meta?.description, `${locale} meta.description missing`);
  assert.equal(data.meta.detail, 'docs/DETAIL.md');
}
await stat(path.join(root, 'docs/DETAIL.md'));

const icon = await read('icon.svg');
assert.match(icon, /^<svg\b/);
assert.match(icon, /viewBox="0 0 36 36"/);
assert.ok(Buffer.byteLength(icon) < 256 * 1024, 'icon exceeds 256 KiB');
for (const forbidden of ['<script', '<style', '<foreignObject', '<image', 'onload=']) {
  assert.ok(!icon.includes(forbidden), `icon must not contain ${forbidden}`);
}

const client = await read('client.js');
assert.match(client, /id:\s*"dsh-music-box"/);
assert.match(client, /sidebar\.panellist/);
assert.match(client, /name:\s*"main"/);
assert.match(client, /key:\s*PANEL_ID/);
assert.ok(!client.includes('@deepseek-ai/dsh-client-ui-primitives'), 'must not import Harness primitives');
assert.ok(!client.includes('document.body.appendChild'), 'must not append a second app');
assert.doesNotThrow(() => new Function(client), 'client bundle must compile as a classic script');

// `rt` only exists inside components (each starts with `const rt = runtime`).
// The runtime scope must call the bare `request` helper; a stray `rt.` there
// is a ReferenceError at click time (bit us twice: uploadFiles, deleteTrack).
const runtimeStart = client.indexOf('function createRuntime(');
const runtimeScopeEnd = client.indexOf('const rt = runtime', runtimeStart);
assert.ok(runtimeStart !== -1 && runtimeScopeEnd !== -1, 'runtime scope markers missing');
assert.ok(
  !/rt\./.test(client.slice(runtimeStart, runtimeScopeEnd)),
  'runtime scope must not reference rt (use the bare request helper)',
);

const styleBlock = /const STYLES = `([\s\S]*?)`;/.exec(client)?.[1] ?? '';
assert.ok(styleBlock.length > 1000, 'style block missing');
assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(styleBlock), 'UI styles must use host theme tokens, not literal hex colors');
assert.ok(!/@deepseek-ai\/dsh-/.test(styleBlock), 'unexpected package reference');

// Keep every visible t("key") call backed by both supplied dictionaries.
const dictBlock = (name) => new RegExp(`const ${name} = \\{([\\s\\S]*?)\\n    \\};`).exec(client)?.[1] ?? '';
const dictKeys = (block) => [...block.matchAll(/^\s{6}([A-Za-z0-9_]+):/gm)].map((match) => match[1]);
const zhKeys = new Set(dictKeys(dictBlock('ZH')));
const enKeys = new Set(dictKeys(dictBlock('EN')));
const usedKeys = new Set([
  ...[...client.matchAll(/\bt\("([A-Za-z0-9_]+)"/g)].map((match) => match[1]),
  ...[...client.matchAll(/rt\.t\("([A-Za-z0-9_]+)"/g)].map((match) => match[1]),
]);
const missingZh = [...usedKeys].filter((key) => !zhKeys.has(key));
const missingEn = [...usedKeys].filter((key) => !enKeys.has(key));
assert.deepEqual(missingZh, [], `missing zh keys: ${missingZh.join(', ')}`);
assert.deepEqual(missingEn, [], `missing en keys: ${missingEn.join(', ')}`);
assert.deepEqual([...zhKeys].filter((key) => !enKeys.has(key)), []);
assert.deepEqual([...enKeys].filter((key) => !zhKeys.has(key)), []);

// Host entry must export the observed DSH entrypoint shape.
const host = await read('index.js');
assert.match(host, /export const inject = \['webServer'\]/);
assert.match(host, /export function apply\(ctx, config/);

console.log(`Static checks passed: DSH ${pkg.engines.dsh}, ${zhKeys.size} locale keys, ${Buffer.byteLength(icon)} byte icon.`);
