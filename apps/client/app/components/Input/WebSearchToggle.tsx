import { GlobeIcon, GlobeOffIcon } from 'lucide-react';

import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { useWebSearch } from '@/hooks/useWebSearch';
import { cn } from '@/utils';
import { Button } from '@/components/ui/button';

/**
 * Web search for the open chat, shown wherever its replies can search: it is on by default and
 * can cost money, so it is never on out of sight.
 */
const WebSearchToggle = ({ model }: { model: ModelOption }) => {
  const search = useWebSearch(model);
  if (!search) return null;

  const { isOn, service, setOn } = search;
  const Icon = isOn ? GlobeIcon : GlobeOffIcon;
  const cost =
    service === 'firecrawl'
      ? 'Firecrawl searches with your credits.'
      : 'the provider may charge for each search.';
  return (
    <Button
      type="button"
      variant="ghost"
      aria-pressed={isOn}
      title={
        isOn
          ? `Web search is on. ${cost[0].toUpperCase()}${cost.slice(1)}`
          : `Web search is off. When on, ${cost}`
      }
      className={cn(
        'h-9 shrink-0 gap-1.5 rounded-full border px-2.5 text-sm font-medium active:scale-[0.97]',
        // Only on has a fill and an outline, also under the pointer that just turned it off.
        isOn
          ? 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary'
          : 'border-transparent text-muted-foreground hover:bg-transparent hover:text-foreground'
      )}
      // Leaves the message box focused, so a phone's keyboard stays open.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => setOn(!isOn)}>
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span className="sr-only @lg:not-sr-only">Web search</span>
    </Button>
  );
};

export default WebSearchToggle;
