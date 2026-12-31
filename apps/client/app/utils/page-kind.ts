/**
 * Every address is served the same HTML, so scripts in it work out the kind of page: `plain` has no
 * sidebar or navbar (`routes.ts`), and `app` no message box, as on Page not found, which any deeper
 * address gets. The build reads this too, so import nothing.
 */
export const PAGE_KIND = `(/^\\/(privacy|terms|connect)(\\/|$)/.test(location.pathname)?'plain':/^\\/((compare|project|movie)(\\/|$)|[^/]+\\/.)/.test(location.pathname)?'app':'chat')`;
