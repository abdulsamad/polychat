import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { matchesWords, startsWords } from '@/utils/match-words';

export type SlashCommandId = 'model' | 'search' | 'python' | 'new';

export interface SlashCommand {
  id: SlashCommandId;
  description: string;
}

export const slashCommands: readonly SlashCommand[] = [
  { id: 'model', description: 'Switch model, like /model sonnet' },
  { id: 'search', description: 'Turn web search on or off' },
  { id: 'python', description: 'Turn Python on or off' },
  { id: 'new', description: 'Start a new chat' },
];

/** What the start of a message asks for. `length` is how much of it is the command. */
export type SlashInput =
  | { type: 'commands'; commands: readonly SlashCommand[]; length: number }
  | { type: 'model'; query: string; length: number }
  | { type: 'tool'; id: 'search' | 'python'; choices: readonly boolean[]; length: number };

/**
 * Reads the first line of a message. `isWhole` says nothing follows it. Anything that isn't a
 * command, such as a path, is null and goes out as text.
 */
export const readSlashInput = (line: string, isWhole: boolean): SlashInput | null => {
  const [, typed, space, rest] = /^\/([a-z]*)(\s*)(.*)$/is.exec(line) ?? [];
  if (typed === undefined || (rest && !space)) return null;
  const name = typed.toLowerCase();

  if (name === 'search' || name === 'python') {
    const [, choice] = (isWhole && /^(on|off)\s*$/i.exec(rest)) || [];
    const isOff = choice?.toLowerCase() === 'off';
    // With a message after it, the command goes and the message stays.
    const length = choice ? line.length : line.length - rest.length;
    const hasMessage = !isWhole || rest !== '';
    return {
      type: 'tool',
      id: name,
      choices: isOff ? [false] : hasMessage ? [true] : [true, false],
      length,
    };
  }
  if (!isWhole) return null;
  if (name === 'model') return { type: 'model', query: rest.trim(), length: line.length };
  if (rest || (space && name !== 'new')) return null;
  const commands = slashCommands.filter(({ id }) => id.startsWith(name));
  return commands.length ? { type: 'commands', commands, length: line.length } : null;
};

type MatchedModel = Pick<ModelOption, 'name' | 'text' | 'disabled'>;

/**
 * The models a query plainly names. Not the picker's looser match, letter by letter: Enter takes
 * the first one, which could then be a paid model nobody asked for. Names in which each word starts
 * a word go first, then the order given.
 */
export const matchModels = <T extends MatchedModel>(
  models: readonly T[],
  query: string,
  /** Other words the model goes by, such as its provider. */
  getKeywords: (model: T) => string
): T[] => {
  const found = models.filter(
    (model) =>
      !model.disabled && matchesWords(`${getKeywords(model)} ${model.text} ${model.name}`, query)
  );
  const isStart = ({ text }: T) => startsWords(text, query);
  return [...found.filter(isStart), ...found.filter((model) => !isStart(model))];
};
