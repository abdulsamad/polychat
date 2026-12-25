import { useId, type CSSProperties, type ReactNode } from 'react';

import { cn } from '@/utils';

/**
 * A picture or diagram that opens over the whole screen in an exported file, which runs no script:
 * the browser's own popover does it. There is one copy of the content, an ordinary block until open.
 */
export const FullSize = ({
  label,
  children,
  size,
  fits = true,
  grows = false,
  background,
  className,
}: {
  /** What a press does, such as "Open the picture full size". */
  label: string;
  children: ReactNode;
  /** The content's own size. It keeps its place in the page while open. */
  size?: { width: number; height: number };
  /** Shrunk to the screen when open, or at its own size and scrolled. */
  fits?: boolean;
  /** Fills the screen when open, for a drawing that stays sharp. */
  grows?: boolean;
  /** Behind it when open. The page's own by default. */
  background?: string;
  className?: string;
}) => {
  const id = `full-size-${useId().replace(/[^\w-]/g, '')}`;
  return (
    <div
      className={cn('full-size', className)}
      style={
        {
          '--full-size-background': background,
          '--full-size-width': size && `${size.width}px`,
          '--full-size-ratio': size && `${size.width} / ${size.height}`,
        } as CSSProperties
      }>
      <div
        id={id}
        popover="auto"
        className={cn('full-size-view', fits && 'full-size-fits', grows && 'full-size-grows')}>
        <button
          type="button"
          className="full-size-around"
          popoverTarget={id}
          popoverTargetAction="hide"
          tabIndex={-1}
          aria-hidden="true"
        />
        <div className="full-size-content">{children}</div>
        <button
          type="button"
          className="full-size-close"
          popoverTarget={id}
          popoverTargetAction="hide"
          autoFocus>
          Close
        </button>
      </div>
      <button type="button" className="full-size-open" popoverTarget={id} aria-label={label} />
    </div>
  );
};

export const FULL_SIZE_CSS = `
.full-size{position:relative;width:fit-content;max-width:100%}
.full-size-view{display:block;position:static;inset:auto;width:auto;height:auto;max-width:none;max-height:none;margin:0;border:0;padding:0;overflow:visible;background:none;color:inherit}
.full-size-around,.full-size-close{display:none}
.full-size-open{position:absolute;inset:0;width:100%;height:100%;border:0;padding:0;background:none;border-radius:inherit;cursor:zoom-in;-webkit-tap-highlight-color:transparent}
.full-size-open:focus-visible,.full-size-close:focus-visible{outline:2px solid hsl(var(--ring));outline-offset:2px}
@supports not selector(:popover-open){.full-size-open{display:none}}
.full-size:has(>.full-size-view:popover-open){width:min(100%,var(--full-size-width,100%));aspect-ratio:var(--full-size-ratio,auto)}
html:has(.full-size-view:popover-open){overflow:hidden}
.full-size-view:popover-open{position:fixed;inset:0;width:100%;height:100%;overflow:auto;overscroll-behavior:contain;background:var(--full-size-background,hsl(var(--background)))}
.full-size-view:popover-open .full-size-content{display:grid;place-items:center;width:max-content;min-width:100%;min-height:100%;padding:4rem 1.5rem;pointer-events:none}
.full-size-view:popover-open .full-size-content>*{position:relative;width:auto;max-width:none;max-height:none}
.full-size-view:popover-open .full-size-content img{width:auto;height:auto;max-width:none;max-height:none;border-radius:0;box-shadow:none;pointer-events:auto}
.full-size-view.full-size-fits:popover-open .full-size-content{width:100%;padding:0}
.full-size-view.full-size-fits:popover-open .full-size-content img{max-width:100vw;max-height:100vh;max-height:100dvh}
.full-size-view.full-size-grows:popover-open .full-size-content img{width:100vw;height:100vh;height:100dvh;padding:4rem 1.5rem;object-fit:contain;pointer-events:none}
.full-size-view:popover-open .full-size-around{display:block;position:fixed;inset:0;width:100%;height:100%;border:0;background:none;cursor:zoom-out;-webkit-tap-highlight-color:transparent}
.full-size-view:popover-open .full-size-close{display:block;position:fixed;top:max(.75rem,env(safe-area-inset-top));right:max(.75rem,env(safe-area-inset-right));min-height:2.75rem;padding:0 1.125rem;border:1px solid hsl(var(--background));border-radius:999px;background:hsl(var(--foreground));color:hsl(var(--background));font-size:.875rem;font-weight:500;cursor:pointer;box-shadow:0 2px 12px rgb(0 0 0/.25)}
@media print{.full-size-open{display:none}}
`;
