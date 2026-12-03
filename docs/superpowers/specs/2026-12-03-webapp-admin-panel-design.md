# WebApp Admin Panel — Dizayn Spetsifikatsiyasi

**Sana:** 2026-12-03  
**Loyiha:** `Queasy_uz_Bot`  
**Holat:** Qoralama (Tasdiqlash kutilmoqda)

---

## 1. Maqsad va Qamrov (Scope)

Hozirda Telegram bot ichida mavjud bo‘lgan Admin Panel’ning **analitika va monitoring** qismini Telegram WebApp ichiga olib chiqish.

### Qamrovga kiradi:
- Faqat `CONFIG.ADMINS` ro‘yxatidagi adminlar uchun WebApp ichida kirish nuqtasi (`ProfileView` orqali) va alohida `AdminView`.
- **Statistika tabi:**
  - 4 ta asosiy KPI karta (Foydalanuvchilar + bugungi `+N`, Faol guruhlar, Jami testlar, Jami va hozirgi faol sessiyalar).
  - 7 kunlik o‘sish dinamikasi (yangi foydalanuvchilar va boshlangan sessiyalar) uchun interaktiv custom SVG diagramma.
  - Hozirgi jonli faollik taqsimoti (Bot shaxsiy, Bot guruh, WebApp solo, Live Room) uchun segmented progress bar.
- **Foydalanuvchilar tabi:** Qidiruv (ism, `@username`, Telegram ID) va sahifalash (`20` tadan) bilan foydalanuvchilar ro‘yxati.
- **Guruhlar tabi:** Qidiruv (nomi, `@username`, guruh ID) va sahifalash (`20` tadan) bilan dublikatsiz faol guruhlar ro‘yxati.

### Qamrovga kirmaydi (kelajakda alohida qo‘shilishi mumkin):
- Foydalanuvchilarni bloklash/ochish, majburiy obuna kanallarini boshqarish, media kanal sozlash va ommaviy xabar tarqatish (broadcast).

---

## 2. Xavfsizlik va Autentifikatsiya

1. **`get_initial_data.js`:**
   - `isUserAdmin(userId)` natijasini `user.isAdmin` (yoki `isAdmin: Boolean(...)`) ko‘rinishida qaytaradi.
   - Mehmon (`userId === 0`) uchun `isAdmin: false`.
2. **Backend Endpoint Himoyasi:**
   - Har bir admin endpoint (`get_admin_dashboard.js`, `get_admin_entities.js`) kirishda `const callerId = ctx?.initData?.user?.id ? Number(ctx.initData.user.id) : 0;` ni oladi.
   - `if (!isUserAdmin(callerId)) throw new EndpointError('Access denied', { code: 'FORBIDDEN' });` bilan qat’iy bloklaydi.
   - Oddiy foydalanuvchi UI ni chetlab endpointni chaqirsa ham ma’lumot olmaydi.

---

## 3. Backend Arxitekturasi

### 3.1. Servislar (`tgcloud/lib/services/`)
- **`admin_service.js`:**
  - `getBotStatistics()` — mavjud KPI metrikalari qayta ishlatiladi.
  - `getAdminWeeklyTrends(days = 7)` — Turso (`users.created_at` va `quiz_sessions.started_at`, UTC+5 Toshkent vaqtiga moslangan sana kesimida) va lokal Drizzle DB fallback orqali oxirgi 7 kunlik kunlik yangi foydalanuvchilar va sessiyalar sonini qaytaradi.
  - `listUsers(page, pageSize, search = '')` va `getUsersCount(search = '')` — ixtiyoriy `search` filtri (`first_name`, `last_name`, `username`, `CAST(telegram_id AS TEXT)` bo‘yicha `LIKE`).
- **`group_service.js`:**
  - `listGroups(page, pageSize, search = '')` va `getGroupsCount(search = '')` — mavjud `deduplicateGroups()` dan o‘tgan faol guruhlarni `search` (title, username, groupId) bo‘yicha filtrlash va sahifalash.

### 3.2. Endpointlar (`tgcloud/endpoints/`)
- **`get_admin_dashboard.js`:**
  - `Promise.all([getBotStatistics(), getAdminWeeklyTrends(7)])` ni chaqiradi.
  - Qaytaradi: `{ stats, weeklyTrends }`.
- **`get_admin_entities.js`:**
  - Kirish: `{ type: 'users' | 'groups', page = 0, pageSize = 20, search = '' }`.
  - Qaytaradi: `{ items, total, page, pageSize, hasMore }`.

---

## 4. Frontend Arxitekturasi va `ui-taste` Standartlari

### 4.1. Navigatsiya va Fayllar
- `src/constants/endpoints.js`: `EP_GET_ADMIN_DASHBOARD`, `EP_GET_ADMIN_ENTITIES`.
- `src/services/quizService.js`: `fetchAdminDashboard()`, `fetchAdminEntities({ type, page, search })`.
- `src/views/ProfileView.jsx`: faqat `initialData?.isAdmin` bo‘lganda ko‘rinadigan **"Admin Panel"** tugmasi (`onOpenAdmin` callback orqali).
- `src/App.jsx`: `React.lazy(() => import('./views/AdminView.jsx'))` — faqat admin ochganda yuklanadi, oddiy foydalanuvchilar bundle’iga ta’sir qilmaydi.
- `src/views/AdminView.jsx` (va zarur bo‘lsa `src/components/admin/AdminCharts.jsx`): Admin Panel UI.
- `src/i18n/locales/{uz,ru,en}.js`: barcha Admin Panel matnlari 3 tilda.

### 4.2. `ui-taste` Anti-Slop Qoidalari
- **Yagona Accent:** `--accent-primary` (`#6366f1`) asosiy interaktiv rang, semantik holatlar uchun `--color-success` va `--color-warning`.
- **Tipografiya va Raqamlar:** Barcha sonli ko‘rsatkichlarda `font-variant-numeric: tabular-nums`.
- **Ikonkalar:** Chrome elementlarida emojisiz faqat `solar:*` ikonkalar (`@iconify/react`).
- **Radius Shkalasi:** `--radius-md` (kartalar), `--radius-sm` (input va ichki bloklar), `--radius-full` (tablar/badge).
- **To‘liq Holatlar (States):**
  - *Loading:* yakuniy layout shakliga mos skeleton bloklar.
  - *Empty:* qidiruvda natija chiqmasa aniq bo‘sh holat xabari.
  - *Error:* tarmoq xatosida inline xato va "Qayta urinish" tugmasi.

### 4.3. Diagrammalar (Custom SVG — Tashqi kutubxonasiz)
1. **7 kunlik o‘sish grafigi (Dual-metric SVG Area/Bar Chart):**
   - Kunlar bo‘yicha *Yangi foydalanuvchilar* va *Sessiyalar* soni.
   - Har bir kun nuqtasiga/ustuniga bosilganda yuqorida aniq sana va raqamlar ko‘rsatiladi (`selectedDayIndex` state).
   - Gorizontal yordamchi chiziqlar (`--surface-border`) va toza o‘q yorliqlari.
2. **Jonli faollik taqsimoti (Segmented Bar + Legend):**
   - 4 ta segment: Bot shaxsiy, Bot guruh, WebApp solo, WebApp Live.
   - Har bir segmentning aniq soni va umumiy faol sessiyadagi ulushi (%).

---

## 5. Tekshiruv va Testlar
- Backend unit/integration testlari: admin ruxsati (`FORBIDDEN` oddiy userga, `200` adminga), `getBotStatistics`, `getAdminWeeklyTrends`, `listUsers` / `listGroups` qidiruv va sahifalash.
- Frontend build: `npm run build` xatosiz o‘tishi va `node tests/run_all.mjs` barcha testlar yashil bo‘lishi.

