/**
 * Address of a public web page given by an outside source: `http` or `https`, without credentials. Anything else is `null`.
 * The text is kept as received, spaces around it aside: a normalised address would look like a change at each collection.
 * @param {unknown} value
 * @returns {string | null}
 */
export function webAddress(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  let url;
  try { url = new URL(text); } catch { return null; }
  return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? text : null;
}
