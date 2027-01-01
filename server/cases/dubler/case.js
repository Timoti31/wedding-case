// «Дублер» (серия «Хамелеон», акт 1) на ядре v2.
// Сюжет: claude/case-exonerate.md. Сайты: claude/case-dubler-sites.md. Граф: claude/case-dubler-graph.md.
import { chars, COMMON, SITES } from './chars.js';
import rules, { count, LINES } from './rules.js';
import { usernames } from '../../engine/core.js';

// Медиа дела (сделать до сборки): лежат в server/public/m/dubler/
const M = (n) => `/m/dubler/${n}`;

const facts = {
  // A. ВРЕМЯ
  watch_cut: { branch: 'ВРЕМЯ', label: 'пульс Радека обрывается в 21:03' },
  wall_clock: { branch: 'ВРЕМЯ', label: 'настенные часы 21:02 на клипе «22:30»' },
  tv_goal: { branch: 'ВРЕМЯ', label: 'гол Кушея на клипе «22:38» = около 21:10' },
  cam_log: { branch: 'ВРЕМЯ', label: 'журнал: время камеры меняли в 21:00:41 и 22:40' },
  time_real: { branch: 'ВРЕМЯ', label: 'Радек умер около 21:02', terminal: true },
  // B. ИМПЕРСОНАЦИЯ
  selfie_exif: { branch: 'ИМПЕРСОНАЦИЯ', label: 'селфи снято в 20:47, выложено в 22:29' },
  voicemail_splice: { branch: 'ИМПЕРСОНАЦИЯ', label: 'голосовое 22:25 склеено' },
  silhouette_height: { branch: 'ИМПЕРСОНАЦИЯ', label: 'силуэт в окне около 1,75, Радек 1,86' },
  diary_forged: { branch: 'ИМПЕРСОНАЦИЯ', label: 'запись «22:20, Й.» не рукой Радека' },
  impersonated: { branch: 'ИМПЕРСОНАЦИЯ', label: 'Радека изображали после смерти', terminal: true },
  // C. АЛИБИ
  taxi: { branch: 'АЛИБИ', label: 'такси 20:55, высадил у кафе в 21:02' },
  lucie_alibi: { branch: 'АЛИБИ', label: 'Люция и чек кафе: 21:02-21:40' },
  cafe_photo: { branch: 'АЛИБИ', label: 'фото кафе 21:10: Йонаш без куртки' },
  alibi: { branch: 'АЛИБИ', label: 'в 21:02 Йонаш в кафе', terminal: true },
  // D. ПОДСТАВА
  ticket17: { branch: 'ПОДСТАВА', label: 'номерок 17 не погашен: куртку взял не он' },
  phone_dead: { branch: 'ПОДСТАВА', label: 'телефон Йонаша не в сети с 21:52: угроза подменная' },
  print_over_blood: { branch: 'ПОДСТАВА', label: 'отпечаток поверх крови, перенесен лентой' },
  novak_height: { branch: 'ПОДСТАВА', label: 'бегущий около 1,75 по столбам 2,40: не Йонаш (1,91)' },
  waiter_cloak: { branch: 'ПОДСТАВА', label: 'официант подменил Милана в гардеробе в 20:57' },
  frame_broken: { branch: 'ПОДСТАВА', label: 'подстава развалена', terminal: true },
  // E. ХАМЕЛЕОН
  auer_fake: { branch: 'ХАМЕЛЕОН', label: 'настоящий Ауэр был в Вене' },
  waiter_ghost: { branch: 'ХАМЕЛЕОН', label: 'официанта Томаша не существует' },
  loop_match: { branch: 'ХАМЕЛЕОН', label: 'петля: карточка, ежедневник, лот 14 одной рукой' },
  lot14_missing: { branch: 'ХАМЕЛЕОН', label: 'лот 14 пропал из кабинета' },
  chameleon: { branch: 'ХАМЕЛЕОН', label: 'за подставой стоит самозванец с петлей в почерке', terminal: true },
};

const items = {
  domov_link: { type: 'link', url: SITES.domov, by: 'hana', repeat: true, before: 'Сестра Радека дала доступ к его умному дому. Там камера кабинета. Логин radek.j, пароль Slavia1892:' },
  grafo_link: { type: 'link', url: SITES.grafo, by: 'eva', repeat: true, before: 'Моя программа сверки. Логин eva.d, пароль petlice:' },
  access_link: { type: 'link', url: SITES.access, by: 'milan', repeat: true, requires: { trust: 6 }, before: 'Ладно. Журнал калитки и гардероба. Логин ochrana, пароль Bubenec8:' },
  salon_photo: { type: 'photo', url: M('salon.jpg'), by: 'tereza', caption: '21:02, салон' },
  tereza_lotline: { type: 'link', url: SITES.lotline, by: 'tereza', repeat: true, before: 'я все с того вечера выложила в Lotline, там и Радек, и гости:' },
  bar_photo: { type: 'photo', url: M('bar.jpg'), by: 'tereza', caption: '20:41, у бара' },
  window_photo: { type: 'photo', url: M('window.jpg'), by: 'tereza', requires: { trust: 6 }, caption: '22:05, сад' },
  taxi_receipt: { type: 'photo', url: M('taxi.jpg'), by: 'ondrej', opens: 'taxi' },
  cafe_receipt: { type: 'photo', url: M('cafe-receipt.jpg'), by: 'lucie', requires: { trust: 6 }, opens: 'lucie_alibi' },
  petra_voice: { type: 'voice', url: M('petra.ogg'), by: 'petra', requires: { trust: 6 }, before: 'Вот. Слушайте сами.' },
  doorbell_still: { type: 'photo', url: M('doorbell.jpg'), by: 'novak', caption: '22:35:12, камера на двери' },
  mask_card: { type: 'photo', url: M('card.jpg'), by: 'chameleon' },
};

const contacts = {
  hana: {
    eva: { label: 'Ева Долежалова, эксперт', stem: /ев[аеуы]|эксперт|долежал/ },
    klara: { label: 'Клара, ассистентка Радека', stem: /клар|ассистент/ },
    milan: { label: 'Милан, охранник особняка', stem: /милан|охран/ },
    tereza: { label: 'Тереза, гостья', stem: /терез|гост/ },
    petra: { label: 'Петра Свободова, партнер Радека', stem: /петр|партн/ },
    novak: { label: 'пан Новак, сосед, свидетель', stem: /новак|сосед|свидетел/ },
    horak: { label: 'инспектор Горжак', stem: /горжак|инспектор|полиц|следовател/ },
    lucie: { label: 'Люция, подруга Йонаша', stem: /люци|подруг/ },
    ondrej: { label: 'Ондржей, таксист', stem: /ондр|такси|водител/ },
  },
  klara: {
    auer: { label: 'Феликс Ауэр, Вена (контакт из списка приглашенных)', stem: /ауэр|вен[аеуы]|венск/ },
    irena: { label: 'Ирена из кейтеринга «Белая скатерть»', stem: /ирен|кейтер|скатерт|официант/ },
    tereza: { label: 'Тереза, гостья', stem: /терез/ },
    milan: { label: 'Милан, охранник (у него журнал калитки и гардероб)', stem: /милан|охран|калитк|гардероб/ },
  },
  lucie: { ondrej: { label: 'таксист, который его вез (Йонаш скинул мне его контакт из приложения)', stem: /такси|водител|ондр/ } },
  tereza: { petra: { label: 'Петра', stem: /петр/ } },
};

const sched = (h, ms, job) => h.schedule(ms * h.DF(), job);
const at = async (h, role) => { const n = (await usernames(h.C))[role]; return n ? '@' + n : null; };

// Выводы, которые открываются сами, когда опор достаточно (игроки могли не сформулировать вывод вслух)
const derive = (id, cond) => ({ id: 'derive_' + id, when: (v) => !v.facts.has(id) && cond(v), run: async (h) => { await h.fact(id); } });
const derived = [
  derive('time_real', (v) => count(v, LINES.A) >= 3),
  derive('impersonated', (v) => v.facts.has('time_real') && count(v, LINES.B) >= 2),
  derive('alibi', (v) => v.facts.has('time_real') && count(v, LINES.C) >= 2),
  derive('frame_broken', (v) => v.facts.has('time_real') && count(v, LINES.D) >= 2),
  derive('chameleon', (v) => v.facts.has('impersonated') && v.facts.has('frame_broken') && count(v, LINES.E) >= 3),
];

const events = [
  ...derived,
  // стартовая трещина найдена: Хана дает умный дом с камерой
  {
    id: 'domov_access', when: { facts: ['watch_cut'] },
    run: async (h) => {
      const m = await h.main();
      if (!m) return;
      await sched(h, 40000, { bot: 'hana', chat: m, parts: ['21:03. А полиция пишет 22:30.', 'Одни часы суд не убедят: скажут, сняли или сбой. Нужны другие якоря.'], items: ['domov_link'] });
    },
  },
  // время доказано: Хана открывает линию алиби (контакты Люции и таксиста)
  {
    id: 'alibi_open', when: { facts: ['time_real'] },
    run: async (h) => {
      const m = await h.main();
      if (m) {
        const l = await at(h, 'lucie');
        await sched(h, 45000, { bot: 'hana', chat: m, parts: [
          'Если Радек умер около 21:02, все, что «живое» после девяти, кто-то изготовил. И все улики против Йонаша стоят в окне, когда Радек был уже мертв.',
          'Теперь три дела, можно параллельно.',
          'Первое: кто изображал Радека после девяти. Селфи в Lotline в 22:29 (' + SITES.lotline + '), голосовое Петре в 22:25, силуэт в окне у Терезы, запись в ежедневнике. Ева поможет с голосом и почерком.',
          'Второе: где Йонаш был в девять. Он говорит, в кафе с подругой. Люция Бенешова' + (l ? ' ' + l : '') + ', скажите, что вы от меня. И таксист, который его вез.',
          'Третье: почему все улики показывают на Йонаша. Номерок гардероба, его телефон, свидетель Новак, отпечаток. Охранник Милан знает калитку и гардероб.',
        ] });
      }
      for (const p of await h.players('horak')) await sched(h, 5 * 60000, { bot: 'horak', chat: p, parts: ['Слышал, вы двигаете время смерти.', 'Двигайте. Только принесите что-то тверже наручных часов.'] });
    },
  },
  // подстава развалена, но к суду рано: Хана прямо говорит, чего не хватает. Таймера нет
  {
    id: 'frame_not_ready', when: (v) => v.facts.has('frame_broken') && !(v.facts.has('alibi') && v.facts.has('impersonated')),
    run: async (h) => {
      const m = await h.main();
      if (!m) return;
      const need = [];
      if (!h.has('alibi')) need.push('где Йонаш был в 21:00: Люция и таксист');
      if (!h.has('impersonated')) need.push('что после девяти Радека изображали: селфи, голосовое Петре, силуэт в окне, запись в ежедневнике');
      await sched(h, 30000, { bot: 'hana', chat: m, parts: [
        'Подставу вы развалили. Но идти к судье пока рано, не хватает: ' + need.join('; ') + '.',
        'Суд утром, время есть. Как только это будет, я начну готовить подачу и скажу, сколько у вас осталось.',
      ] });
    },
  },
  {
    id: 'inside_man', when: { facts: ['impersonated'] },
    run: async (h) => {
      const m = await h.main();
      if (m) await sched(h, 60000, { bot: 'hana', chat: m, parts: ['Полтора часа кто-то играл Радека в его же доме. Значит, этот кто-то весь вечер был внутри и его видели.', 'Клара знает всех гостей и обслугу. Спросите, кто вел себя странно и что пропало из кабинета.'] });
    },
  },
];

export const ENDINGS = {
  bad: `📖 ФИНАЛ. Плохая концовка.

Утром Хана вышла к судье с тем, что было. Судья выслушал про наручные часы и настенные, кивнул и оставил Йонаша под стражей: «Сомнения защиты будут рассмотрены по существу». По существу будет через полгода. Версия 22:30 устояла, потому что ее никто не разобрал до конца.

Где-то в Праге человек, которому аплодировали весь вечер, закрыл ноутбук и пошел спать.`,
  good: `📖 ФИНАЛ. Средняя концовка.

Утром Хана положила перед судьей одно: Радек умер в 21:02, а в 21:02 Йонаш сидел в кафе на Летне. Все остальное, угроза, карта, отпечаток, свидетель, рассыпалось само. Йонаша отпустили из зала суда. Горжак полез перечитывать дело.

Кто изображал Радека полтора часа и зачем, так и не выяснили. Лот 14 не нашли.`,
  best: `📖 ФИНАЛ. Лучшая концовка.

Йонаша отпустили из зала суда. Но главное случилось после: Хана передала Горжаку не сомнения, а другого подозреваемого. «Феликс Ауэр» на вечере был самозванцем: настоящий сидел в Венской опере. Самозванец пришел за собственной подделкой, лотом 14, и когда Радек узнал его руку, убил и полтора часа играл жертву. В доме ему помогал официант «Томаш», которого не существует. Сообщник или он сам в другом костюме, никто сказать не может.

Его ищут. Ни имени, ни лица. Только почерк с петлей на последней букве. Вы аплодировали Йонашу, когда он разоблачил подделку. Вы аплодировали не тому.`,
};

const finale = {
  from: 'hana',
  labels: { bad: 'Плохая (под стражей)', good: 'Средняя (оправдан)', best: 'Лучшая (Хамелеон вскрыт)' },
  checklist: [['time_real', 'время смерти 21:02'], ['impersonated', 'Радека изображали'], ['alibi', 'алиби Йонаша'], ['frame_broken', 'подстава развалена'], ['chameleon', 'самозванец и его рука']],
  panelLine: (v) => `Финал: ${v.vars.finale === 'armed' ? 'таймер идет' : v.vars.ended ? 'выдан' : 'ждет развала подставы'} · Хана подала: <b>${v.vars.submit ? 'да' : 'нет'}</b> · вопросы Йонашу: <b>${v.vars.jonas_asked ? 'да' : 'нет'}</b>`,
  deadlineMs: 20 * 60000,
  // таймер только когда у игроков есть все для средней концовки и понятно, что осталось для лучшей
  arm: { facts: ['frame_broken', 'alibi', 'impersonated'] },
  // лучшая досрочно; иначе по команде «подавай» или по таймеру: оправдан (алиби + подстава) -> средняя, иначе плохая
  decide: (v, timeUp) => {
    const f = v.facts;
    if (f.has('alibi') && f.has('frame_broken') && f.has('impersonated') && f.has('chameleon')) return 'best';
    if (!timeUp && !v.vars.submit) return null;
    return f.has('alibi') && f.has('frame_broken') ? 'good' : 'bad';
  },
  endings: ENDINGS,
  summary: (v) => {
    const f = v.facts;
    const lines = ['time_real', 'impersonated', 'alibi', 'frame_broken', 'chameleon'].filter((x) => f.has(x)).length;
    return `Итог: закрыто линий ${lines} из 5. ${f.has('chameleon') ? 'Хамелеон вычислен, но ускользнул.' : 'Кто стоял за подставой, не выяснили.'}`;
  },
  onArm: async (h) => {
    const m = await h.main();
    if (!m || h.has('chameleon')) return; // лучшая концовка выйдет сразу
    const E = [
      ['auer_fake', '«Ауэр»: был ли он вообще на вечере (контакт у Клары)'],
      ['waiter_ghost', 'официант Томаш: кто он и кто его нанял (Ирена из кейтеринга, контакт у Клары)'],
      ['loop_match', 'чья рука на карточке и в ежедневнике (Ева, сверка почерков)'],
      ['lot14_missing', 'что пропало из кабинета (Клара)'],
    ];
    const list = E.map(([f, t]) => (h.has(f) ? '✓ ' : '• ') + t).join('\n');
    const T = Math.round(Number(h.io.env.FINALE_MS || 20 * 60000) / 60000); // как дедлайн в движке
    await h.schedule(20000 * h.DF(), { bot: 'hana', chat: m, parts: [
      'Время, алиби, подстава: этого хватит, чтобы Йонаша отпустили. Сажусь за документы.',
      `⏱ Подаю через ${T} минут. Напишете «подавай», подам раньше.`,
      'Но за эти минуты можно больше: прийти к судье не с сомнением, а с другим подозреваемым. Для этого мне нужны три пункта из четырех:\n' + list,
      'Отмеченные галочкой у вас уже есть. Остальное пишите мне, как найдете.',
    ] });
    for (const left of [10, 3]) {
      if (left < T) await h.schedule((T - left) * 60000, { bot: 'hana', chat: m, skipIfVar: 'ended', parts: [`⏱ До подачи ${left} минут.`] });
    }
  },
  afterEnding: async (h, which, main) => {
    const text = {
      best: ['Браво.', 'Вы аплодировали не тому. Но в этот раз хотя бы поняли это.', 'До следующего акта.'],
      good: ['Вы спасли дублера.', 'Спектакль продолжается.'],
      bad: ['Занавес.', 'Вы аплодировали не тому.'],
    }[which];
    if (!text) return;
    await h.schedule(40000 * h.DF(), { bot: 'chameleon', chat: main, parts: text, items: ['mask_card'] });
  },
};

async function start(h, chatId) {
  const names = await usernames(h.C);
  const hanaU = names.hana ? '@' + names.hana : 'через @';
  const memo = [
    '📋 Как играть (это подсказка от ведущего, не из сюжета):',
    `• Пишите персонажам в личку. Хана держит всё в этом общем чате: что бы вы ей ни написали, она отвечает здесь. Позвать её можно и тут (${hanaU}), и в личке.\n• Доверие у каждого из вас своё.\n• Контакты новых людей дают сами герои, просто спрашивайте.\n• Сайты, логины и пароли в игре вымышлены. Не звоните по номерам из игры и не ищите этих людей вне игры.\n• Реальные вещи (матч, время начала, минуты голов) можно и нужно проверять в интернете.\n• Если совсем застряли, есть сайт с подсказками (сначала намеки, потом теплее): https://dubler-hints.vercel.app. Заглядывайте туда только в крайнем случае, без него интереснее.`,
    'Удачи. Поехали 👇',
  ];
  const intro = [
    'Добрый вечер. Я Хана Маршалкова, адвокат Йонаша Кубеша.',
    'В среду вечером в своем особняке убит Радек Елинек, коллекционер. Полиция говорит: в 22:30, Йонаш. Завтра в 9 утра суд решает, оставить ли его под стражей.',
    'Против него все: камера, карта, отпечаток, свидетель, угроза. Слишком все. Так не бывает.',
    `Материалы дела здесь: ${SITES.portal}\nлогин hana.m, пароль obhajoba24`,
    `И то, чего полиция не запрашивала: выгрузка умных часов Радека, отдала его сестра. ${SITES.health}\nлогин radek.j, пароль Slavia1892`,
    'Мне нужен один твердый факт, который не влезает в их картину. Один. Начнем?',
  ];
  await h.send('hana', chatId, memo, { typing: false }).catch((e) => h.log('error', 'старт, памятка: ' + e.message, 'hana'));
  await h.send('hana', chatId, intro);
  const at2 = (r) => (names[r] ? '@' + names[r] : '');
  const split = [
    'Вас несколько, так что давайте сразу разделимся.',
    `Кто-то берет часы и материалы дела: ищите, что не сходится по времени. Кто-то идет к свидетелям полиции: пан Новак ${at2('novak')} видел, как «Йонаш» убегал, гостья Тереза ${at2('tereza')} видела Радека в окне в 22:05.`,
    `Клара ${at2('klara')}, ассистентка Радека, была в доме весь вечер и нашла тело. Петра Свободова ${at2('petra')}, его партнерша: Радек звонил ей последней, и у них был спор о деньгах.`,
    `Если нужен разбор голоса, отпечатка или почерка, это Ева ${at2('eva')}, эксперт. Вопросы к Йонашу пишите мне: я передам и вернусь с ответами.`,
  ];
  await h.send('hana', chatId, split);
  await h.raw('RPUSH', h.key(`h:hana:${chatId}`), JSON.stringify({ role: 'assistant', content: [...intro, ...split].join('\n\n') }));
}

export default {
  id: 'dubler',
  title: 'Дублер',
  slots: { char_1: 'hana', char_2: 'horak', char_3: 'eva', char_4: 'milan', char_5: 'klara', char_6: 'tereza', char_7: 'ondrej', char_8: 'lucie', char_9: 'petra', char_10: 'novak', char_11: 'auer', char_12: 'irena', char_13: 'chameleon' },
  common: COMMON,
  hosts: [...Object.values(SITES).map((u) => u.replace('https://', '').replace('.vercel.app', '')), 'wedding-case-engine'],
  phones: [],
  facts, chars, items, contacts, events, finale, start, rules,
};
