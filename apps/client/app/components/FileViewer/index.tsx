import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { atom, useAtom, useSetAtom } from 'jotai';
import { ErrorBoundary } from 'react-error-boundary';
import type { ImageAttachment } from 'utils';

import FileSheet from '@/components/FileSheet';
import AttachmentViewer from '@/components/Message/AttachmentViewer';
import { Spinner } from '@/components/ui/spinner';
import { cleanText } from '@/utils/data-check/values';
import { isTextFile } from '@/utils/python/chat-files';
import type { SearchSnippet } from '@/utils/thread-search';

const FileText = lazy(() => import('./FileText'));

interface OpenFile {
  attachment: ImageAttachment;
  view: 'picture' | 'text';
  /** The card it was opened from. */
  card: string;
  button: HTMLElement;
  /** Words to open the text at. */
  find?: SearchSnippet;
}

const openFileAtom = atom<OpenFile | undefined>(undefined);

/** Opens a file from its card. It closes with the card, as when its message or chat goes. */
export const useOpenFile = () => {
  const card = useId();
  const setFile = useSetAtom(openFileAtom);
  useEffect(
    () => () => setFile((file) => (file?.card === card ? undefined : file)),
    [card, setFile]
  );
  return useCallback(
    (
      attachment: ImageAttachment,
      view: OpenFile['view'],
      button: HTMLElement,
      find?: SearchSnippet
    ) => setFile({ attachment, view, card, button, find }),
    [card, setFile]
  );
};

const TextViewer = ({ file, onClose }: { file?: OpenFile; onClose: () => void }) => {
  // Keeps the content in place while it animates out.
  const [last, setLast] = useState(file);
  if (file && file !== last) setLast(file);
  const shown = file ?? last;
  const region = useRef<HTMLDivElement>(null);

  const attachment = shown?.attachment;
  const name = cleanText(attachment?.name ?? '', 200);
  return (
    <FileSheet
      open={Boolean(file)}
      onClose={onClose}
      title={name}
      description={
        attachment && isTextFile(attachment)
          ? 'The plain text in this file.'
          : 'Text only. Download the file to see its layout.'
      }
      onOpenAutoFocus={(event) => {
        // The text, so it can be scrolled with the keyboard at once.
        event.preventDefault();
        region.current?.focus({ preventScroll: true });
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        setLast(undefined);
        shown?.button.focus({ preventScroll: true });
      }}>
      <div
        ref={region}
        tabIndex={0}
        role="region"
        aria-label={`Text of ${name}`}
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain rounded-b-2xl p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] select-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:p-5">
        <ErrorBoundary
          fallback={
            <p className="text-sm text-muted-foreground">
              The file couldn&apos;t be shown. Reload the page and try again.
            </p>
          }>
          <Suspense fallback={<Spinner className="m-auto size-4 text-muted-foreground" />}>
            {attachment && (
              <FileText key={attachment.id} attachment={attachment} find={shown.find} />
            )}
          </Suspense>
        </ErrorBoundary>
      </div>
    </FileSheet>
  );
};

/** What files open in from their cards, wherever those are: one for the whole app. */
const FileViewer = () => {
  const [file, setFile] = useAtom(openFileAtom);
  const close = () => setFile(undefined);
  return (
    <>
      <AttachmentViewer
        canEdit
        attachment={file?.view === 'picture' ? file.attachment : undefined}
        onClose={close}
      />
      <TextViewer file={file?.view === 'text' ? file : undefined} onClose={close} />
    </>
  );
};

export default FileViewer;
