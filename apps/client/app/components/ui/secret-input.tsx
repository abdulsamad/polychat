import * as React from 'react';

import { cn } from '@/utils';
import { Input } from '@/components/ui/input';

const canMaskText = () =>
  typeof CSS !== 'undefined' && CSS.supports('-webkit-text-security', 'disc');

/**
 * A field for an API key. Browsers offer to save what goes into a password field and ignore
 * `autoComplete="off"` there, so this is a text field that shows dots.
 */
const SecretInput = React.forwardRef<HTMLInputElement, Omit<React.ComponentProps<'input'>, 'type'>>(
  ({ className, ...props }, ref) => (
    <Input
      type={canMaskText() ? 'text' : 'password'}
      autoComplete="off"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      data-1p-ignore
      data-lpignore="true"
      data-bwignore
      onCopy={(event) => event.preventDefault()}
      onCut={(event) => event.preventDefault()}
      onDragStart={(event) => event.preventDefault()}
      className={cn(
        '[-webkit-text-security:disc] placeholder:[-webkit-text-security:none]',
        className
      )}
      ref={ref}
      {...props}
    />
  )
);
SecretInput.displayName = 'SecretInput';

export { SecretInput };
