import { cn } from '@/utils';

/**
 * Shown beside a composer whose next prompt goes to a free model. Google may review and learn from
 * what its free tier is sent, and OpenRouter leaves it to each provider, hence "may".
 */
const FreeModelNotice = ({ className }: { className?: string }) => (
  <p
    className={cn(
      'pt-1.5 text-center text-[0.6875rem] leading-4 text-balance text-muted-foreground',
      className
    )}>
    Free models may review and use your chats. Avoid private info.
  </p>
);

export default FreeModelNotice;
