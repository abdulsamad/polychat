import { useContext, useMemo } from 'react';
import { useStore } from 'jotai';
import { ListPlusIcon } from 'lucide-react';

import { messagesAtom, threadAtom } from '@/store';
import { savedReportsViewAtom } from '@/store/saved-reports';
import { CodeRunContext } from '@/components/Message/code-run';
import { Button } from '@/components/ui/button';
import type { FinishedRun } from '@/utils/saved-reports/choose';
import { getReportToSave } from '@/utils/saved-reports/prepare';

interface SaveReportButtonProps {
  runs: readonly FinishedRun[];
  /** The reply a model ran them for. */
  messageId?: string;
}

/** Shown under Python that worked on a data file in a chat. */
const SaveReportButton = ({ runs, messageId }: SaveReportButtonProps) => {
  const store = useStore();
  const canSave = Boolean(useContext(CodeRunContext)?.canSaveReport);
  const read = () =>
    getReportToSave(runs, store.get(messagesAtom), store.get(threadAtom), messageId);
  const hasSteps = useMemo(
    () => canSave && Boolean(read()),
    // The files are in messages before this one, so they are there already.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canSave, runs, messageId]
  );
  if (!hasSteps) return null;
  return (
    <span className="flex max-w-full flex-wrap items-center gap-x-2.5 gap-y-1 self-start">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-8 shrink-0 gap-1.5 self-start px-2.5 text-xs pointer-coarse:h-11"
        onClick={() => {
          const from = read();
          if (from) store.set(savedReportsViewAtom, { type: 'save', from });
        }}>
        <ListPlusIcon className="size-3.5" aria-hidden="true" />
        Save as report
      </Button>
      <span className="text-xs text-muted-foreground">Run it again on a new file, without AI</span>
    </span>
  );
};

export default SaveReportButton;
