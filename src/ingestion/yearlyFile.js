/**
 * Some official sources publish one file per year. In the first days of January, the new file is missing or has no figure yet: the Treasury
 * publishes its first rates in the evening of the first business day. Until then, the latest figures are in the file of the year before.
 * @template T
 * @param {(year: number) => Promise<T>} read
 * @param {{ now?: Date, isEmpty: (content: T) => boolean }} options
 * @returns {Promise<T>}
 */
export async function latestYearlyFile(read, { now = new Date(), isEmpty }) {
  const year = now.getUTCFullYear();
  if (now.getUTCMonth() !== 0) return read(year);
  const current = await read(year).then((content) => ({ content }), (error) => ({ error }));
  if ('content' in current && !isEmpty(current.content)) return current.content;
  return read(year - 1).catch((error) => {
    if ('content' in current) return current.content;
    throw current.error ?? error;
  });
}
