import type { ImageAttachment } from 'utils';

import type { IImageMessage, IMessage } from '@/store';
import type { Project } from '@/utils/projects';
import { isDemoFile } from '@/utils/demo-files';
import { isDataFile, isDocument, isPdf, isTextFile } from '@/utils/python/chat-files';

export type FileKind = 'picture' | 'video' | 'pdf' | 'document' | 'data' | 'text' | 'other';

/** One file in one place that shows it. */
export interface FileUse {
  account: string;
  /** What shows it: `chat:<id>`, `compare:<run id>` or `project:<id>`. */
  owner: string;
  /** Where in it: the id of a message, of a run's column or of a project's file. */
  item: string;
  /** Where in that: `image:<n>` or `file:<n>` for attachments, `picture`, `video` or `file`. */
  slot: string;
  /** Unset for a file kept in its message. */
  fileId?: string;
  /** The provider's job that made a video. */
  jobId?: string;
  kind: FileKind;
  name: string;
  mediaType: string;
  size: number;
  /** When its message or project was made. */
  createdAt: number;
  origin: 'attached' | 'made';
}

export const chatOwner = (chatId: string) => `chat:${chatId}`;
export const runOwner = (runId: string) => `compare:${runId}`;
export const projectOwner = (projectId: string) => `project:${projectId}`;

const getKind = (mediaType: string): FileKind => {
  const file = { mediaType } as ImageAttachment;
  if (mediaType.startsWith('image/')) return 'picture';
  if (mediaType.startsWith('video/')) return 'video';
  if (isPdf(file)) return 'pdf';
  if (isDocument(file)) return 'document';
  if (isDataFile(file)) return 'data';
  return isTextFile(file) ? 'text' : 'other';
};

/** An example's files are on this site, never stored here. */
const isExample = (address: string, fileId?: string) =>
  address ? address.startsWith('/') : isDemoFile(fileId);

/**
 * Every file that a message shows. Left out: files of the examples, and pictures found on the web,
 * which are links to other sites.
 */
export const toFileUses = (account: string, chatId: string, message: IMessage): FileUse[] => {
  const { id, role, metadata, imageAttachments = [], fileAttachments = [] } = message;
  const base = {
    account,
    owner: chatOwner(chatId),
    item: id,
    createdAt: metadata?.timestamp ?? 0,
    origin: role === 'user' ? ('attached' as const) : ('made' as const),
  };
  const attachments = [
    ...imageAttachments.map((file, index) => ({ file, slot: `image:${index}` })),
    ...fileAttachments.map((file, index) => ({ file, slot: `file:${index}` })),
  ];
  const uses = attachments.flatMap(({ file, slot }): FileUse[] => {
    const { dataUrl, fileId, name, mediaType, size } = file;
    if (isExample(dataUrl, fileId)) return [];
    const kind = getKind(mediaType);
    return [{ ...base, slot, ...(fileId && { fileId }), kind, name, mediaType, size }];
  });
  if (message.type === 'image_url') {
    const { url, fileId, mediaType = 'image/png', bytes = 0 } = message.image_url;
    if (!isExample(url, fileId) && (url || fileId)) {
      uses.push({
        ...base,
        slot: 'picture',
        ...(fileId && { fileId }),
        kind: 'picture',
        name: 'Generated picture',
        mediaType,
        size: bytes,
      });
    }
  }
  if (message.type === 'video_url') {
    const { url, jobId, mediaType, size } = message.video_url;
    if (jobId || (url && !isExample(url))) {
      uses.push({
        ...base,
        slot: 'video',
        ...(jobId && { jobId }),
        kind: 'video',
        name: 'Generated video',
        mediaType,
        size,
      });
    }
  }
  return uses;
};

export interface RunWithPictures {
  id: string;
  timestamp: number;
  columns: readonly { id: string; image?: IImageMessage['image_url'] }[];
}

/** The pictures a Compare run keeps apart. */
export const toRunUses = (
  account: string,
  { id: runId, timestamp, columns }: RunWithPictures
): FileUse[] =>
  columns.flatMap(({ id, image }): FileUse[] =>
    image?.fileId
      ? [
          {
            account,
            owner: runOwner(runId),
            item: id,
            slot: 'picture',
            fileId: image.fileId,
            kind: 'picture',
            name: 'Generated picture',
            mediaType: image.mediaType ?? 'image/png',
            size: image.bytes ?? 0,
            createdAt: timestamp,
            origin: 'made',
          },
        ]
      : []
  );

export const toProjectUses = (
  account: string,
  { id: projectId, createdAt, files = [] }: Pick<Project, 'id' | 'createdAt' | 'files'>
): FileUse[] =>
  files.map(({ id, fileId, name, mediaType, size }) => ({
    account,
    owner: projectOwner(projectId),
    item: id,
    slot: 'file',
    ...(fileId && { fileId }),
    kind: getKind(mediaType),
    name,
    mediaType,
    size,
    createdAt,
    origin: 'attached',
  }));
