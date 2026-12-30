// Bundle with esbuild, then run node's test runner:
//   esbuild apps/client/app/utils/thread-forks.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' \
//     --outfile=/tmp/thread-forks.test.mjs
//   node --test /tmp/thread-forks.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getDefaultThread, type IMessage } from '@/store';
import {
  MAX_FORK_DEPTH,
  createFork,
  getFamilyIds,
  getForkLineage,
  getForkLinksByMessage,
  getForkName,
  getForksOf,
  getForksToExport,
  getNameFromPrompt,
  getListedForkName,
  groupThreadsByRoot,
  isUntouchedChat,
  relinkForks,
} from './thread-forks';

const message = (
  id: string,
  role: IMessage['role'],
  extra: Partial<IMessage['metadata']> = {}
): IMessage => ({
  id: id as IMessage['id'],
  role,
  type: 'text',
  content: `${role} ${id}`,
  metadata: { model: getDefaultThread().settings.model, profile: null, timestamp: 1, ...extra },
});

const chat = [
  message('u1', 'user'),
  message('a1', 'assistant'),
  message('u2', 'user'),
  message('a2', 'assistant'),
];

const named = (name: string) => {
  const thread = getDefaultThread();
  return { ...thread, metadata: { ...thread.metadata, name } };
};

test('a fork copies up to and including the reply, without live-stream fields', () => {
  const root = named('Trip');
  const withActivity = [...chat];
  withActivity[1] = {
    ...withActivity[1],
    webActivity: { activity: 'searching' } as never,
    projectActivity: { kind: 'read' },
  };
  const fork = createFork(root, withActivity, 'a1');
  assert.ok(fork);
  assert.deepEqual(
    fork.messages.map(({ id }) => id),
    ['u1', 'a1']
  );
  assert.equal(fork.messages[1].webActivity, undefined);
  assert.equal(fork.messages[1].projectActivity, undefined);
  assert.equal(fork.thread.metadata.name, 'Fork of Trip');
  assert.deepEqual(fork.thread.metadata.fork, {
    rootId: root.id,
    parentId: root.id,
    sourceId: root.id,
    messageId: 'a1',
    depth: 1,
  });
  assert.notEqual(fork.thread.id, root.id);
  assert.equal(fork.thread.metadata.incognito, undefined);
});

test('only finished replies in non-demo chats can be forked', () => {
  const root = named('Trip');
  assert.equal(createFork(root, chat, 'u1'), null);
  assert.equal(createFork(root, chat, 'missing'), null);
  const streaming = [
    ...chat.slice(0, 3),
    message('a2', 'assistant', { requestState: 'streaming' }),
  ];
  assert.equal(createFork(root, streaming, 'a2'), null);
  const demo = { ...root, metadata: { ...root.metadata, isDemo: true } };
  assert.equal(createFork(demo, chat, 'a1'), null);
});

test('lineage goes three deep, then a fork becomes a sibling', () => {
  const root = named('Trip');
  const one = createFork(root, chat, 'a2')!.thread;
  const two = createFork(one, chat, 'a2')!.thread;
  const three = createFork(two, chat, 'a2')!.thread;
  const four = createFork(three, chat, 'a2')!.thread;

  assert.equal(three.metadata.fork?.depth, MAX_FORK_DEPTH);
  assert.equal(three.metadata.fork?.parentId, two.id);
  // The fourth is a sibling of the third: same parent, same depth, same root.
  assert.equal(four.metadata.fork?.depth, MAX_FORK_DEPTH);
  assert.equal(four.metadata.fork?.parentId, two.id);
  assert.equal(four.metadata.fork?.rootId, root.id);
  // It still records the chat it was copied from.
  assert.equal(four.metadata.fork?.sourceId, three.id);
});

test('at the cap, lineage and links point at the chat the fork was copied from', () => {
  const root = named('Trip');
  const one = createFork(root, chat, 'a1')!.thread;
  const two = createFork(one, chat, 'a1')!.thread;
  const three = createFork(two, chat, 'a1')!.thread;
  // A reply made in the depth-3 chat after its own fork point, which its parent doesn't have.
  const threeMessages = [...chat.slice(0, 2), message('u9', 'user'), message('a9', 'assistant')];
  const sibling = createFork(three, threeMessages, 'a9')!.thread;
  const family = [root, one, two, three, sibling];

  assert.equal(sibling.metadata.fork?.parentId, two.id);
  assert.deepEqual(
    getForkLineage(sibling, family).map((link) => link?.id),
    [root.id, one.id, two.id, three.id]
  );
  assert.deepEqual(
    getForkLinksByMessage(sibling, family)
      .get('a9')
      ?.map(({ id }) => id),
    [three.id]
  );
  assert.deepEqual(
    getForkLinksByMessage(three, family)
      .get('a9')
      ?.map(({ id }) => id),
    [sibling.id]
  );
});

test('fork names are numbered within the family', () => {
  const root = named('Trip');
  const one = createFork(root, chat, 'a1', { name: getForkName('Trip', []) })!.thread;
  assert.equal(one.metadata.name, 'Fork 1 of Trip');
  const two = createFork(root, chat, 'a1', { name: getForkName('Trip', [one]) })!.thread;
  assert.equal(two.metadata.name, 'Fork 2 of Trip');
  // A deleted fork's number isn't reused, and renamed forks still count.
  const renamed = { ...one, metadata: { ...one.metadata, name: 'Cheaper' } };
  assert.equal(getForkName('Trip', [renamed, two]), 'Fork 3 of Trip');
  assert.equal(getForkName('Trip', [two]), 'Fork 3 of Trip');
});

test('a fork of an incognito chat is incognito', () => {
  const root = named('Trip');
  const incognito = createFork(root, chat, 'a1', { incognito: true })!.thread;
  assert.equal(incognito.metadata.incognito, true);
  assert.equal(createFork(incognito, chat, 'a1')!.thread.metadata.incognito, true);
});

test('forks group under their root, and list alone when the root is gone', () => {
  const root = named('Trip');
  const other = named('Other');
  const one = createFork(root, chat, 'a1')!.thread;
  const two = { ...createFork(one, chat, 'a1')!.thread };
  two.metadata = { ...two.metadata, timestamp: one.metadata.timestamp + 1 };

  const groups = groupThreadsByRoot([two, root, other, one]);
  assert.deepEqual(
    groups.map(({ thread, forks }) => [thread.id, forks.map(({ id }) => id)]),
    [
      [root.id, [two.id, one.id]],
      [other.id, []],
    ]
  );

  const orphaned = groupThreadsByRoot([one, two, other]);
  assert.deepEqual(
    orphaned.map(({ thread }) => thread.id),
    [one.id, two.id, other.id]
  );
});

test('lineage runs root first and marks a missing ancestor', () => {
  const root = named('Trip');
  const one = createFork(root, chat, 'a1')!.thread;
  const two = createFork(one, chat, 'a1')!.thread;

  assert.deepEqual(
    getForkLineage(two, [root, one, two]).map((link) => link?.name),
    ['Trip', 'Fork of Trip']
  );
  // A deleted middle chat leaves a gap after the root; a deleted root leaves only the gap.
  assert.deepEqual(
    getForkLineage(two, [root, two]).map((link) => link?.name ?? null),
    ['Trip', null]
  );
  assert.deepEqual(getForkLineage(two, [two]), [null]);
  assert.deepEqual(getForkLineage(root, [root]), []);
});

test('a reply links to the other chats that branch there', () => {
  const root = named('Trip');
  const atFirst = createFork(root, chat, 'a1')!.thread;
  const alsoAtFirst = createFork(root, chat, 'a1')!.thread;
  const atSecond = createFork(root, chat, 'a2')!.thread;
  const family = [root, atFirst, alsoAtFirst, atSecond];

  const fromRoot = getForkLinksByMessage(root, family);
  assert.deepEqual(
    fromRoot.get('a1')?.map(({ id }) => id),
    [atFirst.id, alsoAtFirst.id]
  );
  assert.deepEqual(
    fromRoot.get('a2')?.map(({ id }) => id),
    [atSecond.id]
  );

  // From a fork: its parent and its sibling at the fork point, never itself.
  const fromFork = getForkLinksByMessage(atFirst, family);
  assert.deepEqual(
    fromFork.get('a1')?.map(({ id }) => id),
    [root.id, alsoAtFirst.id]
  );
});

test('a chat takes its name from its first prompt, once, unless renamed by hand', () => {
  const fresh = getDefaultThread();
  assert.equal(getNameFromPrompt(fresh, [], '  Plan   a trip\nto Lisbon'), 'Plan a trip');
  const long = getNameFromPrompt(fresh, [], 'x'.repeat(80))!;
  assert.equal(long.length, 48);
  assert.ok(long.endsWith('…'));
  assert.equal(getNameFromPrompt(fresh, [], '   '), null);
  // Not its first prompt, already named from one, or renamed by hand: the name stays.
  assert.equal(getNameFromPrompt(fresh, chat, 'Next question'), null);
  const prompted = { ...fresh, metadata: { ...fresh.metadata, nameSource: 'prompt' as const } };
  assert.equal(getNameFromPrompt(prompted, [], 'Next question'), null);
  const custom = { ...fresh, metadata: { ...fresh.metadata, nameSource: 'custom' as const } };
  assert.equal(getNameFromPrompt(custom, [], 'Next question'), null);

  // A fork's first prompt is the one right after its copied messages.
  const fork = createFork(named('Trip'), chat, 'a1', { name: getForkName('Trip', []) })!;
  assert.equal(getNameFromPrompt(fork.thread, fork.messages, 'Make it cheaper'), 'Make it cheaper');
  const later = [...fork.messages, message('u9', 'user'), message('a9', 'assistant')];
  assert.equal(getNameFromPrompt(fork.thread, later, 'Next question'), null);
});

test('a chat can switch incognito until something is sent in it', () => {
  const fresh = named('New chat');
  assert.equal(isUntouchedChat(fresh, []), true);
  assert.equal(isUntouchedChat(fresh, chat), false);

  // A fork holding only its copies is untouched; one more message and it isn't.
  const fork = createFork(named('Trip'), chat, 'a1', {})!;
  assert.equal(isUntouchedChat(fork.thread, fork.messages), true);
  assert.equal(isUntouchedChat(fork.thread, [...fork.messages, message('u9', 'user')]), false);

  const demo = { ...fresh, metadata: { ...fresh.metadata, isDemo: true } };
  assert.equal(isUntouchedChat(demo, []), false);
});

test('a numbered fork lists by its number under its chat', () => {
  assert.equal(getListedForkName('Fork 2 of Trip plan'), 'Fork 2');
  assert.equal(getListedForkName('Make it cheaper'), 'Make it cheaper');
  assert.equal(getListedForkName('Forked 2 of Trip'), 'Forked 2 of Trip');
});

test("a fork joins its source's project, and the family is found from any of its chats", () => {
  const root = named('Trip');
  const inProject = { ...root, metadata: { ...root.metadata, projectId: 'p' } };
  const first = createFork(inProject, chat, 'a1')!.thread;
  const second = createFork(first, chat, 'a2')!.thread;
  assert.equal(second.metadata.projectId, 'p');
  assert.ok(!('projectId' in createFork(root, chat, 'a1')!.thread.metadata));
  const all = [second, first, named('Other'), inProject];
  for (const { id } of [root, first, second]) {
    assert.deepEqual(getFamilyIds(all, id), new Set([root.id, first.id, second.id]));
  }
  // Its first chat is gone.
  assert.deepEqual(getFamilyIds([second, first], first.id), new Set([first.id, second.id]));
});

test('the forks of a chat are those made from it or from its forks', () => {
  const root = named('Trip');
  const from = (source: ReturnType<typeof named>) => createFork(source, chat, 'a1')!.thread;
  const one = from(root);
  const two = from(one);
  const three = from(two);
  // At the depth limit this is a sibling of `three`, but it was made from it.
  const sibling = from(three);
  const other = named('Other');
  const all = [sibling, three, two, one, other, root];
  const idsOf = (chats: typeof all, { id }: typeof root) => getForksOf(chats, id).map((c) => c.id);
  assert.deepEqual(idsOf(all, root), [sibling.id, three.id, two.id, one.id]);
  assert.deepEqual(idsOf(all, two), [sibling.id, three.id]);
  assert.deepEqual(idsOf(all, three), [sibling.id]);
  assert.deepEqual(idsOf(all, other), []);
  // With the forks between them deleted, only the root still knows.
  assert.deepEqual(idsOf([three, root], root), [three.id]);
  assert.deepEqual(idsOf([three, one, root], one), []);
});

test('incognito forks are counted, and never handed to an export', () => {
  const root = named('Trip');
  const saved = createFork(root, chat, 'a1')!.thread;
  const incognito = createFork(root, chat, 'a1', { incognito: true })!.thread;
  const nested = createFork(incognito, chat, 'a1')!.thread;
  const { forks, incognitoForkCount } = getForksToExport([incognito, nested, saved, root], root.id);
  assert.deepEqual(
    forks.map(({ id }) => id),
    [saved.id]
  );
  assert.equal(incognitoForkCount, 2);
});

test('forks from a file are linked anew under the chat they came with', () => {
  let count = 0;
  const newId = () => `gone-${(count += 1)}`;
  const relink = (links: Record<string, { parentId: string; sourceId: string } | undefined>) =>
    relinkForks(
      { id: 'ROOT', exportedId: 'root' },
      Object.entries(links).map(([exportedId, link]) => ({
        id: exportedId.toUpperCase(),
        exportedId,
        link,
      })),
      newId
    ).map(({ rootId, parentId, sourceId, depth }) => {
      assert.equal(rootId, 'ROOT');
      return `${parentId} ${sourceId} ${depth}`;
    });

  // A fork can come before the one it was made from.
  assert.deepEqual(
    relink({
      c: { parentId: 'b', sourceId: 'c2' },
      b: { parentId: 'a', sourceId: 'a' },
      a: { parentId: 'root', sourceId: 'root' },
      c2: { parentId: 'b', sourceId: 'b' },
    }),
    ['B C2 3', 'A A 2', 'ROOT ROOT 1', 'B B 3']
  );
  // The exported chat was itself at the limit: what was made from it was its sibling, now its fork.
  assert.deepEqual(
    relink({
      a: { parentId: 'not-here', sourceId: 'root' },
      b: { parentId: 'not-here', sourceId: 'a' },
      c: { parentId: 'not-here', sourceId: 'b' },
      d: { parentId: 'not-here', sourceId: 'c' },
    }),
    ['ROOT ROOT 1', 'A A 2', 'B B 3', 'B C 3']
  );
  // Made from a fork that was deleted since, which the breadcrumb still shows.
  assert.deepEqual(relink({ a: { parentId: 'x', sourceId: 'x' } }), ['gone-2 gone-1 2']);
  // Links that are missing or go in circles.
  assert.deepEqual(
    relink({
      a: undefined,
      b: { parentId: 'b', sourceId: 'b' },
      c: { parentId: 'd', sourceId: 'd' },
      d: { parentId: 'c', sourceId: 'c' },
    }),
    ['ROOT ROOT 1', 'ROOT ROOT 1', 'D D 2', 'ROOT C 1']
  );
});
