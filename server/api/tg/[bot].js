// Вебхук Telegram (движок v2): /api/tg/char_N (слот) или /api/tg/<роль>. Слот -> роль в активном деле.
import { activeCase, roleIn } from '../../engine/cases.js';
import { handleUpdate, tick, log, queueBurst } from '../../engine/core.js';
import { inboundText } from '../../engine/text.js';
import { io } from '../../engine/io.js';

export default async function handler(req, res) {
  const C = await activeCase();
  const bot = roleIn(C, req.query.bot);
  if (!bot || !C.chars[bot] || req.headers['x-telegram-bot-api-secret-token'] !== io.env.WEBHOOK_SECRET) {
    return res.status(401).send('no');
  }
  const u = req.body || {};
  try {
    const fresh = await io.r('SET', `g:u:${req.query.bot}:${u.update_id}`, 1, 'NX', 'EX', 3600);
    if (fresh) {
      const m = u.message;
      const raw = m ? (m.text || m.caption || '') : '';
      const eff = m ? inboundText(m) : '';
      // личные сообщения (кроме команд) копим в серию и отвечаем одним ходом, когда игрок закончил
      if (m && m.chat?.type === 'private' && eff && !/^\//.test(raw)) {
        await queueBurst(C, bot, m, eff);
        // ждём окно склейки прямо в этом запросе и сами отправляем серию
        await io.sleep(Number(io.env.BURST_MS || 2500) + 150);
      } else {
        await handleUpdate(C, bot, u);
      }
      await tick(C);
    }
  } catch (e) {
    await log(C, 'error', bot, e.stack || e.message).catch(() => {});
  }
  res.status(200).send('ok');
}
