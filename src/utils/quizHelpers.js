// src/utils/quizHelpers.js
// Utility helpers for client-side question preparation & option shuffling

/**
 * Shuffles question options using Fisher-Yates and returns remapped correctOptionId.
 * Preserves the actual correct answer text while changing its position (A, B, C, D).
 *
 * @param {Array<string>} options - Array of option strings
 * @param {number} correctOptionId - 0-based index of correct option
 * @returns {{ options: Array<string>, correctOptionId: number }}
 */
export function shuffleQuestionOptions(options, correctOptionId = 0) {
  if (!Array.isArray(options) || options.length < 2) {
    return {
      options: Array.isArray(options) ? [...options] : [],
      correctOptionId: 0,
    };
  }

  const safeCorrectId = Number(correctOptionId) >= 0 && Number(correctOptionId) < options.length
    ? Number(correctOptionId)
    : 0;

  const correctText = options[safeCorrectId];
  const indices = options.map((_, i) => i);

  // Fisher-Yates shuffle algorithm
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  const shuffledOptions = indices.map((idx) => options[idx]);
  const newCorrectId = shuffledOptions.indexOf(correctText);

  return {
    options: shuffledOptions,
    correctOptionId: newCorrectId !== -1 ? newCorrectId : 0,
  };
}

/**
 * Fisher-Yates shuffle for any array
 */
export function shuffleArray(array) {
  if (!Array.isArray(array) || array.length < 2) return Array.isArray(array) ? [...array] : [];
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Extracts a displayable image source for WebApp question cards.
 * Skips auto-generated CodeCogs LaTeX URLs because WebApp renders math natively via KaTeX.
 */
export function extractDisplayPhotoSrc(q) {
  if (!q) return null;
  let src = q.photoFileId || q.imageUrl || null;
  if (!src && typeof q.questionText === 'string') {
    const m = q.questionText.match(/<img[^>]*src=["']([^"']+)["'][^>]*>/i);
    if (m) src = m[1];
  }
  if (!src || typeof src !== 'string') return null;
  if (src.includes('latex.codecogs.com')) return null;
  return src;
}

export default { shuffleQuestionOptions, shuffleArray, extractDisplayPhotoSrc };
