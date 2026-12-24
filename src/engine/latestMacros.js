/**
 * The macro figures known at a moment: the latest period of each indicator. Every collection adds a row per period, daily ones for the interest rates: all of them together
 * describe the past months, not the situation.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} nowIso nothing recorded later is read
 * @returns {any[]} rows of `macro_signals`, in the order of their arrival
 */
export function latestMacros(db, nowIso) {
  return db.prepare(`SELECT * FROM macro_signals WHERE id IN (
    SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY indicator ORDER BY period DESC, julianday(created) DESC, id) AS recency
      FROM macro_signals WHERE julianday(created) <= julianday(?)) WHERE recency = 1) ORDER BY rowid`).all(nowIso);
}
