# Queasy Bot — Yagona Obuna va TezCheck Monetizatsiya Amalga Oshirish Rejasi

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Queasy Bot va Mini App uchun yagona Pro obuna (`1/3/7` kun, ichida `1/2/5` AI test limiti va `500` savol cheklovi), TezCheck `v1` (`POST /bills` + `POST /bills/{bill}` + cron polling) to'lov tizimi, promokodlar hamda `admin_only` / `public` Dev/Prod rollout rejimini joriy etish.

**Architecture:** Barcha obuna holati, to'lov hisoblari (`payment_bills`), promokodlar (`promo_codes`, `promo_redemptions`) va rollout sozlamalari (`bot_settings.subscription_rollout_mode`) Turso bazasida saqlanadi. `tgcloud` tashqi webhook qabul qilmagani uchun to'lov tasdiqlash `POST /bills/{bill}` (foydalanuvchi tugmasi / Mini App qaytishi + 2 daqiqalik Cron) orqali bajariladi va atomik `WHERE status = 'pending'` yangilash bilan ikki marta berilishdan himoyalanadi.

**Tech Stack:** Node.js (ESM), `@tgcloud` Serverless SDK, Turso (`@libsql/client`), React + Vite Mini App.

**Spec:** [subscription_monetization_spec.md](file:///C:/Users/Islombek/.gemini/antigravity/brain/1ca9eeb2-3b7a-4648-b4bb-8e27eae3d2f6/subscription_monetization_spec.md)

## Global Constraints

- Tariflar: `1 kun = 8 000 so'm` (`1` AI), `3 kun = 18 000 so'm` (`2` AI), `7 kun = 39 000 so'm` (`5` AI).
- Bepul limit: Yangi foydalanuvchiga `3` ta boshlang'ich bepul test + har bir foydalanuvchiga kuniga `1` ta bepul test (`UTC+5` Toshkent vaqti bo'yicha).
- Guruh qoidasi: Guruhda testni boshlagan odam (host) obunali bo'lsa, guruhdagi qatnashchilar obunasiz ham o'ynay oladi.
- AI cheklovi: Har bir AI so'rovida maksimal `500` ta savol qayta ishlanadi (`500` dan ortig'i avtomatik olib tashlanadi).
- Dev/Prod flag: Default `subscription_rollout_mode = 'admin_only'` (faqat adminlarga ko'rinadi va ishlaydi); Admin paneldan `public` ga o'tkazilgach hammaga yoqiladi.
- i18n parity: `UZ`, `RU`, `EN` kalitlari `test_messages_parity.mjs` dan 100% o'tishi shart.

## Review Focus

- **Ikki marta berilish (Double-grant race):** Foydalanuvchi `"✅ To'lovni tekshirish"` tugmasini 2 marta bossa yoki Cron bilan bir vaqtga to'g'ri kelsa, `UPDATE payment_bills SET status = 'paid' WHERE bill_id = ? AND status = 'pending'` faqat `rowsAffected === 1` bo'lgandagina `grantSubscription` chaqiradi.
- **500+ savolli AI fayl:** `550` savolli fayl yuborilganda AI xato bermasdan faqat birinchi `500` ta savolni oladi va foydalanuvchiga `50` ta savol kesilgani haqida aniq ogohlantirish chiqaradi.
- **AI xatoligida kvota kuymasligi:** AI batch muvaffaqiyatsiz tugasa (`status = 'failed'`), `ai_quota_remaining` kamaymasligi kerak.
- **Dev/Prod izolyatsiyasi:** `subscription_rollout_mode === 'admin_only'` paytida oddiy foydalanuvchilar `3+1` limitga ham, paywall ga ham umuman tushmaydi.
- **TezCheck `payment_url` bir martalikligi:** `POST /bills` qaytargan `payment_url` darhol `payment_bills` ga saqlanadi; bir xil foydalanuvchi 10 daqiqa ichida bir xil tarifni qayta bossa, mavjud `pending` havola qayta beriladi.

---

### Task 1: Config, Turso Schema & `subscription_service.js`

**Files:**
- Modify: `tgcloud/lib/constants/config.js`
- Create: `tgcloud/lib/services/subscription_service.js`
- Test: `tests/test_subscription_service.mjs`

- [ ] **Step 1:** `tests/test_subscription_service.mjs` faylini yozib, `checkQuizAccess` (`admin_only` vs `public`, `3` ta boshlang'ich + `1` ta kunlik bepul, aktiv obuna), `grantSubscription` (muddat va AI kvota jamlanishi), `consumeAiQuota`, `redeemPromoCode` (`max_uses` va `expires_at`) testlarini yozing.
- [ ] **Step 2:** `node tests/test_subscription_service.mjs` ni ishga tushirib fail bo'lishini tekshiring.
- [ ] **Step 3:** `tgcloud/lib/constants/config.js` ga `SUBSCRIPTION` konfiguratsiyasini va `tgcloud/lib/services/subscription_service.js` ga jadval yaratish + barcha servis funksiyalarini yozing.
- [ ] **Step 4:** `node tests/test_subscription_service.mjs` va `node tests/test_syntax.mjs` ni ishga tushirib 100% o'tishini tekshiring.
- [ ] **Step 5:** Commit: `feat(sub): add subscription_service, Turso schema, promo codes, and rollout mode`.

---

### Task 2: TezCheck v1 Integration & Pending Bill Poller

**Files:**
- Create: `tgcloud/lib/services/tezcheck_service.js`
- Create: `tgcloud/tasks/poll_pending_bills.js`
- Modify: `tgcloud.jsonc` (2 daqiqalik schedule qo'shish)
- Test: `tests/test_tezcheck_service.mjs`

- [ ] **Step 1:** `tests/test_tezcheck_service.mjs` da `createBill` (`amount_minor` tiyinda, `Idempotency-Key`, pending reuse), `verifyBill` (`paid` bo'lganda atomik `grantSubscription` va double-grant himoyasi) testlarini yozing.
- [ ] **Step 2:** `node tests/test_tezcheck_service.mjs` fail bo'lishini tekshiring.
- [ ] **Step 3:** `tgcloud/lib/services/tezcheck_service.js` ni `https://api.tezcheck.uz/api/merchant/v1` (`POST /bills`, `POST /bills/{bill}`) bo'yicha yozing; `tgcloud/tasks/poll_pending_bills.js` va `tgcloud.jsonc` ni ulang.
- [ ] **Step 4:** `node tests/test_tezcheck_service.mjs` va `node tests/test_syntax.mjs` o'tishini tekshiring.
- [ ] **Step 5:** Commit: `feat(payments): add TezCheck v1 bill creation, verification, and cron poller`.

---

### Task 3: Bot Paywall, Promo Commands & 500-Question AI Cap

**Files:**
- Modify: `tgcloud/lib/constants/locales/uz.js`, `ru.js`, `en.js`
- Modify: `tgcloud/lib/keyboards/inline.js`
- Modify: `tgcloud/lib/services/ai_batch_service.js` (`500` savol kesish + `consumeAiQuota`)
- Modify: `tgcloud/handlers/message.js` & `tgcloud/handlers/callback_query.js`

- [ ] **Step 1:** `uz.js`, `ru.js`, `en.js` ga obuna imkoniyatlari ro'yxati, tarif tugmalari, promokod va `500` savol cheklovi xabarlarini qo'shing; `node tests/test_messages_parity.mjs` o'tishini tekshiring.
- [ ] **Step 2:** `tgcloud/lib/keyboards/inline.js` ga `getSubscriptionKeyboard` (`1/3/7` kun, `🎟 Promokod kiritish`, `💳 To'lash`, `✅ To'lovni tekshirish`) qo'shing.
- [ ] **Step 3:** `ai_batch_service.js` da `500` ta savoldan ortig'ini kesish va muvaffaqiyatli yakunda `consumeAiQuota` chaqirishni qo'shing (`enforced === true` bo'lganda).
- [ ] **Step 4:** `message.js` va `callback_query.js` da shaxsiy test, guruh testi (host tekshiruvi), xatolar ustida ishlash va AI tugmalarini `checkQuizAccess` / `checkAiQuota` bilan himoyalang, `/pro` va `/promo` ni ulang.
- [ ] **Step 5:** `node tests/test_syntax.mjs` va `node tests/test_messages_parity.mjs` ni tekshirib commit qiling.

---

### Task 4: Mini App Subscription Modal, Endpoint & Admin Dev/Prod Panel

**Files:**
- Create: `tgcloud/endpoints/subscription.js`
- Modify: `tgcloud/endpoints/get_initial_data.js`, `start_solo_session.js`, `create_live_room.js`, `create_tournament.js`
- Create: `src/components/subscription/SubscriptionModal.jsx`
- Modify: `src/services/quizService.js`, `src/views/ProfileView.jsx`, `src/views/AdminView.jsx`, `src/App.jsx`
- Modify: `src/i18n/locales/{uz,ru,en}.js`

- [ ] **Step 1:** `tgcloud/endpoints/subscription.js` ni (`status`, `create_bill`, `check_bill`, `redeem_promo`, `admin_set_rollout`, `admin_list_promos`, `admin_create_promo`) yarating va `get_initial_data.js` ga `subscription` obyektini qo'shing.
- [ ] **Step 2:** `start_solo_session.js`, `create_live_room.js`, `create_tournament.js` ga `checkQuizAccess` himoyasini qo'shing.
- [ ] **Step 3:** Mini App da `SubscriptionModal.jsx` (tariflar, imkoniyatlar ro'yxati, TezCheck to'lov havolasi, `"To'lovni tekshirish"`, promokod kiritish) yarating, `ProfileView.jsx` va `App.jsx` ga ulang.
- [ ] **Step 4:** `AdminView.jsx` ga **Dev/Prod Rollout (`admin_only` ↔ `public`)** tugmasi va **Promokodlar boshqaruvi** bo'limini qo'shing.
- [ ] **Step 5:** `node tests/test_syntax.mjs`, `node tests/test_messages_parity.mjs`, `npm run build` o'tishini tekshiring, `graphify update .`, commit, push va `npm run deploy` qiling.

