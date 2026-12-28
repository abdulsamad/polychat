/* Where each page of a PDF stands in its view, so that only those on screen have to exist. */

export interface PageSize {
  width: number;
  height: number;
}

/** A place in the file that stays the same when pages change size. */
export interface PdfPlace {
  /** From 0. */
  page: number;
  /** How far down the page, from 0 to 1. */
  part: number;
}

export const PAGE_GAP = 12;
/** A page can claim any shape, and browsers stop at some height. */
const MAX_TALLNESS = 30;

export const getPageHeight = ({ width, height }: PageSize, shownWidth: number) =>
  Math.max(1, Math.round(shownWidth * Math.min(height / width, MAX_TALLNESS)));

/** The top of each page, and after them where the last one's gap ends. */
export const getPageTops = (sizes: readonly PageSize[], shownWidth: number) => {
  const tops = [PAGE_GAP];
  for (const size of sizes) tops.push(tops.at(-1)! + getPageHeight(size, shownWidth) + PAGE_GAP);
  return tops;
};

/** The page at this height, or the one above it when it is in a gap. */
export const findPage = (tops: readonly number[], y: number) => {
  let low = 0;
  let high = tops.length - 2;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (tops[middle] <= y) low = middle;
    else high = middle - 1;
  }
  return low;
};

export const toPlace = (tops: readonly number[], y: number): PdfPlace => {
  const page = findPage(tops, y);
  const height = tops[page + 1] - tops[page] - PAGE_GAP;
  return { page, part: Math.min(1, Math.max(0, (y - tops[page]) / height)) };
};

export const toOffset = (tops: readonly number[], { page, part }: PdfPlace) =>
  tops[page] + part * (tops[page + 1] - tops[page] - PAGE_GAP);

/** The page being read: the first that is mostly in view, or that takes up most of the view. */
export const getReadPage = (tops: readonly number[], scrollTop: number, viewHeight: number) => {
  const last = tops.length - 2;
  const bottom = scrollTop + viewHeight;
  if (scrollTop > 0 && bottom >= tops[last + 1] - 1) return last;
  for (let page = findPage(tops, scrollTop); page <= last && tops[page] < bottom; page += 1) {
    const end = tops[page + 1] - PAGE_GAP;
    const seen = Math.min(end, bottom) - Math.max(tops[page], scrollTop);
    if (seen >= Math.min(end - tops[page], viewHeight) / 2) return page;
  }
  return findPage(tops, scrollTop + viewHeight / 2);
};

/** How many canvas pixels each point of the page gets. Less for a page too large to draw sharply. */
export const getDrawScale = (
  size: PageSize,
  { shownWidth, density, maxPixels }: { shownWidth: number; density: number; maxPixels: number }
) =>
  Math.min(
    (shownWidth * density) / size.width,
    Math.sqrt(maxPixels / (size.width * size.height)),
    // Browsers refuse a canvas with a side longer than this.
    16_000 / Math.max(size.width, size.height)
  );
