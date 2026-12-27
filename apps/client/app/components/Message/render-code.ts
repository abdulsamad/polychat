import { createElement, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import {
  createElement as createCodeElement,
  type SyntaxHighlighterProps,
} from 'react-syntax-highlighter';

type CodeRenderer = NonNullable<SyntaxHighlighterProps['renderer']>;
type CodeTheme = Parameters<CodeRenderer>[0]['stylesheet'];
type CodeNode = Parameters<CodeRenderer>[0]['rows'][number];

interface TokenProps {
  className?: string;
  style?: CSSProperties;
}

const propsByTheme = new WeakMap<CodeTheme, Map<string, TokenProps>>();

/** What the highlighter gives a token, asked for once per kind of token. */
const getTokenProps = (stylesheet: CodeTheme, classNames: string[]) => {
  let known = propsByTheme.get(stylesheet);
  if (!known) propsByTheme.set(stylesheet, (known = new Map()));
  const kind = classNames.join(' ');
  let props = known.get(kind);
  if (!props) {
    const element = createCodeElement({
      node: {
        type: 'element',
        tagName: 'span',
        properties: { className: classNames },
        children: [],
      },
      stylesheet,
      useInlineStyles: true,
      key: kind,
    }) as ReactElement<TokenProps>;
    props = { className: element.props.className, style: element.props.style };
    known.set(kind, props);
  }
  return props;
};

/**
 * Colors code as the highlighter does. Its own renderer goes through the whole theme again for every
 * token, which held up opening a chat with much code for seconds on a phone.
 */
export const renderCode: CodeRenderer = ({ rows, stylesheet }) => {
  const render = (node: CodeNode, key: number): ReactNode =>
    node.type === 'text'
      ? node.value
      : createElement(
          node.tagName ?? 'span',
          { key, ...getTokenProps(stylesheet, node.properties?.className ?? []) },
          node.children?.map(render)
        );
  return rows.map(render);
};
