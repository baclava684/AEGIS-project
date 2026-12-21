/**
 * Noyau CSV isomorphe (Node + navigateur), zéro dépendance.
 *
 * - Côté serveur : importé par `src/engine/csv.js` (exports API `format=csv`).
 * - Côté navigateur : servi en même origine sous `/csv-core.js` et chargé à la demande
 *   (`import('/csv-core.js')`) par le bouton d'export des tableaux du terminal.
 *
 * Règles :
 * - RFC 4180 : champ entre guillemets s'il contient le séparateur, un guillemet ou un saut de ligne ;
 *   guillemets doublés ; fin de ligne CRLF.
 * - Injection de formule (OWASP « CSV injection ») : une cellule texte commençant par `=`, `+`, `-`,
 *   `@`, tabulation ou retour chariot est préfixée d'une apostrophe — sauf si c'est un nombre lisible
 *   (« -3,5 % », « -1 234.5 »), qui ne peut pas être une formule et doit rester exploitable.
 * - Donnée manquante : cellule vide, jamais `0`.
 * - Profil « excel » : séparateur `;`, virgule décimale pour les nombres et BOM UTF-8, pour une
 *   ouverture directe par Excel en paramètres régionaux français.
 */

export const CSV_PROFILES = Object.freeze({
  csv: Object.freeze({ separator: ',', decimal: '.', bom: false }),
  excel: Object.freeze({ separator: ';', decimal: ',', bom: true }),
});

const FORMULA_START = /^[=+\-@\t\r]/;
// Nombre affiché (signe, chiffres, espaces fines/insécables, séparateurs décimaux/milliers, % ou devise finale).
const NUMERIC_TEXT = /^[+-]?\d[\d\s\u00a0\u202f.,]*(?:\s?(?:%|€|\$|£|pts?))?$/;

/** Profil normalisé ; lève une RangeError si inconnu. */
export function csvProfile(name = 'csv') {
  const profile = CSV_PROFILES[name];
  if (!profile) throw new RangeError(`Profil CSV inconnu : ${String(name)} (attendu : ${Object.keys(CSV_PROFILES).join(', ')}).`);
  return profile;
}

/**
 * Sérialise une cellule.
 * @param {unknown} value
 * @param {{separator?: string, decimal?: string}} [options]
 */
export function csvCell(value, { separator = ',', decimal = '.' } = {}) {
  if (value === null || value === undefined) return '';
  let text;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    text = String(value);
    if (decimal !== '.') text = text.replace('.', decimal);
  } else if (typeof value === 'boolean') {
    text = value ? 'true' : 'false';
  } else if (value instanceof Date) {
    text = Number.isNaN(value.getTime()) ? '' : value.toISOString();
  } else if (typeof value === 'object') {
    text = JSON.stringify(value);
  } else {
    text = String(value);
    if (FORMULA_START.test(text) && !NUMERIC_TEXT.test(text.trim())) text = `'${text}`;
  }
  const needsQuotes = text.includes(separator) || text.includes('"') || /[\r\n]/.test(text);
  return needsQuotes ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Construit un document CSV.
 * @param {Array<Record<string, unknown>>|Array<unknown[]>} rows objets (colonnes déduites ou données) ou tableaux.
 * @param {{columns?: string[], header?: string[]|null, profile?: 'csv'|'excel'}} [options]
 *   `columns` : clés des objets, dans l'ordre ; `header` : libellés (défaut : `columns`) ; `null` = sans en-tête.
 * @returns {string}
 */
export function toCsv(rows, { columns = null, header, profile = 'csv' } = {}) {
  if (!Array.isArray(rows)) throw new TypeError('toCsv : `rows` doit être un tableau.');
  const options = csvProfile(profile);
  const objects = rows.length > 0 && !Array.isArray(rows[0]);
  let keys = columns;
  if (!keys && objects) {
    const seen = new Set();
    for (const row of rows) for (const key of Object.keys(row ?? {})) seen.add(key);
    keys = [...seen];
  }
  const line = (cells) => cells.map((cell) => csvCell(cell, options)).join(options.separator);
  const lines = [];
  const headerCells = header === undefined ? keys : header;
  if (headerCells && headerCells.length) lines.push(line(headerCells));
  for (const row of rows) {
    if (Array.isArray(row)) lines.push(line(row));
    else lines.push(line((keys || []).map((key) => row?.[key])));
  }
  return `${options.bom ? '\ufeff' : ''}${lines.join('\r\n')}${lines.length ? '\r\n' : ''}`;
}

/** Nom de fichier sûr : `meridien-<parties>-<AAAA-MM-JJ>.csv` (ASCII, tirets). */
export function csvFilename(parts, { date = new Date() } = {}) {
  const slug = (Array.isArray(parts) ? parts : [parts])
    .filter((part) => part !== null && part !== undefined && String(part).trim() !== '')
    .map((part) => String(part).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''))
    .map((part) => {
      if (part.length <= 40) return part;
      const cut = part.slice(0, 41).lastIndexOf('-'); // coupe sur un mot entier quand c'est possible
      return cut > 0 ? part.slice(0, cut) : part.slice(0, 40);
    })
    .filter(Boolean)
    .join('-');
  const day = Number.isNaN(date.getTime()) ? 'date-inconnue' : date.toISOString().slice(0, 10);
  return `meridien-${slug || 'export'}-${day}.csv`;
}

/**
 * Normalise le texte affiché d'une cellule de tableau (sauts de ligne → « · », espaces réduits).
 * Utilisé par l'export des tableaux HTML ; un `data-value` explicite prime sur le texte.
 */
export function cellText(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' · ');
}
