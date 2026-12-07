import { isRouteErrorResponse } from 'react-router';

import { Button } from '@/components/ui/button';

import type { Route } from './+types/root';

const ErrorBoundary = ({ error }: Route.ErrorBoundaryProps) => {
  const isNotFound = isRouteErrorResponse(error) && error.status === 404;
  const stack = import.meta.env.DEV && error instanceof Error ? error.stack : undefined;

  // Its own main landmark: the error replaces the whole app, layout included.
  return (
    <main className="flex min-h-dvh w-full flex-col items-center justify-center bg-background p-6 text-foreground">
      <div className="grid w-full max-w-md justify-items-center gap-3 text-center">
        <img
          src="/feeling_blue.svg"
          alt=""
          width={240}
          height={240}
          className="size-48 sm:size-60"
        />
        <h1 className="text-2xl font-semibold tracking-tight">
          {isNotFound ? 'Page not found' : 'Something went wrong'}
        </h1>
        <p className="mb-2 text-muted-foreground">
          {isNotFound
            ? 'Sorry, the page you are looking for does not exist.'
            : 'Reload the page to try again.'}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {isNotFound ? null : (
            <Button type="button" onClick={() => window.location.reload()}>
              Reload
            </Button>
          )}
          {/* A full page load, so nothing from the failed render carries over. */}
          <Button asChild variant={isNotFound ? 'default' : 'outline'}>
            <a href="/">Back to chats</a>
          </Button>
        </div>
      </div>
      {stack && (
        <pre className="mt-6 w-full max-w-3xl overflow-x-auto p-4 text-left text-xs">
          <code>{stack}</code>
        </pre>
      )}
    </main>
  );
};

export default ErrorBoundary;
