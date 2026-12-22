/** Tâches de calcul exécutables dans le fil séparé (ou en ligne pour une base en mémoire). */
import { computeIntelligence } from './engine.js';
import { runValidationStudy } from '../validationStudy.js';

const TASKS = Object.freeze({
  decisions: (db, { tickers = null, now }) => computeIntelligence(db, { tickers, now: new Date(now) }),
  study: (db) => runValidationStudy(db),
});

export function runTask(db, task, args) {
  if (!Object.hasOwn(TASKS, task)) throw new Error(`Tâche inconnue : ${task}.`);
  return TASKS[task](db, args);
}
