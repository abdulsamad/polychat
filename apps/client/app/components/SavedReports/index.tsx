import { lazy, memo, Suspense, useRef } from 'react';
import { useAtomValue } from 'jotai';

import { savedReportsSyncEffect, savedReportsViewAtom } from '@/store/saved-reports';

const SavedReportsPanel = lazy(() => import('./SavedReportsPanel'));

/** On every page, so a run goes on while the page under it changes. Loads when first opened. */
const SavedReports = () => {
  useAtomValue(savedReportsSyncEffect);
  const isOpen = useAtomValue(savedReportsViewAtom) !== null;
  const wasOpen = useRef(false);
  if (isOpen) wasOpen.current = true;
  if (!wasOpen.current) return null;
  return (
    <Suspense fallback={null}>
      <SavedReportsPanel />
    </Suspense>
  );
};

// The layout is drawn again on every streamed word.
export default memo(SavedReports);
