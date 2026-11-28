import { useEffect, useEffectEvent, useState, type RefObject } from 'react';

import { getAttachmentKind } from '@/utils';

/**
 * A file drag in progress. Browsers reveal each file's media type mid-drag, never its contents;
 * `mediaTypes` is null when they hide even that (Safari can report only "Files").
 */
export interface FileDrag {
  mediaTypes: string[] | null;
}

/** What a composer shows while files are dragged over the page. */
export interface FileDropState {
  refused: boolean;
  title: string;
  detail: string;
}

const hasFiles = (event: DragEvent) => Boolean(event.dataTransfer?.types.includes('Files'));

const readMediaTypes = (dataTransfer: DataTransfer) => {
  const types = Array.from(dataTransfer.items)
    .filter(({ kind }) => kind === 'file')
    .map(({ type }) => type);
  // An empty type means unknown, not unsupported: Chrome reports one for an image dragged from a
  // page, whose file only gets its real type at drop.
  return types.length && types.every(Boolean) ? types : null;
};

// Behind a dialog, sheet or inert page, the drag belongs to whatever is on top.
const isObscured = (element: HTMLElement | null) =>
  !element || Boolean(element.closest('[inert], [aria-hidden="true"]'));

const listFormat = new Intl.ListFormat('en', { type: 'conjunction' });

/** "images, videos, and documents" */
export const formatList = (items: readonly string[]) => listFormat.format(items);

/** Counts by kind, such as "2 images and 1 PDF". */
export const describeFiles = (mediaTypes: readonly string[]) => {
  const counts = new Map<string, number>();
  for (const mediaType of mediaTypes) {
    const label =
      mediaType === 'application/pdf' ? 'PDF' : (getAttachmentKind(mediaType) ?? 'file');
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return formatList(
    Array.from(counts, ([label, count]) => `${count} ${label}${count === 1 ? '' : 's'}`)
  );
};

/** The detail line for a drop: what will attach, what will be skipped, and what won't fit. */
export const summarizeDrop = (
  mediaTypes: readonly string[],
  canAttach: (mediaType: string) => boolean,
  room: number
) => {
  const usable = mediaTypes.filter(canAttach);
  const skipped = mediaTypes.filter((mediaType) => !canAttach(mediaType));
  const parts = [describeFiles(usable)];
  if (skipped.length) parts.push(`skipping ${describeFiles(skipped)}`);
  if (usable.length > room) parts.push(`room for ${room} more`);
  return { usable, skipped, detail: parts.join(', ') };
};

/**
 * Lets files dropped anywhere on the page land in `targetRef`'s composer. Returns the drag in
 * progress, or null. `canDrop` decides the cursor and whether a drop is handed to `onDrop`.
 */
const useFileDrop = (
  targetRef: RefObject<HTMLElement | null>,
  {
    canDrop,
    onDrop,
  }: {
    canDrop: (drag: FileDrag) => boolean;
    onDrop: (files: File[]) => void;
  }
) => {
  const [drag, setDrag] = useState<FileDrag | null>(null);
  const isDroppable = useEffectEvent(canDrop);
  const dropFiles = useEffectEvent(onDrop);

  useEffect(() => {
    // The elements the drag is over. A set, not a counter: a re-render can remove the element
    // under the pointer (a streaming reply, say), and a removed element never fires dragleave.
    const targets = new Set<EventTarget>();
    let current: FileDrag | null = null;

    const end = () => {
      targets.clear();
      current = null;
      setDrag(null);
    };

    // Owns file drags on the page, so the editor never inserts them or draws its drop cursor,
    // and the browser never navigates away to open the file.
    const claim = (event: DragEvent): event is DragEvent & { dataTransfer: DataTransfer } => {
      if (!hasFiles(event) || isObscured(targetRef.current)) return false;
      event.preventDefault();
      event.stopPropagation();
      if (!current) {
        current = { mediaTypes: readMediaTypes(event.dataTransfer!) };
        setDrag(current);
      }
      return true;
    };

    const handleDragEnter = (event: DragEvent) => {
      if (claim(event) && event.target) targets.add(event.target);
    };

    const handleDragOver = (event: DragEvent) => {
      if (!claim(event) || !current) return;
      event.dataTransfer.dropEffect = isDroppable(current) ? 'copy' : 'none';
    };

    const handleDragLeave = (event: DragEvent) => {
      if (!current) return;
      if (event.target) targets.delete(event.target);
      for (const target of targets) {
        if (target instanceof Node && !target.isConnected) targets.delete(target);
      }
      if (!targets.size) end();
    };

    const handleDrop = (event: DragEvent) => {
      if (!claim(event) || !current) return;
      const droppedDrag = current;
      // Copied now: the browser empties the file list once this event finishes.
      const files = Array.from(event.dataTransfer.files);
      end();
      if (files.length && isDroppable(droppedDrag)) dropFiles(files);
    };

    // No pointer events fire during a drag, so one arriving means the drag is over even if its
    // last event never reached the window.
    const handlePointer = () => {
      if (current) end();
    };

    const listeners = [
      ['dragenter', handleDragEnter],
      ['dragover', handleDragOver],
      ['dragleave', handleDragLeave],
      ['drop', handleDrop],
    ] as const;
    const pointerEvents = ['pointermove', 'pointerdown'] as const;
    for (const [type, listener] of listeners) {
      window.addEventListener(type, listener, { capture: true });
    }
    for (const type of pointerEvents) {
      window.addEventListener(type, handlePointer, { capture: true, passive: true });
    }
    return () => {
      for (const [type, listener] of listeners) {
        window.removeEventListener(type, listener, { capture: true });
      }
      for (const type of pointerEvents) {
        window.removeEventListener(type, handlePointer, { capture: true });
      }
    };
  }, [targetRef]);

  return drag;
};

export default useFileDrop;
