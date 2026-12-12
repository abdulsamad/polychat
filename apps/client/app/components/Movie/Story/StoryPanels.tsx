import { useState } from 'react';
import { CircleAlertIcon } from 'lucide-react';

import type {
  MovieCastMember,
  MovieCostEstimate,
  MovieScene,
  MovieStory,
  MovieStorySpend,
} from 'utils';
import type { MovieUniverseData, MovieUniverseState } from '@/hooks/useMovieUniverse';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AssetThumb } from '../AssetMedia';
import {
  EditorSheet,
  formatEstimate,
  formatUsd,
  reportMovieError,
  ResponsiveSheet,
} from '../shared';

const NONE = 'none';

/** Who and where the story is about. New scenes start with this cast and location. */
export const StorySetupSheet = ({
  open,
  onClose,
  story,
  data,
  movie,
}: {
  open: boolean;
  onClose: () => void;
  story: MovieStory;
  data: MovieUniverseData;
  movie: MovieUniverseState;
}) => {
  const [draft, setDraft] = useState(story);
  const { world } = data;
  const activeCanon = world.canon.filter(({ status }) => status === 'active');
  const pick = ({ cast, locationIds, arcIds, canonMode }: MovieStory) =>
    JSON.stringify({ cast, locationIds, arcIds, canonMode });
  const toggle = (list: readonly string[], id: string, on: boolean) =>
    on ? [...list, id] : list.filter((entry) => entry !== id);
  const assets = new Map(world.assets.map((asset) => [asset.id, asset]));

  return (
    <EditorSheet
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title="Story setup"
      description="Choose who and where this story is about. New scenes start with this cast and the first location."
      dirty={pick(draft) !== pick(story)}
      onSave={async () => {
        try {
          await movie.updateStory(story.id, (current) => ({
            ...current,
            cast: draft.cast,
            locationIds: draft.locationIds,
            arcIds: draft.arcIds,
            canonMode: draft.canonMode,
          }));
        } catch (error) {
          reportMovieError(error, 'Could not save the story setup');
          return false;
        }
      }}>
      <section className="flex flex-col gap-2" aria-labelledby="setup-cast">
        <h3 id="setup-cast" className="text-sm font-semibold tracking-tight">
          Cast and looks
        </h3>
        {world.characters.length ? (
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
            {world.characters.map((character) => {
              const member = draft.cast.find(({ characterId }) => characterId === character.id);
              const look =
                character.looks.find(({ id }) => id === member?.lookId) ?? character.looks[0];
              return (
                <li key={character.id} className="flex items-center gap-3 p-2.5">
                  <label className="flex min-w-0 flex-1 items-center gap-3">
                    <Checkbox
                      checked={Boolean(member)}
                      onCheckedChange={(value) =>
                        setDraft({
                          ...draft,
                          cast:
                            value === true
                              ? [
                                  ...draft.cast,
                                  {
                                    characterId: character.id,
                                    lookId: character.looks[0]?.id ?? '',
                                  },
                                ]
                              : draft.cast.filter(
                                  ({ characterId }) => characterId !== character.id
                                ),
                        })
                      }
                    />
                    <AssetThumb
                      asset={assets.get(look?.referenceAssetIds[0] ?? '')}
                      className="w-9"
                    />
                    <span className="truncate text-sm font-medium">{character.name}</span>
                  </label>
                  {member && character.looks.length > 1 && (
                    <Select
                      value={member.lookId}
                      onValueChange={(lookId) =>
                        setDraft({
                          ...draft,
                          cast: draft.cast.map((entry) =>
                            entry.characterId === character.id ? { ...entry, lookId } : entry
                          ),
                        })
                      }>
                      <SelectTrigger
                        className="h-9 w-36 shrink-0 text-sm [&>span]:truncate"
                        aria-label={`${character.name}'s look`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {character.looks.map((option) => (
                          <SelectItem key={option.id} value={option.id}>
                            {option.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">This universe has no characters yet.</p>
        )}
      </section>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold tracking-tight">Locations</legend>
        {world.locations.length ? (
          world.locations.map((location) => (
            <label key={location.id} className="flex items-center gap-3 text-sm">
              <Checkbox
                checked={draft.locationIds.includes(location.id)}
                onCheckedChange={(value) =>
                  setDraft({
                    ...draft,
                    locationIds: toggle(draft.locationIds, location.id, value === true),
                  })
                }
              />
              {location.name}
            </label>
          ))
        ) : (
          <p className="text-sm text-muted-foreground">This universe has no locations yet.</p>
        )}
      </fieldset>

      {world.arcs.length > 0 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-semibold tracking-tight">
            Arcs this story moves
          </legend>
          {world.arcs.map((arc) => (
            <label key={arc.id} className="flex items-center gap-3 text-sm">
              <Checkbox
                checked={draft.arcIds.includes(arc.id)}
                onCheckedChange={(value) =>
                  setDraft({ ...draft, arcIds: toggle(draft.arcIds, arc.id, value === true) })
                }
              />
              {arc.title}
            </label>
          ))}
        </fieldset>
      )}

      <section className="flex flex-col gap-2" aria-labelledby="setup-canon">
        <div className="flex items-center justify-between gap-2">
          <h3 id="setup-canon" className="text-sm font-semibold tracking-tight">
            Canon
          </h3>
          <Select
            value={draft.canonMode}
            onValueChange={(canonMode) =>
              setDraft({ ...draft, canonMode: canonMode as MovieStory['canonMode'] })
            }>
            <SelectTrigger className="h-8 w-44 text-sm" aria-label="Canon for this story">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="current">Use active canon</SelectItem>
              <SelectItem value="ignore">Ignore canon</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <p className="text-xs text-muted-foreground">
          For reference while you write. Canon is never sent to the video model.
        </p>
        {draft.canonMode === 'current' && activeCanon.length > 0 && (
          <ul className="flex flex-col gap-1.5 text-sm">
            {activeCanon.map((fact) => (
              <li key={fact.id} className="rounded-lg bg-muted/60 px-3 py-2">
                {fact.text}
              </li>
            ))}
          </ul>
        )}
      </section>
    </EditorSheet>
  );
};

/** Binds a template story's speaker slots to this universe's characters. */
export const FillSlotsSheet = ({
  open,
  onClose,
  story,
  data,
  movie,
}: {
  open: boolean;
  onClose: () => void;
  story: MovieStory;
  data: MovieUniverseData;
  movie: MovieUniverseState;
}) => {
  const [bindings, setBindings] = useState<Record<string, MovieCastMember>>({});
  const characters = data.world.characters;
  return (
    <EditorSheet
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title="Fill speaker slots"
      description="This story came from a template. Choose who speaks each part; their lines and scenes update to match."
      dirty={Object.keys(bindings).length > 0}
      saveLabel="Assign"
      onSave={async () => {
        try {
          await movie.fillSlots(story.id, bindings);
        } catch (error) {
          reportMovieError(error, 'Could not assign the speakers');
          return false;
        }
      }}>
      {characters.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Create or import characters in this universe first.
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {story.speakerSlots.map((slot) => {
          const binding = bindings[slot.id];
          const character = characters.find(({ id }) => id === binding?.characterId);
          return (
            <li key={slot.id} className="flex flex-col gap-2 rounded-xl border border-border p-3">
              <span className="text-sm font-medium">{slot.label}</span>
              <div className="flex gap-2">
                <Select
                  value={binding?.characterId ?? NONE}
                  onValueChange={(characterId) => {
                    const next = { ...bindings };
                    const chosen = characters.find(({ id }) => id === characterId);
                    if (chosen) next[slot.id] = { characterId, lookId: chosen.looks[0]?.id ?? '' };
                    else delete next[slot.id];
                    setBindings(next);
                  }}>
                  <SelectTrigger className="flex-1" aria-label={`Character for ${slot.label}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Not assigned</SelectItem>
                    {characters.map((option) => (
                      <SelectItem key={option.id} value={option.id}>
                        {option.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {character && character.looks.length > 1 && binding && (
                  <Select
                    value={binding.lookId}
                    onValueChange={(lookId) =>
                      setBindings({ ...bindings, [slot.id]: { ...binding, lookId } })
                    }>
                    <SelectTrigger className="w-36" aria-label={`Look for ${slot.label}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {character.looks.map((look) => (
                        <SelectItem key={look.id} value={look.id}>
                          {look.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </EditorSheet>
  );
};

/** Where the money went: spend, waste and retakes per scene. */
export const SpendSheet = ({
  open,
  onOpenChange,
  spend,
  story,
  scenes,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  spend: MovieStorySpend;
  story: MovieStory;
  scenes: readonly MovieScene[];
}) => (
  <ResponsiveSheet
    open={open}
    onOpenChange={onOpenChange}
    title="Spend"
    description="Reported costs where OpenRouter gave one, estimates otherwise. Waste is spend on deleted takes and on takes that lost to an approved one.">
    <dl className="grid grid-cols-3 gap-2 text-center">
      {[
        ['Spent', formatUsd(spend.spent)],
        ['Wasted', formatUsd(spend.wasted)],
        ['Budget', story.budget === undefined ? 'None' : formatUsd(story.budget)],
      ].map(([label, value]) => (
        <div key={label} className="rounded-xl bg-muted/60 p-3">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="text-lg font-semibold tracking-tight tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
    {spend.pending > 0 && (
      <p className="text-sm text-muted-foreground tabular-nums">
        Includes {formatUsd(spend.pending)} estimated for renders still running.
      </p>
    )}
    {spend.assists > 0 && (
      <p className="text-sm text-muted-foreground tabular-nums">
        Includes {formatUsd(spend.assists)} on AI assists.
      </p>
    )}
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-muted-foreground">
        <tr>
          <th scope="col" className="py-2 font-medium">
            Scene
          </th>
          <th scope="col" className="py-2 text-right font-medium">
            Spent
          </th>
          <th scope="col" className="py-2 text-right font-medium">
            Wasted
          </th>
          <th scope="col" className="py-2 text-right font-medium">
            Retakes
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {scenes.map((scene, index) => {
          const row = spend.byScene[scene.id];
          return (
            <tr key={scene.id}>
              <th scope="row" className="max-w-0 truncate py-2 pr-2 text-left font-normal">
                <span className="text-muted-foreground tabular-nums">{index + 1}.</span>{' '}
                {scene.title || 'Untitled scene'}
              </th>
              <td className="py-2 text-right tabular-nums">{formatUsd(row?.spent ?? 0)}</td>
              <td className="py-2 text-right tabular-nums">{formatUsd(row?.wasted ?? 0)}</td>
              <td className="py-2 text-right tabular-nums">{row?.retakes ?? 0}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
    {scenes.some((scene) => (spend.byScene[scene.id]?.retakes ?? 0) >= 3) && (
      <p className="text-sm text-muted-foreground">
        Scenes with many retakes usually need clearer direction: a more specific action, camera or
        look.
      </p>
    )}
  </ResponsiveSheet>
);

export interface BatchRow {
  scene: MovieScene;
  number: number;
  estimate: MovieCostEstimate;
  /** Why the scene is left out, or undefined when it renders. */
  skipReason?: string;
}

type BatchTier = 'draft' | 'final';

const batchCopy: Record<BatchTier, { description: string; empty: string }> = {
  draft: {
    description: 'Drafts every scene that has none yet. Scenes that are not ready are left out.',
    empty: 'Every scene already has a draft.',
  },
  final: {
    description:
      'Renders a final of every scene whose approved take is a draft. Scenes that are not ready are left out.',
    empty: 'No scene is waiting for a final. Approve a draft of a scene first.',
  },
};

/**
 * One confirmation and one total for a whole tier: drafts for scenes with none, or finals for
 * scenes with an approved draft.
 */
export const BatchRenderSheet = ({
  open,
  onOpenChange,
  tier,
  onTierChange,
  rows: rowsByTier,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tier: BatchTier;
  onTierChange: (tier: BatchTier) => void;
  rows: Readonly<Record<BatchTier, readonly BatchRow[]>>;
  onConfirm: () => void;
}) => {
  const rows = rowsByTier[tier];
  const included = rows.filter(({ skipReason }) => !skipReason);
  const total = included.reduce((sum, { estimate }) => sum + (estimate.usd ?? 0), 0);
  const isUpperBound = included.some(
    ({ estimate }) => estimate.usd !== undefined && estimate.isUpperBound
  );
  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Render in a batch"
      description={batchCopy[tier].description}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            className="h-11 sm:h-9"
            onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            className="h-11 sm:h-9"
            disabled={!included.length}
            onClick={onConfirm}>
            Render {included.length} {included.length === 1 ? tier : `${tier}s`} for{' '}
            {isUpperBound ? 'up to ' : ''}
            {formatUsd(total)}
          </Button>
        </>
      }>
      <div
        className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
        role="group"
        aria-label="Tier">
        {(['draft', 'final'] as const).map((option) => (
          <Button
            key={option}
            type="button"
            variant="ghost"
            aria-pressed={tier === option}
            className="h-9 aria-pressed:bg-background aria-pressed:shadow-sm pointer-coarse:h-10"
            onClick={() => onTierChange(option)}>
            {option === 'draft' ? 'Drafts' : 'Finals'}
            <span className="text-xs text-muted-foreground tabular-nums">
              {rowsByTier[option].length}
            </span>
          </Button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">{batchCopy[tier].empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {rows.map(({ scene, number, estimate, skipReason }) => (
            <li key={scene.id} className="flex items-start gap-3 py-2.5">
              <span className="w-6 shrink-0 text-sm text-muted-foreground tabular-nums">
                {number}.
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {scene.title || 'Untitled scene'}
                </span>
                {skipReason && (
                  <span className="mt-0.5 flex gap-1.5 text-xs text-muted-foreground">
                    <CircleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                    {skipReason}
                  </span>
                )}
              </span>
              <span
                className={
                  skipReason
                    ? 'text-sm text-muted-foreground line-through tabular-nums'
                    : 'text-sm tabular-nums'
                }>
                {formatEstimate(estimate)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </ResponsiveSheet>
  );
};
