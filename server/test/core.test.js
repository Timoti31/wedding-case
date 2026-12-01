// Тесты ядра на демо-деле: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stand } from './mock.js';
import demo from './demo-case.js';
import * as E from '../engine/core.js';

function setup(llm) {
  const S = stand({ llm });
  S.tokensFor(demo);
  return S;
}

test('старт, промт по фактам, выдача предмета открывает факт и событие', async () => {
  let lastSystem = '';
  const S = setup(async ({ system }) => { lastSystem = system; return 'ответ модели'; });
  await E.startGame(demo, 'MAIN');
  assert.deepEqual(S.take().map((x) => x.text), ['старт']);

  // до открытия факта хозяйка его не знает
  await E.handleUpdate(demo, 'host', S.msg('P1', 'что знаешь'));
  assert.ok(!lastSystem.includes('ЗНАЕШЬ_ПРО_ОФИС'));
  S.take();

  // друг по правилу выдаёт голосовое -> факт office -> событие хозяйки в общий чат
  await E.handleUpdate(demo, 'friend', S.msg('P1', 'скажи пароль'));
  const out = S.take();
  assert.ok(out.some((x) => x.bot === 'friend' && x.text === 'ладно, держи'));
  assert.ok(out.some((x) => x.method === 'sendVoice' && x.text.endsWith('/m/v.ogg')));
  assert.ok(out.some((x) => x.bot === 'host' && x.chat === 'MAIN' && x.text === 'офис?!'));
  const v = await E.view(demo);
  assert.ok(v.facts.has('office') && v.given.has('voice'));

  // теперь знание в промте есть
  await E.handleUpdate(demo, 'host', S.msg('P1', 'а теперь'));
  assert.ok(lastSystem.includes('ЗНАЕШЬ_ПРО_ОФИС'));
});

test('модель не может открыть чужой факт и выдать предмет без доверия', async () => {
  const S = setup(async () => 'хм\n[[fact:found]]\n[[give:voice]]\n[[confess]]');
  await E.startGame(demo, 'MAIN'); S.take();
  await E.handleUpdate(demo, 'friend', S.msg('P2', 'привет'));
  const v = await E.view(demo);
  assert.ok(!v.facts.has('found'), 'found не входит в canFacts друга');
  assert.ok(!v.given.has('voice'), 'доверие 4 < 6');
});

test('модель открывает свой факт меткой', async () => {
  const S = setup(async () => 'да, счёт завышен\n[[fact:money]]');
  await E.startGame(demo, 'MAIN'); S.take();
  await E.handleUpdate(demo, 'friend', S.msg('P3', 'счёт?'));
  assert.ok((await E.view(demo)).facts.has('money'));
});

test('закрытый персонаж молчит до факта; финал армится и выдаётся по дедлайну', async () => {
  const S = setup(async () => 'ок');
  await E.startGame(demo, 'MAIN'); S.take();
  await E.handleUpdate(demo, 'hidden', S.msg('P4', 'эй'));
  assert.equal(S.take().length, 0);

  await E.handleUpdate(demo, 'host', S.msg('MAIN', '@x мы нашли его', { type: 'group' }));
  // в группе без упоминания хозяйка не отвечает -> факт не ставится
  assert.ok(!(await E.view(demo)).facts.has('found'));
  await E.handleUpdate(demo, 'host', S.msg('P4', 'мы нашли его'));
  const out = S.take();
  assert.ok(out.some((x) => x.text === 'таймер пошёл'));
  assert.equal((await E.view(demo)).vars.finale, 'armed');

  await E.handleUpdate(demo, 'hidden', S.msg('P4', 'эй'));
  assert.ok(S.take().some((x) => x.bot === 'hidden'));

  await E.tick(demo); assert.ok(!S.take().some((x) => /ЛУЧШАЯ|ХОРОШАЯ|ПЛОХАЯ/.test(x.text)));
  S.advance(16 * 60000);
  await E.tick(demo);
  const end = S.take().map((x) => x.text);
  assert.ok(end.includes('ПЛОХАЯ') && end.includes('итог: bad'));
  await E.tick(demo);
  assert.equal(S.take().length, 0, 'концовка только один раз');
});

test('лучшая концовка выдаётся досрочно', async () => {
  const S = setup(async () => 'ок');
  await E.startGame(demo, 'MAIN'); S.take();
  await E.addFact(demo, 'money'); await E.addFact(demo, 'found'); await E.setVar(demo, 'confessed', 1);
  await E.settle(demo);
  assert.ok(S.take().some((x) => x.text === 'ЛУЧШАЯ'));
});

test('хаб пересылает личку в общий чат, контакт по просьбе, sanitize режет чужие ссылки и ники', async () => {
  const S = setup(async () => 'смотри https://evil.com и @randomguy\n\nа вот норм');
  await S.io.r('HSET', 'g:slotnames', 'char_2', 'friend_bot');
  await E.startGame(demo, 'MAIN'); S.take();
  await E.handleUpdate(demo, 'host', S.msg('P5', 'дай контакт друга пожалуйста'));
  const out = S.take();
  assert.ok(out.some((x) => x.chat === 'MAIN' && x.text.startsWith('✉️')));
  const texts = out.filter((x) => x.chat === 'MAIN').map((x) => x.text).join('\n');
  assert.ok(!texts.includes('evil.com') && !texts.includes('@randomguy'));
  assert.ok(texts.includes('@friend_bot'));
});

test('сброс игры чистит состояние дела', async () => {
  const S = setup(async () => 'ок');
  await E.startGame(demo, 'MAIN');
  await E.addFact(demo, 'money');
  await E.resetGame(demo);
  const v = await E.view(demo);
  assert.equal(v.facts.size, 0);
  assert.equal(await S.io.r('GET', 'g:demo:chat:main'), 'MAIN');
});
