import type { PythonProgress, PythonRun } from 'utils';

import { cn } from '@/utils';
import MoreRunsQuestion from './MoreRunsQuestion';
import { describeProgress, PythonStatus } from './PythonOutput';

/** With nothing above it, a status is level with the middle of the assistant's icon. */
export const FIRST_STATUS = 'sm:first:min-h-10';

/** What a reply that runs Python is doing now, at its end, where the thread follows it. */
const ReplyStatus = ({
  progress,
  runs,
  isWriting = false,
  isAnnounced = true,
}: {
  progress?: PythonProgress;
  runs?: PythonRun[];
  /** Whether text is arriving. Without that or progress, the model works out what to do next. */
  isWriting?: boolean;
  /** Off in Compare, where up to eight answers would talk over each other. */
  isAnnounced?: boolean;
}) => {
  if (progress?.phase === 'asking') {
    return (
      <div className="step-entry w-full min-w-0">
        <MoreRunsQuestion runs={progress.runs} more={progress.more} />
      </div>
    );
  }
  const title =
    progress?.phase === 'running'
      ? // Calls made together run one after another, the first one first.
        runs?.find(({ status }) => status === 'running')?.title
      : undefined;
  return (
    <>
      <PythonStatus
        progress={progress}
        idleLabel={isWriting ? 'Writing the reply' : 'Thinking'}
        title={title}
        isAnnounced={false}
        className={cn(FIRST_STATUS, 'justify-center')}
      />
      {/* Every change would be dozens in a long reply, so only the ones that take time. */}
      {isAnnounced && (
        <span role="status" className="sr-only">
          {(progress?.phase === 'running' || progress?.phase === 'downloading') &&
            [describeProgress(progress), title].filter(Boolean).join(': ')}
        </span>
      )}
    </>
  );
};

export default ReplyStatus;
