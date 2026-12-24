import { useEffect, useSyncExternalStore } from 'react';
import type { ImageAttachment } from 'utils';

import {
  getDataChecks,
  isCheckedUnasked,
  subscribeToDataChecks,
  waitForDataCheck,
} from '@/utils/data-check';
import { describeHint } from '@/utils/data-check/hint';

export const useDataCheckState = (attachment?: ImageAttachment, table?: number) =>
  useSyncExternalStore(
    subscribeToDataChecks,
    () => getDataChecks(attachment).get(table),
    () => undefined
  );

/**
 * One line about a file, once it is known. With `isUnasked` the check starts by itself, as for a
 * file just attached; older messages only show what was already found.
 */
export const useDataCheckHint = (attachment: ImageAttachment, isUnasked: boolean) => {
  const state = useDataCheckState(attachment);

  useEffect(() => {
    if (!isUnasked || !isCheckedUnasked(attachment)) return;
    return waitForDataCheck({ attachment });
  }, [attachment, isUnasked]);

  return state?.status === 'done' ? describeHint(state.result) : undefined;
};
