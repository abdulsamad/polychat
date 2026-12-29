import {
  useContext,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react';
import {
  AnimatePresence,
  motion,
  PresenceContext,
  usePresence,
  useReducedMotion,
} from 'motion/react';

import { cn } from '@/utils';
import { ENTER, keepInScript, LEAVE } from '@/utils/swap-motion';

export type ComposerKind = 'composer' | 'demo' | 'sign-in' | 'selection';

// Solid, as the shell still covers messages while it shrinks to it.
const OFFER =
  'rounded-2xl border-primary/20 bg-[color-mix(in_srgb,hsl(var(--primary))_4%,hsl(var(--background)))]';
const LOOKS: Record<ComposerKind, string> = {
  composer:
    'rounded-[1.4rem] border-input bg-card/95 shadow-[0_12px_36px_hsl(var(--foreground)/0.08)] group-has-[.composer-shell:focus-within]/place:border-ring group-has-[.composer-shell:focus-within]/place:shadow-[0_0_0_3px_hsl(var(--ring)/0.18)]',
  demo: OFFER,
  'sign-in': OFFER,
  selection: 'rounded-2xl border-border/80 bg-card shadow-[0_8px_28px_hsl(var(--foreground)/0.1)]',
};

/**
 * One of the panels that share the place. The one that leaves gives up its room at once, so what is
 * above moves with the rest of the page and not after the fade.
 */
const Panel = ({ kind, children }: { kind: ComposerKind; children: ReactNode }) => {
  const [isPresent, remove] = usePresence();
  // The one that is there when the page opens doesn't move in.
  const isFirst = useContext(PresenceContext)?.initial === false;
  // A chat that opens is drawn first: the move would be over before anyone could see it.
  const isShown = useDeferredValue(isPresent, isFirst);
  const isStill = useReducedMotion();
  const away = { opacity: 0, y: isStill ? 0 : 4 };

  useEffect(() => {
    if (isPresent || isShown) return;
    // Motion says nothing when there is nothing left to move, as for one that never came into view.
    const timer = setTimeout(remove, LEAVE.duration * 1000);
    return () => clearTimeout(timer);
  }, [isPresent, isShown, remove]);

  return (
    <motion.div
      data-panel={kind}
      inert={!isPresent}
      className={cn('w-full', isPresent ? 'relative' : 'absolute inset-x-0 bottom-0')}
      initial={isFirst ? false : away}
      animate={isShown ? { opacity: 1, y: 0 } : away}
      transition={isShown ? ENTER : LEAVE}
      onUpdate={isStill ? keepInScript : undefined}>
      {children}
    </motion.div>
  );
};

const FIT = 'fit-shell';
const endFit = (element: Element) =>
  element.getAnimations().forEach((animation) => animation.id === FIT && animation.cancel());

/**
 * Where the composer is, and what stands in for it. They share one shell, which stays and takes the
 * size and look of the panel in it, while the panels fade. Each panel marks what the shell goes
 * behind with `data-shell-box`, and draws no box of its own.
 */
const ComposerPlace = ({ kind, children }: { kind: ComposerKind; children: ReactNode }) => {
  const placeRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const isStill = useReducedMotion();
  // With the panels, which wait for the chat that opens.
  const shown = useDeferredValue(kind);
  const lastRef = useRef(shown);

  useLayoutEffect(() => {
    const place = placeRef.current;
    const shell = shellRef.current;
    const box = place?.querySelector<HTMLElement>(`[data-panel="${shown}"] [data-shell-box]`);
    if (!place || !shell || !box) return;
    const isSwap = lastRef.current !== shown;
    lastRef.current = shown;
    // Its color blends only now: a change of theme has to show at once.
    if (isSwap) shell.dataset.swapping = '';
    const before = shell.offsetHeight;
    // Before the browser paints, so the shell grows with what is typed.
    const fit = () => {
      shell.style.height = `${box.offsetHeight}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box, { box: 'border-box' });

    if (isSwap) {
      const timing = {
        id: FIT,
        duration: isStill ? 0 : ENTER.duration * 1000,
        easing: `cubic-bezier(${ENTER.ease.join()})`,
      };
      endFit(shell);
      // Without an end it goes to the height above, also when that changes on the way.
      shell.animate([{ height: `${before}px`, offset: 0 }], timing);
      // What is in the shell stays inside it as it moves, on both panels.
      for (const each of place.querySelectorAll<HTMLElement>('[data-shell-box]')) {
        const cutTo = (height: number) =>
          `inset(${Math.max(0, each.offsetHeight - height)}px 0 0 round 1.25rem)`;
        endFit(each);
        each.animate(
          { clipPath: [cutTo(before), cutTo(box.offsetHeight)] },
          { ...timing, fill: each === box ? 'none' : 'forwards' }
        );
      }
    }
    const timer = setTimeout(() => delete shell.dataset.swapping, ENTER.duration * 1000);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      delete shell.dataset.swapping;
    };
  }, [shown, isStill]);

  return (
    <div ref={placeRef} className="composer-place group/place relative mx-auto w-full max-w-4xl">
      <div
        ref={shellRef}
        aria-hidden="true"
        className={cn(
          'composer-frame pointer-events-none absolute inset-x-0 bottom-0 border',
          LOOKS[shown]
        )}
      />
      <AnimatePresence initial={false}>
        <Panel key={kind} kind={kind}>
          {children}
        </Panel>
      </AnimatePresence>
    </div>
  );
};

export default ComposerPlace;
