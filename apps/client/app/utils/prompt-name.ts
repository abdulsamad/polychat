const PROMPT_NAME_LENGTH = 48;

/** A line without its Markdown, which a list of chats shows as text. Names such as `__init__` stay. */
const withoutMarkdown = (line: string) =>
  line
    .replace(/^(?:\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+)+(?=\S)/, '')
    .replace(/\[([^\]]+)\]\([^()\s]+\)/g, '$1')
    .replace(/(\*\*|~~)(?=\S)(.*?\S)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?=[^\s*])([^*]*[^\s*])\*(?![\w*])/g, '$1$2')
    .replace(/(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, '$2');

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
