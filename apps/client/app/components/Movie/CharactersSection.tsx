import { useMemo, useState } from 'react';
import { ImportIcon, PlusIcon, Trash2Icon, UsersIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import {
  characterReferencePrompt,
  formatCharacterBlock,
  type MovieCharacter,
  type MovieLook,
} from 'utils';
import type { MovieUniverseData, MovieUniverseState } from '@/hooks/useMovieUniverse';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { AssetThumb, ReferencePicker } from './AssetMedia';
import { useGenerateImage } from './GenerateImage';
import {
  EditorSheet,
  EmptyState,
  Field,
  joinList,
  MovieTile,
  reportMovieError,
  SectionHeader,
  splitList,
  useEditor,
} from './shared';

const newLook = (name = 'Default'): MovieLook => ({
  id: crypto.randomUUID(),
  name,
  description: '',
  referenceAssetIds: [],
});

/** A blank character with one look, to start the editor from. */
export const newCharacter = (universeId: string): MovieCharacter => ({
  id: crypto.randomUUID(),
  universeId,
  name: '',
  aliases: [],
  bible: '',
  voice: '',
  traits: '',
  relationships: '',
  looks: [newLook()],
});

interface CharacterSheetProps {
  open: boolean;
  character: MovieCharacter;
  isNew: boolean;
  data: MovieUniverseData;
  movie: MovieUniverseState;
  onClose: () => void;
  /** Runs after a successful save, e.g. to put a new character into the scene being edited. */
  onSaved?: (character: MovieCharacter) => void;
}

export const CharacterSheet = ({
  open,
  character,
  isNew,
  data,
  movie,
  onClose,
  onSaved,
}: CharacterSheetProps) => {
  const generateImage = useGenerateImage();
  const [draft, setDraft] = useState(character);
  const [aliases, setAliases] = useState(joinList(character.aliases));
  const [previewLookId, setPreviewLookId] = useState(character.looks[0]?.id);

  const next: MovieCharacter = { ...draft, aliases: splitList(aliases) };
  const dirty = isNew || JSON.stringify(next) !== JSON.stringify(character);
  const canSave =
    Boolean(next.name.trim()) &&
    next.looks.length > 0 &&
    next.looks.every((look) => look.name.trim());
  const previewLook = next.looks.find(({ id }) => id === previewLookId) ?? next.looks[0];
  const update = (fields: Partial<MovieCharacter>) => setDraft({ ...draft, ...fields });
  const updateLook = (lookId: string, fields: Partial<MovieLook>) =>
    update({
      looks: draft.looks.map((look) => (look.id === lookId ? { ...look, ...fields } : look)),
    });

  const remove = async () => {
    try {
      const removed = await movie.removeCharacter(character.id);
      onClose();
      if (!removed) return;
      toast.success(`Deleted ${removed.character.name}`, {
        action: {
          label: 'Undo',
          onClick: () =>
            void movie
              .restoreCharacter(removed.character, removed.index)
              .catch((error) => reportMovieError(error, 'Could not restore the character')),
        },
      });
    } catch (error) {
      reportMovieError(error, `Could not delete ${character.name}`);
    }
  };

  return (
    <EditorSheet
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={isNew ? 'New character' : `Edit ${character.name}`}
      description="The bible and look are sent word for word in every scene, so this character looks the same in every story."
      dirty={dirty}
      canSave={canSave}
      onSave={async () => {
        try {
          const saved = {
            ...next,
            name: next.name.trim(),
            looks: next.looks.map((look) => ({ ...look, name: look.name.trim() })),
          };
          await movie.saveCharacter(saved);
          onSaved?.(saved);
        } catch (error) {
          reportMovieError(error, 'Could not save the character');
          return false;
        }
      }}
      footerStart={
        !isNew && (
          <Button type="button" variant="ghost" className="text-destructive" onClick={remove}>
            <Trash2Icon />
            Delete
          </Button>
        )
      }>
      <Field label="Name">
        {(id) => (
          <Input
            id={id}
            value={draft.name}
            autoFocus={isNew}
            onChange={(event) => update({ name: event.target.value })}
            placeholder="Sheru Bhai"
            required
          />
        )}
      </Field>
      <Field label="Aliases" hint="Other names, separated by commas.">
        {(id, hint) => (
          <Input
            id={id}
            aria-describedby={hint}
            value={aliases}
            onChange={(event) => setAliases(event.target.value)}
          />
        )}
      </Field>
      <Field
        label="Bible"
        hint="Locked canonical description: body, face, marks, what never changes.">
        {(id, hint) => (
          <Textarea
            id={id}
            aria-describedby={hint}
            rows={6}
            value={draft.bible}
            onChange={(event) => update({ bible: event.target.value })}
          />
        )}
      </Field>
      <Field label="Voice" hint="How they sound and speak.">
        {(id, hint) => (
          <Textarea
            id={id}
            aria-describedby={hint}
            rows={2}
            value={draft.voice}
            onChange={(event) => update({ voice: event.target.value })}
          />
        )}
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Traits">
          {(id) => (
            <Textarea
              id={id}
              rows={3}
              value={draft.traits}
              onChange={(event) => update({ traits: event.target.value })}
            />
          )}
        </Field>
        <Field label="Relationships">
          {(id) => (
            <Textarea
              id={id}
              rows={3}
              value={draft.relationships}
              onChange={(event) => update({ relationships: event.target.value })}
            />
          )}
        </Field>
      </div>

      <section className="flex flex-col gap-3" aria-labelledby="character-looks">
        <div className="flex items-center justify-between gap-2">
          <h3 id="character-looks" className="text-sm font-semibold tracking-tight">
            Looks
          </h3>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              const look = newLook(`Look ${draft.looks.length + 1}`);
              update({ looks: [...draft.looks, look] });
              setPreviewLookId(look.id);
            }}>
            <PlusIcon />
            Add look
          </Button>
        </div>
        {draft.looks.map((look) => (
          <fieldset
            key={look.id}
            className="flex flex-col gap-3 rounded-xl border border-border p-4">
            <legend className="sr-only">{look.name || 'Unnamed look'}</legend>
            <div className="flex items-end gap-2">
              <Field label="Look name" className="flex-1">
                {(id) => (
                  <Input
                    id={id}
                    value={look.name}
                    placeholder="Royal suit"
                    onChange={(event) => updateLook(look.id, { name: event.target.value })}
                  />
                )}
              </Field>
              {draft.looks.length > 1 && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={`Remove ${look.name || 'this look'}`}
                  onClick={() => update({ looks: draft.looks.filter(({ id }) => id !== look.id) })}>
                  <XIcon />
                </Button>
              )}
            </div>
            <Field
              label="Outfit and appearance"
              hint="Added after the bible when this look is chosen.">
              {(id, hint) => (
                <Textarea
                  id={id}
                  aria-describedby={hint}
                  rows={3}
                  value={look.description}
                  onChange={(event) => updateLook(look.id, { description: event.target.value })}
                />
              )}
            </Field>
            <ReferencePicker
              label="Reference images"
              assets={data.world.assets}
              value={look.referenceAssetIds}
              onChange={(referenceAssetIds) => updateLook(look.id, { referenceAssetIds })}
              addAssets={movie.addAssets}
              onGenerate={
                generateImage &&
                (() =>
                  generateImage({
                    name: `${next.name || 'Character'} - ${look.name || 'look'}`,
                    prompt: characterReferencePrompt(data.universe, next, look),
                    onCreated: (assetId) =>
                      setDraft((current) => ({
                        ...current,
                        looks: current.looks.map((entry) =>
                          entry.id === look.id
                            ? { ...entry, referenceAssetIds: [...entry.referenceAssetIds, assetId] }
                            : entry
                        ),
                      })),
                  }))
              }
            />
          </fieldset>
        ))}
      </section>

      {previewLook && (
        <section className="flex flex-col gap-2" aria-labelledby="character-preview">
          <div className="flex items-center justify-between gap-2">
            <h3 id="character-preview" className="text-sm font-semibold tracking-tight">
              Added to prompts
            </h3>
            {next.looks.length > 1 && (
              <Select value={previewLook.id} onValueChange={setPreviewLookId}>
                <SelectTrigger className="h-8 w-auto min-w-36 text-xs" aria-label="Preview look">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {next.looks.map((look) => (
                    <SelectItem key={look.id} value={look.id}>
                      {look.name || 'Unnamed look'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <pre className="max-h-56 overflow-auto rounded-lg border border-border bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground">
            {formatCharacterBlock(
              { ...next, name: next.name || 'Unnamed' },
              previewLook,
              1,
              previewLook.referenceAssetIds.length ? 1 : undefined
            )}
          </pre>
          <p className="text-xs text-muted-foreground">
            In a scene, the character and reference numbers follow the cast order.
          </p>
        </section>
      )}
    </EditorSheet>
  );
};

const CharactersSection = ({
  data,
  movie,
  onImport,
}: {
  data: MovieUniverseData;
  movie: MovieUniverseState;
  onImport: () => void;
}) => {
  const editor = useEditor<MovieCharacter>();
  const assetsById = useMemo(
    () => new Map(data.world.assets.map((asset) => [asset.id, asset])),
    [data.world.assets]
  );
  const { characters } = data.world;

  const actions = (
    <>
      <Button type="button" variant="outline" onClick={onImport}>
        <ImportIcon />
        Import
      </Button>
      <Button type="button" onClick={() => editor.edit(newCharacter(data.universe.id), true)}>
        <PlusIcon />
        New character
      </Button>
    </>
  );

  return (
    <section className="flex flex-col gap-5">
      <SectionHeader
        title="Characters"
        description="Write each character once. Their bible and looks are reused, unchanged, in every story."
        actions={characters.length ? actions : undefined}
      />
      {characters.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {characters.map((character) => {
            const primary = character.looks.find(
              ({ referenceAssetIds }) => referenceAssetIds.length
            )?.referenceAssetIds[0];
            return (
              <li key={character.id} className="min-w-0">
                <MovieTile
                  className="h-full flex-row items-start"
                  onClick={() => editor.edit(character)}>
                  <AssetThumb
                    asset={primary ? assetsById.get(primary) : undefined}
                    className="w-14"
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <span className="truncate font-semibold tracking-tight">{character.name}</span>
                    <span className="line-clamp-2 text-sm text-muted-foreground">
                      {character.bible || 'No bible yet.'}
                    </span>
                    <span className="flex flex-wrap gap-1">
                      {character.looks.map((look) => (
                        <Badge key={look.id} variant="secondary" className="font-medium">
                          {look.name}
                        </Badge>
                      ))}
                    </span>
                  </span>
                </MovieTile>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          icon={<UsersIcon />}
          title="No characters yet"
          description="Add the people in this world, or import them from another universe."
          actions={actions}
        />
      )}
      {editor.item && (
        <CharacterSheet
          key={editor.session}
          open={editor.open}
          character={editor.item}
          isNew={editor.isNew}
          data={data}
          movie={movie}
          onClose={editor.close}
        />
      )}
    </section>
  );
};

export default CharactersSection;
