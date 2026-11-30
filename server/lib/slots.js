// Универсальные боты: слот char_N (бот в BotFather, @username) -> роль в сценарии.
// Токен каждого слота в env: TG_CHAR_1, TG_CHAR_2, ... (uppercase от слота).
// Сменить сценарий = сменить этот маппинг + определения ролей в characters.js.
// Обратная совместимость: пока TG_CHAR_N не задан, движок берёт старый TG_<РОЛЬ>.
// deploy: 2026-11-30 применить ADMIN_KEY + TG_CHAR_1..5
export const SLOTS = {
  char_1: 'alina',
  char_2: 'viktor',
  char_3: 'kostya',
  char_4: 'gosha',
  char_5: 'lera',
  char_6: 'nino',
  char_7: 'ira',
  char_8: 'tamara',
  char_9: 'natalya',
  char_10: 'zurab',
  char_11: 'dima',
  char_12: 'andrey',
  char_13: 'salome',
  // Зарезервировано под кооп-версию (включим, когда добавим определения ролей):
  // char_14: 'gela',
  // char_15: 'detective',
  // char_16: 'eka',
};
export const ROLE2SLOT = Object.fromEntries(Object.entries(SLOTS).map(([s, role]) => [role, s]));
// слот -> роль; если передали уже роль (старый путь /api/tg/alina) — вернём её же
export const roleOf = (botOrSlot) => SLOTS[botOrSlot] || botOrSlot;
