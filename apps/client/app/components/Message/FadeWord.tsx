import { useRef, type ComponentProps } from 'react';

// Keeps its first start, so later updates don't shift a running fade, and a word moved into bold or
// a list carries on instead of blinking out.
const FadeWord = ({
  'data-start': start,
  node: _node,
  ...rest
}: ComponentProps<'span'> & { 'data-start'?: number; node?: unknown }) => {
  const startRef = useRef<number | undefined>(undefined);
  if (start === undefined) startRef.current = undefined;
  else startRef.current ??= start;
  return (
    <span
      {...rest}
      {...(startRef.current ? { style: { animationDelay: `${startRef.current}ms` } } : {})}
    />
  );
};

export default FadeWord;
