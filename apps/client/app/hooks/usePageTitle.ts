import { useEffect } from 'react';

import { POLYCHAT_APP_NAME } from 'utils';

/**
 * Names the browser tab after what is open, in place of the route's own title. Route meta can't: it
 * knows nothing of what the browser keeps, and is also what search engines read.
 */
export const usePageTitle = (name: string | undefined, routeTitle: string) => {
  useEffect(() => {
    if (!name) return;
    const title = `${name} | ${POLYCHAT_APP_NAME}`;
    document.title = title;
    return () => {
      // The next page may have set its own by now, and React won't write an unchanged one again.
      if (document.title === title) document.title = routeTitle;
    };
  }, [name, routeTitle]);
};
