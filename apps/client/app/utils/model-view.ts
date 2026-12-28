/*
 * What a model gets of an attached file. It is made by the functions that write the request, so it
 * is what is sent: never describe a file here in words of its own.
 */
import { modelProviderLabels, type ImageAttachment } from 'utils';

import type { ChatReader } from '@/store';
import { MAX_HOSTED_FILE_BYTES, readFileAsDataUrl } from '@/utils';
import { MAX_SENT_PICTURES, readDocumentPictures } from './document-pictures';
import { canModelReadFiles } from './message-actions';
import { describeLargePdfs, getLargePdfs } from './pdf';
import {
  describeDataFile,
  describePdf,
  getBytesToRead,
  getSentChars,
  isDocument,
  isOfficeFile,
  isPdf,
  isSentAsText,
  isWholeWithin,
  MAX_FULL_TEXT_CHARS,
  readContent,
  sendOfficeFilesAsText,
} from './python/chat-files';
import { getUploadBytes } from './read-attachments';
import { isPointer, readStoredFile, withFile } from './stored-files';

export interface ModelView {
  /** Says for the person how the file goes. */
  line: string;
  /** Word for word what is sent, or what is in a file that is sent as it is. */
  text?: string;
  /** Whether the model gets more than `text` has. */
  isTextCut?: boolean;
}

interface Reader extends ChatReader {
  /** What Python knows the file by, when it runs. */
  pythonName?: string;
  /** Whether the provider refused this file's pages or pictures, which only follow-ups remember. */
  wasRefused?: boolean;
  /** Whether a PDF needs a password. */
  isLocked?: boolean;
}

const readForFreeModel = async (file: ImageAttachment): Promise<ModelView> => {
  const sent = await sendOfficeFilesAsText([
    { role: 'user', content: '', imageAttachments: [file] },
  ]);
  const text = sent?.[0]?.content;
  if (!text) return { line: "This model can't take this file." };
  const isWhole =
    (await isWholeWithin(file, MAX_FULL_TEXT_CHARS)) &&
    text === (await describeDataFile(file, undefined, MAX_FULL_TEXT_CHARS));
  const part = isDocument(file) ? 'the start of its text' : 'its first rows';
  return {
    line: `This model gets ${isWhole ? 'this text' : `only ${part}`}. It can get less in a long message, or beside other files.`,
    text,
  };
};

const describeRefusal = ({ model, wasRefused }: Reader, what: string) =>
  wasRefused
    ? ` ${modelProviderLabels[model.provider]} refused its ${what} before, so later messages leave them out. Attach the file again to try again.`
    : '';

const readPdf = (file: ImageAttachment, reader: Reader): ModelView => {
  const { model, pythonName, isLocked } = reader;
  const isLarge = getLargePdfs([file], model.provider).length > 0;
  const isSent = Boolean(model.supportsFiles) && !isLarge;
  const text = pythonName || !isSent ? describePdf(file, pythonName, isSent) : undefined;
  if (isLocked) {
    return {
      line: `This PDF is locked with a password, so the model${pythonName ? ' and Python' : ''} probably can't read it. Attach a copy without the password.`,
      text,
    };
  }
  if (isSent) {
    const rest = pythonName ? ' Python can open the file too.' : '';
    return {
      line: `This model gets the pages themselves, as in Preview.${rest}${describeRefusal(reader, 'pages')}`,
      text,
    };
  }
  const why = isLarge
    ? `This file is too large for ${modelProviderLabels[model.provider]}, so the model can't see its pages.`
    : "This model can't see the pages.";
  return {
    line: `${why} Python can read their text, but not scans, pictures or charts.`,
    text,
  };
};

const readAsText = async (file: ImageAttachment, reader: Reader): Promise<ModelView> => {
  const { model, pythonName } = reader;
  const limit = getSentChars(file, Boolean(pythonName));
  const [seen] =
    (isDocument(file) && model.supportsVision
      ? await readDocumentPictures([{ file, maxChars: limit }], { room: MAX_SENT_PICTURES })
      : undefined) ?? [];
  const [text, isWhole] = await Promise.all([
    describeDataFile(file, pythonName, undefined, seen),
    isWholeWithin(file, limit),
  ]);
  const pictures = seen?.sent
    ? `, and ${seen.sent === 1 ? '1 picture' : `${seen.sent} pictures`} from the file`
    : '';
  const what = isWhole ? 'this text' : 'only the start of the file';
  const rest = !pythonName
    ? ''
    : isWhole
      ? ' Python can open the file too.'
      : ' Python can open the whole file.';
  const refusal = seen?.sent ? describeRefusal(reader, 'pictures') : '';
  return { line: `This model gets ${what}${pictures}.${rest}${refusal}`, text };
};

/**
 * The file with as much of it as the view reads, since one can have 100 MB. One this browser no
 * longer has gives nothing.
 */
export const loadForModelView = async (file: ImageAttachment) => {
  if (!isPointer(file)) return file;
  if (isOfficeFile(file)) {
    const loaded = await withFile(file);
    return isPointer(loaded) ? undefined : loaded;
  }
  const blob = await readStoredFile(file);
  if (!blob) return undefined;
  // Nothing of a PDF is shown but its name and size.
  if (isPdf(file)) return file;
  const start = blob.slice(0, getBytesToRead(MAX_FULL_TEXT_CHARS), file.mediaType);
  return { ...file, dataUrl: await readFileAsDataUrl(start) };
};

/** Load the file first (`loadForModelView`). */
export const getModelView = async (file: ImageAttachment, reader: Reader): Promise<ModelView> => {
  const { model, isFree, pythonName } = reader;
  if (!canModelReadFiles(model, [file], Boolean(pythonName))) {
    const large = getLargePdfs([file], model.supportsFiles ? model.provider : undefined);
    return { line: describeLargePdfs(large, model.provider) ?? "This model can't take this file." };
  }
  if (isFree && getUploadBytes(file) > MAX_HOSTED_FILE_BYTES) {
    return {
      line: "Free models take up to 2 MB of files in a message, so this one can't be sent.",
    };
  }
  if (isFree && isOfficeFile(file)) return readForFreeModel(file);
  if (isPdf(file)) return readPdf(file, isFree ? { ...reader, wasRefused: false } : reader);
  if (!isFree && isSentAsText(file, { provider: model.provider, hasPython: Boolean(pythonName) })) {
    return readAsText(file, reader);
  }
  const { text, isWhole } = await readContent(file, MAX_FULL_TEXT_CHARS);
  return {
    line: 'This model gets the file as it is, with this in it.',
    text,
    isTextCut: !isWhole,
  };
};
