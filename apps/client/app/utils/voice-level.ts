import { motionValue } from 'motion/react';

/** How loud the person is speaking, 0 to 1. Not in the store, as it changes with every frame. */
export const voiceLevel = motionValue(0);
