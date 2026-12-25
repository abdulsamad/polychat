import { useEffect, useEffectEvent, useState, type RefObject } from 'react';

import { EXCEL_MEDIA_TYPE, getAttachmentKind } from '@/utils';
import { pickDropTarget, type DropTargetCandidate } from '@/utils/file-drop-target';
import { getFormatToSaveAs } from '@/utils/read-attachments';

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
    // Most likely a CSV file. The name that would tell only comes with the drop.
    .map(({ type }) => (type === EXCEL_MEDIA_TYPE ? 'text/csv' : type));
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

/** What to do with a drag of Office files in older or other formats, which need saving as new ones. */
export const getOtherFormatDrop = (
  mediaTypes: readonly string[],
  canAttach: (mediaType: string) => boolean
): FileDropState | undefined => {
  const extension = getFormatToSaveAs(mediaTypes, canAttach);
  return extension
    ? {
        refused: true,
        title: `Save it as ${extension} first`,
        detail: 'Then drop the new file here.',
      }
    : undefined;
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

interface DropTarget {
  ref: RefObject<HTMLElement | null>;
  scope: DropTargetCandidate['scope'];
  canDrop: (drag: FileDrag) => boolean;
  onDrop: (files: File[]) => void;
  show: (drag: FileDrag | null) => void;
}

/**
 * One owner for every file drag on the page, shared by all drop targets. While files are dragged,
 * a clear shield covers the page and is the only thing under the pointer, so the drop always
 * reaches the window: never an iframe, or an element a re-render has since removed (a drop aimed
 * at one never reaches the window, and the browser opens the file instead). The shield is not
 * React state, so nothing a render does can take it away mid-drag. Every file drag is cancelled,
 * even where no target takes it, so a dropped file never replaces the app.
 */
const fileDrags = (() => {
  const targets: DropTarget[] = [];
  let listening = false;
  let shield: HTMLDivElement | null = null;
  let current: FileDrag | null = null;
  let active: DropTarget | null = null;
  let lastDragEventAt = 0;

  const pick = (point: { x: number; y: number }, drag: FileDrag) => {
    // What the pointer is over, under the shield.
    const under = document
      .elementsFromPoint(point.x, point.y)
      .find((element) => element !== shield);
    const index = pickDropTarget(
      targets.map(({ ref, scope, canDrop }) => {
        const element = ref.current;
        return {
          scope,
          available: Boolean(element?.isConnected) && !isObscured(element),
          under: Boolean(element && under && element.contains(under)),
          accepts: scope === 'page' || canDrop(drag),
        };
      })
    );
    return index < 0 ? null : targets[index];
  };

  const setActive = (target: DropTarget | null) => {
    if (target === active) return;
    active?.show(null);
    active = target;
    if (target && current) target.show(current);
  };

  const end = () => {
    shield?.remove();
    shield = null;
    current = null;
    setActive(null);
  };

  const begin = (dataTransfer: DataTransfer) => {
    current = { mediaTypes: readMediaTypes(dataTransfer) };
    shield = document.createElement('div');
    shield.setAttribute('aria-hidden', 'true');
    // Above everything, and taking the pointer even when a modal turned it off on the body.
    shield.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:auto;';
    document.body.append(shield);
  };

  // Owns file drags, so the editor never inserts them or draws its drop cursor.
  const handleDrag = (event: DragEvent) => {
    if (!hasFiles(event) || !event.dataTransfer) return;
    event.preventDefault();
    event.stopPropagation();
    lastDragEventAt = event.timeStamp;
    if (!current || !shield?.isConnected) begin(event.dataTransfer);
    const target = pick({ x: event.clientX, y: event.clientY }, current!);
    setActive(target);
    event.dataTransfer.dropEffect = target?.canDrop(current!) ? 'copy' : 'none';
  };

  // With the shield up, leaving it means leaving the window: where the browser names what the
  // drag moved onto, it is something above the shield (a full screen video), not outside. Leaves
  // from the page underneath only happen as the shield first appears.
  const handleDragLeave = (event: DragEvent) => {
    if (shield && event.target === shield && !event.relatedTarget) end();
  };

  const handleDrop = (event: DragEvent) => {
    if (!hasFiles(event) || !event.dataTransfer) return;
    event.preventDefault();
    event.stopPropagation();
    const drag = current ?? { mediaTypes: readMediaTypes(event.dataTransfer) };
    const target = pick({ x: event.clientX, y: event.clientY }, drag);
    // Copied now: the browser empties the file list once this event finishes.
    const files = Array.from(event.dataTransfer.files);
    end();
    if (target && files.length && target.canDrop(drag)) target.onDrop(files);
  };

  // Browsers fire no pointer events during a drag, and dragover at least every 350 ms (give or
  // take 200) while it holds still. A primary pointer event well after the last drag event means
  // the drag ended out of sight. A second finger on a tablet can touch down mid-drag.
  const handlePointer = (event: PointerEvent) => {
    if (current && event.isPrimary && event.timeStamp - lastDragEventAt > 600) end();
  };

  const listeners = [
    ['dragenter', handleDrag],
    ['dragover', handleDrag],
    ['dragleave', handleDragLeave],
    ['drop', handleDrop],
    ['dragend', end],
    ['pointermove', handlePointer],
    ['pointerdown', handlePointer],
  ] as const;

  const listen = () => {
    if (listening) return;
    listening = true;
    for (const [type, listener] of listeners) {
      window.addEventListener(type, listener as EventListener, { capture: true, passive: false });
    }
  };

  // A hot reload in development replaces this module: the old copy lets go of the page.
  import.meta.hot?.dispose(() => {
    end();
    for (const [type, listener] of listeners) {
      window.removeEventListener(type, listener as EventListener, { capture: true });
    }
  });

  return {
    /** Adds a target; the listeners stay once added, so no page ever opens a dropped file. */
    add(target: DropTarget) {
      listen();
      targets.push(target);
      return () => {
        targets.splice(targets.indexOf(target), 1);
        if (active === target) active = null;
      };
    },
  };
})();

/**
 * Lets files dropped on the page land in `targetRef`. A `page` target (a composer) takes files
 * dropped anywhere on the page; an `area` target (the sidebar) only those dropped on it, and wins
 * there. Returns the drag while it is this target's, or null. `canDrop` decides the cursor and
 * whether a drop is handed to `onDrop`.
 */
const useFileDrop = (
  targetRef: RefObject<HTMLElement | null>,
  {
    canDrop,
    onDrop,
    scope = 'page',
  }: {
    canDrop: (drag: FileDrag) => boolean;
    onDrop: (files: File[]) => void;
    scope?: DropTargetCandidate['scope'];
  }
) => {
  const [drag, setDrag] = useState<FileDrag | null>(null);
  const isDroppable = useEffectEvent(canDrop);
  const dropFiles = useEffectEvent(onDrop);

  useEffect(
    () =>
      fileDrags.add({
        ref: targetRef,
        scope,
        canDrop: (next) => isDroppable(next),
        onDrop: (files) => dropFiles(files),
        show: setDrag,
      }),
    [scope, targetRef]
  );

  return drag;
};

export default useFileDrop;
