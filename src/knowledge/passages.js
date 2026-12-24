/** Cuts a text into passages short enough for a model and long enough to mean something: by title, then by paragraph, then by sentence. */
const TARGET = 900;
const LONGEST = 1400;

/** What is read by a person: no HTML comment, no query block of Obsidian, no address of a link. */
export function readableText(markdown) {
  return String(markdown).replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').replace(/^```(?:base|dataview\w*)[\s\S]*?^```/gm, '')
    .replace(/!?\[\[(?:[^\]|]*\|)?([^\]|]*)\]\]/g, '$1').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

/** Pieces of a paragraph that is too long, at the end of a sentence when there is one. */
function split(text) {
  if (text.length <= LONGEST) return [text];
  const window = text.slice(0, LONGEST);
  const end = Math.max(window.lastIndexOf('. '), window.lastIndexOf('\n'), window.lastIndexOf('; '));
  const cut = end > TARGET / 2 ? end + 1 : Math.max(window.lastIndexOf(' '), TARGET);
  return [text.slice(0, cut).trim(), ...split(text.slice(cut).trim())];
}

/** @param {string} markdown @returns {Array<{ heading: string, text: string }>} */
export function toPassages(markdown) {
  const out = [];
  let heading = ''; let current = '';
  const flush = () => { if (current) out.push({ heading, text: current }); current = ''; };
  for (const block of readableText(markdown).split(/\n{2,}|\n(?=#{1,6} )/)) {
    const [, title] = /^#{1,6} +(.+)/.exec(block) || [];
    if (title) { flush(); heading = title.trim().slice(0, 200); }
    const body = (title ? block.slice(block.indexOf('\n') + 1 || block.length) : block).trim();
    for (const piece of body ? split(body) : []) {
      if (current && current.length + piece.length > TARGET) flush();
      current = current ? `${current}\n\n${piece}` : piece;
    }
  }
  flush();
  return out;
}
