import { useContext, useMemo, useRef } from 'react';
import { useStore } from 'jotai';
import { ListPlusIcon } from 'lucide-react';
import { toast } from 'sonner';

import { messagesAtom, threadAtom } from '@/store';
import { savedReportsViewAtom } from '@/store/saved-reports';
import { CodeRunContext, describeMissingFiles } from '@/components/Message/code-run';
import { Button } from '@/components/ui/button';
import type { FinishedRun } from '@/utils/saved-reports/choose';
import { canBecomeReport, getReportToSave } from '@/utils/saved-reports/prepare';
import { isPythonFile } from '@/utils/python/chat-files';
import { withFiles } from '@/utils/stored-files';

interface SaveReportButtonProps {
  runs: readonly FinishedRun[];
  /** The reply a model ran them for. */
  messageId?: string;
}

/** Shown under Python that worked on a data file in a chat. */
const SaveReportButton = ({ runs, messageId }: SaveReportButtonProps) => {
  const store = useStore();
  const canSave = Boolean(useContext(CodeRunContext)?.canSaveReport);
  const isOpening = useRef(false);
  const hasSteps = useMemo(
    () => canSave && canBecomeReport(runs, store.get(messagesAtom), messageId),
    // The files are in messages before this one, so they are there already.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canSave, runs, messageId]
  );
  if (!hasSteps) return null;

  const open = async () => {
    if (isOpening.current) return;
    isOpening.current = true;
    try {
      const thread = store.get(threadAtom);
      const messages = await withFiles(store.get(messagesAtom), isPythonFile);
      // Another chat was opened meanwhile.
      if (store.get(threadAtom)?.id !== thread?.id) return;
      const from = getReportToSave(runs, messages, thread, messageId);
      if (!from) return;
      if (from.missingFiles.length)
        toast.error("This can't be saved as a report", {
          description: `${describeMissingFiles(from.missingFiles)} Attach ${from.missingFiles.length === 1 ? 'it' : 'them'} again and ask again in the chat.`,
        });
      else store.set(savedReportsViewAtom, { type: 'save', from });
    } catch (error) {
      console.error('Failed to read the files for a report', error);
      toast.error("Couldn't open the files for this report. Try again.");
    } finally {
      isOpening.current = false;
    }
  };

  return (
    <span className="flex max-w-full flex-wrap items-center gap-x-2.5 gap-y-1 self-start">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-8 shrink-0 gap-1.5 self-start px-2.5 text-xs pointer-coarse:h-11"
        onClick={() => void open()}>
        <ListPlusIcon className="size-3.5" aria-hidden="true" />
        Save as report
      </Button>
      <span className="text-xs text-muted-foreground">Run it again on a new file, without AI</span>
    </span>
  );
};

export default SaveReportButton;
