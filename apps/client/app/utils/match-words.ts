import { fold } from '@/utils/thread-search';

/** Whether the text has every word of the query in it, whole or in part. */
export const matchesWords = (text: string, query: string) => {
  const folded = fold(text);
  return fold(query)
    .split(/\s+/)
    .every((word) => folded.includes(word));
};
