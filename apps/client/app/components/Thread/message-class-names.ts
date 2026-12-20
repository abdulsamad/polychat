/** How each side's text looks; the HTML export (`components/ThreadExport`) draws them the same. */
export const MESSAGE_CLASS_NAMES = {
  user: 'border-primary bg-primary text-primary-foreground shadow-[0_10px_28px_hsl(var(--primary)/0.18)]',
  // Replies read as the page itself, not a card, so they get the full column width.
  assistant: 'text-foreground !rounded-none !border-0 !bg-transparent !px-0 !py-0.5 !shadow-none',
} as const;
