// tgcloud/lib/parsers/legacy_parser.js
// Legacy format parser (?Question, +Correct answer, =Wrong answer)

import { hasMathFormula } from './math_engine.js';

const TRAILING_CORRECT_RE = /\s*(?:\(\+\)|[✔✅☑✓💙❤️💚💜🧡💛])+$/;

function stripTrailingCorrectMarker(text) {
  if (TRAILING_CORRECT_RE.test(text)) {
    return { text: text.replace(TRAILING_CORRECT_RE, '').trim(), isCorrect: true };
  }
  return { text: text.trim(), isCorrect: false };
}
/**
 * Checks if an option is a mathematical equation or formula (e.g. "x = 5", "f(x) = 2", "a = b + c")
 */
function isMathEquationOption(text) {
  if (!text || typeof text !== 'string') return false;
  if (hasMathFormula(text)) return true;
  // Match variable assignment equations like "x = 5", "y = -2", "f(x) = 3", "a = b + c", "S = vt"
  if (/^\s*[a-zA-Zα-ωΑ-Ω](?:\([a-zA-Z0-9]+\))?\s*=\s*.+/i.test(text)) return true;
  return false;
}

export function parseLegacyFormat(lines) {
  const questions = [];
  let currentQuestion = null;
  let currentOptions = [];
  let currentCorrect = -1;
  let pendingHyphenJoin = false;

  const eqOptCount = lines.filter((l) => /^\s*=/.test(l)).length;
  const plusOptCount = lines.filter((l) => /^\s*\+/.test(l)).length;
  const dashOptCount = lines.filter((l) => /^\s*-\s*\S/.test(l)).length;
  const allowDashAsOption = eqOptCount === 0 || dashOptCount > eqOptCount;
  const hasQuestionMarks = lines.filter((l) => /^\s*\?+/.test(l)).length >= 5;
  const isRarePlusInEqFile = hasQuestionMarks && eqOptCount >= 12 && plusOptCount * 4 < eqOptCount;

  function commit() {
    if (currentQuestion && currentQuestion.trim() && currentOptions.length >= 1) {
      // Auto-repair inline options (e.g. "+Can =couldnt =be able to" or "=faylasuflar =boylar")
      // Math guard: NEVER split options if question or option contains a mathematical formula or equation
      const isMath = hasMathFormula(currentQuestion) || currentOptions.some(isMathEquationOption);
      if (!isMath && currentOptions.length < 4 && currentOptions.some((o) => o.includes('='))) {
        const expanded = [];
        let newCorrect = currentCorrect;
        for (let i = 0; i < currentOptions.length; i++) {
          const opt = currentOptions[i];
          if (opt.includes('=') && !isMathEquationOption(opt)) {
            const parts = opt.split(/\s*=\s*/).map((p) => p.trim()).filter(Boolean);
            if (parts.length > 1) {
              if (i === currentCorrect) newCorrect = expanded.length;
              expanded.push(...parts);
              continue;
            }
          }
          if (i === currentCorrect) newCorrect = expanded.length;
          expanded.push(opt.trim());
        }
        // Strict guard: only accept if it expands cleanly to exactly 4 standard options!
        if (expanded.length === 4) {
          currentOptions = expanded;
          currentCorrect = newCorrect;
        }
      }
      if (!isMath && allowDashAsOption && currentOptions.length < 4 && currentOptions.some((o) => /\s+\.?-\S/.test(o))) {
        const expanded = [];
        let newCorrect = currentCorrect;
        for (let i = 0; i < currentOptions.length; i++) {
          const opt = currentOptions[i];
          if (/\s+\.?-\S/.test(opt)) {
            const parts = opt.split(/\s+\.?-(?=\S)/).map((p) => p.trim()).filter(Boolean);
            if (parts.length > 1) {
              for (let pIdx = 0; pIdx < parts.length; pIdx++) {
                const { text: cleanPart, isCorrect: partCorrect } = stripTrailingCorrectMarker(parts[pIdx]);
                if (partCorrect || (i === currentCorrect && pIdx === 0)) {
                  newCorrect = expanded.length;
                }
                expanded.push(cleanPart);
              }
              continue;
            }
          }
          if (i === currentCorrect) newCorrect = expanded.length;
          expanded.push(opt.trim());
        }
        if (expanded.length === 4) {
          currentOptions = expanded;
          currentCorrect = newCorrect;
        }
      }

      if (currentOptions.length >= 2) {
        let photoFileId = null;
        const imgMatch = currentQuestion.match(/<img[^>]*src=["']([^"']+)["'][^>]*>/i);
        if (imgMatch) {
          photoFileId = imgMatch[1];
        } else {
          // If question has no image, check if an option contains an accidental question illustration
          const optsWithImg = currentOptions
            .map((o, idx) => ({ idx, match: typeof o === 'string' ? o.match(/<img[^>]*src=["']([^"']+)["'][^>]*>/i) : null }))
            .filter((x) => x.match);
          if (optsWithImg.length === 1) {
            photoFileId = optsWithImg[0].match[1];
            currentOptions[optsWithImg[0].idx] = currentOptions[optsWithImg[0].idx].replace(/<img[^>]*>/gi, '').trim();
          }
        }
        questions.push({
          questionText: currentQuestion.trim(),
          options: currentOptions,
          correctOptionId: currentCorrect,
          photoFileId: photoFileId,
        });
      }
    }
    currentQuestion = null;
    currentOptions = [];
    currentCorrect = -1;
    pendingHyphenJoin = false;
  }

  let pendingImage = '';

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Detect standalone img lines (do NOT intercept lines that start with ?, +, =, -, or 1.)
    if ((trimmed.startsWith('<img') || trimmed.includes('<img')) && !/^[?+=-]|^\d{1,4}[.)]\s/.test(trimmed)) {
      if (currentQuestion !== null && currentOptions.length === 0) {
        currentQuestion += ` ${trimmed}`;
        continue;
      } else {
        if (currentOptions.length > 0) commit();
        pendingImage += (pendingImage ? ' ' : '') + trimmed;
        continue;
      }
    }

    if (/^\?+/.test(trimmed)) {
      const qText = trimmed.replace(/^\?+/, '').trim();
      // Inline single-line legacy format: ?Question=Opt1#=CorrectOpt=Opt3=Opt4 (or =+ / =#)
      const hasExplicitInlineMarker = /#=|=#|=\+/.test(qText);
      if (qText.length > 0 && (!hasMathFormula(qText) || hasExplicitInlineMarker)) {
        const inlineMatches = [...qText.matchAll(/(?:#=|=\+|=#|=)/g)];
        const minInline = hasExplicitInlineMarker ? 2 : 4;
        if (inlineMatches.length >= minInline && inlineMatches.length <= 12 && (hasExplicitInlineMarker || !qText.trim().endsWith('?'))) {
          const inlineQ = qText.slice(0, inlineMatches[0].index).trim();
          const inlineOpts = [];
          let inlineCorrect = -1;
          for (let i = 0; i < inlineMatches.length; i++) {
            const delim = inlineMatches[i][0];
            const start = inlineMatches[i].index + delim.length;
            const end = i + 1 < inlineMatches.length ? inlineMatches[i + 1].index : qText.length;
            const { text: cleanOpt, isCorrect: hasTrailing } = stripTrailingCorrectMarker(qText.slice(start, end));
            if (delim === '#=' || delim === '=+' || delim === '=#' || hasTrailing) {
              inlineCorrect = inlineOpts.length;
            }
            inlineOpts.push(cleanOpt);
          }
          if (inlineQ && inlineOpts.every(Boolean) && !inlineOpts.some(isMathEquationOption)) {
            if (currentOptions.length > 0) commit();
            currentQuestion = (pendingImage ? `${pendingImage} ` : '') + inlineQ;
            pendingImage = '';
            currentOptions = inlineOpts;
            currentCorrect = inlineCorrect;
            if (inlineCorrect >= 0 || inlineOpts.length >= 4) {
              commit();
            }
            continue;
          }
        }
      }
      if (currentOptions.length > 0) {
        commit();
        currentQuestion = (pendingImage ? `${pendingImage} ` : '') + qText;
        pendingImage = '';
      } else if (qText.length > 0) {
        if (currentQuestion === null) {
          currentQuestion = (pendingImage ? `${pendingImage} ` : '') + qText;
          pendingImage = '';
        } else if (currentQuestion.includes('?') && qText.endsWith('?')) {
          currentQuestion = (pendingImage ? `${pendingImage} ` : '') + qText;
          pendingImage = '';
        } else {
          if (!currentQuestion) currentQuestion = qText;
          else currentQuestion += ` ${qText}`;
        }
      } else {
        if (currentQuestion === null) {
          currentQuestion = pendingImage ? `${pendingImage}` : '';
          pendingImage = '';
        } else {
          if (!currentQuestion.endsWith('?')) currentQuestion += '?';
        }
      }
    } else if (/^\d{1,4}[.)]\s+\S/.test(trimmed) && (currentQuestion === null || currentOptions.length >= 2)) {
      if (currentOptions.length > 0) commit();
      currentQuestion = (pendingImage ? `${pendingImage} ` : '') + trimmed.replace(/^\d{1,4}[.)]\s*/, '').trim();
      pendingImage = '';
    } else if (/^[A-ZА-ЯЁ"«].*[?:]$/.test(trimmed) && !/^[a-lA-Lа-яА-ЯёЁ][.)]\s/.test(trimmed) && (currentQuestion === null || (currentOptions.length >= 2 && currentCorrect >= 0))) {
      if (currentOptions.length > 0) commit();
      currentQuestion = (pendingImage ? `${pendingImage} ` : '') + trimmed;
      pendingImage = '';
    } else if (/^(?:[+✔✅☑✓]|#=)/.test(trimmed)) {
      if (currentQuestion !== null) {
        if (
          trimmed.startsWith('+') &&
          isRarePlusInEqFile &&
          currentOptions.length === 0 &&
          !/[?.:]$/.test(currentQuestion.trim()) &&
          (((currentQuestion.match(/\(/g) || []).length > (currentQuestion.match(/\)/g) || []).length) ||
            /^\+\s*[\da-zA-Z(]/.test(trimmed))
        ) {
          currentQuestion += ` ${trimmed}`;
          continue;
        }
        const prevOpt = currentOptions.length > 0 ? currentOptions[currentOptions.length - 1] : '';
        const openParens = (prevOpt.match(/\(/g) || []).length - (prevOpt.match(/\)/g) || []).length;
        const isMathContinuation =
          trimmed.startsWith('+') &&
          isRarePlusInEqFile &&
          currentOptions.length >= 1 &&
          (currentOptions.length >= 4 ||
            openParens > 0 ||
            /^\+(?:\.\.\.|[^\s])/.test(trimmed) ||
            /^\+\s+\.\.\./.test(trimmed) ||
            /[+\-*/=∙]$/.test(prevOpt));
        if (isMathContinuation) {
          // Wrapped '+' continuation inside an '=' math/text option
          const joiner = /^\+[^\s]/.test(trimmed) && !/[+\-*/=∙]$/.test(prevOpt) ? '' : ' ';
          currentOptions[currentOptions.length - 1] += `${joiner}${trimmed}`;
          continue;
        }
        if (!hasQuestionMarks && currentOptions.length >= 4 && currentCorrect >= 0) {
          const lastOpt = currentOptions[currentOptions.length - 1] || '';
          const gluedM = lastOpt.match(/^(.+?)\s+([A-ZА-ЯЁ"«\u201c][^A-ZА-ЯЁ]*?(?:\s+\S+){2,})$/)
            || lastOpt.match(/^((?:.*?\d|.+?[a-zа-яёʻʼ.)"'%;:,A-Z]))\s+((?:[A-ZА-ЯЁ"«\u201c]|['"][A-Za-z]|\d+[-a-zA-Z])\S*(?:\s+\S+){2,})$/);
          if (gluedM && gluedM[1].trim().length >= 1 && gluedM[2].trim().length >= 12) {
            currentOptions[currentOptions.length - 1] = gluedM[1].trim();
            commit();
            currentQuestion = gluedM[2].trim();
          } else {
            commit();
            currentQuestion = 'Savol';
          }
        } else if (!hasQuestionMarks && currentCorrect >= 0 && currentOptions.length >= 2) {
          // A second '+' appeared: previous question has finished and a new question started
          commit();
          currentQuestion = 'Savol';
        }
        const sliceLen = trimmed.startsWith('#=') ? 2 : 1;
        const optBody = stripTrailingCorrectMarker(trimmed.slice(sliceLen)).text;
        currentOptions.push(optBody);
        if (currentCorrect < 0) currentCorrect = currentOptions.length - 1;
      }
    } else if (trimmed.startsWith('=') || (allowDashAsOption && /^-\s*\S/.test(trimmed))) {
      pendingHyphenJoin = false;
      if (currentQuestion !== null) {
        if (
          trimmed.startsWith('=') &&
          hasQuestionMarks &&
          currentOptions.length === 0 &&
          !/[?.:]$/.test(currentQuestion.trim()) &&
          (/\?\s*$/.test(trimmed) || /\b(?:toping|aniqlang)\.?$/i.test(trimmed))
        ) {
          currentQuestion += ` ${trimmed}`;
          continue;
        }
        if (!hasQuestionMarks && currentOptions.length >= 4 && currentCorrect >= 0) {
          const lastOpt = currentOptions[currentOptions.length - 1] || '';
          const gluedM = lastOpt.match(/^((?:.*?\d|.+?[a-zа-яёʻʼ.)"'%;:,A-Z]))\s+((?:[A-ZА-ЯЁ"«\u201c]|['"][A-Za-z]|\d+[-a-zA-Z])\S*(?:\s+\S+){2,})$/);
          if (gluedM && gluedM[1].trim().length >= 1 && gluedM[2].trim().length >= 12) {
            currentOptions[currentOptions.length - 1] = gluedM[1].trim();
            commit();
            currentQuestion = gluedM[2].trim();
          }
        }
        if (currentOptions.length < 12) {
          const { text: optText, isCorrect: hasTrailingMarker } = stripTrailingCorrectMarker(trimmed.slice(1));
          currentOptions.push(optText);
          if (hasTrailingMarker) {
            currentCorrect = currentOptions.length - 1;
          }
        }
      }
    } else if (currentQuestion !== null && currentOptions.length === 0 && TRAILING_CORRECT_RE.test(trimmed)) {
      const { text: optText } = stripTrailingCorrectMarker(trimmed);
      if (optText) {
        currentOptions.push(optText);
        currentCorrect = 0;
      }
    } else if (currentOptions.length > 0) {
      if (/^\?+/.test(trimmed)) {
        pendingHyphenJoin = false;
        commit();
        currentQuestion = trimmed.replace(/^\?+/, '').trim();
      } else if (trimmed === '-') {
        currentOptions[currentOptions.length - 1] += '-';
        pendingHyphenJoin = true;
      } else if (pendingHyphenJoin) {
        currentOptions[currentOptions.length - 1] += trimmed;
        pendingHyphenJoin = false;
      } else if (/^-\s+\S/.test(trimmed)) {
        currentOptions[currentOptions.length - 1] += `-${trimmed.slice(1).trim()}`;
      } else {
        currentOptions[currentOptions.length - 1] += ` ${trimmed}`;
      }
    } else if (currentQuestion !== null) {
      if (trimmed === '-') {
        currentQuestion += '-';
        pendingHyphenJoin = true;
      } else if (pendingHyphenJoin) {
        currentQuestion += trimmed;
        pendingHyphenJoin = false;
      } else if (/^-\s+\S/.test(trimmed)) {
        currentQuestion += `-${trimmed.slice(1).trim()}`;
      } else {
        currentQuestion += (currentQuestion ? ' ' : '') + trimmed;
      }
    }
  }

  commit();
  return questions;
}

export default { parseLegacyFormat };
