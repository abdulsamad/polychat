import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import type { ImageAttachment } from 'utils';
import { XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { Spinner } from '@/components/ui/spinner';
import { useIsMobile } from '@/hooks/use-mobile';
import { waitForDataCheck } from '@/utils/data-check';
import { cleanText } from '@/utils/data-check/values';
import { DATA_FILE_ATTRIBUTE } from './DataFileButton';

const DataCheckReport = lazy(() => import('./DataCheckReport'));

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
}

/** What is in a data file and what looks odd in it: a dialog, or a sheet on phones. */
const DataCheck = ({ attachment, onClose, onAsk }: DataCheckProps) => {
  const isMobile = useIsMobile();
  const [table, setTable] = useState<number>();
  const question = useRef<string | undefined>(undefined);
  // Keeps the content in place while it animates out.
  const [last, setLast] = useState(attachment);
  if (attachment && attachment !== last) setLast(attachment);
  const shown = attachment ?? last;

  useEffect(() => {
    if (attachment) return waitForDataCheck({ attachment, table }, true);
  }, [attachment, table]);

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

  if (!shown) return null;
  const title = cleanText(shown.name, 200);
  const description =
    "This check runs in your browser. It sends nothing and doesn't change your file.";
  const report = (
    <ErrorBoundary
      fallback={
        <p className="p-5 text-sm text-muted-foreground">
          The check couldn&apos;t start. Reload the page and try again.
        </p>
      }>
      <Suspense
        fallback={
          <div className="flex flex-1 items-center justify-center">
            <Spinner className="size-4 text-muted-foreground" />
          </div>
        }>
        <DataCheckReport
          key={shown.id}
          attachment={shown}
          table={table}
          onTableChange={setTable}
          onAsk={onAsk && ask}
        />
      </Suspense>
    </ErrorBoundary>
  );
  const change = (open: boolean) => {
    if (!open) onClose();
  };

  if (isMobile) {
    return (
      // Without autoFocus, focus stays on the chip behind the sheet.
      <Drawer open={Boolean(attachment)} onOpenChange={change} autoFocus>
        <DrawerContent className="h-[92dvh]" onCloseAutoFocus={onCloseAutoFocus}>
          <DrawerHeader className="relative border-b pr-14 text-left">
            <DrawerTitle className="leading-snug [overflow-wrap:anywhere]">{title}</DrawerTitle>
            <DrawerDescription>{description}</DrawerDescription>
            <DrawerClose asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close"
                className="absolute top-1 right-1 size-11">
                <XIcon />
              </Button>
            </DrawerClose>
          </DrawerHeader>
          {report}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={Boolean(attachment)} onOpenChange={change}>
      <DialogContent
        className="flex h-[min(85dvh,52rem)] max-w-3xl flex-col gap-0 overflow-hidden rounded-2xl p-0"
        onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader className="border-b py-4 pr-12 pl-5">
          <DialogTitle className="leading-snug [overflow-wrap:anywhere]">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {report}
      </DialogContent>
    </Dialog>
  );
};

export default DataCheck;

const OpenDataCheckContext = createContext<((attachment: ImageAttachment) => void) | undefined>(
  undefined
);

/** Opens the check of a file in the open chat. */
export const useOpenDataCheck = () => useContext(OpenDataCheckContext);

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
  const [attachment, setAttachment] = useCheckedFile(isInChat);
  // A fork has the same files, but its composer is another one.
  useEffect(() => setAttachment(undefined), [chatId, setAttachment]);
  return (
    <OpenDataCheckContext value={setAttachment}>
      {children}
      <DataCheck
        key={chatId}
        attachment={attachment}
        onClose={() => setAttachment(undefined)}
        onAsk={onAsk}
      />
    </OpenDataCheckContext>
  );
};
