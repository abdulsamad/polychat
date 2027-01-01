import type { ReactNode } from 'react';

import { settingsPages, type SettingsPageId } from './pages';

interface SettingsPagePanelProps {
  id: SettingsPageId;
  current: SettingsPageId;
  children: ReactNode;
}

/**
 * One page of Settings. Those not shown stay mounted: they hold what is typed, an Undo, or a
 * restore still running.
 */
const SettingsPagePanel = ({ id, current, children }: SettingsPagePanelProps) => {
  const page = settingsPages.find((item) => item.id === id);
  return (
    <section
      hidden={id !== current}
      aria-label={page?.label}
      className="settings-page relative h-full overflow-y-auto overscroll-contain">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 p-4 md:gap-6.5 md:p-6.5 short:gap-4 short:py-3">
        <header className="grid gap-1.5">
          <h2 className="text-base font-semibold tracking-tight max-md:px-1 short:max-md:sr-only">
            {page?.label}
          </h2>
          <p className="text-sm text-pretty text-muted-foreground max-md:px-1 max-md:text-xs">
            {page?.description}
          </p>
        </header>
        {children}
      </div>
    </section>
  );
};

export default SettingsPagePanel;
