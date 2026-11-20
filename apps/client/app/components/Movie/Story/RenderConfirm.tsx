import { ChevronDownIcon, TriangleAlertIcon } from 'lucide-react';

import type { MovieAsset, MovieRenderPlan, MovieScene, MovieStory } from 'utils';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { AssetThumb } from '../AssetMedia';
import { formatEstimate, formatUsd, ResponsiveSheet } from '../shared';
import { modelShortName, tierLabels } from './TakeCard';

export interface PendingRender {
  /** The scene as planned, including unsaved edits that were flushed before planning. */
  scene: MovieScene;
  sceneTitle: string;
  plan: MovieRenderPlan;
  seedNote: string;
  /** Set when "Decide for me" let the render go ahead with open issues. */
  overridden: boolean;
}

/**
 * The last stop before money is spent: the model, the settings, every reference in the order it
 * is sent, the exact prompt and the estimate against the story budget.
 */
const RenderConfirm = ({
  pending,
  story,
  assets,
  onOpenChange,
  onConfirm,
}: {
  pending: PendingRender | null;
  story: MovieStory;
  assets: ReadonlyMap<string, MovieAsset>;
  onOpenChange: (open: boolean) => void;
  onConfirm: (pending: PendingRender) => void;
}) => {
  const plan = pending?.plan;
  const estimate = plan?.estimate;
  const after = plan && estimate?.usd !== undefined ? plan.spent + estimate.usd : undefined;
  const notes = plan?.issues.filter(({ level }) => level !== 'hard') ?? [];

  return (
    <ResponsiveSheet
      open={Boolean(pending)}
      onOpenChange={onOpenChange}
      title={plan ? `${tierLabels[plan.tier]} of "${pending.sceneTitle}"` : 'Render'}
      description="Check what is sent and what it costs. Nothing is sent until you confirm."
      footer={
        pending && (
          <>
            <Button
              type="button"
              variant="ghost"
              className="h-11 sm:h-9"
              onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="button" className="h-11 sm:h-9" onClick={() => onConfirm(pending)}>
              {pending.overridden ? 'Render anyway' : 'Render'} for{' '}
              {estimate ? formatEstimate(estimate) : ''}
            </Button>
          </>
        )
      }>
      {plan && estimate && (
        <>
          <section className="rounded-xl bg-muted/60 p-4" aria-label="Cost">
            <p className="text-2xl font-semibold tracking-tight tabular-nums">
              {formatEstimate(estimate)}
            </p>
            <p className="mt-1 text-sm text-muted-foreground tabular-nums">
              {after === undefined
                ? ''
                : story.budget !== undefined
                  ? `Story spend after this: ${formatUsd(after)} of ${formatUsd(story.budget)}`
                  : `Story spend after this: ${formatUsd(after)}`}
            </p>
            {estimate.usd !== undefined && estimate.isUpperBound && (
              <p className="mt-1 text-xs text-muted-foreground">
                The provider lists several prices; this is the highest that could apply.
              </p>
            )}
          </section>

          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Model</dt>
            <dd className="truncate font-medium">
              {plan.settings.model && modelShortName(plan.settings.model)}
            </dd>
            <dt className="text-muted-foreground">Clip</dt>
            <dd className="tabular-nums">
              {[
                plan.tier !== 'preview' && `${plan.settings.durationSec}s`,
                plan.settings.aspectRatio,
                plan.tier !== 'preview' && plan.settings.resolution,
                plan.tier !== 'preview' &&
                  (plan.settings.generateAudio ? 'with audio' : 'no audio'),
              ]
                .filter(Boolean)
                .join(' - ')}
            </dd>
            <dt className="text-muted-foreground">Seed</dt>
            <dd>{pending.seedNote}</dd>
          </dl>

          <section className="flex flex-col gap-2" aria-label="Images sent">
            <h3 className="text-sm font-medium">
              {plan.references[0]?.role === 'first-frame'
                ? 'Start frame - the video begins on this exact image'
                : plan.references.length
                  ? `${plan.references.length} reference ${plan.references.length === 1 ? 'image' : 'images'}, in this order`
                  : 'No reference images'}
            </h3>
            {plan.references.length > 0 && (
              <ol className="flex flex-wrap gap-2">
                {plan.references.map((reference, index) => {
                  const asset = assets.get(reference.assetId);
                  return (
                    <li key={reference.assetId} className="relative w-16">
                      <AssetThumb asset={asset} className="w-16" />
                      <span className="absolute top-1 left-1 rounded bg-background/85 px-1 text-[10px] font-semibold tabular-nums">
                        {index + 1}
                      </span>
                      <span className="mt-1 block truncate text-[11px] text-muted-foreground">
                        {asset?.name}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          {notes.length > 0 && (
            <ul className="flex flex-col gap-1.5" aria-label="Notes">
              {notes.map((issue) => (
                <li key={issue.code + issue.message} className="flex gap-2 text-sm">
                  <TriangleAlertIcon
                    className={
                      issue.level === 'error'
                        ? 'mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400'
                        : 'mt-0.5 size-4 shrink-0 text-muted-foreground'
                    }
                    aria-hidden="true"
                  />
                  <span>{issue.message}</span>
                </li>
              ))}
            </ul>
          )}

          <Collapsible>
            <CollapsibleTrigger className="group flex items-center gap-1 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <ChevronDownIcon
                className="size-4 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
                aria-hidden="true"
              />
              Prompt ({plan.prompt.length.toLocaleString()} characters)
            </CollapsibleTrigger>
            <CollapsibleContent>
              <pre className="mt-2 max-h-72 overflow-auto rounded-lg border border-border bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
                {plan.prompt}
              </pre>
            </CollapsibleContent>
          </Collapsible>
        </>
      )}
    </ResponsiveSheet>
  );
};

export default RenderConfirm;
