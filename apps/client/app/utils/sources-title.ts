import type { ProjectSearchProblem } from 'utils';

const count = (sources: readonly unknown[]) =>
  `${sources.length} ${sources.length === 1 ? 'source' : 'sources'}`;

/** What the closed box of a reply's sources says. All are names, ready to show. */
export const describeSourcesBox = ({
  cited,
  uncited,
  webQueries,
  projectQueries,
  problem,
}: {
  cited: readonly string[];
  /** What it found in its project and didn't cite. */
  uncited: readonly string[];
  webQueries: readonly string[];
  projectQueries: readonly string[];
  problem?: ProjectSearchProblem;
}): { title: string; names: string[] } => {
  const toNames = (names: readonly string[]) => [...new Set(names)];
  if (cited.length) {
    return {
      title: `${count(cited)}${uncited.length ? `, ${uncited.length} not cited` : ''}`,
      names: toNames(cited),
    };
  }
  if (uncited.length)
    return { title: `${uncited.length} found, not cited`, names: toNames(uncited) };
  // Never beside those of the project, which would look as if they had gone to the web.
  if (webQueries.length) return { title: 'Searched the web', names: toNames(webQueries) };
  return {
    title: problem === 'failed' ? "Couldn't search this project" : 'Searched this project',
    names: toNames(projectQueries),
  };
};
