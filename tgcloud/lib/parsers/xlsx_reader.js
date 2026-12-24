// tgcloud/lib/parsers/xlsx_reader.js
// Pure JavaScript Excel .xlsx reader

import { extractFileFromZip } from '../utils/unzip.js';
import { normalizeUzbekApostrophes } from './cleaner.js';
import { getMessage } from '../constants/messages.js';

const HEADER_QUESTION_KEYWORDS = ['savol', 'вопрос', 'question', 'task'];
const HEADER_ANSWER_KEYWORDS = ['javob', 'ответ', 'answer', 'variant', 'correct', 'muqobil'];
const NUM_ONLY_RE = /^\d+\.?\s*$/;

function decodeXmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replaceAll('&apos;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function colLetterToIndex(col) {
  let idx = 0;
  for (let i = 0; i < col.length; i++) {
    idx = idx * 26 + (col.charCodeAt(i) - 64);
  }
  return idx - 1;
}

export function extractQuestionsFromXlsx(xlsxBuffer, lang = 'UZ') {
  const sharedXml = extractFileFromZip(xlsxBuffer, 'xl/sharedStrings.xml');
  const sheetXml = extractFileFromZip(xlsxBuffer, 'xl/worksheets/sheet1.xml');

  if (!sheetXml) {
    throw new Error(getMessage('XLSX_ERR_SHEET_NOT_FOUND', lang));
  }

  // 1. Read shared strings array
  const sharedStrings = [];
  if (sharedXml) {
    const siRegex = /<si>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = siRegex.exec(sharedXml)) !== null) {
      const tRegex = /<t(?:\s[^>]*)?>([^<]*)<\/t>/g;
      const textParts = [];
      let tm;
      while ((tm = tRegex.exec(m[1])) !== null) {
        textParts.push(tm[1]);
      }
      sharedStrings.push(textParts.join(''));
    }
  }

  // 2. Read sheet rows <row ...>...</row>
  const parsedRows = [];
  const rowRegex = /<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g;
  let rowMatch;

  while ((rowMatch = rowRegex.exec(sheetXml)) !== null) {
    const rowContent = rowMatch[1];
    const cellRegex = /<c\s+r="([A-Z]+)\d+"([^>]*)>([\s\S]*?)<\/c>/g;
    let cellMatch;
    const rowArr = [];

    while ((cellMatch = cellRegex.exec(rowContent)) !== null) {
      const colIdx = colLetterToIndex(cellMatch[1]);
      const attrs = cellMatch[2] || '';
      const inner = cellMatch[3] || '';
      const typeMatch = /\bt="([^"]+)"/.exec(attrs);
      const type = typeMatch ? typeMatch[1] : '';

      let cellValue = '';
      if (type === 'inlineStr') {
        const tRegex = /<t(?:\s[^>]*)?>([^<]*)<\/t>/g;
        const parts = [];
        let tm;
        while ((tm = tRegex.exec(inner)) !== null) parts.push(tm[1]);
        cellValue = parts.join('');
      } else {
        const vMatch = /<v>([^<]*)<\/v>/.exec(inner);
        const val = vMatch ? vMatch[1] : undefined;
        if (type === 's' && val !== undefined) {
          cellValue = sharedStrings[parseInt(val, 10)] || '';
        } else if (val !== undefined) {
          cellValue = val;
        }
      }

      rowArr[colIdx] = normalizeUzbekApostrophes(decodeXmlEntities(cellValue));
    }

    const nonEmpty = rowArr.filter((v) => v && v.length > 0);
    if (nonEmpty.length >= 2) {
      parsedRows.push(rowArr);
    }
  }

  // 3. Detect if Column A is a numbering/empty/metadata column (Layout B: question in Col B)
  let headerShifted = false;
  const isLetterHeaderPair = (qCell, a1Cell, a2Cell) =>
    HEADER_QUESTION_KEYWORDS.some((kw) => qCell.includes(kw)) &&
    ['a', '1', 'a)', '1)'].includes(a1Cell.trim()) &&
    ['b', '2', 'b)', '2)'].includes(a2Cell.trim());

  const dataRows = parsedRows.filter((r) => {
    const c0 = (r[0] || '').toLowerCase();
    const c1 = (r[1] || '').toLowerCase();
    const c2 = (r[2] || '').toLowerCase();
    const c3 = (r[3] || '').toLowerCase();
    const isHdr0 =
      (HEADER_QUESTION_KEYWORDS.some((kw) => c0.includes(kw)) && HEADER_ANSWER_KEYWORDS.some((kw) => c1.includes(kw))) ||
      isLetterHeaderPair(c0, c1, c2);
    const isHdr1 =
      (HEADER_QUESTION_KEYWORDS.some((kw) => c1.includes(kw)) && HEADER_ANSWER_KEYWORDS.some((kw) => c2.includes(kw))) ||
      isLetterHeaderPair(c1, c2, c3);
    if (isHdr1) headerShifted = true;
    return !(isHdr0 || isHdr1);
  });

  let col0NumCount = 0;
  let col0NonEmpty = 0;
  for (const r of dataRows) {
    const c0 = (r[0] || '').trim();
    if (c0) {
      col0NonEmpty++;
      if (NUM_ONLY_RE.test(c0)) col0NumCount++;
    }
  }
  const col0FillRatio = dataRows.length > 0 ? col0NonEmpty / dataRows.length : 1;
  const isShiftedLayout =
    headerShifted ||
    (dataRows.length >= 2 && (col0FillRatio < 0.5 || col0NumCount >= Math.min(3, dataRows.length)));
  const qCol = isShiftedLayout ? 1 : 0;
  const optStart = qCol + 1;

  const hasStarMarker = dataRows.some((r) => r.slice(optStart).some((c) => (c || '').startsWith('*')));

  const questions = [];
  for (const r of dataRows) {
    const questionText = (r[qCol] || '').trim();
    if (!questionText) continue;

    const rawOpts = r.slice(optStart).map((c) => (c || '').trim()).filter(Boolean);
    if (rawOpts.length < 2) continue;

    let correctOptionId = hasStarMarker ? -1 : 0;
    const options = [];
    for (let i = 0; i < rawOpts.length && i < 12; i++) {
      let opt = rawOpts[i];
      if (hasStarMarker && opt.startsWith('*')) {
        correctOptionId = options.length;
        opt = opt.slice(1).trim();
      }
      options.push(opt);
    }

    if (options.length >= 2) {
      questions.push({
        questionText,
        options,
        correctOptionId,
      });
    }
  }

  return questions;
}

export default { extractQuestionsFromXlsx };
