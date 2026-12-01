// Условия открытия: одинаково для знаний персонажа в промте, выдачи предметов, событий и финала.
// Формат: { facts: [..все..], anyFacts: [..хотя бы один..], notFacts: [..], given: [..], trust: 6, vars: ['ключ'] }
// или функция (v) => boolean. Пустое условие = всегда true.
export function ok(c, v) {
  if (!c) return true;
  if (typeof c === 'function') return !!c(v);
  if (Array.isArray(c)) return c.every((x) => ok(x, v));
  if (c.facts && !c.facts.every((f) => v.facts.has(f))) return false;
  if (c.anyFacts && !c.anyFacts.some((f) => v.facts.has(f))) return false;
  if (c.notFacts && c.notFacts.some((f) => v.facts.has(f))) return false;
  if (c.given && !c.given.every((g) => v.given.has(g))) return false;
  if (c.anyGiven && !c.anyGiven.some((g) => v.given.has(g))) return false;
  if (c.trust != null && (v.trust ?? 0) < c.trust) return false;
  if (c.vars && !c.vars.every((k) => v.vars[k] != null && v.vars[k] !== '' && v.vars[k] !== '0')) return false;
  if (c.notVars && c.notVars.some((k) => v.vars[k] != null && v.vars[k] !== '' && v.vars[k] !== '0')) return false;
  return true;
}
