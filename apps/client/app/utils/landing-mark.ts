import type { Landing } from '@/utils/message-landing';

const HOLD_MS = 1700;
const FADE_STEP_MS = 100;
/** Highlights can't be animated, so the words go through paler ones (`app.css`). */
const HIGHLIGHTS = ['found', 'found-pale', 'found-paler'];
const TOTAL_MS = HOLD_MS + FADE_STEP_MS * HIGHLIGHTS.length;

/** Text and messages get a tint. What has a background of its own would cover it. */
const TINTED = '[data-message-id], p, li, h1, h2, h3, .katex';

export const canHighlight = () => typeof Highlight === 'function' && Boolean(CSS.highlights);

const tint = (element: HTMLElement, startedAt: number, isReduced: boolean, stays: boolean) => {
  const primary = 'var(--primary)';
  // The tint is pale enough for links on it to stay readable, so it has an edge.
  const [marked, clear] = element.matches(TINTED)
    ? [
        {
          backgroundColor: `hsl(${primary} / 0.07)`,
          boxShadow: `0 0 0 6px hsl(${primary} / 0.07)`,
          outline: `1px solid hsl(${primary} / 0.4)`,
          outlineOffset: '5px',
        },
        {
          backgroundColor: 'transparent',
          boxShadow: '0 0 0 6px transparent',
          outline: '1px solid transparent',
          outlineOffset: '5px',
        },
      ]
    : [`hsl(${primary})`, 'transparent'].map((color) => ({
        outline: `2px solid ${color}`,
        outlineOffset: '-2px',
      }));
  const animation = element.animate(
    [marked, { ...marked, offset: HOLD_MS / TOTAL_MS }, isReduced || stays ? marked : clear],
    { duration: TOTAL_MS, iterations: stays ? Infinity : 1 }
  );
  animation.currentTime = performance.now() - startedAt;
  return animation;
};

/** Marks what a jump landed on for about two seconds, or until ended. Returns what ends it. */
export const markLanding = (landing: Landing, find: () => Landing | null, stays = false) => {
  const startedAt = performance.now();
  const isReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let words = landing.words;
  let step = 0;
  let animation: Animation | undefined;

  const clearWords = () => HIGHLIGHTS.forEach((name) => CSS.highlights?.delete(name));
  const draw = ({ block }: Landing) => {
    if (words.length && canHighlight()) {
      clearWords();
      CSS.highlights.set(HIGHLIGHTS[step], new Highlight(...words));
    } else animation = tint(block, startedAt, isReduced, stays);
  };
  draw(landing);

  // Safari draws no highlight in text that can't be selected, which on touch is all of a message's.
  // It can be until a press, which would otherwise start a selection of the browser's own.
  const body = landing.message.querySelector<HTMLElement>('.message');
  const lockText = () => body?.style.removeProperty('-webkit-user-select');
  if (words.length) body?.style.setProperty('-webkit-user-select', 'text');
  landing.message.addEventListener('pointerdown', lockText, { once: true });

  // Code is drawn again once its colors have loaded, and a reply as it streams.
  const observer = new MutationObserver(() => {
    if (!words.some(({ collapsed }) => collapsed)) return;
    const next = find();
    clearWords();
    animation?.cancel();
    words = next?.words ?? [];
    if (next) draw(next);
  });
  observer.observe(landing.message, { childList: true, characterData: true, subtree: true });

  const end = () => {
    clearTimeout(timer);
    observer.disconnect();
    clearWords();
    animation?.cancel();
    lockText();
    landing.message.removeEventListener('pointerdown', lockText);
  };
  const fade = () => {
    step += 1;
    if (isReduced || step === HIGHLIGHTS.length) {
      end();
      return;
    }
    const highlight = CSS.highlights?.get(HIGHLIGHTS[step - 1]);
    if (highlight) {
      clearWords();
      CSS.highlights.set(HIGHLIGHTS[step], highlight);
    }
    timer = setTimeout(fade, FADE_STEP_MS);
  };
  let timer = stays ? undefined : setTimeout(fade, HOLD_MS);
  return end;
};
