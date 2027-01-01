// Ядро движка Red Thread v2: общее для всех дел. Дело (cases/<id>/case.js) даёт персонажей, факты,
// предметы, события, финал и серверные правила; ядро ведёт состояние, переписку, модель, очередь и финал.
import { io } from './io.js';
import { SLOT_ROLES } from './registry.js';
import { ok } from './cond.js';
import { sanitize, parse, hasCJK, stripCJK, inboundText } from './text.js';

// ---------- ключи и мелочи ----------
export const K = (C) => (name) => `g:${C.id}:${name}`;
const r = (...a) => io.r(...a);
export const DF = () => Number(io.env.DELAY_FACTOR || 1);
export const BASE = () => io.env.PUBLIC_URL || `https://${io.env.VERCEL_PROJECT_PRODUCTION_URL || io.env.VERCEL_URL}`;
const LEAK_DELAY_MS = () => Number(io.env.LEAK_DELAY_MIN || 20) * 60000;

export function toObj(arr) {
  const o = {};
  for (let i = 0; arr && i < arr.length; i += 2) o[arr[i]] = arr[i + 1];
  return o;
}

// ---------- Telegram: роль -> слот активного дела -> токен ----------
export function slotOf(C, role) {
  return Object.keys(C.slots).find((s) => C.slots[s] === role) || null;
}
export function tokenOf(C, role) {
  const slot = slotOf(C, role);
  // токен слота (TG_CHAR_N), иначе по имени роли (TG_ALINA) - так Тим кладёт токены;
  // для следующих дел тот же бот: роль этого слота в любом другом деле (char_1 у «Дублера» берет TG_ALINA)
  const env = (k) => io.env['TG_' + k.toUpperCase()];
  if (slot && env(slot)) return env(slot);
  if (env(role)) return env(role);
  for (const other of SLOT_ROLES[slot] || []) if (env(other)) return env(other);
  return null;
}
export async function tg(C, role, method, body = {}) {
  const t = tokenOf(C, role);
  if (!t) throw new Error('нет токена для ' + role);
  try {
    return await io.tgRaw(t, method, body);
  } catch (e) {
    if (!e.migrateTo || body.chat_id == null) throw e;
    // группа стала супергруппой: запоминаем новый id и повторяем отправку туда
    for (const key of ['chat:main', 'chat:guests']) {
      if (String(await r('GET', K(C)(key))) === String(body.chat_id)) await r('SET', K(C)(key), String(e.migrateTo));
    }
    await log(C, 'stage', 'server', `чат ${body.chat_id} стал супергруппой ${e.migrateTo}, отправляю туда`);
    return io.tgRaw(t, method, { ...body, chat_id: e.migrateTo });
  }
}

// Юзернеймы: g:slotnames (слот -> @ник, пишет /api/setup) + старый g:bots (роль -> ник)
export async function usernames(C) {
  const [bySlot, byRole] = await Promise.all([r('HGETALL', 'g:slotnames').then(toObj), r('HGETALL', 'g:bots').then(toObj)]);
  const out = {};
  for (const role of Object.keys(C.chars)) {
    const s = slotOf(C, role);
    out[role] = (s && bySlot[s]) || byRole[role] || null;
  }
  return out;
}

// ---------- лог ----------
export async function log(C, kind, bot, text, meta) {
  const k = K(C)('log');
  await r('LPUSH', k, JSON.stringify({ t: io.now(), kind, bot, text: String(text).slice(0, 600), ...(meta || {}) }));
  await r('LTRIM', k, 0, 299);
}

// ---------- состояние ----------
export async function getTrust(C, bot, chat) {
  const v = await r('HGET', K(C)('trust'), `${bot}:${chat}`);
  return v === null || v === undefined ? (C.chars[bot]?.startTrust ?? 5) : Number(v);
}
export async function setTrust(C, bot, chat, val) {
  const v = Math.max(0, Math.min(10, Math.round(val)));
  await r('HSET', K(C)('trust'), `${bot}:${chat}`, v);
  return v;
}

// Снимок состояния для условий: факты, выданные предметы, флаги, переменные дела
export async function view(C, extra = {}) {
  const k = K(C);
  const [facts, given, flags, vars] = await Promise.all([
    r('SMEMBERS', k('facts')), r('SMEMBERS', k('given')), r('SMEMBERS', k('flags')), r('HGETALL', k('vars')),
  ]);
  return { facts: new Set(facts || []), given: new Set(given || []), flags: new Set(flags || []), vars: toObj(vars), ...extra };
}

export const getVar = (C, name) => r('HGET', K(C)('vars'), name);
export const setVar = (C, name, val) => r('HSET', K(C)('vars'), name, val);
export const incrVar = (C, name) => r('HINCRBY', K(C)('vars'), name, 1);

// Факт открыт: возвращает true, если он новый. События и финал проверяются в settle().
export async function addFact(C, id, who = 'server') {
  if (!C.facts[id]) { await log(C, 'error', who, `неизвестный факт ${id}`); return false; }
  const added = await r('SADD', K(C)('facts'), id);
  if (added) await log(C, 'fact', who, `${id}: ${C.facts[id].label || id}`);
  return !!added;
}

// ---------- отправка ----------
export async function sendParts(C, bot, chatId, parts, { typing = true } = {}) {
  for (const p of parts) {
    if (typing) {
      await tg(C, bot, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
      await io.sleep(Math.min(900 + p.length * 35, 4500));
    }
    await tg(C, bot, 'sendMessage', { chat_id: chatId, text: p });
  }
}

export async function sendItem(C, bot, chatId, key) {
  const it = C.items[key];
  if (!it) return;
  if (it.before) await sendParts(C, bot, chatId, [it.before]);
  const full = (u) => (u.startsWith('http') ? u : BASE() + u);
  const url = full(it.url);
  if (it.type === 'link2') {
    await tg(C, bot, 'sendMessage', { chat_id: chatId, text: url });
    if (it.mid) await sendParts(C, bot, chatId, [it.mid]);
    await tg(C, bot, 'sendMessage', { chat_id: chatId, text: full(it.url2) });
  } else if (it.type === 'voice') await tg(C, bot, 'sendVoice', { chat_id: chatId, voice: url });
  else if (it.type === 'link') await tg(C, bot, 'sendMessage', { chat_id: chatId, text: url });
  else await tg(C, bot, 'sendPhoto', { chat_id: chatId, photo: url, caption: it.caption || '' });
  if (it.after) await sendParts(C, bot, chatId, [it.after]);
  await r('SADD', K(C)('given'), key);
  await log(C, 'give', bot, `${key} -> ${chatId}`);
  // предмет может сам открывать факт (например, получил реестр -> знает владельца агентства)
  for (const f of [].concat(it.opens || [])) await addFact(C, f, bot);
}

// Отложенная отправка: очередь в Redis, разбирается в tick() (вебхук + опрос панели)
export async function schedule(C, delayMs, job) {
  await r('ZADD', K(C)('out'), io.now() + delayMs, JSON.stringify({ ...job, id: Math.random().toString(36).slice(2) }));
}

export async function players(C, bot) {
  return (await r('SMEMBERS', K(C)(`players:${bot}`))) || [];
}
export const mainChat = (C) => r('GET', K(C)('chat:main'));

// ---------- помощники для правил дела ----------
export function helpers(C, ctx = {}) {
  const h = {
    C, DF, BASE, io,
    log: (kind, text, bot = ctx.bot || 'server') => log(C, kind, bot, text),
    fact: (id) => addFact(C, id, ctx.bot),
    has: (id) => ctx.v?.facts.has(id),
    getVar: (n) => getVar(C, n), setVar: (n, val) => setVar(C, n, val), incr: (n) => incrVar(C, n),
    flag: async (text) => { await r('SADD', K(C)('flags'), text); await log(C, 'flag', ctx.bot || 'server', text); },
    trust: (val, bot = ctx.bot, chat = ctx.chat) => setTrust(C, bot, chat, val),
    getTrust: (bot = ctx.bot, chat = ctx.chat) => getTrust(C, bot, chat),
    // ответ персонажа: заменить целиком / дописать
    say: (...parts) => ctx.parts?.splice(0, ctx.parts.length, ...parts),
    add: (...parts) => ctx.parts?.push(...parts),
    // выдать предмет этим ходом (без проверки requires - правило дела само решает)
    give: (key) => { if (ctx.toSend && !ctx.toSend.includes(key)) ctx.toSend.push(key); },
    hasGiven: (key) => ctx.v?.given.has(key),
    tag: (k, v = '') => ctx.tags?.push({ k, v }),
    dropTags: (k) => { if (ctx.tags) for (let i = ctx.tags.length - 1; i >= 0; i--) if (ctx.tags[i].k === k) ctx.tags.splice(i, 1); },
    hasTag: (k, v) => !!ctx.tags?.some((t) => t.k === k && (v === undefined || t.v === v)),
    schedule: (delayMs, job) => schedule(C, delayMs, job),
    send: (bot, chat, parts, opts) => sendParts(C, bot, chat, parts, opts),
    sendItem: (bot, chat, key) => sendItem(C, bot, chat, key),
    main: () => mainChat(C),
    players: (bot) => players(C, bot),
    block: (secs, bot = ctx.bot, chat = ctx.chat) => r('SET', K(C)(chat ? `block:${bot}:${chat}` : `block:${bot}`), 1, 'EX', secs),
    leak: (text, aged = false) => r('RPUSH', K(C)('leaks'), JSON.stringify({ t: io.now() - (aged ? LEAK_DELAY_MS() : 0), text })),
    // после отправки ответа (например, монолог признания после «подождите»)
    after: (fn) => (ctx.post ||= []).push(fn),
    raw: r,
    key: K(C),
  };
  return h;
}

// ---------- промт ----------
function contactsBlock(C, me, names) {
  const list = Object.entries(C.contacts?.[me] || {}).filter(([k]) => names[k]);
  if (!list.length) return '';
  return '\n\nКОНТАКТЫ. Ты можешь дать собеседникам Telegram этих людей. Чтобы дать контакт, напиши в тексте код в фигурных скобках, сервер заменит его на ник:\n'
    + list.map(([k, d]) => `${d.label}: {{${k}}}`).join('\n')
    + `\nПример: «${list[0][1].label.split(',')[0]}: {{${list[0][0]}}}».\nНомера телефонов никогда не даешь и не выдумываешь, все общаются только в Telegram.`;
}

export function buildPrompt(C, bot, v, names) {
  const ch = C.chars[bot];
  const card = typeof ch.card === 'function' ? ch.card(v) : ch.card;
  const knows = (ch.knows || []).filter((b) => ok(b.when, v)).map((b) => b.text);
  const extra = typeof ch.extra === 'function' ? ch.extra(v) : (ch.extra || '');
  const myGiven = Object.keys(C.items).filter((k) => C.items[k].by === bot && !C.items[k].repeat && v.given.has(k));
  const state = [
    `Твое доверие к собеседникам: ${v.trust} из 10.`,
    myGiven.length ? `Ты уже выдал: ${myGiven.join(', ')}. Повторно не выдавай.` : '',
  ].filter(Boolean).join('\n');
  const common = (C.common || '').replace('{EXTRA}', extra);
  return [common, card + contactsBlock(C, bot, names), knows.length ? 'Что ты знаешь сейчас:\n' + knows.join('\n') : '', state]
    .filter(Boolean).join('\n\n');
}

// ---------- события и финал ----------
// settle: после любого изменения состояния. События дела срабатывают по условию один раз за игру,
// финал армится по условию и выдаётся по дедлайну или досрочно.
export async function settle(C) {
  for (let pass = 0; pass < 3; pass++) {
    const v = await view(C);
    let fired = false;
    for (const ev of C.events || []) {
      if (!ok(ev.when, v)) continue;
      if (!(await r('SET', K(C)(`ev:${ev.id}`), 1, 'NX'))) continue;
      await log(C, 'event', 'server', ev.id);
      try { await ev.run(helpers(C, { v })); } catch (e) { await log(C, 'error', 'server', `событие ${ev.id}: ${e.message}`); }
      fired = true;
    }
    if (!fired) break; // события могли открыть новые факты - проверяем ещё раз
  }
  await maybeArmFinale(C);
  await maybeResolveFinale(C);
}

async function maybeArmFinale(C) {
  const F = C.finale;
  if (!F) return;
  const v = await view(C);
  if (v.vars.finale || v.vars.ended || !ok(F.arm, v)) return;
  if (!(await r('SET', K(C)('finale_lock'), 1, 'NX'))) return;
  await setVar(C, 'finale', 'armed');
  await setVar(C, 'deadline', io.now() + Number(io.env.FINALE_MS || F.deadlineMs || 15 * 60000));
  await log(C, 'stage', 'server', `финал армлен: дедлайн ${Math.round(Number(io.env.FINALE_MS || F.deadlineMs) / 60000)} мин`);
  if (F.onArm) await F.onArm(helpers(C, { v }));
}

export async function sendEnding(C, which, who = 'panel') {
  const F = C.finale;
  const main = await mainChat(C);
  const text = F?.endings?.[which];
  if (!main || !text) return false;
  await tg(C, F.from, 'sendMessage', { chat_id: main, text });
  if (F.afterEnding) await F.afterEnding(helpers(C, {}), which, main);
  await setVar(C, 'ended', which);
  await setVar(C, 'finale', 'done');
  await log(C, 'stage', who, `финал: ${which}`);
  return true;
}

export async function maybeResolveFinale(C) {
  const F = C.finale;
  if (!F) return false;
  const v = await view(C);
  if (v.vars.finale !== 'armed') return false;
  const timeUp = io.now() >= Number(v.vars.deadline || 0);
  const which = F.decide(v, timeUp);
  if (!which) return false;
  // атомарный захват: только один вызов переводит armed -> done
  if (!(await r('SET', K(C)('finale_done'), 1, 'NX'))) return false;
  await sendEnding(C, which, 'auto');
  const main = await mainChat(C);
  if (main && F.summary) await tg(C, F.from, 'sendMessage', { chat_id: main, text: F.summary(await view(C), which) }).catch(() => {});
  return true;
}

// ---------- очередь ----------
export async function tick(C, handle = handleUpdate) {
  const k = K(C);
  const now = io.now();
  const dueBursts = await r('ZRANGEBYSCORE', k('burst_due'), 0, now);
  for (const key of dueBursts || []) {
    if (!(await r('ZREM', k('burst_due'), key))) continue;
    const texts = await r('LRANGE', k(`burst:${key}`), 0, -1);
    await r('DEL', k(`burst:${key}`));
    const metaRaw = await r('GET', k(`burstmeta:${key}`));
    await r('DEL', k(`burstmeta:${key}`));
    if (!texts?.length || !metaRaw) continue;
    const b = key.slice(0, key.indexOf(':'));
    try { await handle(C, b, { message: { ...JSON.parse(metaRaw), text: texts.join('\n') } }); } catch (e) { await log(C, 'error', b, 'серия: ' + e.message); }
  }
  const due = await r('ZRANGEBYSCORE', k('out'), 0, now);
  let sent = 0;
  for (const raw of due || []) {
    if (!(await r('ZREM', k('out'), raw))) continue;
    const job = JSON.parse(raw);
    // напоминание теряет смысл, если переменная уже выставлена (например, игра закончилась)
    if (job.skipIfVar && (await view(C)).vars[job.skipIfVar]) continue;
    try {
      if (job.parts?.length) await sendParts(C, job.bot, job.chat, job.parts);
      for (const it of job.items || []) await sendItem(C, job.bot, job.chat, it);
      for (const f of job.facts || []) await addFact(C, f, job.bot);
      sent++;
    } catch (e) { await log(C, 'error', job.bot, 'outbox: ' + e.message); }
  }
  try { await settle(C); } catch (e) { await log(C, 'error', 'server', 'settle: ' + e.message); }
  return sent;
}

// Склейка серии сообщений в личке (вебхук): копим, ответим одним ходом через BURST_MS
export async function queueBurst(C, bot, m, eff) {
  const k = K(C);
  const key = `${bot}:${m.chat.id}`;
  await r('RPUSH', k(`burst:${key}`), eff);
  await r('EXPIRE', k(`burst:${key}`), 300);
  await r('SET', k(`burstmeta:${key}`), JSON.stringify({ chat: m.chat, from: m.from, message_id: m.message_id }), 'EX', 300);
  await r('ZADD', k('burst_due'), io.now() + Number(io.env.BURST_MS || 2500), key);
}

// ---------- игра ----------
export async function startGame(C, chatId) {
  const k = K(C);
  await r('SET', k('chat:main'), chatId);
  await r('SET', k('started'), io.now());
  await log(C, 'stage', 'panel', 'игра началась');
  // главный бот должен видеть все сообщения группы: иначе реплики без ответа/упоминания теряются
  try {
    const main = Object.values(C.slots || {})[0];
    if (main) {
      const me = await tg(C, main, 'getMe');
      const mem = me?.id ? await tg(C, main, 'getChatMember', { chat_id: chatId, user_id: me.id }) : null;
      const admin = ['administrator', 'creator'].includes(mem?.status);
      if (!me?.can_read_all_group_messages && !admin) {
        await log(C, 'error', main, 'ВНИМАНИЕ: главный бот не видит сообщения группы, если это не ответ ему. Сделайте его администратором группы');
      }
    }
  } catch (e) { await log(C, 'error', 'panel', 'проверка доступа главного бота: ' + e.message); }
  if (C.start) await C.start(helpers(C, { chat: chatId, v: await view(C) }), chatId);
  await settle(C);
}

export async function resetGame(C) {
  const prefix = `g:${C.id}:`;
  const keys = (await r('KEYS', prefix + '*')) || [];
  const keepExact = new Set(['chat:main', 'chat:guests'].map((x) => prefix + x));
  const del = keys.filter((x) => !keepExact.has(x) && !x.startsWith(prefix + 'players:') && !x.startsWith(prefix + 'cb:') && !x.startsWith(prefix + 'chats'));
  if (del.length) await r('DEL', ...del);
  await log(C, 'stage', 'panel', 'игра сброшена');
}

async function rememberChat(C, bot, c) {
  const title = c.type === 'private' ? 'личка: ' + [c.first_name, c.last_name].filter(Boolean).join(' ') : c.title || String(c.id);
  await r('HSET', K(C)('chats'), c.id, JSON.stringify({ title, type: c.type }));
  await r('SADD', K(C)(`cb:${bot}`), c.id);
}

// ---------- главное: входящее сообщение персонажу ----------
export async function handleUpdate(C, bot, u) {
  const ch = C.chars[bot];
  if (!ch) return;
  const k = K(C);
  if (u.my_chat_member) {
    const c = u.my_chat_member.chat;
    const st = u.my_chat_member.new_chat_member?.status;
    if (st === 'left' || st === 'kicked') await r('SREM', k(`cb:${bot}`), c.id);
    else await rememberChat(C, bot, c);
    return;
  }
  const m = u.message;
  if (!m) return;
  // группа стала супергруппой (например, бота сделали админом): у нее новый id, переносим общий чат
  const mig = m.migrate_to_chat_id ? [m.chat.id, m.migrate_to_chat_id] : m.migrate_from_chat_id ? [m.migrate_from_chat_id, m.chat.id] : null;
  if (mig) {
    for (const key of ['chat:main', 'chat:guests']) {
      if (String(await r('GET', k(key))) === String(mig[0])) {
        await r('SET', k(key), String(mig[1]));
        await log(C, 'stage', 'server', `группа стала супергруппой, ${key}: ${mig[0]} -> ${mig[1]}`);
      }
    }
    return;
  }
  const chat = m.chat;
  const isPrivate = chat.type === 'private';
  await rememberChat(C, bot, chat);

  // текст уже с пометками (склейка присылает готовый текст, обычное сообщение размечаем здесь)
  let text = m._eff ?? inboundText(m);
  if (!text) return;
  if (text.length > 1200) text = text.slice(0, 1200) + ' […обрезано]';

  const names = await usernames(C);
  const me = names[bot];
  if (!isPrivate) {
    const mentioned = me && text.toLowerCase().includes('@' + me.toLowerCase());
    const replied = me && m.reply_to_message?.from?.username?.toLowerCase() === me.toLowerCase();
    if (!mentioned && !replied) return;
    if (me) text = text.replace(new RegExp('@' + me, 'ig'), '').trim();
  }
  const who = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') || 'Кто-то';
  if (isPrivate) await r('SADD', k(`players:${bot}`), chat.id);

  if (isPrivate && /^\/start\b/.test(text)) {
    await sendParts(C, bot, chat.id, [ch.greeting]);
    await log(C, 'start', bot, `${who} нажал Start`);
    return;
  }
  if (/^\//.test(text)) return;

  let v = await view(C);
  if (ch.openWhen && !ok(ch.openWhen, v)) { await log(C, 'blocked', bot, `${who} (персонаж ещё закрыт): ${text}`); return; }
  if ((await r('GET', k(`block:${bot}`))) || (await r('GET', k(`block:${bot}:${chat.id}`)))) { await log(C, 'blocked', bot, `${who}: ${text}`); return; }

  const hKey = k(`h:${bot}:${chat.id}`);
  await r('RPUSH', hKey, JSON.stringify({ role: 'user', content: `${who}: ${text}` }));
  await r('LTRIM', hKey, -40, -1);
  await log(C, 'in', bot, `${who}: ${text}`, { chat: String(chat.id), who, place: isPrivate ? 'личка' : chat.title });

  const trust = await getTrust(C, bot, chat.id);
  v = { ...v, trust, bot, chat: chat.id };
  const low = text.toLowerCase();
  const ctx = { C, bot, ch, chat: chat.id, chatObj: chat, isPrivate, text, low, who, v, names, parts: [], tags: [], toSend: [], post: [] };
  const h = helpers(C, ctx);
  ctx.h = h;

  // pre-правила дела: могут поднять доверие до промта (например, Дима поверил) или ответить без модели
  if (C.rules?.before) { const skip = await C.rules.before(ctx); if (skip === 'skip-llm') ctx.skipLLM = true; }
  if (ctx.v.trust !== trust) await setTrust(C, bot, chat.id, ctx.v.trust);

  let out = { text: '', provider: 'server' };
  if (!ctx.skipLLM) {
    const system = buildPrompt(C, bot, ctx.v, names);
    const history = ((await r('LRANGE', hKey, 0, -1)) || []).map((x) => JSON.parse(x));
    if (!ch.delayMin) await tg(C, bot, 'sendChatAction', { chat_id: chat.id, action: 'typing' }).catch(() => {});
    try {
      const cfg = toObj(await r('HGETALL', 'g:cfg'));
      out = await io.complete(system, history, ch.tier, cfg);
      if (hasCJK(out.text)) {
        await log(C, 'warn', bot, 'иероглифы в ответе, перегенерация');
        const retry = await io.complete(system + '\n\nВАЖНО: пиши ТОЛЬКО кириллицей на русском. Никаких иероглифов и других алфавитов.', history, ch.tier, cfg);
        out = hasCJK(retry.text) ? { ...retry, text: stripCJK(retry.text) } : retry;
      }
    } catch (e) { await log(C, 'error', bot, e.message); return; }
    if (out.errors?.length) await log(C, 'warn', bot, 'запасная модель, причина: ' + out.errors.join(' | ').slice(0, 300));
    const p = parse(sanitize(out.text, names, C), C);
    ctx.parts.push(...p.parts);
    ctx.tags.push(...p.tags);
  }
  // метки, которые модели ставить нельзя (их ставит только сервер), выкидываем
  const allowed = new Set(['trust', 'flag', 'give', 'fact', ...(ch.tags || [])]);
  for (let i = ctx.tags.length - 1; i >= 0; i--) if (!allowed.has(ctx.tags[i].k)) ctx.tags.splice(i, 1);

  // post-правила дела: главные серверные решения (выдачи, факты, замены ответа)
  if (C.rules?.after) await C.rules.after(ctx);
  if (ch.after) await ch.after(ctx);

  // контакты: только на явную просьбу; назвали человека -> его, спросили «с кем ещё» -> всех
  await giveContacts(C, ctx);

  if (ctx.parts.length) {
    await r('RPUSH', hKey, JSON.stringify({ role: 'assistant', content: ctx.parts.join('\n\n') }));
    await r('LTRIM', hKey, -40, -1);
  }

  for (const t of ctx.tags) {
    if (t.k === 'trust') {
      let val;
      if (t.v.startsWith('=')) val = await setTrust(C, bot, chat.id, parseInt(t.v.slice(1), 10) || 0);
      else {
        const d = Math.max(-3, Math.min(2, parseInt(t.v, 10) || 0));
        if (!d) continue;
        val = await setTrust(C, bot, chat.id, (await getTrust(C, bot, chat.id)) + d);
      }
      await log(C, 'trust', bot, `${who}: ${t.v} = ${val}`);
      if (val === 0) {
        await r('SET', k(`block:${bot}:${chat.id}`), 1, 'EX', 1200);
        await setTrust(C, bot, chat.id, 2);
        await log(C, 'trust', bot, `${who}: доверие 0, блок на 20 минут`);
      }
    } else if (t.k === 'flag' && t.v) {
      await r('SADD', k('flags'), `${ch.name}: ${t.v}`);
    } else if (t.k === 'give') {
      const it = C.items[t.v];
      const curTrust = await getTrust(C, bot, chat.id);
      if (it && it.by === bot && ok(it.requires, { ...ctx.v, trust: curTrust }) && (it.repeat || !ctx.v.given.has(t.v)) && !ctx.toSend.includes(t.v)) ctx.toSend.push(t.v);
    } else if (t.k === 'fact') {
      // модель может открыть только факты, разрешённые этому персонажу в деле, и только при их условии
      const f = C.facts[t.v];
      if (f && (ch.canFacts || []).includes(t.v) && ok(f.requires, ctx.v)) await addFact(C, t.v, bot);
    } else if (C.rules?.tag) {
      await C.rules.tag(t, ctx);
    }
  }

  await log(C, 'out', bot, `${ctx.parts.join(' / ')}${ctx.toSend.length ? '  📎' + ctx.toSend.join(',') : ''}${ctx.tags.length ? '  ' + ctx.tags.map((t) => `[${t.k}:${t.v}]`).join(' ') : ''}`, { chat: String(chat.id), who, prov: out.provider });

  // хаб-персонаж (Алина): ответ на личку уходит в общий чат вместе с сообщением игрока, болтовня остаётся в личке
  let dest = chat.id;
  if (ch.relayToMain && isPrivate) {
    const main = await mainChat(C);
    const trivial = text.trim().length <= 45 && /^(привет|здравств|хай|hi\b|hello|ку\b|добр|это я|я от|сюда|сюды|можно|тест|test|ты тут|ты на связи|\?)/i.test(text.trim());
    if (main && String(main) !== String(chat.id) && !trivial) {
      dest = main;
      await sendParts(C, bot, main, [`✉️ ${who} (в личке): ${text}`], { typing: false });
    }
  }
  ctx.dest = dest;
  if (ch.delayMin) {
    const [a, b] = ch.delayMin;
    await schedule(C, (a + Math.random() * (b - a)) * 60000 * DF(), { bot, chat: dest, parts: ctx.parts, items: ctx.toSend });
  } else {
    if (ctx.parts.length) await sendParts(C, bot, dest, ctx.parts);
    for (const it of ctx.toSend) await sendItem(C, bot, dest, it);
  }
  for (const fn of ctx.post) await fn(ctx);
  await settle(C);
}

async function giveContacts(C, ctx) {
  const list = C.contacts?.[ctx.bot];
  if (!list) return;
  const low = ctx.low;
  const asks = /(да[йи]|скин|пришл|сброс|перекин|подскаж|нужен|нужны|есть ли|у теб|у кого|кто (может|знает)|с кем|как (с ним|с ней|мне|тут)?\s*связ|поделись|можно контакт|дай ник).{0,25}(контакт|ник|юзер|телеграм|@|связ)/.test(low)
    || /(контакт|ник|юзер|телеграм).{0,15}(кого|у кого|есть\?|дай|скинь|пришли)/.test(low);
  if (!asks) return;
  const names = ctx.names;
  const avail = Object.entries(list).filter(([k, d]) => names[k] && ok(d.when, ctx.v));
  const matched = avail.filter(([, d]) => d.stem && d.stem.test(low));
  const generic = /с кем|кто ещ|кто еще|остальн|други[хе]|всех|все контакт|кому (ещ|еще|мне|написать|нам)|еще кто|ещё кто|кто знает|с кем.*поговор/.test(low);
  const have = matched.length ? matched : (generic ? avail : []);
  const shown = ctx.parts.join(' ');
  const missing = have.filter(([k]) => !shown.includes('@' + names[k]));
  if (missing.length && missing.length === have.length) {
    for (let i = ctx.parts.length - 1; i >= 0; i--) if (!/@\w/.test(ctx.parts[i]) && /(ник|@|контакт|знаю)/i.test(ctx.parts[i]) && ctx.parts.length > 1) ctx.parts.splice(i, 1);
    ctx.parts.push(missing.map(([k, d]) => `${d.label.split(' (')[0].split(',')[0]}: @${names[k]}`).join('\n'));
  }
}
