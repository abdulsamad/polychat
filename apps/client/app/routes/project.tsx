import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { Link, useLocation } from 'react-router';
import { format } from 'date-fns';
import {
  AlertCircleIcon,
  FolderIcon,
  GitBranchIcon,
  PencilIcon,
  PinIcon,
  PlusIcon,
  Trash2Icon,
} from 'lucide-react';

import { POLYCHAT_APP_NAME } from 'utils';

import DeleteProject from '@/components/Projects/DeleteProject';
import ProjectFiles from '@/components/Projects/ProjectFiles';
import ProjectSearchSwitch from '@/components/Projects/ProjectSearchSwitch';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import useCompareWorkspace from '@/hooks/useCompareWorkspace';
import { usePageTitle } from '@/hooks/usePageTitle';
import { useProjects } from '@/hooks/useProjects';
import { useStoredThreads } from '@/hooks/useThreadForks';
import WorkspaceLoading from '@/components/WorkspaceLoading';
import { projectFormAtom, projectsAtom } from '@/store/projects';
import { withUnsavedChats } from '@/store';
import { findProject, sortProjectChats } from '@/utils/projects';
import { noindexMeta } from '@/utils/seo';

import type { Route } from './+types/project';

const PAGE_TITLE = `Project | ${POLYCHAT_APP_NAME}`;

export const meta = () => noindexMeta(PAGE_TITLE);

const Notice = ({ children }: { children: ReactNode }) => (
  <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-balance text-muted-foreground">
    {children}
  </p>
);

const Project = ({ params: { projectId } }: Route.ComponentProps) => {
  const { isReady, error, retry } = useCompareWorkspace();
  const project = useAtomValue(projectsAtom).find(({ id }) => id === projectId);
  usePageTitle(project?.name, PAGE_TITLE);
  const setForm = useSetAtom(projectFormAtom);
  const { startChat } = useProjects();
  const { threads: stored, hasFailed, retry: retryChats } = useStoredThreads(projectId);
  const chats = useMemo(
    () =>
      stored &&
      project &&
      sortProjectChats(
        withUnsavedChats(stored).filter(({ metadata }) => findProject([project], metadata))
      ),
    [project, stored]
  );
  const [isDeleting, setIsDeleting] = useState(false);

  // Just made: the window it was made in took focus with it.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const isNew = Boolean((useLocation().state as { isNew?: boolean } | null)?.isNew);
  useEffect(() => {
    if (isNew) headingRef.current?.focus();
  }, [isNew, projectId]);

  if (error) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center p-4">
        <Alert variant="destructive" className="max-w-md">
          <AlertCircleIcon className="size-4" />
          <AlertTitle>This project can&apos;t be opened</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-3">
            <p>{error} Nothing was changed.</p>
            <Button type="button" variant="outline" size="sm" onClick={retry}>
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!isReady) return <WorkspaceLoading />;

  if (!project) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <FolderIcon aria-hidden="true" className="size-10 text-muted-foreground/60" />
        <h1 className="text-xl font-semibold tracking-tight">This project isn&apos;t here</h1>
        <p className="mb-2 max-w-sm text-balance text-muted-foreground">
          It may have been deleted, or made in another browser.
        </p>
        <Button asChild className="pointer-coarse:h-11">
          <Link to="/">Back to chats</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-8 px-4 pt-6 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-10">
        <header className="grid gap-4">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="flex items-start gap-3 text-2xl outline-none font-semibold tracking-tight [overflow-wrap:anywhere]">
            <FolderIcon aria-hidden="true" className="mt-1 size-6 shrink-0 text-primary" />
            <span className="min-w-0">{project.name}</span>
          </h1>
          <div className="flex flex-wrap gap-2">
            <Button className="pointer-coarse:h-11" onClick={() => void startChat(project.id)}>
              <PlusIcon />
              New chat
            </Button>
            <Button
              variant="outline"
              className="pointer-coarse:h-11"
              onClick={() => setForm({ id: project.id })}>
              <PencilIcon />
              Edit
            </Button>
            <Button
              variant="ghost"
              className="text-muted-foreground pointer-coarse:h-11"
              disabled={!chats}
              onClick={() => setIsDeleting(true)}>
              <Trash2Icon />
              Delete
            </Button>
          </div>
        </header>

        <section
          aria-labelledby="project-instructions"
          className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <h2 id="project-instructions" className="text-sm font-semibold">
            Instructions
          </h2>
          {project.instructions ? (
            <>
              <p
                // Scrolls when long, so the keyboard has to reach it.
                tabIndex={0}
                role="group"
                aria-labelledby="project-instructions"
                className="max-h-64 overflow-y-auto rounded-xl border border-(--glass-line) bg-(--glass-tint) px-4 py-3 text-sm leading-6 whitespace-pre-wrap outline-none [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-ring">
                {project.instructions}
              </p>
              <p className="text-xs text-muted-foreground">
                Sent with each message in this project&apos;s chats, after the assistant&apos;s
                instructions. If they disagree, the project wins. Image and video models and the
                translator don&apos;t use them.
              </p>
            </>
          ) : (
            <Notice>
              None yet. Press Edit to say what this project is about, and every chat in it will
              know.
            </Notice>
          )}
        </section>

        <ProjectFiles key={project.id} project={project} />

        <ProjectSearchSwitch project={project} />

        <section aria-labelledby="project-chats" className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <h2 id="project-chats" className="text-sm font-semibold">
            Chats
          </h2>
          {!chats && hasFailed ? (
            <Alert variant="destructive">
              <AlertCircleIcon className="size-4" />
              <AlertTitle>Couldn&apos;t load its chats</AlertTitle>
              <AlertDescription className="flex flex-col items-start gap-3">
                <p>Nothing was changed.</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="pointer-coarse:h-11"
                  onClick={retryChats}>
                  Retry
                </Button>
              </AlertDescription>
            </Alert>
          ) : !chats ? (
            <div aria-busy="true" className="grid gap-2">
              <Skeleton className="h-11 rounded-xl" />
              <Skeleton className="h-11 rounded-xl" />
            </div>
          ) : chats.length ? (
            <ul className="-mx-2">
              {chats.map(({ id, metadata: { name, timestamp, pinned, fork } }) => (
                <li key={id}>
                  <Link
                    to={`/${id}`}
                    className="flex min-h-11 items-center gap-2 rounded-xl px-2 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
                    {fork && (
                      <GitBranchIcon
                        aria-label="Fork"
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                    )}
                    <span className="min-w-0 flex-1 truncate" title={name}>
                      {name}
                    </span>
                    {pinned && (
                      <PinIcon
                        aria-label="Pinned"
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                    )}
                    <time
                      dateTime={new Date(timestamp).toISOString()}
                      className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {format(timestamp, 'MMM d, yyyy')}
                    </time>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Notice>
              No chats yet. Start one here, or move one in from its menu in the sidebar.
            </Notice>
          )}
        </section>
      </div>
      {chats && (
        <DeleteProject
          project={project}
          chats={chats}
          open={isDeleting}
          onOpenChange={setIsDeleting}
        />
      )}
    </div>
  );
};

export default Project;
