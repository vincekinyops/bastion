// Coloured marks on the ground: picked troops, where they would go, the borders, and the ring round the keep.
import { Color, MeshBasicMaterial, PlaneGeometry, type Object3D } from 'three';
import { ATTACK_MAX_X, BLOCKS, DEFEND_MIN_X, KEEP, MAP_H, MAP_W } from '../sim/config';
import { Copies } from './kit';
import type { Land } from './land';

export interface Patch {
  tiles: number[];
  color: number;
}
export interface Ring {
  x: number;
  z: number;
  r: number;
  color: number;
}

export class Marks {
  private readonly tiles: Copies;
  private readonly ring: Copies;
  private readonly borders: Copies;
  private readonly goal: Copies;

  constructor(parent: Object3D, private readonly land: Land, private readonly struct: Uint8Array) {
    const flat = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const make = (cap: number, opacity: number) => {
      const paint = new MeshBasicMaterial({ transparent: true, opacity, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const c = new Copies(parent, flat, paint, cap, false);
      c.mesh.renderOrder = 3;
      return c;
    };
    this.tiles = make(14000, 0.5);
    this.ring = make(400, 0.85);
    this.borders = make(MAP_H * 2, 0.8);
    this.goal = make(200, 0.8);
  }

  /** High enough to clear the bumps in the ground under one tile. */
  private level(x: number, z: number): number {
    const { land } = this;
    if (BLOCKS[this.struct[z * MAP_W + x]]) return land.roofAt(x + 0.5, z + 0.5) + 0.05;
    return Math.max(land.waterAt(x + 0.5, z + 0.5), land.floorAt(x + 0.5, z + 0.5), land.heightAt(x, z), land.heightAt(x + 1, z), land.heightAt(x, z + 1), land.heightAt(x + 1, z + 1)) + 0.05;
  }

  show(patches: Patch[], ring: Ring | null) {
    this.tiles.begin();
    for (const p of patches) {
      const c = new Color(p.color);
      for (const t of p.tiles) {
        const x = t % MAP_W;
        const z = (t / MAP_W) | 0;
        this.tiles.add(x + 0.5, this.level(x, z), z + 0.5, 0.92, 1, 0.92, [0, 0, 0], c);
      }
    }
    this.tiles.end();
    this.ring.begin();
    if (ring) this.circle(this.ring, ring);
    this.ring.end();
  }

  private circle(to: Copies, { x, z, r, color }: Ring) {
    const n = Math.min(200, Math.max(24, Math.ceil(r * 9)));
    const c = new Color(color);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      if (px < 0 || pz < 0 || px >= MAP_W || pz >= MAP_H) continue;
      to.add(px, Math.max(this.land.waterAt(px, pz), this.land.roofAt(px, pz)) + 0.08, pz, 0.13, 1, ((Math.PI * 2 * r) / n) * 0.7, [0, -a, 0], c);
    }
  }

  /** The land changed: lay the two borders and the ring to hold on it again. */
  relay() {
    this.borders.begin();
    for (const [x, color] of [[ATTACK_MAX_X, 0xef7a5c], [DEFEND_MIN_X - 0.12, 0x6fb2ee]] as const) {
      const c = new Color(color);
      for (let z = 0; z < MAP_H; z++) {
        const y = Math.max(this.land.waterAt(x, z + 0.5), this.land.floorAt(x, z + 0.5), this.land.heightAt(x, z), this.land.heightAt(x, z + 1));
        this.borders.add(x, y + 0.07, z + 0.5, 0.16, 1, 0.66, [0, 0, 0], c);
      }
    }
    this.borders.end();
    this.goal.begin();
    this.circle(this.goal, { x: KEEP.x + 0.5, z: KEEP.y + 0.5, r: 4, color: 0xf0cd6e });
    this.goal.end();
  }

  planning(on: boolean) {
    this.tiles.mesh.visible = this.ring.mesh.visible = this.borders.mesh.visible = on;
  }
}
