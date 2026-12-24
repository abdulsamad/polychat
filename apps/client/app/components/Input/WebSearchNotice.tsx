import { useState } from 'react';

import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { useWebSearch } from '@/hooks/useWebSearch';
import { Button } from '@/components/ui/button';

const SEEN_KEY = 'polychat-web-search-notice-seen';

const wasSeen = () => {
  try {
    return window.localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
};

/** Says once per browser that search is on and may cost money: touch screens show no tooltips. */
const WebSearchNotice = ({ model }: { model?: ModelOption }) => {
  const search = useWebSearch(model);
  const [isSeen, setIsSeen] = useState(wasSeen);

  if (isSeen || !search?.isOn || search.service !== 'built-in') return null;

  return (
    <p className="flex flex-wrap items-center justify-center gap-x-1.5 pt-1.5 text-center text-xs text-muted-foreground">
      Web search is on. The provider may charge for each search.
      <Button
        type="button"
        variant="link"
        className="h-auto p-0 text-xs pointer-coarse:min-h-11 pointer-coarse:px-2"
        onClick={() => {
          setIsSeen(true);
          try {
            window.localStorage.setItem(SEEN_KEY, '1');
          } catch {
            // Without storage it shows again after a reload.
          }
        }}>
        Got it
      </Button>
    </p>
  );
};

export default WebSearchNotice;
