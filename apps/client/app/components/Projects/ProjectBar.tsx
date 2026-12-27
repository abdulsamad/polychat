import { useAtomValue } from 'jotai';
import { Link } from 'react-router';
import { FolderIcon } from 'lucide-react';

import { usesProjectInstructions } from 'utils';

import { assistantsAtom, threadAtom } from '@/store';
import { threadProjectAtom } from '@/store/projects';
import { getActiveProfile } from '@/utils/assistants';

/** Above an open chat: the project it is in, and when that project's instructions don't apply. */
const ProjectBar = () => {
  const thread = useAtomValue(threadAtom);
  const project = useAtomValue(threadProjectAtom);
  const assistants = useAtomValue(assistantsAtom);
  if (!thread || !project) return null;

  const { modelType } = thread.settings;
  const unused =
    modelType === 'image'
      ? 'Image models'
      : modelType === 'video'
        ? 'Video models'
        : usesProjectInstructions(getActiveProfile(assistants, thread.settings))
          ? null
          : 'The translator';

  return (
    <div className="mx-auto flex w-full max-w-4xl shrink-0 flex-wrap items-center gap-x-3 px-3 pt-1 text-xs text-muted-foreground sm:px-5">
      <Link
        to={`/project/${project.id}`}
        className="flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-md font-medium outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11">
        <FolderIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="sr-only">Project: </span>
        <span className="truncate">{project.name}</span>
      </Link>
      {unused && project.instructions && (
        <p className="pb-1 sm:pb-0">{unused} can&apos;t use its instructions.</p>
      )}
    </div>
  );
};

export default ProjectBar;
