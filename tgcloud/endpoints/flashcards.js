// tgcloud/endpoints/flashcards.js
// Self-contained Flashcards (Word Memorization) endpoint strictly scoped to ctx.initData.user.id.
import { EndpointError } from 'sdk';
import { CONFIG } from '../lib/constants/config.js';
import { extractFileFromZip } from '../lib/utils/unzip.js';
import { extractLinesFromPdf } from '../lib/parsers/pdf_reader.js';
import turso from '../lib/turso_client.js';

let _tableEnsured = false;

async function ensureFlashcardsTable() {
  if (_tableEnsured || !CONFIG.TURSO?.ENABLED) return;
  await turso.run(`
    CREATE TABLE IF NOT EXISTS flashcard_decks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      cards_json TEXT NOT NULL,
      mastered_json TEXT NOT NULL DEFAULT '[]',
      flip_default INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `);
  await turso.run(
    'CREATE INDEX IF NOT EXISTS idx_flashcards_user ON flashcard_decks (user_id, updated_at DESC)'
  );
  _tableEnsured = true;
}

function base64ToUint8Array(base64) {
  const raw = String(base64 || '').trim();
  const clean = (raw.startsWith('data:') && raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw)
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .replace(/=+$/, '');

  const lookup = new Int16Array(256).fill(-1);
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < chars.length; i++) {
    lookup[chars.charCodeAt(i)] = i;
  }

  const len = clean.length;
  const outLen = Math.floor((len * 3) / 4);
  const bytes = new Uint8Array(outLen);
  let p = 0;

  for (let i = 0; i < len; i += 4) {
    const c0 = lookup[clean.charCodeAt(i) & 0xff];
    const c1 = i + 1 < len ? lookup[clean.charCodeAt(i + 1) & 0xff] : 0;
    const c2 = i + 2 < len ? lookup[clean.charCodeAt(i + 2) & 0xff] : 0;
    const c3 = i + 3 < len ? lookup[clean.charCodeAt(i + 3) & 0xff] : 0;
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      throw new EndpointError('Invalid base64 payload', { code: 'INVALID_BASE64' });
    }
    bytes[p++] = (c0 << 2) | (c1 >> 4);
    if (i + 2 < len && p < outLen) bytes[p++] = ((c1 & 15) << 4) | (c2 >> 2);
    if (i + 3 < len && p < outLen) bytes[p++] = ((c2 & 3) << 6) | c3;
  }
  return bytes;
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function extractParagraphPlainText(pXml) {
  const xmlWithBreaks = String(pXml || '')
    .replace(/<w:tab(?:\s[^>]*)?\/>/gi, '\t')
    .replace(/<w:br(?:\s[^>]*)?\/>/gi, '\n')
    .replace(/<w:cr(?:\s[^>]*)?\/>/gi, '\n');

  let out = '';
  const tokenRe = /(<w:t(?:\s[^>]*)?>[\s\S]*?<\/w:t>|\t|\n)/gi;
  let m;
  while ((m = tokenRe.exec(xmlWithBreaks)) !== null) {
    const tok = m[1];
    if (tok === '\t' || tok === '\n') {
      out += tok;
    } else {
      const inner = tok.replace(/^<w:t(?:\s[^>]*)?>/i, '').replace(/<\/w:t>$/i, '');
      out += decodeXmlEntities(inner);
    }
  }
  return out;
}

export function extractFlashcardLinesFromDocx(docxBytes) {
  const xml = extractFileFromZip(docxBytes, 'word/document.xml');
  if (!xml) {
    throw new EndpointError('Invalid .docx file', { code: 'INVALID_DOCX' });
  }

  const bodyMatch = /<w:body(?:\s[^>]*)?>([\s\S]*)<\/w:body>/i.exec(xml);
  const bodyXml = bodyMatch ? bodyMatch[1] : xml;

  const lines = [];
  const tokenRegex = /<w:tbl(?:\s[^>]*(?<!\/))?>[\s\S]*?<\/w:tbl>|<w:p(?:\s[^>]*(?<!\/))?>([\s\S]*?)<\/w:p>/g;
  let match;
  while ((match = tokenRegex.exec(bodyXml)) !== null) {
    const full = match[0];
    if (full.startsWith('<w:tbl')) {
      const trRegex = /<w:tr(?:\s[^>]*(?<!\/))?>([\s\S]*?)<\/w:tr>/g;
      let trMatch;
      while ((trMatch = trRegex.exec(full)) !== null) {
        const cells = [];
        const tcRegex = /<w:tc(?:\s[^>]*(?<!\/))?>([\s\S]*?)<\/w:tc>/g;
        let tcMatch;
        while ((tcMatch = tcRegex.exec(trMatch[1])) !== null) {
          const cellParts = [];
          const pRegex = /<w:p(?:\s[^>]*(?<!\/))?>([\s\S]*?)<\/w:p>/g;
          let pm;
          while ((pm = pRegex.exec(tcMatch[1])) !== null) {
            const pt = extractParagraphPlainText(pm[1]).trim();
            if (pt) cellParts.push(pt);
          }
          cells.push(cellParts.join(' ').trim());
        }
        const nonEmpty = cells.filter(Boolean);
        if (nonEmpty.length === 2) {
          lines.push(`${nonEmpty[0]}\t${nonEmpty[1]}`);
        } else if (nonEmpty.length >= 3 && /^\d+[.)]?$/.test(nonEmpty[0])) {
          lines.push(`${nonEmpty[1]}\t${nonEmpty[2]}`);
        } else if (nonEmpty.length >= 3) {
          lines.push(`${nonEmpty[0]}\t${nonEmpty.slice(1).join(' ')}`);
        } else if (nonEmpty.length === 1) {
          for (const sub of nonEmpty[0].split(/\r?\n/)) {
            if (sub.trim()) lines.push(sub.trim());
          }
        }
      }
    } else {
      const pText = extractParagraphPlainText(match[1]);
      for (const sub of pText.split(/\r?\n/)) {
        if (sub.trim()) lines.push(sub.trim());
      }
    }
  }

  return lines;
}

export function parseWordPairs(lines) {
  const cards = [];
  const rawLines = Array.isArray(lines) ? lines : String(lines || '').split(/\r?\n/);

  for (const raw of rawLines) {
    let line = String(raw || '').replace(/\u00A0/g, ' ').trim();
    if (!line) continue;

    // Strip optional numbering like "1.", "1)", "1 -", "• ", "- "
    line = line.replace(/^\s*(?:\d+\s*[.):\-–—]\s*|[•●▪◦*]\s+|-\s+)/, '').trim();
    if (!line) continue;

    let front = '';
    let back = '';

    // 1. Prefer tab or spaced separators so hyphenated words like "e-mail - pochta" stay intact
    const tabIdx = line.indexOf('\t');
    if (tabIdx > 0) {
      front = line.slice(0, tabIdx).trim();
      back = line.slice(tabIdx + 1).trim();
    } else {
      const spacedMatch = line.match(/^(.+?)\s+(?:—|–|-|=|\||:|→|->|=>)\s+(.+)$/);
      if (spacedMatch) {
        front = spacedMatch[1].trim();
        back = spacedMatch[2].trim();
      } else {
        const tightMatch = line.match(/^(.+?)\s*(?:—|–|=|\||:|→|->|=>)\s*(.+)$/);
        if (tightMatch) {
          front = tightMatch[1].trim();
          back = tightMatch[2].trim();
        } else {
          const hyphenMatch = line.match(/^(.+?)\s*-\s*(.+)$/);
          if (hyphenMatch) {
            front = hyphenMatch[1].trim();
            back = hyphenMatch[2].trim();
          } else {
            const multiSpaceMatch = line.match(/^(.+?)\s{2,}(.+)$/);
            if (multiSpaceMatch) {
              front = multiSpaceMatch[1].trim();
              back = multiSpaceMatch[2].trim();
            }
          }
        }
      }
    }

    if (front && back) {
      cards.push({
        id: cards.length + 1,
        front: front.slice(0, 240),
        back: back.slice(0, 240),
      });
    }
  }

  return cards;
}

export default async function (input, ctx) {
  const userId = ctx?.initData?.user?.id ? Number(ctx.initData.user.id) : 0;
  if (!userId) {
    throw new EndpointError('Unauthorized', { code: 'UNAUTHORIZED' });
  }

  const action = String(input?.action || 'list').trim();

  if (action === 'parse_text') {
    const cards = parseWordPairs(String(input?.text || ''));
    return { success: true, cards, count: cards.length };
  }

  if (action === 'parse_file') {
    const fileName = String(input?.fileName || '').toLowerCase();
    const base64 = input?.base64;
    if (!base64) {
      throw new EndpointError('Missing file content', { code: 'MISSING_FILE' });
    }

    try {
      const bytes = base64ToUint8Array(base64);
      let lines = [];
      if (fileName.endsWith('.docx')) {
        lines = extractFlashcardLinesFromDocx(bytes);
      } else if (fileName.endsWith('.pdf')) {
        lines = extractLinesFromPdf(bytes, 'UZ');
      } else {
        const text = new TextDecoder('utf-8').decode(bytes);
        lines = text.split(/\r?\n/);
      }

      const cards = parseWordPairs(lines);
      return { success: true, cards, count: cards.length };
    } catch (err) {
      if (err instanceof EndpointError) throw err;
      throw new EndpointError(err?.message || 'Failed to parse file', { code: 'PARSE_ERROR' });
    }
  }

  await ensureFlashcardsTable();

  if (action === 'list') {
    const rows = await turso.all(
      'SELECT id, title, cards_json as cardsJson, mastered_json as masteredJson, flip_default as flipDefault, created_at as createdAt, updated_at as updatedAt FROM flashcard_decks WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100',
      [userId]
    );
    const decks = (rows || []).map((r) => {
      let cards = [];
      let mastered = [];
      try { cards = JSON.parse(r.cardsJson || '[]'); } catch {}
      try { mastered = JSON.parse(r.masteredJson || '[]'); } catch {}
      return {
        id: Number(r.id),
        title: r.title,
        totalCards: Array.isArray(cards) ? cards.length : 0,
        masteredCount: Array.isArray(mastered) ? mastered.length : 0,
        flipDefault: Boolean(Number(r.flipDefault)),
        createdAt: Number(r.createdAt || 0),
        updatedAt: Number(r.updatedAt || 0),
      };
    });
    return { success: true, decks };
  }

  if (action === 'get') {
    const deckId = Number(input?.deckId || 0);
    if (!deckId) throw new EndpointError('Invalid deckId', { code: 'INVALID_ID' });

    const row = await turso.get(
      'SELECT id, title, cards_json as cardsJson, mastered_json as masteredJson, flip_default as flipDefault FROM flashcard_decks WHERE id = ? AND user_id = ?',
      [deckId, userId]
    );
    if (!row) throw new EndpointError('Deck not found', { code: 'NOT_FOUND' });

    let cards = [];
    let masteredIds = [];
    try { cards = JSON.parse(row.cardsJson || '[]'); } catch {}
    try { masteredIds = JSON.parse(row.masteredJson || '[]'); } catch {}

    return {
      success: true,
      deck: {
        id: Number(row.id),
        title: row.title,
        cards: Array.isArray(cards) ? cards : [],
        masteredIds: Array.isArray(masteredIds) ? masteredIds : [],
        flipDefault: Boolean(Number(row.flipDefault)),
      },
    };
  }

  if (action === 'save') {
    const title = String(input?.title || '').trim().slice(0, 120);
    const rawCards = Array.isArray(input?.cards) ? input.cards : [];
    const flipDefault = input?.flipDefault ? 1 : 0;

    if (!title) throw new EndpointError('Title is required', { code: 'MISSING_TITLE' });

    const cleanCards = rawCards
      .map((c, idx) => ({
        id: idx + 1,
        front: String(c?.front || '').trim().slice(0, 240),
        back: String(c?.back || '').trim().slice(0, 240),
      }))
      .filter((c) => c.front && c.back)
      .slice(0, 2000);

    if (cleanCards.length === 0) {
      throw new EndpointError('At least 1 valid card is required', { code: 'EMPTY_CARDS' });
    }

    const res = await turso.get(
      'INSERT INTO flashcard_decks (user_id, title, cards_json, mastered_json, flip_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, unixepoch(), unixepoch()) RETURNING id',
      [userId, title, JSON.stringify(cleanCards), '[]', flipDefault]
    );
    const deckId = Number(res?.id || 0);
    return {
      success: true,
      deck: {
        id: deckId,
        title,
        totalCards: cleanCards.length,
        masteredCount: 0,
        flipDefault: Boolean(flipDefault),
      },
    };
  }

  if (action === 'progress') {
    const deckId = Number(input?.deckId || 0);
    const masteredIds = Array.isArray(input?.masteredIds)
      ? Array.from(new Set(input.masteredIds.map((x) => Number(x)).filter((x) => x > 0)))
      : [];
    const flipDefault = input?.flipDefault !== undefined ? (input.flipDefault ? 1 : 0) : null;

    if (!deckId) throw new EndpointError('Invalid deckId', { code: 'INVALID_ID' });

    if (flipDefault !== null) {
      await turso.run(
        'UPDATE flashcard_decks SET mastered_json = ?, flip_default = ?, updated_at = unixepoch() WHERE id = ? AND user_id = ?',
        [JSON.stringify(masteredIds), flipDefault, deckId, userId]
      );
    } else {
      await turso.run(
        'UPDATE flashcard_decks SET mastered_json = ?, updated_at = unixepoch() WHERE id = ? AND user_id = ?',
        [JSON.stringify(masteredIds), deckId, userId]
      );
    }
    return { success: true, masteredCount: masteredIds.length };
  }

  if (action === 'delete') {
    const deckId = Number(input?.deckId || 0);
    if (!deckId) throw new EndpointError('Invalid deckId', { code: 'INVALID_ID' });

    await turso.run('DELETE FROM flashcard_decks WHERE id = ? AND user_id = ?', [deckId, userId]);
    return { success: true };
  }

  throw new EndpointError('Unknown action', { code: 'INVALID_ACTION' });
}

