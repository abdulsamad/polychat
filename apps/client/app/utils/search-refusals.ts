/**
 * Searches refused in a row, by key and model. After two, replies stop asking for a while instead
 * of each waiting for a refusal; one alone may be a passing limit.
 */
export const searchRefusals = new Map<string, { count: number; at: number }>();
export const SEARCH_REFUSED_MS = 10 * 60 * 1000;

/** Asks again from the next reply on. The person turned search on, perhaps with billing added. */
export const forgetSearchRefusals = () => searchRefusals.clear();
