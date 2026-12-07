import React from 'react';
import { Link } from 'react-router';

import { POLYCHAT_APP_NAME } from 'utils';
import { noindexMeta } from '@/utils/seo';
import { Button } from '@/components/ui/button';

// Every path is served with a 200, so this keeps missing pages out of search results.
export const meta = () => noindexMeta(`Page not found | ${POLYCHAT_APP_NAME}`);

const NotFound: React.FC = () => {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-5xl font-bold text-primary">404</p>
      <h1 className="text-xl font-semibold tracking-tight">Page not found</h1>
      <p className="mb-2 text-muted-foreground">
        Sorry, the page you are looking for does not exist.
      </p>
      <Button asChild>
        <Link to="/">Back to chats</Link>
      </Button>
    </div>
  );
};

export default NotFound;
