import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { KartId } from './KartRoster';

type Point = [x: number, y: number, z: number];
type Section = [z: number, halfWidth: number, bottom: number, top: number];

const SCALE = 0.58;
const TIRE_RADIUS = 0.355;

type Livery = {
  paint: number;
  trim: number;
  trimName: string;
  marking: number;
  visor: number;
  tires: [front: number, rear: number];
  spokes: number;
};

const LIVERY = {
  pine: { paint: 0xffb629, trim: 0x12616a, trimName: 'deep-teal-trim', marking: 0xffe6aa, visor: 0x142a37, tires: [0.33, 0.457], spokes: 6 },
  ember: { paint: 0xea472e, trim: 0xaf562c, trimName: 'ember-copper-trim', marking: 0xffc15e, visor: 0x2a1c23, tires: [0.36, 0.495], spokes: 5 },
  glacier: { paint: 0x65bce0, trim: 0x234f76, trimName: 'glacier-navy-trim', marking: 0xfff0cc, visor: 0x193a4c, tires: [0.3, 0.37], spokes: 8 },
} satisfies Record<KartId, Livery>;

type BodyFinish = {
  lacquer: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  frame: THREE.MeshStandardMaterial;
  alloy: THREE.MeshStandardMaterial;
  marking: THREE.MeshStandardMaterial;
  lamps: THREE.MeshStandardMaterial;
};

/** A faceted shell through chamfered transverse sections, ordered from rear to nose. */
function shell(sections: readonly Section[]): THREE.BufferGeometry {
  const rings = sections.map(([z, width, bottom, top]): Point[] => {
    const bevel = Math.min(0.055, (top - bottom) / 3);
    const flat = width * 0.78;
    return [
      [-flat, bottom, z], [flat, bottom, z], [width, bottom + bevel, z], [width, top - bevel, z],
      [flat, top, z], [-flat, top, z], [-width, top - bevel, z], [-width, bottom + bevel, z],
    ];
  });
  const vertices: number[] = [];
  for (let section = 1; section < rings.length; section += 1) {
    const rear = rings[section - 1];
    const front = rings[section];
    for (let corner = 0; corner < 8; corner += 1) {
      const next = (corner + 1) % 8;
      vertices.push(...rear[corner], ...rear[next], ...front[next], ...rear[corner], ...front[next], ...front[corner]);
    }
  }
  const rear = rings[0];
  const front = rings[rings.length - 1];
  for (let corner = 1; corner < 7; corner += 1) {
    vertices.push(...rear[0], ...rear[corner + 1], ...rear[corner], ...front[0], ...front[corner], ...front[corner + 1]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function paint(name: string, color: THREE.ColorRepresentation, roughness: number, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ name, color, roughness, metalness });
}

function part(parent: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.MeshStandardMaterial, position: Point = [0, 0, 0]): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...position);
  parent.add(mesh);
  return mesh;
}

function box(parent: THREE.Group, size: Point, material: THREE.MeshStandardMaterial, position: Point, radius = 0.025): THREE.Mesh {
  return part(parent, new RoundedBoxGeometry(...size, 1, radius), material, position);
}

function tube(parent: THREE.Group, from: Point, to: Point, radius: number, material: THREE.MeshStandardMaterial): void {
  const start = new THREE.Vector3(...from);
  const end = new THREE.Vector3(...to);
  const direction = end.clone().sub(start);
  const center = start.lerp(end, 0.5);
  const mesh = part(parent, new THREE.CylinderGeometry(radius, radius, direction.length(), 12), material, [center.x, center.y, center.z]);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
}

/** Batch rigid pieces by finish inside each independently animated group. */
function batchParts(parent: THREE.Group): void {
  const byMaterial = new Map<THREE.MeshStandardMaterial, THREE.BufferGeometry[]>();
  for (const mesh of [...parent.children] as Array<THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>>) {
    mesh.updateMatrix();
    const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    if (geometry !== mesh.geometry) mesh.geometry.dispose();
    geometry.deleteAttribute('uv');
    geometry.applyMatrix4(mesh.matrix);
    const batch = byMaterial.get(mesh.material) ?? [];
    batch.push(geometry);
    byMaterial.set(mesh.material, batch);
    parent.remove(mesh);
  }
  for (const [material, geometries] of byMaterial) {
    const geometry = geometries.length === 1 ? geometries[0] : mergeGeometries(geometries)!;
    if (geometries.length > 1) geometries.forEach((source) => source.dispose());
    const mesh = part(parent, geometry, material);
    mesh.name = material.name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }
}

function emberFront(body: THREE.Group, { lacquer, trim, frame, alloy, marking }: BodyFinish): void {
  // Wide wedge nose with a chin splitter and ribbed intakes.
  part(body, shell([[0.15, 0.32, 0.02, 0.49], [0.46, 0.46, -0.02, 0.46], [1.01, 0.58, -0.025, 0.27], [1.52, 0.53, -0.025, 0.13]]), lacquer);
  part(body, shell([[1.1, 0.69, -0.075, 0.047], [1.49, 0.73, -0.075, 0.073], [1.65, 0.58, -0.055, 0.07]]), frame);
  box(body, [0.83, 0.032, 0.07], trim, [0, 0.061, 1.596], 0.011);
  for (const side of [-1, 1]) {
    tube(body, [side * 0.49, 0.04, 0.8], [side * 0.94, 0.055, 1], 0.035, alloy);
    const stripe = box(body, [0.078, 0.026, 0.48], marking, [side * 0.155, 0.363, 0.797], 0.009);
    stripe.rotation.x = 0.333;

    part(body, shell([[-0.7, 0.13, 0.015, 0.26], [-0.56, 0.22, 0.015, 0.42], [-0.04, 0.25, 0.01, 0.37], [0.4, 0.16, 0, 0.22]]), lacquer, [side * 0.68, 0, 0]);
    const duct = box(body, [0.25, 0.13, 0.15], frame, [side * 0.71, 0.205, 0.399], 0.035);
    duct.rotation.x = -0.26;
    for (let rib = 0; rib < 3; rib += 1) {
      const vane = box(body, [0.085, 0.042, 0.35], trim, [side * 0.73, 0.394 - rib * 0.03, -0.33 + rib * 0.15], 0.016);
      vane.rotation.x = 0.1;
    }
  }
}

function emberRear(body: THREE.Group, { lacquer, trim, frame, alloy, marking, lamps }: BodyFinish): void {
  // High outer fins flank a short, open rear deck with the twin pipes below it.
  part(body, shell([[-1.42, 0.52, 0.025, 0.24], [-1.12, 0.55, 0.036, 0.36], [-0.7, 0.39, 0.07, 0.33]]), lacquer);
  part(body, shell([[-1.5, 0.91, 0.455, 0.5], [-1.27, 0.92, 0.43, 0.5], [-1.02, 0.83, 0.41, 0.463]]), frame);
  box(body, [1.35, 0.034, 0.09], trim, [0, 0.472, -1.463], 0.012);
  box(body, [1.61, 0.115, 0.16], frame, [0, -0.008, -1.445], 0.033);
  for (const side of [-1, 1]) {
    const fin = part(body, shell([[-1.53, 0.062, 0.22, 0.69], [-1.29, 0.065, 0.22, 0.64], [-0.91, 0.048, 0.23, 0.37]]), lacquer, [side * 0.843, 0, 0]);
    fin.rotation.y = side * 0.062;
    box(body, [0.095, 0.039, 0.215], marking, [side * 0.845, 0.646, -1.357], 0.01).rotation.x = 0.24;
    box(body, [0.26, 0.09, 0.065], frame, [side * 0.695, 0.306, -1.384], 0.018);
    box(body, [0.219, 0.054, 0.024], lamps, [side * 0.695, 0.31, -1.42], 0.006);
    exhaust(body, side, alloy, frame, [0.519, 0.158, -1.453]);
  }
}

function glacierFront(body: THREE.Group, { lacquer, trim, frame, alloy, marking }: BodyFinish): void {
  // A cigar nose and open tubular bumper give this kart an early racing silhouette.
  part(body, shell([[0.13, 0.32, 0.045, 0.39], [0.49, 0.29, 0.035, 0.385], [1.06, 0.276, 0.025, 0.28], [1.4, 0.18, 0.015, 0.227], [1.51, 0.105, 0.044, 0.164]]), lacquer);
  box(body, [0.17, 0.08, 0.03], frame, [0, 0.119, 1.513], 0.013);
  box(body, [0.093, 0.019, 0.66], marking, [0, 0.345, 0.726], 0.006).rotation.x = 0.167;
  tube(body, [-0.57, 0.036, 1.585], [0.57, 0.036, 1.585], 0.04, alloy);
  for (const side of [-1, 1]) {
    tube(body, [side * 0.57, 0.036, 1.585], [side * 0.77, 0.037, 1.38], 0.04, alloy);
    tube(body, [side * 0.77, 0.037, 1.38], [side * 0.48, -0.006, 1.16], 0.038, alloy);
    tube(body, [side * 0.27, 0.044, 0.81], [side * 0.94, 0.05, 1], 0.033, alloy);
    tube(body, [side * 0.34, -0.03, 0.47], [side * 0.94, 0.05, 1], 0.029, trim);

    part(body, shell([[-0.61, 0.12, 0.043, 0.19], [-0.43, 0.17, 0.042, 0.245], [0.27, 0.145, 0.041, 0.218], [0.44, 0.07, 0.063, 0.164]]), lacquer, [side * 0.646, 0, 0]);
    tube(body, [side * 0.825, 0.067, -0.5], [side * 0.832, 0.068, 0.38], 0.039, alloy);
    tube(body, [side * 0.825, 0.067, -0.5], [side * 0.68, 0.019, -0.65], 0.036, alloy);
    tube(body, [side * 0.832, 0.068, 0.38], [side * 0.65, 0.026, 0.52], 0.036, alloy);
  }
}

function glacierRear(body: THREE.Group, { lacquer, trim, frame, alloy, marking, lamps }: BodyFinish): void {
  // The brushed roll hoop and open rear axle replace the Pine wing.
  const hoop = new THREE.TorusGeometry(0.422, 0.039, 9, 22, Math.PI);
  part(body, hoop, alloy, [0, 0.402, -0.59]);
  for (const side of [-1, 1]) {
    tube(body, [side * 0.42, 0.403, -0.59], [side * 0.49, 0.05, -0.61], 0.038, alloy);
    tube(body, [side * 0.41, 0.47, -0.6], [side * 0.59, 0.066, -1.24], 0.035, alloy);
    tube(body, [side * 0.92, 0.041, -0.97], [side * 0.33, 0.042, -0.97], 0.038, alloy);
    const housing = part(body, new THREE.CylinderGeometry(0.116, 0.116, 0.087, 16), frame, [side * 0.675, 0.217, -1.311]);
    housing.rotation.x = -Math.PI / 2;
    const lamp = part(body, new THREE.CylinderGeometry(0.079, 0.084, 0.024, 16), lamps, [side * 0.675, 0.217, -1.359]);
    lamp.rotation.x = -Math.PI / 2;
    exhaust(body, side, alloy, frame, [0.519, 0.157, -1.453]);
  }
  tube(body, [-0.79, 0.078, -1.412], [0.79, 0.078, -1.412], 0.042, alloy);
  part(body, shell([[-1.31, 0.37, 0.08, 0.262], [-1.12, 0.386, 0.09, 0.354], [-0.704, 0.316, 0.07, 0.375]]), lacquer);
  box(body, [0.55, 0.057, 0.225], trim, [0, 0.346, -1.068], 0.022);
  for (let fin = 0; fin < 4; fin += 1) box(body, [0.49, 0.027, 0.022], marking, [0, 0.381, -1.146 + fin * 0.046], 0.008);
}

function exhaust(body: THREE.Group, side: number, alloy: THREE.MeshStandardMaterial, frame: THREE.MeshStandardMaterial, [x, y, z]: Point): void {
  const rim = part(body, new THREE.CylinderGeometry(0.126, 0.084, 0.245, 16, 1, true), alloy, [side * x, y, z]);
  rim.rotation.x = -Math.PI / 2;
  part(body, new THREE.TorusGeometry(0.108, 0.017, 7, 16), alloy, [side * x, y, z - 0.123]);
  const bore = part(body, new THREE.CircleGeometry(0.104, 16), frame, [side * x, y, z - 0.122]);
  bore.rotation.y = Math.PI;
}

/** Original open karts, built nose-first along +Z on a shared physics footprint. */
export function createKartModel(bodyColor?: number, id: KartId = 'pine'): THREE.Group {
  const livery = LIVERY[id];
  const model = new THREE.Group();
  model.name = id === 'pine' ? 'pist-kaj-kart' : `pist-kaj-kart-${id}`;
  model.scale.setScalar(SCALE);
  model.userData.hasIntegratedBodywork = true;

  const body = new THREE.Group();
  body.name = 'body';
  body.position.y = 0.3;
  model.add(body);

  const lacquer = paint('painted-bodywork', bodyColor ?? livery.paint, 0.29, 0.08);
  const teal = paint(livery.trimName, livery.trim, 0.44, 0.12);
  const graphite = paint('graphite-frame', 0x12212c, 0.67);
  const gunmetal = paint('gunmetal-hardware', 0x486573, 0.37, 0.32);
  const alloy = paint('brushed-alloy', 0xb9cdd5, 0.34, 0.25);
  const ivory = paint('warm-ivory-markings', livery.marking, 0.39);
  const rubber = paint('rubber-tread', 0x171d24, 0.91);
  const sidewall = paint('tire-sidewalls', 0x28313b, 0.83);
  const visor = paint('smoked-visor', livery.visor, 0.17, 0.32);
  const brakeLight = new THREE.MeshStandardMaterial({ name: 'rear-lamps', color: 0xff4834, emissive: 0xa9181d, emissiveIntensity: 0.7, roughness: 0.32 });
  const finish = { lacquer, trim: teal, frame: graphite, alloy, marking: ivory, lamps: brakeLight };

  // Low floor and a tapered nose with an exposed front axle.
  part(body, shell([[-1.52, 0.46, -0.15, 0.04], [-0.92, 0.67, -0.15, 0.08], [0.36, 0.62, -0.15, 0.07], [1.32, 0.39, -0.12, 0.06], [1.56, 0.32, -0.09, 0.03]]), graphite);
  if (id === 'ember') emberFront(body, finish);
  else if (id === 'glacier') glacierFront(body, finish);
  else pineFront(body, finish, gunmetal);

  // Bucket seat and low helmet make the open cockpit visible from behind.
  box(body, [0.63, 0.145, 0.67], graphite, [0, 0.105, -0.32], 0.067);
  const seatBack = box(body, [0.62, 0.57, 0.153], teal, [0, 0.355, -0.55], 0.064);
  seatBack.rotation.x = -0.22;
  const suit = part(body, new THREE.SphereGeometry(0.255, 14, 10), graphite, [0, 0.425, -0.28]);
  suit.scale.set(1.13, 1.08, 0.75);
  for (const side of [-1, 1]) {
    tube(body, [side * 0.19, 0.46, -0.18], [side * 0.28, 0.28, 0.05], 0.071, teal);
    tube(body, [side * 0.28, 0.28, 0.05], [side * 0.185, 0.42, 0.32], 0.066, teal);
    part(body, new THREE.SphereGeometry(0.075, 10, 7), ivory, [side * 0.183, 0.426, 0.332]);
  }
  tube(body, [0, 0.11, 0.51], [0, 0.36, 0.331], 0.029, gunmetal);
  const steering = part(body, new THREE.TorusGeometry(0.18, 0.031, 8, 22), graphite, [0, 0.412, 0.331]);
  steering.rotation.x = -0.4;
  part(body, new THREE.SphereGeometry(0.235, 24, 16), ivory, [0, 0.773, -0.263]);
  part(body, new THREE.SphereGeometry(0.239, 21, 8, 0.22, Math.PI - 0.44, 1.05, 0.56), visor, [0, 0.773, -0.263]);
  part(body, new THREE.SphereGeometry(0.238, 6, 12, Math.PI * 1.41, Math.PI * 0.18, 0.05, 1.55), teal, [0, 0.773, -0.263]);

  if (id === 'ember') emberRear(body, finish);
  else if (id === 'glacier') glacierRear(body, finish);
  else pineRear(body, finish, gunmetal);
  batchParts(body);

  for (const axle of ['front', 'back'] as const) {
    const rear = axle === 'back';
    const width = livery.tires[rear ? 1 : 0];
    const halfWidth = width / 2;
    const profile = [
      [0.231, -halfWidth], [0.29, -halfWidth], [0.334, -halfWidth * 0.87], [TIRE_RADIUS, -halfWidth * 0.58],
      [TIRE_RADIUS, halfWidth * 0.58], [0.334, halfWidth * 0.87], [0.29, halfWidth], [0.231, halfWidth],
    ].map(([radial, axial]) => new THREE.Vector2(radial, axial));
    for (const side of [-1, 1]) {
      const wheel = new THREE.Group();
      wheel.name = `wheel-${axle}-${side === 1 ? 'left' : 'right'}`;
      wheel.position.set(side * (rear ? 0.965 : 0.938), TIRE_RADIUS, rear ? -0.97 : 1.0);
      model.add(wheel);
      part(wheel, new THREE.LatheGeometry(profile, 24), rubber).rotation.z = Math.PI / 2;
      part(wheel, new THREE.CylinderGeometry(0.231, 0.231, width + 0.006, 24), sidewall).rotation.z = Math.PI / 2;
      const outer = side * (halfWidth + 0.012);
      const rim = part(wheel, new THREE.TorusGeometry(0.191, 0.025, 8, 24), id === 'ember' ? teal : alloy, [outer, 0, 0]);
      rim.rotation.y = Math.PI / 2;
      part(wheel, new THREE.CylinderGeometry(0.081, 0.081, 0.033, 14), teal, [outer, 0, 0]).rotation.z = Math.PI / 2;
      for (let spoke = 0; spoke < livery.spokes; spoke += 1) {
        const angle = spoke * Math.PI * 2 / livery.spokes;
        const bar = box(wheel, [0.027, 0.12, id === 'ember' ? 0.044 : 0.032], alloy, [outer, Math.cos(angle) * 0.122, Math.sin(angle) * 0.122], 0.009);
        bar.rotation.x = angle;
      }
      batchParts(wheel);
    }
  }
  return model;
}

function pineFront(body: THREE.Group, { lacquer, trim: teal, frame: graphite, alloy, marking: ivory }: BodyFinish, gunmetal: THREE.MeshStandardMaterial): void {
  part(body, shell([[0.18, 0.36, 0.04, 0.45], [0.55, 0.39, 0.02, 0.44], [1.22, 0.37, 0, 0.23], [1.57, 0.27, -0.01, 0.15]]), lacquer);
  part(body, shell([[1.25, 0.64, -0.045, 0.085], [1.55, 0.57, -0.065, 0.1], [1.67, 0.45, -0.025, 0.09]]), teal);
  box(body, [0.42, 0.07, 0.045], graphite, [0, 0.078, 1.575], 0.015);
  box(body, [0.66, 0.065, 0.18], gunmetal, [0, 0.095, 0.82]);
  for (const side of [-1, 1]) {
    tube(body, [side * 0.31, 0.05, 0.86], [side * 0.94, 0.055, 1], 0.032, alloy);
    tube(body, [side * 0.43, -0.045, 0.55], [side * 0.94, 0.055, 1], 0.031, gunmetal);
    const stripe = box(body, [0.063, 0.018, 0.73], ivory, [side * 0.105, 0.337, 0.87], 0.006);
    stripe.rotation.x = 0.29;
  }

  // Fairings leave a clear opening around the driver and separate from the tires.
  for (const side of [-1, 1]) {
    part(body, shell([[-0.58, 0.13, 0.01, 0.22], [-0.38, 0.26, 0.01, 0.31], [0.32, 0.23, -0.005, 0.26], [0.54, 0.12, 0, 0.18]]), lacquer, [side * 0.68, 0, 0]);
    part(body, shell([[-0.51, 0.064, 0.064, 0.12], [-0.32, 0.1, 0.058, 0.133], [0.22, 0.083, 0.046, 0.12], [0.39, 0.041, 0.048, 0.095]]), teal, [side * 0.879, 0, 0]);
    const trim = box(body, [0.115, 0.017, 0.46], ivory, [side * 0.7, 0.3, -0.13], 0.006);
    trim.rotation.x = 0.051;
  }
}

function pineRear(body: THREE.Group, { lacquer, trim: teal, frame: graphite, alloy, marking: ivory, lamps: brakeLight }: BodyFinish, gunmetal: THREE.MeshStandardMaterial): void {
  // Rear wing, heat sink and exhausts preserve a legible silhouette in the chase view.
  box(body, [0.78, 0.29, 0.45], gunmetal, [0, 0.185, -0.868], 0.037);
  for (let fin = 0; fin < 4; fin += 1) box(body, [0.67, 0.045, 0.048], alloy, [0, 0.347, -0.99 + fin * 0.082], 0.012);
  for (const side of [-1, 1]) {
    tube(body, [side * 0.51, 0.13, -1.14], [side * 0.51, 0.405, -1.25], 0.045, graphite);
    box(body, [0.11, 0.225, 0.41], lacquer, [side * 0.885, 0.403, -1.288], 0.027);
    box(body, [0.255, 0.125, 0.08], graphite, [side * 0.648, 0.242, -1.354], 0.027);
    box(body, [0.19, 0.069, 0.025], brakeLight, [side * 0.648, 0.25, -1.399], 0.009);
    const collar = part(body, new THREE.CylinderGeometry(0.131, 0.092, 0.27, 16, 1, true), alloy, [side * 0.523, 0.169, -1.441]);
    collar.rotation.x = -Math.PI / 2;
    const lip = part(body, new THREE.TorusGeometry(0.111, 0.021, 7, 16), alloy, [side * 0.523, 0.169, -1.574]);
    lip.scale.set(1, 0.91, 1);
    const exhaustBore = part(body, new THREE.CircleGeometry(0.109, 16), graphite, [side * 0.523, 0.169, -1.575]);
    exhaustBore.rotation.y = Math.PI;
  }
  part(body, shell([[-1.48, 0.87, 0.405, 0.46], [-1.34, 0.9, 0.391, 0.485], [-1.09, 0.87, 0.365, 0.44]]), teal);
  box(body, [1.63, 0.08, 0.14], graphite, [0, -0.011, -1.485], 0.025);
  for (const side of [-1, 1]) box(body, [0.15, 0.024, 0.2], ivory, [side * 0.234, 0.482, -1.335], 0.006);
}
