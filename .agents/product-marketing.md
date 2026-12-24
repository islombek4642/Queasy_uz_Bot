# Product Marketing Context

**Document version:** v1
**Last updated:** 2026-12-24

## Product Overview
**One-liner:** Telegram Bot va Mini App ichida testlarni bir zumda yuklash, AI bilan javob topish, Live Battle o'ynash va so'z kartochkalari bilan yodlash platformasi.
**What it does:** Talabalar va o'qituvchilar Word/PDF/TXT test fayllarini yoki matnni botga tashlab bir necha soniyada interaktiv testga aylantiradi. Javobi belgilanmagan testlarni AI orqali yechish, xatolar ustida ishlash, guruhda Live Battle o'tkazish va so'z kartochkalarini (Flashcards) yodlash imkonini beradi.
**Product category:** EdTech / Telegram Mini App Quiz & Study Platform
**Product type:** B2C Freemium SaaS (Telegram Bot + Mini App)
**Business model:** Freemium + Qisqa muddatli Pro obuna (`3` ta boshlang'ich bepul test + kuniga `1` ta bepul test; Pro tariflar: `1 kun` — `8,000 so'm` (`+1 AI`), `3 kun` — `18,000 so'm` (`+2 AI`), `7 kun` — `39,000 so'm` (`+5 AI`), TezCheck orqali Click/Payme/Uzcard/Humo/Uzum/Paynet).

## Target Audience
**Target users:** O'zbekistonlik universitet talabalari (xususan KIUT va tibbiyot/pedagogika/texnika yo'nalishlari), abituriyentlar va o'qituvchilar.
**Primary use case:** Sessiya, yakuniy nazorat va oraliq testlarga tayyorlanish uchun `.docx`/`.pdf` test bazalarini tezda yechiladigan formatga o'tkazish.
**Jobs to be done:**
- Katta `.docx`/`.pdf` test faylini qo'lda ko'chirmasdan darhol interaktiv test sifatida yechish.
- Javobi yo'q testlarga AI orqali to'g'ri javob va tushuntirish olish.
- Xato qilgan savollar va inglizcha/sohaviy so'zlarni alohida yodlab mustahkamlash.
**Use cases:**
- Yakuniy nazoratdan 1–7 kun oldin intensiv tayyorgarlik (`1 kun`, `3 kun`, `7 kun` Pro tariflar).
- Guruhdoshlar bilan Live Room'da bir vaqtda musobaqalashish.
- KIUT tayyor katalogidan fan testlarini klonlab yechish.

## Personas
| Persona | Cares about | Challenge | Value we promise |
| :--- | :--- | :--- | :--- |
| Talaba (sessiya oldi) | Tezlik, to'g'ri javoblar, xatolarni qayta yechish | 300–500 talik `.docx`/`.pdf` fayllarni o'qish va yodlash qiyin | Fayl tashlang — 5 soniyada test, xatolar alohida yig'iladi |
| Javobsiz testli talaba | To'g'ri javob va tushuntirish | Test savollari bor, lekin kaliti yo'q | AI javoblarni aniqlab, tayyor test qilib beradi |
| O'qituvchi / Guruh sardori | Guruh bilan jonli test o'tkazish | Hamma bir vaqtda qatnashishi va natija ko'rinishi kerak | Live Battle xonasi va ulashish havolasi |

## Problems & Pain Points
**Core problem:** Universitet test bazalari tartibsiz `.docx`/`.pdf` hujjatlarda tarqalgan — ularni telefonda yechish, javobini tekshirish va xatolarni takrorlash noqulay.
**Why alternatives fall short:**
- Oddiy Word/PDF o'quvchilarda javobni yashirib tekshirish va statistika yo'q.
- Boshqa botlar ko'pincha bitta format bilan cheklanadi yoki formulalar/rasmlarni buzadi.
- Uzun oylik obunalar talabaga faqat sessiya haftasida kerak bo'lganda qimmat tuyuladi.
**What it costs them:** Vaqt yo'qotilishi, noto'g'ri javob yodlab qolish xavfi, imtihonda past ball.
**Emotional tension:** Imtihon oldi shoshilish va "testda tushadigan savollarni ulguramanmi" xavotiri.

## Competitive Landscape
**Direct:** Telegram'dagi oddiy quiz botlar — ko'p formatli `.docx`/`.pdf`/jadval parseri, AI javob aniqlash va Mini App kartochkalari yo'q.
**Secondary:** Quizlet / Anki — tayyor o'zbekcha universitet test fayllarini (`?` / `+` / `=` / jadval) to'g'ridan-to'g'ri o'qimaydi.
**Indirect:** Word/PDF faylning o'zidan o'qib yodlash — interaktiv emas, xatolar ustida ishlash va progress yo'q.

## Differentiation
**Key differentiators:**
- Ko'p formatli aqlli parser (`.docx`, `.pdf`, `.txt`, `.xlsx`, jadvallar, KaTeX formulalar, rasmlar).
- Javobsiz testlar uchun Claude AI batch javob aniqlash va tushuntirish.
- Sessiyaga mos qisqa muddatli tariflar (`1`, `3`, `7` kunlik) + mahalliy to'lovlar (TezCheck).
- Bitta ekotizimda Solo test + Xatolar ustida ishlash + Live Battle + So'z kartochkalari + KIUT katalogi.

## Objections
| Objection | Response |
| :--- | :--- |
| "Testim noto'g'ri o'qilib qolsa-chi?" | Parser ko'p formatni qo'llaydi, AI va tahrirlash orqali tekshirish mumkin |
| "Oylik obuna kerak emas, faqat 2-3 kun imtihon bor" | Aynan shuning uchun 1 kun (`8,000 so'm`) va 3 kun (`18,000 so'm`) tariflari bor |
| "Pul to'lash qiyin bo'lsa-chi?" | Click, Payme, Uzcard, Humo, Uzum Bank, Paynet orqali bir bosishda to'lanadi |

**Anti-persona:** Doimiy korporativ LMS yoki rasmiy sertifikatli imtihon nazorati qidirayotgan tashkilotlar.

## Switching Dynamics
**Push:** Word/PDF da javoblarni qo'lda yopib o'qishdan charchash, imtihonga oz vaqt qolishi.
**Pull:** Telegramdan chiqmasdan fayl yuborib darhol test boshlash va xatolarni avtomatik yig'ish.
**Habit:** O'rganib qolingan PDF/Word skrinshotlari yoki guruhda rasm tashlash.
**Anxiety:** To'lovdan keyin obuna avtomatik yoqilmasligi yoki AI javoblari xato chiqishi xavotiri.

## Customer Language
**Used in product (`uz.js`):** "Test yuklash", "Mening testlarim", "Xatolar ustida ishlash", "So'z kartochkalari", "Live Battle", "AI javob aniqlash", "Queasy Pro".
**Words to avoid:** Murakkab korporativ atamalar ("enterprise", "LMS", "SaaS").

## Brand Voice
- **Aniq va tezkor:** Qisqa, harakatga undovchi gaplar ("Fayl yuklash", "Testni boshlash").
- **Talabaga yaqin:** Do'stona, ortiqcha rasmiyatchiliksiz ("Yaxshi natija!", "Xatolarni yechish").
- **Shaffof:** Limitlar va narxlar ochiq ko'rsatiladi (`8,000 so'm`, `18,000 so'm`, `39,000 so'm`).

## Proof Points
- 3 tilda to'liq lokalizatsiya (`UZ`, `RU`, `EN` — `551` frontend, `254` backend kalit).
- Mahalliy to'lov tizimlari (TezCheck: Click, Payme, Uzcard, Humo, Uzum, Paynet).
- 100+ ta so'z va 500 tagacha savolni bitta oqimda qayta ishlash imkoniyati.

## Goals
**Primary business goal:** Bepul foydalanuvchilarni birinchi test ("aha moment") dan keyin `1/3/7` kunlik Queasy Pro obunasiga aylantirish va do'stlar bilan ulashish (Live Battle / test havolasi) orqali organik o'sish.
**Key conversion action:** Birinchi testni yuklash/yechish -> Pro tarif sotib olish yoki promokod kiritish.

## Learnings
*(Bo'sh — keyingi eksperiment va kuzatuvlar shu yerga qo'shiladi.)*

