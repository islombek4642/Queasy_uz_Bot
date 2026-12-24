// tgcloud/lib/parsers/table_parser.js
// Parser for multi-column DOCX table Q&A format (ported from testyechar TableParser)

const NUM_ONLY_RE = /^\d+\.?\s*$/;
const HEADER_KW_RE = /\b(?:savol|javob|to[\W_]*g[\W_]*ri|muqobil|question|answer|correct|wrong|option|variant)\b|вопрос|ответ|правильн|альтернатив|^[№Nn]$|^T\/r$|^no\.?$/i;

export function detectTableLayout(rows) {
  const dataRows = rows.filter((r) => r.filter((c) => c.trim()).length >= 2 && !isTableHeaderRow(r));
  if (dataRows.length === 0) return 'A';

  let col0NonEmpty = 0;
  let col0NumCount = 0;
  for (const r of dataRows) {
    const c0 = (r[0] || '').trim();
    if (c0) {
      col0NonEmpty++;
      if (NUM_ONLY_RE.test(c0)) col0NumCount++;
    }
  }

  const fillRatio = col0NonEmpty / dataRows.length;
  if (fillRatio < 0.5 || col0NumCount >= Math.min(3, dataRows.length)) {
    return 'B';
  }
  return 'A';
}

export function isTableHeaderRow(cells) {
  const nonEmpty = cells.map((c) => c.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return false;
  let hits = 0;
  for (const c of nonEmpty) {
    if (HEADER_KW_RE.test(c)) hits++;
  }
  return hits >= 2 || (nonEmpty.length >= 2 && HEADER_KW_RE.test(nonEmpty[0]) && nonEmpty[0].length < 30);
}

export function detectStarMarker(rows) {
  for (const r of rows) {
    for (let i = 1; i < r.length; i++) {
      if ((r[i] || '').trim().startsWith('*')) return true;
    }
  }
  return false;
}

export function tableRowsToClassicLines(rows) {
  if (!rows || rows.length === 0) return [];

  // Guard: skip Answer Key grids like "1 | B | 26 | B | 51 | B | 76 | B"
  const nonTrivialRows = rows.filter((r) => r.map((c) => c.trim()).filter(Boolean).length >= 2);
  if (nonTrivialRows.length >= 3) {
    let keyGridRows = 0;
    for (const r of nonTrivialRows) {
      const cells = r.map((c) => c.trim()).filter(Boolean);
      const shortKeyCells = cells.filter((c) => /^(?:\d{1,4}[.)]?|[A-Ea-e])$/.test(c)).length;
      if (shortKeyCells >= Math.max(3, Math.ceil(cells.length * 0.75))) {
        keyGridRows++;
      }
    }
    if (keyGridRows / nonTrivialRows.length >= 0.7) {
      return [];
    }
  }

  const layout = detectTableLayout(rows);
  const useStar = detectStarMarker(rows);
  const lines = [];

  for (const row of rows) {
    const nonEmpty = row.map((c) => c.trim()).filter(Boolean);
    if (nonEmpty.length < 2) continue;
    if (isTableHeaderRow(row)) continue;

    // Skip merged banner rows where all non-empty cells have identical text
    if (new Set(nonEmpty).size === 1 && nonEmpty.length > 1) continue;

    const qCol = layout === 'B' ? 1 : 0;
    const ansStart = layout === 'B' ? 2 : 1;

    const qText = (row[qCol] || '').trim();
    if (!qText) continue;

    const ansCells = row.slice(ansStart).map((c) => c.trim()).filter(Boolean);
    if (ansCells.length < 2) continue;

    lines.push(`? ${qText}`);
    for (let idx = 0; idx < ansCells.length; idx++) {
      let ans = ansCells[idx];
      let isCorrect = false;
      if (useStar) {
        if (ans.startsWith('*')) {
          isCorrect = true;
          ans = ans.slice(1).trim();
        }
      } else if (idx === 0) {
        isCorrect = true;
      }
      lines.push(`${isCorrect ? '+' : '='} ${ans}`);
    }
  }

  return lines;
}

export default { detectTableLayout, isTableHeaderRow, detectStarMarker, tableRowsToClassicLines };

