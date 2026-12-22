/** Higher is softer. A lower one makes the view pulse line by line. */
const GLIDE_TIME_CONSTANT_MS = 150;
const CATCH_UP_TIME_CONSTANT_MS = 60;
const NEAR_PX = 60;
const FAR_PX = 200;
/** How far behind a fast reply the view may stay. */
const TRAIL_PX = 40;
const SHORTEST_TIME_CONSTANT_MS = 30;
const END_SPEED_WINDOW_MS = 800;
const MAX_COUNTED_GROWTH_PX = 120;
const MAX_FRAME_MS = 64;
const SETTLED_PX = 0.5;

export interface Glide {
  position: number;
  /** In pixels per ms, as is `endSpeed`. */
  velocity: number;
  end: number;
  endSpeed: number;
}

export const startGlide = (position: number, end: number): Glide => ({
  position,
  velocity: 0,
  end,
  endSpeed: 0,
});

/** One step of a critically damped spring toward `target`, which may move between steps. */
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
  const speed = endSpeed * Math.exp(-elapsed / END_SPEED_WINDOW_MS) + grown / END_SPEED_WINDOW_MS;
  const timeConstant = Math.min(
    GLIDE_TIME_CONSTANT_MS - (GLIDE_TIME_CONSTANT_MS - CATCH_UP_TIME_CONSTANT_MS) * urgency,
    Math.max(SHORTEST_TIME_CONSTANT_MS, TRAIL_PX / (2 * speed))
  );

  const time = Math.min(elapsed, MAX_FRAME_MS);
  const decay = Math.exp(-time / timeConstant);
  const pull = velocity - distance / timeConstant;
  const next = target + (pull * time - distance) * decay;
  // Also when past it: shorter content has already pulled the view back.
  const isSettled = target - next < SETTLED_PX;
  return {
    position: isSettled ? target : next,
    velocity: isSettled ? 0 : (velocity - (pull * time) / timeConstant) * decay,
    end: target,
    endSpeed: speed,
  };
};
