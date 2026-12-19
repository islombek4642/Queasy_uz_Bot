// tgcloud/lib/parsers/abc_parser.js
// Advanced ABC Format parser with inline markers, Cyrillic/Latin letters, and end-of-text Answer Keys

// Numbered question regex (supports 1., 1), 1", №1, etc., with or without space or text on same line)
const Q_NUM_REGEX = /^(?:№|\b)?(\d{1,4})[.)"'](?:\s*(.*))?$/i;

// Option regex: A) or А) (Latin/Cyrillic up to 12 options: A-L), with optional *, #, + marker and optional space
const OPT_REGEX = /^[=#*+✔✅☑✓]?\s*([a-lA-Lа-яА-ЯёЁ])[.)"'\\]\s*(.+)$/;

const CORRECT_INDICATOR_REGEX = /^(?:to['']?g['']?ri\s+javob|javob|correct(?:\s+answer)?|answers?)\s*:\s*([a-lA-Lа-яА-ЯёЁ])/i;
const EXPLANATION_REGEX = /^(?:izoh|tushuntirish|yechimi?|yechim|💡|explanation|solution)\s*:\s*(.+)$/i;
const ANSWER_KEY_BLOCK_REGEX = /^(?:javoblar|kalitlar|to['']?g['']?ri\s+javoblar|answers|keys)\s*:\s*([\s\S]*)$/im;

// Mapping Cyrillic letters to standard 0-indexed positions
const LETTER_INDEX_MAP = {
  // Latin
  A: 0, B: 1, C: 2, D: 3, E: 4, F: 5, G: 6, H: 7, I: 8, J: 9, K: 10, L: 11,
  // Cyrillic uppercase
  'А': 0, 'Б': 1, 'В': 2, 'Г': 3, 'Д': 4, 'Е': 5, 'Ж': 6, 'З': 7, 'И': 8, 'К': 9, 'Л': 10, 'М': 11,
};

function letterToOptionIndex(letter) {
  if (!letter) return -1;
  const upper = letter.toUpperCase();
  if (LETTER_INDEX_MAP[upper] !== undefined) {
    return LETTER_INDEX_MAP[upper];
  }
  const code = upper.charCodeAt(0);
  if (code >= 65 && code <= 90) {
    return code - 65;
  }
  return -1;
}

/**
 * Extracts end-of-text answer keys (e.g. "1-A, 2-B, 3-D" or "1.A 2.B 3.C").
 */
function extractAnswerKeys(lines) {
  const cutIndex = lines.findIndex((l) => /^(?:javoblar|kalitlar|to['']?g['']?ri\s+javoblar|answers|keys)\s*:/i.test(l.trim()));
  if (cutIndex === -1) return { keysMap: new Map(), remainingLines: lines };

  const rawKeys = lines.slice(cutIndex).join('\n');
  const keysMap = new Map();
  const pairRegex = /(\d{1,4})\s*[-:.)]\s*([a-lA-Lа-яА-ЯёЁ])/g;
  let m;
  while ((m = pairRegex.exec(rawKeys)) !== null) {
    keysMap.set(parseInt(m[1], 10), m[2]);
  }
  if (keysMap.size === 0) return { keysMap: new Map(), remainingLines: lines };

  return { keysMap, remainingLines: lines.slice(0, cutIndex) };
}

export function parseAbcFormat(lines) {
  const { keysMap, remainingLines } = extractAnswerKeys(lines);
  const questions = [];

  let currentQuestion = null;
  let currentOptions = [];
  let currentCorrect = -1;
  let currentExplanation = null;
  let questionNumber = 0;
  let pendingLines = [];

  function commitQuestion() {
    if (currentQuestion && currentOptions.length >= 2) {
      // Check if external key map has the correct answer for this question number
      if (currentCorrect === -1 && keysMap.has(questionNumber)) {
        const letter = keysMap.get(questionNumber);
        const letterIndex = letterToOptionIndex(letter);
        if (letterIndex >= 0 && letterIndex < currentOptions.length) {
          currentCorrect = letterIndex;
        }
      }

      questions.push({
        questionText: currentQuestion.trim(),
        options: currentOptions,
        correctOptionId: currentCorrect,
        explanation: currentExplanation || null,
      });
    }
    currentQuestion = null;
    currentOptions = [];
    currentCorrect = -1;
    currentExplanation = null;
    pendingLines = [];
  }

  for (let i = 0; i < remainingLines.length; i++) {
    const line = remainingLines[i].trim();
    if (!line) continue;

    // Check for inline explanation (e.g., "Izoh: ...", "💡: ...", "Tushuntirish: ...")
    const expMatch = EXPLANATION_REGEX.exec(line);
    if (expMatch && currentQuestion !== null) {
      currentExplanation = expMatch[1].trim();
      continue;
    }

    // Check for inline answer indicator (e.g., "To'g'ri javob: B")
    const indicatorMatch = CORRECT_INDICATOR_REGEX.exec(line);
    if (indicatorMatch && currentQuestion !== null) {
      const letter = indicatorMatch[1];
      const letterIndex = letterToOptionIndex(letter);
      if (letterIndex >= 0 && letterIndex < currentOptions.length) {
        currentCorrect = letterIndex;
      }
      continue;
    }

    // Check for Question Number start (e.g., "1. Savol..." or "1.")
    const qMatch = Q_NUM_REGEX.exec(line);
    if (qMatch) {
      commitQuestion();
      questionNumber = parseInt(qMatch[1], 10);
      currentQuestion = (qMatch[2] || '').trim();
      continue;
    }

    // Check for Option line (e.g., "A) Option" or "#B) Option" or "*A) Option")
    const optMatch = OPT_REGEX.exec(line);
    if (optMatch) {
      const letter = (optMatch[1] || '').toUpperCase();
      if (currentQuestion === null) {
        currentQuestion = pendingLines.length > 0 ? pendingLines.join(' ').trim() : 'Savol';
        pendingLines = [];
        questionNumber += 1;
      } else if ((letter === 'A' || letter === 'А') && currentOptions.length >= 2) {
        // A new question started with 'A)' without question number
        commitQuestion();
        currentQuestion = pendingLines.length > 0 ? pendingLines.join(' ').trim() : 'Savol';
        pendingLines = [];
        questionNumber += 1;
      }

      let isCorrect = /^[#*+✔✅☑✓]/.test(line);
      let optText = optMatch[2].trim();

      // Check if option text starts with #, *, +, or checkmark
      if (/^[#*+✔✅☑✓]/.test(optText)) {
        isCorrect = true;
        optText = optText.replace(/^[#*+✔✅☑✓]+\s*/, '').trim();
      }

      // Check if option text ends with *, (+), checkmark, or heart emoji (e.g. "A) Javob*", "A) Javob (+)", "A) Javob 💙")
      if (/(?:\(\+\)|[*✔✅☑✓💙❤️💚💜🧡💛])$/.test(optText)) {
        isCorrect = true;
        optText = optText.replace(/\s*(?:\(\+\)|[*✔✅☑✓💙❤️💚💜🧡💛])+$/, '').trim();
      }

      if (currentOptions.length < 12) {
        if (isCorrect) {
          currentCorrect = currentOptions.length;
        }
        currentOptions.push(optText);
      }
      continue;
    }

    // If we have an active question, but no option marker yet, append to question stem
    if (currentQuestion !== null && currentOptions.length === 0) {
      currentQuestion = currentQuestion ? `${currentQuestion} ${line}` : line;
      continue;
    }

    // If options already started, check if a new unnumbered question (? at end) began
    if (currentQuestion !== null && currentOptions.length >= 2 && /^[A-ZА-ЯЁ"«].*\?$/.test(line)) {
      commitQuestion();
      questionNumber += 1;
      currentQuestion = line;
      continue;
    }

    // If options already started, append to last option (wrapped line)
    if (currentQuestion !== null && currentOptions.length > 0) {
      currentOptions[currentOptions.length - 1] = `${currentOptions[currentOptions.length - 1]} ${line}`;
      continue;
    }

    // Buffer unmarked lines before first option as potential unnumbered question text
    if (currentQuestion === null) {
      pendingLines.push(line);
    }
  }

  commitQuestion();
  return questions;
}

export default { parseAbcFormat };
