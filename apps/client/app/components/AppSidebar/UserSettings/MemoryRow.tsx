import { useEffect, useRef, type RefObject } from 'react';
import { PencilIcon, Trash2Icon } from 'lucide-react';

import { cn } from '@/utils';
import type { Memory, MemoryEdit } from '@/utils/memories';
import MemoryForm from '@/components/AppSidebar/UserSettings/MemoryForm';
import { Button } from '@/components/ui/button';

const iconButton =
  'size-8 shrink-0 text-muted-foreground hover:text-foreground pointer-coarse:size-11';

interface MemoryRowProps {
  memory: Memory;
  memories: readonly Memory[];
  /** Set while it is being changed. */
  edit?: MemoryEdit;
  isDeleted: boolean;
  isFull: boolean;
  /** From when a memory counts as added just now. */
  addingSince: RefObject<number>;
  onEdit: () => void;
  onEditChange: (text: string) => void;
  onEditSave: (text: string) => Promise<void>;
  onEditCancel: () => void;
  onDelete: () => void;
  onUndo: () => void;
}

/** A saved memory, its edit form, or its Undo once deleted, all in the same place in the list. */
const MemoryRow = ({
  memory,
  memories,
  edit,
  isDeleted,
  isFull,
  addingSince,
  onEdit,
  onEditChange,
  onEditSave,
  onEditCancel,
  onDelete,
  onUndo,
}: MemoryRowProps) => {
  const rowRef = useRef<HTMLLIElement>(null);
  // Not a CSS animation, which would play again each time its page of Settings is shown.
  useEffect(() => {
    if (memory.createdAt < addingSince.current) return;
    rowRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], 150);
  }, [addingSince, memory.createdAt]);

  return (
    <li
      ref={rowRef}
      className={cn(
        'rounded-lg border border-border/60',
        isDeleted ? 'border-dashed' : 'bg-(--glass-inset)',
        edit ? 'p-2' : 'flex items-center gap-1 py-1.5 pr-1.5 pl-3'
      )}>
      {edit ? (
        <MemoryForm
          memories={memories}
          id={memory.id}
          text={edit.text}
          onTextChange={onEditChange}
          onSave={onEditSave}
          onCancel={onEditCancel}
        />
      ) : (
        <>
          <p
            className={cn(
              'min-w-0 flex-1 py-1 text-sm [overflow-wrap:anywhere]',
              isDeleted && 'text-muted-foreground'
            )}>
            {isDeleted && <span className="sr-only">Deleted: </span>}
            <span className={cn(isDeleted && 'line-through')}>{memory.text}</span>
            {isDeleted && isFull && (
              <span className="block">To undo this, delete another memory first.</span>
            )}
          </p>
          {isDeleted ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              // As wide as the two it stands in for, so the text keeps its lines and height.
              className="w-[4.25rem] shrink-0 pointer-coarse:h-11 pointer-coarse:w-[5.75rem]"
              data-focus={`undo:${memory.id}`}
              aria-label={`Undo deleting: ${memory.text}`}
              disabled={isFull}
              onClick={onUndo}>
              Undo
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={iconButton}
                data-focus={`edit:${memory.id}`}
                title="Edit"
                aria-label={`Edit: ${memory.text}`}
                onClick={onEdit}>
                <PencilIcon className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={`${iconButton} hover:text-destructive`}
                title="Delete"
                aria-label={`Delete: ${memory.text}`}
                onClick={onDelete}>
                <Trash2Icon className="size-4" />
              </Button>
            </>
          )}
        </>
      )}
    </li>
  );
};

export default MemoryRow;
