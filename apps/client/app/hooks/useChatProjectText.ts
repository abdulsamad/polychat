import { useMemo } from 'react';
import { useUser } from '@clerk/react-router';
import { useAtomValue } from 'jotai';
import { isHostedModel, usesProjectInstructions, type ImageAttachment } from 'utils';

import {
  assistantsAtom,
  composerAttachmentsAtom,
  promptCharsAtom,
  messagesAtom,
  threadAtom,
} from '@/store';
import { projectWithFilesAtom, threadProjectAtom } from '@/store/projects';
import { getActiveProfile } from '@/utils/assistants';
import { getProviderKeyStatus } from '@/utils/byok-vault';
import {
  getHostedProjectChars,
  HOSTED_PROJECT_CHARS,
  MIN_PROJECT_CHARS,
  withProjectFiles,
} from '@/utils/project-files';
import { getProjectFiles } from '@/utils/projects';
import { getNoteOnRun } from '@/utils/python/chat-files';
import { canRunPython } from '@/utils/request-keys';
import { getAnonymousWorkspaceAccount } from '@/utils/storage';
import type { ModelOption } from './useByokModelAvailability';
import useProjectText from './useProjectText';

/** As if it were loaded: only its name, type and size count here. */
const asLoaded = (file: ImageAttachment) => ({
  ...file,
  dataUrl: file.dataUrl || `data:${file.mediaType},${file.fileId}`,
});

/** What the open chat's model gets of its project's files. No text while they are being read. */
const useChatProjectText = (model: ModelOption | undefined) => {
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const thread = useAtomValue(threadAtom);
  const project = useAtomValue(threadProjectAtom);
  const projectWithFiles = useAtomValue(projectWithFilesAtom);
  const assistants = useAtomValue(assistantsAtom);

  const runsPython = Boolean(
    thread &&
    model &&
    canRunPython(accountId, thread.settings, model.supportsTools, projectWithFiles)
  );
  // A locked key counts as the person's own: Send unlocks it first.
  const isFree = Boolean(
    model &&
    isHostedModel(model.name, model.type) &&
    getProviderKeyStatus(accountId, model.provider) === 'missing'
  );
  // Image and video models take none.
  const isText = (model?.type ?? thread?.settings.modelType ?? 'text') === 'text';
  const usesFiles =
    thread && isText && usesProjectInstructions(getActiveProfile(assistants, thread.settings));
  const files = getProjectFiles(usesFiles ? project : undefined);

  const promptChars = useAtomValue(promptCharsAtom);
  const attachments = useAtomValue(composerAttachmentsAtom);
  const messages = useAtomValue(messagesAtom);
  const hostedChars = useMemo(() => {
    if (!isFree || !files.length) return HOSTED_PROJECT_CHARS;
    const asked = attachments.map(asLoaded);
    const earlier = messages.map(({ imageAttachments = [], fileAttachments = [] }) => ({
      imageAttachments: [...imageAttachments, ...fileAttachments].map(asLoaded),
    }));
    const chatFiles = withProjectFiles([...earlier, { imageAttachments: asked }], files, []);
    return getHostedProjectChars(promptChars, getNoteOnRun(promptChars, chatFiles, asked), asked);
  }, [attachments, files, isFree, messages, promptChars]);

  const text = useProjectText(files, {
    runsPython,
    hostedChars: Math.max(hostedChars, MIN_PROJECT_CHARS),
  });
  const current = text?.isCurrent ? text : undefined;
  return {
    isFree,
    runsPython,
    files,
    /** The prompt leaves no room for them on a free model, so it can't be sent. */
    isPromptTooLong: hostedChars < MIN_PROJECT_CHARS,
    shares: isFree ? current?.free : current?.own,
    /** How long the text is that free models get. */
    freeChars: current?.freeChars ?? 0,
  };
};

export default useChatProjectText;
