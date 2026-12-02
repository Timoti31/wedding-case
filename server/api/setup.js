// Разовая настройка: /api/setup?key=ADMIN_KEY. Для активного дела узнаёт ники ботов по слотам и подключает вебхуки.
// &names=1: еще и переименовывает ботов под персонажей активного дела (setMyName), при смене дела.
import { activeCase } from '../engine/cases.js';
import { tg, tokenOf, BASE } from '../engine/core.js';
import { io } from '../engine/io.js';

export default async function handler(req, res) {
  if (req.query.key !== io.env.ADMIN_KEY) return res.status(401).send('нужен ключ');
  const C = await activeCase();
  const out = [];
  for (const [slot, role] of Object.entries(C.slots)) {
    if (!tokenOf(C, role)) { out.push(`${slot} ${role}: нет токена (TG_${role.toUpperCase()} или TG_${slot.toUpperCase()})`); continue; }
    try {
      const me = await tg(C, role, 'getMe');
      await io.r('HSET', 'g:slotnames', slot, me.username);
      await io.r('HSET', 'g:bots', role, me.username);
      await tg(C, role, 'setWebhook', {
        url: `${BASE()}/api/tg/${slot}`,
        secret_token: io.env.WEBHOOK_SECRET,
        allowed_updates: ['message', 'my_chat_member'],
        drop_pending_updates: true,
      });
      let renamed = '';
      if (req.query.names && C.chars[role]?.name) {
        try { await tg(C, role, 'setMyName', { name: C.chars[role].name }); renamed = ` -> «${C.chars[role].name}»`; } catch (e) { renamed = ` (имя не сменилось: ${e.message})`; }
      }
      out.push(`${slot} ${role}: ok @${me.username}${renamed}${me.can_read_all_group_messages ? '' : ' (privacy не выключен, в группах ответит только на @)'}`);
    } catch (e) {
      out.push(`${slot} ${role}: ошибка: ${e.message}`);
    }
  }
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(`Дело: ${C.title}\n` + out.join('\n'));
}
