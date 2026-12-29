import { useId, type ReactNode, type Ref } from 'react';
import type { LucideIcon } from 'lucide-react';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/utils';

interface SettingsCardProps {
  /** Makes the card a place Settings can scroll to and focus. */
  ref?: Ref<HTMLElement>;
  title: string;
  description?: ReactNode;
  descriptionId?: string;
  icon?: LucideIcon;
  isDanger?: boolean;
  /** Its name in the search of Settings (`UserSettings/pages.ts`). */
  name?: string;
  /** Each child is a row of its own, with a line between them. */
  hasRows?: boolean;
  className?: string;
  children: ReactNode;
}

/** A titled group of settings, in Settings and in a chat's own settings. */
const SettingsCard = ({
  ref,
  title,
  description,
  descriptionId,
  icon: Icon,
  isDanger = false,
  name,
  hasRows = false,
  className,
  children,
}: SettingsCardProps) => {
  const titleId = useId();

  return (
    <section
      ref={ref}
      role="group"
      tabIndex={-1}
      aria-labelledby={titleId}
      data-setting={name}
      // The first one brings the heading of its page into view with it.
      className="relative min-w-0 scroll-mt-4 rounded-xl outline-none first-of-type:scroll-mt-32">
      <Card className={cn('border-border/70 shadow-none', isDanger && 'border-destructive/30')}>
        <CardHeader
          className={cn(
            'flex-row items-center gap-3 space-y-0 rounded-t-xl border-b border-border/60 bg-muted/45 px-4 py-3',
            isDanger && 'border-destructive/20 bg-destructive/[0.06]'
          )}>
          {Icon && (
            <span
              className={cn(
                'flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary',
                isDanger && 'bg-destructive/10 text-destructive'
              )}>
              <Icon aria-hidden="true" className="size-4" />
            </span>
          )}
          <span className="grid min-w-0 gap-1">
            <CardTitle className="text-sm">
              <h3 id={titleId}>{title}</h3>
            </CardTitle>
            {description && (
              <CardDescription id={descriptionId} className="text-xs text-pretty">
                {description}
              </CardDescription>
            )}
          </span>
        </CardHeader>
        <CardContent
          className={cn(
            'p-4',
            hasRows && 'divide-y divide-border/60 p-0 [&>*]:px-4 [&>*]:py-3',
            className
          )}>
          {children}
        </CardContent>
      </Card>
    </section>
  );
};

export default SettingsCard;
