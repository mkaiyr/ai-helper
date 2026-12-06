// Русский и казахский: одинаковый набор строк, у каждого data-i18n в разметке есть перевод.
// Правильность казахских формулировок тест не проверяет — это задача носителя языка (этап I).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'i18n.js'), 'utf8'), sandbox);
const { ru, kk } = sandbox.window.I18N;
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

test('ключи русского и казахского совпадают', () => {
  const only = (a, b) => Object.keys(a).filter(k => !(k in b));
  // months/weekdays есть только в kk: для русского дата форматируется через Intl
  assert.deepEqual(only(ru, kk), ['ruPlural', 'deg', 'pct', 'mtr'].filter(k => k in ru));
  assert.deepEqual(only(kk, ru).filter(k => !['months', 'weekdays'].includes(k)), []);
});

test('у каждого data-i18n из index.html есть строка на обоих языках', () => {
  const keys = [...html.matchAll(/data-i18n(?:-label)?="([^"]+)"/g)].map(m => m[1]);
  assert.ok(keys.length > 30);
  for (const k of keys) {
    assert.equal(typeof ru[k], 'string', `ru.${k}`);
    assert.equal(typeof kk[k], 'string', `kk.${k}`);
    assert.ok(kk[k].trim(), `kk.${k} пустая`);
  }
});

test('новые строки этапа C есть на обоих языках и различаются', () => {
  for (const k of ['camBusy', 'camNone', 'camHidden', 'camLost', 'camAutoOff', 'installTitle', 'installText', 'installHow',
    'installLater', 'installLaterSaid', 'installIos', 'installAndroid', 'installDesktop', 'installPress', 'installDone', 'installOk']) {
    assert.ok(ru[k] && kk[k], k);
    assert.notEqual(ru[k], kk[k], `${k}: казахская строка совпадает с русской`);
  }
});
