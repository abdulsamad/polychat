import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAtom, useAtomValue, useStore } from 'jotai';
import { ArrowLeftIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { editorAtom } from '@/store';
import {
  savedReportsAtom,
  savedReportsViewAtom,
  type SavedReportsView,
} from '@/store/saved-reports';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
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
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { useIsMobile } from '@/hooks/use-mobile';
import { useReturnFocus } from '@/hooks/useReturnFocus';
import { cn } from '@/utils';
import { OWN_ESCAPE_ATTRIBUTE } from '@/utils/back-dismiss';
import { appendToDraft, textToEditorHtml } from '@/utils/editor-html';
import RunReport from './RunReport';
import SaveReport from './SaveReport';
import { SAVED_TOAST_ID } from './shared';
import ReportsList from './ReportsList';

const headings: Record<SavedReportsView['type'], { title: string; description: string }> = {
  list: {
    title: 'Saved reports',
    description: 'Run a report again on a new file. No AI is used and it is free.',
  },
  save: {
    title: 'Save as a report',
    description: 'Next time, choose a new file and get the same numbers and charts. No AI is used.',
  },
  run: {
    title: '',
    description: 'Runs in your browser. Your file goes nowhere and is not kept.',
  },
};

/** The composer is the chat's: Compare and Movie Maker have others, and examples have none. */
const findComposer = () =>
  /^\/(?:compare|movie)\b/.test(window.location.pathname)
    ? null
    : document.querySelector<HTMLElement>('.composer-editor');

/** Saved reports: the list, saving new ones, and running them. A dialog, or a sheet on phones. */
const SavedReportsPanel = () => {
  const [view, setView] = useAtom(savedReportsViewAtom);
  const saved = useAtomValue(savedReportsAtom);
  const store = useStore();
  const isMobile = useIsMobile();
  const returnFocus = useReturnFocus(() => document.querySelector<HTMLElement>('.composer-editor'));
  const isAsking = useRef(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  /** The row to go back to in the list. */
  const [lastId, setLastId] = useState<string>();
  // Keeps the content in place while it animates out.
  const lastView = useRef<SavedReportsView>({ type: 'list' });
  if (view) lastView.current = view;
  const shown = view ?? lastView.current;

  /** A run or its results would be dropped, so leaving them asks first. */
  const [isHeld, setIsHeld] = useState(false);
  const [leavingFor, setLeavingFor] = useState<'list' | 'page'>();

  /** Where focus was when leaving was asked about, for Keep open. */
  const askedFrom = useRef<Element>(null);

  const leaveFor = (place: 'list' | 'page') => {
    askedFrom.current = null;
    setLeavingFor(undefined);
    if (place === 'list' && shown.type === 'run') setLastId(shown.id);
    setView(place === 'list' ? { type: 'list' } : null);
  };
  const leave = (place: 'list' | 'page') => {
    if (!isHeld) return leaveFor(place);
    askedFrom.current = document.activeElement;
    setLeavingFor(place);
  };
  const showList = () => leave('list');

  /**
   * What to say once it has closed. Until then a toast is hidden from screen readers, and opening
   * this again from one can put the backdrop over it.
   */
  const onClosed = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (!view) return;
    onClosed.current = undefined;
    // It would lie over the dialog it offers to open.
    toast.dismiss(SAVED_TOAST_ID);
  }, [view]);

  // Focus was on something of the last view, which is gone.
  const lastType = useRef(view?.type);
  useEffect(() => {
    if (view && lastType.current && lastType.current !== view.type && view.type !== 'list') {
      titleRef.current?.focus();
    }
    lastType.current = view?.type;
  }, [view]);

  const found =
    shown.type === 'run' ? saved?.find((candidate) => candidate.id === shown.id) : undefined;
  // What is on the page stays the same while it runs, whatever another tab does with it.
  const heldReport = useRef(found);
  if (!isHeld) heldReport.current = found;
  const report = found && !isHeld ? found : heldReport.current;
  const isGone = view?.type === 'run' && saved !== null && !report;
  useEffect(() => {
    // Deleted in another tab.
    if (isGone) setView({ type: 'list' });
  }, [isGone, setView]);

  const onOpenAutoFocus = (event: Event) => {
    returnFocus.onOpenAutoFocus();
    // On touch screens a focused name field would open the keyboard over the rest, and a report's
    // first control only leads away from it.
    if (view?.type !== 'run' && !window.matchMedia('(pointer: coarse)').matches) return;
    event.preventDefault();
    titleRef.current?.focus();
  };
  const onEscapeKeyDown = (event: KeyboardEvent) => {
    if (document.activeElement?.closest(`[${OWN_ESCAPE_ATTRIBUTE}]`)) event.preventDefault();
    else if (shown.type === 'run') {
      event.preventDefault();
      showList();
    }
  };
  const ask = (text: string) => {
    // The page under it can change while it is open.
    if (!findComposer()) {
      toast.error('Open a chat first, then ask from there.');
      return;
    }
    // At once, so it can only go to the chat that is on the page at the press.
    store.set(editorAtom, (draft) => appendToDraft(draft, textToEditorHtml(text)));
    isAsking.current = true;
    leaveFor('page');
  };
  const onCloseAutoFocus = (event: Event) => {
    setLastId(undefined);
    onClosed.current?.();
    onClosed.current = undefined;
    if (!isAsking.current) {
      returnFocus.onCloseAutoFocus(event);
      // On phones the sidebar it was opened from has closed.
      if (document.activeElement === document.body)
        document.querySelector<HTMLElement>('[data-sidebar="trigger"]')?.focus();
      return;
    }
    isAsking.current = false;
    event.preventDefault();
    toast.success('Added to your message');
    findComposer()?.focus();
  };

  const { title, description } = headings[shown.type];
  const heading = report?.name ?? (title || 'Saved reports');
  const back = shown.type === 'run' && (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label="All saved reports"
      title="All saved reports"
      className="-my-1 -ml-2 size-8 shrink-0 pointer-coarse:-my-2.5 pointer-coarse:size-11"
      onClick={showList}>
      <ArrowLeftIcon />
    </Button>
  );
  let body: ReactNode = null;
  if (shown.type === 'list') {
    body = <ReportsList focusId={lastId} onOpen={(id) => setView({ type: 'run', id })} />;
  } else if (shown.type === 'save') {
    body = (
      <SaveReport
        from={shown.from}
        onClose={(then) => {
          onClosed.current = then;
          setView(null);
        }}
      />
    );
  } else if (report) {
    body = (
      <RunReport
        // Replaced in another tab, it may ask for other files.
        key={`${report.id} ${report.createdAt}`}
        report={report}
        canAsk={() => Boolean(findComposer())}
        onAsk={ask}
        onBack={showList}
        onHold={setIsHeld}
      />
    );
  }
  const change = (open: boolean) => {
    if (!open) leave('page');
  };
  const isRun = shown.type === 'run';
  const question = (
    <AlertDialog
      open={leavingFor !== undefined}
      onOpenChange={(open) => !open && setLeavingFor(undefined)}>
      <AlertDialogContent
        className="w-[calc(100%-2rem)] rounded-2xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const from = askedFrom.current;
          // A run that ended meanwhile took its Stop button away.
          const target = from instanceof HTMLElement && from.isConnected ? from : titleRef.current;
          target?.focus();
        }}>
        <AlertDialogHeader>
          <AlertDialogTitle>Close this report?</AlertDialogTitle>
          <AlertDialogDescription>The results are not kept.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:gap-0">
          <AlertDialogCancel className="mt-0 pointer-coarse:h-11">Keep open</AlertDialogCancel>
          <AlertDialogAction
            className="pointer-coarse:h-11"
            onClick={() => leavingFor && leaveFor(leavingFor)}>
            Close
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  const titleClassName = 'min-w-0 leading-snug outline-none [overflow-wrap:anywhere]';

  if (isMobile) {
    return (
      // Without autoFocus, focus stays on what is behind the sheet.
      <Drawer
        open={view !== null}
        onOpenChange={change}
        // Pulling it down would drop the results without a word.
        dismissible={!isHeld}
        autoFocus>
        <DrawerContent
          className="h-[92dvh]"
          onEscapeKeyDown={onEscapeKeyDown}
          onOpenAutoFocus={onOpenAutoFocus}
          onCloseAutoFocus={onCloseAutoFocus}>
          <DrawerHeader className="relative border-b pr-14 text-left">
            <span className="flex min-w-0 items-center gap-1">
              {back}
              <DrawerTitle ref={titleRef} tabIndex={-1} className={titleClassName}>
                {heading}
              </DrawerTitle>
            </span>
            <DrawerDescription>{description}</DrawerDescription>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close"
              className="absolute top-1 right-1 size-11"
              onClick={() => leave('page')}>
              <XIcon />
            </Button>
          </DrawerHeader>
          {body}
          {question}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={view !== null} onOpenChange={change}>
      <DialogContent
        className={cn(
          'flex max-h-[min(85dvh,52rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0',
          isRun ? 'max-w-3xl' : 'max-w-xl'
        )}
        onInteractOutside={(event) => isRun && event.preventDefault()}
        onEscapeKeyDown={onEscapeKeyDown}
        onOpenAutoFocus={onOpenAutoFocus}
        onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader className="border-b py-4 pr-12 pl-5">
          <span className="flex min-w-0 items-center gap-1">
            {back}
            <DialogTitle ref={titleRef} tabIndex={-1} className={titleClassName}>
              {heading}
            </DialogTitle>
          </span>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {body}
        {question}
      </DialogContent>
    </Dialog>
  );
};

export default SavedReportsPanel;
