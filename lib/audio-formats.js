import { open } from 'node:fs/promises';
import { looksLikeMp3Bytes, readMp3Picture, readMp3Tags } from './mp3.js';

/**
 * Common audio formats for the music box: detection by magic bytes plus
 * best-effort tag reading. Like mp3.js this is intentionally minimal —
 * unknown or malformed files fall back to the filename in the UI, where the
 * user can always correct the metadata by hand.
 */
export const AUDIO_FORMATS = {
  mp3: { extensions: ['.mp3'], mime: 'audio/mpeg', label: 'MP3' },
  flac: { extensions: ['.flac'], mime: 'audio/flac', label: 'FLAC' },
  wav: { extensions: ['.wav'], mime: 'audio/wav', label: 'WAV' },
  ogg: { extensions: ['.ogg', '.oga'], mime: 'audio/ogg', label: 'OGG' },
  opus: { extensions: ['.opus'], mime: 'audio/ogg', label: 'Opus' },
  m4a: { extensions: ['.m4a', '.m4b', '.mp4', '.alac'], mime: 'audio/mp4', label: 'M4A' },
};

export const FORMAT_IDS = new Set(Object.keys(AUDIO_FORMATS));
export const UPLOAD_EXTENSIONS = new Set(Object.values(AUDIO_FORMATS).flatMap((entry) => entry.extensions));
export const SUPPORTED_FORMAT_TEXT = 'MP3 / FLAC / WAV / OGG / Opus / M4A';

/** Stored file extension is the canonical format id (mp3/flac/wav/ogg/opus/m4a). */
export function extForFormat(format) {
  return FORMAT_IDS.has(format) ? format : 'mp3';
}

export function mimeForFormat(format) {
  return (AUDIO_FORMATS[format] ?? AUDIO_FORMATS.mp3).mime;
}

export function formatForExtension(name) {
  const lowered = String(name ?? '').toLowerCase();
  for (const [format, entry] of Object.entries(AUDIO_FORMATS)) {
    if (entry.extensions.some((extension) => lowered.endsWith(extension))) return format;
  }
  return null;
}

function emptyTags() {
  return { title: '', artist: '', album: '', trackNumber: '', year: '', genre: '', lyrics: '' };
}

/** Reduce a free-form date/year string to a four-digit year when possible. */
function cleanYear(value) {
  const text = String(value ?? '').trim();
  const match = text.match(/^(\d{4})/);
  return match ? match[1] : text.slice(0, 20);
}

/** Strip an ID3v2 TCON reference prefix like "(17)" and cap the length. */
function cleanGenre(value) {
  return String(value ?? '').trim().replace(/^\(\d+\)\s*/, '').slice(0, 100);
}

/** Payload of the first Ogg page (segment table aware), or null. */
function firstOggPagePayload(buffer) {
  if (buffer.length < 28) return null;
  const segmentCount = buffer[26];
  if (segmentCount === 0) return null;
  let payloadLength = 0;
  for (let i = 0; i < segmentCount; i += 1) payloadLength += buffer[27 + i];
  const start = 27 + segmentCount;
  if (start + payloadLength > buffer.length) return null;
  return buffer.subarray(start, start + payloadLength);
}

/**
 * Identify a format from magic bytes. Checks strict container signatures
 * first and only then falls back to the looser MP3 frame-sync sniff.
 */
export function detectAudioFormatBytes(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  const head = buffer.subarray(0, Math.min(buffer.length, 64 * 1024));
  if (head.toString('latin1', 0, 4) === 'fLaC') return 'flac';
  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WAVE') return 'wav';
  if (head.toString('latin1', 0, 4) === 'OggS') {
    const payload = firstOggPagePayload(head);
    return payload && payload.toString('latin1', 0, 8) === 'OpusHead' ? 'opus' : 'ogg';
  }
  const atFour = head.toString('latin1', 4, 8);
  if (atFour === 'ftyp' || atFour === 'moov' || atFour === 'mdat') return 'm4a';
  if (looksLikeMp3Bytes(head)) return 'mp3';
  return null;
}

export async function detectAudioFormatFile(filePath) {
  const handle = await open(filePath, 'r');
  try {
    const { size } = await handle.stat();
    if (size < 12) return null;
    const probe = Buffer.alloc(Math.min(64 * 1024, size));
    const { bytesRead } = await handle.read(probe, 0, probe.length, 0);
    return detectAudioFormatBytes(probe.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

/** Shared Vorbis Comment packet body: vendor + count + KEY=value entries. */
function parseVorbisComment(buffer, offset, end) {
  const result = emptyTags();
  const readU32 = (position) => (position + 4 > end ? null : buffer.readUIntLE(position, 4));
  let position = offset;
  const vendorLength = readU32(position);
  if (vendorLength === null || position + 4 + vendorLength > end) return result;
  position += 4 + vendorLength;
  let count = readU32(position);
  if (count === null) return result;
  position += 4;
  count = Math.min(count, 64);
  for (let i = 0; i < count; i += 1) {
    const length = readU32(position);
    if (length === null || position + 4 + length > end) break;
    position += 4;
    const text = buffer.toString('utf8', position, position + length);
    position += length;
    const separator = text.indexOf('=');
    if (separator <= 0) continue;
    const key = text.slice(0, separator).trim().toUpperCase();
    if (key === 'LYRICS') {
      // Synced LRC lives in the LYRICS tag; keep its newlines (no collapse).
      if (!result.lyrics) result.lyrics = text.slice(separator + 1).trim().slice(0, 20000);
      continue;
    }
    const value = text.slice(separator + 1).replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!value) continue;
    if (key === 'TITLE' && !result.title) result.title = value;
    else if (key === 'ARTIST' && !result.artist) result.artist = value;
    else if (key === 'ALBUM' && !result.album) result.album = value;
    else if (key === 'TRACKNUMBER' && !result.trackNumber) result.trackNumber = value;
    else if (key === 'DATE' && !result.year) result.year = value;
    else if (key === 'GENRE' && !result.genre) result.genre = value;
  }
  return result;
}

/** FLAC: walk metadata blocks after the "fLaC" magic, parse the comment block. */
async function readFlacTags(filePath) {
  const handle = await open(filePath, 'r');
  try {
    const { size } = await handle.stat();
    const headLength = Math.min(size, 1024 * 1024);
    const head = Buffer.alloc(headLength);
    await handle.read(head, 0, headLength, 0);
    if (head.toString('latin1', 0, 4) !== 'fLaC') return emptyTags();
    let position = 4;
    for (let block = 0; block < 32 && position + 4 <= head.length; block += 1) {
      const isLast = (head[position] & 0x80) !== 0;
      const type = head[position] & 0x7f;
      const length = (head[position + 1] << 16) | (head[position + 2] << 8) | head[position + 3];
      position += 4;
      if (length < 0 || position + length > head.length) break;
      if (type === 4) return parseVorbisComment(head, position, position + length);
      position += length;
      if (isLast) break;
    }
    return emptyTags();
  } finally {
    await handle.close();
  }
}

const MAX_COVER_BYTES = 4 * 1024 * 1024;

/** File extension used for a stored cover, derived from its mime. */
export function coverExtForMime(mime) {
  switch (String(mime).toLowerCase()) {
    case 'image/jpeg': return 'jpg';
    case 'image/png': return 'png';
    case 'image/gif': return 'gif';
    case 'image/webp': return 'webp';
    case 'image/bmp': return 'bmp';
    default: return 'img';
  }
}

/** Sniff a raster image mime from magic bytes; null when unrecognized. */
function sniffImageMime(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer[0] === 0x89 && buffer.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  const head6 = buffer.toString('latin1', 0, 6);
  if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'image/gif';
  if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Parse a FLAC PICTURE block payload — the same structure OGG stores
 * base64-encoded as METADATA_BLOCK_PICTURE. Returns { mime, data }; mime may
 * be empty (callers sniff magic bytes when it is).
 */
function parsePictureBlock(buffer, offset, end) {
  let pos = offset;
  const readU32 = () => {
    if (pos + 4 > end) return null;
    const value = buffer.readUIntLE(pos, 4);
    pos += 4;
    return value;
  };
  const pictureType = readU32();
  if (pictureType === null) return null;
  const mimeLength = readU32();
  if (mimeLength === null || mimeLength > 255 || pos + mimeLength > end) return null;
  const mime = buffer.toString('latin1', pos, pos + mimeLength).trim();
  pos += mimeLength;
  const descriptionLength = readU32();
  if (descriptionLength === null || pos + descriptionLength > end) return null;
  pos += descriptionLength;
  if (pos + 16 > end) return null;
  pos += 16; // width, height, depth, colors — unused here
  if (pos >= end) return null;
  const data = buffer.subarray(pos, end);
  if (data.length === 0) return null;
  return { mime, data };
}

/** FLAC: read the first PICTURE block (type 6), seeking past audio data. */
async function readFlacPicture(filePath) {
  const handle = await open(filePath, 'r');
  try {
    const { size } = await handle.stat();
    if (size < 8) return null;
    const magic = Buffer.alloc(4);
    const magicRead = await handle.read(magic, 0, 4, 0);
    if (magicRead.bytesRead < 4 || magic.toString('latin1') !== 'fLaC') return null;
    let position = 4;
    for (let block = 0; block < 64 && position + 4 <= size; block += 1) {
      const header = Buffer.alloc(4);
      const headerRead = await handle.read(header, 0, 4, position);
      if (headerRead.bytesRead < 4) break;
      const isLast = (header[0] & 0x80) !== 0;
      const type = header[0] & 0x7f;
      const length = (header[1] << 16) | (header[2] << 8) | header[3];
      position += 4;
      if (length < 0 || position + length > size) break;
      if (type === 6) {
        if (length > MAX_COVER_BYTES + 64) return null; // oversized cover
        const payload = Buffer.alloc(length);
        await handle.read(payload, 0, length, position);
        return parsePictureBlock(payload, 0, length);
      }
      position += length;
      if (isLast) break;
    }
    return null;
  } finally {
    await handle.close();
  }
}

/** Ogg pages: concatenate payloads up to maxTotal bytes (comment-packet search). */
async function readOggPayloadStream(filePath, maxTotal) {
  const handle = await open(filePath, 'r');
  try {
    const { size } = await handle.stat();
    const headLength = Math.min(size, 256 * 1024);
    const head = Buffer.alloc(headLength);
    await handle.read(head, 0, headLength, 0);
    const payloads = [];
    let total = 0;
    let position = 0;
    while (position + 27 <= head.length) {
      if (head.toString('latin1', position, position + 4) !== 'OggS') break;
      const segmentCount = head[position + 26];
      if (segmentCount === 0 || position + 27 + segmentCount > head.length) break;
      let payloadLength = 0;
      for (let i = 0; i < segmentCount; i += 1) payloadLength += head[position + 27 + i];
      if (position + 27 + segmentCount + payloadLength > head.length) break;
      payloads.push(head.subarray(position + 27 + segmentCount, position + 27 + segmentCount + payloadLength));
      total += payloadLength;
      position += 27 + segmentCount + payloadLength;
      if (total >= maxTotal) break;
    }
    return Buffer.concat(payloads, total);
  } finally {
    await handle.close();
  }
}

/** Locate the Vorbis/Opus comment packet inside an Ogg payload stream. */
function oggCommentPacket(stream) {
  const vorbisMarker = Buffer.concat([Buffer.from([0x03]), Buffer.from('vorbis', 'latin1')]);
  const opusMarker = Buffer.from('OpusTags', 'latin1');
  let index = stream.indexOf(vorbisMarker);
  let marker = vorbisMarker;
  if (index === -1) {
    index = stream.indexOf(opusMarker);
    marker = opusMarker;
  }
  return index === -1 ? null : { start: index + marker.length, end: stream.length };
}

/** Ogg (Vorbis) / Opus: find METADATA_BLOCK_PICTURE in the comment packet. */
async function readOggPicture(filePath) {
  // Base64 expands ~4/3, so covers need a much larger page window than text tags.
  const stream = await readOggPayloadStream(filePath, 6 * 1024 * 1024);
  const packet = oggCommentPacket(stream);
  if (!packet) return null;
  return parseOggPictureComment(stream, packet.start, packet.end);
}

/**
 * Walk Vorbis comment entries for METADATA_BLOCK_PICTURE (base64-encoded
 * FLAC PICTURE); never applies the 200-char text truncation used for tags.
 */
function parseOggPictureComment(buffer, offset, end) {
  const readU32 = (position) => (position + 4 > end ? null : buffer.readUIntLE(position, 4));
  let position = offset;
  const vendorLength = readU32(position);
  if (vendorLength === null || position + 4 + vendorLength > end) return null;
  position += 4 + vendorLength;
  let count = readU32(position);
  if (count === null) return null;
  position += 4;
  count = Math.min(count, 64);
  for (let i = 0; i < count; i += 1) {
    const length = readU32(position);
    if (length === null || position + 4 + length > end) break;
    position += 4;
    if (length <= 8 * 1024 * 1024) {
      const text = buffer.toString('utf8', position, position + length);
      const separator = text.indexOf('=');
      if (separator > 0 && text.slice(0, separator).trim().toUpperCase() === 'METADATA_BLOCK_PICTURE') {
        const encoded = buffer.toString('latin1', position + separator + 1, position + length);
        let decoded = null;
        try {
          decoded = Buffer.from(encoded, 'base64');
        } catch {
          decoded = null;
        }
        if (decoded && decoded.length > 0) return parsePictureBlock(decoded, 0, decoded.length);
      }
    }
    position += length;
  }
  return null;
}

/** Read the moov box payload (capped at 8 MiB); null when absent. */
async function readMoovBuffer(filePath) {
  const handle = await open(filePath, 'r');
  try {
    const { size } = await handle.stat();
    let position = 0;
    for (let guard = 0; guard < 10000 && position + 8 <= size; guard += 1) {
      const header = Buffer.alloc(8);
      const { bytesRead } = await handle.read(header, 0, 8, position);
      if (bytesRead < 8) break;
      let boxSize = header.readUInt32BE(0);
      const type = header.toString('latin1', 4, 8);
      let headerSize = 8;
      if (boxSize === 1) {
        if (position + 16 > size) break;
        const large = Buffer.alloc(8);
        await handle.read(large, 0, 8, position + 8);
        const value = large.readBigUInt64BE(0);
        if (value > BigInt(Number.MAX_SAFE_INTEGER)) break;
        boxSize = Number(value);
        headerSize = 16;
      } else if (boxSize === 0) {
        boxSize = size - position;
      }
      if (boxSize < headerSize || position + boxSize > size) break;
      if (type === 'moov') {
        const moovLength = Math.min(boxSize - headerSize, 8 * 1024 * 1024);
        const moov = Buffer.alloc(moovLength);
        await handle.read(moov, 0, moovLength, position + headerSize);
        return moov;
      }
      position += boxSize;
    }
    return null;
  } finally {
    await handle.close();
  }
}

/** M4A/MP4: read the ©cov cover atom (magic-sniffed at 0/4/8 preambles). */
async function readM4aPicture(filePath) {
  const moov = await readMoovBuffer(filePath);
  if (!moov) return null;
  const udta = findBox(moov, 0, moov.length, 'udta');
  if (!udta) return null;
  const meta = findBox(moov, udta.start, udta.end, 'meta');
  let ilstRange = meta ? { start: meta.start + 4, end: meta.end } : null;
  if (ilstRange && ilstRange.end - ilstRange.start < 4) ilstRange = null;
  const ilst = ilstRange ? findBox(moov, ilstRange.start, ilstRange.end, 'ilst') : null;
  if (!ilst) return null;
  let itemPosition = ilst.start;
  while (itemPosition + 8 <= ilst.end) {
    const itemSize = moov.readUInt32BE(itemPosition);
    if (itemSize < 8 || itemPosition + itemSize > ilst.end) break;
    const itemType = moov.toString('latin1', itemPosition + 4, itemPosition + 8);
    if (itemType === '©cov') {
      const data = findBox(moov, itemPosition + 8, itemPosition + itemSize, 'data');
      if (data && data.end - data.start >= 8) {
        for (const skip of [0, 4, 8]) {
          const start = data.start + skip;
          if (start >= data.end) continue;
          const mime = sniffImageMime(moov.subarray(start, Math.min(start + 16, data.end)));
          if (mime) {
            const picture = moov.subarray(start, data.end);
            return picture.length <= MAX_COVER_BYTES ? { mime, data: picture } : null;
          }
        }
      }
      return null;
    }
    itemPosition += itemSize;
  }
  return null;
}

/** INFO/bext text is usually ANSI, but modern tools write UTF-8; prefer UTF-8 when valid. */
function decodeWavText(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return buffer.toString('latin1');
  }
}

/** WAV: walk RIFF chunks (seeking, never loading audio data); LIST/INFO + bext. */
async function readWavTags(filePath) {
  const handle = await open(filePath, 'r');
  try {
    const { size } = await handle.stat();
    const result = emptyTags();
    let position = 12;
    for (let guard = 0; guard < 100000 && position + 8 <= size; guard += 1) {
      const header = Buffer.alloc(8);
      const { bytesRead } = await handle.read(header, 0, 8, position);
      if (bytesRead < 8) break;
      const id = header.toString('latin1', 0, 4);
      const chunkSize = header.readUIntLE(4, 4);
      if (id === 'LIST' && chunkSize >= 4) {
        const dataLength = Math.min(chunkSize, 64 * 1024);
        const data = Buffer.alloc(dataLength);
        await handle.read(data, 0, dataLength, position + 8);
        if (data.toString('latin1', 0, 4) === 'INFO') applyInfoSubchunks(data.subarray(4), result);
      } else if (id === 'bext' && chunkSize >= 4 && !result.title) {
        const data = Buffer.alloc(Math.min(chunkSize, 1024));
        await handle.read(data, 0, data.length, position + 8);
        const description = decodeWavText(data.subarray(0, Math.min(256, data.length))).split('\0')[0].replace(/\s+/g, ' ').trim();
        if (description) result.title = description.slice(0, 200);
      }
      position += 8 + chunkSize + (chunkSize % 2);
    }
    return result;
  } finally {
    await handle.close();
  }
}

function applyInfoSubchunks(buffer, result) {
  let position = 0;
  while (position + 8 <= buffer.length) {
    const id = buffer.toString('latin1', position, position + 4);
    const size = buffer.readUIntLE(position + 4, 4);
    if (position + 8 + size > buffer.length) break;
    const text = decodeWavText(buffer.subarray(position + 8, position + 8 + size))
      .split('\0')[0]
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
    if (id === 'INAM' && !result.title) result.title = text;
    else if (id === 'IART' && !result.artist) result.artist = text;
    else if (id === 'IPRD' && !result.album) result.album = text;
    else if (id === 'IGNR' && !result.genre) result.genre = text;
    else if (id === 'ICRD' && !result.year) result.year = text;
    position += 8 + size + (size % 2);
  }
}

/** Ogg (Vorbis) / Opus: concatenate early page payloads, find the comment packet. */
async function readOggTags(filePath) {
  const stream = await readOggPayloadStream(filePath, 64 * 1024);
  const packet = oggCommentPacket(stream);
  if (!packet) return emptyTags();
  return parseVorbisComment(stream, packet.start, packet.end);
}

function decodeMetaText(buffer) {
  if (!buffer || buffer.length === 0) return '';
  let text;
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    text = new TextDecoder('utf-16be').decode(buffer.subarray(2));
  } else if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    text = new TextDecoder('utf-16le').decode(buffer.subarray(2));
  } else {
    text = new TextDecoder('utf-8').decode(buffer);
  }
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

/**
 * Parse a trkn packed-binary payload: [reserved u16][value u16 BE]
 * [total u16 BE]. Writers differ slightly, so probe two offsets and validate
 * the range; returns "3", "3/12" or "" when nothing plausible is found.
 */
function parseTrkn(payload) {
  for (const [valueOffset, totalOffset] of [[2, 4], [0, 2]]) {
    if (payload.length < valueOffset + 2) continue;
    const value = payload.readUInt16BE(valueOffset);
    if (value >= 1 && value <= 200) {
      let total = 0;
      if (payload.length >= totalOffset + 2) total = payload.readUInt16BE(totalOffset);
      return total >= 1 && total <= 200 ? `${value}/${total}` : String(value);
    }
  }
  return '';
}

/** Find a child box inside a buffer slice; returns its payload range. */
function findBox(buffer, start, end, type) {
  let position = start;
  while (position + 8 <= end) {
    const boxSize = buffer.readUInt32BE(position);
    if (boxSize < 8 || position + boxSize > end) break;
    if (buffer.toString('latin1', position + 4, position + 8) === type) {
      return { start: position + 8, end: position + boxSize };
    }
    position += boxSize;
  }
  return null;
}

/**
 * M4A/MP4: walk top-level boxes by size (skipping mdat without loading it),
 * then read moov > udta > meta > ilst iTunes atoms (©nam / ©ART / ©alb).
 * The 'data' sub-atom preamble is probed at 0/4/8 bytes so both common
 * layouts decode cleanly; best-effort either way.
 */
async function readM4aTags(filePath) {
  const result = emptyTags();
  const moov = await readMoovBuffer(filePath);
  if (!moov) return result;
  const udta = findBox(moov, 0, moov.length, 'udta');
  if (!udta) return result;
  const meta = findBox(moov, udta.start, udta.end, 'meta');
  // 'meta' is a FullBox: four version/flags bytes before its children.
  let ilstRange = meta ? { start: meta.start + 4, end: meta.end } : null;
  if (ilstRange && ilstRange.end - ilstRange.start < 4) ilstRange = null;
  const ilst = ilstRange ? findBox(moov, ilstRange.start, ilstRange.end, 'ilst') : null;
  if (!ilst) return result;
  let itemPosition = ilst.start;
  while (itemPosition + 8 <= ilst.end) {
    const itemSize = moov.readUInt32BE(itemPosition);
    if (itemSize < 8 || itemPosition + itemSize > ilst.end) break;
    const itemType = moov.toString('latin1', itemPosition + 4, itemPosition + 8);
    const data = findBox(moov, itemPosition + 8, itemPosition + itemSize, 'data');
    if (itemType === 'trkn' && data) {
      // trkn is a packed binary struct, not text — parseTrkn handles it.
      if (!result.trackNumber) result.trackNumber = parseTrkn(moov.subarray(data.start, data.end));
    } else if (data && data.end - data.start >= 8) {
      for (const skip of [0, 4, 8]) {
        if (data.end - (data.start + skip) <= 0) continue;
        const text = decodeMetaText(moov.subarray(data.start + skip, data.end));
        if (!text) continue;
        if (itemType === '©nam' && !result.title) result.title = text;
        else if (itemType === '©ART' && !result.artist) result.artist = text;
        else if (itemType === '©alb' && !result.album) result.album = text;
        else if (itemType === '©day' && !result.year) result.year = text;
        else if (itemType === '©gen' && !result.genre) result.genre = text;
        else if (itemType === '©lyr' && !result.lyrics) result.lyrics = text.slice(0, 20000);
        break;
      }
    }
    itemPosition += itemSize;
  }
  return result;
}

/** Best-effort tags for any supported format; never throws for bad content. */
export async function readAudioTags(filePath, format) {
  try {
    let tags;
    switch (format) {
      case 'flac':
        tags = await readFlacTags(filePath);
        break;
      case 'wav':
        tags = await readWavTags(filePath);
        break;
      case 'ogg':
      case 'opus':
        tags = await readOggTags(filePath);
        break;
      case 'm4a':
        tags = await readM4aTags(filePath);
        break;
      case 'mp3':
      default: {
        const mp3 = await readMp3Tags(filePath);
        tags = {
          title: mp3.title,
          artist: mp3.artist,
          album: mp3.album,
          trackNumber: mp3.trackNumber,
          year: mp3.year,
          genre: mp3.genre,
        };
        break;
      }
    }
    // Normalize free-form fields once for every format: dates reduce to a
    // four-digit year and TCON reference prefixes like "(17)" are stripped.
    return { ...tags, lyrics: tags.lyrics || '', year: cleanYear(tags.year), genre: cleanGenre(tags.genre) };
  } catch {
    return emptyTags();
  }
}

/**
 * Best-effort embedded cover art for any supported format; never throws.
 * Returns { mime, data } with a validated image/* mime (sniffed from magic
 * bytes when the container declares none), or null. WAV has no standard
 * embedded-cover field, so it always returns null. Covers larger than 4 MiB
 * are rejected — the sidebar does not need multi-megabyte artwork.
 */
export async function readAudioCover(filePath, format) {
  try {
    let cover = null;
    switch (format) {
      case 'flac':
        cover = await readFlacPicture(filePath);
        break;
      case 'ogg':
      case 'opus':
        cover = await readOggPicture(filePath);
        break;
      case 'm4a':
        cover = await readM4aPicture(filePath);
        break;
      case 'wav':
        cover = null;
        break;
      case 'mp3':
      default:
        cover = await readMp3Picture(filePath);
        break;
    }
    if (!cover || !cover.data || cover.data.length === 0 || cover.data.length > MAX_COVER_BYTES) return null;
    const declared = typeof cover.mime === 'string' ? cover.mime.trim().toLowerCase() : '';
    const mime = /^image\/[a-z0-9.+-]+$/.test(declared) ? declared : sniffImageMime(cover.data);
    if (!mime) return null;
    return { mime, data: cover.data };
  } catch {
    return null;
  }
}
