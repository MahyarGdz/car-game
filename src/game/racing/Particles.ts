import * as THREE from 'three';
import { assetPath } from './assetPath';
import type { Vehicle } from './Vehicle';

const POOL_SIZE = 1280;
const PARTICLES_PER_EMIT = 3;
const EMIT_JITTER = 0.15;
const BASE_SIZE = 1;
const MAX_LIFE = 2.5;
const INV_MAX_LIFE = 1 / MAX_LIFE;
const backLeftPosition = new THREE.Vector3();
const backRightPosition = new THREE.Vector3();

type Particle = { life: number; velocity: THREE.Vector3; initialSize: number };

export class SmokeTrails {
  private readonly positions = new Float32Array(POOL_SIZE * 3);
  private readonly opacities = new Float32Array(POOL_SIZE);
  private readonly sizes = new Float32Array(POOL_SIZE);
  private readonly particles: Particle[] = Array.from({ length: POOL_SIZE }, () => ({ life: 0, velocity: new THREE.Vector3(), initialSize: 0 }));
  private readonly geometry = new THREE.BufferGeometry();
  private readonly positionAttribute = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
  private readonly opacityAttribute = new THREE.BufferAttribute(this.opacities, 1).setUsage(THREE.DynamicDrawUsage);
  private readonly sizeAttribute = new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage);
  private readonly texture = new THREE.TextureLoader().load(assetPath('/sprites/smoke.png'));
  private readonly material = new THREE.PointsMaterial({ map: this.texture, color: 0x5e5f6b, size: 1, sizeAttenuation: true, transparent: true, depthWrite: false });
  private emitIndex = 0;

  constructor(scene: THREE.Scene) {
    this.geometry.setAttribute('position', this.positionAttribute);
    this.geometry.setAttribute('aOpacity', this.opacityAttribute);
    this.geometry.setAttribute('aSize', this.sizeAttribute);
    this.material.onBeforeCompile = (shader) => {
      shader.vertexShader = `attribute float aSize;\nattribute float aOpacity;\nvarying float vOpacity;\n${shader.vertexShader}`;
      shader.vertexShader = shader.vertexShader.replace('void main() {', 'void main() {\n\tvOpacity = aOpacity;');
      shader.vertexShader = shader.vertexShader.replace('gl_PointSize = size;', 'gl_PointSize = size * aSize;');
      shader.fragmentShader = `varying float vOpacity;\n${shader.fragmentShader}`;
      shader.fragmentShader = shader.fragmentShader.replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse, opacity * vOpacity );');
    };
    const points = new THREE.Points(this.geometry, this.material);
    points.frustumCulled = false;
    scene.add(points);
  }

  update(delta: number, vehicle: Vehicle): void {
    const shouldEmit = vehicle.driftIntensity > 0.7;
    let aliveCount = 0;
    if (shouldEmit) {
      const roadY = vehicle.container.position.y + 0.05;
      const backLeft = vehicle.wheelBL?.getWorldPosition(backLeftPosition);
      const backRight = vehicle.wheelBR?.getWorldPosition(backRightPosition);
      for (let index = 0; index < PARTICLES_PER_EMIT; index += 1) {
        if (backLeft) this.emitAt(backLeft.x, roadY, backLeft.z);
        if (backRight) this.emitAt(backRight.x, roadY, backRight.z);
      }
    }
    const damping = 1 - delta;
    for (let index = 0; index < POOL_SIZE; index += 1) {
      const particle = this.particles[index];
      if (particle.life <= 0) continue;
      particle.life -= delta;
      if (particle.life <= 0) { this.opacities[index] = 0; aliveCount += 1; continue; }
      const elapsed = 1 - particle.life * INV_MAX_LIFE;
      particle.velocity.multiplyScalar(damping);
      const offset = index * 3;
      this.positions[offset] += particle.velocity.x * delta;
      this.positions[offset + 1] += particle.velocity.y * delta;
      this.positions[offset + 2] += particle.velocity.z * delta;
      this.opacities[index] = (1 - elapsed) * 0.25;
      this.sizes[index] = particle.initialSize * (0.5 + elapsed * 2.5);
      aliveCount += 1;
    }
    if (shouldEmit || aliveCount > 0) {
      this.markDirty(this.positionAttribute);
      this.markDirty(this.opacityAttribute);
      this.markDirty(this.sizeAttribute);
    }
  }

  private markDirty(attribute: THREE.BufferAttribute): void {
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, attribute.count * attribute.itemSize);
    attribute.needsUpdate = true;
  }

  private emitAt(x: number, y: number, z: number): void {
    const index = this.emitIndex;
    this.emitIndex = (index + 1) % POOL_SIZE;
    const particle = this.particles[index];
    const offset = index * 3;
    this.positions[offset] = x + (Math.random() - 0.5) * EMIT_JITTER;
    this.positions[offset + 1] = y + Math.random() * EMIT_JITTER;
    this.positions[offset + 2] = z + (Math.random() - 0.5) * EMIT_JITTER;
    particle.initialSize = BASE_SIZE * (0.5 + Math.random() * 0.5);
    particle.velocity.set((Math.random() - 0.5) * 0.2, 0.5 + Math.random() * 0.5, (Math.random() - 0.5) * 0.2);
    particle.life = MAX_LIFE;
  }

  dispose(): void { this.geometry.dispose(); this.material.dispose(); this.texture.dispose(); }
}
