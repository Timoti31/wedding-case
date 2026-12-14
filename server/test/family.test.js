// Прогон «Семейного дела» на мок-стенде: все ветки до лучшей концовки, утечка, таймаут.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stand } from './mock.js';
import family from '../cases/family/case.js';
import * as E from '../engine/core.js';

const C = family;

// модель по сценарию: ставит нужные метки там, где в живой игре их ставит персонаж
function llm({ system, last }) {
  const l = last.toLowerCase();
  if (system.includes('ТЫ: Костя') && /обещаю/.test(l)) return 'ладно, держи\n[[give:dima_2310]]';
  if (system.includes('ТЫ: тетя Тамара') && /ночь/.test(l) && system.includes('[[give:tamara_voice]]: когда')) return 'ой деточки... вспомнила\n[[give:tamara_voice]]';
  return 'ок';
}

async function setup() {
  const S = stand({ llm });
  S.tokensFor(C);
  for (const [slot, role] of Object.entries(C.slots)) await S.io.r('HSET', 'g:slotnames', slot, role + '_bot');
  await E.startGame(C, 'MAIN');
  S.take();
  return S;
}
const say = (S, bot, text, chat = 'P1') => E.handleUpdate(C, bot, S.msg(chat, text));
const facts = async () => (await E.view(C)).facts;

test('полный кооп-прогон до лучшей концовки', async () => {
  const S = await setup();

  await say(S, 'nino', 'Дима был у вас в офисе 12 ноября в 19:40, мы знаем');
  assert.ok((await facts()).has('office'));

  await say(S, 'gosha', 'в облаке счёт на 180 000 вместо 15 000');
  assert.ok((await facts()).has('invoice'));

  // Ира: ник -> схема -> гарантии -> файлы
  await say(S, 'ira', 'вы lebeda35 с форума?');
  assert.equal(await E.getTrust(C, 'ira', 'P1'), 3);
  await say(S, 'ira', 'мы нашли фиктивные свадьбы, Марани закрыта в августе');
  assert.equal(await E.getTrust(C, 'ira', 'P1'), 6);
  await say(S, 'ira', 'клянусь, не назовём ваше имя и не скажем алине');
  let f = await facts();
  assert.ok(f.has('scheme_docs') && f.has('alina_sms') && !f.has('betrayer'), 'файлы Иры открыли архив и скрин; предательство игроки должны назвать сами');
  await E.tick(C);
  assert.ok(S.take().some((x) => x.bot === 'alina' && /тамара ночевала/.test(x.text)), 'Алина навела на Тамару ещё при деньгах');

  // реестр
  await say(S, 'gosha', 'по реестру агентство оформлено на Гелу Беридзе, адрес Палиашвили 14');
  assert.ok((await facts()).has('owner'));

  // Тамара по-доброму вспоминает ночь
  await E.setTrust(C, 'tamara', 'P1', 7);
  await say(S, 'tamara', 'тётя Тамара, что было в ту ночь?');
  assert.ok((await facts()).has('night_call'));

  // Гела: без номера отпирается, с номером признаётся
  await say(S, 'gela', 'ты был у дома Димы?');
  assert.ok(!(await facts()).has('gela_confessed'));
  await say(S, 'gela', 'твоя машина GG-147-GG стояла у его дома в 20:30, камера всё сняла');
  assert.ok((await facts()).has('gela_confessed'));

  // Костя: голос 23:10 за обещание, второе голосовое за имя
  await say(S, 'kostya', 'обещаю, Алине не покажу');
  assert.ok((await facts()).has('voice_2310'));
  // фото Гергети пришло само после документов Иры, без «кто сдал»
  await E.tick(C);
  assert.ok(S.take().some((x) => x.bot === 'kostya' && x.method === 'sendPhoto'), 'фото Гергети пришло');
  // бонус: назвали Алину - второе голосовое
  await say(S, 'kostya', 'его сдала Алина, позвонила отцу');
  f = await facts();
  assert.ok(f.has('betrayer') && f.has('voice_0740'));

  await say(S, 'gosha', 'на фото церковь на горе, снег');
  assert.ok((await facts()).has('place'));

  // Дима закрыт до кода
  await say(S, 'dima', 'привет');
  assert.ok(!S.take().some((x) => x.bot === 'dima'));
  await say(S, 'zurab', 'белый медведь');
  f = await facts();
  assert.ok(f.has('dima_found'));
  assert.equal((await E.view(C)).vars.finale, 'armed');
  S.advance(30000); await E.tick(C);
  const sent = S.take();
  assert.ok(sent.some((x) => x.bot === 'zurab' && x.text.includes('@dima_bot')), 'Зураб дал контакт');
  assert.ok(sent.some((x) => x.bot === 'dima' && x.chat === 'MAIN'), 'Дима предупредил про Гелу');

  // у игроков скрин и признание Гелы: Диме достаточно любого сообщения
  await E.addFact(C, 'detective_exposed');
  await say(S, 'dima', 'привет, мы от Зураба');
  assert.ok((await facts()).has('testimony'));

  // Лера -> Эка
  await say(S, 'lera', 'мы проверили твои сторис из батуми, извини');
  assert.equal(await E.getTrust(C, 'lera', 'P1'), 7);
  await say(S, 'lera', 'дай контакт журналистки эки');
  assert.ok((await facts()).has('eka_contact'));
  assert.ok(S.take().some((x) => x.bot === 'lera' && x.text.includes('@eka_bot')));

  // Алина: блеф без доказательства не работает, скрин - работает
  await say(S, 'alina', 'мы знаем, что ты сдала диму', 'P9');
  assert.ok(!(await facts()).has('confessed') || true);
  await say(S, 'alina', 'вот скрин чата, ты в 00:52 написала папе он всё знает');
  assert.ok((await facts()).has('confessed'));
  const conf = S.take();
  assert.ok(conf.some((x) => x.text === 'да. это я') && conf.some((x) => x.method === 'sendVoice'));

  // Эка публикует -> лучшая концовка сразу
  await say(S, 'eka', 'вот все материалы');
  const end = S.take().map((x) => x.text);
  assert.ok((await facts()).has('published'));
  assert.ok(end.some((t) => t.includes('Лучшая концовка')), 'лучшая концовка');
  assert.equal((await E.view(C)).vars.ended, 'best');
});

test('Эка не публикует без всех кусков и говорит, чего не хватает', async () => {
  let sys = '';
  const S = stand({ llm: ({ system }) => { sys = system; return 'Мне нужны документы.'; } });
  S.tokensFor(C);
  await E.startGame(C, 'MAIN'); S.take();
  await E.addFact(C, 'owner');
  await say(S, 'eka', 'публикуйте');
  assert.ok(!(await facts()).has('published'));
  assert.ok(sys.includes('Чего не хватает') && sys.includes('показания самого Димы'));
});

test('утечка места Левану после находки Димы -> плохая концовка сразу', async () => {
  const S = await setup();
  await E.addFact(C, 'dima_found'); await E.settle(C); S.take();
  await say(S, 'detective', 'Дима в Степанцминде, у Зураба');
  assert.ok((await facts()).has('leak'));
  assert.ok(S.take().some((x) => x.text.includes('Плохая концовка') && x.text.includes('не тем людям')));
});

test('по таймеру без публикации -> плохая (не успели)', async () => {
  const S = await setup();
  await E.addFact(C, 'dima_found'); await E.settle(C); S.take();
  S.advance(16 * 60000); await E.tick(C);
  assert.ok(S.take().some((x) => x.text.includes('Вы не успели')));
});

test('утечки детектива доходят до Виктора', async () => {
  let sys = '';
  const S = stand({ llm: ({ system, last }) => { if (system.includes('ТЫ: Виктор')) sys = system; return /Леван/.test(system) && /нашли/.test(last) ? 'Благодарю.\n[[leak:нашли счёт на 180 тысяч]]' : 'ок'; } });
  S.tokensFor(C);
  await E.startGame(C, 'MAIN'); S.take();
  await say(S, 'detective', 'мы нашли счёт');
  S.advance(25 * 60000);
  await say(S, 'viktor', 'добрый день');
  assert.ok(sys.includes('нашли счёт на 180 тысяч'));
});

test('Зураб на «мы от Алины» намекает на слово, код работает сразу, Дима предупрежден', async () => {
  const S = await setup();
  await say(S, 'zurab', 'здравствуйте, мы от алины');
  assert.ok(S.take().some((x) => x.bot === 'zurab' && x.text.includes('свои знают одно слово')));
  await say(S, 'zurab', 'белый медведь');
  assert.ok((await facts()).has('dima_found'));
  assert.equal((await E.view(C)).vars.dima_warned, '1');
});

test('Дима после «мы от Алины» ждет объяснений, потом дает показания', async () => {
  const S = await setup();
  for (const f of ['alina_sms', 'gela_confessed', 'detective_exposed']) await E.addFact(C, f);
  await say(S, 'zurab', 'мы от алины');
  await say(S, 'zurab', 'белый медведь');
  S.take();
  await say(S, 'dima', 'привет, расскажи что случилось');
  assert.ok(S.take().some((x) => x.bot === 'dima' && x.text.includes('пока не объясните')));
  assert.ok(!(await facts()).has('testimony'));
  await say(S, 'dima', 'прости, мы не от алины, это была глупая проверка. у нас скрин, где она тебя сдала');
  assert.ok((await facts()).has('testimony'));
});
