/** Visual-only, damped body response to the kart's measured planar acceleration. */
export type SuspensionPose = { pitch: number; roll: number; heave: number };

type Spring = { value: number; velocity: number };
const PITCH_LIMIT = 0.085;
const ROLL_LIMIT = 0.09;
const HEAVE_LIMIT = 0.024;
const ACCEL_LIMIT = 55;
const FREQUENCY = 12;
const DAMPING = 0.82;
const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

// Closed-form damped spring, stable even when a frame is longer than the fixed physics step.
function stepSpring(spring: Spring, target: number, dt: number): void {
  const decay = FREQUENCY * DAMPING;
  const oscillation = FREQUENCY * Math.sqrt(1 - DAMPING * DAMPING);
  const envelope = Math.exp(-decay * dt);
  const cosine = Math.cos(oscillation * dt), sine = Math.sin(oscillation * dt);
  const offset = spring.value - target, velocity = spring.velocity;
  spring.value = target + envelope * (offset * cosine + (velocity + decay * offset) / oscillation * sine);
  spring.velocity = envelope * (velocity * cosine - (decay * velocity + FREQUENCY ** 2 * offset) / oscillation * sine);
}

export class VehicleSuspension {
  private previous: { x: number; z: number } | null = null;
  private longitudinal = 0;
  private lateral = 0;
  private readonly pitch: Spring = { value: 0, velocity: 0 };
  private readonly roll: Spring = { value: 0, velocity: 0 };
  private readonly heave: Spring = { value: 0, velocity: 0 };

  reset(): void {
    this.previous = null; this.longitudinal = 0; this.lateral = 0;
    for (const spring of [this.pitch, this.roll, this.heave]) { spring.value = 0; spring.velocity = 0; }
  }

  /** Velocity and heading are in world coordinates, metres/second and unit vectors. */
  update(dt: number, vx: number, vz: number, forwardX: number, forwardZ: number, airborne: boolean): SuspensionPose {
    if (![dt, vx, vz, forwardX, forwardZ].every(Number.isFinite) || dt <= 0) {
      return { pitch: this.pitch.value, roll: this.roll.value, heave: this.heave.value };
    }
    if (dt > 0.25) this.reset();
    if (!this.previous) {
      this.previous = { x: vx, z: vz };
      return { pitch: this.pitch.value, roll: this.roll.value, heave: this.heave.value };
    }
    const ax = (vx - this.previous.x) / dt, az = (vz - this.previous.z) / dt;
    this.previous.x = vx; this.previous.z = vz;
    const forward = clamp(ax * forwardX + az * forwardZ, ACCEL_LIMIT);
    const sideways = clamp(ax * forwardZ - az * forwardX, ACCEL_LIMIT);
    const smoothing = 1 - Math.exp(-dt * 13);
    this.longitudinal += (forward - this.longitudinal) * smoothing;
    this.lateral += (sideways - this.lateral) * smoothing;
    const load = airborne ? 0.3 : 1;
    const pitchTarget = clamp(-this.longitudinal * 0.0045 * load, PITCH_LIMIT);
    const rollTarget = clamp(this.lateral * 0.0042 * load, ROLL_LIMIT);
    const heaveTarget = airborne ? 0 : -Math.min(HEAVE_LIMIT, (Math.abs(this.longitudinal) + Math.abs(this.lateral) * 0.4) * 0.00055);
    stepSpring(this.pitch, pitchTarget, dt);
    stepSpring(this.roll, rollTarget, dt);
    stepSpring(this.heave, heaveTarget, dt);
    return { pitch: clamp(this.pitch.value, PITCH_LIMIT), roll: clamp(this.roll.value, ROLL_LIMIT), heave: clamp(this.heave.value, HEAVE_LIMIT) };
  }
}
