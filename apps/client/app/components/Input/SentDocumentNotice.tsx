import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';
import type { SentDocument } from '@/hooks/useSentDocument';

interface NoticeLineProps {
  label: string;
  files?: readonly { name: string }[];
  /** The label is long, so the count beside it is short: they share one line on a phone. */
  isTight?: boolean;
  action?: string;
  onAction?: () => void;
}

const NoticeLine = ({ label, files = [], isTight, action, onAction }: NoticeLineProps) => {
  const [first, ...others] = files;
  const names = files.map(({ name }) => name).join(', ');

  return (
    <Collapsible open={Boolean(first)}>
      <CollapsibleContent>
        {first && (
          <p className="flex min-w-0 items-center justify-center gap-x-1 pb-1.5 text-xs text-muted-foreground">
            {/* The name gives way first. Only the narrowest phones need a second line. */}
            <span className="shrink-0 max-[389px]:shrink">{label}:</span>
            <span className="min-w-12 shrink-[9999] truncate" title={names}>
              {first.name}
            </span>
            {others.length > 0 && (
              <span className="shrink-0">
                {isTight ? `+${others.length}` : `and ${others.length} more`}
              </span>
            )}
            {onAction && (
              <Button
                type="button"
                variant="link"
                className="h-auto shrink-0 p-0 text-xs pointer-coarse:min-h-11"
                aria-label={`${action}: ${names}`}
                onClick={onAction}>
                {action}
              </Button>
            )}
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
};

const describeSent = (isLeftOut: boolean) =>
  isLeftOut ? 'No longer sent' : 'Sent with each message';

/** Says that an earlier document goes along with the next prompt, which costs its tokens again. */
const SentDocumentNotice = ({ sent }: { sent?: SentDocument }) => {
  const { messageId, files = [], isLeftOut = false, isLong, setLeftOut } = sent ?? {};
  const [announcement, setAnnouncement] = useState('');

  // Only a press is announced, so coming back to this chat must not find the words again.
  useEffect(() => setAnnouncement(''), [messageId]);

  const isCostly = isLong && !isLeftOut;
  return (
    <>
      <NoticeLine label="This model can't read" files={sent?.unreadable} />
      <NoticeLine label="Couldn't be sent" files={sent?.refused} />
      <NoticeLine label="No longer in this browser" files={sent?.missing} />
      <NoticeLine
        label={
          isCostly
            ? `Long file${files.length > 1 ? 's' : ''}, so each message costs more`
            : describeSent(isLeftOut)
        }
        files={files}
        isTight={isCostly}
        action={isLeftOut ? 'Send again' : 'Leave out'}
        onAction={
          setLeftOut &&
          (() => {
            setLeftOut(!isLeftOut);
            const names = files.map(({ name }) => name).join(', ');
            setAnnouncement(`${describeSent(!isLeftOut)}: ${names}`);
          })
        }
      />
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </>
  );
};

export default SentDocumentNotice;
