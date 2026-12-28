import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { atom, useAtom, useSetAtom } from 'jotai';
import { ErrorBoundary } from 'react-error-boundary';
import type { ImageAttachment } from 'utils';

import FileSheet from '@/components/FileSheet';
import AttachmentViewer from '@/components/Message/AttachmentViewer';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/utils';
import { cleanText } from '@/utils/data-check/values';
import { isTextFile } from '@/utils/python/chat-files';
import type { SearchSnippet } from '@/utils/thread-search';
import FileViews, { useFileViews } from './FileViews';
import type { PdfReading } from './PdfPreview';

const FileText = lazy(() => import('./FileText'));
const PdfPreview = lazy(() => import('./PdfPreview'));

interface OpenFile {
  attachment: ImageAttachment;
  view: 'picture' | 'text' | 'pdf';
  /** The card it was opened from. */
  card: string;
  button: HTMLElement;
  /** Words to open the text at. */
  find?: SearchSnippet;
  /** Page to open a PDF at, from 1. */
  page?: number;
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
      at?: Pick<OpenFile, 'find' | 'page'>
    ) => setFile({ attachment, view, card, button, ...at }),
    [card, setFile]
  );
};

const DocumentViewer = ({ file, onClose }: { file?: OpenFile; onClose: () => void }) => {
  // Keeps the content in place while it animates out.
  const [last, setLast] = useState(file);
  if (file && file !== last) setLast(file);
  const shown = file ?? last;
  const box = useRef<HTMLDivElement>(null);
  const isPdf = shown?.view === 'pdf';
  const reading = useMemo<PdfReading>(
    () => ({ place: { page: (shown?.page ?? 1) - 1, part: 0 }, zoomAt: 0 }),
    [shown]
  );

  const attachment = shown?.attachment;
  const name = cleanText(attachment?.name ?? '', 200);
  const views = useFileViews(attachment, [
    isPdf
      ? { label: 'Preview', description: 'The pages as they look.' }
      : {
          label: 'Text',
          description:
            attachment && isTextFile(attachment)
              ? 'The plain text in this file.'
              : 'Text only. Download the file to see its layout.',
        },
  ]);
  return (
    <FileSheet
      open={Boolean(file)}
      onClose={onClose}
      title={name}
      description={views.description}
      onOpenAutoFocus={(event) => {
        // The file, so it can be scrolled with the keyboard at once.
        event.preventDefault();
        box.current?.focus({ preventScroll: true });
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        setLast(undefined);
        shown?.button.focus({ preventScroll: true });
      }}>
      {attachment && (
        <FileViews key={attachment.id} attachment={attachment} state={views}>
          {() => (
            <div
              ref={box}
              {...(isPdf
                ? { tabIndex: -1 }
                : { tabIndex: 0, role: 'region', 'aria-label': `Text of ${name}` })}
              className={cn(
                'flex min-h-0 min-w-0 flex-1 flex-col focus-visible:outline-none',
                !isPdf &&
                  'overflow-x-hidden overflow-y-auto overscroll-contain rounded-b-2xl p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] select-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:p-5'
              )}>
              <ErrorBoundary
                fallback={
                  <p className="p-5 text-sm text-muted-foreground">
                    The file couldn&apos;t be shown. Reload the page and try again.
                  </p>
                }>
                <Suspense fallback={<Spinner className="m-auto size-4 text-muted-foreground" />}>
                  {isPdf ? (
                    <PdfPreview
                      key={attachment.id}
                      attachment={attachment}
                      name={name}
                      reading={reading}
                    />
                  ) : (
                    <FileText key={attachment.id} attachment={attachment} find={shown.find} />
                  )}
                </Suspense>
              </ErrorBoundary>
            </div>
          )}
        </FileViews>
      )}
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
      <DocumentViewer file={file?.view === 'picture' ? undefined : file} onClose={close} />
    </>
  );
};

export default FileViewer;
