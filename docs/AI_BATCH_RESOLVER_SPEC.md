# Queasy_uz_Bot — AI Batch Answer Resolver Design Specification

**Date:** 2026-12-06  
**Scope:** Admin-only (`isAdmin`) Claude Opus 5.5 Message Batches API integration across Telegram Bot + TgCloud Serverless + Mini App.  
**Status:** Approved — ready for implementation plan.

---

## 1. Core Principles & Constraints
- **Admin-only (`isAdmin`):** Regular users continue receiving only `_clean.txt` on `noCorrectAnswers`; no AI buttons or endpoints are exposed to non-admins.
- **Claude Opus 5.5 (`claude-opus-5-5`) via Message Batches API only:**
  - Uses Anthropic's asynchronous Message Batches API (`50%` discount).
  - Minimal-token prompt & response: Questions sent in compact `{ id, q, o }` chunks of **25**; Claude responds strictly with compact raw JSON `{"answers":[{"id":1,"c":2,"cf":0.95,"s":false}, ...]}`.
- **Serverless compatibility (TgCloud V8 Isolate):** No blocking `while True` loops in webhook handlers. Job drafts, active batches, and results are persisted in `ai_batch_jobs` (SQLite/Turso), checked via Mini App **`🔄 Holatni tekshirish`** button + auto-poll.
- **No cancel button & no token/USD cost display:** Keep the UI clean and focused on progress, confidence summary, preview, and quiz launch.

---

## 2. End-to-End Flow

### Step 1: Upload & Temporary Draft Save (Bot)
1. Admin sends a file (`.pdf`, `.docx`, `.doc`, `.txt`, `.xlsx`) or pasted text without marked correct answers (`noCorrectAnswers`).
2. `parseQuizInput()` extracts `answerlessQuestions`.
3. Backend saves a draft row in `ai_batch_jobs` (`status = 'draft'`, `title`, `questions_json`, `total_questions`, `dominant_option_count`, `anomalous_option_items`).
4. Bot sends the combined `_clean.txt` message as usual, and for `isAdmin` attaches an inline `web_app` button:
   - **`🤖 To'g'ri javobni aniqlash`** → opens Mini App directly on `/ai-batch/<jobId>`.

### Step 2: Pre-AI Preview & Confirmation (Mini App)
1. Mini App loads the `draft` job via `POST /api/admin/ai-batches/get`.
2. Top Summary Card shows:
   - 📌 **Test nomi**
   - 📊 **Topilgan savollar soni** (e.g., `312 ta`)
   - 🔢 **Variantlar soni** (e.g., `4 ta variant`, plus warning badge if some questions differ)
   - 🧠 **Model:** `Claude Opus 5.5 (Batch)`
3. **Paginated Preview (reusing `Pagination` + `Card` + `MathText` pattern):**
   - Admin can browse through all parsed questions (`pageSize = 10`) before sending to AI.
4. Action button:
   - **`🚀 To'g'ri javobni aniqlash`** (`POST /api/admin/ai-batches/start`, with atomic `draft -> submitting -> in_progress` lock to prevent double-submit).

### Step 3: Batch Submission & Progress Screen (Mini App)
1. `start` endpoint chunks `questions` into groups of **25**, builds Anthropic Message Batch requests (`claude-opus-5-5`, `max_tokens: 4000`, cached `CLAUDE_SYSTEM_PROMPT`, `web_search_20260209` with `max_uses: 25`, `thinking: { type: "adaptive" }`, `output_config: { effort: "medium" }`), and calls `POST https://api.anthropic.com/v1/messages/batches`.
2. Updates `ai_batch_jobs`: `status = 'in_progress'`, `batch_id`, `total_chunks`.
3. Mini App switches to **Progress Screen**:
   - Shows `Batch ID`, test title, and `succeeded_chunks / total_chunks`.
   - **`🔄 Holatni tekshirish`** button (`POST /api/admin/ai-batches/sync`) + automatic polling every 12 seconds while open.
   - If Mini App is closed or internet drops, the batch continues on Anthropic's servers; Admin can return anytime via **Admin → 🤖 AI Batchlar** (or the Bot's inline button) to resume/check.
   - If the batch errors/expires, shows clear error + **`🔁 Qayta yuborish`** button.

### Step 4: Completion — Bot Quiz Card + Mini App Result & Preview (`QuizDetailView`)
1. When `processing_status === 'ended'`, `sync` fetches `batch.results_url` JSONL, parses `{ id, c, cf, s }`, merges answers (unresolved `c === -1` falls back to `0` with `cf = 0.0` flagged as `MANUAL_REVIEW`), and **idempotently creates the Quiz** via `createQuiz()` (`quiz_id` stored on `ai_batch_jobs`).
   - Because it uses `createQuiz(ownerId, ...)`, the quiz **automatically appears in Admin's "Testlarim" (`My Quizzes`)**!
2. **Bot notification:** Backend sends the ready **Quiz Card** (`PARSER_SUCCESS` + `getQuizCardKeyboard`) to the Admin's Telegram chat via `api.sendMessage`.
3. **Mini App Result Screen:**
   - Shows completion summary:
     - 🟢 **Ishonchli** (`cf >= 0.90`)
     - 🟡 **Shubhali** (`0.70 <= cf < 0.90`)
     - 🔴 **Qo'lda tekshirish** (`cf < 0.70`)
   - Action buttons:
     - **`🔍 Savollarni ko'rish (Preview)`** → opens `QuizDetailView` with **filter buttons** (`Barchasi` / `🟢 Ishonchli` / `🟡 Shubhali` / `🔴 Qo'lda tekshirish`) so Admin can inspect & edit any flagged question.
     - **`📄 * belgilangan .txt`** → downloads/sends marked `.txt`.
     - **`▶️ Testni boshlash`** → starts the quiz.

---

## 3. Database Schema (`tgcloud/schema.js` + Turso)
New table `ai_batch_jobs`:
- `id` (PK autoIncrement)
- `owner_id` (integer)
- `batch_id` (text, nullable in `'draft'`)
- `title` (text)
- `model` (text, `'claude-opus-5-5'`)
- `status` (text: `'draft' | 'submitting' | 'in_progress' | 'ended' | 'failed'`)
- `total_questions` (integer)
- `total_chunks` (integer)
- `succeeded_chunks` (integer, default `0`)
- `questions_json` (text)
- `result_meta_json` (text, `{ trusted, warning, manualReview, flaggedMap: { [orderIndex]: { cf, tier, searched } } }`)
- `quiz_id` (integer, nullable)
- `error_message` (text)
- `created_at`, `updated_at` (unixepoch)

---

## 4. Mini App Entry Points & Navigation
- **Bot Deep Link:** `web_app` button opens `${CONFIG.BOT.WEBAPP_URL}?startapp=ai_batch_<jobId>`, which `src/App.jsx` routes straight to `AiBatchView`.
- **Anytime Access:** `src/views/AdminView.jsx` includes a 4th tab **`🤖 AI Batch`** listing all `draft` / `submitting` / `in_progress` / `ended` / `failed` jobs; tapping any job opens `AiBatchView` (available anytime via **Profil → Admin Panel → AI Batch**).
- **My Quizzes:** Once finalized (`ended`), the created quiz automatically appears in **Testlarim (`MyQuizzesView`)**.

