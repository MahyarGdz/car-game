import * as THREE from 'three';
import { PLAYER_SLOTS, type PlayerSlot } from '../multiplayer/protocol';
import { SLOT_COLORS } from './GridColors';

export function driverLabel(slot: PlayerSlot, name?: string): string {
  return name?.trim() || `Driver ${PLAYER_SLOTS.indexOf(slot) + 1}`;
}

/** A depth-tested billboard with a fixed screen size. Only its opacity changes with distance. */
export function createDriverNameplate(doc: Document, slot: PlayerSlot, name?: string): THREE.Sprite {
  const text = driverLabel(slot, name);
  const canvas = doc.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = '600 32px system-ui, sans-serif';
  ctx.font = font;
  canvas.width = Math.ceil(Math.min(284, ctx.measureText(text).width)) + 48;
  canvas.height = 54;
  ctx.font = font;
  ctx.fillStyle = 'rgba(11,28,30,.88)';
  ctx.beginPath();
  ctx.roundRect(0, 0, canvas.width, canvas.height, 18);
  ctx.fill();
  ctx.fillStyle = SLOT_COLORS[slot];
  ctx.beginPath();
  ctx.arc(16, 27, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fffbea';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, (canvas.width + 16) / 2, 28, canvas.width - 44);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, sizeAttenuation: false, depthWrite: false, toneMapped: false, fog: false });
  const sprite = new THREE.Sprite(material);
  sprite.name = text;
  sprite.position.y = 0.88;
  sprite.center.set(0.5, 0);
  const viewport = new THREE.Vector2();
  const cameraSpace = new THREE.Vector3();
  sprite.onBeforeRender = (renderer, _scene, camera) => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    cameraSpace.setFromMatrixPosition(sprite.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
    const depth = -cameraSpace.z;
    material.opacity = 1 - THREE.MathUtils.smoothstep(depth, 36, 76);
    const pixelHeight = 17 * (1 - 0.18 * THREE.MathUtils.smoothstep(depth, 8, 36));
    const scale = 2 * pixelHeight / (renderer.getSize(viewport).y * camera.projectionMatrix.elements[5]);
    sprite.scale.set(scale * canvas.width / canvas.height, scale, 1);
    // The renderer has already traversed the scene for this frame.
    sprite.updateMatrixWorld();
  };
  return sprite;
}

export function removeDriverNameplate(sprite: THREE.Sprite | null): void {
  if (!sprite) return;
  sprite.removeFromParent();
  sprite.material.map?.dispose();
  sprite.material.dispose();
}
