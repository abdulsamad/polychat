import { useId, type ReactNode } from 'react';

import type { ContextMenuItem } from '@/components/ui/context-menu';
import type { DropdownMenuItem } from '@/components/ui/dropdown-menu';

interface ExportItemProps {
  /** Of the menu it is in. */
  Item: typeof ContextMenuItem | typeof DropdownMenuItem;
  format: string;
  children: ReactNode;
  onSelect: () => void;
}

/** A format in an Export menu, and below it what it is good for. */
const ExportItem = ({ Item, format, children, onSelect }: ExportItemProps) => {
  const id = useId();

  return (
    <Item
      className="flex-col items-start gap-0.5"
      aria-labelledby={`${id}-format`}
      aria-describedby={`${id}-use`}
      onSelect={onSelect}>
      <span id={`${id}-format`}>{format}</span>
      <span id={`${id}-use`} className="text-xs text-muted-foreground">
        {children}
      </span>
    </Item>
  );
};

export default ExportItem;
