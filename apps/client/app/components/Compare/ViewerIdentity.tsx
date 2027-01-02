import { TrophyIcon } from 'lucide-react';

import { modelProviderLabels } from 'utils';
import { cn } from '@/utils';
import type { CompareColumnState } from '@/hooks/useCompareRun';
import { ModelLogo, ModelRouteLogo } from '@/components/ModelCombobox';

interface ViewerIdentityProps {
  column: CompareColumnState;
  /** The display label: only a letter while a blind run hides the model. */
  label: string;
  isBlind: boolean;
  isHidden: boolean;
  /** The run has ended with nothing to vote on. */
  isUnvotable: boolean;
  isWinner: boolean;
  /** What tells apart two panes of one model. */
  variant?: string;
}

/** Whose result it is, in the full screen view. */
const ViewerIdentity = ({
  column,
  label,
  isBlind,
  isHidden,
  isUnvotable,
  isWinner,
  variant,
}: ViewerIdentityProps) => (
  <div
    // Keyed by visibility, so the reveal after a blind vote resolves in once.
    key={isHidden ? 'hidden' : 'revealed'}
    className={cn(
      'min-w-0',
      isBlind &&
        !isHidden &&
        'duration-250 ease-[var(--ease-out)] animate-in fade-in-0 motion-safe:blur-in-xs'
    )}>
    <p className="flex min-w-0 items-center gap-1.5 text-sm font-semibold tracking-tight text-foreground">
      {/* A mark would name the model, so it waits for the reveal like the name. */}
      {!isHidden && <ModelLogo model={{ provider: column.provider, text: column.modelLabel }} />}
      <span className="truncate" title={label}>
        {label}
      </span>
      {isWinner && (
        <TrophyIcon
          className="size-3.5 shrink-0 fill-primary/20 text-primary"
          role="img"
          aria-label="Voted best"
        />
      )}
    </p>
    <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
      {isHidden ? (
        <span className="truncate">
          {isUnvotable ? 'Turn Blind off to reveal' : 'Revealed after you vote'}
        </span>
      ) : (
        <>
          <ModelRouteLogo
            model={{ provider: column.provider, text: column.modelLabel }}
            className="size-3"
          />
          <span className="truncate">{modelProviderLabels[column.provider]}</span>
        </>
      )}
      {variant && <span className="min-w-0 truncate text-primary">{variant}</span>}
    </p>
  </div>
);

export default ViewerIdentity;
