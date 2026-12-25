/**
 * A CSV file is read up to here, and JSON only when it is no larger, as it can't be read in part. A
 * check takes up to 50 times this for a moment, more than Python does, so phones get less.
 */
export const getMaxBytes = (isTouch?: boolean) => (isTouch ? 10 : 24) * 1024 * 1024;
