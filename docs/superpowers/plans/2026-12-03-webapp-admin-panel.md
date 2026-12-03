# WebApp Admin Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Telegram WebApp ichida faqat adminlar uchun ko‘rinadigan, real Turso statistikasi, 7 kunlik custom SVG diagrammalar hamda qidiruv va sahifalashga ega Foydalanuvchilar va Guruhlar ro‘yxatini o‘z ichiga olgan Admin Panel yaratish.

**Architecture:** Mavjud `admin_service.js` va `group_service.js` qidiruv/7 kunlik trend funksiyalari bilan kengaytiriladi; ikkita admin-himoyalangan endpoint (`get_admin_dashboard.js`, `get_admin_entities.js`) va `get_initial_data.js` da `isAdmin` bayrog‘i qo‘shiladi. Frontendda `ProfileView` orqali ochiladigan lazy-loaded `AdminView` va tashqi kutubxonasiz custom SVG diagramma komponenti (`AdminCharts.jsx`) `ui-taste` anti-slop standartlari asosida quriladi.

**Tech Stack:** React 19, Vite 8, `@iconify/react`, Turso HTTP pipeline + Drizzle ORM fallback, Node native `assert` testlari.

**Spec:** `docs/superpowers/specs/2026-12-03-webapp-admin-panel-design.md`

## Global Constraints

- Faqat `CONFIG.ADMINS` (`isUserAdmin(callerId)`) dagi foydalanuvchilarga ruxsat; admin bo‘lmagan har qanday so‘rovga backend `EndpointError('Access denied', { code: 'FORBIDDEN' })` qaytaradi.
- Qamrov: faqat read-only Statistika, Foydalanuvchilar ro‘yxati (qidiruv + sahifalash), Guruhlar ro‘yxati (qidiruv + sahifalash). Bloklash, kanal sozlash va broadcast qo‘shilmaydi.
- Tashqi chart kutubxonasi (`recharts`, `chart.js`) o‘rnatilmaydi — barcha diagrammalar custom SVG bilan yoziladi.
- `ui-taste` intizomi: yagona accent (`--accent-primary`), neytral slate ranglar, `tabular-nums`, chrome’da emojisiz faqat `solar:*` ikonkalar, to‘liq loading/empty/error holatlari.
- `AdminView.jsx` `React.lazy` orqali yuklanadi, oddiy foydalanuvchilar bundle’ini og‘irlashtirmaydi.

## Review Focus

- Admin bo‘lmagan foydalanuvchi (`callerId` not in `CONFIG.ADMINS` yoki `callerId === 0`) `get_admin_dashboard` / `get_admin_entities` ni chaqirsa `FORBIDDEN` xatosi chiqishi va `get_initial_data` da `isAdmin: false` bo‘lishi.
- Qidiruv matni (`search`) SQL injection xavfisiz parametrli `LIKE` (yoki in-memory filter) bilan ishlashi, bo‘sh natijada xato bermasdan `items: [], total: 0` qaytarishi.
- `page < 0` yoki juda katta `page` kelsa xato bermasdan xavfsiz chegaralangan natija (`hasMore: false`) qaytarishi.
- 7 kunlik trend (`getAdminWeeklyTrends`) da ba’zi kunlarda 0 ta user/sessiya bo‘lsa ham 7 ta kunning hammasi ketma-ket `0` bilan to‘ldirilgan holda qaytishi (grafik sinmasligi uchun).
- `AdminCharts` da barcha qiymatlar `0` bo‘lgan holatda division-by-zero (`NaN` SVG koordinatalari) yuz bermasligi.

---

### Task 1: Backend Admin & Group Service Extensions + Weekly Trends

**Files:**
- Modify: `tgcloud/lib/services/admin_service.js:136-177` (va oxiriga `getAdminWeeklyTrends` qo‘shish)
- Modify: `tgcloud/lib/services/group_service.js:160-218`
- Test: `tests/test_webapp_admin_panel.mjs`

**Interfaces:**
- Consumes: `turso`, `db`, `users`, `quizSessions`, `groups`, `CONFIG`, `deduplicateGroups`
- Produces:
  - `getAdminWeeklyTrends(days = 7)` → `Promise<Array<{ dateKey: string, label: string, newUsers: number, sessions: number }>>`
  - `listUsers(page = 0, pageSize = CONFIG.PAGINATION.USERS, search = '')` → `Promise<Array<{ telegramId, firstName, lastName, username, isBlocked, createdAt }>>`
  - `getUsersCount(search = '')` → `Promise<number>`
  - `listGroups(page = 0, pageSize = CONFIG.PAGINATION.GROUPS || 20, search = '')` → `Promise<Array<{ groupId, title, username, addedBy, isActive, createdAt }>>`
  - `getGroupsCount(search = '')` → `Promise<number>`

- [ ] **Step 1: Write failing test for weekly trends and search/pagination helpers**

`tests/test_webapp_admin_panel.mjs` faylini yaratib, `getAdminWeeklyTrends`, `listUsers` / `getUsersCount` (search bilan), `listGroups` / `getGroupsCount` (search bilan) ni tekshiruvchi test yozing.

- [ ] **Step 2: Run test to verify it fails**

Run: `node tests/test_webapp_admin_panel.mjs`  
Expected: FAIL (`getAdminWeeklyTrends is not exported` yoki `search` parametri hisobga olinmaydi).

- [ ] **Step 3: Implement `getAdminWeeklyTrends` and `search` filtering in `admin_service.js` and `group_service.js`**

- `admin_service.js`:
  - `listUsers(page, pageSize, search = '')` va `getUsersCount(search = '')`: `search.trim()` bo‘sh bo‘lmasa `%term%` parametrli `WHERE (LOWER(COALESCE(first_name,'')) LIKE ? OR LOWER(COALESCE(last_name,'')) LIKE ? OR LOWER(COALESCE(username,'')) LIKE ? OR CAST(telegram_id AS TEXT) LIKE ?)` qo‘shish (Drizzle fallback uchun ham `.toLowerCase().includes()` filtri). `is_blocked as isBlocked` ni ham qaytarish.
  - `getAdminWeeklyTrends(days = 7)`: UTC+5 (`+ 5 * 3600`) bo‘yicha oxirgi `days` kunlik massiv yasab, `users` (`created_at >= cutoff`) va `quiz_sessions` (`started_at >= cutoff`) dan kunlik guruhlab to‘ldirish.
- `group_service.js`:
  - `filterGroupsBySearch(list, search)` helper qo‘shib `getGroupsCount(search)` va `listGroups(page, pageSize, search)` da dublikatdan tozalangan ro‘yxatni `title`, `username`, `groupId` bo‘yicha filtrlash.

- [ ] **Step 4: Run test to verify it passes**

Run: `node tests/test_webapp_admin_panel.mjs`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tgcloud/lib/services/admin_service.js tgcloud/lib/services/group_service.js tests/test_webapp_admin_panel.mjs
git commit -m "feat(admin): add weekly trends and search-filtered user/group queries"
```

---

### Task 2: Admin Endpoints & `get_initial_data` `isAdmin` Flag

**Files:**
- Modify: `tgcloud/endpoints/get_initial_data.js:1-20,109-126,211-228`
- Create: `tgcloud/endpoints/get_admin_dashboard.js`
- Create: `tgcloud/endpoints/get_admin_entities.js`
- Test: `tests/test_webapp_admin_panel.mjs`

**Interfaces:**
- Consumes: `isUserAdmin`, `getBotStatistics`, `getAdminWeeklyTrends`, `listUsers`, `getUsersCount`, `listGroups`, `getGroupsCount`, `EndpointError`
- Produces:
  - `get_initial_data`: javobda `isAdmin: boolean` (`user.isAdmin` va top-level `isAdmin`)
  - `get_admin_dashboard(input, ctx)` → `{ stats, weeklyTrends }` (faqat adminga, aks holda `FORBIDDEN`)
  - `get_admin_entities({ type, page, pageSize, search }, ctx)` → `{ items, total, page, pageSize, hasMore }` (faqat adminga, aks holda `FORBIDDEN`)

- [ ] **Step 1: Add failing endpoint authorization & payload tests to `tests/test_webapp_admin_panel.mjs`**

Oddiy user (`callerId: 999999`) va mehmon (`callerId: 0`) uchun `FORBIDDEN` xatosini, admin (`CONFIG.ADMINS[0]`) uchun esa to‘g‘ri JSON tuzilmasini tekshiruvchi testlar qo‘shish.

- [ ] **Step 2: Run test to verify it fails**

Run: `node tests/test_webapp_admin_panel.mjs`  
Expected: FAIL (`Cannot find module .../get_admin_dashboard.js`).

- [ ] **Step 3: Implement `get_admin_dashboard.js`, `get_admin_entities.js`, and update `get_initial_data.js`**

- `get_initial_data.js`: `isUserAdmin` import qilib, `isAdmin: false` (mehmon) va `isAdmin: isUserAdmin(userId)` (Turso hamda Drizzle javoblariga) qo‘shish.
- `get_admin_dashboard.js`: `callerId` ni tekshirish, `Promise.all([getBotStatistics(), getAdminWeeklyTrends(7)])` qaytarish.
- `get_admin_entities.js`: `callerId` ni tekshirish, `type === 'groups'` bo‘lsa `listGroups` + `getGroupsCount`, aks holda `listUsers` + `getUsersCount` ni parallel chaqirib `{ items, total, page, pageSize, hasMore }` qaytarish.

- [ ] **Step 4: Run tests**

Run: `node tests/test_webapp_admin_panel.mjs`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tgcloud/endpoints/get_initial_data.js tgcloud/endpoints/get_admin_dashboard.js tgcloud/endpoints/get_admin_entities.js tests/test_webapp_admin_panel.mjs
git commit -m "feat(admin): add protected admin dashboard and entities endpoints"
```

---

### Task 3: Frontend API Service & Multi-language Copy (`i18n`)

**Files:**
- Modify: `src/constants/endpoints.js:20-25`
- Modify: `src/services/quizService.js:1-36,110-122`
- Modify: `src/i18n/locales/uz.js`, `src/i18n/locales/ru.js`, `src/i18n/locales/en.js`
- Test: `tests/test_keyboards_i18n.mjs` (yoki `tests/test_webapp_admin_panel.mjs` ichida key parity tekshiruvi)

**Interfaces:**
- Produces:
  - `EP_GET_ADMIN_DASHBOARD = 'get_admin_dashboard'`
  - `EP_GET_ADMIN_ENTITIES = 'get_admin_entities'`
  - `fetchAdminDashboard()`
  - `fetchAdminEntities({ type, page, pageSize, search })`
  - 3 tilda barcha `ADMIN_*` i18n kalitlari

- [ ] **Step 1: Add i18n parity check for new `ADMIN_*` keys in `tests/test_webapp_admin_panel.mjs`**

`uz.js`, `ru.js`, `en.js` fayllarida barcha `ADMIN_PANEL_*` kalitlari mavjudligini tekshiruvchi test yozish.

- [ ] **Step 2: Run test to verify it fails**

Run: `node tests/test_webapp_admin_panel.mjs`  
Expected: FAIL (missing `ADMIN_PANEL_*` keys).

- [ ] **Step 3: Add endpoint constants, `quizService` functions, and `uz/ru/en` locale keys**

- `src/constants/endpoints.js`, `src/services/quizService.js` yangilash.
- `uz.js`, `ru.js`, `en.js` ga admin panel sarlavhalari, tablar, KPI labellar, grafik labellar, qidiruv placeholderlari, bo‘sh holat va sahifalash matnlarini qo‘shish.

- [ ] **Step 4: Run test to verify it passes**

Run: `node tests/test_webapp_admin_panel.mjs`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/constants/endpoints.js src/services/quizService.js src/i18n/locales/uz.js src/i18n/locales/ru.js src/i18n/locales/en.js tests/test_webapp_admin_panel.mjs
git commit -m "feat(admin): add WebApp admin API client and uz/ru/en translations"
```

---

### Task 4: Custom SVG Charts (`AdminCharts.jsx`) & `AdminView.jsx` (`ui-taste` Compliant)

**Files:**
- Create: `src/components/admin/AdminCharts.jsx`
- Create: `src/views/AdminView.jsx`
- Modify: `src/views/ProfileView.jsx:14-45`
- Modify: `src/App.jsx:13-38,240-360`
- Test: `tests/test_webapp_admin_panel.mjs`

**Interfaces:**
- Consumes: `fetchAdminDashboard`, `fetchAdminEntities`, `Card`, `Badge`, `Icon`, `useTranslation`, `useTelegram`
- Produces:
  - `AdminCharts`: `<WeeklyTrendChart data={weeklyTrends} />` (interaktiv kun tanlash + 0-qiymat himoyasi) va `<ActiveDistributionBar stats={stats} />`
  - `AdminView`: `{ onBack }` prop’i bilan 3 tab (`stats` | `users` | `groups`), skeleton loading, empty state, error retry, debounced search, pagination
  - `ProfileView`: `{ initialData, onOpenAdmin }` — faqat `initialData?.isAdmin` bo‘lsa Admin Panel kirish kartasi/tugmasi ko‘rinadi

- [ ] **Step 1: Add zero-safe chart geometry helper test in `tests/test_webapp_admin_panel.mjs`**

Barcha kunlar `0` bo‘lganda ham koordinatalar `NaN` chiqmasligini tekshiruvchi unit test qo‘shish (chart math helper eksport qilinadi).

- [ ] **Step 2: Run test to verify it fails**

Run: `node tests/test_webapp_admin_panel.mjs`  
Expected: FAIL (`AdminCharts.jsx` topilmadi).

- [ ] **Step 3: Implement `AdminCharts.jsx`, `AdminView.jsx`, and wire `ProfileView.jsx` + `App.jsx`**

- `AdminCharts.jsx`:
  - `buildTrendPoints(data, width, height, padding)` sof yordamchi funksiya (`Math.max(1, maxVal)` bilan zero-safe).
  - 7 kunlik dual-series SVG chart (Yangi foydalanuvchilar — `--accent-primary`, Sessiyalar — `--color-success`), bosilganda kunlik aniq sonlarni yuqorida ko‘rsatish.
  - Jonli faollik segmented bar (Bot shaxsiy, Bot guruh, WebApp solo, Live Room) + aniq foiz va `tabular-nums` legend.
- `AdminView.jsx`:
  - Yuqori header (`onBack` tugmasi + sarlavha + refresh ikonkasi).
  - 3 ta segmented tab (`Statistika`, `Foydalanuvchilar`, `Guruhlar`).
  - Statistika: 2×2 KPI grid + `WeeklyTrendChart` + `ActiveDistributionBar`.
  - Foydalanuvchilar / Guruhlar: qidiruv inputi (`300ms` debounce), skeleton loader, ixcham qatorlar (`tabular-nums` ID va sana), `Oldingi / Keyingi` sahifalash, empty/error holatlari.
- `ProfileView.jsx` va `App.jsx`: `initialData?.isAdmin` bo‘lganda Admin Panel tugmasini ko‘rsatish va lazy-loaded `AdminView` ni ochish.

- [ ] **Step 4: Run full verification (all tests + Vite production build)**

Run: `node tests/run_all.mjs && npm run build`  
Expected: `38 passed, 0 failed` (yangi test bilan) va `vite build` xatosiz yakunlanishi.

- [ ] **Step 5: Commit**

```bash
git add src/components/admin/AdminCharts.jsx src/views/AdminView.jsx src/views/ProfileView.jsx src/App.jsx tests/test_webapp_admin_panel.mjs
git commit -m "feat(webapp): implement AdminView with custom SVG charts and user/group directory"
```

