/** What Excel lets a cell hold. */
export const MAX_CELL_CHARS = 32_767;
/** Of all different texts on a sheet, which formats can make far longer than the file. */
const MAX_TEXT_CHARS = 24_000_000;

/** Each text of a sheet once, up to a limit. */
export const createTexts = () => {
  const texts = [''];
  const places = new Map([['', 0]]);
  let charsLeft = MAX_TEXT_CHARS;
  const keep = (text: string) => {
    let place = places.get(text);
    if (place === undefined) {
      place = texts.push(text) - 1;
      places.set(text, place);
      charsLeft -= text.length;
    }
    return place;
  };
  return { texts, keep, isFull: () => charsLeft < 0 };
};
