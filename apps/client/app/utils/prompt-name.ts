const PROMPT_NAME_LENGTH = 48;

/** A prompt's first line, as a chat name: spaces collapsed, cut to fit the list. Null if blank. */
export const getPromptName = (prompt: string) => {
  const line = prompt.trim().split('\n')[0].replace(/\s+/g, ' ');
  if (!line) return null;
  return line.length > PROMPT_NAME_LENGTH
    ? `${line.slice(0, PROMPT_NAME_LENGTH - 1).trimEnd()}…`
    : line;
};
