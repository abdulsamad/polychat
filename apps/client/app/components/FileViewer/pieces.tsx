/*
 * Draws what `utils/python/document-text.ts` read. The file is outside input: all of it goes in as
 * text, and nothing here becomes a link, a picture, HTML or anything that loads.
 */
import { Fragment, memo, useState, type ReactNode } from 'react';
import { ImageIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import type { FilePiece } from '@/utils/file-text/read';
import type { DocumentCell, DocumentComment, DocumentSpan } from '@/utils/python/document-text';

const CELLS_AT_ONCE = 1_000;
/** Real files put a table in a table, but no more than that. */
const MAX_DEPTH = 4;

const MAX_WORD_CHARS = 500;
const longWord = new RegExp(`(\\S{${MAX_WORD_CHARS}})`);

/** Text with places to break inside endless words, whose lines take a browser minutes to work out. */
const Words = ({ children: text }: { children: string }) =>
  text.length < MAX_WORD_CHARS
    ? text
    : text.split(longWord).map((part, at) => (
        <Fragment key={at}>
          {part}
          {part.length === MAX_WORD_CHARS && <wbr />}
        </Fragment>
      ));

const Mark = ({ children, icon }: { children: ReactNode; icon?: boolean }) => (
  <span className="inline-flex max-w-full items-baseline gap-1 rounded bg-muted px-1.5 text-[0.8125rem] text-muted-foreground">
    {icon && <ImageIcon aria-hidden="true" className="size-3.5 shrink-0 self-center" />}
    <span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">
      {children}
    </span>
  </span>
);

const markTags = { added: 'ins', deleted: 'del', struck: 's' } as const;
export const markClassNames = {
  added:
    'rounded-xs bg-emerald-500/15 text-emerald-800 underline decoration-1 underline-offset-2 dark:text-emerald-300',
  deleted: 'rounded-xs bg-destructive/10 text-destructive line-through decoration-1',
  struck: undefined,
};

const Span = ({ span: { text, mark, apart } }: { span: DocumentSpan }) => {
  if (apart?.kind === 'comment') return null;
  if (apart?.kind === 'footnote') {
    return (
      <sup className="px-0.5 text-xs leading-none">
        <span className="sr-only">Footnote </span>
        {apart.number}
      </sup>
    );
  }
  if (apart?.kind === 'object') return <Mark>{apart.name}</Mark>;
  if (apart) return <Mark icon>{apart.name ? `Picture: ${apart.name}` : 'Picture'}</Mark>;
  if (!mark) return <Words>{text}</Words>;
  const Tag = markTags[mark];
  return (
    <Tag className={markClassNames[mark]}>
      <Words>{text}</Words>
    </Tag>
  );
};

/** Numbers alone follow what they stand in, such as an Arabic table. */
const getDir = (spans: readonly DocumentSpan[]) =>
  spans.some(({ text }) => /\p{L}/u.test(text)) ? 'auto' : undefined;

const isPlainPicture = ({ apart }: DocumentSpan) => apart?.kind === 'picture' && !apart.name;

const Spans = ({ spans }: { spans: readonly DocumentSpan[] }) => {
  const shown: ReactNode[] = [];
  for (let at = 0; at < spans.length; at += 1) {
    let count = 0;
    while (at + count < spans.length && isPlainPicture(spans[at + count])) count += 1;
    if (count > 1) {
      shown.push(
        <Mark key={at} icon>
          {count} pictures
        </Mark>
      );
      at += count - 1;
    } else shown.push(<Span key={at} span={spans[at]} />);
  }
  return shown;
};

const Comment = ({ comment: { author, about, text } }: { comment: DocumentComment }) => (
  <p
    dir="auto"
    className="my-1.5 border-s-2 border-amber-500/60 ps-2.5 text-sm font-normal text-muted-foreground [overflow-wrap:anywhere]">
    <span className="font-medium text-foreground">
      Comment{author && ' by '}
      {author && <bdi>{author}</bdi>}
    </span>
    {about && (
      <>
        {' on "'}
        <bdi>{about}</bdi>&quot;
      </>
    )}
    :{' '}
    <bdi>
      <Words>{text}</Words>
    </bdi>
  </p>
);

/** The comments in a paragraph, below it. */
const Comments = ({ spans }: { spans: readonly DocumentSpan[] }) =>
  spans.map(({ apart }, at) =>
    apart?.kind === 'comment' ? <Comment key={at} comment={apart.comment} /> : null
  );

const headingClassNames = ['text-xl', 'text-lg', 'text-base', 'text-[0.9375rem]'];

const getText = (piece: FilePiece): string => {
  if ('spans' in piece) return piece.spans.map(({ text }) => text).join('');
  if ('pieces' in piece) return piece.pieces.map(getText).join(' ');
  if (piece.kind === 'table') {
    return piece.rows
      .map((row) => row.map(({ pieces }) => pieces.map(getText).join(' ')).join(' / '))
      .join('; ');
  }
  return 'text' in piece ? piece.text : '';
};

const isFromRight = (text: string) => /^[^\p{L}]*[\u0590-\u08ff]/u.test(text);

const Cell = ({ cell: { pieces, sameAs }, depth }: { cell: DocumentCell; depth: number }) => (
  <div className="min-w-16 [overflow-wrap:anywhere]">
    {sameAs ? (
      <span className="text-muted-foreground italic">as {sameAs}</span>
    ) : (
      <Pieces pieces={pieces} depth={depth + 1} />
    )}
  </div>
);

/** The cells of a row, each over the columns it was merged with. */
const mergeCells = (row: readonly DocumentCell[]) =>
  row.flatMap((cell, at) => {
    if (cell.sameAs === 'left' && at > 0) return [];
    let span = 1;
    while (row[at + span]?.sameAs === 'left') span += 1;
    return { cell, span };
  });

/** With lines between the columns, or a merged cell looks like one with blanks beside it. */
const cellClassName =
  'border-b border-border px-3 py-2 text-start align-top not-first:border-s [&_p]:my-0';

const DocumentTable = ({
  rows,
  columns,
  hasTitle,
  title,
  depth,
}: {
  rows: readonly DocumentCell[][];
  columns: number;
  /** Its first row is one title over all columns. */
  hasTitle?: boolean;
  title?: string;
  depth: number;
}) => {
  const [first, ...rest] = rows;
  const [limit, setLimit] = useState(Math.max(10, Math.floor(CELLS_AT_ONCE / columns)));
  const caption = hasTitle ? first.find(({ pieces }) => pieces.length) : undefined;
  const text = rows[hasTitle ? 1 : 0]?.flatMap(({ pieces }) => pieces.map(getText)).join(' ') ?? '';
  const left = rest.length - limit;
  return (
    <div className="my-4 min-w-0">
      <div
        // Reachable with the keyboard, which scrolls it.
        tabIndex={0}
        role="group"
        aria-label={title ? `Table: ${title}` : 'Table'}
        className="overflow-x-auto overscroll-x-contain rounded-lg border border-border bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
        <table
          dir={isFromRight(text) ? 'rtl' : undefined}
          className="w-full border-collapse text-sm [&_tbody>tr:last-child>td]:border-b-0">
          {(caption || title) && (
            <caption className="border-b border-border bg-muted/60 px-3 py-2 text-start font-semibold [overflow-wrap:anywhere] [&_p]:my-0">
              {caption ? <Pieces pieces={caption.pieces} depth={depth + 1} /> : title}
            </caption>
          )}
          {!hasTitle && (
            <thead className="bg-muted/60">
              <tr>
                {mergeCells(first).map(({ cell, span }, at) => (
                  <th
                    key={at}
                    scope={span > 1 ? 'colgroup' : 'col'}
                    colSpan={span}
                    className={`${cellClassName} font-semibold`}>
                    <Cell cell={cell} depth={depth} />
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {rest.slice(0, limit).map((row, at) => (
              <tr key={at}>
                {mergeCells(row).map(({ cell, span }, column) => (
                  <td key={column} colSpan={span} className={cellClassName}>
                    <Cell cell={cell} depth={depth} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {left > 0 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2 pointer-coarse:h-11"
          onClick={() => setLimit(limit * 2)}>
          Show {Math.min(limit, left).toLocaleString()} more rows ({left.toLocaleString()} left)
        </Button>
      )}
    </div>
  );
};

const Piece = ({
  piece,
  depth,
}: {
  piece: Exclude<FilePiece, { kind: 'item' }>;
  depth: number;
}) => {
  switch (piece.kind) {
    case 'text':
      return (
        <p className="[overflow-wrap:anywhere] [tab-size:4] whitespace-pre-wrap [unicode-bidi:plaintext]">
          <Words>{piece.text}</Words>
        </p>
      );
    case 'paragraph':
      return (
        <>
          <p
            dir={getDir(piece.spans)}
            className="my-2.5 [overflow-wrap:anywhere] whitespace-pre-wrap">
            <Spans spans={piece.spans} />
          </p>
          <Comments spans={piece.spans} />
        </>
      );
    case 'heading': {
      const Tag = `h${Math.min(piece.level + 2, 6)}` as 'h3';
      return (
        <>
          <Tag
            dir="auto"
            className={`mt-6 mb-2 leading-snug font-semibold [overflow-wrap:anywhere] whitespace-pre-wrap ${headingClassNames[Math.min(piece.level, 4) - 1]}`}>
            {piece.label && <bdi className="me-2">{piece.label}</bdi>}
            <Spans spans={piece.spans} />
          </Tag>
          <Comments spans={piece.spans} />
        </>
      );
    }
    case 'table':
      return (
        <DocumentTable
          rows={piece.rows}
          columns={piece.columns}
          hasTitle={piece.hasTitle}
          depth={depth}
        />
      );
    case 'chart':
      return (
        <>
          <DocumentTable
            title={piece.title}
            columns={piece.rows[0].length}
            rows={piece.rows.map((row) =>
              row.map((text) => ({
                pieces: text ? [{ kind: 'paragraph', spans: [{ text, mark: '' }] }] : [],
              }))
            )}
            depth={depth}
          />
          {piece.isCut && (
            <p className="-mt-2 mb-4 text-sm text-muted-foreground">
              The chart has more numbers than these.
            </p>
          )}
        </>
      );
    case 'box':
      return (
        <div className="my-3 rounded-lg border border-border px-3 [&>:first-child]:mt-2.5 [&>:last-child]:mb-2.5">
          <Pieces pieces={piece.pieces} depth={depth + 1} />
        </div>
      );
    case 'speaker-notes':
      return (
        <div className="my-3 rounded-lg bg-muted/60 px-3 py-2.5 text-sm [&>:last-child]:mb-0">
          <p className="font-medium text-muted-foreground">Speaker notes</p>
          <Pieces pieces={piece.pieces} depth={depth + 1} />
        </div>
      );
    case 'footnote':
      return (
        <div className="my-2 flex gap-2 text-sm text-muted-foreground [&_p]:my-0">
          <span>
            <span className="sr-only">Footnote </span>
            {piece.number}
          </span>
          <div className="min-w-0 flex-1">
            <Pieces pieces={piece.pieces} depth={depth + 1} />
          </div>
        </div>
      );
    case 'comment':
      return <Comment comment={piece.comment} />;
    case 'slide':
      return (
        <h3 className="mt-8 mb-3 border-t border-border pt-5 text-lg leading-snug font-semibold [overflow-wrap:anywhere]">
          <span className="block text-sm font-medium text-muted-foreground">
            Slide {piece.number}
            {piece.isHidden && ' (hidden)'}
          </span>
          {piece.title && (
            <span dir="auto" className="block">
              {piece.title}
            </span>
          )}
        </h3>
      );
    case 'edge':
      return (
        <p dir="auto" className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {piece.edge}: <bdi>{piece.text}</bdi>
        </p>
      );
  }
};

type Item = Extract<FilePiece, { kind: 'item' }>;

/** Flat, with the level as an indent: a clause can come without the one it belongs under. */
const Items = ({ items }: { items: readonly Item[] }) => (
  // Safari drops a list without markers unless it is told that this is one.
  <ul role="list" className="my-2.5 grid gap-1.5">
    {items.map(({ level, label, spans }, at) => (
      <li
        key={at}
        dir="auto"
        className="min-w-0"
        style={{ paddingInlineStart: `${Math.min(level, 6) * 1.125}rem` }}>
        <div className="flex gap-2">
          {label === '-' ? (
            <span aria-hidden="true" className="text-muted-foreground">
              &bull;
            </span>
          ) : (
            label && <bdi className="max-w-[40%] shrink-0 tabular-nums">{label}</bdi>
          )}
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere] whitespace-pre-wrap">
            <Spans spans={spans} />
          </span>
        </div>
        <Comments spans={spans} />
      </li>
    ))}
  </ul>
);

const Pieces = ({ pieces, depth = 0 }: { pieces: readonly FilePiece[]; depth?: number }) => {
  if (depth > MAX_DEPTH) return <p dir="auto">{pieces.map(getText).join(' ')}</p>;
  const groups: (Item[] | Exclude<FilePiece, Item>)[] = [];
  for (const piece of pieces) {
    const last = groups.at(-1);
    if (piece.kind !== 'item') groups.push(piece);
    else if (Array.isArray(last)) last.push(piece);
    else groups.push([piece]);
  }
  return groups.map((group, at) => (
    <Fragment key={at}>
      {Array.isArray(group) ? <Items items={group} /> : <Piece piece={group} depth={depth} />}
    </Fragment>
  ));
};

/** Skipped by the browser while it is off the screen, but found by its search. */
export const FilePart = memo(({ pieces }: { pieces: FilePiece[] }) => (
  <div className="[contain-intrinsic-size:auto_50rem] [content-visibility:auto] [&:first-child>:first-child]:mt-0 [&:first-child>h3:first-child]:border-t-0 [&:first-child>h3:first-child]:pt-0">
    <Pieces pieces={pieces} />
  </div>
));
FilePart.displayName = 'FilePart';
