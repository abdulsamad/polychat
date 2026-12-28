export const filenamePattern = /^(?:[\w@.-]+[\\/])*[\w@.-]+\.[a-z0-9]{1,12}$/i;

/** The file name given after a code fence's language, as `title="app.js"` or on its own. */
export const getFenceFilename = (meta?: string) => {
  if (!meta) return undefined;

  const namedMatch = /(?:filename|file|title)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s]+))/i.exec(meta);
  if (namedMatch) return namedMatch[1] || namedMatch[2] || namedMatch[3];

  const bareValue = meta.trim();
  return filenamePattern.test(bareValue) ? bareValue : undefined;
};
