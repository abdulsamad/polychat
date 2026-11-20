import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { LoaderCircleIcon, SparklesIcon } from 'lucide-react';
import { toast } from 'sonner';

import { estimateImageCost, type MovieUniverse } from 'utils';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import type { MovieUniverseState } from '@/hooks/useMovieUniverse';
import { useImageEndpoints, useOpenRouterKey } from '@/hooks/useOpenRouterKey';
import { generateMovieImage } from '@/utils/movie-openrouter';
import { ModelCombobox } from '@/components/ModelCombobox';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Field, formatEstimate, formatUsd, reportMovieError, ResponsiveSheet } from './shared';

export interface GenerateImageRequest {
  /** A starting prompt built from the record's own text. The user can edit it before anything runs. */
  prompt: string;
  name: string;
  aspectRatio?: string;
  onCreated: (assetId: string) => void;
}

type OpenGenerate = (request: GenerateImageRequest) => void;
const GenerateContext = createContext<OpenGenerate | null>(null);

/** Opens the AI image dialog. Returns undefined outside a provider, so callers can hide the option. */
export const useGenerateImage = () => useContext(GenerateContext) ?? undefined;

/** A deterministic starting prompt for a character look's reference image. */
export const characterReferencePrompt = (
  universe: Pick<MovieUniverse, 'styleBlock'>,
  character: { name: string; bible: string },
  look?: { name: string; description: string }
) =>
  [
    `Character reference image of ${character.name}: full body, facing the camera, plain neutral background, even studio lighting.`,
    character.bible.trim(),
    look?.description.trim(),
    universe.styleBlock.trim(),
  ]
    .filter(Boolean)
    .join(' ');

/** A deterministic starting prompt for a location's reference image. */
export const locationReferencePrompt = (
  universe: Pick<MovieUniverse, 'styleBlock'>,
  location: { name: string; description: string }
) =>
  [
    `Establishing shot of ${location.name}, no people.`,
    location.description.trim(),
    universe.styleBlock.trim(),
  ]
    .filter(Boolean)
    .join(' ');

const GenerateImageDialog = ({
  open,
  request,
  onClose,
  universe,
  imageModels,
  movie,
}: {
  open: boolean;
  request: GenerateImageRequest | null;
  onClose: () => void;
  universe: MovieUniverse;
  imageModels: readonly ModelOption[];
  movie: MovieUniverseState;
}) => {
  const { apiKey } = useOpenRouterKey();
  const [prompt, setPrompt] = useState(request?.prompt ?? '');
  const [model, setModel] = useState(universe.defaults.imageModel ?? '');
  const [aspectRatio, setAspectRatio] = useState(request?.aspectRatio ?? '2:3');
  const [busy, setBusy] = useState(false);
  const endpoints = useImageEndpoints(model || null, apiKey);
  const estimate = endpoints.endpoints
    ? estimateImageCost(endpoints.endpoints.prices, { referenceCount: 0 })
    : { reason: endpoints.error ?? (model ? 'Loading the price.' : 'Choose an image model.') };
  const canGenerate = Boolean(
    apiKey && model && prompt.trim() && estimate.usd !== undefined && !busy
  );

  const generate = async () => {
    if (!request || !canGenerate || estimate.usd === undefined) return;
    setBusy(true);
    try {
      const { blob, cost } = await generateMovieImage({
        apiKey,
        model,
        prompt,
        aspectRatio,
        references: [],
      });
      const bitmap = await createImageBitmap(blob);
      const info = {
        kind: 'image' as const,
        mediaType: blob.type,
        size: blob.size,
        width: bitmap.width,
        height: bitmap.height,
      };
      bitmap.close();
      const [asset] = await movie.addAssets([
        {
          blob,
          info,
          name: request.name,
          origin: 'generated',
          generation: {
            model,
            prompt,
            estimatedCost: estimate.usd,
            ...(cost !== undefined ? { cost } : {}),
          },
        },
      ]);
      if (asset) request.onCreated(asset.id);
      toast.success('Reference image added', {
        description:
          cost !== undefined
            ? `OpenRouter charged ${formatUsd(cost)}.`
            : `Estimated ${formatEstimate(estimate)}.`,
      });
      onClose();
    } catch (error) {
      reportMovieError(error, 'Could not generate the image');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={(next) => !next && !busy && onClose()}
      title={
        <span className="flex items-center gap-2">
          <SparklesIcon className="size-4" aria-hidden="true" />
          Generate a reference image
        </span>
      }
      description="An AI image model draws this from your text. Check the prompt and the price first."
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            className="h-11 sm:h-9"
            disabled={busy}
            onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            className="h-11 sm:h-9"
            disabled={!canGenerate}
            onClick={() => void generate()}>
            {busy && <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />}
            {estimate.usd !== undefined ? `Generate for ${formatEstimate(estimate)}` : 'Generate'}
          </Button>
        </>
      }>
      {!apiKey && (
        <p className="text-sm text-muted-foreground">
          Add your OpenRouter key in Settings to generate images.
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Image model</span>
        <ModelCombobox
          models={imageModels}
          value={model}
          placeholder="Choose an image model"
          disabled={!imageModels.length || busy}
          className="w-full"
          onValueChange={setModel}
        />
        <p className="text-xs text-muted-foreground">
          {estimate.usd !== undefined
            ? `Price: ${formatEstimate(estimate)} per image.`
            : estimate.reason}
        </p>
      </div>
      <Field label="Shape">
        {(id) => (
          <Select value={aspectRatio} onValueChange={setAspectRatio}>
            <SelectTrigger id={id} className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="2:3">Portrait (2:3)</SelectItem>
              <SelectItem value="1:1">Square (1:1)</SelectItem>
              <SelectItem value="16:9">Landscape (16:9)</SelectItem>
              <SelectItem value="9:16">Tall (9:16)</SelectItem>
            </SelectContent>
          </Select>
        )}
      </Field>
      <Field
        label="Prompt"
        hint="Built from your own text. Edit it freely; it is sent exactly as written.">
        {(id, hint) => (
          <Textarea
            id={id}
            aria-describedby={hint}
            rows={7}
            value={prompt}
            disabled={busy}
            onChange={(event) => setPrompt(event.target.value)}
          />
        )}
      </Field>
    </ResponsiveSheet>
  );
};

/** Provides the AI image dialog to every reference picker below it. */
export const GenerateImageProvider = ({
  universe,
  imageModels,
  movie,
  children,
}: {
  universe: MovieUniverse;
  imageModels: readonly ModelOption[];
  movie: MovieUniverseState;
  children: ReactNode;
}) => {
  const [request, setRequest] = useState<(GenerateImageRequest & { session: number }) | null>(null);
  const [isOpen, setOpen] = useState(false);
  const open = useCallback<OpenGenerate>((next) => {
    setRequest({ ...next, session: Date.now() });
    setOpen(true);
  }, []);
  return (
    <GenerateContext.Provider value={open}>
      {children}
      <GenerateImageDialog
        key={request?.session}
        open={isOpen}
        request={request}
        onClose={() => setOpen(false)}
        universe={universe}
        imageModels={imageModels}
        movie={movie}
      />
    </GenerateContext.Provider>
  );
};
