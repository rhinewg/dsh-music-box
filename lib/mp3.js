import { open } from 'node:fs/promises';

/**
 * Minimal, dependency-free MP3 helpers:
 * - sniff an MPEG audio payload (optionally behind an ID3v2 tag)
 * - read common ID3v2 / ID3v1 text frames for title, artist and album
 *
 * This is intentionally not a full ID3 implementation. Unknown frames are
 * skipped safely and the client can always correct metadata through the UI.
 */

function synchsafe(buffer, offset) {
  return (
    ((buffer[offset] & 0x7f) << 21)
    | ((buffer[offset + 1] & 0x7f) << 14)
    | ((buffer[offset + 2] & 0x7f) << 7)
    | (buffer[offset + 3] & 0x7f)
  );
}

function isFrameSync(buffer, offset) {
  if (offset + 4 > buffer.length) return false;
  const a = buffer[offset];
  const b = buffer[offset + 1];
  const c = buffer[offset + 2];
  if (a !== 0xff || (b & 0xe0) !== 0xe0) return false;
  const version = (b >> 3) & 0x03;
  const layer = (b >> 1) & 0x03;
  const bitrateIndex = (c >> 4) & 0x0f;
  const sampleRateIndex = (c >> 2) & 0x03;
  return version !== 1 && layer !== 0 && bitrateIndex !== 0 && bitrateIndex !== 15 && sampleRateIndex !== 3;
}

/**
 * Accepts an ID3v2-prefixed MP3 or a bare MPEG audio frame. Some encoders put
 * padding between the tag and the first frame, so scan a bounded amount.
 *
 * @param {Buffer} buffer first bytes of the candidate file
 */
export function looksLikeMp3Bytes(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  if (buffer.toString('latin1', 0, 3) === 'ID3') {
    if (buffer.length < 10) return false;
    const major = buffer[3];
    if (major < 2 || major > 4) return false;
    const tagSize = synchsafe(buffer, 6);
    const footer = major === 4 && (buffer[5] & 0x10) ? 10 : 0;
    const firstFrameAt = 10 + tagSize + footer;
    if (firstFrameAt + 4 > buffer.length) {
      // The tag extends past our sniff window. The header itself is valid and
      // the store still needs a non-empty payload; treat it as plausible.
      return true;
    }
    const limit = Math.min(buffer.length - 4, firstFrameAt + 65536);
    for (let i = firstFrameAt; i <= limit; i += 1) {
      if (isFrameSync(buffer, i)) return true;
    }
    return false;
  }
  const limit = Math.min(buffer.length - 4, 65536);
  for (let i = 0; i <= limit; i += 1) {
    if (isFrameSync(buffer, i)) return true;
  }
  return false;
}

export async function looksLikeMp3File(filePath) {
  const handle = await open(filePath, 'r');
  try {
    const { size } = await handle.stat();
    if (size < 64) return false;
    const probe = Buffer.alloc(Math.min(8192, size));
    const { bytesRead } = await handle.read(probe, 0, probe.length, 0);
    return looksLikeMp3Bytes(probe.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

function decodeTextPayload(payload, encoding) {
  let decoder;
  let bytes = payload;
  switch (encoding) {
    case 0:
      decoder = new TextDecoder('latin1');
      break;
    case 1:
      if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        decoder = new TextDecoder('utf-16be');
        bytes = bytes.subarray(2);
      } else if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        decoder = new TextDecoder('utf-16le');
        bytes = bytes.subarray(2);
      } else {
        decoder = new TextDecoder('utf-16le');
      }
      break;
    case 2:
      decoder = new TextDecoder('utf-16be');
      break;
    case 3:
      decoder = new TextDecoder('utf-8');
      break;
    default:
      return '';
  }
  const decoded = decoder.decode(bytes);
  return decoded
    .split('\u0000')
    .map((part) => part.replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' / ')
    .trim();
}

function readTextFrame(buffer, offset, size, major, id) {
  const encoding = buffer[offset];
  const start = offset + 1;
  const end = offset + size;
  if (start >= end) return '';
  // UTF-16 payloads can end on an odd boundary when an encoder pads a frame.
  let payload = buffer.subarray(start, end);
  const wantsDoubleByte = encoding === 1 || encoding === 2;
  if (wantsDoubleByte && (payload.length - (encoding === 1 ? 2 : 0)) % 2 !== 0) {
    payload = payload.subarray(0, payload.length - 1);
  }
  let text = decodeTextPayload(payload, encoding);
  if (id === 'TXXX') {
    // TXXX = description NUL value. Keep the value when a description exists.
    const split = text.indexOf(' / ');
    if (split >= 0) text = text.slice(split + 3);
  }
  return text.slice(0, 240);
}

/**
 * Parse ID3v2.2 / v2.3 / v2.4 text frames from a buffer that starts at the tag.
 * @param {Buffer} buffer
 */
export function parseId3v2(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 10) return null;
  if (buffer.toString('latin1', 0, 3) !== 'ID3') return null;
  const major = buffer[3];
  if (major < 2 || major > 4) return null;
  const flags = buffer[5];
  const tagSize = synchsafe(buffer, 6);
  const footer = major === 4 && (flags & 0x10) ? 10 : 0;
  const tagEnd = Math.min(buffer.length, 10 + tagSize + footer);
  let pos = 10;
  if (flags & 0x40) {
    if (major === 4 && pos + 4 <= tagEnd) pos += synchsafe(buffer, pos);
    else if (major === 3 && pos + 4 <= tagEnd) pos += 4 + buffer.readUInt32BE(pos);
  }

  const result = { title: '', artist: '', album: '', trackNumber: '', year: '', genre: '', version: major };
  const wanted = {
    TIT2: 'title', TPE1: 'artist', TALB: 'album',
    TT2: 'title', TP1: 'artist', TAL: 'album',
    TRCK: 'trackNumber',
    TDRC: 'year', TYER: 'year', TDATE: 'year',
    TCON: 'genre', TCO: 'genre',
  };

  while (pos < tagEnd) {
    if (buffer[pos] === 0) break; // padding
    let id;
    let size;
    let headerSize;
    if (major === 2) {
      if (pos + 6 > tagEnd) break;
      id = buffer.toString('latin1', pos, pos + 3);
      size = (buffer[pos + 3] << 16) | (buffer[pos + 4] << 8) | buffer[pos + 5];
      headerSize = 6;
    } else {
      if (pos + 10 > tagEnd) break;
      id = buffer.toString('latin1', pos, pos + 4);
      size = major === 4 ? synchsafe(buffer, pos + 4) : buffer.readUInt32BE(pos + 4);
      headerSize = 10;
    }
    if (!/^[A-Z0-9]{3,4}$/.test(id) || size <= 0) break;
    const frameStart = pos + headerSize;
    const frameEnd = frameStart + size;
    if (frameEnd > tagEnd) break;
    const key = wanted[id];
    if (key && !result[key]) {
      result[key] = readTextFrame(buffer, frameStart, size, major, id);
    }
    pos = frameEnd;
  }
  return result;
}

/**
 * Parse an APIC (ID3v2.3/2.4) or PIC (ID3v2.2) frame body. The MIME string is
 * latin1 NUL-terminated (v3/v4) or a three-letter format code (v2); the
 * description is NUL-terminated in the frame's text encoding. Returns the raw
 * image bytes plus a best-effort mime (may be empty; the caller sniffs magic).
 */
function parseApicFrame(buffer, start, size, major) {
  const end = start + size;
  let pos = start;
  if (pos >= end) return null;
  const encoding = buffer[pos];
  pos += 1;
  let mime = '';
  if (major === 2) {
    if (pos + 4 > end) return null;
    const format = buffer.toString('latin1', pos, pos + 3);
    pos += 3;
    mime = format === 'PNG' ? 'image/png' : format === 'JPG' ? 'image/jpeg' : '';
  } else {
    let mimeEnd = pos;
    while (mimeEnd < end && buffer[mimeEnd] !== 0) mimeEnd += 1;
    if (mimeEnd >= end) return null;
    mime = buffer.toString('latin1', pos, mimeEnd);
    pos = mimeEnd + 1;
  }
  if (pos >= end) return null;
  pos += 1; // picture type
  if (encoding === 1 || encoding === 2) {
    // UTF-16: the terminator is a NUL code unit (two zero bytes).
    while (pos + 1 < end) {
      if (buffer[pos] === 0 && buffer[pos + 1] === 0) {
        pos += 2;
        break;
      }
      pos += 2;
    }
  } else {
    while (pos < end && buffer[pos] !== 0) pos += 1;
    pos += 1;
  }
  if (pos >= end) return null;
  const data = buffer.subarray(pos, end);
  if (data.length === 0) return null;
  return { mime, data };
}

/**
 * Walk ID3v2 frames and return the first APIC/PIC picture, or null.
 * @param {Buffer} buffer bytes starting at the ID3 tag header
 */
export function parseId3v2Picture(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 10) return null;
  if (buffer.toString('latin1', 0, 3) !== 'ID3') return null;
  const major = buffer[3];
  if (major < 2 || major > 4) return null;
  const flags = buffer[5];
  const tagSize = synchsafe(buffer, 6);
  const footer = major === 4 && (flags & 0x10) ? 10 : 0;
  const tagEnd = Math.min(buffer.length, 10 + tagSize + footer);
  let pos = 10;
  if (flags & 0x40) {
    if (major === 4 && pos + 4 <= tagEnd) pos += synchsafe(buffer, pos);
    else if (major === 3 && pos + 4 <= tagEnd) pos += 4 + buffer.readUInt32BE(pos);
  }
  while (pos < tagEnd) {
    if (buffer[pos] === 0) break; // padding
    let id;
    let size;
    let headerSize;
    if (major === 2) {
      if (pos + 6 > tagEnd) break;
      id = buffer.toString('latin1', pos, pos + 3);
      size = (buffer[pos + 3] << 16) | (buffer[pos + 4] << 8) | buffer[pos + 5];
      headerSize = 6;
    } else {
      if (pos + 10 > tagEnd) break;
      id = buffer.toString('latin1', pos, pos + 4);
      size = major === 4 ? synchsafe(buffer, pos + 4) : buffer.readUInt32BE(pos + 4);
      headerSize = 10;
    }
    if (!/^[A-Z0-9]{3,4}$/.test(id) || size <= 0) break;
    const frameStart = pos + headerSize;
    const frameEnd = frameStart + size;
    if (frameEnd > tagEnd) break;
    if (id === 'APIC' || id === 'PIC') {
      const picture = parseApicFrame(buffer, frameStart, size, major);
      if (picture) return picture;
    }
    pos = frameEnd;
  }
  return null;
}

export function parseId3v1(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 128) return null;
  const base = buffer.length - 128;
  if (buffer.toString('latin1', base, base + 3) !== 'TAG') return null;
  const field = (start, length) => {
    const slice = buffer.subarray(base + start, base + start + length);
    const zero = slice.indexOf(0);
    const end = zero >= 0 ? zero : slice.length;
    return slice.subarray(0, end).toString('latin1').replace(/\s+/g, ' ').trim().slice(0, 200);
  };
  return { title: field(3, 30), artist: field(33, 30), album: field(63, 30), version: 1 };
}

/**
 * Read common tags from an MP3 file. Both ID3 formats are best-effort.
 * @param {string} filePath
 */
export async function readMp3Tags(filePath) {
  const handle = await open(filePath, 'r');
  try {
    const { size } = await handle.stat();
    const headLength = Math.min(size, 1024 * 1024);
    const head = Buffer.alloc(headLength);
    await handle.read(head, 0, headLength, 0);
    let v2 = parseId3v2(head);
    let v1 = null;
    if (size >= 128) {
      const tail = Buffer.alloc(128);
      await handle.read(tail, 0, 128, size - 128);
      v1 = parseId3v1(tail);
    }
    return {
      title: v2?.title || v1?.title || '',
      artist: v2?.artist || v1?.artist || '',
      album: v2?.album || v1?.album || '',
      trackNumber: v2?.trackNumber || '',
      year: v2?.year || '',
      genre: v2?.genre || '',
      lyrics: '',
    };
  } finally {
    await handle.close();
  }
}

/**
 * Read the embedded cover art (APIC/PIC) from an MP3 file. The ID3 tag can be
 * megabytes when a cover is embedded, so the whole tag is read (capped) rather
 * than the fixed 1 MiB window used for text tags; audio data is never loaded.
 * @param {string} filePath
 */
export async function readMp3Picture(filePath) {
  const handle = await open(filePath, 'r');
  try {
    const { size } = await handle.stat();
    if (size < 14) return null;
    const header = Buffer.alloc(10);
    const { bytesRead } = await handle.read(header, 0, 10, 0);
    if (bytesRead < 10) return null;
    if (header.toString('latin1', 0, 3) !== 'ID3') return null;
    const major = header[3];
    if (major < 2 || major > 4) return null;
    const footer = major === 4 && (header[5] & 0x10) ? 10 : 0;
    const tagSize = synchsafe(header, 6);
    const total = 10 + tagSize + footer;
    const headLength = Math.min(size, Math.max(1024 * 1024, Math.min(total, 8 * 1024 * 1024)));
    const head = Buffer.alloc(headLength);
    await handle.read(head, 0, headLength, 0);
    return parseId3v2Picture(head);
  } finally {
    await handle.close();
  }
}
