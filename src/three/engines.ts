import { Group, Mesh, MeshLambertMaterial, type Object3D } from 'three';
import { BLOCKS, MAP_W, U, UNITS } from '../sim/config';
import { ENT_STRIDE } from '../sim/engine';
import type { Puffs } from './effects';
import type { Land } from './land';
import { engine, type EngineModel } from './models';

interface Item {
  i: number;
  type: number;
  body: Group;
  arm: Mesh | null;
  /** 1 right after a shot, then back to 0 as the arm is wound down. */
  shot: number;
  ramp: number;
  heading: number;
}

/** Catapults, rams, towers and the rest. There are few enough to be real objects. */
export class Engines {
  private readonly group = new Group();
  private readonly material = new MeshLambertMaterial({ vertexColors: true });
  private readonly models = new Map<number, EngineModel>();
  private items: Item[] = [];

  constructor(parent: Object3D, private readonly land: Land, private readonly struct: Uint8Array, private readonly puffs: Puffs) {
    parent.add(this.group);
  }

  reset(types: Uint8Array, sides: Uint8Array, ents: Float32Array) {
    this.group.clear();
    this.items = [];
    for (let i = 0; i < types.length; i++) {
      const type = types[i];
      if (UNITS[type].soldier) continue;
      const key = type * 2 + sides[i];
      let model = this.models.get(key);
      if (!model) this.models.set(key, (model = engine(type, sides[i])));
      const body = new Group();
      const mesh = new Mesh(model.body, this.material);
      mesh.castShadow = mesh.receiveShadow = true;
      body.add(mesh);
      let arm: Mesh | null = null;
      if (model.arm) {
        arm = new Mesh(model.arm, this.material);
        arm.position.set(...model.pivot!);
        arm.castShadow = true;
        body.add(arm);
      }
      const o = i * ENT_STRIDE;
      this.group.add(body);
      this.items.push({ i, type, body, arm, shot: 0, ramp: 0, heading: Math.atan2(ents[o + 2], ents[o + 3]) });
    }
  }

  /** The engine at this spot just fired. */
  fired(type: number, x: number, z: number) {
    for (const e of this.items) {
      if (e.type === type && Math.abs(e.body.position.x - x) < 0.6 && Math.abs(e.body.position.z - z) < 0.6) {
        e.shot = 1;
        return;
      }
    }
  }

  update(step: number, time: number, prev: Float32Array, cur: Float32Array, mix: number) {
    for (const e of this.items) {
      const o = e.i * ENT_STRIDE;
      e.body.visible = cur[o + 4] > 0;
      if (!e.body.visible) continue;
      const x = prev[o] + (cur[o] - prev[o]) * mix;
      const z = prev[o + 1] + (cur[o + 1] - prev[o + 1]) * mix;
      const bits = cur[o + 6];
      const state = bits & 7;
      const s = this.struct[Math.floor(z) * MAP_W + Math.floor(x)];
      const high = (bits & 16) !== 0 && BLOCKS[s] === 1;
      const y = high ? this.land.roofAt(x, z) : Math.max(this.land.waterAt(x, z) + 0.08, this.land.floorAt(x, z));
      e.body.position.set(x, y, z);
      e.body.scale.setScalar(high ? 0.78 : 1);
      const want = Math.atan2(cur[o + 2], cur[o + 3]);
      const d = want - e.heading;
      e.heading += (d - Math.PI * 2 * Math.round(d / (Math.PI * 2))) * Math.min(1, step * 4);
      e.body.rotation.y = e.heading;
      e.shot = Math.max(0, e.shot - step * (e.type === U.TREBUCHET ? 0.3 : 0.45));

      if (e.arm) {
        // Snaps up on the shot, then sinks back while it reloads.
        const up = e.shot > 0.88 ? (1 - e.shot) / 0.12 : e.shot / 0.88;
        if (e.type === U.CATAPULT) e.arm.rotation.x = 0.12 + up * 1.35;
        else if (e.type === U.TREBUCHET) e.arm.rotation.x = -0.62 + up * 2.5;
        else if (e.type === U.RAM) e.arm.position.z = state === 2 ? Math.sin(time * 5 + e.i) * 0.45 : 0;
        else if (e.type === U.SIEGE_TOWER) {
          e.ramp += ((state === 3 ? 1 : 0) - e.ramp) * Math.min(1, step * 2);
          e.arm.rotation.x = e.ramp * 1.72;
        }
      }
      if (step > 0) {
        if ((e.type === U.BRAZIER || e.type === U.FIRE_CART) && Math.random() < step * 9) {
          const lift = (e.type === U.BRAZIER ? 0.75 : 1.05) * (high ? 0.78 : 1);
          this.puffs.fire(x, y + lift - 0.15, z, 1, 0.15, 0.55);
        }
        if ((bits & 8) !== 0 && Math.random() < step * 12) {
          this.puffs.fire(x + Math.random() - 0.5, y + Math.random(), z + Math.random() - 0.5, 1, 0.4, 0.9);
          if (Math.random() < 0.4) this.puffs.smoke(x, y + 1, z);
        }
      }
    }
  }
}
