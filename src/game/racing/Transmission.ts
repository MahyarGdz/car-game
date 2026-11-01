export type Gear = -1 | 1 | 2 | 3 | 4 | 5;
export const RPM_IDLE = 1000;
export const RPM_MAX = 6700;
const ratios = [3.3, 2.45, 1.8, 1.26, 1] as const;
const rpmPerSpeed = 340;

export function engineRpm(gear: Gear, signedSpeed: number, throttle: number): number {
  const ratio = gear === -1 ? 3.2 : ratios[gear - 1];
  const load = Math.max(0, gear === -1 ? -throttle : throttle);
  return Math.min(RPM_MAX, Math.max(RPM_IDLE + Math.abs(signedSpeed) * ratio * rpmPerSpeed, RPM_IDLE + load * 900));
}

export function automaticGear(gear: Gear, signedSpeed: number, throttle: number): Gear {
  if (signedSpeed < -0.25 || (throttle < 0 && signedSpeed < 0.25)) return -1;
  if (signedSpeed < 0.25 || gear === -1) return 1;
  const rpm = engineRpm(gear, signedSpeed, 0);
  const upshift = throttle > 0.65 ? 6200 : 5000;
  const downshift = throttle > 0.65 ? 3000 : 2300;
  if (rpm >= upshift && gear < 5) return (gear + 1) as Gear;
  if (rpm < downshift && gear > 1) return (gear - 1) as Gear;
  return gear;
}
