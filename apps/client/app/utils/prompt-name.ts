import { formatUserText } from '@/utils/user-formatting';

const PROMPT_NAME_LENGTH = 48;

/** A line without its Markdown, which a list of chats shows as text. It keeps what its bubble does. */
const withoutMarkdown = (line: string) =>
  formatUserText(
    line
      .replace(/^(?:\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+)+(?=\S)/, '')
      .replace(/\[([^\]]+)\]\([^()\s]+\)/g, '$1')
  )
    .flatMap((block) => (block.type === 'text' ? block.parts.map(({ text }) => text) : block.code))
    .join('');

/**
 * A prompt's first line, as a chat name: spaces collapsed, cut to fit the list. Null if blank. Of a
 * prompt that starts with a code block, it is the code's first line.
 */
export const getPromptName = (prompt: string) => {
  const lines = prompt.trim().split('\n');
  const first = lines.find((text) => text.trim() && !/^\s*```/.test(text)) ?? lines[0];
  const line = withoutMarkdown(first).replace(/\s+/g, ' ').trim();
  if (!line) return null;
  return line.length > PROMPT_NAME_LENGTH
    ? `${line.slice(0, PROMPT_NAME_LENGTH - 1).trimEnd()}…`
    : line;
};
