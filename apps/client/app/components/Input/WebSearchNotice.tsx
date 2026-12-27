import { useSetAtom } from 'jotai';

import { costSeenAtom, type WebNotice } from '@/hooks/useWebSearch';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';

const riskText = {
  'always-searches':
    "This model always searches the web. Text hidden in this project's files could put private details in a search.",
  'may-search':
    "This model may search the web by itself. Text hidden in this project's files could put private details in a search.",
  'link-held-back': "Links won't be opened. Web search is off because this project has files.",
};

/**
 * What the web does with the next message, where that needs saying. That search is on and may cost
 * money is said once per browser: touch screens show no tooltips.
 */
const WebSearchNotice = ({ notice }: { notice?: WebNotice }) => {
  const setCostSeen = useSetAtom(costSeenAtom);

  return (
    <>
      <Collapsible open={notice === 'cost'}>
        <CollapsibleContent>
          <p className="flex items-center justify-center gap-x-1.5 pb-1.5 text-xs text-muted-foreground">
            <span>Web search is on. The provider may charge for each search.</span>
            <Button
              type="button"
              variant="link"
              className="h-auto shrink-0 p-0 text-xs pointer-coarse:min-h-11 pointer-coarse:px-2"
              onClick={setCostSeen}>
              Got it
            </Button>
          </p>
        </CollapsibleContent>
      </Collapsible>
      <Collapsible open={Boolean(notice && notice !== 'cost')}>
        <CollapsibleContent>
          {notice && notice !== 'cost' && (
            <p
              role="status"
              className="pb-1.5 text-center text-xs text-pretty text-muted-foreground">
              {riskText[notice]}
            </p>
          )}
        </CollapsibleContent>
      </Collapsible>
    </>
  );
};

export default WebSearchNotice;
