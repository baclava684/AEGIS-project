/**
 * Utilitaire CSV sans dépendance, partagé par l'ingestion live (BCE), le moteur de découverte et les
 * exports. L'écriture (toCsv, csvCell, profils csv/excel) vit dans le noyau isomorphe src/web/csvCore.js.
 */
export { CSV_PROFILES, cellText, csvCell, csvFilename, csvProfile, toCsv } from '../web/csvCore.js';

/** Parse une ligne CSV RFC 4180 simplifiée (guillemets doublés). */
export function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"') {
        if (line[index + 1] === '"') { current += '"'; index += 1; }
        else quoted = false;
      } else current += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { fields.push(current); current = ''; }
    else current += char;
  }
  if (quoted) throw new RangeError('Champ CSV entre guillemets non terminé.');
  fields.push(current);
  return fields.map((field) => field.trim());
}
