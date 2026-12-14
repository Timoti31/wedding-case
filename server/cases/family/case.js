// «Семейное дело» (быв. «Свадьба без жениха»), кооп-версия на ядре v2.
// Граф и решения: claude/family-coop-graph.md, claude/engine-v2-spec.md.
import { chars, SITE } from './chars.js';
import { COMMON } from './chars.js';
import rules from './rules.js';
import { PIECES } from './chars.js';
import { tg, BASE, usernames } from '../../engine/core.js';

export const TRAP = '/d/k7q2m';
export const TRAP_PANEL = '/x/k7q2m';
export const DETECTIVE_SITE = 'https://argus-tbilisi.vercel.app';

const facts = {
  office: { branch: 'ДЕНЬГИ', label: 'Дима 12.11 в 19:40 был в офисе Supra' },
  invoice: { branch: 'ДЕНЬГИ', label: 'счёт 180 000 и фиктивные свадьбы' },
  phished: { branch: 'ДЕНЬГИ', label: 'почта Нино вскрыта' },
  ira_trust: { branch: 'ДЕНЬГИ', label: 'Ира заговорила' },
  scheme_docs: { branch: 'ДЕНЬГИ', label: 'архив удалённых файлов' },
  alina_sms: { branch: 'НОЧЬ', label: 'скрин: Алина 00:52 «Пап, он всё знает»' },
  owner: { branch: 'ДЕНЬГИ', label: 'агентство Виктора, оформлено на Гелу', terminal: true },
  night_call: { branch: 'НОЧЬ', label: 'Тамара слышала звонок Алины 00:50' },
  car: { branch: 'ГЕЛА', label: 'машина GG-147-GG у дома Димы в 20:30' },
  gela_confessed: { branch: 'ГЕЛА', label: 'Гелу послал Виктор', terminal: true },
  betrayer: { branch: 'НОЧЬ', label: 'игроки назвали: Диму сдала Алина' },
  voice_2310: { branch: 'РОЗЫСК', label: 'голос 23:10, код «Белый медведь»' },
  voice_0740: { branch: 'РОЗЫСК', label: 'второе голосовое (бонус)' },
  place: { branch: 'РОЗЫСК', label: 'место: Гергети, Казбеги' },
  dima_found: { branch: 'РОЗЫСК', label: 'контакт Димы', terminal: true },
  testimony: { branch: 'ФИНАЛ', label: 'Дима согласен на показания' },
  confessed: { branch: 'ФИНАЛ', label: 'Алина призналась' },
  eka_contact: { branch: 'ФИНАЛ', label: 'выход на Эку через Леру' },
  published: { branch: 'ФИНАЛ', label: 'Эка опубликовала', terminal: true },
  detective_exposed: { branch: 'ДЕТЕКТИВ', label: 'Левана раскрыли' },
  leak: { branch: 'ДЕТЕКТИВ', label: 'место Димы слили врагу' },
};

const items = {
  alina_start: { type: 'voice', url: '/m/352b46d7050e.ogg', by: 'alina' },
  dima_2310: { type: 'voice', url: '/m/be00e8b02d0e.ogg', by: 'kostya', opens: 'voice_2310', after: 'вот, держи. только Алине не показывай, он сам просил. и вот что: утром 13го он прислал мне еще одно голосовое. но его покажу, только когда поймем, кто именно его сдал.' },
  dima_0740: { type: 'voice', url: '/m/e26a768de836.ogg', by: 'kostya', opens: 'voice_0740', before: 'ладно. есть еще одно, утром 13го прислал' },
  viktor_voice: { type: 'voice', url: '/m/37611e6168db.ogg', by: 'alina', before: 'это папа мне прислал 12го' },
  gergeti: { type: 'photo', url: '/m/3e1d0279f8de.jpg', by: 'kostya' },
  gosha_cctv: { type: 'link', url: 'https://redthread-cctv.vercel.app', by: 'gosha', repeat: true, before: 'выдернул запись с камеры у дома Димы за тот вечер, двигай ползунок по времени:' },
  gosha_terminal: { type: 'link', url: 'https://skybox-cloud.vercel.app', by: 'gosha', before: 'короче, вот его облако. жми «войти», на странице входа допиши в конце адреса ?recover и обнови. там откроется мой брутфорс, логин димы уже вбит, вводите слова из его жизни:' },
  gosha_trap: { type: 'link', url: TRAP_PANEL, by: 'gosha', repeat: true, requires: { facts: ['invoice'] }, before: 'вот моя панель, сюда упадут логин и пароль, как она клюнет. письмо и ссылку я беру на себя, с вас повод:' },
  natalya_pulse: { type: 'link', url: 'https://pulse-social-three.vercel.app/#dima.sokolov', by: 'natalya', repeat: true, before: 'вот его страничка, пост там в самом верху:' },
  kostya_pulse: { type: 'link', url: 'https://pulse-social-three.vercel.app/#dima.sokolov', by: 'kostya', repeat: true, before: 'его страница в Pulse:' },
  gosha_forum: { type: 'link', url: 'https://tbilisi-svoi.vercel.app', by: 'gosha', repeat: true, requires: { facts: ['phished'] }, before: 'этот ник светится вот тут, на местном форуме:' },
  gosha_mtstay: { type: 'link', url: 'https://mtstay.vercel.app', by: 'gosha', repeat: true, opens: 'place', before: 'гестхаусы Казбеги вот тут:' },
  lera_pulse: { type: 'link', url: 'https://pulse-social-three.vercel.app/#lera.gusseva', by: 'lera', repeat: true, before: 'вот мои сторис из батуми, смотри сама:' },
  ira_chat: { type: 'photo', url: '/m/2724caa98d91.jpg', by: 'ira', opens: 'alina_sms', before: 'Это скрин рабочего чата. Пожалуйста, не показывайте его никому из агентства.' },
  ira_archive: { type: 'link', url: '/f/4ad0c1cb3600.html', by: 'ira', opens: 'scheme_docs', before: 'Вот копия того, что удалили.' },
  ira_registry: { type: 'link', url: 'https://companyinfo-ge.vercel.app', by: 'ira', repeat: true, before: 'И проверьте в реестре компаний адрес Палиашвили 14. Там сидит не только агентство.' },
  ira_table: { type: 'link', url: '/f/b0c0978f7548.html', by: 'ira', opens: 'owner', before: 'И реестр всех счетов за год. Сравните сами.' },
  tamara_voice: { type: 'voice', url: '/m/3808e3cc50c4.ogg', by: 'tamara', requires: { trust: 7 }, opens: 'night_call', before: 'деточки, я лучше голосом, а то руки трясутся...' },
  mzia: { type: 'photo', url: '/m/f3233115e15c.jpg', by: 'zurab', caption: 'Мзия' },
  ztable: { type: 'photo', url: '/m/6eb17da1b7d6.jpg', by: 'zurab' },
  zhouse: { type: 'photo', url: '/m/f2e9b6c18887.jpg', by: 'zurab' },
  detective_site: { type: 'link', url: DETECTIVE_SITE, by: 'detective', repeat: true, before: 'Пожалуйста, здесь всё о нашем агентстве и отзывы клиентов:' },
  eka_channel: { type: 'link', url: 'https://redthread-eka.vercel.app/?p=1', by: 'eka', repeat: true, before: 'Вот мой канал, материал уже вышел:' },
};

const contacts = {
  alina: {
    kostya: { label: 'Костя, свидетель и лучший друг Димы (меня не любит)', stem: /кост/ },
    lera: { label: 'Лера, бывшая Димы (спросите ее сами, где он)', stem: /лер/ },
    tamara: { label: 'тетя Тамара', stem: /тамар/ },
    natalya: { label: 'тетя Наташа, мама Димы (я с ней почти не общаюсь)', stem: /наташ|натал|мам[аыуе]\s*дим|мам(?![а-яё])/ },
    nino: { label: 'Нино, наш организатор из Supra Events', stem: /нино/ },
    viktor: { label: 'папа', stem: /виктор|пап/ },
    detective: { label: 'Леван, частный детектив, которого нанял папа', stem: /леван|детектив/ },
  },
  kostya: {
    gosha: { label: 'Гоша, программист, наш друг', stem: /гош/ },
    natalya: { label: 'тетя Наташа, мама Димы', stem: /наташ|натал|мам/ },
    lera: { label: 'Лера, бывшая Димы', stem: /лер/ },
  },
  gosha: { kostya: { label: 'Костя', stem: /кост/ } },
  lera: {
    kostya: { label: 'Костя', stem: /кост/ },
    eka: { label: 'Эка, журналистка, ведет канал расследований', stem: /эк|журналист|чхеидзе/, when: { trust: 7 } },
  },
  tamara: {
    natalya: { label: 'Наталья, мама Димы', stem: /наташ|натал/ },
    viktor: { label: 'Виктор, отец Алины', stem: /виктор/ },
    gela: { label: 'Гела, водитель Виктора', stem: /гел|водител/ },
  },
  natalya: { kostya: { label: 'Костя, друг Димы с детства', stem: /кост/ } },
  viktor: { detective: { label: 'Леван, детектив, которого я нанял искать Диму', stem: /леван|детектив/ } },
};

const sched = (h, ms, job) => h.schedule(ms * h.DF(), job);

export async function sendKostyaPhoto(h, chat, ms) {
  await sched(h, ms, { bot: 'kostya', chat, parts: ['ребят, мне только что с незнакомого номера пришло фото и одна подпись: «я живой. никому»', 'скидываю вам'], items: ['gergeti'] });
  await h.schedule(ms * h.DF() + 9000, { bot: 'kostya', chat, parts: ['это он, точно он. где снято - без понятия, скиньте Гоше, он по фото вычислит место'] });
}

const events = [
  {
    id: 'viktor_hello', when: { facts: ['invoice'] },
    run: async (h) => {
      const guests = await h.raw('GET', h.key('chat:guests'));
      if (guests) await sched(h, 60000, { bot: 'viktor', chat: guests, parts: ['Друзья, прошу не распространять слухи. Ситуация под контролем.'] });
      for (const p of await h.players('viktor')) await sched(h, 3 * 60000, { bot: 'viktor', chat: p, parts: ['Добрый вечер. Алина сказала, что вы помогаете с поисками. Благодарю.', 'Я нанял частного детектива, он работает. Если что-то найдете, пишите сначала мне. Так будет быстрее.'] });
    },
  },
  // наводка Алины на Тамару, пока никто не знает, кто сдал Диму: линия НОЧЬ идёт параллельно с линией Иры
  {
    id: 'alina_tamara', when: { anyFacts: ['invoice', 'office'] },
    run: async (h) => {
      const m = await h.main();
      const t = (await usernames(h.C)).tamara;
      if (m) await sched(h, 150000, { bot: 'alina', chat: m, parts: ['ребят я все думаю про ту ночь перед тем как он пропал', 'тетя тамара ночевала у нас с 11 на 12, помогала с платьем. она полуночница, все слышит', 'может она что-то заметила... я сама ничего не помню, я была никакая', 'поговорите с ней, только по-доброму, она обожает когда с ней болтают' + (t ? ': @' + t : '')] });
    },
  },
  {
    id: 'gosha_offer', when: { facts: ['invoice'] },
    run: async (h) => { for (const p of await h.players('gosha')) await sched(h, 2 * 60000, { bot: 'gosha', chat: p, parts: ['йо, Костя сказал вы там до агентства докопались', 'если нужно будет что-то вскрыть, пишите'] }); },
  },
  // бывший переход на этап 4: агентство разоблачено (реестр/слова про Виктора) или Ира отдала файлы
  {
    id: 'agency_exposed', when: { anyFacts: ['owner', 'alina_sms', 'scheme_docs'] },
    run: async (h) => {
      const m = await h.main();
      if (m) {
        await sched(h, 90000, { bot: 'alina', chat: m, parts: ['ребят', 'как только найдете его сразу скиньте адрес мне. только мне, никому больше', 'пожалуйста 🙏'] });
      }
      for (const p of await h.players('viktor')) await sched(h, 6 * 60000, { bot: 'viktor', chat: p, parts: ['Буду краток.', 'Кто первым сообщит мне, где Дмитрий, получит 5000 долларов. Без вопросов.'] });
    },
  },
  // ключевое событие - документы Иры (скрин 00:52): через минуту Косте приходит фото Димы.
  // Назвать предателя вслух игроки не обязаны (на плейтесте забыли), поэтому фото от этого не зависит.
  {
    id: 'kostya_photo', when: { facts: ['alina_sms'] },
    run: async (h) => {
      const ps = await h.players('kostya');
      // никто ещё не писал Косте: фото придёт первому, кто напишет (правило Кости)
      if (!ps.length) { await h.setVar('photo_pending', 1); return; }
      for (const p of ps) await sendKostyaPhoto(h, p, 60000);
    },
  },
  {
    id: 'leak_bad', when: { facts: ['leak'] },
    run: async (h) => { await h.log('stage', 'место Димы утекло врагу: плохая концовка'); },
  },
];

export const ENDINGS = {
  bad: `📖 ФИНАЛ. Плохая концовка.

Вы рассказали, где Дима, не тем людям. Через час к гостевому дому в Степанцминде подъехала черная машина: за рулем Гела. Диму больше никто не видел. Алина говорит, что он «решил уехать и начать сначала» и что так будет лучше для всех. Схему Виктора так и не раскрыли.

Вы нашли Диму. Но отдали его тем, от кого он прятался.`,
  bad_time: `📖 ФИНАЛ. Плохая концовка.

Вы не успели. Гела доехал до Степанцминды раньше, чем правда вышла наружу. Зураб говорит, что «тихий мальчик» уехал с каким-то водителем и больше не звонил. Без документов и показаний Эка ничего не опубликовала, а Виктор по-прежнему открывает рестораны.

Вы нашли Диму. Но не успели его защитить.`,
  good: `📖 ФИНАЛ. Хорошая концовка.

Вы собрали доказательства и передали их журналистке Эке Чхеидзе. Через неделю выходит расследование про Supra Events, фиктивные свадьбы и «водителя» Гелу. Виктором заинтересовалась налоговая. Дима дал показания и остался в безопасности, но с Алиной они расстались: простить звонок отцу он не смог.

Правда вышла наружу. Дима спасен. Но свадьбы уже не будет.`,
  best: `📖 ФИНАЛ. Лучшая концовка.

Вы добились правды мягко. Алина призналась сама, вы показали ей, что натворил отец, и она впервые пошла против него. Доказательства ушли Эке, Дима согласился выйти из тени и поговорить с Алиной. Расследование вышло, Виктор под следствием. Что будет у Алины с Димой дальше, непонятно, но они говорят. Честно, впервые за все время.

Вы не просто нашли Диму. Вы вытащили правду и дали им шанс.`,
};

const finale = {
  from: 'alina',
  deadlineMs: 15 * 60000,
  arm: { facts: ['dima_found'] },
  // утечка места врагу -> плохая сразу; лучшая досрочно; к дедлайну: опубликовано -> хорошая, иначе плохая
  decide: (v, timeUp) => {
    if (v.facts.has('leak')) return 'bad';
    if (v.facts.has('published') && v.facts.has('confessed')) return 'best';
    if (!timeUp) return null;
    return v.facts.has('published') ? 'good' : 'bad_time';
  },
  endings: ENDINGS,
  summary: (v) => {
    const got = PIECES.filter(([f]) => v.facts.has(f)).length;
    return `Итог: у Эки ${got} из 4 кусков. ${v.facts.has('confessed') ? 'Алина призналась сама.' : 'Алина так и не призналась.'} ${v.facts.has('leak') ? 'Место Димы утекло к Виктору.' : ''}`.trim();
  },
  onArm: async (h) => {
    const m = await h.main();
    const names = await usernames(h.C);
    if (!m) return;
    const bot = names.dima ? 'dima' : 'zurab';
    const warn = names.dima
      ? ['это я. коротко, времени почти нет', 'гела как-то вычислил этот адрес. он уже едет, у меня минут 15', 'решайте прямо сейчас, что делать - потом будет поздно']
      : ['плохо дело. гела пробил, где мальчик', 'едет туда, минут 15 у вас, не больше', 'решайте быстро, что делаем'];
    await h.schedule(22000 * h.DF(), { bot, chat: m, parts: warn });
  },
  afterEnding: async (h, which, main) => {
    if (which === 'good' || which === 'best') await h.send('alina', main, [BASE() + '/f/c3f9a71e22b4.html'], { typing: false }).catch(() => {});
  },
};

async function start(h, chatId) {
  const C = h.C;
  const names = await usernames(C);
  const alinaU = names.alina ? '@' + names.alina : 'через @';
  const memo = [
    '📋 Как играть (это подсказка от ведущего, не из сюжета):',
    `• Пишите персонажам в личку. Алина держит всё в этом общем чате: что бы вы ей ни написали, она отвечает здесь, чтобы все видели ход. Позвать её можно и тут (${alinaU}), и в личке - ответ всё равно придёт сюда.\n• Каждый из вас общается с героями сам за себя: доверие у всех свое.\n• Контакты новых людей вам будут давать сами герои, просто спрашивайте.\n• Общая детективная доска для улик, фото и версий - вешайте находки, тяните нити: ${BASE()}/board.html\n• Все имена, сайты и номера в игре вымышлены. Не звоните по номерам из игры и не ищите этих людей вне игры.\n• На самый крайний случай есть сайт с подсказками (только намеки, не ответы): https://wedding-case-hints.vercel.app - используйте его, только если совсем застряли, без него интереснее.`,
    'Удачи. Поехали 👇',
  ];
  const intro1 = ['ребят привет', 'простите что вот так всех добавила, я просто не знаю к кому еще'];
  const intro2 = ['дима пропал. с утра 13го телефон выключен, свадьбу отменили', 'вот скрины из чата гостей, там все как было. вас туда добавить не могу, там папа админ и он против'];
  const intro3 = [`и наш сайт, там все про свадьбу и гостей ${SITE}`, 'если что-то найдете - сразу пишите, я все время на связи'];
  await h.send('alina', chatId, memo, { typing: false }).catch((e) => h.log('error', 'старт, памятка: ' + e.message, 'alina'));
  await h.send('alina', chatId, intro1);
  await h.sendItem('alina', chatId, 'alina_start').catch((e) => h.log('error', 'старт, голосовое: ' + e.message, 'alina'));
  await h.send('alina', chatId, intro2);
  const gc = ['467e1113118e', '67e51f8307d5', '16205cc47afb', '058737818ad5', 'a088ea8ad45d'];
  await tg(C, 'alina', 'sendMediaGroup', { chat_id: chatId, media: gc.map((n) => ({ type: 'photo', media: `${BASE()}/m/${n}.jpg` })) }).catch((e) => h.log('error', 'старт, скрины: ' + e.message, 'alina'));
  await h.send('alina', chatId, intro3);
  const at = (r) => (names[r] ? '@' + names[r] : '');
  await h.send('alina', chatId, [
    'я не знаю с чего начать, вас много, может разделитесь?',
    `костя ${at('kostya')} должен был быть с ним на мальчишнике. лера ${at('lera')}, его бывшая, я уверена она что-то знает. тетя тамара ${at('tamara')} ночевала у меня в ту ночь, спросите ее, она все замечает`,
    `и папа нанял детектива, левана ${at('detective')}. папа просит все находки сначала ему`,
  ]);
  await h.raw('RPUSH', h.key(`h:alina:${chatId}`), JSON.stringify({ role: 'assistant', content: [...intro1, '[голосовое: Алина плачет и просит помочь найти Диму]', ...intro2, '[5 скринов чата гостей]', ...intro3, '[предложила разделиться: Костя, Лера, тетя Тамара, детектив Леван]'].join('\n\n') }));
}

export default {
  id: 'family',
  title: 'Семейное дело',
  slots: { char_1: 'alina', char_2: 'viktor', char_3: 'kostya', char_4: 'gosha', char_5: 'lera', char_6: 'nino', char_7: 'ira', char_8: 'tamara', char_9: 'natalya', char_10: 'zurab', char_11: 'dima', char_12: 'gela', char_13: 'detective', char_14: 'eka' },
  common: COMMON,
  hosts: ['alina-i-dima', 'supra-events', 'marani-signagi', 'skybox-cloud', 'kvalimail', 'g0sha-tools', 'pulse-social', 'companyinfo-ge', 'mironov-group', 'northbridge-audit', 'tbilisi-svoi', 'mtstay', 'redthread-cctv', 'redthread-eka', 'wedding-case-engine', 'weatherapi.com', 'argus-tbilisi'],
  phones: [/\+?995\s?555\s?01\s?47\s?22/],
  // слабая модель иногда коверкает имя невесты: Алиса -> Алина (регистр и склонение сохраняем)
  textFix: (t) => t.replace(/(А|а)лис(а|ы|е|у|ой|ою)/g, (_, A, e) => A + 'лин' + (e === 'ою' ? 'ой' : e)),
  facts, chars, items, contacts, events, finale, start, rules,
};
