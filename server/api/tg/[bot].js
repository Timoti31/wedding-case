// Вебхук Telegram: /api/tg/alina, /api/tg/kostya и т.д.
import { chars } from '../../lib/characters.js';
import { roleOf } from '../../lib/slots.js';
import { handleUpdate, tick, log } from '../../lib/game.js';
import { r } from '../../lib/redis.js';

const BURST_MS = Number(process.env.BURST_MS || 2500);

export default async function handler(req, res) {
  // путь может быть слотом (/api/tg/char_1) или прямой ролью (/api/tg/alina) — внутри работаем ролью
  const bot = roleOf(req.query.bot);
  if (!chars[bot] || req.headers['x-telegram-bot-api-secret-token'] !== process.env.WEBHOOK_SECRET) {
    return res.status(401).send('no');
  }
  const u = req.body || {};
  try {
    const fresh = await r('SET', `g:u:${bot}:${u.update_id}`, 1, 'NX', 'EX', 3600);
    if (fresh) {
      const m = u.message;
      const raw = m ? (m.text || m.caption || '') : '';
      // приводим сообщение к той же текстовой пометке, что и движок (фото/голос/пересылка), чтобы склеивать любые сообщения в личке
      let eff = raw;
      if (m) {
        if (m.photo) eff = '[прислал(а) картинку] ' + eff;
        if (m.voice) eff = '[прислал(а) голосовое, ты его пока не можешь прослушать] ' + eff;
        if (m.forward_origin || m.forward_date) eff = '[переслано] ' + eff;
        eff = eff.trim();
      }
      // любые личные сообщения (кроме команд) копим в серию и отвечаем одним ходом, когда игрок закончил
      const canBurst = m && m.chat?.type === 'private' && eff && !/^\//.test(raw);
      if (canBurst) {
        const key = `${bot}:${m.chat.id}`;
        await r('RPUSH', `g:burst:${key}`, eff);
        await r('EXPIRE', `g:burst:${key}`, 300);
        await r('SET', `g:burstmeta:${key}`, JSON.stringify({ chat: m.chat, from: m.from, message_id: m.message_id }), 'EX', 300);
        await r('ZADD', 'g:burst_due', Date.now() + BURST_MS, key);
        // ждём окно склейки прямо в этом запросе и сами отправляем серию - не полагаемся на открытую панель или следующее событие
        await new Promise((resolve) => setTimeout(resolve, BURST_MS + 150));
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
