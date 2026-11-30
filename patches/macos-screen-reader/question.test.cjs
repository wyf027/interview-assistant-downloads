const { test } = require('node:test');
const assert = require('node:assert/strict');
const { formatAnswer, recognizeQuestion, rowsFromBoxes } = require('./question.cjs');

const box = (text, x, y, width = 0.15) => ({ text, x, y, width, height: 0.02 });

test('excludes sidebar text, finds the pointed question, and restores the original option order', () => {
    const rows = rowsFromBoxes([
        box('1. Which is even?', 0.28, 0.12),
        box('A. Three', 0.28, 0.16), box('B. Four', 0.28, 0.19),
        box('2. 多选题：以下哪些是质数？', 0.28, 0.38),
        box('Unrelated sidebar', 0.02, 0.42), box('A. 2', 0.28, 0.421),
        box('Different sidebar row', 0.02, 0.46), box('B. 4', 0.28, 0.461),
        box('C. 7', 0.28, 0.51), box('下一题', 0.28, 0.55),
        box('Unrelated footer', 0.28, 0.62),
    ]);
    const question = recognizeQuestion(rows, 0.46, false);
    assert.equal(question.number, '2');
    assert.equal(question.text, '2. 多选题:以下哪些是质数?');
    assert.deepEqual(question.choices, [['A', '2'], ['B', '4'], ['C', '7']]);
    assert.equal(formatAnswer('{"choices":["C","A"]}', question), 'A. 2\nC. 7');
    assert.throws(() => formatAnswer('{"choices":["D"]}', question));
    assert.equal(recognizeQuestion(rows, 0.2, false).number, '1');
});

test('keeps numbered blanks and rejects mismatched model output', () => {
    const rows = rowsFromBoxes([box('3. 填空题：1 + 1 = ____，2 + 2 = ____。', 0.12, 0.19)]);
    const question = recognizeQuestion(rows, null, true);
    assert.equal(question.blankCount, 2);
    assert.equal(formatAnswer('{"blanks":[2,4]}', question), '第 1 空　2\n第 2 空　4');
    assert.throws(() => formatAnswer('{"blanks":[2]}', question));
});

test('automatic capture skips pages without a question', () => {
    const rows = rowsFromBoxes([box('最近浏览', 0.1, 0.15), box('News', 0.5, 0.43), box('返回', 0.2, 0.5)]);
    assert.equal(recognizeQuestion(rows, 0.5, false), null);
});
