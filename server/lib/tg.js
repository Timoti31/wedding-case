// Обертка над Telegram Bot API.
import { ROLE2SLOT } from './slots.js';
export function token(bot) {
  // сперва токен слота (TG_CHAR_N), если задан; иначе старый TG_<РОЛЬ> (обратная совместимость)
  const slot = ROLE2SLOT[bot];
  if (slot) {
    const t = process.env['TG_' + slot.toUpperCase()];
    if (t) return t;
  }
  return process.env['TG_' + bot.toUpperCase()];
}

export async function tg(bot, method, body = {}) {
  const t = token(bot);
  if (!t) throw new Error('нет токена для ' + bot);
  const res = await fetch(`https://api.telegram.org/bot${t}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await res.json();
  if (!j.ok) throw new Error(`tg ${bot}.${method}: ${j.description}`);
  return j.result;
}

export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
