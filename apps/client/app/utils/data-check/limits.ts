/**
 * A CSV file is read up to here, and JSON only when it is no larger, as it can't be read in part. A
 * check takes up to 50 times this for a moment, more than Python does, so phones get less.
 */
export const getMaxBytes = (isTouch?: boolean) => (isTouch ? 10 : 24) * 1024 * 1024;

/** The start of a file or a data URL, with the size of it all. */
export const cutFile = (file: Blob | string, maxBytes: number) => {
  if (typeof file !== 'string')
    return { file: file.size > maxBytes ? file.slice(0, maxBytes) : file, size: file.size };
  const start = file.indexOf(',') + 1;
  const size = Math.floor(((file.length - start) * 3) / 4) - /=*$/.exec(file.slice(-2))![0].length;
  return {
    file: size > maxBytes ? file.slice(0, start + Math.floor(maxBytes / 3) * 4) : file,
    size,
  };
};
