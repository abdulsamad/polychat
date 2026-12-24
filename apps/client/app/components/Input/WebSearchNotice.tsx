import { useState } from 'react';

import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { useWebSearch } from '@/hooks/useWebSearch';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';
import { getDeviceStorage } from '@/utils/storage-keys';

const SEEN_KEY = 'polychat-web-search-notice-seen';

const wasSeen = () => {
  try {
    return getDeviceStorage().getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
};

/** Says once per browser that search is on and may cost money: touch screens show no tooltips. */
const WebSearchNotice = ({ model }: { model?: ModelOption }) => {
  const search = useWebSearch(model);
  const [isSeen, setIsSeen] = useState(wasSeen);

  const isShown = !isSeen && Boolean(search?.isOn) && search?.service === 'built-in';

  return (
    <Collapsible open={isShown}>
      <CollapsibleContent>
        <p className="flex items-center justify-center gap-x-1.5 pb-1.5 text-xs text-muted-foreground">
          <span>Web search is on. The provider may charge for each search.</span>
          <Button
            type="button"
            variant="link"
            className="h-auto shrink-0 p-0 text-xs pointer-coarse:min-h-11 pointer-coarse:px-2"
            onClick={() => {
              setIsSeen(true);
              try {
                getDeviceStorage().setItem(SEEN_KEY, '1');
              } catch {
                // Without storage it shows again after a reload.
              }
            }}>
            Got it
          </Button>
        </p>
      </CollapsibleContent>
    </Collapsible>
  );
};

export default WebSearchNotice;
