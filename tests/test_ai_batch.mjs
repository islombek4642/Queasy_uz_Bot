import assert from 'node:assert/strict';
import sdkDefault, { db } from 'sdk';
import turso from '../tgcloud/lib/turso_client.js';
import {
  CLAUDE_SYSTEM_PROMPT,
  chunkQuestionsForBatch,
  buildBatchRequests,
  parseClaudeAnswerJson,
  classifyConfidence,
  mergeBatchResults,
  formatMarkedQuestionsTxt,
  createAnthropicBatch,
  retrieveAnthropicBatch,
  fetchAnthropicBatchResults,
} from '../tgcloud/lib/ai/claude_batch.js';
import {
  STALE_LOCK_SECONDS,
  ensureTursoAiBatchTable,
  resetAiBatchTableInitState,
  createBatchDraft,
  listBatchJobs,
  getBatchJob,
  startBatchJob,
  syncBatchJob,
  exportBatchMarkedTxt,
} from '../tgcloud/lib/services/ai_batch_service.js';
import { parseQuizInput } from '../tgcloud/lib/parsers/parser_engine.js';
import { CONFIG } from '../tgcloud/lib/constants/config.js';
import { getMessage } from '../tgcloud/lib/constants/messages.js';
import aiBatchEndpoint from '../tgcloud/endpoints/ai_batch.js';

// 0. Config check
assert.equal(CONFIG.AI.MODEL, 'claude-opus-5-5');
assert.equal(CONFIG.AI.CHUNK_SIZE, 25);
assert.equal(typeof CONFIG.AI.ANTHROPIC_API_KEY, 'string');

// 1. chunkQuestionsForBatch: 52 questions -> [25, 25, 2], 1-based id, { id, q, o }, no correctOptionId leaked
const sample52 = Array.from({ length: 52 }, (_, idx) => ({
  questionText: `Question ${idx + 1}?`,
  options: [`Opt A${idx + 1}`, `Opt B${idx + 1}`, `Opt C${idx + 1}`, `Opt D${idx + 1}`],
  correctOptionId: 2,
  explanation: 'secret explanation',
}));

const chunks = chunkQuestionsForBatch(sample52, 25);
assert.equal(chunks.length, 3);
assert.deepEqual(
  chunks.map((c) => c.length),
  [25, 25, 2]
);
assert.deepEqual(chunks[0][0], {
  id: 1,
  q: 'Question 1?',
  o: ['Opt A1', 'Opt B1', 'Opt C1', 'Opt D1'],
});
assert.deepEqual(chunks[1][0], {
  id: 26,
  q: 'Question 26?',
  o: ['Opt A26', 'Opt B26', 'Opt C26', 'Opt D26'],
});
assert.deepEqual(chunks[2][1], {
  id: 52,
  q: 'Question 52?',
  o: ['Opt A52', 'Opt B52', 'Opt C52', 'Opt D52'],
});
for (const chunk of chunks) {
  for (const item of chunk) {
    assert.deepEqual(Object.keys(item).sort(), ['id', 'o', 'q']);
    assert.equal('correctOptionId' in item, false);
  }
}

// 2. buildBatchRequests: exact Anthropic Message Batches structure
const batchRequests = buildBatchRequests(chunks, 'claude-opus-5-5');
assert.equal(batchRequests.length, 3);
assert.equal(batchRequests[0].custom_id, 'chunk-1');
assert.equal(batchRequests[1].custom_id, 'chunk-2');
assert.equal(batchRequests[2].custom_id, 'chunk-3');

const req0Params = batchRequests[0].params;
assert.equal(req0Params.model, 'claude-opus-5-5');
assert.equal(req0Params.max_tokens, 4000);
assert.ok(Array.isArray(req0Params.system));
assert.equal(req0Params.system.length, 1);
assert.equal(req0Params.system[0].type, 'text');
assert.equal(req0Params.system[0].text, CLAUDE_SYSTEM_PROMPT);
assert.deepEqual(req0Params.system[0].cache_control, { type: 'ephemeral' });
assert.deepEqual(req0Params.tools, [
  { type: 'web_search_20260209', name: 'web_search', max_uses: 25 },
]);
assert.deepEqual(req0Params.thinking, { type: 'adaptive' });
assert.deepEqual(req0Params.output_config, { effort: 'medium' });
assert.equal(req0Params.messages.length, 1);
assert.equal(req0Params.messages[0].role, 'user');
assert.ok(req0Params.messages[0].content.includes('"Question 1?"'));

// 3. parseClaudeAnswerJson: raw JSON, ```json fences, and leading/trailing chatter after web_search
const parsedRaw = parseClaudeAnswerJson(
  '{"answers":[{"id":1,"c":2,"cf":0.95,"s":false},{"id":2,"c":0,"cf":0.81,"s":true}]}'
);
assert.equal(parsedRaw.answers.length, 2);
assert.deepEqual(parsedRaw.answers[0], { id: 1, c: 2, cf: 0.95, s: false });
assert.deepEqual(parsedRaw.answers[1], { id: 2, c: 0, cf: 0.81, s: true });

const parsedFenced = parseClaudeAnswerJson(
  '```json\n{\n  "answers": [\n    { "id": 3, "c": 1, "cf": 0.65, "s": false }\n  ]\n}\n```'
);
assert.deepEqual(parsedFenced.answers, [{ id: 3, c: 1, cf: 0.65, s: false }]);

const parsedChatter = parseClaudeAnswerJson(
  'I verified the decree date via web search. Here is the final JSON result:\n' +
    '{"answers":[{"id":4,"c":3,"cf":0.98,"s":true}]}\n' +
    'Let me know if anything else is needed.'
);
assert.deepEqual(parsedChatter.answers, [{ id: 4, c: 3, cf: 0.98, s: true }]);

// Chatter with LaTeX braces, earlier "answers" mention, multiple fences, and trailing {verified} braces
const parsedLatexAndTrailingBraces = parseClaudeAnswerJson(
  'Checking $\\frac{1}{2}$ for "answers"...\n' +
    '{"answers":[{"id":1,"c":2,"cf":0.95,"s":true}]}\n' +
    'Note: {verified}'
);
assert.deepEqual(parsedLatexAndTrailingBraces.answers, [
  { id: 1, c: 2, cf: 0.95, s: true },
]);

const parsedMultiFence = parseClaudeAnswerJson(
  '```text\nDraft notes about "answers" {not json}\n```\n' +
    '```json\n{"answers":[{"id":7,"c":1,"cf":0.91,"s":false}]}\n```\n' +
    'Summary {done}'
);
assert.deepEqual(parsedMultiFence.answers, [{ id: 7, c: 1, cf: 0.91, s: false }]);

const parsedGarbage = parseClaudeAnswerJson('completely invalid non-json text {{{');
assert.deepEqual(parsedGarbage.answers, []);

// 4. classifyConfidence: TRUSTED (>= 0.90), WARNING (0.70..0.89), MANUAL_REVIEW (< 0.70)
assert.equal(classifyConfidence(0.95), 'TRUSTED');
assert.equal(classifyConfidence(0.90), 'TRUSTED');
assert.equal(classifyConfidence(0.899), 'WARNING');
assert.equal(classifyConfidence(0.70), 'WARNING');
assert.equal(classifyConfidence(0.699), 'MANUAL_REVIEW');
assert.equal(classifyConfidence(0), 'MANUAL_REVIEW');
assert.equal(classifyConfidence(NaN), 'MANUAL_REVIEW');

// 5. mergeBatchResults: multi-line JSONL with thinking/web_search blocks, errored chunks, c: -1, out-of-range c
const mergeSampleQuestions = [
  { questionText: 'Q1?', options: ['A1', 'B1', 'C1', 'D1'] },
  { questionText: 'Q2?', options: ['A2', 'B2', 'C2', 'D2'] },
  { questionText: 'Q3?', options: ['A3', 'B3', 'C3', 'D3'] },
  { questionText: 'Q4?', options: ['A4', 'B4', 'C4', 'D4'] },
  { questionText: 'Q5?', options: ['A5', 'B5', 'C5', 'D5'] },
  { questionText: 'Q6?', options: ['A6', 'B6', 'C6', 'D6'] },
];

const jsonlLines = [
  JSON.stringify({
    custom_id: 'chunk-1',
    result: {
      type: 'succeeded',
      message: {
        stop_reason: 'end_turn',
        content: [
          { type: 'thinking', thinking: 'Checking Q1-Q4...' },
          { type: 'server_tool_use', name: 'web_search', id: 'srvtoolu_1', input: { query: 'Q2 fact' } },
          {
            type: 'text',
            text:
              '```json\n' +
              JSON.stringify({
                answers: [
                  { id: 1, c: 2, cf: 0.96, s: false }, // TRUSTED
                  { id: 2, c: 1, cf: 0.82, s: true },  // WARNING
                  { id: 3, c: -1, cf: 0.0, s: false }, // Unresolved -> fallback 0, cf 0, MANUAL_REVIEW
                  { id: 4, c: 9, cf: 0.99, s: false }, // Out-of-range -> fallback 0, cf 0, MANUAL_REVIEW
                ],
              }) +
              '\n```',
          },
        ],
      },
    },
  }),
  JSON.stringify({
    custom_id: 'chunk-2',
    result: {
      type: 'errored',
      error: { type: 'api_error', message: 'Internal server error' },
    },
  }),
  JSON.stringify({
    custom_id: 'chunk-3',
    result: {
      type: 'succeeded',
      message: {
        stop_reason: 'end_turn',
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              answers: [{ id: 6, c: 3, cf: 0.55, s: false }], // Valid answer but low cf -> MANUAL_REVIEW
            }),
          },
        ],
      },
    },
  }),
].join('\n');

const merged = mergeBatchResults(mergeSampleQuestions, jsonlLines);
assert.equal(merged.resolvedQuestions.length, 6);

// Q1: TRUSTED, c=2
assert.equal(merged.resolvedQuestions[0].correctOptionId, 2);
// Q2: WARNING, c=1
assert.equal(merged.resolvedQuestions[1].correctOptionId, 1);
// Q3: c=-1 -> fallback correctOptionId=0, cf=0, MANUAL_REVIEW
assert.equal(merged.resolvedQuestions[2].correctOptionId, 0);
// Q4: c=9 out-of-range -> fallback correctOptionId=0, cf=0, MANUAL_REVIEW
assert.equal(merged.resolvedQuestions[3].correctOptionId, 0);
// Q5: chunk-2 errored -> fallback correctOptionId=0, cf=0, MANUAL_REVIEW
assert.equal(merged.resolvedQuestions[4].correctOptionId, 0);
// Q6: c=3, cf=0.55 -> correctOptionId=3, MANUAL_REVIEW
assert.equal(merged.resolvedQuestions[5].correctOptionId, 3);

assert.equal(merged.meta.trusted, 1);
assert.equal(merged.meta.warning, 1);
assert.equal(merged.meta.manualReview, 4);
assert.deepEqual(merged.meta.flaggedMap[0], { cf: 0.96, tier: 'TRUSTED', searched: false });
assert.deepEqual(merged.meta.flaggedMap[1], { cf: 0.82, tier: 'WARNING', searched: true });
assert.deepEqual(merged.meta.flaggedMap[2], { cf: 0, tier: 'MANUAL_REVIEW', searched: false });
assert.deepEqual(merged.meta.flaggedMap[3], { cf: 0, tier: 'MANUAL_REVIEW', searched: false });
assert.deepEqual(merged.meta.flaggedMap[4], { cf: 0, tier: 'MANUAL_REVIEW', searched: false });
assert.deepEqual(merged.meta.flaggedMap[5], { cf: 0.55, tier: 'MANUAL_REVIEW', searched: false });

// 5b. mergeBatchResults: multi-block message.content with pre-tool LaTeX/"answers" chatter + trailing {verified}
const multiBlockJsonl = JSON.stringify({
  custom_id: 'chunk-1',
  result: {
    type: 'succeeded',
    message: {
      stop_reason: 'end_turn',
      content: [
        { type: 'thinking', thinking: 'Deriving formula...' },
        { type: 'text', text: 'Checking $\\frac{1}{2}$ for "answers"...' },
        { type: 'server_tool_use', name: 'web_search', id: 'srvtoolu_99', input: { query: 'half formula' } },
        { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_99', content: [] },
        {
          type: 'text',
          text: '{"answers":[{"id":1,"c":2,"cf":0.95,"s":true}]}\nNote: {verified}',
        },
      ],
    },
  },
});

const multiBlockMerged = mergeBatchResults(
  [{ questionText: 'Half?', options: ['1/4', '1/3', '1/2', '1'] }],
  multiBlockJsonl
);
assert.equal(multiBlockMerged.resolvedQuestions[0].correctOptionId, 2);
assert.deepEqual(multiBlockMerged.meta.flaggedMap[0], {
  cf: 0.95,
  tier: 'TRUSTED',
  searched: true,
});

// 6. formatMarkedQuestionsTxt & round-trip with parseQuizInput
const markedTxt = formatMarkedQuestionsTxt([
  {
    questionText: "O'zbekiston poytaxti qaysi shahar?",
    options: ['Samarqand', 'Toshkent', 'Buxoro', 'Xiva'],
    correctOptionId: 1,
  },
  {
    questionText: 'Suvning kimyoviy formulasi?',
    options: ['CO2', 'O2', 'H2O', 'NaCl'],
    correctOptionId: 2,
  },
]);

assert.equal(
  markedTxt,
  "1. O'zbekiston poytaxti qaysi shahar?\n" +
    'A) Samarqand\n' +
    '*B) Toshkent\n' +
    'C) Buxoro\n' +
    'D) Xiva\n\n' +
    '2. Suvning kimyoviy formulasi?\n' +
    'A) CO2\n' +
    'B) O2\n' +
    '*C) H2O\n' +
    'D) NaCl\n'
);

const reparsed = parseQuizInput(markedTxt, 'resolved.txt', 'UZ');
assert.equal(reparsed.success, true);
assert.equal(reparsed.questions.length, 2);
assert.equal(reparsed.questions[0].correctOptionId, 1);
assert.equal(reparsed.questions[1].correctOptionId, 2);

// 6b. formatMarkedQuestionsTxt: object-wrapped options, empty/image-only option before correctOptionId (no index shift), and <2 options skipped
const shiftedCheckTxt = formatMarkedQuestionsTxt([
  {
    questionText: 'Qaysi javob to`g`ri?',
    options: [
      '<img src="blank.png">',
      { text: 'Xato javob' },
      { text: 'Aniq javob' },
      'Yana bir javob',
    ],
    correctOptionId: 2, // points to 'Aniq javob'; after index 0 is stripped as empty, 'Aniq javob' becomes B (index 1)
  },
  {
    questionText: 'Kam variantli savol tashlab ketilsin?',
    options: ['Yagona variant', '   '],
    correctOptionId: 0,
  },
]);

assert.equal(
  shiftedCheckTxt,
  '1. Qaysi javob to`g`ri?\n' +
    'A) Xato javob\n' +
    '*B) Aniq javob\n' +
    'C) Yana bir javob\n'
);

// 7. Pure-fetch Anthropic Batch API client functions (mocked fetch)
const originalFetch = globalThis.fetch;
const recordedCalls = [];
try {
  globalThis.fetch = async (url, init) => {
    recordedCalls.push({ url, init });
    if (url.endsWith('/v1/messages/batches') && init.method === 'POST') {
      return new Response(
        JSON.stringify({
          id: 'msgbatch_01ABC',
          processing_status: 'in_progress',
          request_counts: { processing: 3, succeeded: 0, errored: 0, canceled: 0, expired: 0 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.endsWith('/v1/messages/batches/msgbatch_01ABC') && init.method === 'GET') {
      return new Response(
        JSON.stringify({
          id: 'msgbatch_01ABC',
          processing_status: 'ended',
          results_url: 'https://api.anthropic.com/v1/messages/batches/msgbatch_01ABC/results',
          request_counts: { processing: 0, succeeded: 3, errored: 0, canceled: 0, expired: 0 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.endsWith('/v1/messages/batches/msgbatch_01ABC/results') && init.method === 'GET') {
      return new Response(jsonlLines, {
        status: 200,
        headers: { 'content-type': 'application/x-jsonl' },
      });
    }
    return new Response('Not Found', { status: 404 });
  };

  const created = await createAnthropicBatch('sk-ant-test-dummy', batchRequests);
  assert.equal(created.id, 'msgbatch_01ABC');
  assert.equal(recordedCalls[0].url, 'https://api.anthropic.com/v1/messages/batches');
  assert.equal(recordedCalls[0].init.method, 'POST');
  assert.equal(recordedCalls[0].init.headers['x-api-key'], 'sk-ant-test-dummy');
  assert.equal(recordedCalls[0].init.headers['anthropic-version'], '2023-06-01');
  assert.equal(recordedCalls[0].init.headers['content-type'], 'application/json');

  const retrieved = await retrieveAnthropicBatch('sk-ant-test-dummy', 'msgbatch_01ABC');
  assert.equal(retrieved.processing_status, 'ended');
  assert.deepEqual(recordedCalls[1].init.headers, {
    'x-api-key': 'sk-ant-test-dummy',
    'anthropic-version': '2023-06-01',
  });

  const rawJsonl = await fetchAnthropicBatchResults(
    'sk-ant-test-dummy',
    retrieved.results_url
  );
  assert.equal(rawJsonl, jsonlLines);
  assert.deepEqual(recordedCalls[2].init.headers, {
    'x-api-key': 'sk-ant-test-dummy',
    'anthropic-version': '2023-06-01',
  });
} finally {
  globalThis.fetch = originalFetch;
}

// ============================================================================
// 8. ai_batch_service.js: Turso + Drizzle persistence, locks, sync & export
// ============================================================================
{
  const origTursoEnabled = CONFIG.TURSO.ENABLED;
  const origApiKey = CONFIG.AI.ANTHROPIC_API_KEY;
  const origChunkSize = CONFIG.AI.CHUNK_SIZE;
  const origTursoRun = turso.run.bind(turso);
  const origTursoGet = turso.get.bind(turso);
  const origTursoAll = turso.all.bind(turso);
  const origTursoBatch = turso.batch.bind(turso);
  const origDbInsert = db.insert.bind(db);
  const origDbSelect = db.select.bind(db);
  const origDbUpdate = db.update.bind(db);
  const origDbRun = db.run.bind(db);
  const origSdkApi = sdkDefault.api;
  const origFetch = globalThis.fetch;

  try {
    // In-memory stateful Turso simulator supporting ai_batch_jobs, quizzes, questions, users
    let ddlCalls = 0;
    let nextJobId = 1;
    let nextQuizId = 100;
    let nextQuestionId = 1000;
    const jobStore = new Map();
    const quizStore = new Map();
    const questionStore = [];

    resetAiBatchTableInitState();
    CONFIG.TURSO.ENABLED = true;
    CONFIG.AI.CHUNK_SIZE = 2;

    turso.run = async (sqlStr, params = []) => {
      const norm = sqlStr.replace(/\s+/g, ' ').trim();
      if (/^CREATE (TABLE|INDEX) IF NOT EXISTS/i.test(norm)) {
        ddlCalls++;
        return { rowsAffected: 0, lastInsertRowid: null };
      }

      if (/^INSERT INTO ai_batch_jobs/i.test(norm)) {
        const id = nextJobId++;
        const [owner_id, title, model, total_questions, questions_json, result_meta_json] = params;
        jobStore.set(id, {
          id,
          owner_id,
          batch_id: null,
          title,
          model,
          status: 'draft',
          total_questions,
          total_chunks: 0,
          succeeded_chunks: 0,
          questions_json,
          result_meta_json,
          quiz_id: null,
          error_message: null,
          created_at: 1733500000 + id,
          updated_at: 1733500000 + id,
        });
        return { rowsAffected: 1, lastInsertRowid: id };
      }

      if (
        norm.includes("SET status = 'submitting'") &&
        norm.includes("status IN ('draft', 'failed')")
      ) {
        const [id, staleCutoff] = params;
        const row = jobStore.get(Number(id));
        const isFreshOrFailed = row && (row.status === 'draft' || row.status === 'failed');
        const isStaleSubmitting =
          row &&
          row.status === 'submitting' &&
          row.batch_id === null &&
          (row.updated_at === null || row.updated_at <= Number(staleCutoff));
        if (!isFreshOrFailed && !isStaleSubmitting) {
          return { rowsAffected: 0, lastInsertRowid: null };
        }
        row.status = 'submitting';
        row.error_message = null;
        row.updated_at = Math.floor(Date.now() / 1000);
        return { rowsAffected: 1, lastInsertRowid: null };
      }

      if (
        norm.includes("SET status = 'finalizing'") &&
        norm.includes('quiz_id IS NULL')
      ) {
        const [id, staleCutoff] = params;
        const row = jobStore.get(Number(id));
        const canLockInProgress = row && row.quiz_id === null && row.status === 'in_progress';
        const canReclaimStaleFinalizing =
          row &&
          row.quiz_id === null &&
          row.status === 'finalizing' &&
          (row.updated_at === null || row.updated_at <= Number(staleCutoff));
        if (!canLockInProgress && !canReclaimStaleFinalizing) {
          return { rowsAffected: 0, lastInsertRowid: null };
        }
        row.status = 'finalizing';
        row.updated_at = Math.floor(Date.now() / 1000);
        return { rowsAffected: 1, lastInsertRowid: null };
      }

      if (/^UPDATE ai_batch_jobs SET/i.test(norm)) {
        const setBody = norm.slice(
          norm.indexOf('SET ') + 4,
          norm.indexOf(' WHERE ')
        );
        const whereBody = norm.slice(norm.indexOf(' WHERE ') + 7);
        const assignments = setBody.split(',').map((s) => s.trim());
        const setParamCount = assignments.filter((a) => a.split('=')[1]?.trim() === '?').length;
        const whereParams = params.slice(setParamCount);
        const id = Number(whereParams[0]);
        const allowedStatuses = whereBody.includes('status = ?')
          ? [whereParams[1]]
          : whereBody.includes('status IN (')
            ? whereParams.slice(1)
            : null;

        const row = jobStore.get(id);
        if (!row || (allowedStatuses && !allowedStatuses.includes(row.status))) {
          return { rowsAffected: 0, lastInsertRowid: null };
        }

        let pIdx = 0;
        for (const assign of assignments) {
          const [col, rhs] = assign.split('=').map((s) => s.trim());
          if (rhs === '?') {
            row[col] = params[pIdx++];
          } else if (col === 'updated_at') {
            row.updated_at = Math.floor(Date.now() / 1000);
          }
        }
        return { rowsAffected: 1, lastInsertRowid: null };
      }

      if (/^INSERT INTO quizzes/i.test(norm)) {
        const id = nextQuizId++;
        const [owner_id, title, description, time_limit, shuffle_options] = params;
        quizStore.set(id, {
          id,
          owner_id,
          title,
          description,
          time_limit,
          shuffle_options,
          is_public: 0,
          created_at: 1733500100,
        });
        return { rowsAffected: 1, lastInsertRowid: id };
      }

      return { rowsAffected: 0, lastInsertRowid: null };
    };

    turso.batch = async (stmts) => {
      for (const s of stmts) {
        if (typeof s === 'string') {
          await turso.run(s);
        } else if (/^INSERT INTO questions/i.test(s.sql)) {
          const p = s.params;
          for (let i = 0; i < p.length; i += 8) {
            questionStore.push({
              id: nextQuestionId++,
              quiz_id: p[i],
              order_index: p[i + 1],
              question_text: p[i + 2],
              options_json: p[i + 3],
              correct_option_id: p[i + 4],
              explanation: p[i + 5],
              photo_file_id: p[i + 6],
              photo_caption: p[i + 7],
            });
          }
        }
      }
      return [];
    };

    turso.get = async (sqlStr, params = []) => {
      if (sqlStr.includes('FROM ai_batch_jobs WHERE id = ?')) {
        const r = jobStore.get(Number(params[0]));
        return r ? { ...r } : null;
      }
      if (sqlStr.includes('FROM quizzes WHERE id = ?')) {
        const q = quizStore.get(Number(params[0]));
        return q ? { ...q } : null;
      }
      if (sqlStr.includes('FROM users WHERE telegram_id = ?')) {
        return { telegram_id: Number(params[0]), first_name: 'Islombek', lang: 'UZ' };
      }
      return null;
    };

    turso.all = async (sqlStr, params = []) => {
      if (sqlStr.includes('FROM ai_batch_jobs')) {
        const limit = Number(params[0] || 20);
        return Array.from(jobStore.values())
          .sort((a, b) => b.id - a.id)
          .slice(0, limit)
          .map(({ questions_json, ...summaryCols }) => ({ ...summaryCols }));
      }
      if (sqlStr.includes('FROM questions WHERE quiz_id = ?')) {
        const qid = Number(params[0]);
        return questionStore
          .filter((q) => q.quiz_id === qid)
          .sort((a, b) => a.order_index - b.order_index)
          .map((q) => ({ ...q }));
      }
      return [];
    };

    // 8a. Lazy once-per-isolate ensureTursoAiBatchTable()
    await ensureTursoAiBatchTable();
    assert.equal(ddlCalls, 3, 'First ensureTursoAiBatchTable call must execute table + 2 index DDLs');
    await ensureTursoAiBatchTable();
    assert.equal(ddlCalls, 3, 'Subsequent ensureTursoAiBatchTable calls must be no-ops in same isolate');

    // 8b. createBatchDraft + listBatchJobs + getBatchJob (shared across multi-admin IDs)
    const draftQuestions = [
      { questionText: '2 + 2 nechaga teng?', options: ['3', '4', '5', '6'] },
      { questionText: '3 * 3 nechaga teng?', options: ['6', '8', '9', '12'] },
      { questionText: 'Suv formulasi?', options: ['CO2', 'H2O', 'O2'] },
    ];
    const draft = await createBatchDraft(8756078762, {
      title: 'Matematika va Kimyo',
      questions: draftQuestions,
      dominantOptionCount: 4,
      anomalousOptionItems: [{ index: 3, count: 3 }],
    });

    assert.equal(draft.id, 1);
    assert.equal(draft.ownerId, 8756078762);
    assert.equal(draft.status, 'draft');
    assert.equal(draft.model, 'claude-opus-5-5');
    assert.equal(draft.totalQuestions, 3);
    assert.equal(draft.dominantOptionCount, 4);
    assert.deepEqual(draft.anomalousOptionItems, [{ index: 3, count: 3 }]);
    assert.equal(draft.questions.length, 3);

    // Second draft by second admin ID
    const draft2 = await createBatchDraft(8826149564, {
      title: 'Tarix testi',
      questions: [{ questionText: 'Amir Temur qachon tug`ilgan?', options: ['1336', '1340'] }],
    });
    assert.equal(draft2.id, 2);

    // listBatchJobs returns lightweight summaries ordered by id DESC across admins (no questions array)
    const listed = await listBatchJobs(8756078762, 10);
    assert.equal(listed.length, 2);
    assert.equal(listed[0].id, 2);
    assert.equal(listed[1].id, 1);
    assert.equal('questions' in listed[0], false);
    assert.equal(listed[1].dominantOptionCount, 4);

    // getBatchJob accessible by second admin ID too
    const loadedByOtherAdmin = await getBatchJob(1, 8826149564);
    assert.equal(loadedByOtherAdmin.id, 1);
    assert.equal(loadedByOtherAdmin.questions.length, 3);

    // 8c. startBatchJob throws clear error if ANTHROPIC_API_KEY is missing
    CONFIG.AI.ANTHROPIC_API_KEY = '';
    await assert.rejects(
      () => startBatchJob(draft.id),
      /ANTHROPIC_API_KEY/
    );
    assert.equal((await getBatchJob(draft.id)).status, 'draft');

    // 8d. startBatchJob failure -> marks 'failed' + errorMessage, then allows clean retry!
    CONFIG.AI.ANTHROPIC_API_KEY = 'sk-ant-unit-test';
    let postBatchCalls = 0;
    let shouldFailCreate = true;

    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/v1/messages/batches') && init.method === 'POST') {
        postBatchCalls++;
        // Small async tick to test concurrent double-tap race
        await new Promise((r) => setTimeout(r, 15));
        if (shouldFailCreate) {
          return new Response(
            JSON.stringify({ error: { message: 'Overloaded' } }),
            { status: 529, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            id: 'msgbatch_live_001',
            processing_status: 'in_progress',
            request_counts: { processing: 2, succeeded: 0, errored: 0, canceled: 0, expired: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    await assert.rejects(() => startBatchJob(draft.id), /Overloaded/);
    const failedJob = await getBatchJob(draft.id);
    assert.equal(failedJob.status, 'failed');
    assert.ok(failedJob.errorMessage.includes('Overloaded'));
    assert.equal(postBatchCalls, 1);

    // Retry with concurrent double-tap: only ONE Anthropic batch submission may fire!
    shouldFailCreate = false;
    postBatchCalls = 0;
    const [startedA, startedB] = await Promise.all([
      startBatchJob(draft.id),
      startBatchJob(draft.id),
    ]);
    assert.equal(postBatchCalls, 1, 'Double-tap startBatchJob must only submit once to Anthropic');
    const inProgJob = await getBatchJob(draft.id);
    assert.equal(inProgJob.status, 'in_progress');
    assert.equal(inProgJob.batchId, 'msgbatch_live_001');
    assert.equal(inProgJob.totalChunks, 2); // 3 questions chunked by 2 -> [2, 1]
    assert.equal(inProgJob.succeededChunks, 0);
    assert.equal(inProgJob.errorMessage, null);
    assert.ok(startedA.status === 'in_progress' || startedB.status === 'in_progress');

    // 8e. syncBatchJob while still in_progress updates succeededChunks
    let batchPollPhase = 'partial';
    let resultsFetches = 0;
    const batchJsonl = [
      JSON.stringify({
        custom_id: 'chunk-1',
        result: {
          type: 'succeeded',
          message: {
            stop_reason: 'end_turn',
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  answers: [
                    { id: 1, c: 1, cf: 0.99, s: false },
                    { id: 2, c: 2, cf: 0.85, s: false },
                  ],
                }),
              },
            ],
          },
        },
      }),
      JSON.stringify({
        custom_id: 'chunk-2',
        result: {
          type: 'succeeded',
          message: {
            stop_reason: 'end_turn',
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  answers: [{ id: 3, c: 1, cf: 0.62, s: true }],
                }),
              },
            ],
          },
        },
      }),
    ].join('\n');

    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/v1/messages/batches/msgbatch_live_001') && init.method === 'GET') {
        if (batchPollPhase === 'partial') {
          return new Response(
            JSON.stringify({
              id: 'msgbatch_live_001',
              processing_status: 'in_progress',
              request_counts: { processing: 1, succeeded: 1, errored: 0, canceled: 0, expired: 0 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            id: 'msgbatch_live_001',
            processing_status: 'ended',
            results_url: 'https://api.anthropic.com/v1/messages/batches/msgbatch_live_001/results',
            request_counts: { processing: 0, succeeded: 2, errored: 0, canceled: 0, expired: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/v1/messages/batches/msgbatch_live_001/results') && init.method === 'GET') {
        resultsFetches++;
        await new Promise((r) => setTimeout(r, 15));
        return new Response(batchJsonl, {
          status: 200,
          headers: { 'content-type': 'application/x-jsonl' },
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const syncedPartial = await syncBatchJob(draft.id, 'UZ');
    assert.equal(syncedPartial.status, 'in_progress');
    assert.equal(syncedPartial.succeededChunks, 1);
    assert.equal(syncedPartial.quizId, null);

    // 8f. syncBatchJob when 'ended': concurrent syncs create Quiz ONLY ONCE + Telegram Quiz Card sent!
    const sentMessages = [];
    sdkDefault.api = {
      sendMessage: async (payload) => {
        sentMessages.push(payload);
        return { message_id: 777 };
      },
    };

    batchPollPhase = 'ended';
    const [endedA, endedB] = await Promise.all([
      syncBatchJob(draft.id, 'UZ'),
      syncBatchJob(draft.id, 'UZ'),
    ]);

    assert.equal(quizStore.size, 1, 'Concurrent syncBatchJob must create Quiz exactly once');
    assert.equal(resultsFetches, 1, 'Results JSONL must be fetched only once');
    assert.equal(sentMessages.length, 1, 'Telegram Quiz Card notification must be sent once');
    assert.equal(sentMessages[0].chat_id, 8756078762);
    assert.equal(sentMessages[0].parse_mode, 'HTML');
    assert.ok(sentMessages[0].text.includes('Matematika va Kimyo'));
    assert.ok(Array.isArray(sentMessages[0].reply_markup?.inline_keyboard));

    const finalJob = await getBatchJob(draft.id);
    assert.equal(finalJob.status, 'ended');
    assert.equal(finalJob.quizId, 100);
    assert.equal(finalJob.succeededChunks, 2);
    assert.equal(finalJob.dominantOptionCount, 4);
    assert.deepEqual(finalJob.anomalousOptionItems, [{ index: 3, count: 3 }]);
    assert.equal(finalJob.resultMeta.trusted, 1);
    assert.equal(finalJob.resultMeta.warning, 1);
    assert.equal(finalJob.resultMeta.manualReview, 1);
    assert.deepEqual(finalJob.resultMeta.flaggedMap[2], {
      cf: 0.62,
      tier: 'MANUAL_REVIEW',
      searched: true,
    });
    assert.ok(endedA.quizId === 100 || endedB.quizId === 100);

    // Idempotent repeat sync makes 0 network calls
    let extraFetchCount = 0;
    globalThis.fetch = async () => {
      extraFetchCount++;
      throw new Error('Should not fetch when already ended');
    };
    const cachedEnded = await syncBatchJob(draft.id, 'UZ');
    assert.equal(cachedEnded.status, 'ended');
    assert.equal(cachedEnded.quizId, 100);
    assert.equal(extraFetchCount, 0);

    // 8g. exportBatchMarkedTxt reflects manual Admin edits saved in Quiz questions!
    // Simulate Admin changing Q3's correctOptionId from 1 ('H2O') to 2 ('O2') in QuizDetailView
    const q3InDb = questionStore.find((q) => q.quiz_id === 100 && q.order_index === 2);
    q3InDb.correct_option_id = 2;

    const exported = await exportBatchMarkedTxt(draft.id);
    assert.equal(exported.filename, 'Matematika_va_Kimyo_marked.txt');
    assert.ok(exported.content.includes('*B) 4'));
    assert.ok(exported.content.includes('*C) 9'));
    assert.ok(exported.content.includes('*C) O2'), 'Export must reflect manual Quiz edits');

    const roundTrip = parseQuizInput(exported.content, exported.filename, 'UZ');
    assert.equal(roundTrip.success, true);
    assert.equal(roundTrip.questions.length, 3);
    assert.equal(roundTrip.questions[0].correctOptionId, 1);
    assert.equal(roundTrip.questions[1].correctOptionId, 2);
    assert.equal(roundTrip.questions[2].correctOptionId, 2);

    // 8h. Notification failure never rolls back quiz creation + 0 succeeded chunks handling
    // Start draft2, then test notification throwing
    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/v1/messages/batches') && init.method === 'POST') {
        return new Response(
          JSON.stringify({ id: 'msgbatch_live_002', processing_status: 'in_progress' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/v1/messages/batches/msgbatch_live_002') && init.method === 'GET') {
        return new Response(
          JSON.stringify({
            id: 'msgbatch_live_002',
            processing_status: 'ended',
            results_url: 'https://api.anthropic.com/v1/messages/batches/msgbatch_live_002/results',
            request_counts: { succeeded: 1, errored: 0, processing: 0, canceled: 0, expired: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/v1/messages/batches/msgbatch_live_002/results') && init.method === 'GET') {
        return new Response(
          JSON.stringify({
            custom_id: 'chunk-1',
            result: {
              type: 'succeeded',
              message: {
                stop_reason: 'end_turn',
                content: [{ type: 'text', text: '{"answers":[{"id":1,"c":0,"cf":0.97,"s":false}]}' }],
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    sdkDefault.api = {
      sendMessage: async () => {
        throw new Error('403: Forbidden: bot was blocked by the user');
      },
    };

    await startBatchJob(draft2.id);
    const finalizedDespiteBlockedBot = await syncBatchJob(draft2.id, 'RU');
    assert.equal(finalizedDespiteBlockedBot.status, 'ended');
    assert.equal(finalizedDespiteBlockedBot.quizId, 101);

    // 8h2. Expired batch & 0-succeeded ended batch mark status = 'failed' cleanly
    const draft3 = await createBatchDraft(8756078762, {
      title: 'Zero Succeeded Test',
      questions: [{ questionText: 'Test Q?', options: ['A', 'B'] }],
    });
    let draft3PollMode = 'expired';
    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/v1/messages/batches') && init.method === 'POST') {
        return new Response(
          JSON.stringify({ id: 'msgbatch_live_003', processing_status: 'in_progress' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/v1/messages/batches/msgbatch_live_003') && init.method === 'GET') {
        if (draft3PollMode === 'expired') {
          return new Response(
            JSON.stringify({
              id: 'msgbatch_live_003',
              processing_status: 'expired',
              request_counts: { succeeded: 0, errored: 0, processing: 0, canceled: 0, expired: 1 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            id: 'msgbatch_live_003',
            processing_status: 'ended',
            results_url: 'https://api.anthropic.com/v1/messages/batches/msgbatch_live_003/results',
            request_counts: { succeeded: 0, errored: 1, processing: 0, canceled: 0, expired: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    await startBatchJob(draft3.id);
    const expiredJob = await syncBatchJob(draft3.id, 'UZ');
    assert.equal(expiredJob.status, 'failed');
    assert.equal(expiredJob.errorMessage, 'expired');

    // Retry from 'failed', then end with 0 succeeded chunks
    draft3PollMode = 'zero_succeeded';
    await startBatchJob(draft3.id);
    const zeroSucceededJob = await syncBatchJob(draft3.id, 'UZ');
    assert.equal(zeroSucceededJob.status, 'failed');
    assert.equal(zeroSucceededJob.errorMessage, 'Batch ended with 0 succeeded chunks');

    // 8h3. Finalizing error recovery + stale lock recovery + post-commit read guard
    const draft4 = await createBatchDraft(8756078762, {
      title: 'Recovery & Stale Lock Test',
      questions: [{ questionText: '2 + 3?', options: ['4', '5', '6'] }],
    });

    // Simulate a V8 isolate timeout leaving job stuck in 'submitting' without batch_id
    const rawDraft4 = jobStore.get(draft4.id);
    rawDraft4.status = 'submitting';
    rawDraft4.batch_id = null;
    rawDraft4.updated_at = Math.floor(Date.now() / 1000) - 5; // Fresh (< STALE_LOCK_SECONDS)

    let draft4PostCalls = 0;
    let failResultsDownloadOnce = true;
    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/v1/messages/batches') && init.method === 'POST') {
        draft4PostCalls++;
        return new Response(
          JSON.stringify({ id: 'msgbatch_live_004', processing_status: 'in_progress' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/v1/messages/batches/msgbatch_live_004') && init.method === 'GET') {
        return new Response(
          JSON.stringify({
            id: 'msgbatch_live_004',
            processing_status: 'ended',
            results_url: 'https://api.anthropic.com/v1/messages/batches/msgbatch_live_004/results',
            request_counts: { succeeded: 1, errored: 0, processing: 0, canceled: 0, expired: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/v1/messages/batches/msgbatch_live_004/results') && init.method === 'GET') {
        if (failResultsDownloadOnce) {
          failResultsDownloadOnce = false;
          return new Response('Upstream gateway timeout', { status: 502 });
        }
        return new Response(
          JSON.stringify({
            custom_id: 'chunk-1',
            result: {
              type: 'succeeded',
              message: {
                stop_reason: 'end_turn',
                content: [{ type: 'text', text: '{"answers":[{"id":1,"c":1,"cf":0.98,"s":false}]}' }],
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    // Fresh 'submitting' lock (< 120s) is NOT reclaimed
    const stillSubmitting = await startBatchJob(draft4.id);
    assert.equal(stillSubmitting.status, 'submitting');
    assert.equal(draft4PostCalls, 0);

    // Stale 'submitting' lock (>= STALE_LOCK_SECONDS) IS reclaimed cleanly!
    // Also verify post-commit getBatchJob read failure never clobbers 'in_progress' back to 'failed'
    rawDraft4.updated_at = Math.floor(Date.now() / 1000) - (STALE_LOCK_SECONDS + 5);
    const savedTursoGet = turso.get;
    let getCallsForStart = 0;
    turso.get = async (sqlStr, params) => {
      if (sqlStr.includes('FROM ai_batch_jobs WHERE id = ?') && Number(params[0]) === draft4.id) {
        getCallsForStart++;
        if (getCallsForStart === 2) {
          throw new Error('Transient post-commit Turso read glitch');
        }
      }
      return savedTursoGet(sqlStr, params);
    };
    db.select = () => ({
      from: () => ({
        where: () => ({
          get: async () => {
            throw new Error('Local read glitch');
          },
        }),
      }),
    });

    const recoveredStart = await startBatchJob(draft4.id);
    turso.get = savedTursoGet;
    assert.equal(draft4PostCalls, 1, 'Stale submitting lock must be reclaimed');
    assert.equal(recoveredStart.status, 'in_progress', 'Post-commit read glitch must return merged in_progress job');
    assert.equal(recoveredStart.batchId, 'msgbatch_live_004');
    assert.equal(jobStore.get(draft4.id).status, 'in_progress', 'Committed in_progress status must NOT be clobbered to failed');

    // Finding 3: syncBatchJob when fetchAnthropicBatchResults throws -> reverts from 'finalizing' to 'in_progress'
    sdkDefault.api = { sendMessage: async () => ({ message_id: 888 }) };
    const quizCountBefore = quizStore.size;
    await assert.rejects(() => syncBatchJob(draft4.id, 'UZ'), /502/);
    const afterFailedResultsFetch = await getBatchJob(draft4.id);
    assert.equal(
      afterFailedResultsFetch.status,
      'in_progress',
      'Failed results fetch must revert status from finalizing back to in_progress'
    );
    assert.equal(afterFailedResultsFetch.quizId, null);
    assert.equal(quizStore.size, quizCountBefore);

    // Next syncBatchJob call succeeds and creates the quiz once!
    const recoveredFinal = await syncBatchJob(draft4.id, 'UZ');
    assert.equal(recoveredFinal.status, 'ended');
    assert.equal(quizStore.size, quizCountBefore + 1);
    assert.ok(recoveredFinal.quizId);

    // Also test stale 'finalizing' lock recovery (>= STALE_LOCK_SECONDS) directly
    const draft5 = await createBatchDraft(8756078762, {
      title: 'Stale Finalizing Lock Test',
      questions: [{ questionText: '5 + 5?', options: ['9', '10'] }],
    });
    const rawDraft5 = jobStore.get(draft5.id);
    rawDraft5.status = 'finalizing';
    rawDraft5.batch_id = 'msgbatch_live_004';
    rawDraft5.quiz_id = null;
    rawDraft5.updated_at = Math.floor(Date.now() / 1000) - (STALE_LOCK_SECONDS + 10);

    const reclaimedFinalizing = await syncBatchJob(draft5.id, 'UZ');
    assert.equal(reclaimedFinalizing.status, 'ended');
    assert.ok(reclaimedFinalizing.quizId);

    // 8i. Local Drizzle `db` fallback + atomic SQLite locks (`{ changes: 1 }` vs `{ changes: 0 }`)
    CONFIG.TURSO.ENABLED = false;
    let nextLocalJobId = 501;
    let nextLocalQuizId = 901;
    const localJobMap = new Map();
    const localQuizList = [];
    const localQuestionList = [];

    const colToProp = {
      id: 'id',
      owner_id: 'ownerId',
      batch_id: 'batchId',
      title: 'title',
      model: 'model',
      status: 'status',
      total_questions: 'totalQuestions',
      total_chunks: 'totalChunks',
      succeeded_chunks: 'succeededChunks',
      questions_json: 'questionsJson',
      result_meta_json: 'resultMetaJson',
      quiz_id: 'quizId',
      error_message: 'errorMessage',
      created_at: 'createdAt',
      updated_at: 'updatedAt',
    };

    function evalDrizzleCond(cond, row) {
      if (!cond) return true;
      if (cond.op === 'eq') {
        const prop =
          colToProp[cond.a?.name] ||
          cond.a?.name ||
          (typeof cond.b === 'number' ? 'id' : 'status');
        return row[prop] === cond.b;
      }
      if (cond.op === 'inArray') {
        const prop = colToProp[cond.a?.name] || cond.a?.name || 'status';
        return Array.isArray(cond.b) && cond.b.includes(row[prop]);
      }
      if (cond.op === 'and') {
        return cond.args.every((c) => evalDrizzleCond(c, row));
      }
      if (cond.op === 'or') {
        return cond.args.some((c) => evalDrizzleCond(c, row));
      }
      if (cond.strings && Array.isArray(cond.strings)) {
        const joined = cond.strings.join(' ');
        if (joined.includes('batch_id IS NULL')) {
          return row.batchId === null || row.batchId === undefined;
        }
        if (joined.includes('quiz_id IS NULL')) {
          return row.quizId === null || row.quizId === undefined;
        }
        if (joined.includes('updated_at <=')) {
          const cutoff = Number(cond.values?.[cond.values.length - 1]);
          const rowSec =
            row.updatedAt instanceof Date
              ? Math.floor(row.updatedAt.getTime() / 1000)
              : row.updatedAt ?? null;
          return rowSec === null || rowSec <= cutoff;
        }
      }
      return true;
    }

    db.run = async () => ({ changes: 0 });
    db.insert = (tbl) => ({
      values: (vals) => ({
        returning: async () => {
          if (tbl?.name === 'quizzes') {
            const qRow = { id: nextLocalQuizId++, ...vals };
            localQuizList.push(qRow);
            return [qRow];
          }
          const row = { id: nextLocalJobId++, ...vals };
          localJobMap.set(row.id, row);
          return [row];
        },
        run: async () => {
          if (tbl?.name === 'questions') {
            localQuestionList.push({ ...vals });
          }
          return { changes: 1 };
        },
      }),
    });
    db.select = () => ({
      from: (tbl) => ({
        where: (cond) => ({
          get: async () => {
            if (tbl?.name === 'ai_batch_jobs') {
              for (const r of localJobMap.values()) {
                if (evalDrizzleCond(cond, r)) return { ...r };
              }
              return null;
            }
            return null;
          },
          all: async () => [],
        }),
        orderBy: () => ({
          limit: (lim) => ({
            all: async () =>
              Array.from(localJobMap.values())
                .sort((a, b) => b.id - a.id)
                .slice(0, lim)
                .map((r) => ({ ...r })),
          }),
        }),
      }),
    });
    db.update = (tbl) => ({
      set: (data) => ({
        where: (cond) => ({
          run: async () => {
            if (tbl?.name !== 'ai_batch_jobs') return { changes: 0 };
            let changes = 0;
            for (const row of localJobMap.values()) {
              if (evalDrizzleCond(cond, row)) {
                Object.assign(row, data);
                changes++;
              }
            }
            return { changes };
          },
        }),
      }),
    });

    const localDraft = await createBatchDraft(8756078762, {
      title: 'Local SQLite Draft',
      questions: [{ questionText: 'Local Q?', options: ['Yes', 'No'] }],
    });
    assert.equal(localDraft.id, 501);
    assert.equal(localDraft.status, 'draft');
    const localListed = await listBatchJobs();
    assert.equal(localListed.length, 1);
    assert.equal(localListed[0].title, 'Local SQLite Draft');
    assert.equal('questions' in localListed[0], false);
    const localFetched = await getBatchJob(501);
    assert.equal(localFetched.questions.length, 1);

    // Concurrent startBatchJob under Drizzle SQLite (`{ changes: 1 }` vs `{ changes: 0 }`)
    let localCreateBatchCalls = 0;
    let localResultsCalls = 0;
    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/v1/messages/batches') && init.method === 'POST') {
        localCreateBatchCalls++;
        await new Promise((r) => setTimeout(r, 15));
        return new Response(
          JSON.stringify({ id: 'msgbatch_sqlite_001', processing_status: 'in_progress' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/v1/messages/batches/msgbatch_sqlite_001') && init.method === 'GET') {
        return new Response(
          JSON.stringify({
            id: 'msgbatch_sqlite_001',
            processing_status: 'ended',
            results_url: 'https://api.anthropic.com/v1/messages/batches/msgbatch_sqlite_001/results',
            request_counts: { succeeded: 1, errored: 0, processing: 0, canceled: 0, expired: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/v1/messages/batches/msgbatch_sqlite_001/results') && init.method === 'GET') {
        localResultsCalls++;
        await new Promise((r) => setTimeout(r, 15));
        return new Response(
          JSON.stringify({
            custom_id: 'chunk-1',
            result: {
              type: 'succeeded',
              message: {
                stop_reason: 'end_turn',
                content: [{ type: 'text', text: '{"answers":[{"id":1,"c":0,"cf":0.95,"s":false}]}' }],
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    const [localStartA, localStartB] = await Promise.all([
      startBatchJob(localDraft.id),
      startBatchJob(localDraft.id),
    ]);
    assert.equal(localCreateBatchCalls, 1, 'Drizzle SQLite atomic lock must submit batch only once');
    assert.ok(localStartA.status === 'in_progress' || localStartB.status === 'in_progress');
    assert.equal((await getBatchJob(localDraft.id)).batchId, 'msgbatch_sqlite_001');

    // Concurrent syncBatchJob under Drizzle SQLite (`{ changes: 1 }` vs `{ changes: 0 }`)
    const [localSyncA, localSyncB] = await Promise.all([
      syncBatchJob(localDraft.id, 'UZ'),
      syncBatchJob(localDraft.id, 'UZ'),
    ]);
    assert.equal(localResultsCalls, 1, 'Drizzle SQLite atomic finalizing lock must fetch results only once');
    assert.equal(localQuizList.length, 1, 'Drizzle SQLite atomic finalizing lock must create Quiz only once');
    assert.equal((await getBatchJob(localDraft.id)).status, 'ended');
    assert.equal((await getBatchJob(localDraft.id)).quizId, 901);
    assert.ok(localSyncA.quizId === 901 || localSyncB.quizId === 901);
  } finally {
    CONFIG.TURSO.ENABLED = origTursoEnabled;
    CONFIG.AI.ANTHROPIC_API_KEY = origApiKey;
    CONFIG.AI.CHUNK_SIZE = origChunkSize;
    turso.run = origTursoRun;
    turso.get = origTursoGet;
    turso.all = origTursoAll;
    turso.batch = origTursoBatch;
    db.insert = origDbInsert;
    db.select = origDbSelect;
    db.update = origDbUpdate;
    db.run = origDbRun;
    sdkDefault.api = origSdkApi;
    globalThis.fetch = origFetch;
    resetAiBatchTableInitState();
  }
}

// ============================================================================
// 9. tgcloud/endpoints/ai_batch.js & BTN_AI_RESOLVE i18n checks
// ============================================================================
{
  // 9a. BTN_AI_RESOLVE locale parity & exact values
  assert.equal(getMessage('BTN_AI_RESOLVE', 'UZ'), "🤖 To'g'ri javobni aniqlash");
  assert.equal(getMessage('BTN_AI_RESOLVE', 'RU'), '🤖 Определить правильные ответы');
  assert.equal(getMessage('BTN_AI_RESOLVE', 'EN'), '🤖 Resolve Correct Answers');

  const origTursoEnabled = CONFIG.TURSO.ENABLED;
  const origApiKey = CONFIG.AI.ANTHROPIC_API_KEY;
  const origChunkSize = CONFIG.AI.CHUNK_SIZE;
  const origDbInsert = db.insert.bind(db);
  const origDbSelect = db.select.bind(db);
  const origDbUpdate = db.update.bind(db);
  const origDbRun = db.run.bind(db);
  const origSdkApi = sdkDefault.api;
  const origFetch = globalThis.fetch;

  try {
    resetAiBatchTableInitState();
    CONFIG.TURSO.ENABLED = false;
    CONFIG.AI.CHUNK_SIZE = 25;

    let dbTouched = false;
    db.run = async () => {
      dbTouched = true;
      return { changes: 0 };
    };

    // 9b. Non-admin / guest callers rejected with FORBIDDEN before touching DB or Anthropic
    const unauthContexts = [
      undefined,
      {},
      { initData: {} },
      { initData: { user: { id: 0 } } },
      { initData: { user: { id: 123456789 } } },
    ];
    const allActions = ['list', 'get', 'start', 'sync', 'export_txt'];

    for (const badCtx of unauthContexts) {
      for (const action of allActions) {
        await assert.rejects(
          () => aiBatchEndpoint({ action, jobId: 1 }, badCtx),
          (err) => err?.code === 'FORBIDDEN' && err?.message === 'Access denied',
          `Non-admin caller must be rejected with FORBIDDEN on action=${action}`
        );
      }
    }
    assert.equal(dbTouched, false, 'Non-admin calls must not touch DB');

    // Setup in-memory Drizzle mock for Admin endpoint routing tests
    const adminId = CONFIG.ADMINS[0];
    const adminCtx = { initData: { user: { id: adminId } } };

    let nextJobId = 10;
    let nextQuizId = 300;
    const epJobs = new Map();
    const epQuizzes = new Map();
    const epQuestions = [];

    const colMap = {
      id: 'id',
      owner_id: 'ownerId',
      batch_id: 'batchId',
      title: 'title',
      model: 'model',
      status: 'status',
      total_questions: 'totalQuestions',
      total_chunks: 'totalChunks',
      succeeded_chunks: 'succeededChunks',
      questions_json: 'questionsJson',
      result_meta_json: 'resultMetaJson',
      quiz_id: 'quizId',
      error_message: 'errorMessage',
      created_at: 'createdAt',
      updated_at: 'updatedAt',
      quizId: 'quizId',
    };

    function matchCond(cond, row, defaultNumProp = 'id') {
      if (!cond) return true;
      if (cond.op === 'eq') {
        const prop =
          colMap[cond.a?.name] ||
          cond.a?.name ||
          (typeof cond.b === 'number' ? defaultNumProp : 'status');
        return row[prop] === cond.b;
      }
      if (cond.op === 'inArray') {
        const prop = colMap[cond.a?.name] || cond.a?.name || 'status';
        return Array.isArray(cond.b) && cond.b.includes(row[prop]);
      }
      if (cond.op === 'and') return cond.args.every((c) => matchCond(c, row, defaultNumProp));
      if (cond.op === 'or') return cond.args.some((c) => matchCond(c, row, defaultNumProp));
      if (cond.strings && Array.isArray(cond.strings)) {
        const s = cond.strings.join(' ');
        if (s.includes('batch_id IS NULL')) return row.batchId == null;
        if (s.includes('quiz_id IS NULL')) return row.quizId == null;
        if (s.includes('updated_at <=')) {
          const cutoff = Number(cond.values?.[cond.values.length - 1]);
          const rowSec =
            row.updatedAt instanceof Date
              ? Math.floor(row.updatedAt.getTime() / 1000)
              : row.updatedAt ?? null;
          return rowSec === null || rowSec <= cutoff;
        }
      }
      return true;
    }

    db.run = async () => ({ changes: 0 });
    db.insert = (tbl) => ({
      values: (vals) => ({
        returning: async () => {
          if (tbl?.name === 'quizzes') {
            const qRow = { id: nextQuizId++, ...vals };
            epQuizzes.set(qRow.id, qRow);
            return [qRow];
          }
          const row = { id: nextJobId++, ...vals };
          epJobs.set(row.id, row);
          return [row];
        },
        run: async () => {
          if (tbl?.name === 'questions') {
            const items = Array.isArray(vals) ? vals : [vals];
            for (const item of items) epQuestions.push({ ...item });
          }
          return { changes: 1 };
        },
      }),
    });
    db.select = () => ({
      from: (tbl) => ({
        where: (cond) => ({
          get: async () => {
            if (tbl?.name === 'ai_batch_jobs') {
              for (const r of epJobs.values()) {
                if (matchCond(cond, r)) return { ...r };
              }
              return null;
            }
            if (tbl?.name === 'quizzes') {
              for (const q of epQuizzes.values()) {
                if (matchCond(cond, q)) return { ...q };
              }
              return null;
            }
            return null;
          },
          orderBy: () => ({
            all: async () => {
              if (tbl?.name === 'questions') {
                return epQuestions
                  .filter((q) => matchCond(cond, q, 'quizId'))
                  .sort((a, b) => a.orderIndex - b.orderIndex);
              }
              return [];
            },
          }),
          all: async () => [],
        }),
        orderBy: () => ({
          limit: (lim) => ({
            all: async () =>
              Array.from(epJobs.values())
                .sort((a, b) => b.id - a.id)
                .slice(0, lim)
                .map((r) => ({ ...r })),
          }),
        }),
      }),
    });
    db.update = (tbl) => ({
      set: (data) => ({
        where: (cond) => ({
          run: async () => {
            if (tbl?.name !== 'ai_batch_jobs') return { changes: 0 };
            let changes = 0;
            for (const row of epJobs.values()) {
              if (matchCond(cond, row)) {
                Object.assign(row, data);
                changes++;
              }
            }
            return { changes };
          },
        }),
      }),
    });

    // 9c. Invalid action & invalid jobId validation
    await assert.rejects(
      () => aiBatchEndpoint({ action: 'unknown_action' }, adminCtx),
      (err) => err?.code === 'BAD_REQUEST' && err?.message === 'Invalid action'
    );
    await assert.rejects(
      () => aiBatchEndpoint({}, adminCtx),
      (err) => err?.code === 'BAD_REQUEST' && err?.message === 'Invalid action'
    );
    for (const act of ['get', 'start', 'sync', 'export_txt']) {
      for (const badId of [undefined, 0, -5, 'abc']) {
        await assert.rejects(
          () => aiBatchEndpoint({ action: act, jobId: badId }, adminCtx),
          (err) => err?.code === 'BAD_REQUEST' && err?.message === 'Invalid jobId'
        );
      }
    }

    // 9d. Create draft & test 'list' + 'get' (+ NOT_FOUND)
    const epDraft = await createBatchDraft(adminId, {
      title: 'Fizika Variant 1',
      questions: [
        { questionText: 'Yorug`lik tezligi?', options: ['300 000 km/s', '150 000 km/s'] },
        { questionText: 'Kuch birligi?', options: ['Joul', 'Nyuton', 'Vatt'] },
      ],
      dominantOptionCount: 4,
      anomalousOptionItems: [],
    });

    const listRes = await aiBatchEndpoint({ action: 'list', limit: 5 }, adminCtx);
    assert.ok(Array.isArray(listRes.jobs));
    assert.equal(listRes.jobs.length, 1);
    assert.equal(listRes.jobs[0].id, epDraft.id);
    assert.equal(listRes.jobs[0].title, 'Fizika Variant 1');
    assert.equal('questions' in listRes.jobs[0], false);

    const getRes = await aiBatchEndpoint({ action: 'get', jobId: epDraft.id }, adminCtx);
    assert.equal(getRes.job.id, epDraft.id);
    assert.equal(getRes.job.questions.length, 2);

    await assert.rejects(
      () => aiBatchEndpoint({ action: 'get', jobId: 99999 }, adminCtx),
      (err) => err?.code === 'NOT_FOUND'
    );

    // 9e. 'export_txt' before completion -> BAD_REQUEST
    await assert.rejects(
      () => aiBatchEndpoint({ action: 'export_txt', jobId: epDraft.id }, adminCtx),
      (err) => err?.code === 'BAD_REQUEST' && /not completed/i.test(err.message)
    );

    // 9f. 'start' wraps missing API key into EndpointError(BAD_REQUEST), then succeeds with valid key
    CONFIG.AI.ANTHROPIC_API_KEY = '';
    await assert.rejects(
      () => aiBatchEndpoint({ action: 'start', jobId: epDraft.id }, adminCtx),
      (err) => err?.code === 'BAD_REQUEST' && /ANTHROPIC_API_KEY/i.test(err.message)
    );

    CONFIG.AI.ANTHROPIC_API_KEY = 'sk-ant-ep-test';
    sdkDefault.api = { sendMessage: async () => ({ message_id: 901 }) };
    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/v1/messages/batches') && init.method === 'POST') {
        return new Response(
          JSON.stringify({ id: 'msgbatch_ep_01', processing_status: 'in_progress' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/v1/messages/batches/msgbatch_ep_01') && init.method === 'GET') {
        return new Response(
          JSON.stringify({
            id: 'msgbatch_ep_01',
            processing_status: 'ended',
            results_url: 'https://api.anthropic.com/v1/messages/batches/msgbatch_ep_01/results',
            request_counts: { succeeded: 1, errored: 0, processing: 0, canceled: 0, expired: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/v1/messages/batches/msgbatch_ep_01/results') && init.method === 'GET') {
        return new Response(
          JSON.stringify({
            custom_id: 'chunk-1',
            result: {
              type: 'succeeded',
              message: {
                stop_reason: 'end_turn',
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      answers: [
                        { id: 1, c: 0, cf: 0.99, s: false },
                        { id: 2, c: 1, cf: 0.94, s: false },
                      ],
                    }),
                  },
                ],
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    const startRes = await aiBatchEndpoint({ action: 'start', jobId: epDraft.id }, adminCtx);
    assert.equal(startRes.job.status, 'in_progress');
    assert.equal(startRes.job.batchId, 'msgbatch_ep_01');

    // 9g. 'sync' finalizes quiz & 'export_txt' returns { filename, content }
    const syncRes = await aiBatchEndpoint(
      { action: 'sync', jobId: epDraft.id, lang: 'EN' },
      adminCtx
    );
    assert.equal(syncRes.job.status, 'ended');
    assert.equal(syncRes.job.quizId, 300);
    assert.equal(syncRes.job.resultMeta.trusted, 2);

    const exportRes = await aiBatchEndpoint(
      { action: 'export_txt', jobId: epDraft.id },
      adminCtx
    );
    assert.equal(exportRes.filename, 'Fizika_Variant_1_marked.txt');
    assert.ok(exportRes.content.includes('*A) 300 000 km/s'));
    assert.ok(exportRes.content.includes('*B) Nyuton'));

    // 9h. createBatchDraft sanitizes questions/options before saving (no index shift, HTML entities, caps, drops <2)
    const manyOpts = Array.from({ length: 15 }, (_, i) => `Opt ${i + 1}`);
    const sanDraft = await createBatchDraft(adminId, {
      title: 'Sanitize Test',
      questions: [
        { questionText: 'O&apos;zbekiston poytaxti?', options: ['<img src="x.png">', 'Toshkent', 'Samarqand'] },
        { questionText: 'Faqat bitta variant?', options: ['<img src="y.png">', 'Yagona'] },
        { questionText: '', options: ['A', 'B'] },
        { questionText: 'Ko`p variantli savol?', options: manyOpts },
      ],
    });
    const sanJob = (await aiBatchEndpoint({ action: 'get', jobId: sanDraft.id }, adminCtx)).job;
    assert.equal(sanJob.totalQuestions, 2);
    assert.equal(sanJob.questions.length, 2);
    assert.equal(sanJob.questions[0].questionText, "O'zbekiston poytaxti?");
    assert.deepEqual(sanJob.questions[0].options, ['Toshkent', 'Samarqand']);
    assert.equal(sanJob.questions[0].orderIndex, 0);
    assert.equal(sanJob.questions[1].options.length, CONFIG.POLL.MAX_OPTIONS);
    assert.equal(sanJob.questions[1].orderIndex, 1);

    // 9i. createBatchDraft rejects when nothing survives sanitization
    await assert.rejects(
      () =>
        createBatchDraft(adminId, {
          title: 'Empty',
          questions: [{ questionText: 'Q?', options: ['<img src="z.png">', 'Only'] }],
        }),
      /No valid questions/
    );

    // 9j. 'sync' endpoint does not force 'UZ' when lang omitted (owner's saved lang is used)
    const epSrc = (await import('node:fs')).readFileSync(
      new URL('../tgcloud/endpoints/ai_batch.js', import.meta.url),
      'utf8'
    );
    assert.ok(/:\s*undefined;/.test(epSrc), 'sync must pass undefined lang when omitted');

    // 9k. 'delete' endpoint allows deleting draft/ended, blocks active 'in_progress'
    const delDraft = await createBatchDraft(adminId, {
      title: 'Deletable Draft',
      questions: [{ questionText: 'Q?', options: ['A', 'B'] }],
    });
    const delRes = await aiBatchEndpoint({ action: 'delete', jobId: delDraft.id }, adminCtx);
    assert.equal(delRes.deleted, true);

    const activeDraft = await createBatchDraft(adminId, {
      title: 'Active Job',
      questions: [{ questionText: 'Q?', options: ['A', 'B'] }],
    });
    await aiBatchEndpoint({ action: 'start', jobId: activeDraft.id }, adminCtx);
    await assert.rejects(
      () => aiBatchEndpoint({ action: 'delete', jobId: activeDraft.id }, adminCtx),
      (err) => err?.code === 'BAD_REQUEST' && /Cannot delete an active/i.test(err.message)
    );
  } finally {
    CONFIG.TURSO.ENABLED = origTursoEnabled;
    CONFIG.AI.ANTHROPIC_API_KEY = origApiKey;
    CONFIG.AI.CHUNK_SIZE = origChunkSize;
    db.insert = origDbInsert;
    db.select = origDbSelect;
    db.update = origDbUpdate;
    db.run = origDbRun;
    sdkDefault.api = origSdkApi;
    globalThis.fetch = origFetch;
    resetAiBatchTableInitState();
  }
}

console.log('test_ai_batch.mjs PASSED');

