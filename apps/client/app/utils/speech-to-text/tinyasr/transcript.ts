export interface HeardWord {
  text: string;
  /** Without a space before it, as in Chinese. */
  join?: boolean;
}

/** What TinyASR says after each piece of sound. */
export type SpeechEvent =
  /** Words that no longer change. */
  | { type: 'commit'; words: HeardWord[] }
  /** All words again, better written. */
  | { type: 'replace'; words: HeardWord[] }
  /** The words after those, as far as it can tell by now. */
  | { type: 'partial'; open: HeardWord[]; tail: HeardWord[] }
  | { type: 'eou' };

const write = (words: HeardWord[]) =>
  words
    .reduce((text, { text: word, join }) => `${text}${text && !join ? ' ' : ''}${word}`, '')
    .trim();

/** Puts the events of one recording together into its text so far. */
export const createTranscript = () => {
  let certain: HeardWord[] = [];
  let uncertain: HeardWord[] = [];
  return (events: SpeechEvent[]) => {
    for (const event of events) {
      if (event.type === 'partial') uncertain = [...event.open, ...event.tail];
      if (event.type === 'commit') certain.push(...event.words);
      if (event.type === 'replace') certain = [...event.words];
      if (event.type === 'commit' || event.type === 'replace') uncertain = [];
    }
    return write([...certain, ...uncertain]);
  };
};
