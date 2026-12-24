# Queasy Mini App — To'liq Texnik va UI/UX Audit Hisoboti

**Tekshiruv doirasi:** `src/` ostidagi barcha sahifalar (17 ta view), umumiy komponentlar, navigatsiya, API/kesh qatlami, kontekstlar va CSS tokenlar (`systematic-debugging` + `ui-taste` asosida).  
**Holat:** Faqat o'qib tekshirildi, kodga o'zgartirish kiritilmadi.

---

## 1. P0 — Jiddiy funksional buglar (oqim buzilishi va noto'g'ri natija)

1. **Qayta urinishda cheksiz `HomeSkeleton` qotib qolishi** — `src/App.jsx:129-146, 623-641`
   - Boshlang'ich yuklash xato berganda `BTN_REFRESH` tugmasi `setLoading(true); refreshData();` chaqiradi, lekin `refreshData()` ichida `setLoading(false)` umuman yo'q. Agar `initialData` `null` bo'lib qayta urinish ham xato bersa, foydalanuvchi tugmasiz `HomeSkeleton` da qolib ketadi.
2. **Tournament / LiveRoom ichidan `SubscriptionView` ochilmay qolishi** — `src/App.jsx:376-384, 390-470`
   - `ArenaView` dan `onSubscriptionRequired` chaqirilganda `showSubView(true)` qilinadi, lekin `activeTournamentCode`, `activeRoomCode`, `activeLiveRoomCode` tozalanmaydi. `renderActiveView()` esa ularni `showSubView` dan oldin tekshiradi — natijada obuna oynasi o'rniga yana o'yin sahifasi ochiladi.
3. **`MyAiBatchesView -> AiBatchView -> QuizDetailView` o'tishida `QuizDetailView` ko'rinmasligi** — `src/App.jsx:473-509, 552-571`
   - `AiBatchView` dan `onInspectQuiz` bosilganda `activeAiBatchId(null)` va `inspectQuizId(qid)` qilinadi, lekin `showMyAiBatchesView` `true` holatida qoladi. `if (showMyAiBatchesView && !activeAiBatchId)` sharti `if (inspectQuizId)` dan oldin turgani uchun `QuizDetailView` o'rniga `MyAiBatchesView` ga qaytib ketadi.
4. **0-savolli testda `ArenaView` taymeri fon rejimida ishlab, soxta natija yuborishi** — `src/views/ArenaView.jsx:310-337, 659-725`
   - `questions.length === 0` bo'lib "Test bo'sh" kartochkasi ko'rinib tursa ham taymer ishga tushadi; 3 marta taymautdan keyin `isFinished = true` bo'lib, `submitSoloResult` ga `correctCount: 0` yuboriladi.
5. **`ArenaView` dan chiqqandan keyin ham `setTimeout` ishlashi va taymaut savollari xatolarga yozilmasligi** — `src/views/ArenaView.jsx:296-322, 471-490`
   - `handleTimeout` va `handleSelectOption` dagi `1000/1200ms` taymerlar unmount/chiqishda tozalanmaydi; shuningdek vaqt tugagan savollar `failedQuestionsRef.current` ga qo'shilmagani uchun "Xatolar ustida ishlash" ga tushmaydi.
6. **Telegram `BackButton` steki buzilishi** — `src/context/TelegramContext.jsx:86-101`, `src/views/ArenaView.jsx:549`, `src/views/FlashcardsView.jsx:115`, `src/components/common/Modal.jsx:29-38`
   - `ArenaView` va `FlashcardsView` cleanup da `backButton.hide()` ni argument (callback) siz chaqiradi; bu esa ustida ochiq turgan `Modal` ning handlerini stekdan o'chirib yuboradi. `BottomDrawer.jsx` esa `backButton` ga umuman ulanmagan.
7. **`api.js` da xato bo'lgan endpointlar `{ ok: true, success: false }` qaytarishi** — `src/services/api.js:56-57, 95-180`
   - `getCleanDefaults` `switch` ro'yxatida yo'q endpointlar (`flashcards`, `subscription`, `create_live_room`, `create_tournament`, `get_admin_*` va h.k.) uchun `{ ok: true }` qaytaradi; taymaut/xatoda esa `res?.ok` ni tekshiradigan joylar muvaffaqiyat deb adashishi mumkin.
8. **Promokod ishlatilgandan keyin ham `SubscriptionView` eski to'lovni polling qilaverishi** — `src/views/SubscriptionView.jsx:148-165, 318`
   - Foydalanuvchi hisob (bill) yaratib, keyin promokod bilan Pro olsa, `pendingBill` tozalanmaydi va har 5 soniyada `checkSubscriptionBill` chaqirilib turadi.
9. **`AdminView` da `selectedDistCat` "Ortga" tugmasini ushlab qolishi** — `src/views/AdminView.jsx:145-158, 332-339`
   - `stats` tabida taqsimot kategoriyasi ochiq turib boshqa tabga o'tilsa `selectedDistCat` tozalanmaydi va boshqa tabda ham Back tugmasi avval o'sha yashirin kategoriyani yopadi.

---

## 2. P1 — Ma'lumot, kesh, xatolik holatlari va race conditionlar

1. **Tarmoq xatosini "Bo'sh / Hammasi hal qilindi" deb aldash:**
   - `MistakesView.jsx:15, 18-31, 124-166`: API xato bersa `count: 0` qoladi va yashil "Xatolar yo'q" ekrani chiqadi.
   - `LeaderboardView.jsx:29-39`: Kesh bo'lmaganda xato bo'lsa `LEADERBOARD_EMPTY` chiqadi, retry yo'q.
   - `MyAiBatchesView.jsx:40-68`: `loadJobs` xatoda `[]` qo'yadi (`AI_BATCH_LIST_EMPTY`); `handleConfirmDelete` da `catch` yo'q.
   - `QuizDetailView.jsx:43-55` va `QuizModeModal.jsx:61-85`: `fetchQuizDetail` xatosi `ERR_QUIZ_EMPTY` sifatida ko'rinadi (`QuizModeModal` va `QuestionInspectorModal` eski `quizData` ni ochilishda tozalamaydi).
   - `AdminSubscriptionTab.jsx:113-214, 372-385, 495-507, 745-762, 847-876, 937-956`: Ko'plab amallar `catch` siz yoki `.catch(() => null)` bilan jim o'tib ketadi, foydalanuvchiga xato ko'rsatilmaydi.
2. **`MyQuizzesView.jsx:20-23` — oxirgi element o'chirilganda bo'sh sahifada qolib ketish:**
   - Oxirgi sahifadagi bitta test o'chirilsa `currentPage` kamaytirilmaydi; `<Pagination />` yashirinadi (`totalPages <= 1`), foydalanuvchi esa bo'sh ro'yxatni ko'rib qoladi.
3. **`KiutView.jsx:21-37, 63-70, 82-88` — qidiruv poygasi va soxta "Saqlangan":**
   - Har bir harfda debounce va abort/requestId siz so'rov ketadi; 1 harf yozilganda breadcrumb yashirinadi lekin qidiruv ishlamaydi; `isQuizSaved` faqat `title` bo'yicha solishtirgani uchun bir xil nomli shaxsiy test bo'lsa KIUT testi ham saqlangan deb ko'rinadi.
4. **`App.jsx:180-226` — `focus` + `visibilitychange` dublikat so'rovi:**
   - Mini Appga qaytganda ikkala hodisa ketma-ket ishlab parallel `fetchInitialData()` zanjirlarini ishga tushiradi (`inFlight` himoyasi yo'q).
5. **`App.jsx:158, 280` — keshga `sanitizeCacheData` siz yozish:**
   - `handleQuizSaved` va `handleCheckSubscription` `localStorage` ga `isAdmin: true` ni yozib yuboradi (o'qishda filtrlanadi, lekin yozishda bir xil emas).
6. **`TelegramContext.jsx:16-29` — shaxsiy ID fallback:**
   - Telegram `initDataUnsafe.user` bo'lmagan muhitda `id: 0` o'rniga `8756078762` (`Islombek`) qo'yilib qolgan.
7. **`GroupHostView.jsx:29-46` va `LiveRoomView.jsx:62-78, 101-131`:**
   - `GroupHostView` da har 10 soniyada `setLoading(true)` bo'lib refresh ikonka aylanib turadi; `LiveRoomView` da 2.5s fon pollingi optimistik `Ready` holatini vaqtincha orqaga qaytarib qo'yishi mumkin.
8. **`QuizCreatorView.jsx:53-59, 145-174`:**
   - Ko'p sahifali (`pageSize = 10`) tahrirlashda HTML5 `required` faqat joriy sahifani tekshiradi, JS xato esa o'sha savol sahifasiga o'tmaydi va yuqoriga scroll qilmaydi; bo'sh variant `correctOptionId` bo'lsa `0` ga jimgina qaytadi; Ortga bosilganda saqlanmagan o'zgarishlar tasdiqsiz yo'qoladi.
9. **`ArenaView.jsx:439-460` — Live rejimda javob yuborish xatosi:**
   - `submitLiveAnswer` xato bersa `serverCorrectId` `null` qoladi va foydalanuvchiga aloqa uzilgani bildirilmaydi.
10. **`AdminView.jsx:306, 1152`:**
    - AI batch o'chirilganda `aiTotal` kamaytirilmaydi (pagination soni eskiradi); `users/groups` va `ai_batch` bir xil `key="tab-ai"` ishlatadi.
11. **`QuizModeModal.jsx:176-178, 823-829`:**
    - Maxsus vaqt inputida `min="5" max="300"` bor, lekin `handleStart` faqat `> 0` tekshiradi (1s yoki 9999s o'tib ketadi).

---

## 3. P2 — UI/UX, Yorug' rejim (Light Mode) va Dizayn tizimi (`ui-taste`)

1. **Mavjud bo'lmagan `--color-danger` CSS o'zgaruvchisi:**
   - `variables.css` da `--color-error` bor, `--color-danger` esa **yo'q**. Shu bois `App.jsx:341, 631`, `MistakesView.jsx:113, 144, 152, 180`, `AiBatchView.jsx:224, 372` dagi xato matnlari qizil o'rniga oddiy qora/oq matn rangida ko'rinadi.
2. **Qo'llab-quvvatlanmaydigan `Button` va `Badge` variantlari:**
   - `Button.jsx` da `success`, `warning`, `outline` yo'q (hammasi `glass` ga tushadi): `LiveRoomView.jsx:444, 670, 679, 698, 728` (Ready/Unready bir xil ko'rinib qoladi!), `GroupHostView.jsx:186`, `QuizDetailView.jsx:188`, `QuizCreatorView.jsx:408`, `AiBatchView.jsx:554`.
   - `Badge.jsx` da `danger`, `neutral`, `accent` yo'q (kulrang `default` ga tushadi): `QuizDetailView.jsx:224, 366`, `AiBatchView.jsx:510`, `GroupHostView.jsx:141`.
3. **Yorug' rejimda (Light Mode) ko'rinmay qoladigan `rgba(255,255,255,...)` / `#fff` elementlar:**
   - `QuizModeModal.jsx:422, 446, 457, 482-483, 622, 646, 657, 682-683, 784, 804`: tanlanmagan ikonkalar `#fff` bo'lib oq fonda ko'rinmay qoladi.
   - `QuestionInspectorModal.jsx:243, 255`, `QuizDetailView.jsx:425, 452`, `AiBatchView.jsx:696`, `KiutView.jsx:257`: oq shaffof fonlar yorug' rejimda yo'qoladi.
   - `Modal.jsx:129`: yopish tugmasi `var(--surface-border)` (6% shaffoflik) ishlatadi.
4. **Hardcode ranglar (tema tokenlaridan tashqarida):**
   - Indigo (`#6366f1` / `rgba(99, 102, 241, ...)`) ko'plab joylarda ko'k `--accent-primary` o'rniga qolib ketgan (`QuizModeModal`, `QuestionInspectorModal`, `ResultCard`, `OptionCard`, `Modal`, `ProfileView`, `KiutView`, `MistakesView`, `ArenaView`, `QuizDetailView`, `QuizCreatorView`, `GroupHostView`, `LiveRoomView`, `TournamentView`).
   - Hardcode `#10b981`, `#ef4444`, `#f59e0b`, `#8b5cf6` (`HomeView`, `FlashcardsView`, `AdminView`, `AdminSubscriptionTab`, `SubscriptionView`, `ErrorBoundary`, `MyAiBatchesView`).
   - `LeaderboardView.jsx:140-182`: podium kartochkalari qorong'i rejim hex ranglarini (`#0F172A`, `#1E1B08`) hardcode qilgan.
5. **Layout, Safe-Area va Overlap muammolari:**
   - `LeaderboardView.jsx:324-354`: `position: sticky; bottom: 12px` bar pastki `BottomNav` bilan ustma-ust tushadi.
   - `App.jsx:751` va `Header.jsx:44-54`: `--safe-top` ishlatilmagan, `.app-shell` `paddingBottom: '108px'` da `var(--safe-bottom)` hisobga olinmagan.
   - `BottomNav.jsx:59-102`: `lastScrollYRef` oyna va ichki konteyner scrollini aralashtirib yuboradi.
   - `variables.css:23-105` & `ThemeContext.jsx`: `:root` da default tema tokenlari yo'q (`data-theme` `useEffect` dan oldin undefined).
   - `index.css:21, 54-58`: `user-select: none` input/textarea larda matn belgilashga xalaqit berishi mumkin.
   - `BottomDrawer.jsx:116`: `touchAction: 'none'` ichki scrollni bloklaydi.
   - `FlashcardsView.jsx:366-380`: vertikal scroll paytida ham gorizontal swipe ishga tushib ketadi.
   - `ArenaView.jsx:739`: `100vh` (`100dvh` o'rniga).

---

## 4. P3 — Tarjima (`i18n`), Accessibility, Yetishmayotgan funksiyalar va Ortiqcha kod

1. **Tarjima qilinmagan hardcode matnlar (UZ/EN):**
   - `ErrorBoundary.jsx:47, 50, 65` (`'Kutilmagan xatolik yuz berdi'`, `'Qayta yuklash'`)
   - `TournamentView.jsx:295, 298, 307` (`'(Siz)'`, `'soniya'`, `'to\'g\'ri'`)
   - `ProfileView.jsx:49, 52, 119` (`'Foydalanuvchi'`, `'@user'`, `'AI:'`)
   - `AdminView.jsx:534, 540, 590, 781, 1020` (`'Testlari'`, `'Yechganlari'`, `'hozir'`, `' UZS'`)
   - `MyQuizzesView.jsx:229`, `KiutView.jsx:529` (`'Savol yo‘q'`)
   - `ResultCard.jsx:27` (`'Viktorina'`), `Modal.jsx:132` (`title="Yopish"`), `App.jsx:334` (`'Kanal'`), `BottomNav.jsx:139` (`aria-label="Asosiy navigatsiya"`)
   - `ArenaView.jsx:906`, `QuizDetailView.jsx:380` (`alt="Savol rasmi"`), `AiBatchView.jsx:662` (`alt="Question"`), `MyAiBatchesView.jsx:107, 125` (`aria-label="Back"`, `"Refresh"`), `FlashcardsView.jsx:318` (`title="Delete"`)
2. **Brauzer `alert()` va `QuizDetailView` LaTeX:**
   - `MyQuizzesView.jsx:229`, `KiutView.jsx:597`, `QuizModeModal.jsx:161`, `QuizDetailView.jsx:133, 150`, `LiveRoomView.jsx:92` da oddiy `window.alert()` ishlatilgan.
   - `QuizDetailView.jsx:461`: `q.explanation` `MathText` orqali emas, oddiy `<span>` bilan chiqarilgani uchun LaTeX formulalar o'qilmaydi.
3. **Accessibility va kichik tugmalar (`<44px`):**
   - `MyQuizzesView.jsx:169-203`, `KiutView.jsx:265-285`, `FlashcardsView.jsx:318-329, 756`, `HomeView.jsx:68-80` tugmalari kichik (`24–30px`) yoki `aria-label` / `type="button"` siz.
4. **Yetishmayotgan funksiyalar / holatlar:**
   - **Offline aniqlash (`navigator.onLine`) yo'q:** Internet o'chganda `api.js` 30+ soniya taymaut kutadi.
   - **`QuizDetailView` / `AiBatchView` da `quizId` / `jobId` o'zgarganda `currentPage` reset qilinmaydi.**
   - **`MyQuizzesView` da qidiruv/filtr yo'q** (ko'p test bo'lganda).
   - **`MistakesView` da alohida xatoni ko'rish/o'chirish yo'q.**
   - **`ThemeContext` da brauzer OS `prefers-color-scheme` o'zgarishini jonli kuzatish yo'q.**
   - **`cacheManager.js` da `QuotaExceededError` paytida eski keshlarni tozalash yo'q.**
   - **HomeView.jsx:478-493:** `0` savolli testda ham "Boshlash" tugmasi faol turibdi.
5. **Ortiqcha / o'lik kod:**
   - `src/components/subscription/SubscriptionModal.jsx` (501 qator — hech qayerda ishlatilmaydi, `SubscriptionView.jsx` almashtirgan).
   - `BottomNav` dagi `onExitAdmin` prop (`BottomNav.jsx:20`) va `GroupHostView` dagi `onOpenKiut` / `modeModalQuizId` ishlatilmaydi.

