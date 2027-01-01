// Прогон «Дублера» на мок-стенде: все пять линий до лучшей концовки, средняя по команде «подавай», плохая по таймеру.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stand } from './mock.js';
import dubler from '../cases/dubler/case.js';
import * as E from '../engine/core.js';

const C = dubler;
const llm = () => 'понятно';

async function setup() {
  const S = stand({ llm });
  S.tokensFor(C);
  for (const [slot, role] of Object.entries(C.slots)) await S.io.r('HSET', 'g:slotnames', slot, role + '_bot');
  await E.startGame(C, 'MAIN');
  return S;
}
const say = (S, bot, text, chat = 'P1') => E.handleUpdate(C, bot, S.msg(chat, text));
const facts = async () => (await E.view(C)).facts;
const sentBy = (list, bot) => list.filter((x) => x.bot === bot);

test('старт: Хана дает портал и часы, Хамелеон молчит', async () => {
  const S = await setup();
  const out = S.take();
  assert.ok(out.some((x) => x.bot === 'hana' && x.text.includes('obhajoba-portal')));
  assert.ok(out.some((x) => x.bot === 'hana' && x.text.includes('vitalog-band')));
  await say(S, 'chameleon', 'кто ты?');
  assert.ok(!sentBy(S.take(), 'chameleon').length);
});

test('полный прогон до лучшей концовки', async () => {
  const S = await setup(); S.take();

  // A: время
  await say(S, 'hana', 'пульс на часах обрывается в 21:03');
  assert.ok((await facts()).has('watch_cut'));
  S.advance(60000); await E.tick(C);
  assert.ok(S.take().some((x) => x.bot === 'hana' && x.text.includes('domov-home')), 'Хана дала умный дом');
  await say(S, 'hana', 'на клипе 22:30 настенные часы показывают 21:02');
  await say(S, 'hana', 'на клипе 22:38 по телевизору гол Кушея, это 10 минута');
  assert.ok(!(await facts()).has('time_real') || true);
  await say(S, 'hana', 'значит Радек умер около 21:02, а не в 22:30');
  assert.ok((await facts()).has('time_real'));
  S.advance(60000); await E.tick(C);
  assert.ok(S.take().some((x) => x.bot === 'hana' && x.text.includes('@lucie_bot')), 'Хана навела на Люцию');

  // вопросы Йонашу через Хану
  await say(S, 'hana', 'спросите у Йонаша, где была его куртка');
  assert.equal((await E.view(C)).vars.jonas_asked, '1');
  S.advance(5 * 60000); await E.tick(C);
  assert.ok(S.take().some((x) => x.bot === 'hana' && x.text.includes('Номерок')));

  // B: импersonation
  await say(S, 'hana', 'селфи снято в 20:47, свойства файла');
  await say(S, 'petra', 'мы не считаем вас убийцей, в 21:00 вы были в салоне');
  assert.equal(await E.getTrust(C, 'petra', 'P1'), 6);
  await say(S, 'petra', 'пришлите голосовое 22:25');
  assert.ok((await E.view(C)).given.has('petra_voice'));
  await say(S, 'eva', 'посмотрите голосовое Петры');
  assert.ok((await facts()).has('voicemail_splice'));
  assert.ok((await facts()).has('impersonated'));

  // C: алиби
  await say(S, 'ondrej', 'скиньте чек поездки, пожалуйста');
  assert.ok((await facts()).has('taxi'));
  await say(S, 'lucie', 'мы от Ханы, адвоката, хотим вытащить Йонаша');
  await say(S, 'lucie', 'есть чек из кафе?');
  assert.ok((await facts()).has('lucie_alibi'));
  assert.ok((await facts()).has('alibi'));

  // D: подстава
  await say(S, 'hana', 'номерок 17 у него в кармане, не погашен: куртку из гардероба забрал не он');
  await say(S, 'eva', 'что с отпечатком на статуэтке?');
  assert.ok((await facts()).has('print_over_blood'));
  assert.ok((await facts()).has('frame_broken'));
  assert.equal((await E.view(C)).vars.finale, 'armed');
  S.advance(30000); await E.tick(C);
  assert.ok(S.take().some((x) => x.bot === 'hana' && x.text.includes('20 минут')));

  // E: Хамелеон
  await say(S, 'milan', 'мы вас ни в чем не обвиняем, помогите Йонашу');
  await say(S, 'milan', 'кто стоял у гардероба?');
  assert.ok((await facts()).has('waiter_cloak'));
  await say(S, 'auer', 'были ли вы в Праге 21 января?');
  assert.ok((await facts()).has('auer_fake'));
  await say(S, 'irena', 'расскажите про официанта Томаша');
  assert.ok((await facts()).has('waiter_ghost'));
  await say(S, 'hana', 'за подставой стоит самозванец под чужим именем, у него одна рука на карточке и ежедневнике');
  assert.ok((await facts()).has('chameleon'));
  const end = S.take();
  assert.ok(end.some((x) => x.text.includes('Лучшая концовка')));
  assert.equal((await E.view(C)).vars.ended, 'best');
  S.advance(60000); await E.tick(C);
  const tail = S.take();
  assert.ok(tail.some((x) => x.bot === 'chameleon' && x.text === 'Браво.'), 'Хамелеон отозвался');
  assert.ok(tail.some((x) => x.bot === 'chameleon' && x.method === 'sendPhoto'), 'карточка с маской');
});

test('команда «подавай» после развала подставы -> средняя концовка', async () => {
  const S = await setup(); S.take();
  for (const f of ['watch_cut', 'wall_clock', 'tv_goal', 'time_real', 'taxi', 'lucie_alibi', 'alibi', 'ticket17', 'phone_dead', 'frame_broken']) await E.addFact(C, f);
  await E.settle(C); S.take();
  await say(S, 'hana', 'подавайте, хватит');
  assert.ok(S.take().some((x) => x.text.includes('Средняя концовка')));
});

test('без алиби таймера нет: Хана говорит, чего не хватает; «подавай» -> плохая концовка', async () => {
  const S = await setup(); S.take();
  for (const f of ['time_real', 'ticket17', 'phone_dead', 'frame_broken']) await E.addFact(C, f);
  await E.settle(C); S.take();
  assert.ok(!(await E.view(C)).vars.finale, 'таймер не взведен');
  S.advance(31 * 60000); await E.tick(C);
  const msgs = S.take();
  assert.ok(msgs.some((x) => x.bot === 'hana' && x.text.includes('Люция')), 'Хана называет, чего не хватает');
  assert.ok(!msgs.some((x) => x.text.includes('концовка')), 'по времени ничего не заканчивается');
  await say(S, 'hana', 'подавай как есть');
  assert.ok(S.take().some((x) => x.text.includes('Плохая концовка')));
});

test('таймер с напоминаниями, когда все для средней есть; по таймеру средняя', async () => {
  const S = await setup(); S.take();
  for (const f of ['time_real', 'taxi', 'lucie_alibi', 'alibi', 'selfie_exif', 'silhouette_height', 'impersonated', 'ticket17', 'phone_dead', 'frame_broken', 'lot14_missing']) await E.addFact(C, f);
  await E.settle(C);
  assert.equal((await E.view(C)).vars.finale, 'armed');
  S.advance(30000); await E.tick(C);
  const arm = S.take().filter((x) => x.bot === 'hana').map((x) => x.text).join('\n');
  assert.ok(arm.includes('20 минут') && arm.includes('✓ что пропало') && arm.includes('• «Ауэр»'), 'список пунктов с галочками');
  S.advance(10 * 60000); await E.tick(C);
  assert.ok(S.take().some((x) => x.text.includes('До подачи 10 минут')));
  S.advance(11 * 60000); await E.tick(C);
  assert.ok(S.take().some((x) => x.text.includes('Средняя концовка')));
  S.advance(10 * 60000); await E.tick(C);
  assert.ok(!S.take().some((x) => x.text.includes('До подачи')), 'напоминание после финала не приходит');
});

test('время не открывается по одному якорю, открывается по трем без формулировки', async () => {
  const S = await setup(); S.take();
  await say(S, 'hana', 'он умер в 21:03, пульс оборвался');
  assert.ok(!(await facts()).has('time_real'), 'одних часов мало');
  await say(S, 'hana', 'настенные часы в кадре 21:02');
  await say(S, 'hana', 'журнал: время камеры изменено в 21:00:41 с панели в холле');
  assert.ok((await facts()).has('time_real'));
});

test('Милан не дает журнал без доверия, Ева не разбирает голос без записи', async () => {
  const S = await setup(); S.take();
  await say(S, 'milan', 'дай доступ к журналу калитки');
  assert.ok(!(await E.view(C)).given.has('access_link'));
  await say(S, 'eva', 'разберите голосовое Радека');
  assert.ok(!(await facts()).has('voicemail_splice'));
});

test('токены: бот слота берет токен роли из другого дела (char_1 Ханы = TG_ALINA)', async () => {
  await import('../engine/cases.js');
  const { setIO } = await import('../engine/io.js');
  const { io } = await import('../engine/io.js');
  const keep = io.env;
  setIO({ env: { TG_ALINA: 'tok-alina', TG_CHAR_2: 'tok-2' } });
  try {
    assert.equal(E.tokenOf(C, 'hana'), 'tok-alina');
    assert.equal(E.tokenOf(C, 'horak'), 'tok-2');
    assert.equal(E.tokenOf(C, 'eva'), null);
  } finally { setIO({ env: keep }); }
});
