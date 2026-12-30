import { getAssistantConfig, type ChatRequest } from 'utils';

/** The instructions and generation settings of a checked request. */
export const getChatConfig = ({
  profile,
  language,
  customInstructions,
  modelConfig,
  today,
  projectInstructions,
  memories,
}: ChatRequest & Required<Pick<ChatRequest, 'profile' | 'language' | 'today'>>) =>
  getAssistantConfig(
    profile as Parameters<typeof getAssistantConfig>[0],
    language,
    customInstructions,
    modelConfig,
    today,
    projectInstructions,
    memories
  );
