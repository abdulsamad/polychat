import { enqueuePersistence } from '@/store';
import { holdMovieSweeps, sweepMovieStorage } from '@/utils/storage';

/**
 * Runs a Movie Maker write in turn with this tab's other saves, and keeps every tab's sweep off its
 * media until the record naming it is stored. With `sweep`, what it left unused is removed after.
 */
export const enqueueMovieWrite = <T>(write: () => Promise<T>, { sweep = false } = {}) =>
  enqueuePersistence(async () => {
    const release = await holdMovieSweeps();
    let result: T;
    try {
      result = await write();
    } finally {
      await release();
    }
    if (sweep) await sweepMovieStorage();
    return result;
  });
