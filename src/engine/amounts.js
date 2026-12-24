/** An amount as people write it: 150, 12,5, 1 200, 1 200,50. Thousands apart are read whole: "1 200" is not 1. */
export const AMOUNT = String.raw`[1-9]\d{0,2}(?:[ \u00A0\u202F'’]\d{3})+(?!\d)(?:[.,]\d{1,2})?|\d+(?:[.,]\d+)?`;

/** What follows a number that is not an amount: 9h05, 9 h, 10:30. */
export const isTime = (after) => /^\s?(?:h(?:\d{2})?\b|:\d{2}\b)/i.test(after);

/** "1,200" and "1.200" are 1.2 for one person and 1,200 for another. */
export const isAmbiguous = (written) => /^[1-9]\d{0,2}[.,]\d{3}$/.test(written);

export const amountValue = (written) => Number(String(written).replace(/[ \u00A0\u202F'’]/g, '').replace(',', '.'));
