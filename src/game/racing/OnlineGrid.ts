import type { PlayerSlot } from '../multiplayer/protocol';

const GRID_SLOTS: Record<PlayerSlot, number> = { host: 0, guest: 1, guest2: 2, guest3: 3 };

/** A two-row grid, entirely behind the centre of the finish gate. */
export function onlineGridPose(spawn: { position: [number, number, number]; angle: number }, slot: PlayerSlot): [number, number, number] {
  const index = GRID_SLOTS[slot];
  const forwardX = Math.sin(spawn.angle);
  const forwardZ = Math.cos(spawn.angle);
  const side = index % 2 === 0 ? -1.35 : 1.35;
  const back = index < 2 ? 3 : 7.2;
  return [spawn.position[0] - forwardX * back + forwardZ * side, spawn.position[1],
    spawn.position[2] - forwardZ * back - forwardX * side];
}
