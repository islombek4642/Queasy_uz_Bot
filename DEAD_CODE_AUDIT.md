# Queasy_uz_Bot — O'lik va Ishlamaydigan Kodlar Auditi

**Tekshirilgan sohalar:** `src/` (Frontend Mini App) va `tgcloud/` (Backend Endpoints, Handlers, Tasks, Lib, Schema)  
**Metodologiya:** `systematic-debugging` (barcha importlar, chaqiruvlar, route'lar, deep-linklar va schema bog'lanishlarini tekshirish)

---

## 1. Tournament vs Live Room holati (Yarim olib tashlangan funksiya)

> **Xulosa:** Ha, **Live Room** to'liq ishlaydi (`GroupHostView` -> `LiveRoomView` -> `ArenaView` va 8 ta `tgcloud` endpoint). **Tournament** esa **yarim olib tashlangan**: yangi turnir yaratish UI'i o'chirilgan, lekin ko'rish/o'ynash/ulashish qismlari hali ham kodda qolib ketgan.

| Qatlam | Fayl va qator | Holati | Sababi |
| :--- | :--- | :--- | :--- |
| Frontend endpoint | `src/constants/endpoints.js:15` (`EP_CREATE_TOURNAMENT`) | **O'lik (0 ta chaqiruv)** | Turnir yaratish UI'i olib tashlangan |
| Frontend service | `src/services/quizService.js:79` (`createTournament`) | **O'lik (0 ta chaqiruv)** | Hech bir view/komponentdan chaqirilmaydi |
| Backend endpoint | `tgcloud/endpoints/create_tournament.js` | **O'lik (ishlamaydi)** | Frontenddan umuman chaqirilmaydi |
| Deep-link router | `src/App.jsx:191-193` (`startParam.startsWith('gt_')`) | **Qoldiq (faqat eski linklar)** | Yangi turnir yaratilmaydi, faqat eski `gt_` link kelsa ochiladi |
| View | `src/views/TournamentView.jsx` (`src/App.jsx:507-523`) | **Qoldiq** | Faqat `activeTournamentCode` bo'lganda render qilinadi |
| Arena & Result | `src/views/ArenaView.jsx:288-300`, `src/components/quiz/ResultCard.jsx:51-60, 264-288` | **Qoldiq** | `tournamentShareCode` bo'yicha natija yuboradi va `gt_` link ulashadi |
| Backend endpoints | `tgcloud/endpoints/get_tournament_details.js`, `submit_tournament_result.js` | **Qoldiq** | Faqat `TournamentView` va `ArenaView` dan eski `gt_` link orqali chaqiriladi |
| DB Schema | `tgcloud/schema.js:163-184` (`groupTournaments`, `tournamentParticipants`) | **Qoldiq** | Yangi qator qo'shilmaydi (faqat eski ma'lumotlar uchun) |

**Live Room (faol va ishlaydi):**
- `src/constants/routes.js:5, 16` (`NAV_GROUP_HOST`) -> `src/components/navigation/BottomNav.jsx:32` -> `src/App.jsx:698-705` (`GroupHostView`)
- Deep-linklar: `battle_` va `room_` (`src/App.jsx:194-197`) -> `LiveRoomView` (`src/App.jsx:485-505`) -> `ArenaView` (`src/App.jsx:464`)
- Barcha 8 ta endpoint (`create_live_room`, `get_live_room_state`, `start_live_room`, `get_live_question`, `submit_live_answer`, `submit_live_room_result`, `finish_live_room`, `toggle_live_ready`) to'liq ulangan.

---

## 2. Frontend (`src/`) dagi o'lik fayllar, eksportlar va qoldiqlar

### 2.1. Umuman import qilinmaydigan fayllar (0 ta import)
| Fayl | Sababi |
| :--- | :--- |
| `src/components/quiz/KiutExplorerModal.jsx` | O'rniga alohida sahifa (`src/views/KiutView.jsx`) ishlatiladi; modal qoldiq bo'lib qolgan |
| `src/components/quiz/QuestionInspectorModal.jsx` | Savollarni ko'rish `QuizDetailView.jsx` ichiga ko'chirilgan; modal hech qayerda ishlatilmaydi |
| `src/components/quiz/QuizCreatorModal.jsx` | O'rniga to'liq view (`src/views/QuizCreatorView.jsx`) ishlatiladi; modal qoldiq |

### 2.2. Ishlatilmaydigan eksportlar, konstantalar va importlar
| Fayl va qator | Nomi | Sababi |
| :--- | :--- | :--- |
| `src/App.jsx:56` | `VIEW_ARENA` importi | Import qilingan, lekin fayl ichida biror marta ishlatilmagan |
| `src/constants/routes.js:10` | `VIEW_ARENA` | Hech qayerda route sifatida ishlatilmaydi (`activeQuizId` state orqali ochiladi) |
| `src/constants/routes.js:11` | `VIEW_STUDIO` | Rejalashtirilgan yoki olib tashlangan Studio sahifasidan qoldiq (0 ta chaqiruv) |
| `src/constants/routes.js:13` | `MAIN_TABS` | `BottomNav.jsx` o'z massivini ishlatadi, bu eksport ishlatilmaydi |
| `src/constants/endpoints.js:27` | `EP_SUBSCRIPTION` | `quizService.js:154-236` to'g'ridan-to'g'ri `'subscription'` stringini yozgan |
| `src/services/quizService.js:206` | `adminDeactivatePromo` | Admin panelda promokod o'chirish/tahrirlash boshqa action (`admin_edit_promo` / `admin_toggle_promo`) bilan qilinadi |
| `src/utils/cacheManager.js:68` | `removeCachedData` | Hech qayerda chaqirilmaydi |
| `src/utils/gamification.js:8` | `calculateLevelFromXp` | Buning o'rniga `getLevelProgress` ishlatiladi |
| `src/views/ArenaView.jsx:633` | `totalQuestions={totalCount}` prop | `ResultCard.jsx:11-26` bu propni qabul qilmaydi (`correctCount + wrongCount` dan o'zi hisoblaydi) |

---

## 3. Backend (`tgcloud/`) dagi o'lik endpointlar va kodlar

### 3.1. Hech qayerdan chaqirilmaydigan endpointlar (`tgcloud/endpoints/`)
Bu endpointlar na `src/` frontenddan, na `tgcloud/` bot handlerlaridan chaqiriladi:

| Fayl | Sababi |
| :--- | :--- |
| `tgcloud/endpoints/create_tournament.js` | Turnir yaratish UI'i olib tashlangan |
| `tgcloud/endpoints/save_custom_quiz.js` | Frontend va bot `save_quiz.js` (`EP_SAVE_QUIZ`) dan foydalanadi |
| `tgcloud/endpoints/export_quiz_data.js` | Avvalgi ma'lumot eksport/migratsiya utility endpointi; ishlatilmaydi |
| `tgcloud/endpoints/get_app_logs.js` | Eski log ko'rish endpointi; Admin panelda `get_admin_dashboard` / `get_admin_entities` ishlatiladi |
| `tgcloud/endpoints/ingest_kiut_batch.js` | KIUT katalogini bir martalik yuklash scripti; doimiy oqimda chaqirilmaydi |
| `tgcloud/endpoints/reset_kiut_quizzes.js` | KIUT testlarini reset qilish utility endpointi; chaqirilmaydi |
| `tgcloud/endpoints/sanitize_kiut_batch.js` | KIUT matnlarini tozalash bir martalik utility endpointi; chaqirilmaydi |
| `tgcloud/endpoints/upload_media_batch.js` | Ommaviy media yuklash endpointi; hozirgi oqimda chaqirilmaydi |

*(Izoh: `ingest_kiut_batch`, `reset_kiut_quizzes`, `sanitize_kiut_batch`, `export_quiz_data`, `upload_media_batch` agar faqat CLI/manual curl bilan admin tomonidan ishlatish uchun saqlangan bo'lsa, ilova oqimi uchun o'lik, lekin admin script sifatida atayin qoldirilgan bo'lishi mumkin.)*

### 3.2. Ishlatilmaydigan servis funksiyasi, action/state va callback shoxlari
| Fayl va qator | Nomi | Sababi |
| :--- | :--- | :--- |
| `tgcloud/lib/services/subscription_service.js:100` | `invalidateSubscriptionCache` | Eksport qilingan, lekin 0 ta chaqiruv |
| `tgcloud/lib/constants/actions.js:20` | `ACTIONS.TOGGLE_SHUFFLE_PREFIX` (`'toggle_shuf:'`) | Bot inline tugmalaridan olib tashlangan |
| `tgcloud/lib/constants/actions.js:47` | `ACTIONS.CANCEL_CURRENT` (`'nav_cancel'`) | Hech bir keyboard yoki handler ishlatmaydi |
| `tgcloud/lib/constants/actions.js:79` | `ACTIONS.ADMIN_PUBLISH_PREFIX` (`'admin_publish:'`) | Hech bir keyboard yoki handler ishlatmaydi |
| `tgcloud/lib/constants/actions.js:88` | `STATES.AWAITING_QUIZ_FILE` | "Test yuklash" tugmasi olib tashlangandan keyin state ishlatilmaydi |
| `tgcloud/handlers/callback_query.js:1242` | `CLEAR_MISTAKES_PREFIX` / `'clear_mistakes'` shoxi | Birorta keyboard bu callbackni yubormaydi (o'lik branch) |

### 3.3. Yetim qolgan locale kalitlari (`tgcloud/lib/constants/locales/en.js`, `uz.js`, `ru.js`)
Bot handlerlari va keyboardlaridan olib tashlangan tugma va xabarlardan qolgan `24` ta ishlatilmaydigan kalit (hech qayerda `t(...)` bilan chaqirilmaydi):
- `BTN_SELECT_GROUP` (35), `BTN_SOLVE_QUIZ` (38), `PARSER_ERROR_NO_QUESTIONS` (51), `VALIDATOR_ERR_MAX_OPTIONS` (56)
- `MISTAKES_TITLE` (139), `BTN_ALL_MISTAKES` (141), `BTN_CLEAR_MISTAKES` (142), `ERR_SENDING_QUESTION` (146)
- `BTN_START_LOBBY` (154), `LOBBY_STARTING` (161), `NO_GROUPS_FOUND` (162), `GROUP_QUIZ_START` (164), `BOT_ADDED_TO_GROUP` (169), `GROUP_CHOOSE_PROMPT` (178), `BTN_JOIN_CHANNEL` (184)
- `PROMPT_BROADCAST_TEXT` (197), `PROMPT_CONFIRM_BROADCAST` (207), `ADMIN_USERS_LIST_TITLE` (211), `ADMIN_GROUPS_LIST_TITLE` (213), `ADMIN_NO_USERNAME` (216)
- `MEDIA_CHANNEL_SET_SUCCESS` (237), `ERR_NOT_CHANNEL_ADMIN` (240), `SUB_AI_PAYWALL` (298), `SUB_FREE_USED_NOTICE` (299)

---

## 4. Tozalash bo'yicha tavsiya etilgan tartib

1. **Tournament to'liq olib tashlanadigan bo'lsa:**
   - `TournamentView.jsx`, `create_tournament.js`, `get_tournament_details.js`, `submit_tournament_result.js`, `App.jsx` dagi `gt_` deep-link, `ArenaView.jsx` va `ResultCard.jsx` dagi `tournament*` bloklari o'chiriladi (DB jadvallari esa tarixiy ma'lumotlar uchun oxirida tozalanadi).
2. **Xavfsiz tozalash (hech qanday funksiyaga ta'sir qilmaydi):**
   - `KiutExplorerModal.jsx`, `QuestionInspectorModal.jsx`, `QuizCreatorModal.jsx` fayllarini o'chirish.
   - `routes.js` (`VIEW_ARENA`, `VIEW_STUDIO`, `MAIN_TABS`), `App.jsx:56`, `quizService.js` (`adminDeactivatePromo`), `cacheManager.js` (`removeCachedData`), `gamification.js` (`calculateLevelFromXp`), `ArenaView.jsx:633` (`totalQuestions` prop) ni tozalash.
   - `tgcloud` da `save_custom_quiz.js`, `invalidateSubscriptionCache`, `actions.js` dagi 4 ta o'lik konstanta, `callback_query.js:1242` shoxi va 24 ta yetim locale kalitni tozalash.

