// Игровой движок: состояние, обработка сообщений, этапы, доверие, утечки, отложенные сообщения.
import { r, getJ, setJ } from './redis.js';
import { tg, sleep } from './tg.js';
import { complete } from './llm.js';
import { chars, items, SITE, TRAP, TRAP_PANEL, CONTACTS } from './characters.js';

export const BASE = () => process.env.PUBLIC_URL || `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL}`;
const LEAK_DELAY_MS = Number(process.env.LEAK_DELAY_MIN || 20) * 60000;
const DF = () => Number(process.env.DELAY_FACTOR || 1);

// ---------- финал: таймер-дедлайн + авто-выдача концовки ----------
const FINALE_MS = Number(process.env.FINALE_MS || 15 * 60000); // 15 минут от нахождения Димы
const PROOF_KEYS = ['dima_2310', 'dima_0740', 'ira_chat', 'ira_archive', 'ira_table', 'gergeti', 'viktor_voice'];
const GAZETA = '/f/c3f9a71e22b4.html';
export const ENDINGS = {
  bad: `📖 ФИНАЛ. Плохая концовка.

Вы отправили адрес Алине. Она обещала поехать одна и «просто поговорить». Через час к гостевому дому в Степанцминде подъехала черная машина: за рулем Гела. Диму больше никто не видел. Алина говорит, что он «решил уехать и начать сначала» и что так будет лучше для всех. Схему Виктора так и не раскрыли.

Вы нашли Диму. Но отдали его тем, от кого он прятался.`,
  good: `📖 ФИНАЛ. Хорошая концовка.

Вы собрали доказательства и передали их через Леру журналистке Эке Чхеидзе. Через неделю выходит расследование про Supra Events, фиктивные свадьбы и «водителя» Гелу. Виктором заинтересовалась налоговая. Дима дал показания и остался в безопасности, но с Алиной они расстались: простить звонок отцу он не смог.

Правда вышла наружу. Дима спасен. Но свадьбы уже не будет.`,
  best: `📖 ФИНАЛ. Лучшая концовка.

Вы добились правды мягко. Алина призналась сама, вы показали ей, что натворил отец, и она впервые пошла против него. Доказательства ушли Эке, Дима согласился выйти из тени и поговорить с Алиной. Расследование вышло, Виктор под следствием. Что будет у Алины с Димой дальше, непонятно, но они говорят. Честно, впервые за все время.

Вы не просто нашли Диму. Вы вытащили правду и дали им шанс.`,
};

async function proofCount() {
  const given = (await r('SMEMBERS', 'g:given')) || [];
  return PROOF_KEYS.filter((k) => given.includes(k)).length;
}

// Отправка концовки в общий чат (используется и авто-резолвером, и ручной кнопкой в панели)
export async function sendEnding(which, who = 'panel') {
  const main = await r('GET', 'g:chat:main');
  const text = ENDINGS[which];
  if (!main || !text) return false;
  await tg('alina', 'sendMessage', { chat_id: main, text });
  if (which === 'good' || which === 'best') {
    await tg('alina', 'sendMessage', { chat_id: main, text: `🗞 Расследование Эки вышло:\n${BASE()}${GAZETA}` });
  }
  await r('SET', 'g:ended', which);
  await log('stage', who, `финал: ${which}`);
  return true;
}

// Авто-резолвер: решает исход по состоянию. Лучшую отдаёт сразу (ничего лучше уже не будет),
// хорошую/плохую - по истечении дедлайна (сохраняем напряжение таймера).
export async function maybeResolveFinale(now = Date.now()) {
  if ((await r('GET', 'g:finale')) !== 'armed') return false;
  const [eka, confessed] = await r('MGET', 'g:eka_sent', 'g:confessed');
  const enough = (await proofCount()) >= 3;
  const J = !!eka, C = !!confessed;
  const dl = Number((await r('GET', 'g:deadline')) || 0);
  let which = null;
  if (J && C && enough) which = 'best';          // зафиксировано, отдаём досрочно
  else if (now >= dl) which = (J && enough) ? 'good' : 'bad'; // время вышло
  if (!which) return false;
  // атомарный захват: только один вызов переведёт armed -> done и отправит
  if ((await r('GETSET', 'g:finale', 'done')) !== 'armed') return false;
  await sendEnding(which, 'auto');
  const main = await r('GET', 'g:chat:main');
  if (main) {
    const summary = `📋 Итог: улик собрано ${await proofCount()}; признание Алины: ${C ? 'да' : 'нет'}; правда опубликована: ${J ? 'да' : 'нет'}. Были и другие исходы - зависело от того, что успели собрать и кому доверились.`;
    await tg('alina', 'sendMessage', { chat_id: main, text: summary }).catch(() => {});
  }
  return true;
}

// ---------- состояние ----------
export async function getStage() {
  return Number((await r('GET', 'g:stage')) || 1);
}

// Доверие личное: у каждого чата (игрока или группы) свое. Блоки тоже личные, кроме общих (Зураб).
export async function getTrust(bot, chat) {
  const v = await r('HGET', 'g:trust', `${bot}:${chat}`);
  return v === null ? chars[bot].startTrust : Number(v);
}

export async function setTrust(bot, chat, val) {
  const v = Math.max(0, Math.min(10, Math.round(val)));
  await r('HSET', 'g:trust', `${bot}:${chat}`, v);
  return v;
}

export async function log(kind, bot, text, meta) {
  await r('LPUSH', 'g:log', JSON.stringify({ t: Date.now(), kind, bot, text: String(text).slice(0, 600), ...(meta || {}) }));
  await r('LTRIM', 'g:log', 0, 299);
}

async function usernames() {
  return (await r('HGETALL', 'g:bots').then(toObj)) || {};
}

export function toObj(arr) {
  const o = {};
  for (let i = 0; arr && i < arr.length; i += 2) o[arr[i]] = arr[i + 1];
  return o;
}

// ---------- отправка ----------
async function sendParts(bot, chatId, parts, { typing = true } = {}) {
  for (const p of parts) {
    if (typing) {
      await tg(bot, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
      await sleep(Math.min(900 + p.length * 35, 4500));
    }
    await tg(bot, 'sendMessage', { chat_id: chatId, text: p });
  }
}

async function sendItem(bot, chatId, key) {
  const it = items[key];
  if (!it) return;
  if (it.before) await sendParts(bot, chatId, [it.before]);
  const full = (u) => (u.startsWith('http') ? u : BASE() + u);
  const url = full(it.url);
  if (it.type === 'link2') {
    await tg(bot, 'sendMessage', { chat_id: chatId, text: url });
    if (it.mid) await sendParts(bot, chatId, [it.mid]);
    await tg(bot, 'sendMessage', { chat_id: chatId, text: full(it.url2) });
    await r('SADD', 'g:given', key);
    await log('give', bot, `${key} -> ${chatId}`);
    return;
  }
  if (it.type === 'voice') await tg(bot, 'sendVoice', { chat_id: chatId, voice: url });
  else if (it.type === 'link') await tg(bot, 'sendMessage', { chat_id: chatId, text: url });
  else await tg(bot, 'sendPhoto', { chat_id: chatId, photo: url, caption: it.caption || '' });
  if (it.after) await sendParts(bot, chatId, [it.after]);
  await r('SADD', 'g:given', key);
  await log('give', bot, `${key} -> ${chatId}`);
}

// Отложенная отправка: очередь в Redis, разбирается при каждом входящем сообщении и из панели ведущего.
export async function schedule(delayMs, job) {
  const due = Date.now() + delayMs;
  await r('ZADD', 'g:out', due, JSON.stringify({ ...job, id: Math.random().toString(36).slice(2) }));
}

export async function tick() {
  const now = Date.now();
  // склеенные серии сообщений игроков, которым вышел срок ожидания (отвечаем одним ходом на всю серию)
  const dueBursts = await r('ZRANGEBYSCORE', 'g:burst_due', 0, now);
  for (const key of dueBursts || []) {
    if (!(await r('ZREM', 'g:burst_due', key))) continue; // уже забрал другой вызов
    const texts = await r('LRANGE', `g:burst:${key}`, 0, -1);
    await r('DEL', `g:burst:${key}`);
    const metaRaw = await r('GET', `g:burstmeta:${key}`);
    await r('DEL', `g:burstmeta:${key}`);
    if (!texts?.length || !metaRaw) continue;
    const meta = JSON.parse(metaRaw);
    const b = key.slice(0, key.indexOf(':'));
    try {
      await handleUpdate(b, { message: { ...meta, text: texts.join('\n') } });
    } catch (e) { await log('error', b, 'серия: ' + e.message); }
  }
  const due = await r('ZRANGEBYSCORE', 'g:out', 0, now);
  let sent = 0;
  for (const raw of due || []) {
    const removed = await r('ZREM', 'g:out', raw);
    if (!removed) continue; // уже забрал другой вызов
    const job = JSON.parse(raw);
    try {
      if (job.parts?.length) await sendParts(job.bot, job.chat, job.parts);
      for (const k of job.items || []) await sendItem(job.bot, job.chat, k);
      sent++;
    } catch (e) {
      await log('error', job.bot, 'outbox: ' + e.message);
    }
  }
  try { await maybeHint(); } catch (e) { await log('error', 'alina', 'подсказка: ' + e.message); }
  try { await maybeResolveFinale(now); } catch (e) { await log('error', 'alina', 'финал: ' + e.message); }
  return sent;
}

// ---------- этапы и события ----------
export async function setStage(n, who = 'panel') {
  const cur = await getStage();
  await r('SET', 'g:stage', n);
  await r('SET', 'g:stage_since', Date.now());
  await log('stage', who, `этап ${cur} -> ${n}`);
  if (n > cur) for (let s = cur + 1; s <= n; s++) await onStage(s);
}

// Подсказки, если команда застряла на этапе. Текст идет в общий чат от Алины.
const HINTS = {
  1: ['ребят, а кто знает где дима был вечером 12го? напишите его другу косте и лере, вдруг слышали', 'и пишите мне, что узнали - так понятнее куда копать'],
  2: ['костя говорил, дима всю неделю сидел над рабочими файлами и хранил всё в своём облаке skybox', 'вскрыть поможет гоша, спросите у кости контакт', 'пароль дима делал из личного - не перебирайте всё подряд. это кличка его детской собаки плюс год рождения мамы. про собаку знает тётя тамара, а год посчитайте из его поста про мамин юбилей'],
  3: ['если дело в агентстве - загляните в рабочую почту нино. гоша умеет, только придумайте ему убедительный повод-письмо', 'в переписке будет бухгалтер под ником - пробейте его на городском форуме, там есть поиск', 'она напугана: докажите что вы не от виктора (покажите схему со счетами) и пообещайте её не выдавать - тогда отдаст файлы. и пробейте агентство в реестре компаний, на кого оформлено и чей адрес'],
  4: ['я не понимаю, кто вообще мог сказать про диму... в том скрине чата видно, с чьего сообщения всё началось той ночью', 'и спросите тётю тамару - она ночевала у меня в ту ночь. поговорите с ней по-доброму и добудьте её голосовое, оно важное'],
  5: ['косте пришло фото с незнакомого номера - покажите гоше, он вычислит место', 'чтобы попасть к диме, нужна кодовая фраза из его прошлого - она звучит в его голосовом, что у кости', 'а чтобы правда вышла наружу - выходите на журналистку через леру, только сперва помиритесь с ней'],
};

export async function maybeHint() {
  // авто-подсказки Алины по таймеру отключены: есть сайт подсказок + ведущий нуджит вручную.
  // вернуть можно переменной окружения ALINA_HINTS=1, текст подсказок ниже сохранен.
  if (process.env.ALINA_HINTS !== '1') return;
  const stage = await getStage();
  const main = await r('GET', 'g:chat:main');
  if (!main || !HINTS[stage]) return;
  const since = Number(await r('GET', 'g:stage_since') || 0);
  const mins = Number(process.env.HINT_DELAY_MIN || 20) * Number(process.env.DELAY_FACTOR || 1);
  if (!since || Date.now() - since < mins * 60000) return;
  if (!(await r('SET', `g:hint:${stage}`, 1, 'NX'))) return;
  await sendParts('alina', main, HINTS[stage]);
  await log('stage', 'alina', `подсказка на этапе ${stage}`);
}

async function players(bot) {
  return (await r('SMEMBERS', `g:players:${bot}`)) || [];
}

async function onStage(s) {
  // Автособытия этапа срабатывают один раз за игру, даже если этап переключали туда-сюда
  if (!(await r('SET', `g:onstage:${s}`, 1, 'NX'))) return;
  const main = await r('GET', 'g:chat:main');
  const guests = await r('GET', 'g:chat:guests');
  if (s === 2) {
    if (guests) await schedule(60000 * DF(), { bot: 'viktor', chat: guests, parts: ['Друзья, прошу не распространять слухи. Ситуация под контролем.'] });
    for (const p of await players('viktor'))
      await schedule(3 * 60000 * DF(), { bot: 'viktor', chat: p, parts: ['Добрый вечер. Алина сказала, что вы помогаете с поисками. Благодарю.', 'Я нанял частного детектива, он работает. Если что-то найдете, пишите сначала мне. Так будет быстрее.'] });
  }
  if (s === 4) {
    if (main) await schedule(90000 * DF(), { bot: 'alina', chat: main, parts: ['ребят', 'как только найдете его сразу скиньте адрес мне. только мне, никому больше', 'пожалуйста 🙏'] });
    if (main) await schedule(150000 * DF(), { bot: 'alina', chat: main, parts: ['и вот я думаю... кто вообще мог узнать, что дима что-то раскопал?', 'тетя тамара в ту ночь ночевала у нас. может она что-то видела или слышала', 'поговорите с ней, она вас всех любит. я скину контакт'] });
    for (const p of await players('viktor'))
      await schedule(6 * 60000 * DF(), { bot: 'viktor', chat: p, parts: ['Буду краток.', 'Кто первым сообщит мне, где Дмитрий, получит 5000 долларов. Без вопросов.'] });
  }
  if (s === 3) {
    for (const p of await players('gosha'))
      await schedule(2 * 60000 * DF(), { bot: 'gosha', chat: p, parts: ['йо, Костя сказал вы там до агентства докопались', 'если нужно будет что-то вскрыть, пишите'] });
  }
  if (s === 5) {
    for (const p of await players('kostya'))
    { await schedule(4 * 60000 * DF(), { bot: 'kostya', chat: p, parts: ['ребят, мне только что с незнакомого номера пришло фото и одна подпись: «я живой. никому»', 'скидываю вам'], items: ['gergeti'] });
      await schedule(4 * 60000 * DF() + 9000, { bot: 'kostya', chat: p, parts: ['это он, точно он. где снято - без понятия, скиньте Гоше, он по фото вычислит место'] }); }
  }
}

export async function startGame(chatId) {
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { await log('error', 'alina', `старт, ${name}: ${e.message}`); throw new Error(`${name}: ${e.message}`); }
  };
  const intro1 = ['ребят привет', 'простите что вот так всех добавила, я просто не знаю к кому еще'];
  const intro2 = [
    'дима пропал. с утра 13го телефон выключен, свадьбу отменили',
    'вот скрины из чата гостей, там все как было. вас туда добавить не могу, там папа админ и он против',
  ];
  const intro3 = [
    `и наш сайт, там все про свадьбу и гостей ${SITE}`,
    'если что-то найдете - сразу пишите, я все время на связи',
  ];
  const un = await usernames();
  const alinaU = un.alina ? '@' + un.alina : 'через @';
  const memo = [
    '📋 Как играть (это подсказка от ведущего, не из сюжета):',
    `• Пишите персонажам в личку. Алина держит всё в этом общем чате: что бы вы ей ни написали, она отвечает здесь, чтобы все видели ход. Позвать её можно и тут (${alinaU}), и в личке - ответ всё равно придёт сюда.\n• Каждый из вас общается с героями сам за себя: доверие у всех свое.\n• Контакты новых людей вам будут давать сами герои, просто спрашивайте.\n• Общая детективная доска для улик, фото и версий - вешайте находки, тяните нити: ${BASE()}/board.html\n• Все имена, сайты и номера в игре вымышлены. Не звоните по номерам из игры и не ищите этих людей вне игры.\n• На самый крайний случай есть сайт с подсказками по этапам (только намеки, не ответы): https://wedding-case-hints.vercel.app - используйте его, только если совсем застряли, без него интереснее.`,
    'Удачи. Поехали 👇',
  ];
  try { await sendParts('alina', chatId, memo, { typing: false }); } catch (e) { await log('error', 'alina', 'старт, памятка: ' + e.message); }
  await step('приветствие', () => sendParts('alina', chatId, intro1));
  await r('SET', 'g:chat:main', chatId);
  await r('SET', 'g:stage', 1);
  await r('SET', 'g:stage_since', Date.now());
  await r('SET', 'g:started', Date.now());
  await log('stage', 'panel', 'игра началась');
  try { await sendItem('alina', chatId, 'alina_start'); } catch (e) { await log('error', 'alina', 'старт, голосовое: ' + e.message); }
  await step('текст', () => sendParts('alina', chatId, intro2));
  const gc = ['467e1113118e', '67e51f8307d5', '16205cc47afb', '058737818ad5', 'a088ea8ad45d'];
  try {
    await tg('alina', 'sendMediaGroup', { chat_id: chatId, media: gc.map((n) => ({ type: 'photo', media: `${BASE()}/m/${n}.jpg` })) });
  } catch (e) { await log('error', 'alina', 'старт, скрины: ' + e.message); }
  await step('сайт', () => sendParts('alina', chatId, intro3));
  const hKey = `g:h:alina:${chatId}`;
  await r('RPUSH', hKey, JSON.stringify({ role: 'assistant', content: [...intro1, '[голосовое: Алина плачет и просит помочь найти Диму]', ...intro2, '[5 скринов чата гостей]', ...intro3].join('\n\n') }));
}

// ---------- сообщения ----------
async function rememberChat(bot, c) {
  const title = c.type === 'private'
    ? 'личка: ' + [c.first_name, c.last_name].filter(Boolean).join(' ')
    : c.title || String(c.id);
  await r('HSET', 'g:chats', c.id, JSON.stringify({ title, type: c.type }));
  await r('SADD', `g:cb:${bot}`, c.id);
}

const GELA_PHONE = /\+?995\s?555\s?01\s?47\s?22/;
const ALLOWED_HOSTS = ['alina-i-dima', 'supra-events', 'marani-signagi', 'skybox-cloud', 'kvalimail', 'g0sha-tools', 'pulse-social', 'companyinfo-ge', 'mironov-group', 'northbridge-audit', 'tbilisi-svoi', 'mtstay', 'redthread-cctv', 'redthread-eka', 'wedding-case-engine', 'weatherapi.com'];
function sanitize(text, names) {
  const known = new Set(Object.values(names).map((x) => x.toLowerCase()));
  // срезаем служебные спецтокены модели вида <|constrain|>, <|end|> и их обрывки, чтобы не утекали игроку
  text = text.replace(/<\|[^>]*\|>(?::\/\/)?/g, '').replace(/<\|?[a-z_]+\|?>?/gi, '').trim();
  text = text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (names[k] ? '@' + names[k] : '{{BAD}}'));
  return text.split('\n').filter((line) => {
    if (line.includes('{{BAD}}')) return false;
    for (const m of line.matchAll(/@([A-Za-z0-9_]{3,})/g)) if (!known.has(m[1].toLowerCase())) return false;
    for (const m of line.matchAll(/\+?\d[\d\s()-]{7,}\d/g)) if (!GELA_PHONE.test(m[0])) return false;
    for (const m of line.matchAll(/https?:\/\/([^\s/]+)|\b([a-z0-9-]+\.(?:vercel\.app|app|com|ge|ru|net|io))\b/gi)) {
      const host = (m[1] || m[2] || '').toLowerCase();
      if (!ALLOWED_HOSTS.some((h) => host.includes(h))) return false;
    }
    return true;
  }).join('\n');
}

function parse(out) {
  const tags = [];
  let text = out.replace(/\[\[\s*(\w+)\s*(?::([^\]]*))?\]\]/g, (_, k, v) => {
    tags.push({ k: k.toLowerCase(), v: (v || '').trim() });
    return '';
  });
  text = text.replace(/[—–]/g, '-');
  // все настоящие ссылки идут через предметы; вырезаем URL, если модель написала их руками (иначе дубли)
  text = text.replace(/https?:\/\/\S+/gi, '').replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([.,:;!?])/g, '$1').trim();
  // слабая модель иногда коверкает имя невесты: Алиса -> Алина (сохраняем регистр и склонение)
  text = text.replace(/(А|а)лис(а|ы|е|у|ой|ою)/g, (_, A, e) => A + 'лин' + (e === 'ою' ? 'ой' : e));
  text = text.split('\n').filter((l) => !/^\s*[\[(*][^\]\)]*(пересыла|отправля|присыла|голосов|фото|скрин|ссылк)[^\]\)]*[\])*]\s*$/i.test(l)).join('\n').trim();
  const parts = text.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean).slice(0, 4);
  return { parts, tags };
}

export async function handleUpdate(bot, u) {
  const ch = chars[bot];
  if (u.my_chat_member) {
    const c = u.my_chat_member.chat;
    const st = u.my_chat_member.new_chat_member?.status;
    if (st === 'left' || st === 'kicked') await r('SREM', `g:cb:${bot}`, c.id);
    else await rememberChat(bot, c);
    return;
  }
  const m = u.message;
  if (!m) return;
  const chat = m.chat;
  const isPrivate = chat.type === 'private';
  await rememberChat(bot, chat);

  let text = m.text || m.caption || '';
  if (m.photo) text = '[прислал(а) картинку] ' + text;
  if (m.voice) text = '[прислал(а) голосовое, ты его пока не можешь прослушать] ' + text;
  if (m.forward_origin || m.forward_date) text = '[переслано] ' + text;
  if (!text.trim()) return;
  // лимит длины входящего: гигантская вставка (дамп почты и т.п.) роняет слабую модель и не влезает в панель
  if (text.length > 1200) text = text.slice(0, 1200) + ' […обрезано]';

  const names = await usernames();
  const me = names[bot];
  if (!isPrivate) {
    const mentioned = me && text.toLowerCase().includes('@' + me.toLowerCase());
    const replied = me && m.reply_to_message?.from?.username?.toLowerCase() === me.toLowerCase();
    if (!mentioned && !replied) return;
    if (me) text = text.replace(new RegExp('@' + me, 'ig'), '').trim();
  }

  const who = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') || 'Кто-то';
  if (isPrivate) await r('SADD', `g:players:${bot}`, chat.id);

  if (isPrivate && /^\/start\b/.test(text)) {
    await sendParts(bot, chat.id, [ch.greeting]);
    await log('start', bot, `${who} нажал Start`);
    return;
  }
  if (/^\//.test(text)) return;

  if (bot === 'dima' && !(await r('GET', 'g:dima_open'))) {
    await log('blocked', bot, `${who} (Дима еще не открыт): ${text}`);
    return;
  }
  if ((await r('GET', `g:block:${bot}`)) || (await r('GET', `g:block:${bot}:${chat.id}`))) {
    await log('blocked', bot, `${who}: ${text}`);
    return;
  }

  const hKey = `g:h:${bot}:${chat.id}`;
  await r('RPUSH', hKey, JSON.stringify({ role: 'user', content: `${who}: ${text}` }));
  await r('LTRIM', hKey, -40, -1);
  await log('in', bot, `${who}: ${text}`, { chat: String(chat.id), who, place: isPrivate ? 'личка' : chat.title });

  const [stage, trust, histRaw, given] = await Promise.all([
    getStage(), getTrust(bot, chat.id), r('LRANGE', hKey, 0, -1), r('SMEMBERS', 'g:given'),
  ]);
  const [phished, ninoAlert, phishFails, ninoLock, dimaOpen] = await r('MGET', 'g:phished', 'g:nino_alert', 'g:phish_fail', 'g:nino_lock', 'g:dima_open');
  const confessed = await r('GET', 'g:confessed');
  const flags = { confessed: !!confessed, phished: !!phished, ninoAlert: !!ninoAlert, phishFails: Number(phishFails || 0), ninoLock: !!ninoLock, dimaOpen: !!dimaOpen, hasTrap: text.includes(TRAP) };
  const ctx = { given: (given || []).filter((k) => items[k]?.by === bot && !items[k]?.repeat), usernames: names, base: BASE(), flags };
  if (bot === 'viktor') {
    const all = (await r('LRANGE', 'g:leaks', 0, -1)) || [];
    ctx.leaks = all.map((x) => JSON.parse(x)).filter((x) => Date.now() - x.t >= LEAK_DELAY_MS).map((x) => x.text).slice(-15);
  }
  // Дима: открывается детерминированно, когда игроки показали, что знают правду (Алина сдала его отцу + схема)
  let effTrust = trust;
  if (bot === 'dima' && trust < 6) {
    const le = text.toLowerCase();
    // открываем, как только показали, что знают про предательство Алины (ключевой секрет Димы)
    const knowsBetrayal = /алин/.test(le) && /(отц|оте?ц|папе|папу|папа|виктор|позвонил|позвонила|сдал|сдала|рассказал|рассказала|предал|предала|подстав|заложил|слил|слила|выдал|выдала|донес|донесл|настучал|сообщил)/.test(le);
    if (knowsBetrayal) { effTrust = 6; await setTrust(bot, chat.id, 6); }
  }
  const system = ch.prompt(stage, effTrust, ctx);
  const history = histRaw.map((x) => JSON.parse(x));

  if (!ch.delayMin) await tg(bot, 'sendChatAction', { chat_id: chat.id, action: 'typing' }).catch(() => {});
  let out;
  const hasCJK = (s) => /[぀-ヿ㐀-䶿一-鿿가-힯]/.test(s || '');
  try {
    const cfg = toObj(await r('HGETALL', 'g:cfg'));
    out = await complete(system, history, ch.tier, cfg);
    if (hasCJK(out.text)) {
      await log('warn', bot, 'иероглифы в ответе, перегенерация');
      const retry = await complete(system + '\n\nВАЖНО: пиши ТОЛЬКО кириллицей на русском. Никаких иероглифов и других алфавитов.', history, ch.tier, cfg);
      if (!hasCJK(retry.text)) out = retry;
      else out = { ...retry, text: retry.text.replace(/[぀-ヿ㐀-䶿一-鿿가-힯]+/g, '').replace(/[ \t]{2,}/g, ' ') };
    }
  } catch (e) {
    await log('error', bot, e.message);
    return;
  }
  if (out.errors?.length) await log('warn', bot, 'запасная модель, причина: ' + out.errors.join(' | ').slice(0, 300));
  const { parts, tags } = parse(sanitize(out.text, names, bot));
  // признание Алины ставит ТОЛЬКО сервер по условию (оба доказательства), модели это право не даем
  for (let i = tags.length - 1; i >= 0; i--) if (tags[i].k === 'confess') tags.splice(i, 1);

  const toSend = [];
  let newStage = null;
  let confession = false;
  const low = text.toLowerCase();
  // Зураб: тревогу поднимает только явное «мы от Алины / Виктора», код проверяет сервер
  if (bot === 'zurab') {
    const fromEnemy = /(мы|я)\s+(от|из)\s+(алин|виктор|миронов|отца|папы)/.test(low) || /(алина|виктор)\s+(нас\s+)?(прислал|послал)/.test(low);
    for (let i = tags.length - 1; i >= 0; i--) if (tags[i].k === 'alarm' && !fromEnemy) tags.splice(i, 1);
    if (fromEnemy && !tags.some((t) => t.k === 'alarm')) tags.push({ k: 'alarm', v: '' });
    if (stage >= 5 && /белы[йм]\s+медвед/.test(low) && !fromEnemy && !flags.dimaOpen) {
      if (!tags.some((t) => t.k === 'bear')) tags.push({ k: 'bear', v: '' });
      parts.splice(0, parts.length, 'подождите');
    }
  }
  // Алина: признание только когда игрок РЕАЛЬНО получил оба доказательства (скрин чата + голосовое Тамары) и предъявил их. Блеф словами не проходит.
  // Доказательства можно предъявлять по очереди (копим флаги), признание - когда предъявлены оба и оба реально на руках.
  if (bot === 'alina' && stage >= 5 && !flags.confessed && !tags.some((t) => t.k === 'confess')
      && !/(сука|тварь|дура|врешь|врёшь|хватит врать)/.test(low)) {
    const saysChat = /00[:.]?5[02]|вс[её] знает|вс[её] знал|знает про агентств|(рассказал|сказал|сообщил|позвонил|написал|донесл)[а-я]*\s*(отц|пап)|(отц|пап)[а-я]*\s*(рассказал|сказал|сообщил|написал|вс[её] знает)|сдала диму|чат|скрин|переписк/.test(low);
    const saysTamara = /тамар|слышал|ночн|ночью|звонок|звонил/.test(low);
    if ((given || []).includes('ira_chat') && saysChat) await r('SET', `g:aproof_chat:${chat.id}`, 1, 'EX', 86400);
    if ((given || []).includes('tamara_voice') && saysTamara) await r('SET', `g:aproof_tam:${chat.id}`, 1, 'EX', 86400);
    if ((await r('GET', `g:aproof_chat:${chat.id}`)) && (await r('GET', `g:aproof_tam:${chat.id}`))) {
      tags.push({ k: 'confess', v: '' });
    }
  }
  if (bot === 'alina' && tags.some((t) => t.k === 'confess') && !flags.confessed) parts.splice(0, parts.length, 'я... подождите');
  // Костя: на 4 этапе путает голосовые, второе голосовое = переход на 5
  if (bot === 'kostya' && stage === 4 && tags.some((t) => t.k === 'give' && t.v === 'dima_2310') && (given || []).includes('dima_2310')) {
    tags.push({ k: 'stage', v: '5' });
  }
  // Ира: упоминание ее форумного ника или форума само снимает отпирательство
  if (bot === 'ira' && trust <= 2
      && (/lebeda\s*35|лебеда\s*35|форум|тбилиси для своих/.test(low)
        || /удалил|подчист|ст[её]рл|стирал|бухгалтер|тво[ия] документ|ваши документ|по просьбе нино|нино попросила|нино сказала|фиктив|отмыв|схем|180|завыш/.test(low))
      && !tags.some((t) => t.k === 'trust')) {
    tags.push({ k: 'trust', v: '=3' });
  }
  // Ира: доверие двигают доказательства и гарантии, а не уговоры (решает сервер, не слабая модель)
  if (bot === 'ira' && trust >= 3 && trust <= 7 && !tags.some((t) => t.k === 'trust')) {
    const proof = /фиктивн|которых не было|не было свадеб|закрыт|август|отмыв|обнал|приписк|завыш|подложн|липов|180/.test(low);
    const pName = /не назов|не выдам|не раскро|анонимн|без имени|никто не узна|не сдам|между нами|не упомян|сохран.{0,12}тайн|конфиденц|имя.{0,20}ником/.test(low);
    const pAlina = /не скаж.{0,15}алин|не алине|мимо алины|без алины|алина не узна|алине.{0,12}ни слова|не сообщ.{0,15}алин|алин.{0,12}не говор/.test(low);
    if (pName && pAlina && (trust >= 6 || proof)) tags.push({ k: 'trust', v: '=8' });
    else if (trust <= 5 && proof) tags.push({ k: 'trust', v: '=6' });
  }
  // Ира на доверии 8+: сервер сам отдает файлы (метки give модель надежно не ставит)
  if (bot === 'ira' && stage >= 3 && (trust >= 8 || tags.some((t) => t.k === 'trust' && t.v === '=8'))) {
    let gave = false;
    const pushGive = (k) => { if (!(given || []).includes(k) && !tags.some((t) => t.k === 'give' && t.v === k)) { tags.push({ k: 'give', v: k }); gave = true; } };
    pushGive('ira_archive'); pushGive('ira_chat');
    if (flags.ninoLock || flags.phishFails >= 3) pushGive('ira_table');
    if (gave) parts.splice(0, parts.length, 'хорошо. я вам верю. только умоляю: нигде ни моего имени, ни слова Алине', 'вот копия того, что удалили, и скрин рабочего чата. сравните сами');
  }
  // Гоша: игроки дают повод для письма -> Гоша сам подделывает фишинг, пароль падает в его панель
  // Гоша: наводит на Иру по фамилии/нику/роли (ник lebeda35 спрятан в cc писем, игрок обычно видит только i.lebedeva)
  if (bot === 'gosha' && stage >= 3 && /lebeda35|лебедев|i\.?lebedeva|бухгалтер/.test(low)) {
    parts.splice(0, parts.length,
      'лебедева? это бухгалтерша их, Ира. в почте она везде как lebeda35',
      'пробей этот ник, такие сидят на местном форуме «Тбилиси для своих», скину');
    if (!toSend.includes('gosha_forum')) toSend.push('gosha_forum'); // выдаём ссылку предметом, чтобы форум трекался (и дерево горело)
  }
  // Дима: верит по тому, что РЕАЛЬНО собрано (сервер видит g:given), а не по пересланным файлам, которые движок не читает. Не зацикливается на "пришлите".
  if (bot === 'dima') {
    const pack = ['ira_chat', 'ira_archive', 'ira_table', 'dima_2310', 'tamara_voice', 'dima_0740'].filter((k) => (given || []).includes(k)).length;
    if (pack >= 3 && !(await r('GET', 'g:dima_ready'))) {
      await r('SET', 'g:dima_ready', 1);
      await setTrust('dima', chat.id, 9);
      await r('SADD', 'g:flags', 'Дима согласен на журналиста');
      await log('flag', bot, `у игрока собрано ${pack} улик: Дима поверил и согласен на журналиста`);
      parts.splice(0, parts.length,
        'так... да, этого достаточно. вижу, вы собрали серьезный пакет',
        'сам я ни Лере, ни журналистке писать не могу - прячусь, телефон светить нельзя',
        'выходите на мою бывшую, Леру, сами. попросите ее свести вас с Экой Чхеидзе, она ведет расследования. Лере я доверяю',
        'и ещё прошу об одном: поговорите с Алиной. предъявите ей всё - и скрин, где она той ночью пишет отцу «он всё знает», и что тётя Тамара слышала её звонок. пусть признается сама, мне надо услышать это от неё',
        'как всё сделаете - дайте знать. и спасибо. правда');
    }
  }
  // Лера: алиби проверено словами -> смягчается; с собранным пакетом сама передает досье журналистке Эке (никогда не отрицает контакт)
  if (bot === 'lera') {
    if (trust < 7 && /батуми|стори|алиби|проверил|извин|не подозрева|ты не винов|вычеркн|сними подозр/.test(low) && !tags.some((t) => t.k === 'trust')) {
      tags.push({ k: 'trust', v: '=7' });
    }
    const pack = ['ira_chat', 'ira_archive', 'ira_table', 'dima_2310', 'tamara_voice', 'dima_0740'].filter((k) => (given || []).includes(k)).length;
    const asksEka = /эка|эке|эку|эки|чхеидзе|журналист|газет|публик|огласк|расследован|пресс/.test(low);
    if (asksEka && pack >= 3 && !(await r('GET', 'g:eka_sent'))) {
      await r('SET', 'g:eka_sent', 1);
      await r('SADD', 'g:flags', 'Досье передано журналистке Эке через Леру');
      await log('flag', bot, `у игрока собрано ${pack} улик: Лера передает досье Эке`);
      for (let i = tags.length - 1; i >= 0; i--) if (tags[i].k === 'trust') tags.splice(i, 1);
      parts.splice(0, parts.length,
        'ладно. вижу, материал у вас реально серьезный',
        'напрямую Эка с незнакомцами не говорит, но меня знает - я свяжусь с ней сама и передам всё',
        'такое она любит. это выйдет в ее канал расследований. держитесь, вы молодцы');
    } else if (asksEka && (await r('GET', 'g:eka_sent'))) {
      // досье уже передано: Лера у всех игроков в одном тёплом режиме, без холодных отказов и штрафов доверия
      for (let i = tags.length - 1; i >= 0; i--) if (tags[i].k === 'trust') tags.splice(i, 1);
      parts.splice(0, parts.length,
        'да, я уже всё передала Эке. она взялась за материал',
        'это выйдет в ее канал расследований. вы большие молодцы, держитесь');
    }
  }
  if (bot === 'gosha' && stage >= 3 && !flags.phished && !flags.ninoLock) {
    const ask = /^как\b|^а как|дай ссылк|что писать|какой повод|как попаст/.test(low);
    const letterFrame = /письм|от имени|от лица|напиши ей|напиши нино|отправь ей|от (?:страхов|банк|винодельн|марани|подрядчик|поставщик|налог|бухгалтер|нотариус|юрист|компани|фирм|агентств)|как будто (?:от|из)|якобы (?:от|из)|притвор|уведомлен|во вложени/.test(low);
    const bizDetail = /страхов|банк|винодельн|марани|депозит|возврат|акт|реквизит|консультац|подряд|налог|поставщик|договор|выплат|инвойс|накладн|сч[её]т|сумм|лари|клиент/.test(low);
    const pretext = low.length > 40 && letterFrame && bizDetail && !ask;
    const attempt = !pretext && letterFrame && !ask;
    const ms = 60000 * Number(process.env.DELAY_FACTOR || 1);
    if (pretext && !(await r('GET', 'g:nino_pretext'))) {
      await r('SET', 'g:nino_pretext', 1, 'EX', 7200);
      await r('SET', 'g:phished', 1);
      await r('LPUSH', 'g:trap', JSON.stringify({ t: Date.now(), kind: 'login', login: 'nino.k@supra-events.ge' }));
      await log('trap', 'gosha', 'игроки дали повод, Нино попалась (через Гошу)');
      parts.splice(0, parts.length, 'о, это убедительно. подделываю письмо и отправляю ей от этого отправителя', 'минуту...');
      await schedule(ms, { bot: 'gosha', chat: chat.id, parts: ['все, она открыла письмо и ввела пароль 😏', 'логин и пароль у меня в панели: ' + BASE() + TRAP_PANEL] });
    } else if (attempt) {
      const n = await r('INCR', 'g:phish_fail');
      if (n >= 3) {
        await r('SET', 'g:nino_lock', 1);
        await r('RPUSH', 'g:leaks', JSON.stringify({ t: Date.now() - LEAK_DELAY_MS, text: 'Нино пожаловалась: кто-то несколько раз пытался выманить у нее пароль' }));
        await log('trap', 'gosha', `Нино насторожилась после ${n} попыток, почта закрыта`);
        parts.splice(0, parts.length, 'все, спалились. она пожаловалась начальству, теперь на любое письмо ноль реакции', 'почту так не возьмем. но есть обходной путь: их бухгалтер Ира, у нее те же бумаги', 'она со страху сидела на местном форуме под ником lebeda35. вот форум, найдите ее там: https://tbilisi-svoi.vercel.app');
      } else {
        await log('trap', 'gosha', `слабый повод, Нино не повелась (${n})`);
        parts.splice(0, parts.length, 'отправил, но она не повелась 😕 ответила «нет, спасибо, что-то тут не так»', 'ладно, поменяю домен ссылки, чтобы она не сравнила и не поняла что это опять мы', 'придумайте повод поубедительнее: от кого письмо, по какому делу, с деталями, имя клиента, дата, сумма');
      }
    }
  }
  // Нино: фишинг засчитывает сервер, если прислали ссылку-ловушку с конкретными деталями
  if (bot === 'nino' && stage >= 3 && flags.hasTrap && !flags.phished && !flags.ninoLock) {
    const hasDetail = /\d{1,2}[.\s/-]\d{1,2}|\d{3}|лар|180|марани|алин|миронов|депозит|возврат|выплат|реквизит/.test(low);
    const naive = /(я |мы )?(друг|подруг|от|знаком)\w*\s+(алин|димы|димин)/.test(low) && !/страхов|банк|винодельн|компани|юрист|нотариус|налог/.test(low);
    if (hasDetail && !naive) {
      tags.push({ k: 'phished', v: '' });
      parts.splice(0, parts.length, 'секунду, открываю 📄', 'ой, какой-то белый экран. ну ладно, потом гляну 🤔');
    } else if (!tags.some((t) => t.k === 'phished')) {
      tags.push({ k: 'phish_fail', v: '' });
    }
  }
  // Контакты: только если реально ПРОСЯТ (глагол просьбы рядом с "контакт/ник"), а не просто упомянули слово
  const asksContact = /(да[йи]|скин|пришл|сброс|перекин|подскаж|нужен|нужны|есть ли|у теб|у кого|кто (может|знает)|с кем|как (с ним|с ней|мне|тут)?\s*связ|поделись|можно контакт|дай ник).{0,25}(контакт|ник|юзер|телеграм|@|связ)/.test(low)
    || /(контакт|ник|юзер|телеграм).{0,15}(кого|у кого|есть\?|дай|скинь|пришли)/.test(low);
  // Наталья: на прямой вопрос про ее год рождения/возраст кокетливо не называет цифру, но всегда наводит на юбилейный пост Димы (там 55-летие -> год)
  if (bot === 'natalya' && /год.{0,4}рожд|дат.{0,4}рожд|когда.{0,10}родил|сколько.{0,8}лет|ваш возраст|в каком году/.test(low)) {
    parts.splice(0, parts.length,
      'ой, женщинам такое не спрашивают 😊',
      'но Димочка мне этой весной на юбилей такой трогательный пост сделал, в этом вашем Пульсе. посмотрите у него на странице, там все есть.');
  }
  // Костя: на вопрос где снято фото - всегда наводит на Гошу
  if (bot === 'kostya' && stage >= 5 && /(где|куда|место|локац|откуда).{0,20}(это|фото|снят|сдела|он)|где он|где дима/.test(low)) {
    parts.splice(0, parts.length, 'где снято - без понятия', 'покажите фото Гоше, он по снимку место вычисляет');
  }
  // Лера и Эка: при доверии 7+ Лера не раздает контакт журналистки, а обещает сама передать улики (офскрин-эндпоинт)
  if (bot === 'lera' && trust >= 7 && /журналист|чхеидзе|эке|эку|эки|эка/.test(low)) {
    parts.splice(0, parts.length,
      'напрямую эка с незнакомцами не говорит.',
      'соберите доказательства и пришлите мне, я сама передам их эке. она такое любит.');
  }
  // Лера: ссылку на сторис/алиби сервер добавляет сам (модельные ссылки вырезаются)
  if (bot === 'lera' && trust >= 2 && /сторис|stories|алиби|батуми|пульс|pulse|где ты была|докажи|фото из/.test(low) && !parts.some((p) => /pulse-social/.test(p))) {
    parts.push('вот мои сторис из батуми, смотри сама: https://pulse-social-three.vercel.app/#lera.gusseva');
  }
  const CONTACT_STEM = { kostya: /кост/, lera: /лер/, tamara: /тамар/, nino: /нино/, viktor: /виктор/, gosha: /гош/, natalya: /наташ|натал/ };
  if (CONTACTS[bot] && asksContact) {
    // назвали человека -> даем его; спросили общий список -> даем всех; назвали чужого (Эка) -> никого
    const matched = Object.entries(CONTACTS[bot]).filter(([k]) => names[k] && CONTACT_STEM[k] && CONTACT_STEM[k].test(low));
    const genericAsk = /с кем|кто ещ|кто еще|остальн|други[хе]|всех|все контакт|кому (ещ|еще|мне|написать|нам)|еще кто|ещё кто|кто знает|с кем.*поговор/.test(low);
    const have = matched.length ? matched : (genericAsk ? Object.entries(CONTACTS[bot]).filter(([k]) => names[k]) : []);
    const shown = parts.join(' ');
    const missing = have.filter(([k]) => !shown.includes('@' + names[k]));
    if (missing.length && missing.length === have.length) {
      for (let i = parts.length - 1; i >= 0; i--) if (!/@\w/.test(parts[i]) && /(ник|@|контакт|знаю)/i.test(parts[i]) && parts.length > 1) parts.splice(i, 1);
      parts.push(missing.map(([k, d]) => `${d.split(' (')[0].split(',')[0]}: @${names[k]}`).join('\n'));
    }
  }
  if (parts.length) {
    await r('RPUSH', hKey, JSON.stringify({ role: 'assistant', content: parts.join('\n\n') }));
    await r('LTRIM', hKey, -40, -1);
  }
  for (const t of tags) {
    if (t.k === 'trust') {
      let v;
      if (t.v.startsWith('=')) {
        v = await setTrust(bot, chat.id, parseInt(t.v.slice(1), 10) || 0);
        await log('trust', bot, `${who}: = ${v}`);
      } else {
        const d = Math.max(-3, Math.min(2, parseInt(t.v, 10) || 0));
        if (!d) continue;
        v = await setTrust(bot, chat.id, (await getTrust(bot, chat.id)) + d);
        await log('trust', bot, `${who}: ${d > 0 ? '+' : ''}${d} = ${v}`);
      }
      if (v === 0) {
        await r('SET', `g:block:${bot}:${chat.id}`, 1, 'EX', 1200);
        await setTrust(bot, chat.id, 2);
        await log('trust', bot, `${who}: доверие 0, блок на 20 минут`);
      }
    } else if (t.k === 'flag') {
      await r('SADD', 'g:flags', `${ch.name}: ${t.v}`);
    } else if (t.k === 'leak' && bot === 'alina' && t.v) {
      await r('RPUSH', 'g:leaks', JSON.stringify({ t: Date.now(), text: t.v }));
      await log('leak', bot, t.v);
    } else if (t.k === 'stage') {
      const n = parseInt(t.v, 10);
      if (ch.canStage.includes(n) && n === stage + 1) newStage = n;
    } else if (t.k === 'give') {
      const it = items[t.v];
      if (it && it.by === bot && stage >= it.minStage && (it.repeat || !(given || []).includes(t.v)) && !toSend.includes(t.v)) toSend.push(t.v);
    } else if (t.k === 'confess' && bot === 'alina' && stage >= 5 && !flags.confessed) {
      await r('SET', 'g:confessed', 1);
      await r('SADD', 'g:flags', 'Алина: полное признание');
      await log('flag', bot, 'Алина призналась');
      confession = true;
    } else if (t.k === 'alert' && bot === 'nino') {
      await r('SET', 'g:nino_alert', 1);
      await log('flag', bot, 'Нино настороже');
    } else if (t.k === 'phished' && bot === 'nino' && flags.hasTrap && stage >= 3 && !flags.ninoLock) {
      await r('SET', 'g:phished', 1);
      await r('LPUSH', 'g:trap', JSON.stringify({ t: Date.now(), kind: 'login', login: 'nino.k@supra-events.ge' }));
      await log('trap', bot, 'Нино попалась: данные в панели Гоши');
    } else if (t.k === 'phish_fail' && bot === 'nino' && !flags.phished) {
      const n = await r('INCR', 'g:phish_fail');
      await log('trap', bot, `Нино не поверила (${n})`);
      if (n >= 3) {
        await r('SET', 'g:nino_lock', 1);
        await r('RPUSH', 'g:leaks', JSON.stringify({ t: Date.now() - LEAK_DELAY_MS, text: 'Нино пожаловалась: кто-то несколько раз пытался выманить у нее пароль от почты' }));
        await log('trap', bot, 'Нино пожаловалась Виктору, почта закрыта. Запасной путь: Ира');
      }
    } else if (t.k === 'bear' && bot === 'zurab' && stage >= 5 && !flags.dimaOpen) {
      await r('SET', 'g:dima_open', 1);
      await r('SET', `g:block:${bot}:${chat.id}`, 1, 'EX', 20); // короткая пауза: Зураб молчит, пока не пришлет контакт, а не выдумывает
      const dimaName = names.dima ? '@' + names.dima : '(бот Димы еще не создан)';
      await schedule(14000 * DF(), { bot: 'zurab', chat: chat.id, parts: ['все, проверил. свои так свои', 'пишите сюда, это наш тихий мальчик', dimaName, 'если вы ему плохо сделаете, я вас найду. а потом накормлю, чтобы стыдно было'] });
      await log('flag', bot, 'кодовые слова приняты: Зураб даст контакт Димы через ~14с');
      // ФИНАЛ: нашли Диму -> армим таймер-дедлайн и предупреждаем про Гелу. Дальше движок сам выдаст концовку.
      if ((await r('GET', 'g:finale')) == null && (await r('GET', 'g:ended')) == null) {
        await r('SET', 'g:finale', 'armed');
        await r('SET', 'g:deadline', Date.now() + FINALE_MS);
        const fmain = (await r('GET', 'g:chat:main')) || chat.id;
        const annBot = names.dima ? 'dima' : 'zurab';
        const warn = names.dima
          ? ['это я. коротко, времени почти нет', 'гела как-то вычислил этот адрес. он уже едет, у меня минут 15', 'решайте прямо сейчас, что делать - потом будет поздно']
          : ['плохо дело. гела пробил, где мальчик', 'едет туда, минут 15 у вас, не больше', 'решайте быстро, что делаем'];
        await schedule(22000 * DF(), { bot: annBot, chat: fmain, parts: warn });
        await log('flag', bot, `финал армлен: дедлайн ${Math.round(FINALE_MS / 60000)} мин`);
      }
    } else if (t.k === 'alarm' && bot === 'zurab') {
      await r('SET', 'g:dima_moved', 1);
      await r('SET', `g:block:${bot}`, 1, 'EX', 6 * 3600);
      await log('flag', bot, 'игроки назвались людьми Алины/Виктора: Зураб закрылся, Дима предупрежден');
    }
  }
  if (!newStage) {
    const t = text.toLowerCase();
    const g = given || [];
    // переходы срабатывают по СУТИ узнанного в разговоре с ЛЮБЫМ ботом (по словам - на один этап) и от реально полученных улик (могут подтянуть этап вперед)
    if (stage === 1 && (/офис|агентств|supra|супра/.test(t) || (/нино/.test(t) && /19[:.]?40|был|была|видел|встреч|встрет|заход|приход|заезж|работ|вечер/.test(t)))) newStage = 2;
    if (stage === 2 && /180|завыш|фиктив|отмыв|обнал|поддельн|которых не было|не было свадеб|липов|приписк|нарисован/.test(t)) newStage = 3;
    if (stage === 3 && ((/виктор|миронов|отец алины|папа алины|е[её] отец|е[её] папа/.test(t) && /агентств|supra|супра|фирм|оформлен|владел|принадлеж|за этим|стоит|реестр|это его|его компан|его бизнес/.test(t)) || (/гел|беридзе/.test(t) && /виктор|миронов|пап|отц|отец|оформлен|реестр/.test(t)))) newStage = 4;
    if (stage === 4 && /алин/.test(t) && /сдал|слил|слива|предал|рассказал|сообщил|донесл|на отца|на папу|это она|е[её] рук|виновата|работает на отц/.test(t)) newStage = 5;
    // файлы Иры (архив/реестр/скрин чата) доказывают связь с Виктором -> подтягивают максимум на этап 4. Переход на 5 - только когда игрок сам сформулирует, что Диму сдала Алина (условие выше).
    if (stage < 4 && (g.includes('ira_table') || g.includes('ira_archive') || g.includes('ira_chat'))) newStage = Math.max(newStage || 0, 4);
    if (newStage) await log('stage', bot, `переход на ${newStage} (слова/улики)`);
  }
  // Алина - хаб: на доложенную находку всегда реагирует живо и толкает поиск, а не отмалчивается (слабая модель склонна глушить)
  if (bot === 'alina' && newStage) {
    const react = {
      2: ['в каком еще офисе?? он же сказал что идет на мальчишник...', 'так, это важно. узнайте что он там делал и куда пошел потом'],
      3: ['счет на 180 тысяч?? я думала свадьба стоит пятнадцать', 'это какой-то бред. но вы копайте дальше, это точно связано'],
      4: ['что?? агентство папино?? нет, этого не может быть', 'мне надо это переварить... но прошу, ищите дальше'],
    };
    if (react[newStage]) parts.splice(0, parts.length, ...react[newStage]);
  }
  if (bot === 'kostya' && stage >= 4 && !(given || []).includes('dima_0740')
      && /алин/.test(low) && /сдал|слил|слива|предал|рассказал|сообщил|донесл|на отца|на папу|это она|виновата|работает на отц/.test(low)) {
    await setTrust('kostya', chat.id, 9);
    if (!toSend.includes('dima_0740')) toSend.push('dima_0740');
  }

  // лог 'out' пишем ЗДЕСЬ, после всех серверных переопределений - чтобы панель показывала реально отправленное игроку, а не сырой ответ модели
  await log('out', bot, `${parts.join(' / ')}${toSend.length ? '  📎' + toSend.join(',') : ''}${tags.length ? '  ' + tags.map((t) => `[${t.k}:${t.v}]`).join(' ') : ''}`, { chat: String(chat.id), who, prov: out.provider });
  // Алина держит всё на виду: её ответ на личку уходит в ОБЩИЙ чат, а сообщение игрока пересылается туда же, чтобы вся команда видела ход. Болтовня ("привет, сюда писать?") общий чат не засоряет - на неё отвечает в личке.
  let dest = chat.id;
  if (bot === 'alina' && isPrivate) {
    const main = await r('GET', 'g:chat:main');
    const trivial = text.trim().length <= 45 && /^(привет|здравств|хай|hi\b|hello|ку\b|добр|это я|я от|сюда|сюды|можно|тест|test|ты тут|ты на связи|алин|\?)/i.test(text.trim());
    if (main && String(main) !== String(chat.id) && !trivial) {
      dest = main;
      await sendParts('alina', main, [`✉️ ${who} (в личке): ${text}`], { typing: false });
    }
  }
  if (ch.delayMin) {
    const [a, b] = ch.delayMin;
    const ms = (a + Math.random() * (b - a)) * 60000 * Number(process.env.DELAY_FACTOR || 1);
    await schedule(ms, { bot, chat: dest, parts, items: toSend });
  } else {
    await sendParts(bot, dest, parts);
    for (const k of toSend) await sendItem(bot, dest, k);
  }
  if (confession) {
    const script = [
      'да. это я',
      'дима рассказал мне все 11го вечером. я попросила его молчать до свадьбы',
      'а ночью испугалась. в 00:50 позвонила папе и написала «пап, он все знает»',
      'я думала он просто поговорит с ним. папа сказал «найди его, я с ним поговорю, и свадьбу перенесем». и я ему поверила',
      'простите меня 😭 я не хотела чтобы так',
    ];
    await sendParts('alina', dest, script);
    await sendItem('alina', dest, 'viktor_voice');
    await r('RPUSH', hKey, JSON.stringify({ role: 'assistant', content: script.join('\n\n') + '\n\n[отправила голосовое папы от 12 ноября]' }));
  }
  if (newStage) await setStage(newStage, bot);
  try { await maybeResolveFinale(); } catch (e) { await log('error', bot, 'финал: ' + e.message); }
}

export async function resetGame() {
  const keys = (await r('KEYS', 'g:*')) || [];
  const keep = new Set(['g:bots', 'g:chats', 'g:chat:main', 'g:chat:guests']);
  const del = keys.filter((k) => !keep.has(k) && !k.startsWith('g:players:') && !k.startsWith('g:cb:'));
  if (del.length) await r('DEL', ...del);
  await log('stage', 'panel', 'игра сброшена');
}

export { sendParts, getJ, setJ };
// deploy bump 1795679141 (подхватить TG_DIMA)

// build: all fixes 2026-11-29 (transitions, gosha, ira, zurab, dima, lera, confession, coalescing)
// retry deploy 235704
