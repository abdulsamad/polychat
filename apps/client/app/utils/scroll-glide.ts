/**
 * How softly the glide follows, as the time constant of a critically damped spring: it reaches
 * its top speed after this long and settles in about six of them. Slow enough that the lines of a
 * reply blend into one movement.
 */
const GLIDE_TIME_CONSTANT_MS = 150;
/** The same from `FAR_PX` behind and up, so a big block doesn't take long to reach. */
const CATCH_UP_TIME_CONSTANT_MS = 60;
/** Up to this far behind (a line or two), the glide keeps its soft pace. */
const NEAR_PX = 60;
const FAR_PX = 200;
/**
 * A glide trails an end that keeps moving by twice its time constant. For a fast reply it is
 * shortened, down to the shortest, so the view stays about this far behind and new words are seen.
 */
const TRAIL_PX = 40;
const SHORTEST_TIME_CONSTANT_MS = 30;
/** The end's speed is averaged over this long, and one block counts as this much at most. */
const END_SPEED_WINDOW_MS = 800;
const MAX_COUNTED_GROWTH_PX = 120;
/** A stalled frame counts as this long at most, so the view never leaps after one. */
const MAX_FRAME_MS = 64;
/** Closer than this, the glide ends on its target. */
const SETTLED_PX = 0.5;

export interface Glide {
  position: number;
  /** In pixels per ms. Carried between steps, so the speed never changes abruptly. */
  velocity: number;
  /** Where the end was at the last step, and how fast it has been moving, in pixels per ms. */
  end: number;
  endSpeed: number;
}

/** At rest at `position`, about to glide to `end`. */
export const startGlide = (position: number, end: number): Glide => ({
  position,
  velocity: 0,
  end,
  endSpeed: 0,
});

/**
 * Where a glide toward `target` is after `elapsed` ms. It eases in as well as out, and a target
 * that moves (a line added while gliding) bends the movement and never restarts it. Past one
 * viewport away it skips to half a viewport, so a long way takes no longer. Ends exactly on
 * `target`, with no velocity.
 */
export const glideStep = (
  { position, velocity, end, endSpeed }: Glide,
  target: number,
  elapsed: number,
  viewportHeight: number
): Glide => {
  const start = target - position > viewportHeight ? target - viewportHeight / 2 : position;
  const distance = target - start;
  const urgency = Math.min(1, Math.max(0, distance - NEAR_PX) / (FAR_PX - NEAR_PX));
  const grown = Math.min(MAX_COUNTED_GROWTH_PX, Math.max(0, target - end));
  const speed =
    endSpeed * Math.exp(-elapsed / END_SPEED_WINDOW_MS) + grown / END_SPEED_WINDOW_MS;
  const timeConstant = Math.min(
    GLIDE_TIME_CONSTANT_MS - (GLIDE_TIME_CONSTANT_MS - CATCH_UP_TIME_CONSTANT_MS) * urgency,
    Math.max(SHORTEST_TIME_CONSTANT_MS, TRAIL_PX / (2 * speed))
  );

  const time = Math.min(elapsed, MAX_FRAME_MS);
  const decay = Math.exp(-time / timeConstant);
  const pull = velocity - distance / timeConstant;
  const next = target + (pull * time - distance) * decay;
  // Also ends it past the target: content that got shorter has already pulled the view back.
  const isSettled = target - next < SETTLED_PX;
  return {
    position: isSettled ? target : next,
    velocity: isSettled ? 0 : (velocity - (pull * time) / timeConstant) * decay,
    end: target,
    endSpeed: speed,
  };
};
