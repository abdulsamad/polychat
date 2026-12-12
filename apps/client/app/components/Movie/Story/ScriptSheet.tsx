import { ClockIcon, TriangleAlertIcon, XIcon } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';

import {
  assistBlockedReason,
  buildSceneSplitRequest,
  buildScriptDraftRequest,
  canRunAutomatically,
  findAssistGaps,
  formatScript,
  mergeAiSettings,
  parseSceneSplit,
  parseScriptDraft,
  resolveAiBehaviour,
  sceneFromSuggestion,
  type MovieAiCall,
  type MovieAiDecision,
  type MovieAssistContext,
  type MovieScene,
  type MovieSceneSuggestion,
  type MovieScriptDraft,
  type MovieStory,
  type MovieTextPrice,
  type MovieWorld,
} from 'utils';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import useMovieAssist from '@/hooks/useMovieAssist';
import type { MovieUniverseData, MovieUniverseState } from '@/hooks/useMovieUniverse';
import { EditorSheet, reportMovieError } from '../shared';
import { AssistPanel } from './AssistPanel';

/** "AI chose" notes, each removable once read. */
export const AiChoices = ({
  decisions,
  onRemove,
}: {
  decisions: ReadonlyArray<Pick<MovieAiDecision, 'field' | 'value'> & { id?: string }>;
  onRemove?: (index: number) => void;
}) =>
  decisions.length ? (
    <ul className="flex flex-wrap gap-1.5" aria-label="AI chose">
      {decisions.map((decision, index) => (
        <li
          key={decision.id ?? index}
          className="flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
          <span>
            AI chose: {decision.field} = <span className="text-foreground">{decision.value}</span>
          </span>
          {onRemove && (
            <button
              type="button"
              className="-mr-1 flex size-6 items-center justify-center rounded-full hover:bg-background focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label={`Dismiss: ${decision.field} = ${decision.value}`}
              onClick={() => onRemove(index)}>
              <XIcon className="size-3" aria-hidden="true" />
            </button>
          )}
        </li>
      ))}
    </ul>
  ) : null;

const nameOf = (world: MovieWorld, characterId: string) =>
  world.characters.find(({ id }) => id === characterId)?.name ?? 'Someone';

/** Suggested scenes as cards to tick. Nothing is added until "Add". */
const SceneSuggestions = ({
  suggestions,
  world,
  onAdd,
  onDiscard,
}: {
  suggestions: MovieSceneSuggestion[];
  world: MovieWorld;
  onAdd: (chosen: MovieSceneSuggestion[]) => Promise<void>;
  onDiscard: () => void;
}) => {
  const [chosen, setChosen] = useState(() => suggestions.map((_, index) => index));
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col gap-2">
        {suggestions.map((suggestion, index) => {
          const place = world.locations.find(({ id }) => id === suggestion.locationId);
          const checked = chosen.includes(index);
          return (
            <li key={index}>
              <label className="flex gap-3 rounded-lg border border-border p-3 has-focus-visible:ring-2 has-focus-visible:ring-ring">
                <Checkbox
                  className="mt-0.5"
                  checked={checked}
                  aria-label={`Add scene: ${suggestion.title}`}
                  onCheckedChange={(value) =>
                    setChosen(
                      value === true
                        ? [...chosen, index].sort((a, b) => a - b)
                        : chosen.filter((entry) => entry !== index)
                    )
                  }
                />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium">{suggestion.title}</span>
                    <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground tabular-nums">
                      <ClockIcon className="size-3" aria-hidden="true" />
                      {suggestion.durationSec}s
                    </span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {[
                      place?.name,
                      suggestion.cast
                        .map(({ characterId }) => nameOf(world, characterId))
                        .join(', '),
                      suggestion.chainFromPrevious && 'continues the previous scene',
                    ]
                      .filter(Boolean)
                      .join(' - ')}
                  </span>
                  <span className="line-clamp-3 text-sm">{suggestion.action}</span>
                  {suggestion.dialogue.length > 0 && (
                    <span className="text-xs text-muted-foreground">
                      {suggestion.dialogue.length}{' '}
                      {suggestion.dialogue.length === 1 ? 'line' : 'lines'}:{' '}
                      {suggestion.dialogue
                        .map(({ characterId, line }) => `${nameOf(world, characterId)}: ${line}`)
                        .join(' / ')}
                    </span>
                  )}
                  {suggestion.tooLong && (
                    <span className="flex gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                      <TriangleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                      The dialogue is longer than the longest clip. Trim it after adding.
                    </span>
                  )}
                  <AiChoices decisions={suggestion.decisions} />
                </span>
              </label>
            </li>
          );
        })}
      </ol>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={onDiscard}>
          Discard
        </Button>
        <Button
          type="button"
          className="h-11 sm:h-9"
          disabled={!chosen.length || adding}
          onClick={async () => {
            setAdding(true);
            try {
              await onAdd(chosen.map((index) => suggestions[index]));
            } finally {
              setAdding(false);
            }
          }}>
          Add {chosen.length} {chosen.length === 1 ? 'scene' : 'scenes'}
        </Button>
      </div>
    </div>
  );
};

/**
 * The story written out. The AI can draft it from the logline and split it into scenes; both
 * are suggestions, and nothing is saved or added until the user says so.
 */
export const ScriptSheet = ({
  open,
  onOpenChange,
  story,
  scenes,
  data,
  movie,
  spent,
  apiKey,
  getPrice,
  durations,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  story: MovieStory;
  scenes: readonly MovieScene[];
  data: MovieUniverseData;
  movie: MovieUniverseState;
  spent: number;
  apiKey: string;
  getPrice: (model: string) => MovieTextPrice | undefined;
  /** Clip lengths the draft model supports. */
  durations: readonly number[];
}) => {
  const scriptId = useId();
  const [script, setScript] = useState(story.script ?? '');
  const [decisions, setDecisions] = useState<MovieAiDecision[]>(story.aiDecisions ?? []);
  const { universe, world } = data;
  const ctx: MovieAssistContext = { universe, world, story, scenes };
  const model = mergeAiSettings(universe.ai, story.aiOverride).textModel;
  const recordCall = (call: MovieAiCall) =>
    movie.updateStory(story.id, (current) => ({
      ...current,
      aiCalls: [...(current.aiCalls ?? []), call],
    }));
  const shared = { universe, story, apiKey, getPrice, spent, recordCall };

  const draft = useMovieAssist<MovieScriptDraft>({
    ...shared,
    spec: {
      feature: 'scriptDraft',
      ctx,
      model,
      questions: (notes) => findAssistGaps('scriptDraft', ctx, { notes }),
      build: (input) => buildScriptDraftRequest({ ctx, ...input }),
      parse: (output) => parseScriptDraft(output, world),
    },
  });
  const split = useMovieAssist<MovieSceneSuggestion[]>({
    ...shared,
    spec: {
      feature: 'sceneSplit',
      ctx,
      model,
      questions: (notes) => findAssistGaps('sceneSplit', ctx, { notes }),
      build: (input) => buildSceneSplitRequest({ ctx, ...input, script, durations }),
      parse: (output) => {
        const suggestions = parseSceneSplit(output, ctx, durations);
        return suggestions.length ? suggestions : null;
      },
    },
  });
  const draftBlocked = assistBlockedReason('scriptDraft', ctx, {
    model,
    hasApiKey: Boolean(apiKey),
  });
  const splitBlocked = assistBlockedReason('sceneSplit', ctx, {
    model,
    hasApiKey: Boolean(apiKey),
    script,
  });

  // Assists set to run on their own start when the sheet opens, if there is work for them.
  useEffect(() => {
    const behaviour = resolveAiBehaviour(universe, story);
    if (!script.trim() && story.logline.trim() && !draftBlocked) {
      if (canRunAutomatically(behaviour, 'scriptDraft')) draft.start({ automatic: true });
    } else if (script.trim() && !scenes.length && !splitBlocked) {
      if (canRunAutomatically(behaviour, 'sceneSplit')) split.start({ automatic: true });
    }
    // Once per opening: the parent mounts a fresh sheet each time.
  }, []);

  const scriptChanged = script !== (story.script ?? '');
  const decisionsChanged = JSON.stringify(decisions) !== JSON.stringify(story.aiDecisions ?? []);
  const withScript = (current: MovieStory): MovieStory => ({
    ...current,
    script,
    aiDecisions: decisions,
  });

  return (
    <EditorSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Script"
      description="Write the story out in your own words, or draft it with AI. Then split it into scenes."
      dirty={scriptChanged || decisionsChanged}
      onSave={async () => {
        try {
          await movie.updateStory(story.id, withScript);
        } catch (error) {
          reportMovieError(error, 'Could not save the script');
          return false;
        }
      }}>
      <div className="flex flex-col gap-2">
        <label htmlFor={scriptId} className="text-sm font-medium">
          Script
        </label>
        <Textarea
          id={scriptId}
          value={script}
          onChange={(event) => setScript(event.target.value)}
          className="min-h-56 text-sm leading-relaxed"
          placeholder={
            '1. Opening - where it happens\nWhat the camera sees, in a sentence or two.\nName (how they say it): A line of dialogue.'
          }
        />
        <AiChoices
          decisions={decisions}
          onRemove={(index) => setDecisions(decisions.filter((_, position) => position !== index))}
        />
      </div>

      <AssistPanel
        assist={draft}
        title="Draft the script"
        description={
          story.logline.trim()
            ? 'Writes a short script from the logline, the cast and the canon.'
            : 'Writes a short script from your notes. It asks what the story is about first.'
        }
        actionLabel="Draft script"
        runningLabel="Drafting the script..."
        model={model}
        blockedReason={draftBlocked}
        budget={story.budget}
        withNotes>
        {(result, close) => (
          <div className="flex flex-col gap-3">
            <pre className="max-h-80 overflow-auto rounded-lg border border-border bg-muted/50 p-3 font-sans text-sm leading-relaxed whitespace-pre-wrap">
              {formatScript(result, world)}
            </pre>
            <AiChoices decisions={result.decisions} />
            <p className="text-xs text-muted-foreground">
              {script.trim()
                ? 'Using it replaces the script above. Nothing is saved until you press Save.'
                : 'Nothing is saved until you press Save.'}
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={close}>
                Discard
              </Button>
              <Button
                type="button"
                className="h-11 sm:h-9"
                onClick={() => {
                  const now = Date.now();
                  setScript(formatScript(result, world));
                  setDecisions([
                    ...decisions.filter(({ source }) => source !== 'scriptDraft'),
                    ...result.decisions.map(({ field, value }) => ({
                      id: crypto.randomUUID(),
                      source: 'scriptDraft' as const,
                      field,
                      value,
                      createdAt: now,
                    })),
                  ]);
                  close();
                }}>
                Use this draft
              </Button>
            </div>
          </div>
        )}
      </AssistPanel>

      <AssistPanel
        assist={split}
        title="Split into scenes"
        description={`Turns the script into scenes with cast, place, dialogue and clip length. ${scenes.length ? `They go after the story's ${scenes.length} ${scenes.length === 1 ? 'scene' : 'scenes'}.` : "They become the story's first scenes."}`}
        actionLabel="Split script"
        runningLabel="Splitting into scenes..."
        model={model}
        blockedReason={splitBlocked}
        budget={story.budget}
        withNotes>
        {(result, close) => (
          <SceneSuggestions
            suggestions={result}
            world={world}
            onDiscard={close}
            onAdd={async (chosen) => {
              const now = Date.now();
              const newId = () => crypto.randomUUID();
              const records = chosen.map((suggestion) =>
                sceneFromSuggestion(suggestion, { storyId: story.id, newId, now })
              );
              const count = records.length;
              try {
                // The scenes came from this script, so it is saved with them.
                await movie.addScenes(story.id, records, withScript);
                toast.success(`Added ${count} ${count === 1 ? 'scene' : 'scenes'}`);
                close();
                onOpenChange(false);
              } catch (error) {
                reportMovieError(error, 'Could not add the scenes');
              }
            }}
          />
        )}
      </AssistPanel>
    </EditorSheet>
  );
};
