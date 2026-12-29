import { useEffect, useId, useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';

import { Button } from '@/components/ui/button';
import { cn } from '@/utils';
import type { SettingsPage, SettingsPageId } from './pages';

interface SettingsNavProps {
  pages: readonly SettingsPage[];
  page: SettingsPageId;
  onPick: (page: SettingsPageId) => void;
  /** One row that scrolls sideways, on phones. */
  isRow?: boolean;
}

/** The pages of Settings. The highlight glides to the one picked. */
const SettingsNav = ({ pages, page, onPick, isRow = false }: SettingsNavProps) => {
  const highlightId = useId();
  const isStill = useReducedMotion();
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!isRow) return;
    navRef.current?.querySelector('[aria-current]')?.scrollIntoView({
      behavior: isStill ? 'auto' : 'smooth',
      block: 'nearest',
      inline: 'center',
    });
  }, [isRow, isStill, page]);

  return (
    <motion.nav
      ref={navRef}
      layoutScroll
      aria-label="Settings pages"
      // Swiping the row must not drag the sheet it is in.
      data-vaul-no-drag={isRow || undefined}
      className={
        isRow
          ? 'flex gap-1 overflow-x-auto overscroll-x-contain mask-[linear-gradient(to_right,transparent,black_1.25rem,black_calc(100%-1.25rem),transparent)] scroll-px-5 px-5 py-1 [scrollbar-width:none]'
          : 'grid gap-1'
      }>
      {pages.map(({ id, label, contents, icon: Icon }) => {
        const isCurrent = id === page;
        return (
          <Button
            key={id}
            type="button"
            variant="ghost"
            aria-current={isCurrent ? 'page' : undefined}
            className={cn(
              'group/page relative isolate active:scale-100',
              isRow
                ? 'h-9 shrink-0 rounded-full px-3.5 text-muted-foreground pointer-coarse:h-11'
                : 'h-auto justify-start gap-3 rounded-lg px-3 py-2 text-left',
              isCurrent &&
                'text-primary-foreground hover:bg-transparent hover:text-primary-foreground'
            )}
            onClick={() => onPick(id)}>
            {isCurrent && (
              <motion.span
                aria-hidden="true"
                layoutId={highlightId}
                // Set here, as Motion keeps corners round only when it knows them.
                style={{ borderRadius: isRow ? 22 : 8 }}
                transition={
                  isStill ? { duration: 0 } : { duration: 0.25, ease: [0.77, 0, 0.175, 1] }
                }
                className="absolute inset-0 -z-10 bg-primary"
              />
            )}
            {!isRow && (
              <Icon
                aria-hidden="true"
                className={cn(
                  'transition-[color,scale] duration-150 ease-[var(--ease-out)] group-active/page:scale-90 motion-reduce:group-active/page:scale-100',
                  !isCurrent && 'text-muted-foreground group-hover/page:text-accent-foreground'
                )}
              />
            )}
            {isRow ? (
              label
            ) : (
              <span className="grid min-w-0">
                <span className="truncate">{label}</span>
                <span
                  className={cn(
                    'truncate text-xs font-normal transition-colors duration-150',
                    isCurrent ? 'text-primary-foreground/85' : 'text-muted-foreground'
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
