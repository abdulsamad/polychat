import { useRef } from 'react';
import type { ImageAttachment } from 'utils';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';
import { decodeDataUrl } from '@/utils/data-url';
import { FILE_MISSING_TEXT, withFile } from '@/utils/stored-files';

interface EarlierFilesNoticeProps {
  /** Those that the next reply won't have, though it could read them. */
  files: readonly ImageAttachment[];
  onAttach: (files: File[]) => Promise<void> | void;
}

/** A file goes only with its own message, so the next reply can't look anything up in it. */
const EarlierFilesNotice = ({ files, onAttach }: EarlierFilesNoticeProps) => {
  const [first, ...others] = files;
  const names = files.map(({ name }) => name).join(', ');
  // Reading takes a moment, and a second press meanwhile would attach them twice.
  const isAttaching = useRef(false);

  const attachAgain = async () => {
    if (isAttaching.current) return;
    isAttaching.current = true;
    try {
      const loaded = await Promise.all(files.map(withFile));
      const found = loaded.filter(({ dataUrl }) => dataUrl);
      if (found.length < loaded.length) toast.error(FILE_MISSING_TEXT);
      if (!found.length) return;
      await onAttach(
        found.map(
          ({ name, mediaType, dataUrl }) =>
            new File([decodeDataUrl(dataUrl)], name, { type: mediaType })
        )
      );
    } catch (error) {
      console.error('Failed to attach a file again:', error);
      toast.error("Couldn't attach the file");
    } finally {
      isAttaching.current = false;
    }
  };

  return (
    <Collapsible open={Boolean(first)}>
      <CollapsibleContent>
        {first && (
          <p className="flex min-w-0 items-center justify-center gap-x-1 pb-1.5 text-xs text-muted-foreground">
            <span className="shrink-0">To ask more,</span>
            <Button
              type="button"
              variant="link"
              className="h-auto min-w-0 gap-x-1 p-0 text-xs pointer-coarse:min-h-11"
              title={names}
              aria-label={`Attach ${names} again`}
              onClick={() => void attachAgain()}>
              <span className="shrink-0">attach</span>
              <span className="truncate">{first.name}</span>
              <span className="shrink-0">
                {others.length ? `and ${others.length} more again` : 'again'}
              </span>
            </Button>
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
};

export default EarlierFilesNotice;
