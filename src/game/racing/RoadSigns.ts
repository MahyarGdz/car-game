import * as THREE from 'three';
import { CELL_RAW, GRID_SCALE, ORIENT_DEG, type TrackCell } from './Track';

export const ROAD_SIGN_TEXT = ['کراش بازی ؟', 'زندگی پرایدی حق تو نیست'] as const;
const WIDTH = 6.4;
const HEIGHT = 1.8;

/** Keep the entire board outside the rails and face the approaching driver. */
export function signLocations(cells: TrackCell[], scale: number) {
  const unit = CELL_RAW * GRID_SCALE * scale;
  const occupied = new Set(cells.map(([x, z]) => x + ',' + z));
  const locations: { x: number; z: number; yaw: number; phrase: number }[] = [];
  const count = Math.min(cells.length, Math.max(2, 2 * Math.ceil(cells.length / 90)));
  const used = new Set<number>();
  for (let i = 0; i < count; i++) {
    // Put the first pair within sight on the opening stretch, then space the rest around the lap.
    const opening = i === 0 ? Math.min(2, Math.floor(cells.length / 5)) : Math.min(6, Math.floor(cells.length / 2));
    const start = i < 2 ? opening : Math.floor(i * cells.length / count);
    const candidates = Array.from({ length: cells.length }, (_, step) => (start + step) % cells.length);
    const available = candidates.filter(index => !used.has(index));
    // Short custom courses can be made entirely from turns.
    const ordered = [...available.filter(index => cells[index][2] === 'track-straight'),
      ...available.filter(index => cells[index][2] !== 'track-straight')];
    for (const index of ordered) {
      const [x, z, , orientation] = cells[index];
      const heading = ORIENT_DEG[orientation] * Math.PI / 180;
      const normalX = Math.round(Math.cos(heading)), normalZ = -Math.round(Math.sin(heading));
      const preferred = i % 2 === 0 ? -1 : 1;
      const side = [preferred, -preferred].find(side => !occupied.has((x + normalX * side) + ',' + (z + normalZ * side)));
      if (side === undefined) continue;
      const offset = side * (unit / 2 + WIDTH / 2 + 0.65);
      locations.push({ x: (x + 0.5) * unit + normalX * offset, z: (z + 0.5) * unit + normalZ * offset, yaw: heading + Math.PI + side * 0.14, phrase: i % 2 });
      used.add(index);
      break;
    }
  }
  return locations;
}

function signFace(document: Document, phrase: number): THREE.MeshBasicMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 288;
  const ctx = canvas.getContext('2d')!;
  const ink = phrase === 0 ? '#103c38' : '#292a40';
  const accent = phrase === 0 ? '#ffe4a8' : '#ffcc78';
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 7;
  ctx.strokeRect(12, 12, 1000, 264);
  ctx.fillStyle = accent;
  ctx.font = 'bold 88px Tahoma, Arial, sans-serif';
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ROAD_SIGN_TEXT[phrase], 512, 146, 908);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return new THREE.MeshBasicMaterial({ map: texture });
}

export function buildRoadSigns(scene: THREE.Scene, cells: TrackCell[], scale: number, heightAt: (x: number, z: number) => number, document: Document) {
  const faces = ROAD_SIGN_TEXT.map((_, phrase) => signFace(document, phrase));
  const frame = new THREE.MeshStandardMaterial({ color: 0x384544, roughness: 0.8 });
  const panel = new THREE.BoxGeometry(WIDTH + 0.12, HEIGHT + 0.12, 0.17);
  const face = new THREE.PlaneGeometry(WIDTH, HEIGHT);
  const post = new THREE.BoxGeometry(0.16, 25, 0.16);
  for (const location of signLocations(cells, scale)) {
    const sign = new THREE.Group();
    sign.name = ROAD_SIGN_TEXT[location.phrase];
    sign.position.set(location.x, heightAt(location.x, location.z), location.z);
    sign.rotation.y = location.yaw;
    const board = new THREE.Mesh(panel, frame);
    board.position.y = 3.05;
    const message = new THREE.Mesh(face, faces[location.phrase]);
    message.position.set(0, 3.05, 0.09);
    const reverse = message.clone();
    reverse.position.z = -0.09;
    reverse.rotation.y = Math.PI;
    sign.add(board, message, reverse);
    for (const side of [-1, 1]) {
      const support = new THREE.Mesh(post, frame);
      // Long piles also support bridge-side boards above the inlet.
      support.position.set(side * 2.2, 3.05 - 12.5, 0);
      sign.add(support);
    }
    scene.add(sign);
  }
}
