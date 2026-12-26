import type { ImageAttachment } from 'utils';

import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';
import { isPdf } from '@/utils/python/chat-files';
import { attachAgain, type FileToAttach } from '@/utils/read-attachments';

interface EarlierFilesNoticeProps {
  /** Those that the next reply won't have, though it could read them. */
  files: readonly ImageAttachment[];
  /** Python still opens the files, and only their pictures are out of reach. */
  areOnlyPicturesLeftOut?: boolean;
  onAttach: (files: FileToAttach[]) => void;
}

/** A file goes only with its own message, so the next reply can't look anything up in it. */
const EarlierFilesNotice = ({
  files,
  areOnlyPicturesLeftOut = false,
  onAttach,
}: EarlierFilesNoticeProps) => {
  const [first, ...others] = files;
  const names = files.map(({ name }) => name).join(', ');

  return (
    <Collapsible open={Boolean(first)}>
      <CollapsibleContent>
        {first && (
          <p className="flex min-w-0 items-center justify-center gap-x-1 pb-1.5 text-xs text-muted-foreground">
            <span className="shrink-0">
              {!areOnlyPicturesLeftOut
                ? 'To ask more,'
                : `To ask about ${others.length ? 'their' : 'its'} ${files.some(isPdf) ? 'scans or pictures' : 'pictures'},`}
            </span>
            <Button
              type="button"
              variant="link"
              className="h-auto min-w-0 gap-x-1 p-0 text-xs pointer-coarse:min-h-11"
              title={names}
              aria-label={`Attach ${names} again`}
              onClick={() => onAttach(files.map(attachAgain))}>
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
