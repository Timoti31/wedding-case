// Мок-стенд: Redis в памяти, Telegram пишет в журнал, модель отвечает по сценарию. Без сети.
import { setIO, io } from '../engine/io.js';

export function memRedis() {
  const kv = new Map(); // key -> {t, v}
  const get = (k, t) => { const e = kv.get(k); return e && e.t === t ? e.v : null; };
  const ensure = (k, t, init) => { let e = kv.get(k); if (!e) { e = { t, v: init() }; kv.set(k, e); } return e.v; };
  const cmds = {
    GET: (k) => get(k, 's'),
    SET: (k, v, ...o) => {
      const nx = o.includes('NX');
      if (nx && kv.has(k)) return null;
      kv.set(k, { t: 's', v: String(v) });
      return 'OK';
    },
    GETSET: (k, v) => { const old = get(k, 's'); kv.set(k, { t: 's', v: String(v) }); return old; },
    MGET: (...ks) => ks.map((k) => get(k, 's')),
    DEL: (...ks) => ks.reduce((n, k) => n + (kv.delete(k) ? 1 : 0), 0),
    EXPIRE: () => 1,
    INCR: (k) => { const n = Number(get(k, 's') || 0) + 1; kv.set(k, { t: 's', v: String(n) }); return n; },
    KEYS: (pat) => { const re = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'); return [...kv.keys()].filter((k) => re.test(k)); },
    SADD: (k, ...m) => { const s = ensure(k, 'set', () => new Set()); let n = 0; for (const x of m) if (!s.has(String(x))) { s.add(String(x)); n++; } return n; },
    SREM: (k, ...m) => { const s = get(k, 'set'); let n = 0; if (s) for (const x of m) if (s.delete(String(x))) n++; return n; },
    SMEMBERS: (k) => [...(get(k, 'set') || [])],
    HGET: (k, f) => { const h = get(k, 'hash'); return h && h.has(String(f)) ? h.get(String(f)) : null; },
    HSET: (k, f, v) => { ensure(k, 'hash', () => new Map()).set(String(f), String(v)); return 1; },
    HINCRBY: (k, f, d) => { const h = ensure(k, 'hash', () => new Map()); const n = Number(h.get(String(f)) || 0) + Number(d); h.set(String(f), String(n)); return n; },
    HGETALL: (k) => { const h = get(k, 'hash'); return h ? [...h.entries()].flat() : []; },
    LPUSH: (k, ...v) => { const l = ensure(k, 'list', () => []); for (const x of v) l.unshift(String(x)); return l.length; },
    RPUSH: (k, ...v) => { const l = ensure(k, 'list', () => []); for (const x of v) l.push(String(x)); return l.length; },
    LRANGE: (k, a, b) => { const l = get(k, 'list') || []; a = Number(a); b = Number(b); if (a < 0) a = Math.max(0, l.length + a); const end = b < 0 ? l.length + b : b; return l.slice(a, end + 1); },
    LTRIM: (k, a, b) => { const l = get(k, 'list'); if (!l) return 'OK'; a = Number(a); b = Number(b); if (a < 0) a = Math.max(0, l.length + a); const end = b < 0 ? l.length + b : b; kv.set(k, { t: 'list', v: l.slice(a, end + 1) }); return 'OK'; },
    ZADD: (k, s, m) => { const z = ensure(k, 'zset', () => new Map()); z.set(String(m), Number(s)); return 1; },
    ZRANGEBYSCORE: (k, a, b) => { const z = get(k, 'zset'); if (!z) return []; return [...z.entries()].filter(([, s]) => s >= Number(a) && s <= Number(b)).sort((x, y) => x[1] - y[1]).map(([m]) => m); },
    ZREM: (k, m) => { const z = get(k, 'zset'); return z && z.delete(String(m)) ? 1 : 0; },
  };
  const r = async (cmd, ...args) => {
    const f = cmds[cmd.toUpperCase()];
    if (!f) throw new Error('mock redis: нет команды ' + cmd);
    return f(...args);
  };
  return { r, kv };
}

// Стенд: время управляемое, tg пишет в sent, модель берёт ответ из очереди скрипта (или эхо по умолчанию)
export function stand({ env = {}, llm } = {}) {
  const redis = memRedis();
  const sent = [];
  let clock = 1_800_000_000_000;
  const tokens = {};
  const fakeEnv = { WEBHOOK_SECRET: 's', DELAY_FACTOR: '0', BURST_MS: '0', PUBLIC_URL: 'https://engine.test', ...env };
  setIO({
    r: redis.r,
    env: fakeEnv,
    now: () => clock,
    sleep: async (ms) => { await null; clock += Number(ms) || 0; },
    tgRaw: async (token, method, body) => {
      const bot = tokens[token] || token;
      if (method === 'sendChatAction') return true;
      if (method === 'getMe') return { id: 1, can_read_all_group_messages: true };
      if (method === 'getChatMember') return { status: 'member' };
      sent.push({ bot, method, chat: String(body.chat_id), text: body.text || body.photo || body.voice || body.caption || '' });
      return { ok: true };
    },
    complete: async (system, history, tier) => {
      const last = history[history.length - 1]?.content || '';
      const out = llm ? await llm({ system, history, last, tier }) : 'ок';
      return { text: out, provider: 'mock' };
    },
  });
  return {
    redis, sent, io,
    env: fakeEnv,
    advance: (ms) => { clock += ms; },
    // зарегистрировать токены ролей, чтобы журнал писал имя роли
    tokensFor: (C) => { for (const role of Object.keys(C.chars)) { const t = 'tok_' + role; fakeEnv['TG_' + role.toUpperCase()] = t; tokens[t] = role; } },
    msg: (chatId, text, { name = 'Игрок', type = 'private' } = {}) => ({ message: { message_id: Math.random(), chat: { id: chatId, type, first_name: name, title: type === 'private' ? undefined : 'Общий чат' }, from: { first_name: name }, text } }),
    take: () => sent.splice(0, sent.length),
  };
}
