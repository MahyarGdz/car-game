/** Two side-by-side starts, both behind the centre of the finish gate. */
export function onlineGridPose(spawn: { position: [number, number, number]; angle: number }, slot: 0 | 1): [number, number, number] {
  const forwardX = Math.sin(spawn.angle);
  const forwardZ = Math.cos(spawn.angle);
  const side = slot === 0 ? -1.35 : 1.35;
  return [spawn.position[0] - forwardX * 3 + forwardZ * side, 0.5,
    spawn.position[2] - forwardZ * 3 - forwardX * side];
}
