// tgcloud/lib/parsers/cleaner.js
// Advanced text cleaning, line repairing, and normalisation pipeline
// Merges best practices from QuizBot & testyechar

const QUOTE_MAP = {
  '\u2018': "'", // LEFT SINGLE QUOTATION MARK
  '\u2019': "'", // RIGHT SINGLE QUOTATION MARK
  '\u201a': "'",
  '\u201b': "'",
  '`': "'",
  '´': "'",
  'ʻ': "'",
  'ʼ': "'",
  '«': '"',
  '»': '"',
};

const DASH_MAP = {
  '–': '-', // en-dash
  '—': '-', // em-dash
  '―': '-',
  '−': '-', // minus sign
};

/**
 * Normalizes spaced separator lines like "+ + + +" or "= = = =".
 */
export function preprocessSpacedSeparators(text) {
  if (!text) return '';
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => {
      const trimmed = line.trim();
      // Match 3 or more '+' separated by spaces: "+ + + +"
      if (/^\+(\s+\+){2,}\s*$/.test(trimmed)) {
        return '++++';
      }
      // Match 3 or more '=' separated by spaces: "= = = ="
      if (/^=(\s+=){2,}\s*$/.test(trimmed)) {
        return '====';
      }
      return line;
    })
    .join('\n');
}

/**
 * Splits lines where another question was glued directly to the end of an option with no newline.
 * E.g. "B) Javob ikkiQuyidagi so'zlardan qaysi biri ot?" or "worried?What kind of people..."
 */
export function splitGluedQuestions(text) {
  if (!text) return '';
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => {
      if (line.includes('data:image/')) return line;
      // Split glued +A) / =B) / =C) / =D) markers first so each chunk is short
      let s = line;
      if (/[+=][A-Da-d]\)/.test(s)) {
        s = s.replace(/([+=][A-Da-d]\)\s*)/g, '\n$1');
      }
      if (s.length > 2000 && !s.includes('\n')) return s;
      return s
        .split('\n')
        .map((sub) => {
          let res = sub.replace(/([a-zа-яёʻʼ\)\d%])([A-ZА-ЯЁ][^\s?]{0,40}(?: +[^\s?]{1,40}){2,20}\?)/g, '$1\n$2');
          res = res.replace(/^([+=]\S[^\n]*?\d)\s+([A-ZА-ЯЁ][^\s?]{0,40}(?: +[^\s?]{1,40}){2,20}\?)/g, '$1\n?$2');
          res = res.replace(/(\S)\?([A-ZА-ЯЁ][^\s?]{0,40}(?: +[^\s?]{1,40}){2,20}\?)/g, '$1\n?$2');
          return res;
        })
        .join('\n');
    })
    .join('\n');
}

/**
 * Splits inline ABC options onto separate lines if written on the same line:
 * E.g. "A) Toshkent B) Samarqand C) Buxoro D) Xiva"
 */
export function splitInlineAbcOptions(text) {
  if (!text) return '';
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => {
      const trimmed = line.trim();
      // 1. Line already starts with an option letter (A) ... B) ... C) ...)
      if (/^[#*+]?\s*[a-lA-Lа-яА-ЯёЁ][.)"'\\]/.test(trimmed)) {
        return line
          .replace(/([^\s+#*=-])(\s+)([#*+]?\s*[b-lB-Lб-мБ-М][.)"'\\]\s+)/g, '$1\n$3')
          .replace(/([.!?:;"'\)\]])([#*+]?\s*[B-Lb-lБ-Мб-м][.)]\s+)/g, '$1\n$2');
      }
      // 2. Question + inline options on same line: "1. Savol? A) 1 B) 2 C) 3" or glued "child.a. couldb. wasc. amd. were"
      const hasFirstOpt = /\s+[#*+]?\s*[AaАа][.)\\]\s+\S/.test(trimmed);
      const hasSecondOpt = /\s+[#*+]?\s*[BbБб][.)\\]\s+\S/.test(trimmed);
      if (hasFirstOpt && hasSecondOpt) {
        return line.replace(/(\s+)([#*+]?\s*[a-lA-Lа-бА-Бв-еВ-Е][.)\\]\s+)/g, '\n$2');
      }
      if (/a\.\s+\S+.*b\.\s+\S+.*c\.\s+/i.test(trimmed)) {
        return line.replace(/([a-zA-Z0-9.?!)])([a-dA-D]\.\s+)/g, '$1\n$2');
      }
      // 3. Inline Legacy (? Question = opt1 + opt2 = opt3 = opt4) on same line
      if (/^\?\s*\S/.test(trimmed) && (trimmed.match(/\s+[+=]\s+\S/g) || []).length >= 2) {
        return line.replace(/(?<!Ctrl|Shift|Alt|Win|Cmd)\s+([+=]\s+(?!\d))/g, '\n$1');
      }
      return line;
    })
    .join('\n');
}

/**
 * Unescapes HTML entities and strips broken HTML formatting tags often found in crawled/exported tests.
 */
export function unescapeHtmlEntities(text) {
  if (!text) return '';
  return text
    .replaceAll('&amp;apos;', "'")
    .replaceAll('&apos;', "'")
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;#39;', "'")
    .replaceAll('&amp;quot;', '"')
    .replaceAll('&quot;', '"')
    .replaceAll('&#34;', '"')
    .replaceAll('&amp;#34;', '"')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;nbsp;', ' ')
    .replaceAll('&laquo;', '«')
    .replaceAll('&raquo;', '»')
    .replaceAll('&ndash;', '-')
    .replaceAll('&mdash;', '-')
    .replaceAll('&amp;amp;', '&')
    .replace(/&lt;\/?(?:span|div|p|b|i|u|font|br|strong|em)(?:\s[^&]*)?&gt;/gi, '');
}

const CHAR_NORM_MAP = { ...QUOTE_MAP, ...DASH_MAP };
const CHAR_NORM_REGEX = /[\u2018\u2019\u201a\u201b`´ʻʼ«»–—―−]/g;

/**
 * Normalizes Uzbek apostrophes (o', g', O', G') and Unicode quotes/dashes.
 */
export function normalizeUzbekApostrophes(text) {
  if (!text) return '';
  let res = text.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '');
  if (res.includes('&')) res = unescapeHtmlEntities(res);
  res = res.replace(CHAR_NORM_REGEX, (ch) => CHAR_NORM_MAP[ch] || ch);
  // Standardize multiple spaces
  res = res.replace(/[ \t]+/g, ' ');
  return res.trim();
}

/**
 * Strips exam headers, metadata headers, and page numbering.
 */
export function stripExamHeadersAndPageNumbers(lines) {
  const result = [];
  const headerPatterns = [
    /^(?:buxoro|toshkent|samarqand|farg['']ona|andijon|namangan|xorazm)\s+davlat/i,
    /^(?:universiteti|instituti|akademiyasi|litseyi|maktabi)/i,
    /^(?:fan|fanidan|mavzu|variant|imtihon|test|nazorat)\s*:\s*/i,
    /^(?:1|2|3|4|5|6|7|8|9|10)-variant\b/i,
    /^(?:bet|sahifa|page)\s*\d+(?:\s*(?:of|\/)\s*\d+)?$/i,
    /^-{2,}\s*(?:page|sahifa|bet)\s*\d+\s*-{2,}$/i,
    /^\d+\s*-\s*(?:bet|sahifa)$/i,
    /^\s*\d+\s*\/\s*\d+\s*$/,
    /^\s*\d+\s*$/, // Standalone page numbers
  ];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const prev = result[result.length - 1] || '';
    const isNumericInsideBlock = /^\d+$/.test(trimmed) && /^(?:={1,}|\+{1,}|\?+)$/.test(prev);
    const isHeader = !isNumericInsideBlock && headerPatterns.some((pattern) => pattern.test(trimmed));
    if (!isHeader) {
      result.push(trimmed);
    }
  }
  return result;
}

/**
 * Fixes broken line joins where a question or option sentence was wrapped across multiple lines.
 */
export function fixBrokenLineJoins(lines) {
  const result = [];
  const itemStartPattern = /^(?:::|\/\/|\d{1,4}[.)"']|#?[*+]?[a-fA-Fа-яА-Я][.)"'\\]|====|\+\+\+\+|\?|\+|#=|\=|-(?!\d)|\{|\}|~|to['']?g['']?ri|javob|correct|answers?)/i;

  for (let i = 0; i < lines.length; i++) {
    const current = lines[i].trim();
    if (!current) continue;

    if (result.length === 0) {
      result.push(current);
      continue;
    }

    const prev = result[result.length - 1];

    // If current line begins with a new question or option marker, keep it separate
    if (itemStartPattern.test(current)) {
      result.push(current);
      continue;
    }

    // Never merge a new question line (Capitalized ...?/:) onto a previous option (= / + / -)
    if (/^[=+-]/.test(prev) && /^[A-ZА-ЯЁ"«]/.test(current) && /[?:]$/.test(current)) {
      result.push(current);
      continue;
    }

    // If previous line does NOT end with sentence terminator and current is a continuation
    const endsWithTerminator = /[.!?:;]$/.test(prev) || prev.endsWith('}') || prev.endsWith('{') || /^(?:={3,}|\+{3,})$/.test(prev);
    if (!endsWithTerminator && !itemStartPattern.test(current)) {
      // Join to previous line
      result[result.length - 1] = `${prev} ${current}`;
    } else {
      result.push(current);
    }
  }

  return result;
}

/**
 * Clean and normalize a full list of raw text lines.
 */
export function cleanRawTextLines(text) {
  if (!text) return [];
  const preprocessed = preprocessSpacedSeparators(splitInlineAbcOptions(splitGluedQuestions(text)));
  const rawLines = preprocessed
    .split(/\r\n|\r|\n/)
    .map((l) => {
      const ctrlMatches = l.match(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g);
      if (ctrlMatches && ctrlMatches.length > Math.max(3, l.length * 0.25)) {
        return '';
      }
      return normalizeUzbekApostrophes(l.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, ''));
    })
    .filter((l) => l.length > 0);

  const withoutHeaders = stripExamHeadersAndPageNumbers(rawLines);
  return fixBrokenLineJoins(withoutHeaders);
}

export default {
  preprocessSpacedSeparators,
  splitGluedQuestions,
  splitInlineAbcOptions,
  normalizeUzbekApostrophes,
  stripExamHeadersAndPageNumbers,
  fixBrokenLineJoins,
  cleanRawTextLines,
};
