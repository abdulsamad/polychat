import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatRequestSchema } from 'utils';

import { getChatConfig } from './chat-config';

test("the user's texts in a request reach the instructions", () => {
  const read = (texts: object) =>
    getChatConfig({
      profile: 'custom',
      language: 'en-US',
      today: '2026-12-30',
      ...chatRequestSchema.parse({ model: 'openrouter/free', prompt: 'Hi', ...texts }),
    }).prompt;
  const prompt = read({
    profile: 'custom',
    customInstructions: 'Be brief.',
    projectInstructions: 'Two weeks.',
    memories: ['I drink tea.'],
  });
  for (const text of ['Be brief.', 'Two weeks.', '- "I drink tea."', '2026'])
    assert.ok(prompt.includes(text), text);
  assert.doesNotMatch(read({}), /memories/);
});
