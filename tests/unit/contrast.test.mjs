// Контраст цветов из styles.css (WCAG 2.2): текст ≥ 4,5:1, крупный текст и рамки/фокус ≥ 3:1.
// axe не может проверить текст на градиентах — поэтому ключевые пары считаем здесь, по самим стилям.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
const v = name => css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'))[1];
const lum = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const gradient = selector => {
  const block = css.slice(css.indexOf(selector)).split('}')[0];
  return block.match(/linear-gradient\([^,]+,\s*(#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/i).slice(1);
};
const hintColor = css.match(/\.talk-hint\s*{[^}]*color:\s*(#[0-9a-f]{6})/i)[1];

test('обычный текст ≥ 4,5:1', () => {
  const pairs = [
    ['--text на кнопке', v('text'), v('btn')],
    ['--text на панели', v('text'), v('panel')],
    ['--muted на панели (подписи, подсказки)', v('muted'), v('panel')],
    ['--muted на фоне (предупреждение внизу)', v('muted'), v('bg')],
    ['--accent на фоне (строка состояния)', v('accent'), v('bg')],
    ['подсказка «Говорить» на синем', hintColor, gradient('.talk {')[0]],
    ['подсказка «Говорить» на фиолетовом', hintColor, gradient('.talk {')[1]],
    ['подсказка «Слушаю» на зелёном', hintColor, gradient('body.listening .talk')[0]],
    ['подсказка «Слушаю» на синем', hintColor, gradient('body.listening .talk')[1]],
    ['SOS', v('text'), '#4a1220'],
    ['подсказка в поле ввода', '#aab6e8', '#0a1230'],
    ['«Нет интернета»', '#ffd6d6', v('bg')]
  ];
  for (const [name, fg, bg] of pairs) {
    const r = ratio(fg, bg);
    assert.ok(r >= 4.5, `${name}: ${fg} на ${bg} = ${r.toFixed(2)}:1`);
  }
});

test('рамки, фокус и крупный текст ≥ 3:1', () => {
  const pairs = [
    ['рамка кнопки', v('line'), v('btn')],
    ['рамка фокуса на фоне', v('focus'), v('bg')],
    ['рамка фокуса на кнопке', v('focus'), v('btn')],
    ['рамка «Стоп»/SOS', v('danger'), v('bg')]
  ];
  for (const [name, fg, bg] of pairs) {
    const r = ratio(fg, bg);
    assert.ok(r >= 3, `${name}: ${fg} на ${bg} = ${r.toFixed(2)}:1`);
  }
});
