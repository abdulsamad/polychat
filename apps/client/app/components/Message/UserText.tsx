import { Fragment, type ReactNode } from 'react';

import CodeBlock from '@/components/Message/CodeBlock';
import type { FormattedBlock, FormattedPart, TextMark } from '@/utils/user-formatting';
import MessageLink from './MessageLink';

const wrappers: Record<TextMark, (children: ReactNode) => ReactNode> = {
  bold: (children) => <strong className="font-bold">{children}</strong>,
  italic: (children) => <em>{children}</em>,
  strike: (children) => <del>{children}</del>,
  // On the bubble's own color, so it takes its shade from the text.
  code: (children) => (
    <code className="rounded-md bg-current/15 px-1.5 py-0.5 font-mono text-[0.85em] [box-decoration-break:clone] [overflow-wrap:anywhere]">
      {children}
    </code>
  ),
};

const renderPart = ({ text, marks, href }: FormattedPart) =>
  marks.reduceRight<ReactNode>(
    (children, mark) => wrappers[mark](children),
    href ? (
      <MessageLink href={href} inBubble>
        {text}
      </MessageLink>
    ) : (
      text
    )
  );

/** The user's own message, with the formatting they gave it and the rest as they typed it. */
const UserText = ({ blocks }: { blocks: FormattedBlock[] }) => (
  <div className="flex min-w-0 flex-col gap-2.5 [&>figure]:my-0">
    {blocks.map((block, index) =>
      block.type === 'code' ? (
        <CodeBlock
          key={index}
          code={block.code}
          language={block.language}
          index={blocks.slice(0, index + 1).filter(({ type }) => type === 'code').length}
        />
      ) : (
        <p
          key={index}
          className="whitespace-pre-wrap text-[0.9375rem] leading-6 [overflow-wrap:anywhere]">
          {block.parts.map((part, at) => (
            <Fragment key={at}>{renderPart(part)}</Fragment>
          ))}
        </p>
      )
    )}
  </div>
);

export default UserText;
