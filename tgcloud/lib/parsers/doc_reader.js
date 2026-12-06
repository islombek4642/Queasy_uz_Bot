// tgcloud/lib/parsers/doc_reader.js
// Pure JavaScript legacy Word (.doc OLE2/CFBF & RTF) text extractor
// Zero external dependencies - compatible with Telegram Cloud V8 Isolate

import { cleanRawTextLines } from './cleaner.js';
import { tableRowsToClassicLines } from './table_parser.js';
import { getMessage } from '../constants/messages.js';

const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;

function readUtf16Name(bytes, offset, byteLen) {
  let out = '';
  const end = Math.min(bytes.length, offset + byteLen);
  for (let i = offset; i + 1 < end; i += 2) {
    const code = bytes[i] | (bytes[i + 1] << 8);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function parseOleStreams(bytes) {
  if (
    bytes.length < 512 ||
    bytes[0] !== 0xd0 ||
    bytes[1] !== 0xcf ||
    bytes[2] !== 0x11 ||
    bytes[3] !== 0xe0
  ) {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sectorShift = view.getUint16(30, true);
  const miniSectorShift = view.getUint16(32, true);
  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;
  const firstDirSector = view.getUint32(48, true);
  const miniStreamCutoff = view.getUint32(56, true);
  const firstMiniFatSector = view.getUint32(60, true);
  const numMiniFatSectors = view.getUint32(64, true);
  const firstDifSector = view.getUint32(68, true);
  const numDifSectors = view.getUint32(72, true);

  const sectorOffset = (secId) => (secId + 1) * sectorSize;

  // 1. Collect FAT sector IDs from header DIFAT (109 entries) + DIFAT chain
  const fatSectorIds = [];
  for (let i = 0; i < 109; i++) {
    const id = view.getUint32(76 + i * 4, true);
    if (id !== FREESECT && id !== ENDOFCHAIN) fatSectorIds.push(id);
  }

  let difSec = firstDifSector;
  const intsPerSec = sectorSize / 4;
  for (let d = 0; d < numDifSectors && difSec !== ENDOFCHAIN && difSec !== FREESECT; d++) {
    const off = sectorOffset(difSec);
    if (off + sectorSize > bytes.length) break;
    for (let i = 0; i < intsPerSec - 1; i++) {
      const id = view.getUint32(off + i * 4, true);
      if (id !== FREESECT && id !== ENDOFCHAIN) fatSectorIds.push(id);
    }
    difSec = view.getUint32(off + (intsPerSec - 1) * 4, true);
  }

  // 2. Build FAT table
  const fat = [];
  for (const secId of fatSectorIds) {
    const off = sectorOffset(secId);
    if (off + sectorSize > bytes.length) continue;
    for (let i = 0; i < intsPerSec; i++) {
      fat.push(view.getUint32(off + i * 4, true));
    }
  }

  const readFatChain = (startSec, maxBytes = 64 * 1024 * 1024) => {
    const chunks = [];
    let total = 0;
    let sec = startSec;
    const seen = new Set();
    while (sec !== ENDOFCHAIN && sec !== FREESECT && sec < fat.length && !seen.has(sec)) {
      seen.add(sec);
      const off = sectorOffset(sec);
      if (off >= bytes.length) break;
      const end = Math.min(bytes.length, off + sectorSize);
      chunks.push(bytes.subarray(off, end));
      total += end - off;
      if (total >= maxBytes) break;
      sec = fat[sec];
    }
    const out = new Uint8Array(Math.min(total, maxBytes));
    let pos = 0;
    for (const c of chunks) {
      const copyLen = Math.min(c.length, out.length - pos);
      out.set(c.subarray(0, copyLen), pos);
      pos += copyLen;
      if (pos >= out.length) break;
    }
    return out;
  };

  // 3. Read Directory entries
  const dirBytes = readFatChain(firstDirSector);
  const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
  const entries = new Map();
  let rootEntry = null;

  for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
    const nameLen = dirView.getUint16(off + 64, true);
    const objType = dirBytes[off + 66];
    if (objType === 0 || nameLen < 2) continue;
    const name = readUtf16Name(dirBytes, off, Math.min(64, nameLen));
    const startSec = dirView.getUint32(off + 116, true);
    const size = dirView.getUint32(off + 120, true);
    const entry = { name, objType, startSec, size };
    if (objType === 5) rootEntry = entry;
    else entries.set(name, entry);
  }

  // 4. Build MiniFAT + MiniStream if needed
  let miniFat = [];
  let miniStream = new Uint8Array(0);
  if (rootEntry && rootEntry.size > 0 && firstMiniFatSector !== ENDOFCHAIN && numMiniFatSectors > 0) {
    miniStream = readFatChain(rootEntry.startSec, rootEntry.size);
    const mfBytes = readFatChain(firstMiniFatSector, numMiniFatSectors * sectorSize);
    const mfView = new DataView(mfBytes.buffer, mfBytes.byteOffset, mfBytes.byteLength);
    for (let i = 0; i + 4 <= mfBytes.length; i += 4) {
      miniFat.push(mfView.getUint32(i, true));
    }
  }

  const readEntry = (name) => {
    const entry = entries.get(name);
    if (!entry || entry.size === 0) return null;
    if (entry.size < miniStreamCutoff && miniStream.length > 0) {
      const out = new Uint8Array(entry.size);
      let pos = 0;
      let sec = entry.startSec;
      const seen = new Set();
      while (sec !== ENDOFCHAIN && sec !== FREESECT && sec < miniFat.length && pos < entry.size && !seen.has(sec)) {
        seen.add(sec);
        const off = sec * miniSectorSize;
        if (off >= miniStream.length) break;
        const copyLen = Math.min(miniSectorSize, entry.size - pos, miniStream.length - off);
        out.set(miniStream.subarray(off, off + copyLen), pos);
        pos += copyLen;
        sec = miniFat[sec];
      }
      return out;
    }
    return readFatChain(entry.startSec, entry.size).subarray(0, entry.size);
  };

  return { readEntry };
}

function decodeCp1252OrLatin1(bytes) {
  try {
    return new TextDecoder('windows-1252').decode(bytes);
  } catch {
    return new TextDecoder('latin1').decode(bytes);
  }
}

function decodeUtf16Le(bytes) {
  return new TextDecoder('utf-16le').decode(bytes);
}

function isSprmBoldOn(grpprl) {
  let pos = 0;
  while (pos + 2 <= grpprl.length) {
    const opcode = grpprl[pos] | (grpprl[pos + 1] << 8);
    const spra = (opcode >> 13) & 7;
    let opLen = 1;
    if (spra === 2 || spra === 4 || spra === 5) opLen = 2;
    else if (spra === 3) opLen = 4;
    else if (spra === 7) opLen = 3;
    else if (spra === 6) {
      if (pos + 3 > grpprl.length) break;
      opLen = 1 + grpprl[pos + 2];
    }
    if (opcode === 0x0835 && pos + 3 <= grpprl.length) {
      const val = grpprl[pos + 2];
      return val === 1 || val === 0x81;
    }
    pos += 2 + opLen;
  }
  return false;
}

function collectBoldFcRanges(wordDoc, wdView, table) {
  const ranges = [];
  const chpxOff = 154 + 12 * 8;
  const fcPlcf = wdView.getUint32(chpxOff, true);
  const lcbPlcf = wdView.getUint32(chpxOff + 4, true);
  if (!lcbPlcf || fcPlcf + lcbPlcf > table.length) return ranges;

  const n = Math.floor((lcbPlcf - 4) / 8);
  if (n <= 0) return ranges;

  const tView = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const pnBase = fcPlcf + (n + 1) * 4;
  for (let i = 0; i < n; i++) {
    const pn = tView.getUint32(pnBase + i * 4, true);
    const pageOff = pn * 512;
    if (pageOff + 512 > wordDoc.length) continue;
    const fkp = wordDoc.subarray(pageOff, pageOff + 512);
    const fView = new DataView(fkp.buffer, fkp.byteOffset, 512);
    const crun = fkp[511];
    if (crun === 0 || 4 * (crun + 1) + crun > 511) continue;
    for (let r = 0; r < crun; r++) {
      const rgb = fkp[4 * (crun + 1) + r];
      if (rgb === 0) continue;
      const grpOff = rgb * 2;
      if (grpOff >= 511) continue;
      const cb = fkp[grpOff];
      if (grpOff + 1 + cb > 511) continue;
      if (isSprmBoldOn(fkp.subarray(grpOff + 1, grpOff + 1 + cb))) {
        const fcStart = fView.getUint32(r * 4, true);
        const fcEnd = fView.getUint32((r + 1) * 4, true);
        if (fcEnd > fcStart) ranges.push([fcStart, fcEnd]);
      }
    }
  }
  return ranges;
}

function hasBoldInSpan(boldRanges, spanStart, spanEnd) {
  if (!boldRanges || boldRanges.length === 0) return false;
  let lo = 0;
  let hi = boldRanges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [s, e] = boldRanges[mid];
    if (e <= spanStart) lo = mid + 1;
    else if (s >= spanEnd) hi = mid - 1;
    else return true;
  }
  return false;
}

function extractWordPieceTableText(ole) {
  const wordDoc = ole.readEntry('WordDocument');
  if (!wordDoc || wordDoc.length < 200) return '';

  const wdView = new DataView(wordDoc.buffer, wordDoc.byteOffset, wordDoc.byteLength);
  const flags = wdView.getUint16(10, true);
  const tableName = (flags >> 9) & 1 ? '1Table' : '0Table';
  const table = ole.readEntry(tableName);
  if (!table) return '';

  const cbRgFcLcb = wdView.getUint16(152, true);
  if (cbRgFcLcb <= 33) return '';
  const entryOff = 154 + 33 * 8;
  const fcClx = wdView.getUint32(entryOff, true);
  const lcbClx = wdView.getUint32(entryOff + 4, true);
  const clx = table.subarray(fcClx, fcClx + lcbClx);
  const clxView = new DataView(clx.buffer, clx.byteOffset, clx.byteLength);

  let pcdt = null;
  let pos = 0;
  while (pos < clx.length) {
    const marker = clx[pos];
    if (marker === 1) {
      const cbGrpprl = clxView.getUint16(pos + 1, true);
      pos += 3 + cbGrpprl;
    } else if (marker === 2) {
      const lcb = clxView.getUint32(pos + 1, true);
      pcdt = clx.subarray(pos + 5, pos + 5 + lcb);
      break;
    } else {
      break;
    }
  }
  if (!pcdt || pcdt.length < 16) return '';

  const pcdtView = new DataView(pcdt.buffer, pcdt.byteOffset, pcdt.byteLength);
  const nPieces = Math.floor((pcdt.length - 4) / 12);
  const cps = [];
  for (let i = 0; i <= nPieces; i++) {
    cps.push(pcdtView.getUint32(i * 4, true));
  }
  const pcdsOff = 4 * (nPieces + 1);

  const boldRanges = collectBoldFcRanges(wordDoc, wdView, table);
  const parts = [];
  const charIsBold = [];
  for (let i = 0; i < nPieces; i++) {
    const pcdOff = pcdsOff + i * 8;
    const fcField = pcdtView.getUint32(pcdOff + 2, true);
    const fCompressed = (fcField & 0x40000000) !== 0;
    const actualFc = fcField & 0x3fffffff;
    const nChars = cps[i + 1] - cps[i];
    if (nChars <= 0) continue;

    let chunk = '';
    let baseFc = 0;
    let step = 1;
    if (fCompressed) {
      const byteOff = Math.floor(actualFc / 2);
      const slice = wordDoc.subarray(byteOff, byteOff + nChars);
      chunk = decodeCp1252OrLatin1(slice);
      baseFc = byteOff;
      step = 1;
    } else {
      const slice = wordDoc.subarray(actualFc, actualFc + nChars * 2);
      chunk = decodeUtf16Le(slice);
      baseFc = actualFc;
      step = 2;
    }
    parts.push(chunk);
    if (boldRanges.length > 0) {
      for (let c = 0; c < chunk.length; c++) {
        charIsBold.push(hasBoldInSpan(boldRanges, baseFc + c * step, baseFc + (c + 1) * step));
      }
    }
  }

  let text = parts.join('');
  // Detect Word binary table rows (\x07 = cell end, \x07\x07 = row end) BEFORE stripping field codes
  if (text.includes('\x07\x07')) {
    const rawRows = text.split('\x07\x07');
    const tableRows = [];
    const singleColRows = [];
    let offset = 0;
    for (const r of rawRows) {
      const rowStart = offset;
      offset += r.length + 2; // +2 for \x07\x07
      const rawCells = r.split('\x07');
      const cells = rawCells.map((c) =>
        c
          .replace(/\x13[^\x14\x15]*\x14([^\x15]*)\x15/g, '$1')
          .replace(/\x13[^\x15]*\x15/g, '')
          .replace(/\x00/g, '')
          .replace(/[\x0B\x0C\x0D]+/g, ' ')
          .trim()
      );
      const nonEmpty = cells.filter(Boolean);
      if (nonEmpty.length >= 2) {
        tableRows.push(cells);
      } else if (nonEmpty.length === 1 && boldRanges.length > 0) {
        let boldChars = 0;
        let totalAlpha = 0;
        const limit = Math.min(rowStart + r.length, charIsBold.length);
        for (let idx = rowStart; idx < limit; idx++) {
          const ch = text[idx];
          if (ch && !/[\x00-\x20]/.test(ch)) {
            totalAlpha++;
            if (charIsBold[idx]) boldChars++;
          }
        }
        const isBold = totalAlpha > 0 && boldChars / totalAlpha >= 0.5;
        singleColRows.push({ text: nonEmpty[0], isBold });
      }
    }
    if (tableRows.length >= 2) {
      const classicLines = tableRowsToClassicLines(tableRows);
      if (classicLines.length > 0) {
        return classicLines.join('\n');
      }
    }
    if (singleColRows.length >= 10) {
      const boldCount = singleColRows.filter((r) => r.isBold).length;
      if (boldCount >= 2 && singleColRows.length >= boldCount * 3) {
        return singleColRows.map((r) => (r.isBold ? `? ${r.text}` : `= ${r.text}`)).join('\n');
      }
    }
  }

  // Strip Word field codes (\x13...\x14display\x15)
  text = text.replace(/\x13[^\x14\x15]*\x14([^\x15]*)\x15/g, '$1');
  text = text.replace(/\x13[^\x15]*\x15/g, '');
  text = text.replace(/\x00/g, '');

  // Convert Word paragraph / line / table cell markers to newlines
  text = text
    .replace(/\x07+/g, '\n')
    .replace(/[\x0B\x0C\x0D]/g, '\n');
  return text;
}

function extractRtfText(bytes) {
  const raw = new TextDecoder('latin1').decode(bytes);
  // Remove metadata groups
  let clean = raw.replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object|header|footer)[^}]*\}/gi, '');
  clean = clean
    .replace(/\\par\b/g, '\n')
    .replace(/\\line\b/g, '\n')
    .replace(/\\row\b/g, '\n')
    .replace(/\\cell\b/g, ' ')
    .replace(/\\tab\b/g, ' ')
    .replace(/\\u(-?\d+)\??/g, (_, n) => {
      const code = parseInt(n, 10);
      return String.fromCharCode(code < 0 ? code + 65536 : code);
    })
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\[a-zA-Z]+-?\d*\s?/g, '')
    .replace(/[{}]/g, '');
  return clean;
}

export function extractLinesFromDoc(docBuffer, lang = 'UZ') {
  const bytes = docBuffer instanceof Uint8Array ? docBuffer : new Uint8Array(docBuffer);
  let text = '';

  if (bytes.length >= 5 && bytes[0] === 0x7b && bytes[1] === 0x5c && bytes[2] === 0x72 && bytes[3] === 0x74) {
    text = extractRtfText(bytes);
  } else {
    const ole = parseOleStreams(bytes);
    if (ole) {
      text = extractWordPieceTableText(ole);
    }
  }

  if (!text || !text.trim()) {
    throw new Error(getMessage('DOCX_ERR_INVALID_FORMAT', lang));
  }

  return cleanRawTextLines(text);
}

export default { extractLinesFromDoc };

