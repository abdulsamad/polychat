import type { SeenDocument } from './read';

/** Kept on a reply that a provider took only without the pictures, or without the pages of a PDF. */
export const PICTURES_LEFT_OUT_TEXT =
  "Pictures or pages in your files couldn't be sent. This answer uses only their text.";

/** Who gets the files: the chat's model, or each of a comparison. */
export interface PictureReaders {
  count: number;
  /** Those that read images on the person's own key. */
  seeing: number;
  areFree: boolean;
  /** Another line already says to use an own key. */
  isAdviceGiven?: boolean;
}

/** `sent` is how many a request has room for when it holds nothing else. */
export type CountedFile = Pick<SeenDocument, 'pictures' | 'sent' | 'isWhole'> & { name: string };

/** Says before sending whether the pictures inside documents go along, and how many of them. */
export const describePictures = (
  files: readonly CountedFile[],
  { count, seeing, areFree, isAdviceGiven }: PictureReaders,
  room: number
) => {
  const shown = files.filter(({ pictures }) => pictures > 0);
  if (!shown.length) return undefined;
  const total = shown.reduce((sum, { pictures }) => sum + pictures, 0);
  const sendable = shown.reduce((sum, file) => sum + file.sent, 0);
  const sent = Math.max(0, Math.min(sendable, room));
  // Only the start of a long file is read, so its pictures can't be counted.
  const isPart = shown.some(({ isWhole }) => !isWhole);
  const isOne = total === 1 && !isPart;
  const where = shown.length > 1 ? 'your files' : shown[0].name;
  const all = `the ${isOne ? 'picture' : isPart ? 'pictures' : `${total} pictures`} in ${where}`;

  if (areFree) {
    const advice = ` To have ${isOne ? 'it' : 'them'} seen, use your own key.`;
    return `Free models can't see ${all}.${isAdviceGiven ? '' : advice}`;
  }
  const who = count === 1 ? 'This model' : 'These models';
  if (!seeing) return `${who} can't see ${all}.`;
  if (!sendable) {
    return isPart
      ? `${who} won't get pictures from ${where}: those in the part that is read are very small, or of a kind that can't be sent.`
      : `${who} won't get ${all}: ${isOne ? 'it is' : 'they are'} very small, or of a kind that can't be sent.`;
  }
  if (!sent) return `There is no room for ${all} beside your other files.`;
  const some = sent === 1 ? '1 picture' : `${sent} pictures`;
  const what = isPart
    ? shown.length > 1
      ? `${some} from your files. Long files are read only in part`
      : `${some} from the start of ${where}`
    : sent === total
      ? all
      : `${sent >= room ? `the ${sent} largest` : sent} of ${all}`;
  return `${seeing < count ? `${seeing} of these ${count} models` : who} will see ${what}.`;
};
