import type { ComponentProps } from 'react';

import { cn } from '@/utils';

interface SwitchProps extends Omit<ComponentProps<'button'>, 'onChange' | 'type'> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

/** The thumb stretches toward where it will go while pressed, then slides there. */
const Switch = ({ checked, onCheckedChange, className, ...props }: SwitchProps) => (
  <button
    {...props}
    type="button"
    role="switch"
    aria-checked={checked}
    data-state={checked ? 'checked' : 'unchecked'}
    onClick={() => onCheckedChange(!checked)}
    className={cn(
      'group/switch inline-flex h-6 w-10 shrink-0 items-center rounded-full border border-transparent bg-muted-foreground/70 px-0.5 outline-none transition-colors duration-200 ease-[var(--ease-out)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary',
      className
    )}>
    <span
      aria-hidden="true"
      className="block size-[1.125rem] origin-left rounded-full bg-white shadow-sm transition-[translate,scale] duration-200 ease-[var(--ease-out)] group-enabled/switch:group-active/switch:scale-x-115 group-data-[state=checked]/switch:origin-right group-data-[state=checked]/switch:translate-x-4 motion-reduce:scale-x-100 forced-colors:bg-[ButtonText]"
    />
  </button>
);

export { Switch };
