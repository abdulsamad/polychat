import { modelProviderLabels, type ImageAttachment, type modelProviderType } from 'utils';

import { isPdf } from '@/utils/python/chat-files';

/** Some PDFs have a few other bytes first, and viewers look for the mark as far as this. */
export const PDF_MARK_WITHIN = 1024;

export const hasPdfMark = (bytes: Uint8Array) =>
  String.fromCharCode(...bytes.subarray(0, PDF_MARK_WITHIN)).includes('%PDF-');

type FileSize = Pick<ImageAttachment, 'mediaType' | 'size'>;

// The smaller megabyte, as providers don't say which one they mean.
const MB = 1_000_000;
/**
 * What providers take (checked in 2026-12). Anthropic documents 128 MB and Google 100 MB for a whole
 * request, where base64 makes a file a third larger. No other provider's models get PDFs.
 */
const sendLimits: Partial<Record<modelProviderType, { each: number; total: number }>> = {
  anthropic: { each: 90, total: 90 },
  openai: { each: 50, total: 50 },
  google: { each: 50, total: 70 },
};

/** The PDFs that a provider would refuse in a request with these files, oldest first. */
export const getLargePdfs = <T extends FileSize>(
  files: readonly T[],
  provider: modelProviderType | undefined
): T[] => {
  const limits = provider && sendLimits[provider];
  if (!limits) return [];
  let room = limits.total * MB;
  for (const file of files) if (file.mediaType.startsWith('image/')) room -= file.size;
  const large: T[] = [];
  for (const file of [...files].reverse()) {
    if (!isPdf(file)) continue;
    if (file.size > Math.min(room, limits.each * MB)) large.unshift(file);
    else room -= file.size;
  }
  return large;
};

export const describeLargePdfs = (
  [first, ...others]: readonly Pick<ImageAttachment, 'name'>[],
  provider: modelProviderType | undefined
) =>
  first && provider
    ? `${first.name}${others.length ? ` and ${others.length} more are` : ' is'} too large for ${modelProviderLabels[provider]}. Attach fewer pages.`
    : undefined;

/** Says before sending which models see the pages of the PDFs, when Python opens them for the others. */
export const describePdfPages = (
  files: readonly (FileSize & Pick<ImageAttachment, 'name'>)[],
  {
    count,
    seeing,
    provider,
  }: {
    count: number;
    /** Those that read PDFs themselves. */
    seeing: number;
    /** The chat's, which may not take one this large. */
    provider?: modelProviderType;
  }
) => {
  const pdfs = files.filter(isPdf);
  if (!pdfs.length) return undefined;
  if (!seeing) {
    return `${count === 1 ? 'This model' : 'These models'} can't see PDF pages. Python reads their text, but not scans, pictures or charts.`;
  }
  if (seeing < count) {
    const [whose, its] = pdfs.length === 1 ? ["PDF's", 'its'] : ["PDFs'", 'their'];
    return `${seeing} of these ${count} models ${seeing === 1 ? 'sees' : 'see'} the ${whose} pages. The ${count - seeing === 1 ? 'other gets' : 'others get'} only ${its} text, through Python.`;
  }
  const [first, ...others] = getLargePdfs(files, provider);
  if (!first || !provider) return undefined;
  const [what, its] = others.length
    ? [`${first.name} and ${others.length} more are`, 'their']
    : [`${first.name} is`, 'its'];
  return `${what} too large for ${modelProviderLabels[provider]} to see ${its} pages. Python reads ${its} text, but not scans, pictures or charts.`;
};
