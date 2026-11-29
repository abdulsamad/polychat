import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronDownIcon } from 'lucide-react';
import { toast } from 'sonner';

import type { ByokProvider } from '@/utils/byok-vault';
import { cn } from '@/utils';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { MAX_COMPARE_MODELS, MAX_SHARED_COMPARE_MODELS } from '@/utils/compare-slots';
import { getDisplayName, getModelInitial, ModelMultiPicker } from '@/components/ModelCombobox';
import { EASE_OUT } from '@/components/Compare/pane-motion';
import { Button } from '@/components/ui/button';

/** Avatars shown on the button; the count covers the rest. */
const MAX_AVATARS = 3;
/** How long a refused tick explains itself before the usual note returns. */
const NOTICE_MS = 3000;

interface CompareModelsPickerProps {
  /** The picker's list; models that cannot run here stay visible but locked. */
  options: readonly ModelOption[];
  /**
   * The models in the comparison by name, each once, in slot order. Never pane order: a blind
   * run's panes are shuffled, and the avatars must not map onto them.
   */
  picked: readonly string[];
  findModel: (name: string) => ModelOption | undefined;
  /** Columns the comparison fills (samples count), which the limits apply to. */
  columns: number;
  sharedColumns: number;
  /** Why the models cannot change right now, such as a run in progress. */
  disabledReason?: string;
  /** An unvoted blind run is shown: the button names no models and shows no avatars. */
  hideIdentity?: boolean;
  /** What blocks the current picks from running, such as mixed model types. */
  problem?: string;
  /** Why toggling a model would break a limit, or nothing when it fits. */
  getBlocker: (model: string) => string | undefined;
  onToggle: (model: string) => void;
  onOpenChange?: (open: boolean) => void;
  onAddProviderKey?: (provider: ByokProvider) => void;
}

/**
 * The comparison's models in one place: a button in the composer that names them, opening a
 * checklist where ticking a model adds its pane and unticking removes it. Each pane still swaps
 * its own model in place.
 */
const CompareModelsPicker = ({
  options,
  picked,
  findModel,
  columns,
  sharedColumns,
  disabledReason,
  hideIdentity = false,
  problem,
  getBlocker,
  onToggle,
  onOpenChange,
  onAddProviderKey,
}: CompareModelsPickerProps) => {
  const shouldReduceMotion = useReducedMotion();
  const [notice, setNotice] = useState<{ text: string; id: number }>();
  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(undefined), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const pickedModels = picked.map((name) => {
    const model = findModel(name);
    return {
      name,
      label: model ? getDisplayName(model) : name,
      initial: model ? getModelInitial(model) : name.charAt(0).toUpperCase(),
    };
  });
  const labels = pickedModels.map(({ label }) => label).join(', ');
  const selected = new Set(picked);
  // A picked model that can no longer run (a saved run's model, a removed key) stays tickable,
  // so it can be unticked here; once unticked it is locked like any other.
  const listModels = options.map((model) =>
    model.disabled && selected.has(model.name) ? { ...model, disabled: false } : model
  );
  const status =
    notice?.text ??
    problem ??
    (sharedColumns > 0
      ? `${sharedColumns} of ${MAX_SHARED_COMPARE_MODELS} shared models in use.`
      : 'Tick a model to add its pane.');

  return (
    <ModelMultiPicker
      models={listModels}
      values={selected}
      disabled={Boolean(disabledReason)}
      title="Choose models"
      description="Tick a model to add its pane, untick it to remove the pane."
      summary={
        <span className="shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
          {columns} of {MAX_COMPARE_MODELS}
        </span>
      }
      status={
        // Present while the picker is open, so a refused tick is announced as it happens.
        <p role="status" className={cn('line-clamp-2', (notice || problem) && 'text-destructive')}>
          <span
            key={notice?.id ?? 'note'}
            className="duration-150 ease-[var(--ease-out)] animate-in fade-in-0">
            {status}
          </span>
        </p>
      }
      onToggle={(name) => {
        const blocker = getBlocker(name);
        setNotice(blocker ? { text: blocker, id: Date.now() } : undefined);
        if (!blocker) onToggle(name);
      }}
      onOpenChange={(open) => {
        if (!open) setNotice(undefined);
        onOpenChange?.(open);
      }}
      onAddProviderKey={onAddProviderKey}
      trigger={
        // Not natively disabled: a disabled button takes no pointer or focus, so its reason
        // could never be read. A press says why instead, and the picker refuses to open.
        <Button
          type="button"
          variant="outline"
          aria-disabled={disabledReason ? true : undefined}
          title={disabledReason ?? (hideIdentity ? undefined : `Models: ${labels}`)}
          aria-label={
            hideIdentity
              ? `${columns} models. Change models`
              : `${columns} models: ${labels}. Change models`
          }
          aria-description={disabledReason}
          onClick={disabledReason ? () => toast(disabledReason) : undefined}
          className={cn(
            'h-9 max-w-full min-w-0 gap-2 rounded-full pr-2.5 pl-1.5 text-sm font-medium active:scale-[0.97] data-[state=open]:bg-accent data-[state=open]:text-accent-foreground',
            hideIdentity && 'pl-3',
            disabledReason && 'opacity-50 active:scale-100'
          )}>
          <span aria-hidden="true" className="flex shrink-0 -space-x-1.5 empty:hidden">
            {/* A newly picked model's avatar settles in; the first paint and removals are instant. */}
            <AnimatePresence initial={false}>
              {(hideIdentity ? [] : pickedModels.slice(0, MAX_AVATARS)).map(({ name, initial }) => (
                <motion.span
                  key={name}
                  className="flex size-6 items-center justify-center rounded-full border-2 border-background bg-accent text-[0.625rem] font-semibold text-accent-foreground"
                  initial={
                    shouldReduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'scale(0.6)' }
                  }
                  animate={{ opacity: 1, transform: 'scale(1)' }}
                  transition={{ duration: 0.18, ease: EASE_OUT }}>
                  {initial}
                </motion.span>
              ))}
            </AnimatePresence>
          </span>
          <span className="truncate tabular-nums">{columns} models</span>
          <ChevronDownIcon className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
        </Button>
      }
    />
  );
};

export default CompareModelsPicker;
