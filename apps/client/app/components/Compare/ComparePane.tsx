import {
  memo,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
  type Ref,
} from 'react';
import {
  AnimatePresence,
  motion,
  PresenceContext,
  useIsPresent,
  useReducedMotion,
} from 'motion/react';
import {
  AlertCircleIcon,
  ChevronDownIcon,
  KeyRoundIcon,
  SlidersHorizontalIcon,
  XIcon,
} from 'lucide-react';

import { modelProviderLabels } from 'utils';
import type { ByokProvider } from '@/utils/byok-vault';
import { cn } from '@/utils';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { describeSettings } from '@/utils/compare-settings';
import type { CompareSlotSettings } from '@/utils/storage';
import type { CompareSlot, SlotProblem } from '@/utils/compare-slots';
import type { PythonUnavailable } from '@/utils/model-capabilities';
import {
  getDisplayName,
  ModelCombobox,
  ModelLogo,
  ModelRouteLogo,
} from '@/components/ModelCombobox';
import SlotSettingsPopover from '@/components/Compare/SlotSettingsPopover';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  EASE_OUT,
  PANE_LAYOUT_SPRING,
  PANE_MORPH_SPRING,
  paneFrameLayoutId,
  paneNameLayoutId,
  usePaneOverview,
} from '@/components/Compare/pane-motion';

/**
 * Lets the pane alone decide when it has left. A name inside it that hands its layout id to the
 * next run's pane never reports that it is done, and the old pane would stay, invisible.
 */
const PaneContents = ({ children }: { children: ReactNode }) => {
  const presence = useContext(PresenceContext);
  const value = useMemo(
    () => presence && { ...presence, register: () => () => {}, onExitComplete: () => {} },
    [presence]
  );
  return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>;
};

interface ComparePaneProps {
  ref?: Ref<HTMLDivElement>;
  paneKey: string;
  /** A pane the user just added grows in; panes that appear with a run or the page do not. */
  animateIn: boolean;
  /**
   * Changes when the pane can have moved (its position or the pane count). Layout is measured
   * only then, not on every render, since the route re-renders on each stream flush.
   */
  layoutDependency: string;
  children: ReactNode;
}

/**
 * One column of the compare track. Sized by the track's breakpoints: a full screen on phones, two
 * at a time from `sm`, and sharing the row from `xl`. It enters only when the user adds it and
 * leaves with a fade only when the user removes it (AnimatePresence passes the removed key as
 * `custom`); every other change, such as a run replacing setup cards, is instant.
 *
 * Behind the content sits an invisible frame that the overview grid borrows: opening it, each
 * grid card grows out of its pane's frame; closing it, the frame flies back from its card and
 * fades once the pane's content is back.
 */
const ComparePane = ({ ref, paneKey, animateIn, layoutDependency, children }: ComparePaneProps) => {
  const shouldReduceMotion = useReducedMotion();
  const overview = usePaneOverview();
  const hidden = shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 };
  const isPresent = useIsPresent();
  const contentRef = useRef<HTMLDivElement>(null);
  // Focus moves to the pane that takes its place, rather than to the page.
  useLayoutEffect(() => {
    const pane = contentRef.current?.closest<HTMLElement>('[data-pane]');
    if (isPresent || !pane?.contains(document.activeElement)) return;
    const panes = Array.from(pane.parentElement!.querySelectorAll<HTMLElement>('[data-pane]'));
    const others = panes.filter((other) => !other.inert);
    others[Math.min(panes.indexOf(pane), others.length - 1)]?.focus({ preventScroll: true });
  }, [isPresent]);
  return (
    <motion.div
      ref={ref}
      data-pane={paneKey}
      inert={!isPresent}
      tabIndex={-1}
      layout="position"
      layoutDependency={layoutDependency}
      className="relative flex h-full min-h-0 w-full min-w-0 shrink-0 snap-start snap-always flex-col rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-[calc(50%-0.375rem)] lg:w-[calc(50%-0.5rem)] xl:w-auto xl:min-w-60 xl:flex-1"
      initial={animateIn ? hidden : false}
      animate={{ opacity: 1, scale: 1 }}
      variants={{
        exit: (removedKey: string | null) =>
          removedKey === paneKey
            ? { ...hidden, transition: { duration: 0.15, ease: EASE_OUT } }
            : { opacity: 0, transition: { duration: 0 } },
      }}
      exit="exit"
      transition={{
        duration: 0.25,
        ease: EASE_OUT,
        layout: shouldReduceMotion ? { duration: 0 } : PANE_LAYOUT_SPRING,
      }}>
      {/* Opacity is a plain style: panes rendered with the page sit in a presence that skips
          `initial`, so the frame's visibility follows the closing state instead. */}
      {!overview.isOpen && (
        <motion.div
          aria-hidden="true"
          layoutId={paneFrameLayoutId(paneKey)}
          layoutDependency={layoutDependency}
          layoutCrossfade={false}
          className="pointer-events-none absolute inset-0 rounded-2xl border bg-card shadow-sm transition-opacity duration-150 ease-[var(--ease-out)]"
          style={{ borderRadius: 16, opacity: overview.isClosing ? 1 : 0 }}
          transition={{ layout: shouldReduceMotion ? { duration: 0 } : PANE_MORPH_SPRING }}
        />
      )}
      <motion.div
        ref={contentRef}
        className="relative flex h-full min-h-0 min-w-0 flex-col"
        animate={{ opacity: overview.isOpen ? 0 : 1 }}
        transition={
          overview.isOpen
            ? { duration: 0.12, ease: EASE_OUT }
            : { duration: 0.2, ease: EASE_OUT, delay: overview.isClosing ? 0.15 : 0 }
        }>
        <PaneContents>{children}</PaneContents>
      </motion.div>
    </motion.div>
  );
};

interface PaneSetupCardProps {
  slot: CompareSlot;
  sample: number;
  /** Position in the track, for accessible names. */
  index: number;
  model?: ModelOption;
  /** The picker's list: every model, the ones that cannot run here shown locked. */
  options: readonly ModelOption[];
  problem?: SlotProblem;
  /** The list its model is in is still on its way. */
  isLoading: boolean;
  /** The model runs on the shared keys rather than the user's own. */
  isShared: boolean;
  pythonUnavailable?: PythonUnavailable;
  /** Another pane can run Python and this one can't, so say so before the run. */
  isWithoutPython: boolean;
  /** Attached files with pictures that this model won't get. */
  unseenPictureFiles: number;
  canEdit: boolean;
  canRemove: boolean;
  /** Highest sample count that still fits the run's column limits. */
  maxSamples: number;
  isPickerOpen: boolean;
  onPickerOpenChange: (paneKey: string, open: boolean) => void;
  onPickModel: (slotId: string, model: string) => void;
  onChangeSettings: (
    slotId: string,
    next: { settings: CompareSlotSettings; samples: number }
  ) => void;
  onRemove: (paneKey: string) => void;
  onAddProviderKey?: (provider: ByokProvider) => void;
  paneKey: string;
}

/**
 * A pane before it runs: the model it will ask, centered, as the picker's trigger. Settings and
 * samples sit under it, and a problem that blocks the run is explained right on the pane.
 */
export const PaneSetupCard = memo(
  ({
    slot,
    sample,
    index,
    model,
    options,
    problem,
    isLoading,
    isShared,
    pythonUnavailable,
    isWithoutPython,
    unseenPictureFiles,
    canEdit,
    canRemove,
    maxSamples,
    isPickerOpen,
    onPickerOpenChange,
    onPickModel,
    onChangeSettings,
    onRemove,
    onAddProviderKey,
    paneKey,
  }: PaneSetupCardProps) => {
    const shouldReduceMotion = useReducedMotion();
    const samples = slot.samples ?? 1;
    const name = model ? getDisplayName(model) : slot.model;
    const settingsSummary = describeSettings(slot.settings);
    const typeLabel =
      model && model.type !== 'text' ? (model.type === 'image' ? 'Image' : 'Video') : '';
    const meta = [model && modelProviderLabels[model.provider], typeLabel]
      .filter(Boolean)
      .join(' - ');

    return (
      <Card
        role="group"
        aria-label={`Pane ${index + 1}: ${name}`}
        className={cn(
          'relative flex h-full min-h-0 min-w-0 flex-col items-center justify-center gap-3 overflow-y-auto rounded-2xl bg-card/80 px-4 py-8 text-center shadow-sm transition-[border-color] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none',
          problem && 'border-destructive/60'
        )}>
        {canRemove && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute top-2 right-2 size-9 rounded-full text-muted-foreground hover:text-foreground"
            aria-label={`Remove ${name}${samples > 1 ? ` sample ${sample}` : ''}`}
            onClick={() => onRemove(paneKey)}>
            <XIcon className="size-4" />
          </Button>
        )}
        <ModelCombobox
          models={options}
          value={slot.model}
          open={isPickerOpen}
          onOpenChange={(open) => onPickerOpenChange(paneKey, open)}
          align="center"
          onAddProviderKey={onAddProviderKey}
          onValueChange={(next) => {
            if (next && next !== slot.model) onPickModel(slot.id, next);
          }}
          trigger={
            <button
              type="button"
              disabled={!canEdit}
              aria-label={`Pane ${index + 1}: ${name}. Change model`}
              className="group/model flex max-w-full min-w-0 flex-col items-center gap-2.5 rounded-2xl px-5 py-4 transition-[background-color,scale] duration-150 ease-[var(--ease-out)] outline-none focus-visible:ring-2 focus-visible:ring-ring hover:bg-muted/70 active:scale-[0.97] disabled:hover:bg-transparent disabled:active:scale-100 data-[state=open]:bg-muted/70 motion-reduce:transition-none motion-reduce:active:scale-100">
              <ModelLogo model={model} fallback={slot.model} className="size-12 text-2xl" />
              {/* A new pick settles in with a short blur; the first render is static. */}
              {/* The name also travels into the answer's header when the run starts, and back. */}
              <AnimatePresence initial={false}>
                <motion.span
                  key={slot.model}
                  layoutId={paneNameLayoutId(slot.id, sample)}
                  layoutDependency={paneKey}
                  initial={{ opacity: 0, filter: 'blur(3px)' }}
                  animate={{ opacity: 1, filter: 'blur(0px)' }}
                  transition={{
                    duration: 0.2,
                    ease: EASE_OUT,
                    layout: shouldReduceMotion ? { duration: 0 } : PANE_MORPH_SPRING,
                  }}
                  className="max-w-full text-xl font-semibold tracking-tight text-balance text-foreground sm:text-2xl">
                  {name}
                </motion.span>
              </AnimatePresence>
              <span className="flex flex-wrap items-center justify-center gap-1.5 text-xs text-muted-foreground">
                {/* The mark above is the maker's; OpenRouter's sits beside its own name here. */}
                {model && <ModelRouteLogo model={model} className="size-3.5" />}
                {meta}
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-medium',
                    isShared ? 'bg-muted text-muted-foreground' : 'bg-accent text-accent-foreground'
                  )}>
                  {!isShared && <KeyRoundIcon className="size-3" aria-hidden="true" />}
                  {isShared ? 'Free' : 'Your key'}
                </span>
              </span>
              {/* Says in words that the card is a picker, since a big name alone reads as a label. */}
              {canEdit && (
                <span
                  aria-hidden="true"
                  className="mt-0.5 inline-flex h-8 items-center gap-1 rounded-full border bg-(--glass-inset) pr-2.5 pl-3.5 text-xs font-medium text-foreground shadow-xs transition-[border-color] duration-150 ease-[var(--ease-out)] group-hover/model:border-primary/50 group-data-[state=open]/model:border-primary/50 motion-reduce:transition-none">
                  Change
                  <ChevronDownIcon className="size-3.5 text-muted-foreground" />
                </span>
              )}
            </button>
          }
        />
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          <SlotSettingsPopover
            label={name}
            model={model}
            settings={slot.settings}
            samples={samples}
            maxSamples={maxSamples}
            isShared={isShared}
            pythonUnavailable={pythonUnavailable}
            disabled={!canEdit}
            onChange={(next) => onChangeSettings(slot.id, next)}
            trigger={
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!canEdit}
                aria-label={`Settings for ${name}: ${settingsSummary || 'default settings'}`}
                className="h-8 max-w-full gap-1.5 rounded-full px-3 text-xs font-medium">
                <SlidersHorizontalIcon className="size-3.5" />
                <span className="truncate">{settingsSummary || 'Default settings'}</span>
              </Button>
            }
          />
          {samples > 1 && (
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground tabular-nums">
              Sample {sample} of {samples}
            </span>
          )}
        </div>
        {isLoading && (
          <p className="max-w-64 text-xs text-pretty text-muted-foreground">
            Loading this model...
          </p>
        )}
        {isWithoutPython && !problem && !isLoading && (
          <p className="max-w-64 text-xs text-pretty text-muted-foreground">
            No Python:{' '}
            {isShared
              ? "free models can't run it themselves."
              : pythonUnavailable === 'profile'
                ? "this profile doesn't run it."
                : "this model can't run it."}
          </p>
        )}
        {unseenPictureFiles > 0 && !problem && !isLoading && (
          <p className="max-w-64 text-xs text-pretty text-muted-foreground">
            Won&apos;t see the pictures in your {unseenPictureFiles === 1 ? 'file' : 'files'}.
          </p>
        )}
        {/* Not a live region: the banner above the composer already announces the problem. */}
        {problem && (
          <p className="flex max-w-72 items-start gap-1.5 rounded-xl bg-destructive/10 px-3 py-2 text-left text-xs text-destructive duration-200 ease-[var(--ease-out)] animate-in fade-in-0">
            <AlertCircleIcon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            <span>
              <span className="font-medium">{problem.title}</span> {problem.hint}
            </span>
          </p>
        )}
      </Card>
    );
  }
);
PaneSetupCard.displayName = 'PaneSetupCard';

export default ComparePane;
