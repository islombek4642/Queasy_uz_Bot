// tgcloud/lib/parsers/docx_reader.js
// Pure JavaScript Word .docx document extractor with Highlight & Styling detection
// Ported & optimized from testyechar & QuizBot best practices

import { extractFileFromZip, extractBinaryFromZip } from '../utils/unzip.js';
import { cleanRawTextLines } from './cleaner.js';
import { ommlToLatex } from './math_engine.js';
import { tableRowsToClassicLines } from './table_parser.js';
import { getMessage } from '../constants/messages.js';

function uint8ArrayToBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function isRunHighlightOrShading(rPrXml) {
  if (!rPrXml) return false;
  const hlMatch = /<w:highlight(?:\s+[^>]*w:val="([^"]+)")?/i.exec(rPrXml);
  if (hlMatch) {
    const val = (hlMatch[1] || '').toLowerCase();
    if (val !== 'none' && val !== 'white') return true;
  }
  const shdMatch = /<w:shd(?:\s+[^>]*w:fill="([^"]+)")?/i.exec(rPrXml);
  if (shdMatch) {
    const fill = (shdMatch[1] || '').toLowerCase();
    if (fill && fill !== 'none' && fill !== 'auto' && fill !== 'ffffff') return true;
  }
  const colorMatch = /<w:color(?:\s+[^>]*w:val="([^"]+)")?/i.exec(rPrXml);
  if (colorMatch) {
    const col = (colorMatch[1] || '').toLowerCase().replace(/^#/, '');
    if (col && col !== 'auto' && col !== '000000' && col !== 'ffffff') {
      // Ignore neutral dark/gray body text colors (e.g. 404040, 202124, 333333)
      const rgb = /^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(col);
      if (rgb) {
        const r = parseInt(rgb[1], 16);
        const g = parseInt(rgb[2], 16);
        const b = parseInt(rgb[3], 16);
        if (Math.max(r, g, b) - Math.min(r, g, b) <= 18) {
          return false;
        }
      }
      return true;
    }
  }
  return false;
}

function isRunBoldOrUnderline(rPrXml) {
  if (!rPrXml) return false;
  const bMatch = /<w:b(?:\s+[^>]*w:val="([^"]+)")?/i.exec(rPrXml);
  if (bMatch) {
    const val = (bMatch[1] || '').toLowerCase();
    if (val !== '0' && val !== 'false' && val !== 'off') return true;
  }
  const uMatch = /<w:u(?:\s+[^>]*w:val="([^"]+)")?/i.exec(rPrXml);
  if (uMatch) {
    const val = (uMatch[1] || '').toLowerCase();
    if (val !== 'none' && val !== 'false') return true;
  }
  return false;
}

const OPTION_START_RE = /^[#*+]?\s*([a-fA-Fа-яА-ЯёЁ])[.)"']/;
const ALREADY_PREFIXED_RE = /^(?:\d{1,4}[.)"']|[a-fA-Fа-яА-ЯёЁ][.)"']|[?+=#*-])/;

function parseNumberingMap(docxBuffer) {
  const numXml = extractFileFromZip(docxBuffer, 'word/numbering.xml');
  if (!numXml) return null;

  // Map abstractNumId -> { ilvl -> { numFmt, lvlText } }
  const abstractMap = new Map();
  const absRe = /<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g;
  let am;
  while ((am = absRe.exec(numXml)) !== null) {
    const absId = am[1];
    const lvls = new Map();
    const lvlRe = /<w:lvl\b[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g;
    let lm;
    while ((lm = lvlRe.exec(am[2])) !== null) {
      const ilvl = lm[1];
      const fmtM = /<w:numFmt\b[^>]*w:val="([^"]+)"/.exec(lm[2]);
      const txtM = /<w:lvlText\b[^>]*w:val="([^"]*)"/.exec(lm[2]);
      lvls.set(ilvl, {
        numFmt: fmtM ? fmtM[1] : 'decimal',
        lvlText: txtM ? txtM[1] : '%1.',
      });
    }
    abstractMap.set(absId, lvls);
  }

  // Map numId -> { ilvl -> { numFmt, lvlText } }
  const numMap = new Map();
  const numRe = /<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g;
  let nm;
  let hasDash = false;
  let hasHash = false;
  let hasPlus = false;
  while ((nm = numRe.exec(numXml)) !== null) {
    const numId = nm[1];
    const absM = /<w:abstractNumId\b[^>]*w:val="(\d+)"/.exec(nm[2]);
    if (absM && abstractMap.has(absM[1])) {
      const lvls = abstractMap.get(absM[1]);
      numMap.set(numId, lvls);
      const l0 = lvls.get('0');
      if (l0) {
        if (l0.lvlText === '-') hasDash = true;
        if (l0.lvlText === '#') hasHash = true;
        if (l0.lvlText === '+') hasPlus = true;
      }
    }
  }

  return { numMap, isDashHashPlusScheme: hasDash && hasHash && hasPlus };
}

function extractParagraphText(pXml, docxBuffer, mediaRelMap, listState = null) {
  let pContent = pXml;

  if (/<m:oMath/i.test(pContent)) {
    pContent = pContent.replace(/<m:oMath[^>]*>([\s\S]*?)<\/m:oMath>/gi, (match) => {
      const latex = ommlToLatex(match);
      return `<w:r><w:t> $$ ${latex} $$ </w:t></w:r>`;
    });
  }

  const numPrMatch = /<w:numPr\b[^>]*>([\s\S]*?)<\/w:numPr>/i.exec(pContent);
  const hasNumPr = Boolean(numPrMatch);
  let numId = null;
  let ilvl = '0';
  if (numPrMatch) {
    const idM = /<w:numId\b[^>]*w:val="(\d+)"/.exec(numPrMatch[1]);
    const ilM = /<w:ilvl\b[^>]*w:val="(\d+)"/.exec(numPrMatch[1]);
    if (idM) numId = idM[1];
    if (ilM) ilvl = ilM[1];
  }

  const rRegex = /<w:r(?:\s[^>]*)?>([\s\S]*?)<\/w:r>/g;
  let rMatch;
  const textParts = [];
  let totalNonSpaceChars = 0;
  let highlightedChars = 0;
  let boldChars = 0;
  let lastRunType = 'normal';
  let lastPartIdx = -1;

  while ((rMatch = rRegex.exec(pContent)) !== null) {
    const rContent = rMatch[1];

    const blipMatch = /<(?:a:blip|v:imagedata)\s+[^>]*(?:r:embed|r:id)="([^"]+)"/i.exec(rContent);
    if (blipMatch) {
      const rId = blipMatch[1];
      const targetPath = mediaRelMap.get(rId);
      if (targetPath) {
        try {
          const imgBytes = extractBinaryFromZip(docxBuffer, targetPath);
          if (imgBytes && imgBytes.length > 0) {
            const b64 = uint8ArrayToBase64(imgBytes);
            const mime = targetPath.toLowerCase().endsWith('.jpg') || targetPath.toLowerCase().endsWith('.jpeg') ? 'image/jpeg' : 'image/png';
            textParts.push(`\n<img src="data:${mime};base64,${b64}" class="quiz-media-img" />\n`);
          }
        } catch {}
      }
    }

    const rPrMatch = /<w:rPr>([\s\S]*?)<\/w:rPr>/i.exec(rContent);
    const isHl = rPrMatch ? isRunHighlightOrShading(rPrMatch[1]) : false;
    const isBold = rPrMatch ? isRunBoldOrUnderline(rPrMatch[1]) : false;
    const isSuperscript = /<w:vertAlign\s+[^>]*w:val="superscript"/i.test(rContent);
    const isSubscript = /<w:vertAlign\s+[^>]*w:val="subscript"/i.test(rContent);

    const tRegex = /<[wm]:t(?:\s[^>]*)?>([^<]*)<\/[wm]:t>/g;
    let tm;
    let runText = '';
    while ((tm = tRegex.exec(rContent)) !== null) {
      runText += tm[1];
    }

    if (runText.length > 0) {
      const nonSpace = runText.replace(/\s+/g, '').length;
      totalNonSpaceChars += nonSpace;
      if (isHl) highlightedChars += nonSpace;
      if (isBold) boldChars += nonSpace;

      const thisRunType = isSuperscript ? 'sup' : isSubscript ? 'sub' : 'normal';
      if (thisRunType !== 'normal' && thisRunType === lastRunType && lastPartIdx >= 0) {
        const prev = textParts[lastPartIdx];
        if (prev.endsWith('}')) {
          textParts[lastPartIdx] = prev.slice(0, -1) + runText + '}';
        } else {
          textParts[lastPartIdx] = prev + runText;
        }
      } else {
        if (isSuperscript) {
          textParts.push(`^{${runText}}`);
        } else if (isSubscript) {
          textParts.push(`_{${runText}}`);
        } else {
          textParts.push(runText);
        }
        lastRunType = thisRunType;
        lastPartIdx = textParts.length - 1;
      }
    }
  }

  if (textParts.length === 0) {
    const tRegex = /<[wm]:t(?:\s[^>]*)?>([^<]*)<\/[wm]:t>/g;
    let tm;
    while ((tm = tRegex.exec(pContent)) !== null) {
      textParts.push(tm[1]);
    }
  }

  let paragraphText = textParts.join('').trim();
  if (!paragraphText) return '';

  const isHighlighted =
    totalNonSpaceChars > 0 &&
    (highlightedChars / totalNonSpaceChars >= 0.5 || boldChars / totalNonSpaceChars >= 0.85);

  if (
    isHighlighted &&
    !paragraphText.startsWith('#') &&
    !paragraphText.startsWith('*') &&
    !paragraphText.startsWith('+')
  ) {
    if (paragraphText.startsWith('=')) {
      if (!listState?.hasExplicitPlus) {
        paragraphText = `+${paragraphText.slice(1)}`;
      }
    } else if (OPTION_START_RE.test(paragraphText)) {
      paragraphText = `#${paragraphText}`;
    }
  } else if (hasNumPr && listState && !ALREADY_PREFIXED_RE.test(paragraphText)) {
    const info = listState.numbering && numId ? listState.numbering.numMap.get(numId)?.get(ilvl) : null;
    if (info && (info.numFmt === 'none' || info.numFmt === 'bullet')) {
      const sym = info.lvlText;
      if (listState.numbering.isDashHashPlusScheme) {
        if (sym === '#') paragraphText = `? ${paragraphText}`;
        else if (sym === '+') paragraphText = `+ ${paragraphText}`;
        else if (sym === '-') paragraphText = `= ${paragraphText}`;
        else paragraphText = `${sym} ${paragraphText}`;
      } else if (sym === '#' || sym === '+' || sym === '=' || sym === '-' || sym === '*') {
        paragraphText = `${sym} ${paragraphText}`;
      }
    } else if (info && info.numFmt === 'lowerLetter') {
      const k = `${numId}:${ilvl}`;
      const idx = listState.counters.get(k) || 0;
      listState.counters.set(k, idx + 1);
      const letter = String.fromCharCode(97 + (idx % 26));
      paragraphText = `${letter}) ${paragraphText}`;
    } else if (info && info.numFmt === 'upperLetter') {
      const k = `${numId}:${ilvl}`;
      const idx = listState.counters.get(k) || 0;
      listState.counters.set(k, idx + 1);
      const letter = String.fromCharCode(65 + (idx % 26));
      paragraphText = `${letter}) ${paragraphText}`;
    } else {
      const k = numId ? `${numId}:${ilvl}` : 'default';
      const next = (listState.counters.get(k) || 0) + 1;
      listState.counters.set(k, next);
      paragraphText = `${next}. ${paragraphText}`;
    }
  }

  return paragraphText;
}

function extractTableRows(tblXml, docxBuffer, mediaRelMap) {
  const rows = [];
  const trRegex = /<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/g;
  let trMatch;
  while ((trMatch = trRegex.exec(tblXml)) !== null) {
    const cells = [];
    const cellBoldFlags = [];
    const tcRegex = /<w:tc(?:\s[^>]*)?>([\s\S]*?)<\/w:tc>/g;
    let tcMatch;
    while ((tcMatch = tcRegex.exec(trMatch[1])) !== null) {
      const pLines = [];
      const pRegex = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
      let pm;
      while ((pm = pRegex.exec(tcMatch[1])) !== null) {
        const pt = extractParagraphText(pm[1], docxBuffer, mediaRelMap, null);
        if (pt) pLines.push(pt);
      }
      cells.push(pLines.join(' ').trim());
      cellBoldFlags.push(/<w:b(?:\s+[^>]*w:val="(?:true|1)"|\/?>)/i.test(tcMatch[1]));
    }
    if (cells.length > 0) {
      cells._isBold = cellBoldFlags[0];
      rows.push(cells);
    }
  }
  return rows;
}

/**
 * Extracts plain text lines from a .docx file buffer, detecting tables, numbering, and highlighted options.
 */
export function extractLinesFromDocx(docxBuffer) {
  const xml = extractFileFromZip(docxBuffer, 'word/document.xml');
  if (!xml) {
    throw new Error(getMessage('DOCX_ERR_INVALID_FORMAT'));
  }

  const relsXml = extractFileFromZip(docxBuffer, 'word/_rels/document.xml.rels');
  const mediaRelMap = new Map();
  if (relsXml) {
    const relTagRegex = /<Relationship\b[^>]*>/gi;
    let rm;
    while ((rm = relTagRegex.exec(relsXml)) !== null) {
      const tag = rm[0];
      const idM = /\bId=["']([^"']+)["']/i.exec(tag);
      const targetM = /\bTarget=["']([^"']+)["']/i.exec(tag);
      if (!idM || !targetM) continue;
      const rId = idM[1];
      let target = targetM[1].replace(/^\.\.\//, '').replace(/^word\//, '').replace(/^\//, '');
      if (!target.startsWith('word/')) {
        target = `word/${target}`;
      }
      mediaRelMap.set(rId, target);
    }
  }

  const lines = [];
  const listState = {
    counters: new Map(),
    numbering: parseNumberingMap(docxBuffer),
  };

  // Scan top-level <w:tbl> and <w:p> in document order
  const bodyMatch = /<w:body(?:\s[^>]*)?>([\s\S]*)<\/w:body>/i.exec(xml);
  const bodyXml = bodyMatch ? bodyMatch[1] : xml;

  // If the document already uses explicit '+' markers on lines, do not promote '=' lines via styling
  const explicitPlusMatches = bodyXml.match(/<w:t(?:\s[^>]*)?>\s*\+(?:\s|<\/w:t>)/g);
  listState.hasExplicitPlus = Array.isArray(explicitPlusMatches) && explicitPlusMatches.length >= 3;

  const tokenRegex = /<w:tbl(?:\s[^>]*)?>[\s\S]*?<\/w:tbl>|<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
  let match;
  while ((match = tokenRegex.exec(bodyXml)) !== null) {
    const full = match[0];
    if (full.startsWith('<w:tbl')) {
      const rows = extractTableRows(full, docxBuffer, mediaRelMap);
      const flatText = rows.flat().join('\n');
      const hasBlockMarkers = /\+{3,}/.test(flatText) && /={3,}/.test(flatText);
      const maxCols = rows.reduce((m, r) => Math.max(m, r.length), 0);

      if (!hasBlockMarkers && maxCols >= 3 && rows.length >= 2) {
        const classicLines = tableRowsToClassicLines(rows);
        if (classicLines.length > 0) {
          lines.push(...classicLines);
          continue;
        }
      }

      // Handle 1-column table where bold rows are questions and non-bold rows are options
      if (!hasBlockMarkers && maxCols === 1 && rows.length >= 10) {
        const nonEmptyRows = rows.filter((r) => (r[0] || '').trim().length > 0);
        const boldCount = nonEmptyRows.filter((r) => r._isBold).length;
        const hasExistingMarkers = /^[?+=#*]|^[a-dA-D][.)]\s/.test(flatText.trim());
        if (!hasExistingMarkers && boldCount >= 2 && nonEmptyRows.length >= boldCount * 3) {
          for (const r of nonEmptyRows) {
            const cellText = (r[0] || '').trim();
            lines.push(r._isBold ? `? ${cellText}` : `= ${cellText}`);
          }
          continue;
        }
      }
      // Fallback: emit non-empty cell texts as lines
      for (const row of rows) {
        for (const cell of row) {
          if (cell) lines.push(cell);
        }
      }
    } else {
      const pt = extractParagraphText(match[1], docxBuffer, mediaRelMap, listState);
      if (pt) lines.push(pt);
    }
  }

  return cleanRawTextLines(lines.join('\n'));
}

export default { extractLinesFromDocx };
