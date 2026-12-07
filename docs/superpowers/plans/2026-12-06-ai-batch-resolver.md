# AI Batch Answer Resolver Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement admin-only (`isAdmin`) Claude Opus 5.5 Message Batches answer resolution across Telegram Bot, TgCloud Serverless DB/API, and React Mini App.

**Architecture:** When an Admin uploads an answerless quiz, `message.js` saves a `'draft'` job in `ai_batch_jobs` and attaches an inline `web_app` button (`🤖 To'g'ri javobni aniqlash`) opening Mini App `AiBatchView` (`startapp=ai_batch_<jobId>`). In `AiBatchView`, Admin previews all parsed questions via `Pagination`, clicks `🚀 To'g'ri javobni aniqlash` to submit 25-question chunks to `claude-opus-5-5` Batch API, polls via `🔄 Holatni tekshirish` + 12s auto-poll, and on completion gets both a Bot Quiz Card and Mini App Result + `QuizDetailView` preview with confidence filters.

**Tech Stack:** Node.js ESM (TgCloud V8 Isolate), Drizzle `sdk/db` + Turso HTTP, Anthropic Message Batches REST API (`fetch`), React 19 + Vite, `node:assert/strict` unit tests.

**Spec:** `docs/AI_BATCH_RESOLVER_SPEC.md`

---

## Global Constraints
- **Admin-only (`isAdmin`):** Non-admin users never see AI buttons, cannot call AI endpoints (`EndpointError('Access denied', { code: 'FORBIDDEN' })`), and continue receiving only `_clean.txt`.
- **Model & Batch-only:** Always use `claude-opus-5-5` via `https://api.anthropic.com/v1/messages/batches` (never synchronous `/v1/messages` completion calls).
- **Compact JSON:** Send `{ id, q, o }` chunks of `25` and parse strict JSON `{ answers: [{ id, c, cf, s }] }` without markdown fences.
- **No cancel button & no token/USD cost display** in Bot or Mini App UI.
- **API key security:** `ANTHROPIC_API_KEY` lives in `tgcloud/lib/constants/secrets.js` (gitignored) and `CONFIG.AI.ANTHROPIC_API_KEY` — never in `src/` or git.
- **i18n Parity:** Every new backend key in `uz.js` must exist in `ru.js` and `en.js` (`tests/test_messages_parity.mjs` must pass). Every new frontend key in `src/i18n/locales/uz.js` must exist in `ru.js` and `en.js`.

## Review Focus
1. **Double-submit / race condition:** Clicking `🚀 To'g'ri javobni aniqlash` twice must atomically lock `draft -> submitting` so only one Anthropic Batch is created; on Anthropic failure, reset cleanly to `failed` (with retry) or `draft`.
2. **Idempotent finalization:** Calling `sync` twice simultaneously when `processing_status === 'ended'` must create the Quiz **only once** (guard with `quiz_id` check).
3. **Partial chunk failure / malformed JSON:** If 1 of 13 chunks errors or returns fenced/malformed JSON, the remaining 12 chunks still merge; unresolved questions default `correctOptionId` to `0` with `cf = 0.0` (`MANUAL_REVIEW`) so `createQuiz` never crashes.
4. **Non-admin authorization:** Every `/api/admin/ai-batches` action must check `isUserAdmin(callerId)` before touching DB or Anthropic.
5. **TgCloud V8 Isolate compatibility:** `claude_batch.js` must use pure `fetch` (no `@anthropic-ai/sdk` or Node `fs`/`http` imports) and `node --check` must pass on all `tgcloud/` files.

---

### Task 1: Database Schema (`ai_batch_jobs`) & Config/Secrets Wiring

**Files:**
- Modify: `tgcloud/schema.js`
- Modify: `tgcloud/lib/constants/config.js`
- Test: `tests/test_ai_batch.mjs` (create)

- [ ] **Step 1:** Add `aiBatchJobs` Drizzle table definition to `tgcloud/schema.js`:
  - Columns: `id` (PK autoIncrement), `ownerId` (`owner_id`), `batchId` (`batch_id`), `title`, `model` (default `'claude-opus-5-5'`), `status` (default `'draft'`), `totalQuestions` (`total_questions`), `totalChunks` (`total_chunks`, default `0`), `succeededChunks` (`succeeded_chunks`, default `0`), `questionsJson` (`questions_json`), `resultMetaJson` (`result_meta_json`), `quizId` (`quiz_id`), `errorMessage` (`error_message`), `createdAt` (`created_at`), `updatedAt` (`updated_at`), plus index on `ownerId` and `status`.
- [ ] **Step 2:** Export `ANTHROPIC_API_KEY` (optional/empty string fallback) from `tgcloud/lib/constants/secrets.js` (locally, gitignored) and wire `CONFIG.AI = { ANTHROPIC_API_KEY: ANTHROPIC_API_KEY || '', MODEL: 'claude-opus-5-5', CHUNK_SIZE: 25 }` in `tgcloud/lib/constants/config.js`.
- [ ] **Step 3:** Run `node --check tgcloud/schema.js` and `node --check tgcloud/lib/constants/config.js` to verify syntax.

---

### Task 2: Pure-Fetch Claude Opus 5.5 Batch Client (`claude_batch.js`)

**Files:**
- Create: `tgcloud/lib/ai/claude_batch.js`
- Create: `tests/test_ai_batch.mjs`

- [ ] **Step 1 (TDD):** Write failing unit tests in `tests/test_ai_batch.mjs` covering:
  - `chunkQuestionsForBatch(questions, 25)` splits 52 questions into `[25, 25, 2]` with 1-based `id`, `q`, `o` (no `correctOptionId` leaked).
  - `buildBatchRequests(chunks, model)` produces `custom_id: "chunk-1"`, `model: "claude-opus-5-5"`, `max_tokens: 4000`, cached `system` prompt, `web_search_20260209` tool, `thinking: { type: "adaptive" }`, `output_config: { effort: "medium" }`.
  - `parseClaudeAnswerJson(rawText)` strips accidental ` ```json ` fences / preamble and extracts `{ answers: [{ id, c, cf, s }] }`.
  - `classifyConfidence(cf)` returns `'TRUSTED'` (`>= 0.90`), `'WARNING'` (`0.70..0.89`), `'MANUAL_REVIEW'` (`< 0.70`).
  - `mergeBatchResults(questions, jsonlText)` merges valid answers, handles missing/errored chunks gracefully as `MANUAL_REVIEW` (`c = 0, cf = 0`), and counts `{ trusted, warning, manualReview, flaggedMap }`.
- [ ] **Step 2:** Run `node tests/test_ai_batch.mjs` and confirm it fails because `claude_batch.js` does not exist yet.
- [ ] **Step 3:** Implement `tgcloud/lib/ai/claude_batch.js` using pure `fetch` (`createAnthropicBatch`, `retrieveAnthropicBatch`, `fetchAnthropicBatchResults`) + the pure helper functions tested above.
- [ ] **Step 4:** Run `node tests/test_ai_batch.mjs` and confirm all assertions pass.

---

### Task 3: AI Batch Service (`ai_batch_service.js`) & Turso/SQLite Persistence

**Files:**
- Create: `tgcloud/lib/services/ai_batch_service.js`
- Modify: `tests/test_ai_batch.mjs`

- [ ] **Step 1:** Implement `ai_batch_service.js` supporting both Turso HTTP (`CONFIG.TURSO.ENABLED`, auto-creating `ai_batch_jobs` table via `CREATE TABLE IF NOT EXISTS` if missing) and local Drizzle `db` fallback:
  - `createBatchDraft(ownerId, { title, questions, dominantOptionCount, anomalousOptionItems })` -> returns `{ id, ... }`.
  - `listBatchJobs(ownerId, limit = 20)` -> returns job summaries (without heavy `questions_json`).
  - `getBatchJob(jobId, ownerId)` -> returns full job including parsed `questions`, `resultMeta`, `quizId`, `dominantOptionCount`, `anomalousOptionItems`.
  - `startBatchJob(jobId, ownerId)` -> atomic `draft/failed -> submitting` lock, calls `createAnthropicBatch`, updates `batch_id` & `status = 'in_progress'` (or sets `failed` + `error_message` on API error).
  - `syncBatchJob(jobId, ownerId, lang)` -> if `in_progress`, calls `retrieveAnthropicBatch`. When `processing_status === 'ended'`, idempotently finalizes (if `!job.quizId`, calls `createQuiz`, updates `quiz_id`, `status = 'ended'`, `result_meta_json`, and notifies Admin via Telegram Bot Quiz Card `api.sendMessage`!).
  - `exportBatchMarkedTxt(jobId, ownerId)` -> if `quizId` exists, formats questions with `*` before `correctOptionId` (`*A) ...`).
- [ ] **Step 2:** Add unit tests in `tests/test_ai_batch.mjs` for `*`-marked `.txt` export and round-trip parsing with `parseQuizInput()`.
- [ ] **Step 3:** Run `node tests/test_ai_batch.mjs` and `node --check tgcloud/lib/services/ai_batch_service.js`.

---

### Task 4: Bot Draft Creation + Admin Endpoint (`tgcloud/endpoints/ai_batch.js`)

**Files:**
- Create: `tgcloud/endpoints/ai_batch.js`
- Modify: `tgcloud/handlers/message.js`
- Modify: `tgcloud/lib/constants/locales/uz.js`, `ru.js`, `en.js`

- [ ] **Step 1:** Add backend locale keys (`BTN_AI_RESOLVE`, `AI_BATCH_QUIZ_READY`) in `uz.js`, `ru.js`, `en.js`.
- [ ] **Step 2:** In `tgcloud/handlers/message.js` (`sendAnswerlessCleanTxt`):
  - Only when `isAdmin` is `true` and `CONFIG.AI?.ANTHROPIC_API_KEY` is configured (or always for `isAdmin` so Admin sees the preview/config state): call `createBatchDraft(fromUser.id, ...)` and attach `reply_markup: { inline_keyboard: [[{ text: getMessage('BTN_AI_RESOLVE', lang), web_app: { url: `${CONFIG.BOT.WEBAPP_URL}?startapp=ai_batch_${draft.id}` } }]] }` on the `_clean.txt` document (keeping `getMainKeyboard` or separate reply cleanly — note `sendDocument` only takes one `reply_markup`, so for `isAdmin` attach the `web_app` inline button!).
  - Ensure both file upload and pasted text pass `isAdmin` and `fromUser.id` into `sendAnswerlessCleanTxt`.
- [ ] **Step 3:** Create `tgcloud/endpoints/ai_batch.js`:
  - Enforces `isUserAdmin(callerId)` -> `EndpointError('Access denied', { code: 'FORBIDDEN' })`.
  - Routes `input.action`: `'list'`, `'get'`, `'start'`, `'sync'`, `'export_txt'`.
- [ ] **Step 4:** Run `node tests/test_messages_parity.mjs` and `node --check` on modified files.

---

### Task 5: Mini App AI Batch Service, `AiBatchView.jsx`, `AdminView.jsx` Tab, & `QuizDetailView.jsx` Filter

**Files:**
- Create: `src/services/aiBatchService.js`
- Create: `src/views/AiBatchView.jsx`
- Modify: `src/views/AdminView.jsx`
- Modify: `src/views/QuizDetailView.jsx`
- Modify: `src/App.jsx`
- Modify: `src/i18n/locales/uz.js`, `ru.js`, `en.js`

- [ ] **Step 1:** Add frontend locale keys to `src/i18n/locales/uz.js`, `ru.js`, `en.js` (keeping parity).
- [ ] **Step 2:** Create `src/services/aiBatchService.js` wrapping `callEndpoint('ai_batch', ...)`.
- [ ] **Step 3:** Create `src/views/AiBatchView.jsx` handling all 4 states cleanly:
  - `draft` / `failed`: Top summary card (title, question count, option distribution, Opus 5.5 Batch badge) + paginated question preview (`Pagination`, `Card`, `MathText`, `pageSize = 10`) + `🚀 To'g'ri javobni aniqlash` button (with `submitting` spinner/lock).
  - `in_progress`: Batch ID, chunk progress (`succeededChunks / totalChunks`), `🔄 Holatni tekshirish` button + 12s auto-poll.
  - `ended`: Confidence summary (`🟢 Ishonchli`, `🟡 Shubhali`, `🔴 Qo'lda tekshirish`), `🔍 Savollarni ko'rish (Preview)` (opens `QuizDetailView` with `aiFlaggedMap`), `📄 * belgilangan .txt` download, and `▶️ Testni boshlash`.
- [ ] **Step 4:** Update `src/views/QuizDetailView.jsx` to accept optional `aiFlaggedMap` prop and render filter pills (`Barchasi` / `🟢 Ishonchli` / `🟡 Shubhali` / `🔴 Qo'lda tekshirish`) + confidence badge on each question card.
- [ ] **Step 5:** Update `src/views/AdminView.jsx` to add the 4th tab **`🤖 AI Batch`** listing `listBatchJobs()` with status badges and click-to-open `AiBatchView`.
- [ ] **Step 6:** Update `src/App.jsx` to handle `startapp=ai_batch_<id>` deep link and `AiBatchView` <-> `QuizDetailView` <-> `AdminView` navigation.
- [ ] **Step 7:** Run `npm run build` (Vite build) + all backend tests (`node tests/run_all.mjs` / all test files) + `graphify update .`.

