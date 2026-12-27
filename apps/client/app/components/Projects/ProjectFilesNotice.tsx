import { useAtomValue } from 'jotai';
import { Link } from 'react-router';

import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';
import { threadProjectAtom } from '@/store/projects';

/** Above the message box: what the model doesn't get of the project's files. */
const ProjectFilesNotice = ({ note }: { note?: string }) => {
  const project = useAtomValue(threadProjectAtom);
  return (
    <Collapsible open={Boolean(note && project)}>
      <CollapsibleContent>
        {note && project && (
          <p
            role="status"
            className="flex flex-wrap items-center justify-center gap-x-1 pb-1.5 text-center text-xs text-muted-foreground">
            {note}
            <Link
              to={`/project/${project.id}`}
              className="inline-flex items-center rounded-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">
              See files
            </Link>
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
};

export default ProjectFilesNotice;
