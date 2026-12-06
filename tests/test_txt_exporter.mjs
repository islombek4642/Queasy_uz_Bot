import assert from 'node:assert/strict';
import { formatQuestionsAsCleanTxt } from '../tgcloud/lib/parsers/txt_exporter.js';
import { parseQuizInput } from '../tgcloud/lib/parsers/parser_engine.js';

// 1. Clean formatting without clutter
const sample = [
  {
    questionText: '? 1. O&apos;zbekiston poytaxti qaysi shahar?',
    options: ['Toshkent', 'Samarqand', 'Buxoro', 'Xiva'],
  },
  {
    questionText: '2 + 2 nechiga teng?<img src="x.png">',
    options: ['3', '4', '5', '6'],
  },
];

const txt = formatQuestionsAsCleanTxt(sample);
assert.equal(
  txt,
  "1. O'zbekiston poytaxti qaysi shahar?\n" +
    'A) Toshkent\n' +
    'B) Samarqand\n' +
    'C) Buxoro\n' +
    'D) Xiva\n\n' +
    '2. 2 + 2 nechiga teng?\n' +
    'A) 3\n' +
    'B) 4\n' +
    'C) 5\n' +
    'D) 6\n'
);

// 2. Answerless input -> parseQuizInput returns answerlessQuestions -> format -> mark * -> round-trip success
const rawAnswerless =
  '1. Quyosh tizimidagi eng katta sayyora?\nA) Yer\nB) Yupiter\nC) Mars\nD) Venera\n\n' +
  '2. Suvning kimyoviy formulasi?\nA) CO2\nB) H2O\nC) O2\nD) NaCl\n';

const res1 = parseQuizInput(rawAnswerless, 'sample.txt', 'UZ');
assert.equal(res1.success, false);
assert.equal(res1.noCorrectAnswers, true);
assert.equal(res1.answerlessQuestions.length, 2);

const cleaned = formatQuestionsAsCleanTxt(res1.answerlessQuestions);
const marked = cleaned.replace('B) Yupiter', '*B) Yupiter').replace('B) H2O', '*B) H2O');
const res2 = parseQuizInput(marked, 'sample_clean.txt', 'UZ');
assert.equal(res2.success, true);
assert.equal(res2.questions.length, 2);
assert.equal(res2.questions[0].correctOptionId, 1);
assert.equal(res2.questions[1].correctOptionId, 1);

// 3. Wrapped hyphenated words in '='-based legacy format must NOT split into options
const wrappedHyphenLegacy =
  '???Nima uchun moddalarning faolligi vaqti\n' +
  '- vaqti bilan tekshiriladi?\n' +
  '= Chunki arzon\n' +
  "= Chunki to'g'ridan\n" +
  '-\n' +
  "to'g'ri qon oqimiga tushadi\n" +
  '= Chunki yetishmaydi\n' +
  '= Chunki kuchliroq\n';

const res3 = parseQuizInput(wrappedHyphenLegacy, 'pharma.txt', 'UZ');
assert.equal(res3.success, false);
assert.equal(res3.noCorrectAnswers, true);
assert.equal(res3.answerlessQuestions.length, 1);
assert.equal(
  res3.answerlessQuestions[0].questionText,
  'Nima uchun moddalarning faolligi vaqti-vaqti bilan tekshiriladi?'
);
assert.equal(res3.answerlessQuestions[0].options.length, 4);
assert.equal(
  res3.answerlessQuestions[0].options[1],
  "Chunki to'g'ridan-to'g'ri qon oqimiga tushadi"
);

// 4. Option-count mismatch detection (dominant 4 options, 1 anomalous 3-option question)
const mismatchQuiz =
  '1. Q1?\n*A) 1\nB) 2\nC) 3\nD) 4\n\n' +
  '2. Q2?\n*A) 1\nB) 2\nC) 3\nD) 4\n\n' +
  '3. Q3?\n*A) 1\nB) 2\nC) 3\n\n' +
  '4. Q4?\n*A) 1\nB) 2\nC) 3\nD) 4\n\n' +
  '5. Q5?\n*A) 1\nB) 2\nC) 3\nD) 4\n';

const res4 = parseQuizInput(mismatchQuiz, 'mismatch.txt', 'UZ');
assert.equal(res4.success, true);
assert.equal(res4.dominantOptionCount, 4);
assert.deepEqual(res4.anomalousOptionItems, [{ index: 3, count: 3 }]);

console.log('test_txt_exporter.mjs PASSED');

