import type { MovieCharacter, MovieLook } from './types';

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
