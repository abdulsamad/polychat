import { lazy, Suspense, useState, type ReactNode } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import type { ImageAttachment } from 'utils';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useFileReader } from '@/hooks/useModelReading';
import { cn } from '@/utils';

const ModelView = lazy(() => import('./ModelView'));

export interface FileView {
  label: string;
  /** Said under the file's name while it is open. */
  description: string;
}

const MODEL = 'model';

/** Which view of a file is open. Each file starts on its first. */
export const useFileViews = (
  attachment: ImageAttachment | undefined,
  views: readonly FileView[]
) => {
  const reader = useFileReader(attachment);
  const [chosen, setChosen] = useState<{ id?: string; opened: string[] }>({ opened: [] });
  // Closed, so the next one starts on its first view, even if it is the same file.
  if (!attachment && chosen.opened.length) setChosen({ opened: [] });
  // Those opened so far, the open one last.
  const opened = chosen.id === attachment?.id ? chosen.opened : [];
  const wanted = opened.at(-1);
  const view =
    wanted === MODEL && reader
      ? MODEL
      : (views.find(({ label }) => label === wanted) ?? views[0]).label;
  return {
    views,
    view,
    /** Whether it was open at any time. */
    wasOpened: (label: string) => label === views[0].label || opened.includes(label),
    reader,
    open: (next: string) =>
      setChosen({
        id: attachment?.id,
        opened: [...opened.filter((label) => label !== next), next],
      }),
    description:
      view === MODEL
        ? 'What goes to the model of this chat.'
        : (views.find(({ label }) => label === view)?.description ?? ''),
  };
};

interface FileViewsProps {
  attachment: ImageAttachment;
  state: ReturnType<typeof useFileViews>;
  children: (label: string) => ReactNode;
}

/** A file's own views, and beside them what the chat's model sees of a file that goes to it. */
const FileViews = ({ attachment, state, children }: FileViewsProps) => {
  const { views, view, wasOpened, reader, open } = state;
  const labels = [
    ...views.map(({ label }) => ({ id: label, label })),
    ...(reader ? [{ id: MODEL, label: 'What the model sees' }] : []),
  ];

  return (
    <>
      {labels.length > 1 && (
        <div className="shrink-0 overflow-x-auto border-b px-3 py-2 short:py-1">
          <div role="group" aria-label="View" className="flex w-fit gap-1 rounded-lg bg-muted p-1">
            {labels.map(({ id, label }) => (
              <Button
                key={id}
                type="button"
                variant="ghost"
                aria-pressed={view === id}
                className="h-7 px-3 aria-pressed:bg-background aria-pressed:shadow-sm pointer-coarse:h-10 short:h-8"
                onClick={() => open(id)}>
                {label}
              </Button>
            ))}
          </div>
        </div>
      )}
      <div className="relative min-h-0 min-w-0 flex-1">
        {views.map(
          ({ label }) =>
            wasOpened(label) && (
              // Only out of sight, so it keeps its place in the file.
              <div
                key={label}
                className={cn('absolute inset-0 flex flex-col', view !== label && 'invisible')}>
                {children(label)}
              </div>
            )
        )}
        {view === MODEL && reader && (
          <div className="absolute inset-0 flex flex-col">
            <ErrorBoundary
              fallback={
                <p className="p-5 text-sm text-muted-foreground">
                  This couldn&apos;t be shown. Reload the page and try again.
                </p>
              }>
              <Suspense fallback={<Spinner className="m-auto size-4 text-muted-foreground" />}>
                <ModelView attachment={attachment} reader={reader} />
              </Suspense>
            </ErrorBoundary>
          </div>
        )}
      </div>
    </>
  );
};

export default FileViews;
