import { useRef } from 'react';
import { XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Command, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { useInstallApp } from '@/hooks/useInstallApp';
import { cn } from '@/utils';
import { findSettings, getPageOfEntry, type SettingsEntry } from './pages';

interface SettingsSearchProps {
  query: string;
  onQueryChange: (query: string) => void;
  onPick: (entry: SettingsEntry) => void;
  hasSavedKeys: boolean;
  className?: string;
}

/** Finds one setting by name. While it has a query, its results stand in for the pages. */
const SettingsSearch = ({
  query,
  onQueryChange,
  onPick,
  hasSavedKeys,
  className,
}: SettingsSearchProps) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const isSearching = query.trim() !== '';
  const { canInstall } = useInstallApp();
  const results = findSettings(query, hasSavedKeys, canInstall);

  return (
    <Command
      shouldFilter={false}
      label="Search settings"
      className={cn(
        'h-auto shrink-0 rounded-none bg-transparent text-foreground',
        isSearching && 'min-h-0 flex-1',
        '[&_[cmdk-input-wrapper]]:m-0.5 [&_[cmdk-input-wrapper]]:rounded-lg [&_[cmdk-input-wrapper]]:border [&_[cmdk-input-wrapper]]:border-input [&_[cmdk-input-wrapper]]:bg-(--glass-inset) [&_[cmdk-input-wrapper]]:px-2.5 [&_[cmdk-input-wrapper]]:transition-shadow focus-within:[&_[cmdk-input-wrapper]]:ring-2 focus-within:[&_[cmdk-input-wrapper]]:ring-ring',
        className
      )}>
      <div className="relative shrink-0">
        <CommandInput
          ref={inputRef}
          data-settings-search
          value={query}
          onValueChange={onQueryChange}
          placeholder="Search settings"
          enterKeyHint="search"
          className="h-9 py-0 pr-7 pointer-coarse:h-11 pointer-coarse:pr-10"
        />
        {query && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Clear search"
            className="absolute top-1/2 right-1.5 size-7 -translate-y-1/2 text-muted-foreground pointer-coarse:right-0.5 pointer-coarse:size-11"
            // Enter would pick the highlighted result: the list around it listens for it.
            onKeyDown={(event) => event.key === 'Enter' && event.stopPropagation()}
            onClick={() => {
              onQueryChange('');
              inputRef.current?.focus();
            }}>
            <XIcon />
          </Button>
        )}
      </div>
      <p role="status" className="sr-only">
        {isSearching && !results.length ? 'No settings found' : ''}
      </p>
      <CommandList hidden={!isSearching} className="mt-2 max-h-none min-h-0 flex-1">
        {results.map((entry) => (
          <CommandItem
            key={entry.label}
            value={entry.label}
            className="rounded-lg px-3 py-2 pointer-coarse:min-h-11"
            onSelect={() => onPick(entry)}>
            <span className="grid min-w-0">
              <span className="truncate font-medium">{entry.label}</span>
              <span className="truncate text-xs text-muted-foreground">
                {entry.isPage ? getPageOfEntry(entry)?.contents : getPageOfEntry(entry)?.label}
              </span>
            </span>
          </CommandItem>
        ))}
        {isSearching && !results.length && (
          <p aria-hidden="true" className="px-3 py-6 text-center text-sm text-muted-foreground">
            No settings match "{query.trim()}".
          </p>
        )}
      </CommandList>
    </Command>
  );
};

export default SettingsSearch;
