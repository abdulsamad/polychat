import { lazy, Suspense, useState, type ReactNode } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import type { ImageAttachment } from 'utils';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useFileReader } from '@/hooks/useModelReading';
import { cn } from '@/utils';

const ModelView = lazy(() => import('./ModelView'));

interface FileViewsProps {
  attachment: ImageAttachment;
  /** What the file's own view is called. */
  label: string;
  children: ReactNode;
}

/** A file's own view, and beside it what the chat's model sees of a file that goes to it. */
const FileViews = ({ attachment, label, children }: FileViewsProps) => {
  const reader = useFileReader(attachment);
  const [wantsModel, setWantsModel] = useState(false);
  const showsModel = wantsModel && Boolean(reader);

  return (
    <>
      {reader && (
        <div className="shrink-0 border-b px-3 py-2">
          <div role="group" aria-label="View" className="flex w-fit gap-1 rounded-lg bg-muted p-1">
            {[false, true].map((isModel) => (
              <Button
                key={label + isModel}
                type="button"
                variant="ghost"
                aria-pressed={showsModel === isModel}
                className="h-7 px-3 aria-pressed:bg-background aria-pressed:shadow-sm pointer-coarse:h-10"
                onClick={() => setWantsModel(isModel)}>
                {isModel ? 'What the model sees' : label}
              </Button>
            ))}
          </div>
        </div>
      )}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Only out of sight, so it keeps its place in the file. */}
        <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', showsModel && 'invisible')}>
          {children}
        </div>
        {showsModel && reader && (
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
