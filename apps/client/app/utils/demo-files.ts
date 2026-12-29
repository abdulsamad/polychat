import { hashFile } from '@/utils/file-ids';

/**
 * The files of the example chats, by their SHA-256. Messages point to them as to any file kept apart
 * (`stored-files.ts`), but they stay on this site and are fetched when first opened, so a first visit
 * doesn't download or store them. Never remove one: people may still have an example that uses it.
 */
export const demoFiles: Readonly<Record<string, string>> = {
  e4a31412f2a04348da6465ae5cd44c01b626744703a942aca700694350b26bdb: '/demo/bike-shop-sales.csv',
  '65a9ad87b1b16dd62683a8c3a68d35195545499ddc86e50a27c42ca5c4d55fdb': '/demo/rental-contract.docx',
  ea9088e44f5941b2d9007eb3ae1c3b6bcecffc370458b6446d838aa58740252b: '/demo/my-spending.csv',
  '261c179cdab1860318e3d113eb7dcd18346404150ce4f0d505bab6838b587325': '/demo/staff-survey.xlsx',
  '0047c69eaf8ba8740afd84be12a37b39c96e10c8cd6f71681a01b1738662fb60': '/demo/museum-visitors.csv',
  f029f5dcb065eb4da7ad5f608d0f17c339bb79502070f58e4cd303a80d29ba1e:
    '/demo/staff-survey-summary.pdf',
  '3eca1b587f31f9489f40886560b5d32a1438141f30a9e5ec9cf296216aa0480f': '/demo/customer-list.csv',
  '6132c2554b91ad30fa9c7687365a3cd081b9e7d2dd8f7eef56f5f1982b381d96': '/demo/customers-clean.xlsx',
};

export const isDemoFile = (fileId: string | undefined): fileId is string =>
  fileId !== undefined && Object.hasOwn(demoFiles, fileId);

/** An example's file is on this site, so one that can't be had now is not lost: trying again may help. */
export const DEMO_FILE_PROBLEM = {
  title: "The example's file couldn't be loaded",
  detail: 'Check your connection and try again.',
};

export class DemoFileError extends Error {
  constructor(cause?: unknown) {
    super(`${DEMO_FILE_PROBLEM.title}. ${DEMO_FILE_PROBLEM.detail}`, { cause });
  }
}

/** Null for a file that isn't an example's. Throws a `DemoFileError` when it can't be had now. */
export const fetchDemoFile = async (fileId: string) => {
  if (!isDemoFile(fileId)) return null;
  let blob: Blob;
  try {
    // Checked with the site each time, or a wrong answer the browser kept would fail every try.
    blob = await (await fetch(demoFiles[fileId], { cache: 'no-cache' })).blob();
  } catch (error) {
    throw new DemoFileError(error);
  }
  // The site answers a missing file with a page.
  if ((await hashFile(blob)) !== fileId) throw new DemoFileError();
  return blob;
};

/**
 * The example's clip is a file of this site: it plays without a key and never expires.
 */
export const isHostedClip = (url: string) => url.startsWith('/demo/');
