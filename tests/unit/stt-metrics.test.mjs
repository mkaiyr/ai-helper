// Метрики страницы lab/stt-lab.html
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wer, cer, specialLetterErrors, toCsv, normText } from '../../lib/stt-metrics.mjs';

test('WER и CER', () => {
  assert.equal(wer('Сағат неше?', 'сағат неше'), 0);
  assert.equal(wer('Сағат неше?', 'сагат неше'), 0.5);
  assert.equal(wer('мен қайдамын', ''), 1);
  assert.ok(Math.abs(cer('Сағат неше', 'Сагат неше') - 1 / 9) < 1e-9);
  assert.equal(wer('', ''), 0);
});
test('потерянные особые буквы', () => {
  const r = specialLetterErrors('Қолымда не бар? Әже үйде.', 'Колымда не бар? Әже уйде.');
  assert.equal(r.total, 3);
  assert.equal(r.missed, 2);
  assert.deepEqual(r.byLetter['қ'], { ref: 1, missed: 1 });
});
test('нормализация и CSV', () => {
  assert.equal(normText('«Алия», ЁЛКА — тест!'), 'алия елка тест');
  const csv = toCsv([{ id: 1, lang: 'kk', engine: 'Gemini', reference: 'а "б"', hypothesis: 'а', wer: 0.5, cer: 0.25, special_total: 0, special_missed: 0, ms: 812.4 }]);
  assert.match(csv.split('\n')[1], /^"1","kk","Gemini","а ""б""","а","0.5","0.25","0","0","812.4"$/);
});
