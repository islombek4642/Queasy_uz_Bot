// tgcloud/lib/parsers/parser_engine.js
// Universal Hybrid Parser Engine with Auto-Detection & Smart Validation

import { cleanRawTextLines } from './cleaner.js';
import { parseAbcFormat } from './abc_parser.js';
import { parseGiftFormat } from './gift_parser.js';
import { parseBlockFormat } from './block_parser.js';
import { parseLegacyFormat } from './legacy_parser.js';
import { extractLinesFromDocx } from './docx_reader.js';
import { extractLinesFromDoc } from './doc_reader.js';
import { extractQuestionsFromXlsx } from './xlsx_reader.js';
import { extractLinesFromPdf } from './pdf_reader.js';
import { validateQuizQuestions } from './validator.js';
import { getMessage } from '../constants/messages.js';

const SPACED_PLUS_LINE_RE = /^\+(\s+\+){2,}\s*$/;
const SPACED_EQ_LINE_RE = /^=(\s+=){2,}\s*$/;
const NO_SPACE_NUM_Q_RE = /^\d+[.)'"\u201c\u201d\u00ab\u00bb]{1,2}[A-Za-zА-Яа-яЁё]/;
const ABC_HASH_LINE_RE = /^([a-lA-Lа-яА-ЯёЁ])[.)]\s*#\s*(.*)$/;

function preprocessSpacedSepLines(lines) {
  const plusSepCount = lines.filter((ln) => SPACED_PLUS_LINE_RE.test(ln.trim())).length;
  if (plusSepCount < 5) return null;
  if (lines.some((ln) => ln.trim().startsWith('?'))) return null;

  const result = [];
  let afterPlusSep = false;
  let started = false;
  for (const ln of lines) {
    const s = ln.trim();
    if (!s) continue;
    if (SPACED_PLUS_LINE_RE.test(s)) {
      afterPlusSep = true;
      started = true;
    } else if (!started) {
      continue;
    } else if (SPACED_EQ_LINE_RE.test(s)) {
      // option delimiter
    } else if (afterPlusSep) {
      result.push(`? ${s}`);
      afterPlusSep = false;
    } else if (s.startsWith('#') || s.startsWith('*')) {
      result.push(`+ ${s.slice(1).trim()}`);
    } else {
      result.push(`= ${s}`);
    }
  }
  return result;
}

function isNoMarkerQStart(trimmed) {
  return (trimmed.startsWith('?') && trimmed.length > 1) || NO_SPACE_NUM_Q_RE.test(trimmed);
}

function preprocessNoOptionMarkersLines(lines) {
  const qCount = lines.filter((ln) => ln.trim().startsWith('?')).length;
  const optCount = lines.filter((ln) => /^[=+*-]/.test(ln.trim())).length;
  if (qCount < 3 || optCount >= qCount) return null;

  const qIdxs = [];
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t && isNoMarkerQStart(t)) qIdxs.push(i);
  }
  if (qIdxs.length === 0) return null;

  const isOptionLine = new Array(lines.length).fill(false);
  for (let pos = 0; pos < qIdxs.length; pos++) {
    const qi = qIdxs[pos];
    const blockEnd = pos + 1 < qIdxs.length ? qIdxs[pos + 1] : lines.length;
    const contentIdxs = [];
    for (let i = qi + 1; i < blockEnd; i++) {
      if (lines[i].trim()) contentIdxs.push(i);
    }
    const overflow = Math.max(0, contentIdxs.length - 4);
    for (let k = overflow; k < contentIdxs.length; k++) {
      isOptionLine[contentIdxs[k]] = true;
    }
  }

  const result = [];
  for (let i = 0; i < lines.length; i++) {
    const stripped = lines[i].trim();
    if (!stripped || isNoMarkerQStart(stripped) || !isOptionLine[i]) {
      result.push(lines[i]);
      continue;
    }
    const abcHash = ABC_HASH_LINE_RE.exec(stripped);
    if (abcHash) {
      result.push(`+ ${abcHash[2].trim()}`);
    } else if (stripped.startsWith('#') || stripped.startsWith('*')) {
      result.push(`+ ${stripped.slice(1).trim()}`);
    } else {
      result.push(`= ${stripped}`);
    }
  }
  return result;
}

export function detectFormatAndParse(lines) {
  if (!lines || lines.length === 0) return [];

  let workingLines = lines;
  const spacedConverted = preprocessSpacedSepLines(workingLines);
  if (spacedConverted) workingLines = spacedConverted;

  const noMarkerConverted = preprocessNoOptionMarkersLines(workingLines);
  if (noMarkerConverted) workingLines = noMarkerConverted;

  const fullText = workingLines.join('\n');

  // 1. GIFT format: multiline { ... } blocks or ::title:: with = / ~ options (avoid LaTeX false-positives)
  const giftBraces = (fullText.match(/^\s*\{/gm) || []).length;
  const giftWrong = (fullText.match(/^\s*~\s*\S/gm) || []).length;
  const giftInline = (fullText.match(/::[^:]+::[\s\S]*?\{[\s\S]*?[=~]/g) || []).length;
  const hasInlineGift =
    giftInline >= 1 ||
    (/(?<!\\[a-zA-Z]+)\{[^}\n]*[=~][^}\n]*\}/.test(fullText) && !/\\(?:frac|sqrt|begin|text|sum|int)\{/.test(fullText));

  if ((giftBraces >= 3 && giftWrong >= giftBraces * 2) || (giftInline >= 1 && !/^\d+[.)]/m.test(fullText))) {
    const q = parseGiftFormat(workingLines);
    if (q.length > 0) return q;
  }

  // 2. Block format (++++ / ====)
  const plusSeps = (fullText.match(/^\+{3,}\s*$/gm) || []).length;
  const equalSeps = (fullText.match(/^={3,}\s*$/gm) || []).length;
  if (plusSeps >= 2 || equalSeps >= 2) {
    const q = parseBlockFormat(workingLines);
    if (q.length > 0) return q;
  }

  // 3. Score Classic (? / + / =) vs ABC (1. / A)) across entire document
  const classicQ = (fullText.match(/^\?\s*\S/gm) || []).length;
  const classicOpt = (fullText.match(/^(?:[+=]|#=)\s*\S/gm) || []).length;
  const abcQ = (fullText.match(/^(?:№\s*)?\d{1,4}[.)"']\s*\S/gm) || []).length;
  const abcOpt = (fullText.match(/^[#*+=✔✅☑✓]?\s*[a-lA-Lа-яА-ЯёЁ][.)"'\\]\s*\S/gm) || []).length;

  if ((abcQ > classicQ && abcOpt > classicOpt) || (abcOpt >= 4 && classicQ === 0 && classicOpt === 0)) {
    const abcQuestions = parseAbcFormat(workingLines);
    if (abcQuestions.length > 0) return abcQuestions;
  }

  if (classicQ > 0 || classicOpt > 0) {
    const legacyQ = parseLegacyFormat(workingLines);
    if (legacyQ.length > 0) return legacyQ;
  }

  // Fallbacks
  const abcFallback = parseAbcFormat(workingLines);
  if (abcFallback.length > 0) return abcFallback;

  if (hasInlineGift) {
    const giftFallback = parseGiftFormat(workingLines);
    if (giftFallback.length > 0) return giftFallback;
  }

  const legacyFallback = parseLegacyFormat(workingLines);
  if (legacyFallback.length > 0) return legacyFallback;

  return parseGiftFormat(workingLines);
}

function countSingleOptionQuestions(lines) {
  if (!Array.isArray(lines) || lines.length < 2) return 0;
  let pairCount = 0;
  let inlineCheckCount = 0;
  for (let i = 0; i < lines.length; i++) {
    const t = String(lines[i] || '').trim();
    if (/^\d{1,4}[.)]\s*\S.*(?:✅|✔|☑)\s*[a-dA-D][.)]\s*\S/.test(t)) {
      inlineCheckCount++;
    } else if (/^\?\s*\S/.test(t) && i + 1 < lines.length && /^[+✔✅☑✓]\s*\S/.test(String(lines[i + 1] || '').trim())) {
      pairCount++;
    }
  }
  return Math.max(pairCount, inlineCheckCount);
}

function countQuestionOnlyLines(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return 0;
  let numbered = 0;
  let qPrefixed = 0;
  let qEnded = 0;

  for (const raw of lines) {
    const t = String(raw || '').trim();
    if (!t || t.length < 6) continue;
    if (/^(?:№\s*)?\d{1,4}[.)"']\s*\S/.test(t)) {
      numbered++;
    } else if (/^\?+\s*\S/.test(t)) {
      qPrefixed++;
    } else if (t.endsWith('?') && t.split(/\s+/).length >= 3) {
      qEnded++;
    }
  }

  if (numbered >= 2) return numbered;
  if (qPrefixed >= 2) return qPrefixed;
  if (qEnded >= 3) return qEnded;
  return 0;
}

function extractQuestionOnlyItems(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return [];

  let numberedCount = 0;
  let qPrefixedCount = 0;
  for (const raw of lines) {
    const t = String(raw || '').trim();
    if (!t || t.length < 6) continue;
    if (/^(?:№\s*)?\d{1,4}[.)"']\s*\S/.test(t)) numberedCount++;
    else if (/^\?+\s*\S/.test(t)) qPrefixedCount++;
  }

  const useNumbered = numberedCount >= 2;
  const useQPrefixed = !useNumbered && qPrefixedCount >= 2;
  const items = [];

  if (useNumbered || useQPrefixed) {
    const startRe = useNumbered
      ? /^(?:№\s*)?\d{1,4}[.)"']\s*(\S[\s\S]*)$/
      : /^\?+\s*(\S[\s\S]*)$/;
    let current = '';

    for (const raw of lines) {
      const t = String(raw || '').trim();
      if (!t) continue;
      if (/^\d{1,3}$/.test(t)) continue; // skip stray page numbers

      const m = startRe.exec(t);
      if (m) {
        if (current.length >= 4) {
          items.push({ questionText: current, options: [], correctOptionId: -1 });
        }
        current = m[1].trim();
      } else if (current) {
        current = `${current} ${t}`.replace(/\s+/g, ' ').trim();
      }
    }
    if (current.length >= 4) {
      items.push({ questionText: current, options: [], correctOptionId: -1 });
    }
    return items;
  }

  // Fallback: questions ending with '?' (merge multi-line continuations until '?')
  let buffer = '';
  for (const raw of lines) {
    const t = String(raw || '').trim();
    if (!t) {
      buffer = '';
      continue;
    }
    if (/^\d{1,3}$/.test(t)) continue;
    buffer = buffer ? `${buffer} ${t}` : t;
    if (t.endsWith('?') && buffer.split(/\s+/).length >= 3 && buffer.length >= 6) {
      items.push({ questionText: buffer.trim(), options: [], correctOptionId: -1 });
      buffer = '';
    }
  }

  return items;
}

/**
 * Universal parse entrypoint.
 * Accepts:
 *  - string (raw pasted text)
 *  - Buffer / Uint8Array (file bytes with fileName: .pdf, .docx, .xlsx, .txt)
 */
export function parseQuizInput(input, fileName = 'test.txt', lang = 'UZ') {
  try {
    let rawQuestions = [];
    let extractedLines = [];
    const lowerName = fileName.toLowerCase();

    if (lowerName.endsWith('.xlsx')) {
      rawQuestions = extractQuestionsFromXlsx(input, lang);
    } else if (lowerName.endsWith('.doc')) {
      extractedLines = extractLinesFromDoc(input, lang);
      rawQuestions = detectFormatAndParse(extractedLines);
    } else if (lowerName.endsWith('.docx') || lowerName.endsWith('.docm')) {
      const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
      const isOleOrRtf =
        (u8.length >= 4 && u8[0] === 0xd0 && u8[1] === 0xcf && u8[2] === 0x11 && u8[3] === 0xe0) ||
        (u8.length >= 5 && u8[0] === 0x7b && u8[1] === 0x5c && u8[2] === 0x72 && u8[3] === 0x74);
      extractedLines = isOleOrRtf ? extractLinesFromDoc(u8, lang) : extractLinesFromDocx(u8);
      rawQuestions = detectFormatAndParse(extractedLines);
    } else if (lowerName.endsWith('.pdf')) {
      extractedLines = extractLinesFromPdf(input, lang);
      rawQuestions = detectFormatAndParse(extractedLines);
    } else {
      // Plain text or .txt
      let text;
      if (typeof input === 'string') {
        text = input;
      } else {
        const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
        text = new TextDecoder('utf-8').decode(u8);
      }
      const rawText = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
      const preLines = rawText.split('\n');
      const preNoMarker = preprocessNoOptionMarkersLines(preLines);
      extractedLines = cleanRawTextLines(preNoMarker ? preNoMarker.join('\n') : rawText);
      rawQuestions = detectFormatAndParse(extractedLines);
    }

    if (rawQuestions.length === 0) {
      const singleCount = countSingleOptionQuestions(extractedLines);
      if (singleCount >= 2) {
        return {
          success: false,
          questions: [],
          singleOptionOnly: true,
          foundCount: singleCount,
          error: getMessage('PARSER_ERR_SINGLE_OPTION_ONLY', lang, { count: singleCount }),
        };
      }
      const openCount = countQuestionOnlyLines(extractedLines);
      if (openCount >= 2) {
        const questionOnlyQuestions = extractQuestionOnlyItems(extractedLines);
        return {
          success: false,
          questions: [],
          noOptions: true,
          foundCount: openCount,
          questionOnlyQuestions,
          error: getMessage('PARSER_ERR_NO_OPTIONS', lang, { count: openCount }),
        };
      }
      return {
        success: false,
        questions: [],
        error: getMessage('PARSER_ERR_FORMAT_NOT_MATCHED', lang),
      };
    }

    // Run validator
    const validation = validateQuizQuestions(rawQuestions, lang);
    if (!validation.isValid) {
      return {
        success: false,
        questions: [],
        foundCount: validation.foundCount || 0,
        noCorrectAnswers: Boolean(validation.noCorrectAnswers),
        answerlessQuestions: validation.candidateQuestions || [],
        error: validation.error,
      };
    }

    // Default title from file name or first question
    let title = fileName.replace(/\.[^/.]+$/, '').trim();
    if (!title || title === 'test' || title === 'document') {
      title = validation.questions[0].questionText.slice(0, 40) + '...';
    }

    return {
      success: true,
      title,
      questions: validation.questions,
      skippedIndices: validation.skippedIndices || [],
      dominantOptionCount: validation.dominantOptionCount || null,
      anomalousOptionItems: validation.anomalousOptionItems || [],
      error: null,
    };
  } catch (err) {
    return {
      success: false,
      questions: [],
      error: getMessage('PARSER_ERR_PROCESS_FAILED', lang, { error: err.message }),
    };
  }
}

export default { parseQuizInput, detectFormatAndParse };
