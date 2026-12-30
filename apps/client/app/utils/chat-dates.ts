import { differenceInCalendarDays } from 'date-fns';

const PARTS = [
  { label: 'Today', days: 0 },
  { label: 'Yesterday', days: 1 },
  { label: 'Previous 7 days', days: 7 },
  { label: 'Previous 30 days', days: 30 },
  { label: 'Older', days: Infinity },
] as const;

export type ChatDateLabel = (typeof PARTS)[number]['label'];

/**
 * Splits a list of chats, forks under their root, by the day each root chat began, in the person's
 * own time. Within a part they keep the order of the list. A date still to come, as from a clock set
 * wrong, counts as today. Run `utils/chat-dates.test.ts` after changing it.
 */
export const groupByDate = <Group extends { thread: { metadata: { timestamp: number } } }>(
  groups: readonly Group[],
  now: number
): { label: ChatDateLabel; groups: Group[] }[] => {
  const parts = PARTS.map(({ label }) => ({ label, groups: [] as Group[] }));
  for (const group of groups) {
    const age = differenceInCalendarDays(now, group.thread.metadata.timestamp);
    // An unreadable date fits nowhere, and the chat still has to be listed.
    const index = PARTS.findIndex(({ days }) => age <= days);
    parts.at(index)!.groups.push(group);
  }
  return parts.filter(({ groups }) => groups.length);
};
