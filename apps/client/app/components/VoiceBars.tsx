import { useEffect, useRef } from 'react';
import { motion, useReducedMotion, useSpring } from 'motion/react';

import { cn } from '@/utils';
import { voiceLevel } from '@/utils/voice-level';

/** Half the height of each bar: as an icon, in silence, and with a loud voice. */
const BARS = [
  { x: 2, y: 11.5, icon: 1.5, quiet: 0.4, loud: 4.5 },
  { x: 6, y: 11.5, icon: 5.5, quiet: 1.4, loud: 8 },
  { x: 10, y: 12, icon: 9, quiet: 2.6, loud: 10.5 },
  { x: 14, y: 11.5, icon: 3.5, quiet: 1.6, loud: 7.5 },
  { x: 18, y: 11.5, icon: 6.5, quiet: 2, loud: 9 },
  { x: 22, y: 11.5, icon: 1.5, quiet: 0.4, loud: 4.5 },
] as const;

const RIPPLE_STEP = 0.045;
const RIPPLE_SECONDS = 0.42;
const RIPPLE_END = RIPPLE_STEP * (BARS.length - 1) + RIPPLE_SECONDS;

type VoiceBarsMode = 'idle' | 'listening' | 'speaking';
type Bar = (typeof BARS)[number];

const getRipple = (seconds: number, index: number) => {
  const part = (seconds - index * RIPPLE_STEP) / RIPPLE_SECONDS;
  return part <= 0 || part >= 1 ? 1 : 1 - 0.5 * Math.sin(2 * Math.PI * part) * (1 - part);
};

const getHalfHeight = (
  bar: Bar,
  index: number,
  mode: VoiceBarsMode,
  time: number,
  level: number
) => {
  if (mode === 'speaking') {
    return bar.quiet + (bar.icon - bar.quiet) * (0.55 + 0.45 * Math.sin(time * 4 - index * 0.9));
  }
  const breath = 1 + 0.3 * Math.sin(time * 2 - index * 0.6);
  const sway = 0.75 + 0.25 * Math.sin(time * (9 + index * 1.7) + index * 2.1);
  return bar.quiet * breath + (bar.loud - bar.quiet) * level * sway;
};

/** Moves `value` toward `target`, the same at any frame rate. */
const ease = (value: number, target: number, passed: number, seconds: number) =>
  value + (target - value) * (1 - Math.exp(-passed / seconds));

interface VoiceBarsProps {
  /** `idle` is an icon, which ripples once as its button is pointed at. */
  mode?: VoiceBarsMode;
  className?: string;
}

/**
 * The sound wave of everything spoken. While listening it follows the voice: low and dim in
 * silence, taller and brighter the louder it is. It glides from one mode to the next. With reduced
 * motion only its brightness changes.
 */
const VoiceBars = ({ mode = 'idle', className }: VoiceBarsProps) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const shownRef = useRef({ halves: BARS.map(({ icon }): number => icon), opacity: 1, level: 0 });
  const isStill = useReducedMotion();

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const shown = shownRef.current;
    let frame = 0;
    let last = performance.now();
    let rippleStart = -Infinity;

    const draw = (now: number) => {
      const passed = Math.min((now - last) / 1000, 0.1);
      last = now;
      const time = now / 1000;
      const loudness = voiceLevel.get();
      // Quick to rise and slow to fall, or it flickers between words.
      shown.level = ease(shown.level, loudness, passed, loudness > shown.level ? 0.04 : 0.18);

      const opacity = mode === 'listening' ? 0.7 + 0.3 * shown.level : 1;
      shown.opacity = ease(shown.opacity, opacity, passed, 0.08);
      svg.style.opacity = shown.opacity.toFixed(3);

      const rippled = time - rippleStart;
      let isSettled = mode === 'idle' && rippled > RIPPLE_END;
      BARS.forEach((bar, index) => {
        const target =
          mode === 'idle' || isStill
            ? bar.icon * getRipple(rippled, index)
            : getHalfHeight(bar, index, mode, time, shown.level);
        const half = ease(shown.halves[index], target, passed, 0.05);
        shown.halves[index] = half;
        if (Math.abs(half - target) > 0.01) isSettled = false;
        const line = svg.children[index];
        line.setAttribute('y1', (bar.y - half).toFixed(2));
        line.setAttribute('y2', (bar.y + half).toFixed(2));
      });
      frame = isSettled ? 0 : requestAnimationFrame(draw);
    };
    const run = () => {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(draw);
    };
    run();

    const button = mode === 'idle' && !isStill ? svg.closest('button') : null;
    const ripple = () => {
      if (performance.now() / 1000 - rippleStart < RIPPLE_END) return;
      rippleStart = performance.now() / 1000;
      run();
    };
    const onEnter = ({ pointerType }: PointerEvent) => {
      if (pointerType === 'mouse') ripple();
    };
    const onFocus = () => {
      if (button?.matches(':focus-visible')) ripple();
    };
    button?.addEventListener('pointerenter', onEnter);
    button?.addEventListener('focus', onFocus);
    return () => {
      cancelAnimationFrame(frame);
      button?.removeEventListener('pointerenter', onEnter);
      button?.removeEventListener('focus', onFocus);
    };
  }, [isStill, mode]);

  return (
    <svg
      ref={svgRef}
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      className={cn('size-5 overflow-visible', className)}>
      {BARS.map(({ x, y, icon }) => (
        <line key={x} x1={x} x2={x} y1={y - icon} y2={y + icon} />
      ))}
    </svg>
  );
};

/** A light around a round button or badge that brightens with the voice. */
export const VoiceGlow = () => {
  const opacity = useSpring(voiceLevel, { stiffness: 260, damping: 34 });
  return (
    <motion.span
      aria-hidden="true"
      style={{ opacity }}
      className="pointer-events-none absolute -inset-1 -z-10 rounded-full bg-primary/50 blur-[6px]"
    />
  );
};

export default VoiceBars;
