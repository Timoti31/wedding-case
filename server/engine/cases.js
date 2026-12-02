// Подключённые дела. Новое дело: импортировать и добавить в register.
import { register, activeCase, caseById, allCases, roleIn } from './registry.js';
import family from '../cases/family/case.js';
import dubler from '../cases/dubler/case.js';

register(family);
register(dubler);

export { activeCase, caseById, allCases, roleIn };
