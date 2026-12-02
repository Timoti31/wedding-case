// Подключённые дела. Новое дело: импортировать и добавить в register.
import { register, activeCase, caseById, allCases, roleIn } from './registry.js';
import family from '../cases/family/case.js';

register(family);

export { activeCase, caseById, allCases, roleIn };
