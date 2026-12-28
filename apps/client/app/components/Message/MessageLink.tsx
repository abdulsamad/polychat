import type { ReactNode } from 'react';
import { clsx } from 'clsx';

/**
 * A link in a message, opened in a new tab: the reply's markdown links and the user's own. The
 * user's bubble is the primary color, so links there keep the bubble's text color and stand out by
 * their underline instead.
 */
const MessageLink = ({
  href,
  inBubble = false,
  children,
}: {
  href?: string;
  inBubble?: boolean;
  children: ReactNode;
}) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer noopener"
    className={clsx(
      // Long press shows the link's own preview and menu on iOS, which links elsewhere skip.
      'font-medium underline underline-offset-4 [overflow-wrap:anywhere] [-webkit-touch-callout:default]',
      inBubble
        ? 'text-current decoration-current/60 hover:decoration-current'
        : 'text-primary decoration-primary/40 hover:decoration-primary'
    )}>
    {children}
  </a>
);

export default MessageLink;
