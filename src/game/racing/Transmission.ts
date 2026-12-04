export type Gear = -1 | 1 | 2 | 3 | 4 | 5;
export const RPM_IDLE = 1000;
export const RPM_MAX = 6700;
// Gear ratios translate actual road speed into engine RPM.  The fourth
// upshift is close to cruising speed, leaving fifth as a longer gear.
const ratios = [2.36, 1.36, 1.01, 0.845, 0.74] as const;
const rpmPerSpeed = 300;

export function engineRpm(gear: Gear, signedSpeed: number, throttle: number, finalDrive = 1): number {
  const ratio = gear === -1 ? 2.4 : ratios[gear - 1];
  const load = Math.max(0, gear === -1 ? -throttle : throttle);
  return Math.min(RPM_MAX, Math.max(RPM_IDLE + Math.abs(signedSpeed) * ratio * finalDrive * rpmPerSpeed, RPM_IDLE + load * 900));
}

export function automaticGear(gear: Gear, signedSpeed: number, throttle: number, finalDrive = 1): Gear {
  if (signedSpeed < -0.25 || (throttle < 0 && signedSpeed < 0.25)) return -1;
  if (signedSpeed < 0.25 || gear === -1) return 1;
  const rpm = engineRpm(gear, signedSpeed, 0, finalDrive);
  const upshift = throttle > 0.65 ? 6200 : 5000;
  const downshift = throttle > 0.65 ? 3000 : 2300;
  if (rpm >= upshift && gear < 5) return (gear + 1) as Gear;
  if (rpm < downshift && gear > 1) return (gear - 1) as Gear;
  return gear;
}
