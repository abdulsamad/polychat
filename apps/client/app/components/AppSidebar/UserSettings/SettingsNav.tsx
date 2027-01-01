import { useEffect, useId, useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';

import { Button } from '@/components/ui/button';
import { cn } from '@/utils';
import type { SettingsPage, SettingsPageId } from './pages';

interface SettingsNavProps {
  pages: readonly SettingsPage[];
  page: SettingsPageId;
  onPick: (page: SettingsPageId) => void;
  /** A row of tabs, on phones. All are in view: one out of sight would not be looked for. */
  isRow?: boolean;
}

/** The pages of Settings. The highlight glides to the one picked. */
const SettingsNav = ({ pages, page, onPick, isRow = false }: SettingsNavProps) => {
  const highlightId = useId();
  const isStill = useReducedMotion();
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (isRow) return;
    navRef.current?.querySelector('[aria-current]')?.scrollIntoView({
      behavior: isStill ? 'auto' : 'smooth',
      block: 'nearest',
    });
  }, [isRow, isStill, page]);

  return (
    <motion.nav
      ref={navRef}
      layoutScroll
      aria-label="Settings pages"
      className={
        isRow
          ? 'grid grid-cols-[repeat(5,minmax(44px,auto))] gap-1 px-2 pt-1'
          : 'grid gap-1.5 short:gap-1'
      }>
      {pages.map(({ id, label, shortLabel, contents, icon: Icon }) => {
        const isCurrent = id === page;
        return (
          <Button
            key={id}
            type="button"
            variant="ghost"
            aria-current={isCurrent ? 'page' : undefined}
            aria-label={isRow ? label : undefined}
            className={cn(
              'group/page relative isolate active:scale-100',
              isRow
                ? 'h-14 min-w-0 flex-col gap-1 rounded-xl px-0.5 text-[0.6875rem] text-muted-foreground short:h-11 short:flex-row short:gap-1.5'
                : 'h-auto justify-start gap-3 rounded-lg px-3 py-2.5 text-left short:py-2',
              isCurrent &&
                'text-primary-foreground hover:bg-transparent hover:text-primary-foreground'
            )}
            onClick={() => onPick(id)}>
            {isCurrent && (
              <motion.span
                aria-hidden="true"
                layoutId={highlightId}
                // Set here, as Motion keeps corners round only when it knows them.
                style={{ borderRadius: isRow ? 12 : 8 }}
                transition={
                  isStill ? { duration: 0 } : { duration: 0.25, ease: [0.77, 0, 0.175, 1] }
                }
                className="absolute inset-0 -z-10 bg-primary"
              />
            )}
            <Icon
              aria-hidden="true"
              className={cn(
                'transition-[color,scale] duration-150 ease-[var(--ease-out)] group-active/page:scale-90 motion-reduce:group-active/page:scale-100',
                !isCurrent && 'pointed:scale-110',
                !isCurrent && 'text-muted-foreground group-hover/page:text-accent-foreground'
              )}
            />
            {isRow ? (
              <span className="max-w-full truncate">{shortLabel}</span>
            ) : (
              <span
                className={cn('icon-move grid min-w-0', !isCurrent && 'pointed:translate-x-0.5')}>
                <span className="truncate">{label}</span>
                <span
                  className={cn(
                    'truncate text-xs font-normal transition-colors duration-150 short:hidden',
                    isCurrent ? 'text-primary-foreground' : 'text-muted-foreground'
                  )}>
                  {contents}
                </span>
              </span>
            )}
          </Button>
        );
      })}
    </motion.nav>
  );
};

export default SettingsNav;
