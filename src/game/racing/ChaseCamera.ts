import { MathUtils } from 'three';

const angleDifference = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** Keep the road ahead in view as the tail slides. Reverse and side impacts keep the nose in view. */
export function chaseHeading(previous: number, nose: number, vx: number, vz: number, dt: number, reducedMotion: boolean): number {
  const forward = vx * Math.sin(nose) + vz * Math.cos(nose);
  const sideways = vx * Math.cos(nose) - vz * Math.sin(nose);
  const slip = Math.atan2(sideways, Math.max(1, forward));
  const influence = reducedMotion ? 0 : 0.55 * MathUtils.smoothstep(forward, 3, 14);
  const offset = MathUtils.clamp(slip * influence, -0.28, 0.28);
  const difference = angleDifference(nose + offset - previous);
  return angleDifference(previous + difference * (1 - Math.exp(-dt * 10)));
}

/** Widen the view gradually from launch through Speedway pace. Speed is in metres per second. */
export function chaseFieldOfView(speed: number, thrust: number, reducedMotion: boolean): number {
  if (reducedMotion) return 57;
  const pace = 1 - Math.exp(-Math.max(0, speed) / 32);
  return 57 + 8 * pace + 2.5 * MathUtils.clamp(thrust, 0, 1);
}
