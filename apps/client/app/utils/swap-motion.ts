const EASE_OUT = [0.23, 1, 0.32, 1] as const;

/** For two things that trade places: the one that leaves is quick, and the other follows it. */
export const LEAVE = { duration: 0.16, ease: EASE_OUT };
export const ENTER = { duration: 0.26, delay: 0.05, ease: EASE_OUT };

/** For what stays in a row as the rest of it changes: quick, as it is seen many times a day. */
export const SLIDE = { duration: 0.24, ease: EASE_OUT };

/** For one thing that stays and takes another size, with what is in it. */
export const MORPH = { duration: 0.5, ease: EASE_OUT };

/**
 * As `onUpdate`, it keeps Motion from handing a fade to the browser. Firefox and Safari draw one
 * empty frame at the end of those. A fade that moves too is not handed over.
 */
export const keepInScript = () => undefined;
