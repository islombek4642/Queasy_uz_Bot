// tgcloud/lib/ai/claude_batch.js
// Pure-fetch Anthropic Message Batches API client & helpers (V8 Isolate safe, zero Node-only deps)

import { fetch as sdkFetch } from 'sdk';
import { CONFIG } from '../constants/config.js';
import { sanitizeQuestionText, sanitizeOptionsList } from '../parsers/sanitizer.js';

function getFetch() {
  if (typeof globalThis.fetch === 'function') return globalThis.fetch;
  if (typeof sdkFetch === 'function') return sdkFetch;
  throw new Error('HTTP fetch is not available in this runtime');
}

const ANTHROPIC_BATCHES_URL = 'https://api.anthropic.com/v1/messages/batches';
const ANTHROPIC_VERSION = '2023-06-01';

export const CLAUDE_SYSTEM_PROMPT = `You are a rigorous academic assessment system. Your task is to resolve the correct answers for the provided multiple-choice quiz questions.

For each question:
1. Identify the semantically correct answer option.
2. If the question depends on a specific fact you are not confident about from memory (e.g. an exact law, decree, or resolution date/number), use the web_search tool to verify it before answering.
3. Estimate your confidence score (cf) as a float between 0.00 and 1.00 (e.g., 0.95).
4. Set "s" to true if you used the web_search tool to verify the answer to THIS specific question, false otherwise.

OUTPUT RULES:
- Output strictly pure JSON conforming to the requested schema.
- Do NOT wrap the JSON inside markdown code blocks (e.g., do NOT use \`\`\`json ... \`\`\`).
- Do NOT output any conversational text, pleasantries, preambles, or explanations — this applies even after using web_search; your final message must still contain only the JSON.
- If you cannot determine the answer, set "c" to -1 and "cf" to 0.00.

RESPONSE SCHEMA:
{
  "answers": [
    {
      "id": <int matching question id>,
      "c": <int index of correct option (0-based)>,
      "cf": <float confidence score between 0.0 and 1.0>,
      "s": <bool, true if web_search was used for this question>
    }
  ]
}`;

export const CLAUDE_GENERATE_SYSTEM_PROMPT = `You are a rigorous university examination author. Your task is to create 4 university-exam-grade multiple-choice answer options and identify the correct answer for each provided question.

For each question:
1. Write 4 distinct options ("o") in the exact same language and academic register as the question.
2. Make 1 option unambiguously correct, and make the 3 distractors genuine, domain-authentic academic alternatives (adjacent concepts, related terminology, nearby dates/values, or common student misconceptions) — never trivial, absurd, or obviously eliminable fillers, and never "All of the above" / "None of the above".
3. Ensure strict non-equivalence: no two options may be mathematically or semantically equivalent (e.g., never pair "0.5" with "1/2" or two synonymous phrasings). Match grammatical form, precision, and length across all 4 options.
4. Keep each option concise (under 100 characters when possible, strictly under 150 characters).
5. Vary the position of the correct answer ("c") evenly across 0, 1, 2, and 3 across the batch — do not cluster correct answers on index 0 or 1.
6. If the question depends on a specific fact you are not confident about from memory (e.g. an exact law, decree, date, or clinical/academic standard), use the web_search tool to verify it first.
7. Estimate your confidence score (cf) as a float between 0.00 and 1.00 (e.g., 0.95) and set "s" to true if web_search was used for THIS question.

OUTPUT RULES:
- Output strictly pure JSON conforming to the requested schema.
- Do NOT wrap the JSON inside markdown code blocks.
- Do NOT output any conversational text or explanations — only the JSON.

RESPONSE SCHEMA:
{
  "answers": [
    {
      "id": <int matching question id>,
      "o": ["option 1", "option 2", "option 3", "option 4"],
      "c": <int index 0..3 of correct option>,
      "cf": <float confidence score between 0.0 and 1.0>,
      "s": <bool, true if web_search was used for this question>
    }
  ]
}`;

export const WEB_SEARCH_TOOL = {
  type: 'web_search_20260209',
  name: 'web_search',
  max_uses: 25,
};

export function makeUserPrompt(questionsJson, mode = 'resolve') {
  if (mode === 'generate') {
    return `Generate 4 options and identify the correct answer for each of the following questions:\n\n${questionsJson}\n\nRemember: Output ONLY raw JSON matching the response schema. No code fences. No explanations.`;
  }
  return `Find the correct answers for the following questions:\n\n${questionsJson}\n\nRemember: Output ONLY raw JSON matching the response schema. No code fences. No explanations.`;
}

/**
 * Splits parsed questions into compact { id, q, o } chunks with 1-based global IDs.
 * Never leaks correctOptionId or internal metadata.
 */
export function chunkQuestionsForBatch(questions, chunkSize = CONFIG.AI?.CHUNK_SIZE || 25) {
  if (!Array.isArray(questions) || questions.length === 0) return [];
  const size = Math.max(1, Number(chunkSize) || 25);
  const chunks = [];
  let current = [];

  for (let idx = 0; idx < questions.length; idx++) {
    const item = questions[idx] || {};
    const rawQ = String(item.questionText ?? item.q ?? '');
    const imgMatch = rawQ.match(/<img[^>]*src=["']([^"']+)["'][^>]*>/i);
    const qText = rawQ.replace(/<img[^>]*>/gi, '').trim();
    const rawOpts = Array.isArray(item.options)
      ? item.options
      : Array.isArray(item.o)
        ? item.o
        : [];
    const opts = rawOpts.map((opt) =>
      String(opt && typeof opt === 'object' ? opt.text ?? '' : opt ?? '').trim()
    );
    const imgSrc = item.photoFileId || item.imageUrl || (imgMatch ? imgMatch[1] : null);
    const isDataImg = typeof imgSrc === 'string' && /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(imgSrc.trim());

    current.push({
      id: idx + 1,
      q: qText,
      o: opts,
      ...(isDataImg ? { img: imgSrc.trim() } : {}),
    });

    if (current.length >= size) {
      chunks.push(current);
      current = [];
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

/**
 * Builds Anthropic Message Batches request objects for each chunk.
 */
export function buildBatchRequests(chunks, model = CONFIG.AI?.MODEL || 'claude-opus-5-5', opts = {}) {
  if (!Array.isArray(chunks) || chunks.length === 0) return [];
  const resolvedModel = model || CONFIG.AI?.MODEL || 'claude-opus-5-5';
  const mode = opts?.mode === 'generate' ? 'generate' : 'resolve';
  const systemPrompt = mode === 'generate' ? CLAUDE_GENERATE_SYSTEM_PROMPT : CLAUDE_SYSTEM_PROMPT;
  const maxTokens = mode === 'generate' ? 8000 : 4000;

  return chunks.map((chunk, idx) => {
    const payloadChunk = mode === 'generate'
      ? chunk.map(({ id, q, img }) => ({ id, q, ...(img ? { has_image: true } : {}) }))
      : chunk.map(({ id, q, o, img }) => ({ id, q, o, ...(img ? { has_image: true } : {}) }));
    const questionsJson = JSON.stringify({ questions: payloadChunk });

    const imgItems = chunk.filter((c) => typeof c.img === 'string');
    let userContent;
    if (imgItems.length === 0) {
      userContent = makeUserPrompt(questionsJson, mode);
    } else {
      userContent = [{ type: 'text', text: makeUserPrompt(questionsJson, mode) }];
      for (const item of imgItems) {
        const m = item.img.match(/^data:(image\/(?:png|jpe?g|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
        if (!m) continue;
        const mediaType = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase();
        userContent.push({ type: 'text', text: `Image for question id=${item.id}:` });
        userContent.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: mediaType,
            data: m[2].replace(/\s+/g, ''),
          },
        });
      }
    }

    return {
      custom_id: `chunk-${idx + 1}`,
      params: {
        model: resolvedModel,
        max_tokens: maxTokens,
        system: [
          {
            type: 'text',
            text: systemPrompt,
            cache_control: { type: 'ephemeral' },
          },
        ],
        messages: [
          {
            role: 'user',
            content: userContent,
          },
        ],
        tools: [{ ...WEB_SEARCH_TOOL }],
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium' },
      },
    };
  });
}

function normalizeAnswersPayload(parsed) {
  if (!parsed || !Array.isArray(parsed.answers)) return null;
  const answers = [];
  for (const raw of parsed.answers) {
    if (!raw || typeof raw !== 'object') continue;
    const id = Number.parseInt(raw.id, 10);
    const c = Number.isInteger(raw.c) ? raw.c : Number.parseInt(raw.c, 10);
    if (!Number.isInteger(id) || id < 1 || Number.isNaN(c)) continue;
    const rawCf = Number(raw.cf);
    const cf = Number.isFinite(rawCf) ? Math.max(0, Math.min(1, rawCf)) : 0;
    const item = {
      id,
      c,
      cf,
      s: Boolean(raw.s),
    };
    if (Array.isArray(raw.o)) {
      item.o = raw.o
        .map((opt) => String(opt ?? '').trim())
        .filter(Boolean)
        .slice(0, 6);
    }
    answers.push(item);
  }
  return { answers };
}

/**
 * Extracts a balanced `{ ... }` substring starting at `startBraceIdx`,
 * respecting JSON string literals and backslash escapes.
 */
function extractBalancedJsonObject(text, startBraceIdx) {
  if (startBraceIdx < 0 || startBraceIdx >= text.length || text[startBraceIdx] !== '{') {
    return null;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startBraceIdx; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return text.slice(startBraceIdx, i + 1);
      }
    }
  }

  return null;
}

function collectBalancedAnswersCandidates(source, out) {
  const keyPositions = [];
  let pos = 0;
  while (pos < source.length) {
    const idx = source.indexOf('"answers"', pos);
    if (idx === -1) break;
    keyPositions.push(idx);
    pos = idx + 9;
  }

  // Iterate occurrences of "answers" from last to first
  for (let k = keyPositions.length - 1; k >= 0; k--) {
    let braceSearchFrom = keyPositions[k];
    let tries = 0;
    while (braceSearchFrom >= 0 && tries < 8) {
      const openIdx = source.lastIndexOf('{', braceSearchFrom);
      if (openIdx === -1) break;
      const balanced = extractBalancedJsonObject(source, openIdx);
      if (balanced && balanced.length >= keyPositions[k] - openIdx) {
        out.push(balanced);
      }
      braceSearchFrom = openIdx - 1;
      tries++;
    }
  }
}

/**
 * Parses Claude's JSON answer payload, tolerating ```json fences, LaTeX braces, and web_search chatter.
 */
export function parseClaudeAnswerJson(rawText) {
  if (typeof rawText !== 'string') return { answers: [] };
  const trimmed = rawText.trim();
  if (!trimmed) return { answers: [] };

  const candidates = [];

  // 1. Direct JSON
  candidates.push(trimmed);

  // 2. Markdown code fences from last to first
  const fenceMatches = Array.from(trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi));
  for (let i = fenceMatches.length - 1; i >= 0; i--) {
    const body = (fenceMatches[i][1] || '').trim();
    if (body) {
      candidates.push(body);
      collectBalancedAnswersCandidates(body, candidates);
    }
  }

  // 3. Balanced { ... } objects starting before each "answers" occurrence (last to first)
  collectBalancedAnswersCandidates(trimmed, candidates);

  // 4. Fallback: first { balanced object, then first { to last }
  const firstOpen = trimmed.indexOf('{');
  if (firstOpen !== -1) {
    const firstBalanced = extractBalancedJsonObject(trimmed, firstOpen);
    if (firstBalanced) candidates.push(firstBalanced);
    const lastClose = trimmed.lastIndexOf('}');
    if (lastClose > firstOpen) {
      candidates.push(trimmed.slice(firstOpen, lastClose + 1));
    }
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      const normalized = normalizeAnswersPayload(parsed);
      if (normalized) return normalized;
    } catch {
      // Try next candidate
    }
  }

  return { answers: [] };
}

/**
 * Classifies AI confidence score into TRUSTED / WARNING / MANUAL_REVIEW.
 */
export function classifyConfidence(cf) {
  const score = Number(cf);
  if (!Number.isFinite(score)) return 'MANUAL_REVIEW';
  if (score >= 0.9) return 'TRUSTED';
  if (score >= 0.7) return 'WARNING';
  return 'MANUAL_REVIEW';
}

/**
 * Merges Anthropic Message Batch JSONL output into original questions.
 * Unresolved / errored / out-of-range answers safely fall back to correctOptionId: 0, cf: 0, MANUAL_REVIEW.
 */
export function mergeBatchResults(questions, jsonlText, mode = 'resolve') {
  const safeQuestions = Array.isArray(questions) ? questions : [];
  const answerMap = new Map();

  if (typeof jsonlText === 'string' && jsonlText.trim()) {
    const lines = jsonlText.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }

      const res = entry?.result;
      if (!res || res.type !== 'succeeded') continue;

      const message = res.message;
      if (!message || message.stop_reason === 'refusal') continue;

      const contentBlocks = Array.isArray(message.content) ? message.content : [];
      let lastNonTextIdx = -1;
      for (let i = 0; i < contentBlocks.length; i++) {
        if (!contentBlocks[i] || contentBlocks[i].type !== 'text') {
          lastNonTextIdx = i;
        }
      }

      const textCandidates = [];

      // 1. Trailing contiguous text block(s) after the last non-text block (e.g. after web_search_tool_result)
      const trailingText = contentBlocks
        .slice(lastNonTextIdx + 1)
        .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('\n')
        .trim();
      if (trailingText) textCandidates.push(trailingText);

      // 2. Individual text blocks from last to first
      for (let i = contentBlocks.length - 1; i >= 0; i--) {
        const b = contentBlocks[i];
        if (b && b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
          textCandidates.push(b.text.trim());
        }
      }

      // 3. Fallback: all text blocks joined
      const allText = contentBlocks
        .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('\n')
        .trim();
      if (allText) textCandidates.push(allText);

      let extractedAnswers = [];
      for (const candidateText of textCandidates) {
        const { answers } = parseClaudeAnswerJson(candidateText);
        if (answers.length > 0) {
          extractedAnswers = answers;
          break;
        }
      }

      for (const ans of extractedAnswers) {
        answerMap.set(ans.id, ans);
      }
    }
  }

  const resolvedQuestions = [];
  const flaggedMap = {};
  let trusted = 0;
  let warning = 0;
  let manualReview = 0;

  for (let idx = 0; idx < safeQuestions.length; idx++) {
    const q = safeQuestions[idx] || {};
    const qText = String(q.questionText ?? q.q ?? '');
    let opts = Array.isArray(q.options)
      ? q.options
      : Array.isArray(q.o)
        ? q.o
        : [];
    const ans = answerMap.get(idx + 1);

    let correctOptionId = 0;
    let cf = 0;
    let tier = 'MANUAL_REVIEW';
    let searched = false;

    if (mode === 'generate' && opts.length < 2) {
      if (ans && Array.isArray(ans.o) && ans.o.length >= 2) {
        opts = ans.o.slice(0, 4);
      } else {
        opts = ['Variant A', 'Variant B', 'Variant C', 'Variant D'];
      }
    }

    if (ans && Number.isInteger(ans.c) && ans.c >= 0 && ans.c < opts.length) {
      correctOptionId = ans.c;
      cf = mode === 'generate' && (!Array.isArray(ans.o) || ans.o.length < 2)
        ? 0
        : Math.round(ans.cf * 10000) / 10000;
      tier = classifyConfidence(cf);
      searched = Boolean(ans.s);
    }

    if (tier === 'TRUSTED') trusted++;
    else if (tier === 'WARNING') warning++;
    else manualReview++;

    flaggedMap[idx] = { cf, tier, searched };

    resolvedQuestions.push({
      ...q,
      questionText: qText,
      options: opts,
      correctOptionId,
    });
  }

  return {
    resolvedQuestions,
    meta: {
      trusted,
      warning,
      manualReview,
      flaggedMap,
    },
  };
}

/**
 * Formats resolved questions into clean .txt with '*' marking correctOptionId:
 *   1. Question
 *   *A) Correct option
 *   B) Other option
 */
function normalizeQuestionsForExport(questions) {
  if (!Array.isArray(questions) || questions.length === 0) return [];
  const normalized = [];

  for (const q of questions) {
    if (!q) continue;
    const rawQ = String(q.questionText ?? q.q ?? '');
    const rawOpts = Array.isArray(q.options)
      ? q.options
      : Array.isArray(q.o)
        ? q.o
        : [];
    const cleanQ = sanitizeQuestionText(rawQ);
    const pairedOpts = rawOpts.map((opt, idx) => ({
      text: String(opt && typeof opt === 'object' ? opt.text ?? '' : opt ?? ''),
      isCorrect: idx === q.correctOptionId,
    }));
    const cleanOpts = sanitizeOptionsList(pairedOpts)
      .map((entry) => ({
        text: String(entry.text || '').trim(),
        isCorrect: Boolean(entry.isCorrect),
      }))
      .filter((entry) => Boolean(entry.text));

    if (!cleanQ || cleanOpts.length < 2) continue;

    const survivingCorrectIdx = cleanOpts.findIndex((entry) => entry.isCorrect);
    const correctIdx = survivingCorrectIdx !== -1 ? survivingCorrectIdx : 0;
    normalized.push({ cleanQ, cleanOpts, correctIdx });
  }

  return normalized;
}

export function formatMarkedQuestionsTxt(questions) {
  const normalized = normalizeQuestionsForExport(questions);
  if (normalized.length === 0) return '';

  const blocks = normalized.map(({ cleanQ, cleanOpts, correctIdx }, idx) => {
    const lines = [`${idx + 1}. ${cleanQ}`];
    for (let i = 0; i < cleanOpts.length; i++) {
      const letter = String.fromCharCode(65 + i);
      const prefix = i === correctIdx ? `*${letter})` : `${letter})`;
      lines.push(`${prefix} ${cleanOpts[i].text}`);
    }
    return lines.join('\n');
  });

  return blocks.join('\n\n') + '\n';
}

export function formatMarkedQuestionsLegacyLines(questions) {
  const normalized = normalizeQuestionsForExport(questions);
  if (normalized.length === 0) return [];

  const lines = [];
  normalized.forEach(({ cleanQ, cleanOpts, correctIdx }, idx) => {
    if (idx > 0) lines.push('');
    lines.push(`? ${cleanQ}`);
    for (let i = 0; i < cleanOpts.length; i++) {
      const prefix = i === correctIdx ? '+' : '=';
      lines.push(`${prefix} ${cleanOpts[i].text}`);
    }
  });
  return lines;
}

function buildAnthropicHeaders(apiKey, { jsonBody = false } = {}) {
  if (!apiKey || typeof apiKey !== 'string' || !apiKey.trim()) {
    throw new Error('ANTHROPIC_API_KEY is not configured');
  }
  const headers = {
    'x-api-key': apiKey.trim(),
    'anthropic-version': ANTHROPIC_VERSION,
  };
  if (jsonBody) {
    headers['content-type'] = 'application/json';
  }
  return headers;
}

async function readAnthropicError(res) {
  let detail = res.statusText || 'Unknown error';
  try {
    const text = await res.text();
    if (text) {
      try {
        const parsed = JSON.parse(text);
        detail = parsed?.error?.message || text.slice(0, 300);
      } catch {
        detail = text.slice(0, 300);
      }
    }
  } catch {
    // ignore body read errors
  }
  return `Anthropic Batch API error (${res.status}): ${detail}`;
}

async function fetchAnthropicWithBackoff(url, init) {
  const fn = getFetch();
  const delaysMs = [500, 1500, 3000];
  let res = null;
  let lastErr = null;

  for (let attempt = 0; attempt <= delaysMs.length; attempt++) {
    try {
      res = await fn(url, init);
      const isTransient = res.status === 429 || res.status === 529 || res.status >= 500;
      if (!isTransient || attempt === delaysMs.length) {
        return res;
      }
      const retryHdr = Number(res.headers?.get?.('retry-after') || 0);
      const waitMs = retryHdr > 0 && retryHdr <= 5 ? retryHdr * 1000 : delaysMs[attempt];
      await new Promise((r) => setTimeout(r, waitMs + Math.floor(Math.random() * 120)));
    } catch (err) {
      lastErr = err;
      if (attempt === delaysMs.length) throw err;
      await new Promise((r) => setTimeout(r, delaysMs[attempt] + Math.floor(Math.random() * 120)));
    }
  }
  if (!res) throw lastErr || new Error('Anthropic request failed');
  return res;
}

/**
 * Submits a new Message Batch job to Anthropic.
 */
export async function createAnthropicBatch(apiKey, requests) {
  if (!Array.isArray(requests) || requests.length === 0) {
    throw new Error('Batch requests array cannot be empty');
  }

  const res = await fetchAnthropicWithBackoff(ANTHROPIC_BATCHES_URL, {
    method: 'POST',
    headers: buildAnthropicHeaders(apiKey, { jsonBody: true }),
    body: JSON.stringify({ requests }),
  });

  if (!res.ok) {
    throw new Error(await readAnthropicError(res));
  }

  return await res.json();
}

/**
 * Retrieves current status & metadata of an Anthropic Message Batch job.
 */
export async function retrieveAnthropicBatch(apiKey, batchId) {
  if (!batchId || typeof batchId !== 'string') {
    throw new Error('batchId is required');
  }

  const url = `${ANTHROPIC_BATCHES_URL}/${encodeURIComponent(batchId.trim())}`;
  const res = await fetchAnthropicWithBackoff(url, {
    method: 'GET',
    headers: buildAnthropicHeaders(apiKey),
  });

  if (!res.ok) {
    throw new Error(await readAnthropicError(res));
  }

  return await res.json();
}

/**
 * Fetches raw JSONL results text from Anthropic batch results_url (or batchId).
 */
export async function fetchAnthropicBatchResults(apiKey, resultsUrl) {
  if (!resultsUrl || typeof resultsUrl !== 'string') {
    throw new Error('resultsUrl is required');
  }

  const trimmed = resultsUrl.trim();
  const url = trimmed.startsWith('http')
    ? trimmed
    : `${ANTHROPIC_BATCHES_URL}/${encodeURIComponent(trimmed)}/results`;

  const res = await fetchAnthropicWithBackoff(url, {
    method: 'GET',
    headers: buildAnthropicHeaders(apiKey),
  });

  if (!res.ok) {
    throw new Error(await readAnthropicError(res));
  }

  return await res.text();
}

export default {
  CLAUDE_SYSTEM_PROMPT,
  WEB_SEARCH_TOOL,
  makeUserPrompt,
  chunkQuestionsForBatch,
  buildBatchRequests,
  parseClaudeAnswerJson,
  classifyConfidence,
  mergeBatchResults,
  formatMarkedQuestionsTxt,
  formatMarkedQuestionsLegacyLines,
  createAnthropicBatch,
  retrieveAnthropicBatch,
  fetchAnthropicBatchResults,
};

