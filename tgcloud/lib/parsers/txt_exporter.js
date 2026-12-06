// tgcloud/lib/parsers/txt_exporter.js
// Formats parsed (or answerless) quiz questions into a clean, uniform .txt file.

import { sanitizeQuestionText, sanitizeOptionsList } from './sanitizer.js';

/**
 * Formats an array of questions into clean, uniform ABC .txt format:
 *   1. Question text
 *   A) Option 1
 *   B) Option 2
 *   C) Option 3
 *   D) Option 4
 *
 * No extra headers, footers, or clutter.
 *
 * @param {Array<{questionText: string, options: string[]}>} questions
 * @returns {string}
 */
export function formatQuestionsAsCleanTxt(questions) {
  if (!Array.isArray(questions) || questions.length === 0) return '';

  const blocks = [];
  let num = 1;

  for (const q of questions) {
    if (!q || typeof q.questionText !== 'string') continue;
    const cleanQ = sanitizeQuestionText(q.questionText);
    const cleanOpts = sanitizeOptionsList(Array.isArray(q.options) ? q.options : [])
      .map((opt) => String(opt || '').trim())
      .filter(Boolean);

    if (!cleanQ || cleanOpts.length === 0) continue;

    const lines = [`${num}. ${cleanQ}`];
    for (let i = 0; i < cleanOpts.length; i++) {
      const letter = String.fromCharCode(65 + i);
      lines.push(`${letter}) ${cleanOpts[i]}`);
    }
    blocks.push(lines.join('\n'));
    num++;
  }

  return blocks.join('\n\n') + (blocks.length > 0 ? '\n' : '');
}

export default { formatQuestionsAsCleanTxt };

