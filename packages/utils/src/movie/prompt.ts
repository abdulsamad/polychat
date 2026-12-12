import type { MovieCharacter, MovieLook, MovieUniverse } from './types';

/**
 * The exact text a cast member adds to a scene prompt: a stable numbered label, the bible and the
 * look description verbatim (only surrounding whitespace is trimmed), and the voice when set.
 * The character editor previews this same string.
 */
export const formatCharacterBlock = (
  character: Pick<MovieCharacter, 'name' | 'bible' | 'voice'>,
  look: Pick<MovieLook, 'name' | 'description'> | undefined,
  index: number,
  referenceImageNumber?: number
) => {
  const reference =
    referenceImageNumber === undefined ? '' : ` (matches reference image ${referenceImageNumber})`;
  const lines = [`Character ${index}: ${character.name.trim()}${reference}.`];
  if (character.bible.trim()) lines.push(character.bible.trim());
  if (look) {
    const description = look.description.trim();
    lines.push(`Look "${look.name.trim()}"${description ? `: ${description}` : ''}`);
  }
  if (character.voice.trim()) lines.push(`Voice: ${character.voice.trim()}`);
  return lines.join('\n');
};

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

/** A deterministic starting prompt for a prop or brand item's reference image. */
export const propReferencePrompt = (
  universe: Pick<MovieUniverse, 'styleBlock'>,
  asset: { name: string; description: string }
) =>
  [
    `Reference image of ${asset.name}, centered on a plain neutral background, even studio lighting.`,
    asset.description.trim(),
    universe.styleBlock.trim(),
  ]
    .filter(Boolean)
    .join(' ');
