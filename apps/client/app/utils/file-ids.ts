/** The id a file is kept under: its SHA-256. */
export const hashFile = async (file: Blob) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())),
    (byte) => byte.toString(16).padStart(2, '0')
  ).join('');

/** The ids of all files named anywhere in `value`, whatever holds them. */
export const collectFileIds = (value: unknown, found = new Set<string>()) => {
  if (typeof value !== 'object' || value === null) return found;
  for (const [key, item] of Object.entries(value)) {
    if (key === 'fileId' && typeof item === 'string') found.add(item);
    else collectFileIds(item, found);
  }
  return found;
};
