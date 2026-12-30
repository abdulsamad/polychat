/** Some of Chrome's voices are reported to go silent after about 15 seconds of one utterance. */
const MAX_UTTERANCE_LENGTH = 180;
const SENTENCES = /.+?(?:[.!?\u0964\u06d4\u061f]+["')\]]*(?=\s|$)|[\u3002\uff01\uff1f]+|$)/gs;
/** Parts of a sentence that is too long: up to a comma, else a space, else anywhere. */
const PARTS = new RegExp(
  `\\S.{60,${MAX_UTTERANCE_LENGTH - 2}}[,;:\\u060c\\u3001\\uff0c](?=\\s|$)|\\S.{0,${MAX_UTTERANCE_LENGTH - 1}}(?=\\s|$)|\\S{1,${MAX_UTTERANCE_LENGTH}}`,
  'gs'
);

const getSpeechText = (content: string) =>
  content
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/~~~[\s\S]*?(?:~~~|$)/g, ' ')
    .replace(/^(?: {4}|\t).+$/gm, ' ')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/^\s*[-|: ]{3,}$/gm, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$[^$\n]+\$/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\bwww\.\S+/gi, ' ')
    .replace(/<https?:\/\/[^>]+>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/[`>*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Text without its Markdown, in parts short enough for browsers to say. */
export const splitIntoUtterances = (content: string) => {
  const text = getSpeechText(content);
  if (text.length <= MAX_UTTERANCE_LENGTH) return text ? [text] : [];

  const sentences = (text.match(SENTENCES) ?? []).flatMap((sentence) =>
    sentence.trim().length > MAX_UTTERANCE_LENGTH ? (sentence.match(PARTS) ?? []) : [sentence]
  );
  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    const next = `${current} ${sentence}`.trim();
    if (current && next.length > MAX_UTTERANCE_LENGTH) {
      chunks.push(current);
      current = sentence.trim();
    } else {
      current = next;
    }
  }

  if (current) chunks.push(current);
  return chunks;
};

/** A sentence's end with the space after it. Chinese and Japanese have none. */
const SENTENCE_END = /[.!?\u0964\u06d4\u061f]+["')\]*_]*\s+|[\u3002\uff01\uff1f]+/g;
const OPEN_LINK = /\[[^\]]*$|\]\([^)]*$/;
/** What has to be whole to know what it is: code, a formula or a row of a table. */
const WHOLE_LINE = /^\s*[`~$|]/;
const BLOCK_START = /^\s*(```|~~~|\$\$)/;

/**
 * What can be read aloud of a reply that is still being written, from `from` on: whole sentences and
 * lines, without code and formulas. `next` is where to go on once there is more.
 */
export const takeSpeech = (content: string, from: number, isDone: boolean) => {
  const utterances: string[] = [];
  let next = from;
  const take = (end: number) => {
    utterances.push(...splitIntoUtterances(content.slice(next, end)));
    next = end;
  };

  while (next < content.length) {
    const isLineStart = next === 0 || content[next - 1] === '\n';
    const lineEnd = content.indexOf('\n', next);
    const isWhole = lineEnd !== -1 || isDone;
    const end = lineEnd === -1 ? content.length : lineEnd + 1;
    const line = content.slice(next, end);

    const block = isLineStart && BLOCK_START.exec(line);
    if (block) {
      const closing = content.indexOf(block[1], next + block[0].length);
      if (closing === -1) {
        if (isDone) next = content.length;
        break;
      }
      const after = content.indexOf('\n', closing);
      if (after === -1 && !isDone) break;
      next = after === -1 ? content.length : after + 1;
    } else if (isWhole) {
      take(end);
    } else {
      const last =
        isLineStart && WHOLE_LINE.test(line)
          ? undefined
          : [...line.matchAll(SENTENCE_END)]
              // Not the dot of "1. ", which starts a list item.
              .filter(({ index }) => {
                const before = line.slice(0, index);
                return !/^\s*\d+$/.test(before) && !OPEN_LINK.test(before);
              })
              .at(-1);
      if (last) take(next + last.index + last[0].length);
      break;
    }
  }
  return { utterances, next };
};
