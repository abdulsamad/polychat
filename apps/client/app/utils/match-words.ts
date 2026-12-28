import { fold } from '@/utils/thread-search';

const getWords = (query: string) => fold(query).split(/\s+/).filter(Boolean);

/** Whether the text has every word of the query in it, whole or in part. */
export const matchesWords = (text: string, query: string) => {
  const folded = fold(text);
  return getWords(query).every((word) => folded.includes(word));
};

/** Whether each word of the query starts a word of the text. */
export const startsWords = (text: string, query: string) => {
  const parts = fold(text).split(/[^\p{L}\p{N}.]+/u);
  return getWords(query).every((word) => parts.some((part) => part.startsWith(word)));
};
