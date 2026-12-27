import type { FocusEvent, PointerEvent } from 'react';

/**
 * Lights up a source's pill and every marker that cites it, in the same message. A DOM attribute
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

export const pillClassName =
  'flex min-h-7 pointer-coarse:min-h-11 [-webkit-touch-callout:default] max-w-[min(20rem,100%)] items-center gap-1.5 rounded-full border border-border/70 bg-background/70 px-2.5 py-1 text-xs text-foreground/85 shadow-sm transition-colors hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 data-[highlighted]:border-primary/60 data-[highlighted]:bg-primary/10';
