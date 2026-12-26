// Small tools for making models out of simple solids, and for drawing many copies of one.
import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DynamicDrawUsage, Euler, IcosahedronGeometry,
  InstancedBufferAttribute, InstancedMesh, Matrix4, Object3D, Quaternion, SphereGeometry, Vector3, type Material,
} from 'three';

type Turn = [number, number, number];
const NONE: Turn = [0, 0, 0];

/** Collects solids into one geometry with a colour per piece. `part` and `team` are read by the crowd shader. */
export class Builder {
  part = 0;
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly parts: number[] = [];
  private readonly teams: number[] = [];

  add(g: BufferGeometry, color: number, x: number, y: number, z: number, turn: Turn = NONE, team = 0, scale: Turn = [1, 1, 1]): this {
    const flat = g.index ? g.toNonIndexed() : g;
    flat.applyMatrix4(new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(...turn)), new Vector3(...scale)));
    const p = flat.getAttribute('position');
    const n = flat.getAttribute('normal');
    const c = new Color(color);
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.col.push(c.r, c.g, c.b);
      this.parts.push(this.part);
      this.teams.push(team);
    }
    return this;
  }

  box(color: number, w: number, h: number, d: number, x: number, y: number, z: number, turn: Turn = NONE, team = 0) {
    return this.add(new BoxGeometry(w, h, d), color, x, y, z, turn, team);
  }

  /** top radius, bottom radius, height, sides */
  rod(color: number, top: number, bottom: number, h: number, sides: number, x: number, y: number, z: number, turn: Turn = NONE, team = 0, scale: Turn = [1, 1, 1]) {
    return this.add(new CylinderGeometry(top, bottom, h, sides), color, x, y, z, turn, team, scale);
  }

  cone(color: number, r: number, h: number, sides: number, x: number, y: number, z: number, turn: Turn = NONE, team = 0) {
    return this.add(new ConeGeometry(r, h, sides), color, x, y, z, turn, team);
  }

  ball(color: number, r: number, x: number, y: number, z: number, team = 0, scale: Turn = [1, 1, 1]) {
    return this.add(new SphereGeometry(r, 7, 5), color, x, y, z, NONE, team, scale);
  }

  done(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('part', new BufferAttribute(new Float32Array(this.parts), 1));
    g.setAttribute('team', new BufferAttribute(new Float32Array(this.teams), 1));
    return g;
  }
}

/** A box standing on y = from, with its texture measured in tiles so bricks keep their size. */
export function wallBox(w: number, from: number, to: number, d: number): BufferGeometry {
  const g = new BoxGeometry(w, to - from, d);
  g.translate(0, (from + to) / 2, 0);
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) {
    if (Math.abs(n.getY(i)) > 0.5) uv.setXY(i, p.getX(i) + 0.5, p.getZ(i) + 0.5);
    else if (Math.abs(n.getX(i)) > 0.5) uv.setXY(i, p.getZ(i) + 0.5, p.getY(i));
    else uv.setXY(i, p.getX(i) + 0.5, p.getY(i));
  }
  return g;
}

export const chunk = () => new IcosahedronGeometry(0.5, 0);

const holder = new Object3D();
const white = new Color(1, 1, 1);

/** Many copies of one model, refilled from scratch whenever something changes. */
export class Copies {
  n = 0;
  readonly mesh: InstancedMesh;
  private readonly cap: number;

  constructor(parent: Object3D, geometry: BufferGeometry, material: Material, cap: number, shadow = true) {
    this.cap = cap;
    this.mesh = new InstancedMesh(geometry, material, cap);
    this.mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.instanceColor.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = shadow;
    this.mesh.receiveShadow = shadow;
    this.mesh.count = 0;
    parent.add(this.mesh);
  }

  begin() {
    this.n = 0;
  }

  add(x: number, y: number, z: number, sx = 1, sy = sx, sz = sx, turn: Turn = NONE, color: Color = white) {
    if (this.n >= this.cap) return;
    this.set(this.n++, x, y, z, sx, sy, sz, turn, color);
  }

  set(i: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, turn: Turn, color: Color = white) {
    holder.position.set(x, y, z);
    // Heading first, then tilt: "YXZ" lets an arrow point anywhere with two angles.
    holder.rotation.set(turn[0], turn[1], turn[2], 'YXZ');
    holder.scale.set(sx, sy, sz);
    holder.updateMatrix();
    this.mesh.setMatrixAt(i, holder.matrix);
    this.mesh.instanceColor!.setXYZ(i, color.r, color.g, color.b);
  }

  end(count = this.n) {
    this.mesh.count = count;
    // Only what is in use goes to the graphics card (a range of 0 would send everything).
    if (!count) return;
    for (const [a, size] of [[this.mesh.instanceMatrix, 16], [this.mesh.instanceColor!, 3]] as const) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, count * size);
      a.needsUpdate = true;
    }
  }
}
