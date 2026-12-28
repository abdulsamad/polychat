import { useMemo } from 'react';
import type { ImageAttachment } from 'utils';

import CopyButton from '@/components/Message/CopyButton';
import { Spinner } from '@/components/ui/spinner';
import useModelReading from '@/hooks/useModelReading';
import type { ChatReader } from '@/store';
import { cleanText } from '@/utils/data-check/values';
import { toTextParts } from '@/utils/text-parts';
import FileProblem, { problems } from './FileProblem';

interface ModelViewProps {
  attachment: ImageAttachment;
  reader: ChatReader;
}

/** What the chat's model gets of a file, word for word. */
const ModelView = ({ attachment, reader }: ModelViewProps) => {
  const { result, retry } = useModelReading(attachment, reader);
  const problem = result && 'problem' in result ? result.problem : undefined;
  const view = result && 'line' in result ? result : undefined;
  const parts = useMemo(() => toTextParts(view?.text ?? ''), [view]);

  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={`What the model sees of ${cleanText(attachment.name, 200)}`}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto overscroll-contain rounded-b-2xl p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] select-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:p-5">
      <p role="status" className="sr-only">
        {problem ? problems[problem].title : (view?.line ?? 'Reading the file')}
      </p>
      {!result && (
        <p
          aria-hidden="true"
          className="m-auto flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" />
          Reading the file
        </p>
      )}
      {problem && (
        <FileProblem
          {...problems[problem]}
          onRetry={problem === 'not-loaded' ? retry : undefined}
        />
      )}
      {view && (
        <div className="grid gap-1">
          <p className="font-medium text-pretty">{view.line}</p>
          <p className="text-sm text-pretty text-muted-foreground">
            How {reader.model.text} gets this file when it is attached to a message.
          </p>
        </div>
      )}
      {view?.text !== undefined && (
        <section className="min-w-0 rounded-xl border bg-muted/40">
          <div className="flex items-center justify-between gap-2 border-b py-1.5 pr-2 pl-4">
            <h3 className="text-xs font-medium text-muted-foreground">
              {view.isTextCut ? 'Only the start is shown here' : 'Exact text'}
            </h3>
            <CopyButton text={view.text} label="Text" className="pointer-coarse:size-11" />
          </div>
          <div dir="auto" className="p-4 font-mono text-xs leading-relaxed">
            {parts.map((part, at) => (
              <p
                key={at}
                className="[contain-intrinsic-size:auto_40rem] [content-visibility:auto] [overflow-wrap:anywhere] whitespace-pre-wrap">
                {part}
              </p>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

export default ModelView;
