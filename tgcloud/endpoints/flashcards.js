// tgcloud/endpoints/flashcards.js
// Self-contained Flashcards (Word Memorization) endpoint strictly scoped to ctx.initData.user.id.
import { EndpointError } from 'sdk';
import { CONFIG } from '../lib/constants/config.js';
import { extractLinesFromDocx } from '../lib/parsers/docx_reader.js';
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
  const clean = String(base64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function parseWordPairs(lines) {
  const cards = [];
  const rawLines = Array.isArray(lines) ? lines : String(lines || '').split(/\r?\n/);

  for (const raw of rawLines) {
    let line = String(raw || '').trim();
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
      const spacedMatch = line.match(/^(.+?)\s+(?:—|–|-|=|\||:)\s+(.+)$/);
      if (spacedMatch) {
        front = spacedMatch[1].trim();
        back = spacedMatch[2].trim();
      } else {
        const tightMatch = line.match(/^(.+?)\s*(?:—|–|=|\||:)\s*(.+)$/);
        if (tightMatch) {
          front = tightMatch[1].trim();
          back = tightMatch[2].trim();
        } else {
          const hyphenMatch = line.match(/^(.+?)\s*-\s*(.+)$/);
          if (hyphenMatch) {
            front = hyphenMatch[1].trim();
            back = hyphenMatch[2].trim();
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

    const bytes = base64ToUint8Array(base64);
    let lines = [];
    if (fileName.endsWith('.docx')) {
      lines = extractLinesFromDocx(bytes);
    } else if (fileName.endsWith('.pdf')) {
      lines = extractLinesFromPdf(bytes, 'UZ');
    } else {
      const text = new TextDecoder('utf-8').decode(bytes);
      lines = text.split(/\r?\n/);
    }

    const cards = parseWordPairs(lines);
    return { success: true, cards, count: cards.length };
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

