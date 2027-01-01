import { useUser } from '@clerk/react-router';
import { type ClassValue, clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// A background passed to a glass surface (`app.css`) makes it solid.
const twMerge = extendTailwindMerge<'glass' | 'glass-card'>({
  extend: {
    classGroups: { glass: ['glass-panel', 'glass-window'], 'glass-card': ['glass-card'] },
    conflictingClassGroups: {
      'bg-color': ['glass', 'glass-card'],
      // It brings its own, in place of those of `ui/card.tsx`.
      'glass-card': ['bg-color', 'shadow'],
    },
  },
});

// shadcn/ui utility
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Phones and tablets. A laptop with a touch screen is mostly used with its pointer. */
export const isTouchDevice = () => window.matchMedia('(pointer: coarse)').matches;

export const MAX_IMAGE_ATTACHMENTS = 4;
// Keep this aligned with the serverless limit. Data URLs are base64 encoded,
// so the final JSON request is larger than the original files.
export const MAX_HOSTED_FILE_BYTES = 2 * 1024 * 1024;

export const PDF_MEDIA_TYPE = 'application/pdf';
export const XLSX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const PARQUET_MEDIA_TYPE = 'application/vnd.apache.parquet';
export const DOCX_MEDIA_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const PPTX_MEDIA_TYPE =
  'application/vnd.openxmlformats-officedocument.presentationml.presentation';

/**
 * Media types a message can carry, matching `chatRequestSchema` and video `inputReferences`, except
 * that Office files always reach a model as text.
 */
export const ATTACHMENT_TYPES = {
  image: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
  video: ['video/mp4', 'video/webm'],
  document: [
    PDF_MEDIA_TYPE,
    DOCX_MEDIA_TYPE,
    PPTX_MEDIA_TYPE,
    'text/plain',
    'text/markdown',
    'text/csv',
    'application/json',
    XLSX_MEDIA_TYPE,
    PARQUET_MEDIA_TYPE,
  ],
} as const;

export type AttachmentKind = keyof typeof ATTACHMENT_TYPES;

export const getAttachmentKind = (mediaType: string) =>
  (Object.keys(ATTACHMENT_TYPES) as AttachmentKind[]).find((kind) =>
    (ATTACHMENT_TYPES[kind] as readonly string[]).includes(mediaType)
  );

/**
 * Whether an attachment may be drawn on the page. SVG is left out: Python or an imported chat can
 * supply one, and a tiny file can expand until the tab freezes. Its address names its type too.
 */
export const isDrawableImage = ({ mediaType, dataUrl }: { mediaType: string; dataUrl: string }) =>
  getAttachmentKind(mediaType.replace(/^image\/jpg$/i, 'image/jpeg').toLowerCase()) === 'image' &&
  (!/^data:/i.test(dataUrl) || /^data:image\/(png|jpe?g|gif|webp)[;,]/i.test(dataUrl));

/** What Windows calls a CSV file once Excel is installed. Real .xls files share it. */
export const EXCEL_MEDIA_TYPE = 'application/vnd.ms-excel';

/** Types that browsers and systems get wrong or don't know. */
const typesByExtension: Record<string, string> = {
  csv: 'text/csv',
  docx: DOCX_MEDIA_TYPE,
  md: 'text/markdown',
  parquet: PARQUET_MEDIA_TYPE,
  pptx: PPTX_MEDIA_TYPE,
  xlsx: XLSX_MEDIA_TYPE,
};

export const getFileMediaType = ({ name, type }: Pick<File, 'name' | 'type'>) => {
  const extension = /\.(\w+)$/.exec(name)?.[1].toLowerCase() ?? '';
  return typesByExtension[extension] ?? (type || (extension === 'json' ? 'application/json' : ''));
};

export const readFileAsDataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error('File could not be read.'));
    reader.readAsDataURL(file);
  });

export const isClient = typeof window !== 'undefined';

/**
 * The tag voices and the microphone need for a language: with the region the person's browser is
 * set to, or else the language's usual one.
 */
export const getLanguageTag = (code: string, browserTags = navigator.languages) => {
  const wanted = new Intl.Locale(code).maximize();
  const own = browserTags.flatMap((tag) => {
    try {
      // Latin America, whose voices name a country.
      const locale = new Intl.Locale(tag.replace(/-419$/, '-MX'));
      // Some, as en-001, name a part of the world.
      if (!/^[A-Z]{2}$/.test(locale.region ?? '')) return [];
      const { language, script, region } = locale.maximize();
      // zh-Hans-HK is no use without its script: zh-HK would mean the other one.
      const isWanted = new Intl.Locale(`${language}-${region}`).maximize().script === wanted.script;
      return language === wanted.language && script === wanted.script && isWanted ? [region] : [];
    } catch {
      return [];
    }
  });
  return `${wanted.language}-${own[0] ?? wanted.region}`;
};

export const getName = (user: ReturnType<typeof useUser>['user']) => {
  // Signed-out visitors see their own messages labelled as theirs, not as a generic account.
  if (!user) return 'You';

  return (
    user.fullName ||
    user.firstName ||
    // An account that stands in for sign-in has none.
    user.emailAddresses[0]?.emailAddress.split('@')[0] ||
    'You'
  );
};

/** Saves a blob as a file through a temporary link. */
export const downloadBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Safari can still be copying a large file well after the click.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
