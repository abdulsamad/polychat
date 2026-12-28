import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import type { ImageAttachment } from 'utils';

import FileSheet from '@/components/FileSheet';
import FileViews, { useFileViews, type FileView } from '@/components/FileViewer/FileViews';
import type { SheetReading } from '@/components/FileViewer/SheetView';
import { Spinner } from '@/components/ui/spinner';
import { waitForDataCheck } from '@/utils/data-check';
import { cleanText } from '@/utils/data-check/values';
import { isCsv, isSpreadsheet } from '@/utils/python/chat-files';
import { DATA_FILE_ATTRIBUTE } from './DataFileButton';

const DataCheckReport = lazy(() => import('./DataCheckReport'));
const SheetView = lazy(() => import('@/components/FileViewer/SheetView'));

const CHECK: FileView = {
  label: 'Check',
  description: "This check runs in your browser. It sends nothing and doesn't change your file.",
};
const SHEET: FileView = { label: 'Sheet', description: 'Close to how Excel shows it.' };
const CSV_SHEET: FileView = { ...SHEET, description: 'Every cell as the file has it.' };

/** The file whose check is open, until it leaves the chat or the composer it is in. */
export const useCheckedFile = (isThere: (file: ImageAttachment) => boolean) => {
  const [file, setFile] = useState<ImageAttachment>();
  const isGone = Boolean(file && !isThere(file));
  useEffect(() => {
    if (isGone) setFile(undefined);
  }, [isGone]);
  return [isGone ? undefined : file, setFile] as const;
};

interface DataCheckProps {
  /** The file to look at; none keeps it closed. */
  attachment?: ImageAttachment;
  onClose: () => void;
  /** Puts a question in the composer. Without it, there is nothing to ask with. */
  onAsk?: (text: string) => void;
  /** Whether Run made the file, so it is only on the page. */
  isFromRun?: boolean;
}

/** What is in a data file and what looks odd in it: a dialog, or a sheet on phones. */
const DataCheck = ({ attachment, onClose, onAsk, isFromRun }: DataCheckProps) => {
  const [table, setTable] = useState<number>();
  // The same one, but for hidden sheets, which only the check lists.
  const [sheetAt, setSheetAt] = useState<number>();
  const pick = (at: number, isHidden = false) => {
    setTable(at);
    if (!isHidden) setSheetAt(at);
  };
  const question = useRef<string | undefined>(undefined);
  // Keeps the content in place while it animates out.
  const [last, setLast] = useState(attachment);
  if (attachment && attachment !== last) setLast(attachment);
  const shown = attachment ?? last;

  const sheetView = shown && (isSpreadsheet(shown) ? SHEET : isCsv(shown) ? CSV_SHEET : undefined);
  const views = useFileViews(shown, sheetView ? [sheetView, CHECK] : [CHECK]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Anew for each opening.
  const reading = useMemo(() => ({ places: new Map() }) as SheetReading, [shown]);
  const isChecking = views.wasOpened(CHECK.label);
  useEffect(() => {
    if (attachment && isChecking) return waitForDataCheck({ attachment, table }, true);
  }, [attachment, isChecking, table]);

  // Never changes, so the report isn't drawn again with every word of a reply behind it.
  const latest = useRef(onClose);
  latest.current = onClose;
  const ask = useCallback((text: string) => {
    question.current = text;
    latest.current();
  }, []);
  // Unmounted by a change of chat, where the question doesn't belong.
  useEffect(
    () => () => {
      question.current = undefined;
    },
    []
  );

  const onCloseAutoFocus = (event: Event) => {
    event.preventDefault();
    setTable(undefined);
    setSheetAt(undefined);
    const text = question.current;
    const id = shown?.id;
    question.current = undefined;
    setLast(undefined);
    // The composer takes focus with the question, once the dialog no longer holds it.
    if (text) return onAsk?.(text);
    if (!id) return;
    document
      .querySelector<HTMLElement>(`[${DATA_FILE_ATTRIBUTE}="${CSS.escape(id)}"]`)
      ?.focus({ preventScroll: true });
  };

  return (
    <FileSheet
      open={Boolean(attachment)}
      onClose={onClose}
      title={cleanText(shown?.name ?? '', 200)}
      description={views.description}
      isWide={Boolean(sheetView)}
      onCloseAutoFocus={onCloseAutoFocus}>
      {shown && (
        <FileViews key={shown.id} attachment={shown} state={views}>
          {(label) => (
            <ErrorBoundary
              fallback={
                <p className="p-5 text-sm text-muted-foreground">
                  {label === SHEET.label
                    ? "The sheet couldn't be shown. Reload the page and try again."
                    : "The check couldn't start. Reload the page and try again."}
                </p>
              }>
              <Suspense
                fallback={
                  <div className="flex flex-1 items-center justify-center">
                    <Spinner className="size-4 text-muted-foreground" />
                  </div>
                }>
                {label === SHEET.label ? (
                  <SheetView
                    key={shown.id}
                    attachment={shown}
                    reading={reading}
                    picked={sheetAt}
                    onPick={pick}
                  />
                ) : (
                  <DataCheckReport
                    key={shown.id}
                    attachment={shown}
                    table={table}
                    onTableChange={pick}
                    onAsk={onAsk && ask}
                    isFromRun={isFromRun}
                  />
                )}
              </Suspense>
            </ErrorBoundary>
          )}
        </FileViews>
      )}
    </FileSheet>
  );
};

export default DataCheck;

interface ChatDataCheck {
  open: (file: ImageAttachment) => void;
  openFromRun: (file: ImageAttachment) => void;
  closeAny: (files: readonly ImageAttachment[]) => void;
}

const ChatDataCheckContext = createContext<ChatDataCheck | undefined>(undefined);

/** Opens the check of a file in the open chat. */
export const useOpenDataCheck = () => useContext(ChatDataCheckContext)?.open;

/** Opens the check of a file that Run made. No message has it, so the check closes with its card. */
export const useOpenRunDataCheck = (files?: readonly ImageAttachment[]) => {
  const check = useContext(ChatDataCheckContext);
  useEffect(() => files && (() => check?.closeAny(files)), [check, files]);
  return check?.openFromRun;
};

interface DataCheckProviderProps extends Pick<DataCheckProps, 'onAsk'> {
  chatId?: string;
  isInChat: (file: ImageAttachment) => boolean;
  children: ReactNode;
}

/** One check for all files in the chat. The opener never changes, so messages don't render again. */
export const DataCheckProvider = ({
  chatId,
  isInChat,
  onAsk,
  children,
}: DataCheckProviderProps) => {
  const [isFromRun, setIsFromRun] = useState(false);
  const [attachment, setAttachment] = useCheckedFile((file) => isFromRun || isInChat(file));
  // A fork has the same files, but its composer is another one.
  useEffect(() => setAttachment(undefined), [chatId, setAttachment]);
  const check = useMemo<ChatDataCheck>(() => {
    const openAs = (fromRun: boolean) => (file: ImageAttachment) => {
      setIsFromRun(fromRun);
      setAttachment(file);
    };
    return {
      open: openAs(false),
      openFromRun: openAs(true),
      closeAny: (files) =>
        setAttachment((open) => (open && files.includes(open) ? undefined : open)),
    };
  }, [setAttachment]);
  return (
    <ChatDataCheckContext value={check}>
      {children}
      <DataCheck
        key={chatId}
        attachment={attachment}
        onClose={() => setAttachment(undefined)}
        // The model has no file that Run made, so it couldn't answer.
        onAsk={isFromRun ? undefined : onAsk}
        isFromRun={isFromRun}
      />
    </ChatDataCheckContext>
  );
};
