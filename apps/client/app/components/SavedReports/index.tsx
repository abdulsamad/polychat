import { lazy, memo, Suspense, useEffect, useRef } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import { ErrorBoundary } from 'react-error-boundary';
import { toast } from 'sonner';

import { savedReportsSyncEffect, savedReportsViewAtom } from '@/store/saved-reports';

const SavedReportsPanel = lazy(() => import('./SavedReportsPanel'));

/** Stays in the panel's place once it has failed, so each press that would open it says why not. */
const PanelFailed = () => {
  const [view, setView] = useAtom(savedReportsViewAtom);
  useEffect(() => {
    if (!view) return;
    setView(null);
    toast.error("Saved reports couldn't be shown", {
      description: 'Reload the page and try again.',
    });
  }, [view, setView]);
  return null;
};

/** On every page, so a run goes on while the page under it changes. Loads when first opened. */
const SavedReports = () => {
  useAtomValue(savedReportsSyncEffect);
  const isOpen = useAtomValue(savedReportsViewAtom) !== null;
  const wasOpen = useRef(false);
  if (isOpen) wasOpen.current = true;
  if (!wasOpen.current) return null;
  return (
    <ErrorBoundary fallback={<PanelFailed />}>
      <Suspense fallback={null}>
        <SavedReportsPanel />
      </Suspense>
    </ErrorBoundary>
  );
};

// The layout is drawn again on every streamed word.
export default memo(SavedReports);
