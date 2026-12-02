// Вебхук v2: слот -> роль, секрет, склейка серии в личке, ответ одним ходом.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stand } from './mock.js';
import family from '../cases/family/case.js';
import handler from '../api/tg/[bot].js';

const res = () => { const o = { code: 200 }; o.status = (c) => { o.code = c; return o; }; o.send = () => o; return o; };

test('вебхук: чужой секрет отклоняется, личка склеивается и отвечает роль слота', async () => {
  let calls = 0;
  const S = stand({ llm: ({ last }) => { calls++; return 'ответ на: ' + last; } });
  S.tokensFor(family);
  const r1 = res();
  await handler({ query: { bot: 'char_6' }, headers: { 'x-telegram-bot-api-secret-token': 'bad' }, body: {} }, r1);
  assert.equal(r1.code, 401);
  const up = (id, text) => ({ update_id: id, message: { message_id: id, chat: { id: 77, type: 'private', first_name: 'Тим' }, from: { first_name: 'Тим' }, text } });
  // две реплики подряд: первая копится, вторая уходит в ту же серию до срока склейки
  S.env.BURST_MS = '1000';
  // обе реплики приходят, пока первый запрос ждёт окно склейки
  await Promise.all([
    handler({ query: { bot: 'char_6' }, headers: { 'x-telegram-bot-api-secret-token': 's' }, body: up(1, 'здравствуйте') }, res()),
    handler({ query: { bot: 'char_6' }, headers: { 'x-telegram-bot-api-secret-token': 's' }, body: up(2, 'вы Нино?') }, res()),
  ]);
  // дубль update_id игнорируется
  await handler({ query: { bot: 'char_6' }, headers: { 'x-telegram-bot-api-secret-token': 's' }, body: up(2, 'вы Нино?') }, res());
  assert.equal(calls, 1, 'одна серия = один ход');
  const out = S.take().filter((x) => x.method === 'sendMessage');
  assert.ok(out.some((x) => x.bot === 'nino' && x.text.includes('здравствуйте') && x.text.includes('вы Нино?')));
});
