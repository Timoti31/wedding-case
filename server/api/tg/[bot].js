// Вебхук Telegram: /api/tg/alina, /api/tg/kostya и т.д.
import { chars } from '../../lib/characters.js';
import { handleUpdate, tick, log } from '../../lib/game.js';
import { r } from '../../lib/redis.js';

const BURST_MS = Number(process.env.BURST_MS || 7000);

export default async function handler(req, res) {
  const bot = req.query.bot;
  if (!chars[bot] || req.headers['x-telegram-bot-api-secret-token'] !== process.env.WEBHOOK_SECRET) {
    return res.status(401).send('no');
  }
  const u = req.body || {};
  try {
    const fresh = await r('SET', `g:u:${bot}:${u.update_id}`, 1, 'NX', 'EX', 3600);
    if (fresh) {
      const m = u.message;
      const txt = m && (m.text || '');
      // обычные текстовые сообщения в личке копим в серию и отвечаем одним ходом, когда игрок закончил печатать
      const canBurst = m && m.chat?.type === 'private' && txt && !/^\//.test(txt)
        && !m.photo && !m.voice && !m.forward_origin && !m.forward_date;
      if (canBurst) {
        const key = `${bot}:${m.chat.id}`;
        await r('RPUSH', `g:burst:${key}`, txt);
        await r('EXPIRE', `g:burst:${key}`, 300);
        await r('SET', `g:burstmeta:${key}`, JSON.stringify({ chat: m.chat, from: m.from, message_id: m.message_id }), 'EX', 300);
        await r('ZADD', 'g:burst_due', Date.now() + BURST_MS, key);
      } else {
        await handleUpdate(bot, u);
      }
      await tick();
    }
  } catch (e) {
    await log('error', bot, e.stack || e.message).catch(() => {});
  }
  res.status(200).send('ok');
}
