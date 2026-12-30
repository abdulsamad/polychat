import type { FocusEvent, PointerEvent } from 'react';

/**
 * Lights up a source's row and every marker that cites it, in the same message. A DOM attribute
 * rather than state, so hovering never re-renders the reply.
 */
const highlightSource = (element: HTMLElement, on: boolean) => {
  const number = element.dataset.sourceNumber;
  const message = element.closest('article');
  if (!number || !message) return;
  for (const match of message.querySelectorAll(`[data-source-number="${number}"]`)) {
    match.toggleAttribute('data-highlighted', on);
  }
};

/** Mouse hover and keyboard focus only: a tap would light up and fade at once. */
export const highlightHandlers = {
  onPointerEnter: (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse') highlightSource(event.currentTarget, true);
  },
  onPointerLeave: (event: PointerEvent<HTMLElement>) => highlightSource(event.currentTarget, false),
  onFocus: (event: FocusEvent<HTMLElement>) => {
    if (event.currentTarget.matches(':focus-visible')) highlightSource(event.currentTarget, true);
  },
  onBlur: (event: FocusEvent<HTMLElement>) => highlightSource(event.currentTarget, false),
};

/** It is small, so a coarse pointer gets a larger invisible hit area around it. */
export const markerClassName =
  "relative mx-0.5 inline-flex h-[1.35em] min-w-[1.35em] -translate-y-[0.1em] items-center justify-center rounded-full border border-border/70 bg-muted px-1 align-middle text-[0.7em] leading-none font-medium tabular-nums text-muted-foreground no-underline transition-colors [-webkit-touch-callout:default] hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 data-[highlighted]:border-primary/60 data-[highlighted]:bg-primary/15 data-[highlighted]:text-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5 pointer-coarse:after:content-['']";

/** As wide and as tall as the steps of a reply, whose box looks the same. */
export const rowClassName =
  'flex min-h-9 w-full min-w-0 items-center gap-2 px-2.5 py-1.5 text-left text-xs text-foreground/85 transition-colors duration-150 [-webkit-touch-callout:default] hover:bg-accent/45 active:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 data-[highlighted]:bg-primary/10 pointer-coarse:min-h-11';

/** Holds a row's number or icon, so that the names line up. */
export const rowMarkClassName =
  'flex w-4.5 shrink-0 justify-center tabular-nums text-muted-foreground';

/** Two lines on a phone, where most titles need them. */
export const rowNameClassName =
  'line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere] sm:line-clamp-1';
