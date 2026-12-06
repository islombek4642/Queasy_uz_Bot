# Queasy_uz_Bot Parser Audit & Mukammallashtirish Rejasi (`testyechar` bilan solishtirma tahlil)

> **Maqsad:** Foydalanuvchi `Queasy_uz_Bot` ga fayl yuborganda matnni ajratish, tozalash, formatni aniq topish va savol/variantlarni xatosiz parse qilish tizimini `testyechar` darajasiga olib chiqish — shuningdek to'g'ri javobi belgilanmagan testlarni AI yordamida yechish (Mini App handoff) uchun mustahkam poydevor yaratish.
>
> **Muhit cheklovi:** `Queasy_uz_Bot` **TGCloud (V8 Isolate)** serverless muhitida ishlaydi — tashqi binary (`antiword`, `libreoffice`, `PyMuPDF`) va `node_modules` ishlatilmaydi, barcha modullar sof JavaScript (`tgcloud/lib/parsers/`) bo'lishi shart.

---

## 1. Solishtirma Audit: `Queasy_uz_Bot` dagi aniqlangan kamchiliklar

### 1.1. Formatni aniqlash (`parser_engine.js` vs `testyechar/app/parser/parser.py`)
1. **Sodda `sample.includes(...)` tekshiruvi (`parser_engine.js:15-40`):**
   - Faqat birinchi 100 qatorni oddiy matn qidiruvi (`.includes()`) bilan tekshiradi.
   - **Muammo 1 (GIFT false-positive):** Savol yoki matematika formulasida `{` va `=`/`~` bo'lsa (`\frac{1}{2}`, `{x | x = 5}`), oddiy ABC test ham `parseGiftFormat` ga tushib ketadi.
   - **Muammo 2 (Legacy false-positive):** Oddiy ABC testda savol `?` bilan tugab, variantda `+` yoki `=` bo'lsa (`2 + 2 = 4`), birinchi bo'lib `parseLegacyFormat` ishga tushib testni buzadi.
   - **Muammo 3 (100 qator chegarasi):** Agar fayl boshida sarlavha/yo'riqnoma ko'p bo'lsa, format markerlari 100-qatordan keyin boshlanadi va noto'g'ri format tanlanadi.
   - **`testyechar` da:** Butun matn bo'yicha qator boshiga bog'langan regex ball tizimi (`^\{`, `^~\s*\S`, `^\+{3,}\s*$`, `^={3,}\s*$`, `^\?\s*\S`, `^[+=]\s*\S`, `^\d+[\.\)]\s*\S`, `^[#*+=]?[A-L][\.\)]\s*\S`) ishlatiladi va eng ko'p mos kelgan format tanlanadi.
2. **Belgisiz variantli (`? Savol` + 4 ta belgisiz qator) format yo'q:**
   - `testyechar` (`_preprocess_no_option_markers`) `?` bilan boshlangan savollar ostida `=`/`+` belgisi yo'q bo'lsa, keyingi `?` gacha bo'lgan oxirgi 4 ta qatorni avtomatik variant (`=` / `+`) sifatida belgilaydi. `Queasy_uz_Bot` bunday fayllarni umuman o'qiy olmaydi.
3. **`noCorrectAnswers` signali yo'qotib qo'yiladi (`parser_engine.js:95-102`):**
   - `validator.js` da `noCorrectAnswers: true` va `foundCount` allaqachon hisoblanadi, lekin `parseQuizInput()` uni tashlab yuborib faqat `{ success: false, error }` qaytaradi. Natijada bot *"fayl yaroqsiz"* va *"savol-variantlar bor, lekin javobi belgilanmagan (AI taklif qilish mumkin)"* holatlarini ajrata olmaydi.

---

### 1.2. DOCX ajratish (`docx_reader.js` vs `docx_extractor.py` + `table_parser.py`)
1. **DOCX jadvalli (Table Q&A) testlar qo'llab-quvvatlanmaydi:**
   - `docx_reader.js` faqat `<w:p>` teglarini ketma-ket o'qiydi, `<w:tbl>` / `<w:tr>` / `<w:tc>` ustun chegaralarini ko'rmaydi.
   - `testyechar` da esa:
     - **A/B ustunli jadval (`TableParser`):** `col[0]=Savol, col[1+]=Variantlar` (yoki `col[0]=№, col[1]=Savol, col[2+]=Variantlar`), `*` yoki 1-ustun bo'yicha to'g'ri javobni aniqlash, sarlavha qatorini tashlab ketish.
     - **Jadval ichidagi Blocks / Bold formatlar** alohida ajratiladi.
2. **Word avtomatik raqamlash (`<w:numPr>`) yo'qoladi:**
   - Foydalanuvchi savollarni Word'ning `1. 2. 3.` list funksiyasi bilan yozgan bo'lsa, XML da raqam `<w:t>` ichida bo'lmaydi. `Queasy_uz_Bot` raqamlarni yo'qotadi; `testyechar` (`_has_list_numbering`) esa ularni tiklaydi.
3. **Bold / Highlight noto'g'ri ishlashi (`docx_reader.js:146-193`):**
   - Paragraf ichidagi *istalgan bitta so'z* bold bo'lsa ham butun qator `#` (to'g'ri javob) deb belgilanadi.
   - Bitta paragraf ichida bir nechta variant (`A) ... B) ...`) bo'lib, faqat bittasi bold qilingan bo'lsa, `Queasy_uz_Bot` buni ajrata olmaydi (`testyechar` dagi `_paragraph_has_bold_option` va `_extract_inline_paragraphs` kabi).
4. **Eski `.doc` (Word 97–2003) formati yo'q:**
   - `Queasy_uz_Bot` faqat `.docx` ochadi (`.doc` binary parser yo'q — serverless'da `.doc` uchun CFBF/WordBinary yoki foydalanuvchiga `.docx` ga o'girish eslatmasi kerak bo'ladi).

---

### 1.3. PDF ajratish (`pdf_reader.js` vs `pdf_extractor.py`)
1. **ToUnicode CMap / CID shriftlar dekodlanmaydi:**
   - `pdf_reader.js` faqat oddiy `(text) Tj` va `<hex>` ni UTF-8/UTF-16BE deb o'qiydi. O'zbek/rus tilidagi ko'p PDF'larda (Word/Chrome eksporti) **ToUnicode CMap** jadvalli CID shriftlar ishlatiladi — `pdf_reader.js` ulardan bo'sh yoki buzilgan belgilar chiqaradi.
2. **Koordinata (`Tm`/`Td`) asosida qator va ustunlarni tiklash yo'q:**
   - Hozir har bir `Tj`/`TJ` fragmenti alohida qatorga (`extractedLines.push(segment)`) tashlanadi. Natijada bitta so'z yoki gap bo'laklanib ketadi, jadval/ikki ustunli PDF'lar aralashib ketadi.
3. **PDF rang / highlight / bold orqali to'g'ri javobni aniqlash yo'q:**
   - `testyechar` PDF annotatsiyalari va rangli to'rtburchaklar/matnlar (`rg`/`RG`) orqali sariq/yashil belgilangan javoblarni topadi; `Queasy_uz_Bot` da bu umuman yo'q.

---

### 1.4. Excel ajratish (`xlsx_reader.js` vs `xlsx_extractor.py`)
1. **Qattiq bog'langan ustunlar (`A=Savol, B=To'g'ri, C/D/E=Xato`):**
   - `xlsx_reader.js` faqat `sheet1.xml` ni o'qiydi, `F/G/...` ustunlarni tashlab ketadi, `t="inlineStr"` kataklarni o'qimaydi.
   - Agar `A` ustunda tartib raqami (`1, 2, 3`) yoki fan nomi bo'lib, savol `B` ustunda bo'lsa — parser ishlamaydi.
   - Agar to'g'ri javob `B` da emas, `*` belgisi bilan boshqa ustunda turgan bo'lsa — noto'g'ri javobni oladi.

---

### 1.5. Matn tozalash (`cleaner.js` vs `text_cleaner.py`)
1. **`fixBrokenLineJoins` (`cleaner.js:146-178`) xavfli:**
   - Agar oldingi qator `.!?:;}` bilan tugamasa, keyingi qatorni yopishtirib yuboradi. Belgisiz variantlar yoki `++++` / `====` bo'lmagan testlarda variantlar bir-biriga qo'shilib ketadi.
2. **`splitInlineAbcOptions` (`cleaner.js:64-76`) savol bilan bitta qatordagi variantlarni ajratmaydi:**
   - Masalan: `"1. Poytaxt qaysi? A) Toshkent B) Samarqand C) Buxoro"` qatori `[a-lA-L][.)]` bilan boshlanmagani uchun bo'linmaydi.
3. **Kuchli `splitGluedQuestions` xavfi:**
   - Savol ichidagi katta harfli so'z va `?` belgisi noto'g'ri joydan yangi qatorga bo'lib yuborishi mumkin.
4. **Sahifa header/footer tozalash zaif (`cleaner.js:120-141`):**
   - Faqat 7 ta shahar nomi hardcode qilingan; takrorlanuvchi sahifa sarlavhalari, kasr chiziqlari (`fix_orphan_numerators`, `fix_inline_fractions`) va umumiy Unicode normalizatsiya (`NFKC`, ko'rinmas belgilar) yetishmaydi.

---

### 1.6. Sub-parserlar (`abc_parser.js`, `block_parser.js`, `gift_parser.js`, `legacy_parser.js`)
1. **`abc_parser.js:130`:** Raqamsiz savoldan keyin `A)` kelsa, oldingi matnni savol sifatida olish o'rniga `currentQuestion = 'Savol'` deb yozib qo'yadi.
2. **`abc_parser.js:12` (`ANSWER_KEY_BLOCK_REGEX`):** Faqat matn oxiridagi bitta blokni qaraydi; `1) A`, `1. A` yoki jadval/ustun ko'rinishidagi kalitlarni to'liq qamrab olmaydi.
3. **`block_parser.js`:** Faqat `#` belgisini ko'radi (`*` yo'q), `Izoh:` / `💡` ni olmaydi, inline rasmlarni ajratmaydi.
4. **`gift_parser.js:37`:** `correctId === -1` bo'lgan savollarni tashlab yuboradi (AI yechish uchun ham o'tkazmaydi) va LaTeX `{...}` yoki `\{` / `\}` uchraganda sinadi.

---

## 2. Mukammallashtirish Rejasi (Bosqichma-bosqich)

> **Prinsip:** Har bir bosqich `tests/` da aniq unit-testlar bilan tasdiqlanadi va **TGCloud V8 Isolate** (sof JS, nol tashqi kutubxona) talabiga mos bo'ladi.

### Bosqich 1: `parser_engine.js` va `validator.js` — Aqlli format aniqlash va `noCorrectAnswers` uzatish
- **Task 1.1:** `detectFormatAndParse()` ni `sample.includes()` o'rniga **butun matn bo'yicha ball (scoring) tizimiga** o'tkazish (GIFT `{` + `~`/`=`, Blocks `++++`/`====`, Classic `?`/`+`/`=`, ABC `1.`/`A)`).
- **Task 1.2:** `_preprocessNoOptionMarkers()` qo'shish (`?` savollar bor, lekin variantlarda `=`/`+` markerlar yo'q bo'lsa, oxirgi 4 qatorni avtomatik variantga aylantirish).
- **Task 1.3:** `parseQuizInput()` natijasida `noCorrectAnswers`, `foundCount` va `parsedPreviewQuestions` (javobsiz topilgan savollar) ni qaytarish — keyingi bosqichda AI Mini App tugmasini chiqarish uchun.

### Bosqich 2: `cleaner.js` — Xavfsiz matn tozalash va qatorlarni ajratish
- **Task 2.1:** `splitInlineAbcOptions` ni `"1. Savol? A) ... B) ..."` ko'rinishidagi savol+variant qatorlarini ham to'g'ri ajratadigan qilish (Kirill bosh harfli ismlar `А. Пушкин` va `Ctrl + X` kabi birikmalarga tegmaslik guard'i bilan).
- **Task 2.2:** `fixBrokenLineJoins` ni yumshatish — belgisiz format va `noCorrectAnswers` holatlarida variantlarni bir-biriga yopishtirib yubormaslik.
- **Task 2.3:** Unicode normalizatsiya (`NFKC`), ko'rinmas belgilarni tozalash, kengaytirilgan header/footer tozalash.

### Bosqich 3: `docx_reader.js` + Yangi `table_parser.js` — Word hujjatlarini to'liq o'qish
- **Task 3.1:** `table_parser.js` yaratish (Layout A va Layout B jadval Q&A, sarlavha qatorlarini aniqlash, `*` yoki 1-ustun to'g'ri javob).
- **Task 3.2:** `docx_reader.js` da `<w:tbl>` jadvallarni aniqlab `TableParser` ga yo'naltirish (ham jadval Q&A, ham jadval ichidagi `++++` bloklar).
- **Task 3.3:** Word `<w:numPr>` ro'yxat raqamlarini tiklash va **run-level** bold/highlight tekshiruvini kuchaytirish (butun paragrafni emas, aynan variant matni bold/highlight qilinganini tekshirish).

### Bosqich 4: `xlsx_reader.js` — Moslashuvchan Excel o'quvchi
- **Task 4.1:** `inlineStr` kataklarni va barcha mavjud ustunlarni (`A` dan `Z` gacha, 2–12 variant) qo'llab-quvvatlash.
- **Task 4.2:** `A` ustunda tartib raqami / fan nomi kelganda savol ustunini avtomatik siljitish va `*` belgili to'g'ri javobni har qanday ustundan topish.

### Bosqich 5: `pdf_reader.js` — Sof JS PDF matn va CMap yaxshilash
- **Task 5.1:** PDF `ToUnicode` CMap jadvallarini parse qilib `<hex>` kodlarni haqiqiy UTF-8 harflarga o'girish.
- **Task 5.2:** `Tm`/`Td` Y-koordinata o'zgarishiga qarab qator ajratish (bitta qatordagi `Tj` bo'laklarini bitta qatorga birlashtirish, yangi Y ga o'tganda yangi qator ochish).

### Bosqich 6: Sub-parserlar (`abc_parser.js`, `block_parser.js`, `gift_parser.js`)
- **Task 6.1:** `abc_parser.js` da raqamsiz savol matnini buffer'da saqlash va oxirgi javoblar kalitini (`1-A`, `1.A`, `1) A`) kengaytirish.
- **Task 6.2:** `block_parser.js` da `*` marker va `Izoh:` / `💡` qo'llab-quvvatlash.
- **Task 6.3:** `gift_parser.js` da escaped qavslar (`\{`, `\}`) va LaTeX `{...}` ni buzmasdan ajratish, shuningdek javobsiz (`correctId === -1`) savollarni ham AI oqimi uchun saqlab qolish.

---

## 3. Tekshiruv (Review Focus) — Qaysi real fayllarda sinab ko'riladi?
1. Savol va 4 ta varianti bor, lekin to'g'ri javob belgilanmagan `.docx` / `.pdf` / `.txt` fayl (`noCorrectAnswers: true` qaytishi kerak).
2. Jadval ko'rinishidagi `.docx` test (№ | Savol | To'g'ri javob | Variantlar).
3. Bitta qatorda `1. Savol? A) 1 B) 2 C) 3 D) 4` yozilgan va bold/highlight bilan belgilangan `.docx`.
4. ToUnicode CMap shriftli o'zbekcha/ruscha `.pdf` test.
5. Ichida `{1/2}` yoki `2 + 2 = 4` bo'lgan matematika ABC testi (GIFT yoki Legacy ga adashib ketmasligi kerak).

