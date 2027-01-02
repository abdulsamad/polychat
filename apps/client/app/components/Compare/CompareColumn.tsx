import { memo, useCallback } from 'react';
import { ChevronDownIcon, KeyRoundIcon, TrophyIcon, XIcon } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';

import { modelProviderLabels } from 'utils';
import type { ByokProvider } from '@/utils/byok-vault';
import { cn } from '@/utils';
import type { PythonUnavailable } from '@/utils/model-capabilities';
import type { IVideoMessage } from '@/store';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { ModelCombobox, ModelLogo, ModelRouteLogo } from '@/components/ModelCombobox';
import { PANE_MORPH_SPRING } from '@/components/Compare/pane-motion';
import type { CompareSlotSettings } from '@/utils/storage';
import {
  AnswerActions,
  AnswerBody,
  AnswerMetrics,
  AnswerNotes,
  AnswerStatus,
  AnswerStopButton,
  describeVariant,
  getDisplayLabel,
  type CompareAnswerProps,
} from '@/components/Compare/CompareAnswer';
import SlotSettingsPopover from '@/components/Compare/SlotSettingsPopover';
import Image from '@/components/Message/Image';
import Video from '@/components/Message/Video';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';

interface CompareColumnProps extends CompareAnswerProps {
  onStop: (columnId: string) => void;
  /** Saves a video card's own update (a resumed, expired or failed check) to the column. */
  onVideoChange: (columnId: string, video: IVideoMessage['video_url'], totalMs?: number) => void;
  /** Why the pane's next run can't use Python, for its settings. */
  pythonUnavailable?: PythonUnavailable;
  /** Opens the full screen viewer on this column. */
  onExpand: (columnId: string) => void;
  /** Shares the inline video's blob URL with the viewer, so it never downloads twice. */
  onVideoPlaybackChange: (columnId: string, url: string | undefined) => void;
  /** Pauses the inline video while the viewer is on top of it. */
  isViewerOpen: boolean;
  /** Position in the run, used to stagger the entrance by 40ms per column (capped). */
  index: number;
  /** The picker's list for swapping this pane's model; pass a stable (memoized) array. */
  modelOptions?: readonly ModelOption[];
  /** Turns the header name into the model picker, for swapping the model before the next run. */
  canPickModel?: boolean;
  onPickModel?: (columnId: string, model: string) => void;
  /** This pane's model, which decides the settings offered. */
  modelOption?: ModelOption;
  /** The pane's slot sample count, and the most it can take within the run's limits. */
  samples?: number;
  maxSamples?: number;
  /** This pane's model runs on the shared keys. */
  isShared?: boolean;
  /** Changes the pane's settings or samples for the next run (shown with the model picker). */
  onChangeSettings?: (
    columnId: string,
    next: { settings: CompareSlotSettings; samples: number }
  ) => void;
  onAddProviderKey?: (provider: ByokProvider) => void;
  /** Removes this pane's model from the comparison. */
  onRemove?: (columnId: string) => void;
  /** Shared with the pane's setup card so the model name travels between them. */
  nameLayoutId?: string;
  className?: string;
}

const CompareColumn = ({
  onStop,
  onVideoChange,
  pythonUnavailable,
  onExpand,
  onVideoPlaybackChange,
  isViewerOpen,
  index,
  modelOptions,
  canPickModel = false,
  onPickModel,
  modelOption,
  samples = 1,
  maxSamples = 1,
  isShared = false,
  onChangeSettings,
  onAddProviderKey,
  onRemove,
  nameLayoutId,
  className,
  ...answer
}: CompareColumnProps) => {
  const { column, isWinner, blindLetter, isIdentityHidden, isUnvotable, isMediaPruned } = answer;
  const shouldReduceMotion = useReducedMotion();
  const { id, model, modelLabel, provider, status, image, video } = column;
  const headingId = `compare-column-${id}`;
  const displayLabel = getDisplayLabel(answer);
  const isMedia = answer.outputType !== 'text';
  const variant = describeVariant(column);
  // The image editor keeps its own transform state, so it is keyed by the image it shows. A
  // pruned run has no media left to load, only the note below.
  const handlePlaybackChange = useCallback(
    (url: string | undefined) => onVideoPlaybackChange(id, url),
    [id, onVideoPlaybackChange]
  );
  const media = isMediaPruned ? null : image?.url || image?.fileId ? (
    <Image
      key={image.fileId ?? image.url}
      // The revised prompt could identify a blind model.
      image={isIdentityHidden ? { ...image, alt: '' } : image}
      model={displayLabel}
      onOpen={() => onExpand(id)}
    />
  ) : video ? (
    <Video
      id={id}
      video={video}
      model={model}
      onChange={(next, totalMs) => onVideoChange(id, next, totalMs)}
      onPlaybackUrlChange={handlePlaybackChange}
      isPaused={isViewerOpen}
      isCostHidden={isIdentityHidden}
    />
  ) : null;
  const isActive = status === 'waiting' || status === 'streaming';
  const canSwapModel = Boolean(
    canPickModel && modelOptions && onPickModel && !isIdentityHidden && !isActive
  );
  return (
    <Card
      role="group"
      aria-labelledby={headingId}
      aria-busy={isActive}
      data-answer
      tabIndex={-1}
      // Entrance runs once per run (columns remount with a new id). CSS keyframes run off the
      // main thread while four streams start; reduced motion keeps only the fade.
      style={{ animationDelay: `${Math.min(index, 3) * 40}ms` }}
      className={cn(
        'relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl bg-card/80 shadow-sm transition-[border-color,box-shadow] duration-200 ease-[var(--ease-out)] fill-mode-backwards animate-in fade-in-0 motion-safe:slide-in-from-bottom-2 motion-reduce:transition-none',
        'outline-none focus-visible:ring-2 focus-visible:ring-ring',
        isWinner && 'border-primary/70 shadow-[0_0_0_1px_hsl(var(--primary)/0.45)]',
        className
      )}>
      <header className="@container flex min-w-0 items-center gap-2 border-b border-border/70 px-3 py-2 lg:gap-3 lg:px-4 lg:py-3">
        {blindLetter && (
          <span
            aria-hidden="true"
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground">
            {blindLetter}
          </span>
        )}
        {/* Keyed by visibility, so the reveal after a blind vote resolves in like a focus pull,
            staggered with the columns. The model picker sits under the text as one tap target;
            it is never offered while a blind run hides names, since the picker marks the model. */}
        <div className="relative flex min-w-0 flex-1">
          {canSwapModel && modelOptions && onPickModel && (
            <ModelCombobox
              models={modelOptions}
              value={model}
              align="start"
              contentClassName="min-w-80"
              onAddProviderKey={onAddProviderKey}
              onValueChange={(next) => {
                if (next && next !== model) onPickModel(id, next);
              }}
              trigger={
                <button
                  type="button"
                  title={displayLabel}
                  aria-label={`${displayLabel}. Change model for the next run`}
                  className="absolute -inset-x-1.5 -inset-y-1 rounded-lg transition-colors duration-150 outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring"
                />
              }
            />
          )}
          <div
            key={isIdentityHidden ? 'hidden' : 'revealed'}
            style={blindLetter ? { animationDelay: `${Math.min(index, 3) * 40}ms` } : undefined}
            className={cn(
              'relative min-w-0 flex-1',
              canSwapModel && 'pointer-events-none',
              // Only the reveal animates; a hidden column already enters with its card.
              blindLetter &&
                !isIdentityHidden &&
                'duration-250 ease-[var(--ease-out)] fill-mode-backwards animate-in fade-in-0 motion-safe:blur-in-xs'
            )}>
            <h2
              id={headingId}
              className="flex min-w-0 items-center gap-1 text-sm font-semibold tracking-tight text-foreground"
              title={displayLabel}>
              {/* A mark would name the model, so it waits for the reveal like the name. */}
              {!isIdentityHidden && (
                <ModelLogo model={{ provider, text: modelLabel }} className="mr-1" />
              )}
              {/* Shares its layout id with the pane's setup card, so the name travels into the
                  header when the run starts. Never set while names are hidden. */}
              <motion.span
                layoutId={nameLayoutId}
                // Measured when the pane changes, not on every stream flush.
                layoutDependency={nameLayoutId}
                transition={{ layout: shouldReduceMotion ? { duration: 0 } : PANE_MORPH_SPRING }}
                className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">
                {displayLabel}
              </motion.span>
              {/* The name is the picker's trigger; the chevron says so. */}
              {canSwapModel && (
                <ChevronDownIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
              )}
            </h2>
            <p
              className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
              title={
                !isIdentityHidden && column.servedModelId
                  ? `Served by ${column.servedModelId}`
                  : undefined
              }>
              {isIdentityHidden ? (
                <span className="truncate">
                  {isUnvotable ? 'Turn Blind off to reveal' : 'Revealed after you vote'}
                </span>
              ) : (
                <>
                  <ModelRouteLogo model={{ provider, text: modelLabel }} className="size-3" />
                  <span className="truncate">
                    {modelProviderLabels[provider]}
                    {column.servedModelId && <> - served by {column.servedModelId}</>}
                  </span>
                  {/* Like the setup card's badge, but the visitor has no key, so it says what one adds. */}
                  {column.isFree !== undefined && (
                    <span
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[0.6875rem] font-medium',
                        column.isFree
                          ? 'bg-muted text-muted-foreground'
                          : 'bg-accent text-accent-foreground'
                      )}>
                      {!column.isFree && <KeyRoundIcon className="size-3" aria-hidden="true" />}
                      {column.isFree ? 'Free' : 'Needs a key'}
                    </span>
                  )}
                </>
              )}
            </p>
            {/* Settings and samples are part of the experiment design, so they show even in blind runs. */}
            {variant && <p className="truncate text-[0.6875rem] text-primary">{variant}</p>}
          </div>
        </div>
        {isWinner && (
          <TrophyIcon
            className="size-4 shrink-0 fill-primary/20 text-primary duration-200 ease-[var(--ease-out)] animate-in fade-in-0 motion-safe:zoom-in-90"
            aria-label="Voted best"
            role="img"
          />
        )}
        <AnswerStatus
          column={column}
          isIdentityHidden={isIdentityHidden}
          isMedia={isMedia}
          // The name needs the room in a narrow pane, where the "Not ranked" line has the word.
          labelClassName="@max-sm:sr-only"
        />
        <AnswerStopButton column={column} label={displayLabel} onStop={onStop} />
        {/* Settings for the next run stay reachable after a run, beside the model picker. */}
        {canSwapModel && onChangeSettings && (
          <SlotSettingsPopover
            label={displayLabel}
            model={modelOption}
            settings={column.settings}
            samples={samples}
            maxSamples={maxSamples}
            isShared={isShared}
            pythonUnavailable={pythonUnavailable}
            onChange={(next) => onChangeSettings(id, next)}
          />
        )}
        {onRemove && !isActive && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-mr-1.5 size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
            title="Remove from the comparison"
            aria-label={`Remove ${displayLabel} from the comparison`}
            onClick={() => onRemove(id)}>
            <XIcon />
          </Button>
        )}
      </header>

      <ScrollArea className="min-h-0 flex-1 [&_[data-radix-scroll-area-viewport]]:[overflow-anchor:none] [&_[data-radix-scroll-area-viewport]>div]:!block [&_[data-radix-scroll-area-viewport]>div]:w-full [&_[data-radix-scroll-area-viewport]>div]:min-w-0">
        <div className="flex min-w-0 flex-col gap-3 p-1.5 sm:p-2 lg:gap-4 lg:p-3">
          <AnswerBody {...answer} media={media} isHeld={isViewerOpen} />
          {/* On phones the metrics follow the answer, which would have little room above them. */}
          <div className="@container border-t border-border/70 px-2 pt-2.5 sm:hidden">
            <AnswerMetrics {...answer} />
          </div>
        </div>
      </ScrollArea>

      <footer className="flex min-w-0 flex-col gap-2 border-t border-border/70 px-3 py-2.5 lg:gap-3 lg:px-4 lg:py-3">
        <AnswerNotes {...answer} />
        <div className="@container hidden sm:block">
          <AnswerMetrics {...answer} />
        </div>
        <AnswerActions {...answer} hasMedia={Boolean(media)} onExpand={onExpand} />
      </footer>
    </Card>
  );
};

export default memo(CompareColumn);
