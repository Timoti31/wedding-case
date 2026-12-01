// Реестр дел. Активное дело: g:active (переключает панель) -> env ACTIVE_CASE -> первое в списке.
import { io } from './io.js';

const CASES = {};
export function register(C) { CASES[C.id] = C; }
export function allCases() { return Object.values(CASES); }
export function caseById(id) { return CASES[id] || null; }

export async function activeCase() {
  const id = (await io.r('GET', 'g:active').catch(() => null)) || io.env.ACTIVE_CASE;
  return CASES[id] || Object.values(CASES)[0];
}

// Путь вебхука /api/tg/<slot|role> -> роль в активном деле
export function roleIn(C, slotOrRole) {
  return C.slots[slotOrRole] || (C.chars[slotOrRole] ? slotOrRole : null);
}
