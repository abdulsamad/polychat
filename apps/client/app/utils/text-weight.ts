/*
 * How long a text is for a model. Relative imports only: the search worker reads it too.
 *
 * It is counted in characters of English that take about as many tokens: four to a token there,
 * about two in scripts such as Cyrillic and Arabic, and one in Chinese, Japanese and Korean.
 */
const weighCode = (code: number) => (code < 0x250 ? 1 : code < 0x2e80 ? 2 : 4);

export const weigh = (text: string) => {
  let weight = 0;
  for (let at = 0; at < text.length; at += 1) weight += weighCode(text.charCodeAt(at));
  return weight;
};

/** How many of the text's characters from `start` on weigh no more than this. */
export const fitWeight = (text: string, room: number, start = 0) => {
  let left = room;
  for (let at = start; at < text.length; at += 1) {
    left -= weighCode(text.charCodeAt(at));
    if (left < 0) return at - start;
  }
  return text.length - start;
};
