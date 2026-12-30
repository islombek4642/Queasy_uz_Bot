// tgcloud/lib/parsers/pdf_reader.js
// Pure JavaScript PDF Text Extractor
// Designed specifically for Telegram Serverless (V8 Isolate) with zero external binaries or node modules

import { inflateZlib, inflateRaw, bytesToBase64 } from '../utils/unzip.js';
import { cleanRawTextLines } from './cleaner.js';
import { getMessage } from '../constants/messages.js';

const STREAM_KW = new Uint8Array([115, 116, 114, 101, 97, 109]); // 'stream'
const ENDSTREAM_KW = new Uint8Array([101, 110, 100, 115, 116, 114, 101, 97, 109]); // 'endstream'

function decodeAscii85(inputBytes) {
  const out = [];
  let tuple = 0;
  let count = 0;
  const len = inputBytes.length;
  for (let i = 0; i < len; i++) {
    const ch = inputBytes[i];
    if (ch === 0x7e && inputBytes[i + 1] === 0x3e) break; // ~>
    if (ch <= 32) continue;
    if (ch === 0x7a && count === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    if (ch < 33 || ch > 117) continue;
    tuple = tuple * 85 + (ch - 33);
    count++;
    if (count === 5) {
      out.push((tuple >>> 24) & 0xff, (tuple >>> 16) & 0xff, (tuple >>> 8) & 0xff, tuple & 0xff);
      tuple = 0;
      count = 0;
    }
  }
  if (count > 0) {
    for (let i = count; i < 5; i++) tuple = tuple * 85 + 84;
    for (let i = 0; i < count - 1; i++) {
      out.push((tuple >>> (24 - i * 8)) & 0xff);
    }
  }
  return new Uint8Array(out);
}

function findSubarray(haystack, needle, start = 0) {
  const hLen = haystack.length;
  const nLen = needle.length;
  if (nLen === 0) return 0;
  outer: for (let i = start; i <= hLen - nLen; i++) {
    for (let j = 0; j < nLen; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/**
 * Decodes PDF escaped characters in string literals: \(, \), \\, \r, \n, \t, etc.
 */
function decodePdfLiteral(str) {
  return str
    .replace(/\\([()\\])/g, '$1')
    .replace(/\\r/g, '\r')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
}

function normalizeMathUnicode(str) {
  if (!str) return '';
  let out = '';
  for (const ch of str) {
    const cp = ch.codePointAt(0);
    // Mathematical Alphanumeric Symbols (U+1D400..U+1D7FF): map bold/italic A-Z, a-z, 0-9 to ASCII
    if (cp >= 0x1d400 && cp <= 0x1d6a3) {
      const offset = cp - 0x1d400;
      const within = offset % 52;
      out += String.fromCharCode(within < 26 ? 65 + within : 97 + (within - 26));
    } else if (cp >= 0x1d7ce && cp <= 0x1d7ff) {
      const digit = (cp - 0x1d7ce) % 10;
      out += String.fromCharCode(48 + digit);
    } else {
      out += ch;
    }
  }
  return out;
}

function hexToUnicode(hex) {
  const clean = hex.replace(/\s+/g, '');
  if (!clean) return '';
  if (clean.length <= 4) {
    const code = parseInt(clean, 16);
    return Number.isNaN(code) ? '' : String.fromCharCode(code);
  }
  let out = '';
  for (let i = 0; i < clean.length; i += 4) {
    const chunk = clean.slice(i, i + 4);
    const code = parseInt(chunk, 16);
    if (!Number.isNaN(code) && code > 0) out += String.fromCharCode(code);
  }
  return normalizeMathUnicode(out);
}

function parseToUnicodeCMap(str, cmapMap) {
  const bfCharRe = /beginbfchar([\s\S]*?)endbfchar/g;
  let m;
  while ((m = bfCharRe.exec(str)) !== null) {
    const pairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let pm;
    while ((pm = pairRe.exec(m[1])) !== null) {
      cmapMap.set(pm[1].toUpperCase(), hexToUnicode(pm[2]));
    }
  }
  const bfRangeRe = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = bfRangeRe.exec(str)) !== null) {
    const arrRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([^\]]+)\]/g;
    let am;
    while ((am = arrRe.exec(m[1])) !== null) {
      const start = parseInt(am[1], 16);
      const width = am[1].length;
      const dsts = [...am[3].matchAll(/<([0-9a-fA-F]+)>/g)];
      for (let i = 0; i < dsts.length; i++) {
        const key = (start + i).toString(16).toUpperCase().padStart(width, '0');
        cmapMap.set(key, hexToUnicode(dsts[i][1]));
      }
    }
    const rangeRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let rm;
    while ((rm = rangeRe.exec(m[1])) !== null) {
      const start = parseInt(rm[1], 16);
      const end = parseInt(rm[2], 16);
      const dstHex = rm[3];
      const width = rm[1].length;
      if (end - start <= 512) {
        if (dstHex.length === 8) {
          // UTF-16BE surrogate pair (e.g. D835DC34 -> U+1D434)
          const hi = parseInt(dstHex.slice(0, 4), 16);
          const lo = parseInt(dstHex.slice(4, 8), 16);
          let cp = (hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff)
            ? 0x10000 + ((hi - 0xd800) << 10) + (lo - 0xdc00)
            : lo;
          for (let code = start; code <= end; code++, cp++) {
            const key = code.toString(16).toUpperCase().padStart(width, '0');
            cmapMap.set(key, normalizeMathUnicode(String.fromCodePoint(cp)));
          }
        } else {
          let dst = parseInt(dstHex, 16);
          for (let code = start; code <= end; code++, dst++) {
            const key = code.toString(16).toUpperCase().padStart(width, '0');
            cmapMap.set(key, String.fromCharCode(dst));
          }
        }
      }
    }
  }
}

/**
 * Decodes hex string format <00410042> or <414243>, using CMap if available.
 */
function decodePdfHex(hexStr, cmapMap = null) {
  const clean = hexStr.replace(/\s+/g, '').toUpperCase();
  if (clean.length % 2 !== 0) return '';

  if (cmapMap && cmapMap.size > 0) {
    // Try 4-hex-digit CID codes first, then 2-hex-digit codes
    if (clean.length % 4 === 0) {
      let mapped = '';
      let hits = 0;
      for (let i = 0; i < clean.length; i += 4) {
        const k4 = clean.slice(i, i + 4);
        if (cmapMap.has(k4)) {
          mapped += cmapMap.get(k4);
          hits++;
        } else {
          mapped += hexToUnicode(k4);
        }
      }
      if (hits > 0) return mapped;
    }
    let mapped2 = '';
    let hits2 = 0;
    for (let i = 0; i < clean.length; i += 2) {
      const k2 = clean.slice(i, i + 2);
      if (cmapMap.has(k2)) {
        mapped2 += cmapMap.get(k2);
        hits2++;
      } else {
        mapped2 += String.fromCharCode(parseInt(k2, 16));
      }
    }
    if (hits2 > 0) return mapped2;
  }

  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < clean.length; i += 2) {
    bytes[i / 2] = parseInt(clean.slice(i, i + 2), 16);
  }
  if (bytes.length >= 2 && bytes[0] === 0x00 && bytes[1] !== 0x00) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 2) {
      s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return s;
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function extractPerGlyphStreamLines(streamStr, globalCmap = null, fontCmaps = null, xObjectImages = null) {
  const extractedLines = [];
  let currentLine = '';
  let lastCmY = null;
  let lastTdY = null;
  let lastX = null;
  let currentFont = null;
  let fontSize = 12;

  const flushLine = () => {
    const trimmed = currentLine.trim();
    if (trimmed.length > 0) extractedLines.push(trimmed);
    currentLine = '';
    lastX = null;
  };

  const activeCmap = () => (currentFont && fontCmaps && fontCmaps.get(currentFont)) || globalCmap;

  const tokenRe =
    /(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+cm|\/([A-Za-z0-9_]+)\s+([\d.]+)\s+Tf|(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+T[dD]|<([0-9a-fA-F\s]{1,4096})>\s*Tj|\(((?:\\.|[^\r\n]){0,1000}?)\)\s*Tj|\/([A-Za-z0-9_]+)\s+Do\b/g;
  let m;

  while ((m = tokenRe.exec(streamStr)) !== null) {
    if (m[6] !== undefined) {
      const cmY = parseFloat(m[6]);
      if (lastCmY !== null && Math.abs(cmY - lastCmY) > 5.5 && currentLine.trim().length > 0) {
        flushLine();
        lastTdY = null;
      }
      lastCmY = cmY;
    } else if (m[7] !== undefined) {
      currentFont = m[7];
      const fs = parseFloat(m[8]);
      if (fs > 0) fontSize = fs;
    } else if (m[9] !== undefined) {
      const x = parseFloat(m[9]);
      const y = parseFloat(m[10]);
      if (lastTdY !== null && Math.abs(y - lastTdY) > 5.5) {
        flushLine();
      } else if (lastX !== null) {
        const dx = x - lastX;
        if (dx < -fontSize * 0.5 && currentLine.trim().length > 0) {
          flushLine();
        } else {
          const prevChar = currentLine[currentLine.length - 1] || '';
          let ratio = 0.70;
          if (/[mwMWOQGDHNU@#%&юшщжфмЮШЩЖФМ]/.test(prevChar)) ratio = 0.88;
          else if (/[ijlItfr1.,:;!|'`()\[\]\-+= ]/.test(prevChar)) ratio = 0.48;
          if (dx > fontSize * ratio && currentLine && !currentLine.endsWith(' ')) {
            currentLine += ' ';
          }
        }
      }
      lastX = x;
      lastTdY = y;
    } else if (m[11] !== undefined) {
      currentLine += decodePdfHex(m[11], activeCmap());
    } else if (m[12] !== undefined) {
      currentLine += decodePdfLiteral(m[12]);
    } else if (m[13] !== undefined && xObjectImages && xObjectImages.has(m[13])) {
      flushLine();
      extractedLines.push(`<img src="${xObjectImages.get(m[13])}" />`);
    }
  }
  flushLine();
  return extractedItems.map((it) => it.text);
}

/**
 * Extracts text tokens from a decoded PDF content stream, reconstructing lines via Td/TD/Tm/T*.
 */
function extractTextFromStreamContent(streamStr, globalCmap = null, fontCmaps = null, xObjectImages = null) {
  if ((streamStr.match(/\bET\b[\s\r\n]*\bBT\b/g) || []).length >= 10) {
    const perGlyphLines = extractPerGlyphStreamLines(streamStr, globalCmap, fontCmaps, xObjectImages);
    if (perGlyphLines.length > 0) return perGlyphLines;
  }

  const extractedItems = [];
  const btRegex = /(BT[\s\S]*?ET)|-?\d*\.?\d+\s+-?\d*\.?\d+\s+-?\d*\.?\d+\s+-?\d*\.?\d+\s+-?\d*\.?\d+\s+(-?\d*\.?\d+)\s+cm|\/([A-Za-z0-9_]+)\s+Do\b/g;
  let btMatch;

  let currentLine = '';
  let lastY = null;
  let lastCmY = null;
  let currentFont = null;

  // Match font switches, text operators, and positioning operators (Tm, Td, TD, T*) without catastrophic backtracking
  const opRegex = /\/([A-Za-z0-9_]+)\s+[\d.]+\s+Tf|(?:\(((?:\\.|[^\r\n]){0,1000}?)\)\s*(Tj|'|")|\[([^\r\n\]]{0,4096})\]\s*TJ|<([0-9a-fA-F\s]{1,4096})>\s*Tj|(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+T[dD]|(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+Tm|(T\*))/g;

  const flushLine = () => {
    let trimmed = currentLine.trim();
    if (trimmed.length > 0) {
      if (/^\x00\s+/.test(trimmed)) {
        trimmed = `+ ${trimmed.replace(/^\x00\s+/, '')}`;
      } else if (/^\x03\s+/.test(trimmed)) {
        trimmed = `= ${trimmed.replace(/^\x03\s+/, '')}`;
      }
      if (/\s+\x00$/.test(trimmed)) {
        trimmed = `${trimmed.replace(/\s+\x00$/, '')} 💙`;
      }
      // ReportLab custom-font apostrophes (\001-\004 between letters)
      trimmed = trimmed.replace(/([A-Za-zА-Яа-яЁё])[\x01-\x04]([A-Za-zА-Яа-яЁё])/g, "$1'$2");
      extractedItems.push({ text: trimmed, y: lastY });
    }
    currentLine = '';
  };

  const activeCmap = () => (currentFont && fontCmaps && fontCmaps.get(currentFont)) || globalCmap;

  while ((btMatch = btRegex.exec(streamStr)) !== null) {
    if (btMatch[2] !== undefined) {
      lastCmY = parseFloat(btMatch[2]);
      continue;
    }
    if (btMatch[3] !== undefined) {
      if (xObjectImages && xObjectImages.has(btMatch[3])) {
        flushLine();
        const imgTag = `<img src="${xObjectImages.get(btMatch[3])}" />`;
        let bestIdx = -1;
        let bestDist = Infinity;
        if (lastCmY !== null && !Number.isNaN(lastCmY)) {
          for (let k = 0; k < extractedItems.length; k++) {
            const iy = extractedItems[k].y;
            if (iy !== null && !Number.isNaN(iy)) {
              const dist = Math.abs(iy - lastCmY);
              if (dist <= 35 && dist < bestDist) {
                bestDist = dist;
                bestIdx = k;
              }
            }
          }
        }
        if (bestIdx >= 0) {
          extractedItems.splice(bestIdx + 1, 0, { text: imgTag, y: lastCmY });
        } else {
          extractedItems.push({ text: imgTag, y: lastCmY });
        }
      }
      continue;
    }
    const block = btMatch[1];
    let tm;

    while ((tm = opRegex.exec(block)) !== null) {
      if (tm[1] !== undefined) {
        currentFont = tm[1];
      } else if (tm[2] !== undefined) {
        if (tm[3] === "'" || tm[3] === '"') flushLine();
        currentLine += decodePdfLiteral(tm[2]);
      } else if (tm[4] !== undefined) {
        const arrContent = tm[4];
        const innerRe = /\(((?:\\.|[^\\()])*)\)|<([0-9a-fA-F\s]+)>|(-?\d+(?:\.\d+)?)/g;
        let im;
        const cm = activeCmap();
        while ((im = innerRe.exec(arrContent)) !== null) {
          if (im[1] !== undefined) {
            currentLine += decodePdfLiteral(im[1]);
          } else if (im[2] !== undefined) {
            currentLine += decodePdfHex(im[2], cm);
          } else if (im[3] !== undefined) {
            const kern = parseFloat(im[3]);
            if (kern < -180 && currentLine && !currentLine.endsWith(' ')) {
              currentLine += ' ';
            }
          }
        }
      } else if (tm[5] !== undefined) {
        currentLine += decodePdfHex(tm[5], activeCmap());
      } else if (tm[7] !== undefined) {
        const dy = parseFloat(tm[7]);
        if (Math.abs(dy) > 5.5) {
          flushLine();
        }
      } else if (tm[13] !== undefined) {
        const y = parseFloat(tm[13]);
        if (lastY !== null && Math.abs(y - lastY) > 2) {
          flushLine();
        }
        lastY = y;
      } else if (tm[14] !== undefined) {
        flushLine();
      }
    }
    opRegex.lastIndex = 0;
  }
  flushLine();

  if (extractedItems.length === 0) {
    const fallbackRegex = /\(((?:\\.|[^\\()])*)\)\s*Tj/g;
    let fm;
    while ((fm = fallbackRegex.exec(streamStr)) !== null) {
      const decoded = decodePdfLiteral(fm[1]).trim();
      if (decoded.length > 0) extractedItems.push({ text: decoded, y: null });
    }
  }

  return extractedItems.map((it) => it.text);
}

/**
 * Extracts plain text lines from a PDF Buffer or Uint8Array.
 *
 * @param {Uint8Array|ArrayBuffer} pdfBuffer - Raw bytes of the PDF file.
 * @returns {string[]} Cleaned text lines ready for question parsing.
 * @throws {Error} If file is not a valid PDF or contains no extractable text.
 */
export function extractLinesFromPdf(pdfBuffer, lang = 'UZ') {
  if (!pdfBuffer || pdfBuffer.length === 0) {
    throw new Error(getMessage('PDF_ERR_EMPTY', lang));
  }

  const rawBytes = pdfBuffer instanceof Uint8Array ? pdfBuffer : new Uint8Array(pdfBuffer);
  const latin1Decoder = new TextDecoder('latin1');
  const headerCheck = latin1Decoder.decode(rawBytes.subarray(0, 50));

  if (!headerCheck.includes('%PDF-')) {
    throw new Error(getMessage('PDF_ERR_INVALID_HEADER', lang));
  }

  const decompressedStreams = [];
  const cmapMap = new Map();
  const cmapsByObjId = new Map();
  const imageDataUrlsByObjId = new Map();
  let searchPos = 0;

  while (searchPos < rawBytes.length) {
    const sIdx = findSubarray(rawBytes, STREAM_KW, searchPos);
    if (sIdx === -1) break;

    // Never match the "stream" suffix of "endstream"
    if (sIdx >= 3 && rawBytes[sIdx - 3] === 0x65 && rawBytes[sIdx - 2] === 0x6e && rawBytes[sIdx - 1] === 0x64) {
      searchPos = sIdx + STREAM_KW.length;
      continue;
    }

    // Stream content begins after "stream" keyword and following newline (\r\n or \n)
    let streamStart = sIdx + STREAM_KW.length;
    if (rawBytes[streamStart] === 0x0d) streamStart++; // \r
    if (rawBytes[streamStart] === 0x0a) streamStart++; // \n

    // Inspect preceding dictionary for /Filter, /Length, and object ID
    const preHeaderStart = Math.max(0, sIdx - 400);
    const preHeader = latin1Decoder.decode(rawBytes.subarray(preHeaderStart, sIdx));
    const objMatches = [...preHeader.matchAll(/(\d+)\s+0\s+obj\b/g)];
    const lastObj = objMatches.length ? objMatches[objMatches.length - 1] : null;
    const streamObjId = lastObj ? lastObj[1] : null;
    const dictHeader = lastObj ? preHeader.slice(lastObj.index) : preHeader;
    const isAscii85 = /\/Filter\s*\/ASCII85Decode/i.test(dictHeader) || /\/Filter\s*\[[^\]]*\/ASCII85Decode/i.test(dictHeader);
    const isFlate = /\/Filter\s*\/FlateDecode/i.test(dictHeader) || /\/Filter\s*\[[^\]]*\/FlateDecode/i.test(dictHeader);

    let streamEnd = -1;
    const lenMatch = dictHeader.match(/\/Length\s+(\d+)\b(?!\s+\d+\s+R)/i);
    if (lenMatch) {
      const declaredLen = parseInt(lenMatch[1], 10);
      if (streamStart + declaredLen <= rawBytes.length) {
        streamEnd = streamStart + declaredLen;
      }
    }

    if (streamEnd === -1) {
      const endIdx = findSubarray(rawBytes, ENDSTREAM_KW, streamStart);
      if (endIdx !== -1) {
        streamEnd = endIdx;
      } else {
        streamEnd = rawBytes.length;
      }
    }

    const streamSlice = rawBytes.subarray(streamStart, streamEnd);
    searchPos = Math.max(streamEnd + ENDSTREAM_KW.length, streamStart + 1);

    // Extract JPEG XObject images (/DCTDecode) and skip other binary streams
    if (/\/Subtype\s*\/Image/i.test(dictHeader) && /\/DCTDecode/i.test(dictHeader) && streamObjId) {
      const imgBytes = isAscii85 ? decodeAscii85(streamSlice) : streamSlice;
      if (imgBytes.length > 0 && imgBytes.length <= 512 * 1024) {
        imageDataUrlsByObjId.set(streamObjId, `data:image/jpeg;base64,${bytesToBase64(imgBytes)}`);
      }
      continue;
    }
    if (/\/Subtype\s*\/Image|\/DCTDecode|\/JPXDecode|\/CCITTFaxDecode|\/JBIG2Decode|\/Length1\b/i.test(dictHeader)) {
      continue;
    }

    let decodedSlice = streamSlice;
    if (isAscii85) {
      try {
        decodedSlice = decodeAscii85(decodedSlice);
      } catch {}
    }

    let decompressedStr = '';
    if (isFlate) {
      try {
        const decompBytes = inflateZlib(decodedSlice);
        decompressedStr = new TextDecoder('utf-8').decode(decompBytes);
      } catch {
        try {
          const decompBytes = inflateRaw(decodedSlice);
          decompressedStr = new TextDecoder('utf-8').decode(decompBytes);
        } catch {
          decompressedStr = latin1Decoder.decode(decodedSlice);
        }
      }
    } else {
      decompressedStr = new TextDecoder('utf-8').decode(decodedSlice);
    }

    if (decompressedStr) {
      if (decompressedStr.includes('begincmap') || decompressedStr.includes('beginbfchar') || decompressedStr.includes('beginbfrange')) {
        parseToUnicodeCMap(decompressedStr, cmapMap);
        if (streamObjId) {
          const objCmap = new Map();
          parseToUnicodeCMap(decompressedStr, objCmap);
          cmapsByObjId.set(streamObjId, objCmap);
        }
      }
      if (decompressedStr.includes('Tj') || decompressedStr.includes('TJ') || decompressedStr.includes('BT')) {
        decompressedStreams.push(decompressedStr);
      }
    }
  }

  // Build per-font CMap mapping and XObject image name -> dataUrl mapping
  const fontCmaps = new Map();
  const xObjectImages = new Map();
  if (cmapsByObjId.size > 0 || imageDataUrlsByObjId.size > 0) {
    const rawPdfStr = latin1Decoder.decode(rawBytes);
    if (imageDataUrlsByObjId.size > 0) {
      for (const m of rawPdfStr.matchAll(/\/([A-Za-z0-9_]+)\s+(\d+)\s+0\s+R/g)) {
        if (imageDataUrlsByObjId.has(m[2])) {
          xObjectImages.set(m[1], imageDataUrlsByObjId.get(m[2]));
        }
      }
    }
    if (cmapsByObjId.size > 0) {
      const objOffsets = new Map();
      for (const m of rawPdfStr.matchAll(/(?:^|[\r\n])(\d+)\s+0\s+obj\b/g)) {
        objOffsets.set(m[1], m.index);
      }
      for (const [, fname, fobj] of rawPdfStr.matchAll(/\/(F\d+)\s+(\d+)\s+0\s+R/g)) {
        const idx = objOffsets.get(fobj);
        if (idx === undefined) continue;
        const endIdx = rawPdfStr.indexOf('endobj', idx);
        const body = rawPdfStr.slice(idx, endIdx > idx ? endIdx : idx + 1500);
        const tu = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(body);
        if (tu && cmapsByObjId.has(tu[1])) {
          fontCmaps.set(fname, cmapsByObjId.get(tu[1]));
        }
      }
    }
  }

  const allLines = [];
  for (const streamStr of decompressedStreams) {
    const streamLines = extractTextFromStreamContent(streamStr, cmapMap, fontCmaps, xObjectImages);
    if (streamLines.length > 0) {
      allLines.push(...streamLines);
    }
  }

  // Handle numbered-question PDFs where options have no A)/=/- prefix and correct option ends with 💙
  const numberedQIdxs = [];
  let heartLineCount = 0;
  let existingOptMarkerCount = 0;
  for (let i = 0; i < allLines.length; i++) {
    const t = allLines[i].trim();
    if (/^\d{1,4}[.)]\s+\S/.test(t)) numberedQIdxs.push(i);
    if (/💙$/.test(t)) heartLineCount++;
    if (/^(?:[=#*+]|-\s+\S|[A-Da-dА-Га-г][.)]\s)/.test(t)) existingOptMarkerCount++;
  }

  let linesForClean = allLines;
  if (numberedQIdxs.length >= 10 && heartLineCount >= 10 && existingOptMarkerCount < numberedQIdxs.length) {
    const isOptIdx = new Set();
    for (let p = 0; p < numberedQIdxs.length; p++) {
      const qStart = numberedQIdxs[p];
      const qEnd = p + 1 < numberedQIdxs.length ? numberedQIdxs[p + 1] : allLines.length;
      const bodyIdxs = [];
      for (let k = qStart + 1; k < qEnd; k++) {
        if (allLines[k].trim()) bodyIdxs.push(k);
      }
      if (bodyIdxs.length >= 2) {
        const optStart = Math.max(0, bodyIdxs.length - 4);
        for (let k = optStart; k < bodyIdxs.length; k++) {
          isOptIdx.add(bodyIdxs[k]);
        }
      }
    }
    linesForClean = allLines.map((ln, idx) => {
      const t = ln.trim();
      if (!isOptIdx.has(idx)) return t;
      if (/💙$/.test(t)) {
        return `+ ${t.replace(/\s*💙+$/, '').trim()}`;
      }
      return `= ${t}`;
    });
  }

  const cleaned = cleanRawTextLines(linesForClean.join('\n'));
  if (cleaned.length === 0) {
    throw new Error(getMessage('PDF_ERR_NO_TEXT', lang));
  }

  return cleaned;
}

export default { extractLinesFromPdf };
