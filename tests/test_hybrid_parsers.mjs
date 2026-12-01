// tests/test_hybrid_parsers.mjs
// Automated test suite for Hybrid Parser Engine

import assert from 'node:assert';
import { parseQuizInput } from '../tgcloud/lib/parsers/parser_engine.js';
import { normalizeUzbekApostrophes, fixBrokenLineJoins } from '../tgcloud/lib/parsers/cleaner.js';

console.log('🧪 Starting Hybrid Parser Unit Tests...\n');

// 1. Text Cleaner & Apostrophes
{
  const raw = "O`zbekiston g‘o‘zasi – paxta; Toshkent";
  const norm = normalizeUzbekApostrophes(raw);
  assert.strictEqual(norm, "O'zbekiston g'o'zasi - paxta; Toshkent");
  console.log('✅ Cleaner: Apostrophe & dash normalization passed');
}

// 2. Line Joiner
{
  const lines = [
    "1. Birinchi savol matni bu yerda",
    "va uning davomi ikkinchi qatorda.",
    "A) Variant 1",
    "B) Variant 2"
  ];
  const joined = fixBrokenLineJoins(lines);
  assert.strictEqual(joined[0], "1. Birinchi savol matni bu yerda va uning davomi ikkinchi qatorda.");
  console.log('✅ Cleaner: Line joiner passed');
}

// 3. ABC Format with # Prefix
{
  const text = `
1. O'zbekiston Respublikasi poytaxti qaysi shahar?
#A) Toshkent
B) Samarqand
C) Buxoro
D) Xiva

2. Amir Temur tavallud topgan shahar?
A) Toshkent
#B) Shahrisabz
C) Samarqand
D) Termiz
  `;
  const res = parseQuizInput(text);
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.questions.length, 2);
  assert.strictEqual(res.questions[0].correctOptionId, 0);
  assert.strictEqual(res.questions[1].correctOptionId, 1);
  console.log('✅ Parser: ABC format with # prefix passed');
}

// 4. ABC Format with Suffix Indicator
{
  const text = `
1. Quyosh tizimidagi eng katta sayyora qaysi?
A) Mars
B) Yer
C) Yupiter
D) Venera
To'g'ri javob: C
  `;
  const res = parseQuizInput(text);
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.questions.length, 1);
  assert.strictEqual(res.questions[0].correctOptionId, 2);
  console.log('✅ Parser: ABC format with "To\'g\'ri javob: C" passed');
}

// 5. ABC Format with End-of-text Answer Keys
{
  const text = `
1. Alisher Navoiy qachon tug'ilgan?
A) 1441-yil
B) 1483-yil
C) 1336-yil

2. Zahiriddin Muhammad Bobur qachon tug'ilgan?
A) 1441-yil
B) 1483-yil
C) 1500-yil

Javoblar: 1-A, 2-B
  `;
  const res = parseQuizInput(text);
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.questions.length, 2);
  assert.strictEqual(res.questions[0].correctOptionId, 0);
  assert.strictEqual(res.questions[1].correctOptionId, 1);
  console.log('✅ Parser: ABC format with end-of-text Answer Keys passed');
}

// 6. GIFT Format
{
  const text = `
O'zbekiston mustaqillikka qachon erishgan? {
=1991-yil #1-sentabr
~1990-yil
~1992-yil
~1989-yil
}
  `;
  const res = parseQuizInput(text);
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.questions.length, 1);
  assert.strictEqual(res.questions[0].correctOptionId, 0);
  assert.strictEqual(res.questions[0].explanation, '1-sentabr');
  console.log('✅ Parser: GIFT format with feedback passed');
}

// 6b. GIFT Format with Numbered Titles (::1::), Comments and Multiple Questions
{
  const text = `
// GIFT test comment
::1:: Birinchi savol matni? {
=To'g'ri javob
~Xato javob 1
~Xato javob 2
}

::2:: Ikkinchi savol matni? {
~Xato javob 1
=To'g'ri javob
~Xato javob 2
}
  `;
  const res = parseQuizInput(text);
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.questions.length, 2);
  assert.strictEqual(res.questions[0].questionText, 'Birinchi savol matni?');
  assert.strictEqual(res.questions[0].correctOptionId, 0);
  assert.strictEqual(res.questions[1].questionText, 'Ikkinchi savol matni?');
  assert.strictEqual(res.questions[1].correctOptionId, 1);
  console.log('✅ Parser: GIFT format with ::title:: and comments passed');
}

// 7. Block Format (++++ / ====)
{
  const text = `
++++
Tinch okeani Yer sharidagi eng katta okeanmi?
====
#Ha
====
Yo'q
====
Balki
  `;
  const res = parseQuizInput(text);
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.questions.length, 1);
  assert.strictEqual(res.questions[0].correctOptionId, 0);
  console.log('✅ Parser: Block format (++++ / ====) passed');
}

// 8. Legacy Format (? / + / =)
{
  const text = `
?2 + 2 nechaga teng?
+4
=3
=5
=6
  `;
  const res = parseQuizInput(text);
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.questions.length, 1);
  assert.strictEqual(res.questions[0].correctOptionId, 0);
  console.log('✅ Parser: Legacy format (? / + / =) passed');
}

// 8b. Legacy Format with '-' wrong options (? / + / -) and skipped answerless '?' block
{
  const text = `
? Javobsiz savol?
? Variant 1
? Variant 2
? Diniy ongning asosiy mazmuni nimadan iborat?
- Iqtisodiy qonuniyatlarni o'rganishdan
- Davlat boshqaruvini tashkil etishdan
+ Ilohiy kuchga ishonch va hayot mazmuni haqidagi diniy tasavvurlardan
- Tabiat hodisalarini faqat ilmiy tajriba bilan izohlashdan
  `;
  const res = parseQuizInput(text);
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.questions.length, 1);
  assert.strictEqual(res.questions[0].questionText, "Diniy ongning asosiy mazmuni nimadan iborat?");
  assert.strictEqual(res.questions[0].options.length, 4);
  assert.strictEqual(res.questions[0].correctOptionId, 2);
  console.log('✅ Parser: Legacy format (? / + / -) passed');
}

// 9. Validator Error Detection
{
  const invalidText = `
1. To'g'ri javobi belgilanmagan savol
A) Variant 1
B) Variant 2
  `;
  const res = parseQuizInput(invalidText);
  assert.strictEqual(res.success, false);
  assert(res.error.includes("to'g'ri javob belgilanmagan"));
  console.log('✅ Validator: Successfully caught missing correct answer');
}

// 10. Legacy format with questions but no correct answer (all = options)
{
  const legacyNoAnswerText = `
?Historic buildings are___________.
= very old and important buildings
=very tall buildings
=places where there are a lot of rich people
=a place which is very good for something

?Wealthy areas are______________.
=wide street with trees planted along the sides
= places where there are a lot of rich people
= a place which is very good for something
  `;
  const res = parseQuizInput(legacyNoAnswerText, 'exam.txt', 'UZ');
  assert.strictEqual(res.success, false);
  assert.strictEqual(res.questions.length, 0);
  assert(res.error.includes('2 ta savol') && res.error.includes("to'g'ri javob belgilanmagan"));
  console.log('✅ Validator: Successfully caught answerless legacy questions and reported count');
}

// 11. Math engine: Unicode math symbols, integrals, and italic alphanumerics
{
  const { hasMathFormula, normalizeLatex } = await import('../tgcloud/lib/parsers/math_engine.js');
  const sample1 = 'Agar 𝑓(𝑥) = 𝑥^{7} - √𝑥, 𝑓′(𝑥)-?';
  const sample2 = 'Aniqmas integralni toping. ∫ 8^{3𝑥}𝑑𝑥 ;';

  assert.strictEqual(hasMathFormula(sample1), true);
  assert.strictEqual(hasMathFormula(sample2), true);

  const norm1 = normalizeLatex(sample1);
  assert(norm1.includes('f(x)') && norm1.includes('\\sqrt') && norm1.includes("f'(x)"));

  const norm2 = normalizeLatex(sample2);
  assert(norm2.includes('\\int') && norm2.includes('8^{3x}'));

  console.log('✅ MathEngine: Unicode math symbols, integrals & italics normalization passed');
}

// 12. Inline Legacy Options Auto-repair
{
  const text = `
?Platon kimlar davlatni boshqaruvchilari bolishi kerak deydi?
+faylasuflar =boylar
=harbiylar =er egalari
  `;
  const res = parseQuizInput(text);
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.questions.length, 1);
  assert.strictEqual(res.questions[0].options.length, 4);
  assert.strictEqual(res.questions[0].correctOptionId, 0);
  assert.deepStrictEqual(res.questions[0].options, ['faylasuflar', 'boylar', 'harbiylar', 'er egalari']);
  console.log('✅ Parser: Inline Legacy options auto-repair passed');
}

// 13. Inline ABC Options on Single Line
{
  const text = `
1. O'zbekiston poytaxti qaysi shahar?
#A) Toshkent B) Samarqand C) Buxoro D) Xiva
  `;
  const res = parseQuizInput(text);
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.questions.length, 1);
  assert.strictEqual(res.questions[0].options.length, 4);
  assert.strictEqual(res.questions[0].correctOptionId, 0);
  assert.deepStrictEqual(res.questions[0].options, ['Toshkent', 'Samarqand', 'Buxoro', 'Xiva']);
  console.log('✅ Parser: Inline ABC options on single line passed');
}

// 14. Glued Questions with Question Mark in Option
{
  const text = `
?What kind of people like telling others what to do?
+bossy
=shy
=moody
=worried?What kind of people are not confident about themselves?
+insecure
=secure
=happy
=shy
  `;
  const res = parseQuizInput(text);
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.questions.length, 2);
  assert.strictEqual(res.questions[0].options.length, 4);
  assert.strictEqual(res.questions[0].options[3], 'worried');
  assert.strictEqual(res.questions[1].questionText, 'What kind of people are not confident about themselves?');
  assert.strictEqual(res.questions[1].options.length, 4);
  console.log('✅ Parser: Glued questions with ? separation passed');
}

// 15. Math Equation Protection (Equations with '=' must NEVER be split!)
{
  const mathLegacyText = `
?Tenglamani yeching: 2x - 4 = 6
+x = 5
=x = 3
=x = -5
=x = 0
  `;
  const res = parseQuizInput(mathLegacyText);
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.questions.length, 1);
  assert.strictEqual(res.questions[0].options.length, 4);
  assert.strictEqual(res.questions[0].correctOptionId, 0);
  assert.strictEqual(res.questions[0].options[0], 'x = 5');
  assert.strictEqual(res.questions[0].options[1], 'x = 3');
  assert.strictEqual(res.questions[0].options[2], 'x = -5');
  assert.strictEqual(res.questions[0].options[3], 'x = 0');

  const calculusText = `
?Funksiya hosilasini toping: f(x) = x^2
+f'(x) = 2x
=f'(x) = x
=f'(x) = 3x
  `;
  const res2 = parseQuizInput(calculusText);
  assert.strictEqual(res2.success, true);
  assert.strictEqual(res2.questions.length, 1);
  assert.strictEqual(res2.questions[0].options.length, 3);
  assert.strictEqual(res2.questions[0].options[0], "f'(x) = 2x");

  console.log('✅ Parser: Math equation protection (formulas with = intact) passed');
}

console.log('\n🎉 ALL HYBRID PARSER TESTS PASSED PERFECTLY!\n');
