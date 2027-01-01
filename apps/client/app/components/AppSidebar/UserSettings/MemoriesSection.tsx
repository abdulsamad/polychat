import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';
import { NotebookPenIcon } from 'lucide-react';

import { MAX_MEMORIES } from 'utils';

import { configAtom, enqueuePersistence, workspaceReadyAtom, type IConfig } from '@/store';
import {
  announceMemories,
  deleteAllMemoriesAtom,
  deletedMemoriesAtom,
  deleteMemoryAtom,
  loadMemoriesAtom,
  memoriesAtom,
  memoryDraftAtom,
  memoryEditsAtom,
  restoreMemoryAtom,
  saveMemoryAtom,
} from '@/store/memories';
import { cn } from '@/utils';
import {
  MEMORY_LIMIT_TEXT,
  MemoryProblemError,
  type DeletedMemory,
  type Memory,
} from '@/utils/memories';
import { describeSaveProblem, getFailedSaves } from '@/utils/save-status';
import DeleteMemoriesDialog from '@/components/AppSidebar/UserSettings/DeleteMemoriesDialog';
import MemoryForm from '@/components/AppSidebar/UserSettings/MemoryForm';
import MemoryRow from '@/components/AppSidebar/UserSettings/MemoryRow';
import InfoBox from '@/components/InfoBox';
import SettingsCard from '@/components/SettingsCard';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';

/** How many show before "Show all". */
const SHORT_LIST = 5;

const STORAGE_PROBLEM = 'Check that this browser allows site storage.';
/** For how long Undo takes no press, which may be the second of a double press on Delete. */
const UNDO_WAIT_MS = 400;

interface SwitchRowProps {
  title: string;
  description: string;
  more?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

const SwitchRow = ({ title, description, more, checked, disabled, onChange }: SwitchRowProps) => {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn(
        'flex items-center justify-between gap-3',
        disabled ? 'cursor-not-allowed' : 'cursor-pointer'
      )}>
      <span className="grid flex-1 gap-1.5">
        <span className="flex items-center gap-1">
          <span id={`${id}-title`} className="text-sm leading-tight font-medium">
            {title}
          </span>
          {more}
        </span>
        <span id={`${id}-description`} className="text-xs text-muted-foreground">
          {description}
        </span>
      </span>
      <Switch
        id={id}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </label>
  );
};

interface MemoriesSectionProps {
  sectionRef: RefObject<HTMLElement | null>;
  onSaved: () => void;
}

const MemoriesSection = ({ sectionRef, onSaved }: MemoriesSectionProps) => {
  const store = useStore();
  const [config, setConfig] = useAtom(configAtom);
  const loaded = useAtomValue(memoriesAtom);
  // Not on a page that opens no chats, such as the one for an unknown address.
  const workspaceReady = useAtomValue(workspaceReadyAtom);
  const [draft, setDraft] = useAtom(memoryDraftAtom);
  const loadMemories = useSetAtom(loadMemoriesAtom);
  const saveMemory = useSetAtom(saveMemoryAtom);
  const deleteMemory = useSetAtom(deleteMemoryAtom);
  const restoreMemory = useSetAtom(restoreMemoryAtom);
  const deleteAllMemories = useSetAtom(deleteAllMemoriesAtom);
  const [edits, setEdits] = useAtom(memoryEditsAtom);
  const [deleted, setDeleted] = useAtom(deletedMemoriesAtom);
  const addingSince = useRef(Infinity);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [problem, setProblem] = useState('');
  // Toasts are hidden from screen readers while Settings is open.
  const [status, setStatus] = useState('');
  /** What takes focus once it is on the page, by its `data-focus`: the first of these there is. */
  const nextFocus = useRef<string[]>([]);
  useEffect(() => {
    for (const name of nextFocus.current) {
      const target = sectionRef.current?.querySelector<HTMLElement>(
        `[data-focus="${CSS.escape(name)}"]`
      );
      if (!target) continue;
      nextFocus.current = [];
      // The form brings all of itself into view.
      target.focus({ preventScroll: name.startsWith('field:') });
      if (target instanceof HTMLTextAreaElement) {
        target.setSelectionRange(target.value.length, target.value.length);
      }
      return;
    }
  });

  const memories = Array.isArray(loaded) ? loaded : [];
  const isFull = memories.length >= MAX_MEMORIES;
  const savedIds = new Set(memories.map(({ id }) => id));
  // A deleted one keeps its place, and so does one another tab deleted while it is changed here.
  const gone = new Map<string, Memory>(
    [...deleted, ...edits].flatMap((memory) =>
      savedIds.has(memory.id) ? [] : [[memory.id, memory] as const]
    )
  );
  const rows = [...memories, ...gone.values()].sort((a, b) => b.createdAt - a.createdAt);
  const isLong = rows.length > SHORT_LIST;
  const openIds = new Set([...edits, ...deleted].map(({ id }) => id));
  const shownRows =
    isLong && !isExpanded
      ? rows.filter(({ id }, index) => index < SHORT_LIST || openIds.has(id))
      : rows;

  const without =
    (id: string) =>
    <T extends Memory>(list: T[]) =>
      list.filter((memory) => memory.id !== id);

  const flip = async (change: Partial<IConfig>) => {
    setConfig((current) => ({ ...current, ...change }));
    // Its save is queued by now. One that fails is reported by `SaveNotice`.
    await enqueuePersistence(async () => undefined);
    if (getFailedSaves().settings) return;
    announceMemories();
    onSaved();
  };

  const add = async (text: string) => {
    addingSince.current = Date.now();
    await saveMemory({ text });
    // Its field goes away once the list is full.
    if (memories.length + 1 >= MAX_MEMORIES) nextFocus.current = ['full'];
    // Not what was typed while it was being saved.
    setDraft((current) => (current === text ? '' : current));
    setStatus(`Added: ${text}`);
    onSaved();
  };

  const saveEdit = async (id: string, text: string) => {
    await saveMemory({ id, text });
    nextFocus.current = [`edit:${id}`, 'new', 'full'];
    setEdits(without(id));
    setStatus(`Saved: ${text}`);
    onSaved();
  };

  const startEdit = (memory: Memory) => {
    nextFocus.current = [`field:${memory.id}`];
    setEdits((current) => [...current, { ...memory, savedText: memory.text }]);
  };

  const cancelEdit = (id: string) => {
    nextFocus.current = [`edit:${id}`, 'new', 'full'];
    setEdits(without(id));
  };

  const remove = async (memory: Memory) => {
    setProblem('');
    // First, or its row would go and come back.
    setDeleted((current) => [...without(memory.id)(current), { ...memory, deletedAt: Date.now() }]);
    try {
      await deleteMemory(memory.id);
      nextFocus.current = [`undo:${memory.id}`];
      setStatus(`Deleted: ${memory.text}`);
      onSaved();
    } catch (error) {
      console.error('Failed to delete a memory', error);
      setDeleted(without(memory.id));
      setProblem(describeSaveProblem("Couldn't delete this memory.", error, STORAGE_PROBLEM));
    }
  };

  const undo = async ({ deletedAt, ...memory }: DeletedMemory) => {
    if (Date.now() - deletedAt < UNDO_WAIT_MS) return;
    setProblem('');
    try {
      await restoreMemory(memory);
      nextFocus.current = [`edit:${memory.id}`, 'new', 'full'];
      setDeleted(without(memory.id));
      setStatus(`Back again: ${memory.text}`);
      onSaved();
    } catch (error) {
      if (error instanceof MemoryProblemError) return setProblem(error.message);
      console.error('Failed to restore a memory', error);
      setProblem(describeSaveProblem("Couldn't bring it back.", error, STORAGE_PROBLEM));
    }
  };

  const removeAll = async () => {
    setProblem('');
    try {
      await deleteAllMemories();
      setStatus('All memories deleted.');
      onSaved();
    } catch (error) {
      console.error('Failed to delete all memories', error);
      setProblem(describeSaveProblem("Couldn't delete your memories.", error, STORAGE_PROBLEM));
    }
  };

  const retry = async () => {
    await loadMemories();
    // The button is gone if it worked.
    if (store.get(memoriesAtom) !== 'failed') sectionRef.current?.focus({ preventScroll: true });
  };

  return (
    <SettingsCard
      ref={sectionRef}
      icon={NotebookPenIcon}
      title="Memories"
      description="Tell PolyChat something once, and your chats know it."
      hasRows>
      {!workspaceReady ? (
        <p className="text-sm text-muted-foreground">Open a chat to see your memories.</p>
      ) : (
        <>
          <SwitchRow
            title="Use in chats"
            description="All of them go to your model's provider with each message."
            more={
              <InfoBox label="Where memories go">
                <dl className="grid gap-2.5 [&_dd]:text-muted-foreground [&_dt]:font-medium">
                  <div>
                    <dt>Where they are saved</dt>
                    <dd>Only in this browser.</dd>
                  </div>
                  <div>
                    <dt>Where they stay out</dt>
                    <dd>
                      Incognito chats, example chats, Compare, Grammar Corrector, and image and
                      video models.
                    </dd>
                  </div>
                </dl>
              </InfoBox>
            }
            checked={config.usesMemories}
            onChange={(usesMemories) => void flip({ usesMemories })}
          />
          <SwitchRow
            title="Also with free models"
            description="Off by default, as free services may use them."
            checked={config.usesMemories && config.sharesMemoriesWithFreeModels}
            disabled={!config.usesMemories}
            onChange={(sharesMemoriesWithFreeModels) => void flip({ sharesMemoriesWithFreeModels })}
          />
          <div className="grid gap-4">
            <p role="status" className="sr-only">
              {status}
            </p>
            {loaded === 'loading' ? (
              <p className="text-sm text-muted-foreground">Loading your memories...</p>
            ) : loaded === 'failed' ? (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <p role="alert" className="text-sm text-muted-foreground">
                  Your memories couldn't be loaded. {STORAGE_PROBLEM}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="pointer-coarse:h-11"
                  onClick={() => void retry()}>
                  Try again
                </Button>
              </div>
            ) : (
              <>
                {isFull ? (
                  <p
                    tabIndex={-1}
                    data-focus="full"
                    className="rounded-sm text-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {MEMORY_LIMIT_TEXT}
                  </p>
                ) : (
                  <MemoryForm
                    memories={memories}
                    text={draft}
                    onTextChange={setDraft}
                    onSave={add}
                  />
                )}
                {rows.length > 0 && (
                  <>
                    <ul className="grid gap-2.5" aria-label="Your memories">
                      {shownRows.map((memory) => {
                        const undoable = deleted.find(({ id }) => id === memory.id);
                        return (
                          <MemoryRow
                            key={memory.id}
                            memory={memory}
                            memories={memories}
                            edit={edits.find(({ id }) => id === memory.id)}
                            isDeleted={Boolean(undoable) && gone.has(memory.id)}
                            isFull={isFull}
                            addingSince={addingSince}
                            onEdit={() => startEdit(memory)}
                            onEditChange={(text) =>
                              setEdits((current) =>
                                current.map((other) =>
                                  other.id === memory.id ? { ...other, text } : other
                                )
                              )
                            }
                            onEditSave={(text) => saveEdit(memory.id, text)}
                            onEditCancel={() => cancelEdit(memory.id)}
                            onDelete={() => void remove(memory)}
                            onUndo={() => undoable && void undo(undoable)}
                          />
                        );
                      })}
                    </ul>
                    <div
                      className={cn(
                        'flex flex-wrap items-center gap-x-1 gap-y-1',
                        // In view at once, without moving the list.
                        problem && 'sticky bottom-0 bg-card'
                      )}>
                      <p
                        role={problem ? 'alert' : undefined}
                        className={cn(
                          'mr-auto text-xs text-muted-foreground tabular-nums',
                          problem && 'text-destructive'
                        )}>
                        {problem || `${memories.length} of ${MAX_MEMORIES} saved`}
                      </p>
                      {isLong && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="pointer-coarse:h-11"
                          aria-expanded={isExpanded}
                          onClick={() => setIsExpanded(!isExpanded)}>
                          {isExpanded ? 'Show fewer' : 'Show all'}
                        </Button>
                      )}
                      {memories.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:text-destructive pointer-coarse:h-11"
                          data-focus="delete-all"
                          onClick={() => setIsAsking(true)}>
                          Delete all
                        </Button>
                      )}
                    </div>
                  </>
                )}
              </>
            )}
            <DeleteMemoriesDialog
              open={isAsking}
              onOpenChange={setIsAsking}
              onDelete={removeAll}
              onReturnFocus={() =>
                (
                  sectionRef.current?.querySelector<HTMLElement>('[data-focus="delete-all"]') ??
                  sectionRef.current
                )?.focus({ preventScroll: true })
              }
            />
          </div>
        </>
      )}
    </SettingsCard>
  );
};

export default MemoriesSection;
