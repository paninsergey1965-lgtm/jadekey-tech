import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('./jk-english.js', import.meta.url), 'utf8'), context);
const { translate } = context.window.JKEnglish;

test('English verification instructions use the same label as the button', () => {
  const button = translate('Проверить подтверждение');
  const message = ', нажми ссылку и вернись сюда. Нажми «Проверить подтверждение». Если письма нет, проверь «Спам».';
  assert.equal(translate(message), ', follow the link and return here. Tap “' + button + '”. If you can\'t find the email, check your spam folder.');
});

test('gift links preserve names even when they are also translatable words', () => {
  assert.equal(translate('Любовь, это твой талисман'), 'Любовь, this is your talisman');
  assert.equal(translate('Печенье от: Луна'), 'Cookie from: Луна');
  assert.equal(translate('$&, это твой талисман'), '$&, this is your talisman');
});

test('lunar symbols inside generated messages translate along with the label', () => {
  assert.equal(translate('Твой лунный день рождения — 24-е сутки, «Медведь»'), 'Your lunar birthday is day 24, the Bear');
});
