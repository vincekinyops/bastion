// Soldiers and siege engines, made of boxes, rods and balls. All face +z, about one unit tall before scaling.
import type { BufferGeometry } from 'three';
import { U } from '../sim/config';
import { Builder } from './kit';
import { TEAM_HEX } from './textures';

/** Moving parts of a soldier. Must match the crowd shader. */
const BODY = 0;
const HEAD = 1;
const LEG_L = 2;
const LEG_R = 3;
const ARM_L = 4;
const ARM_R = 5;

const SKIN = 0xd9a47c;
const STEEL = 0xb9c0c8;
const BRONZE = 0xc08a3e;
const LEATHER = 0x5a3b22;
const WOOD = 0x7d5732;
const DARK = 0x3a2817;
const IRON = 0x565c63;
const R = Math.PI / 2;

/** What the crowd shader does with the arms: 0 swing, 1 thrust, 2 bow. */
export const ACTIONS = [0, 2, 1, 0, 0];

export function soldier(type: number): BufferGeometry {
  const b = new Builder();
  const trousers = type === U.SPARTAN || type === U.ROMAN ? SKIN : type === U.ELF ? 0x5e5338 : 0x4f4030;
  for (const [part, side] of [[LEG_L, 1], [LEG_R, -1]]) {
    b.part = part;
    b.box(trousers, 0.12, 0.4, 0.14, 0.09 * side, 0.22, 0);
    b.box(LEATHER, 0.13, 0.1, 0.21, 0.09 * side, 0.05, 0.025);
  }
  b.part = BODY;
  const chest = type === U.SPARTAN ? BRONZE : type === U.BARBARIAN ? SKIN : 0xffffff;
  b.rod(chest, 0.185, 0.155, 0.36, 7, 0, 0.61, 0, [0, 0, 0], type === U.SPARTAN || type === U.BARBARIAN ? 0 : 1, [1, 1, 0.74]);
  b.rod(0xffffff, 0.165, 0.2, 0.13, 7, 0, 0.4, 0, [0, 0, 0], 1, [1, 1, 0.8]);
  b.rod(LEATHER, 0.17, 0.17, 0.05, 7, 0, 0.465, 0, [0, 0, 0], 0, [1, 1, 0.8]);
  b.part = HEAD;
  b.ball(SKIN, 0.108, 0, 0.9, 0);
  for (const [part, side] of [[ARM_L, 1], [ARM_R, -1]]) {
    b.part = part;
    b.box(type === U.ROMAN ? STEEL : SKIN, 0.09, 0.34, 0.1, 0.235 * side, 0.6, 0);
  }

  if (type === U.VIKING) {
    b.part = HEAD;
    b.rod(STEEL, 0.03, 0.128, 0.13, 7, 0, 0.99, 0);
    b.cone(0xece2c6, 0.035, 0.18, 5, 0.155, 1.05, 0, [0, 0, -0.55]);
    b.cone(0xece2c6, 0.035, 0.18, 5, -0.155, 1.05, 0, [0, 0, 0.55]);
    b.box(0xb8652a, 0.13, 0.13, 0.06, 0, 0.82, 0.09);
    b.part = ARM_L;
    b.rod(0xffffff, 0.23, 0.23, 0.04, 12, 0.2, 0.56, 0.17, [R, 0, 0], 1);
    b.ball(STEEL, 0.06, 0.2, 0.56, 0.195);
    b.part = ARM_R;
    b.rod(WOOD, 0.02, 0.02, 0.6, 5, -0.235, 0.44, 0.2, [R, 0, 0]);
    b.box(STEEL, 0.03, 0.2, 0.13, -0.235, 0.5, 0.42);
  } else if (type === U.ELF) {
    b.part = HEAD;
    b.cone(0xffffff, 0.155, 0.27, 7, 0, 1.02, -0.02, [-0.15, 0, 0], 1);
    b.part = BODY;
    b.box(0xffffff, 0.32, 0.5, 0.04, 0, 0.54, -0.15, [0.08, 0, 0], 1);
    b.rod(LEATHER, 0.05, 0.045, 0.32, 6, -0.06, 0.68, -0.2, [0.2, 0, 0.35]);
    b.part = ARM_L;
    b.box(0x9b6a34, 0.03, 0.035, 0.34, 0.235, 0.44, 0.02);
    b.box(0x9b6a34, 0.03, 0.035, 0.28, 0.235, 0.485, 0.29, [0.42, 0, 0]);
    b.box(0x9b6a34, 0.03, 0.035, 0.28, 0.235, 0.485, -0.25, [-0.42, 0, 0]);
  } else if (type === U.SPARTAN) {
    b.part = HEAD;
    b.rod(BRONZE, 0.09, 0.13, 0.2, 7, 0, 0.94, 0);
    b.box(0x20140c, 0.13, 0.03, 0.03, 0, 0.92, 0.115);
    b.box(0xffffff, 0.045, 0.14, 0.32, 0, 1.09, -0.03, [0, 0, 0], 1);
    b.part = BODY;
    b.box(0xffffff, 0.34, 0.62, 0.03, 0, 0.48, -0.16, [0.12, 0, 0], 1);
    b.part = ARM_L;
    b.rod(BRONZE, 0.285, 0.285, 0.04, 14, 0.16, 0.56, 0.19, [R, 0, 0]);
    b.rod(0xffffff, 0.2, 0.2, 0.02, 12, 0.16, 0.56, 0.215, [R, 0, 0], 1);
    b.part = ARM_R;
    b.rod(WOOD, 0.017, 0.017, 1.45, 5, -0.235, 0.44, 0.22, [R, 0, 0]);
    b.cone(STEEL, 0.045, 0.17, 5, -0.235, 0.44, 1.02, [R, 0, 0]);
  } else if (type === U.ROMAN) {
    b.part = HEAD;
    b.rod(STEEL, 0.06, 0.13, 0.15, 7, 0, 0.98, 0);
    b.box(0xffffff, 0.3, 0.12, 0.05, 0, 1.1, 0, [0, 0, 0], 1);
    b.part = BODY;
    b.rod(STEEL, 0.195, 0.18, 0.2, 7, 0, 0.7, 0, [0, 0, 0], 0, [1, 1, 0.78]);
    b.part = ARM_L;
    b.box(0xffffff, 0.36, 0.58, 0.05, 0.14, 0.5, 0.21, [0, 0, 0], 1);
    b.box(0xe3b64c, 0.05, 0.5, 0.02, 0.14, 0.5, 0.245);
    b.ball(0xe3b64c, 0.06, 0.14, 0.5, 0.24);
    b.part = ARM_R;
    b.box(STEEL, 0.03, 0.05, 0.4, -0.235, 0.44, 0.26);
    b.box(0xe3b64c, 0.12, 0.04, 0.03, -0.235, 0.44, 0.06);
  } else {
    b.part = HEAD;
    b.ball(0x7a3f16, 0.13, 0, 0.95, -0.04, 0, [1, 1, 1]);
    b.box(0x7a3f16, 0.2, 0.22, 0.07, 0, 0.82, -0.1);
    b.box(0x7a3f16, 0.13, 0.12, 0.06, 0, 0.82, 0.09);
    b.part = BODY;
    b.box(0x6b5236, 0.46, 0.09, 0.3, 0, 0.78, -0.01);
    b.box(0xffffff, 0.1, 0.44, 0.3, 0, 0.61, 0, [0, 0, 0.62], 1);
    b.part = ARM_R;
    b.box(STEEL, 0.035, 0.09, 0.78, -0.235, 0.44, 0.45);
    b.box(LEATHER, 0.2, 0.05, 0.04, -0.235, 0.44, 0.06);
  }
  return b.done();
}

/** For soldiers far away: the same outline in a handful of boxes. */
export function farSoldier(type: number): BufferGeometry {
  const b = new Builder();
  b.part = LEG_L;
  b.box(LEATHER, 0.13, 0.42, 0.16, 0.09, 0.21, 0);
  b.part = LEG_R;
  b.box(LEATHER, 0.13, 0.42, 0.16, -0.09, 0.21, 0);
  b.part = BODY;
  b.box(type === U.BARBARIAN ? SKIN : 0xffffff, 0.4, 0.42, 0.26, 0, 0.6, 0, [0, 0, 0], type === U.BARBARIAN ? 0.4 : 1);
  b.part = HEAD;
  b.box(type === U.BARBARIAN ? 0x7a3f16 : type === U.ELF ? 0xffffff : type === U.SPARTAN ? BRONZE : STEEL, 0.2, 0.26, 0.2, 0, 0.95, 0, [0, 0, 0], type === U.ELF ? 1 : 0);
  if (type === U.VIKING || type === U.ROMAN || type === U.SPARTAN) {
    b.part = ARM_L;
    b.box(type === U.SPARTAN ? BRONZE : 0xffffff, 0.38, type === U.ROMAN ? 0.56 : 0.42, 0.06, 0.15, 0.53, 0.2, [0, 0, 0], type === U.SPARTAN ? 0 : 1);
  }
  b.part = ARM_R;
  if (type === U.SPARTAN) b.box(WOOD, 0.04, 0.04, 1.5, -0.235, 0.44, 0.25);
  else if (type !== U.ELF) b.box(STEEL, 0.05, 0.08, type === U.BARBARIAN ? 0.8 : 0.5, -0.235, 0.44, 0.35);
  return b.done();
}

export interface EngineModel {
  body: BufferGeometry;
  /** The piece that moves, and where it turns. */
  arm?: BufferGeometry;
  pivot?: [number, number, number];
}

const wheels = (b: Builder, x: number, zs: number[], r: number) => {
  for (const z of zs) for (const s of [1, -1]) b.rod(DARK, r, r, 0.09, 10, x * s, r, z, [0, 0, R]);
};

export function engine(type: number, side: number): EngineModel {
  const b = new Builder();
  const a = new Builder();
  const team = TEAM_HEX[side];
  switch (type) {
    case U.BALLISTA:
      wheels(b, 0.32, [0], 0.2);
      b.box(WOOD, 0.14, 0.4, 0.14, 0, 0.32, 0);
      b.box(WOOD, 0.16, 0.12, 1.15, 0, 0.56, 0.05);
      b.box(team, 0.18, 0.13, 0.3, 0, 0.565, -0.35);
      b.box(DARK, 0.09, 0.1, 0.62, 0.32, 0.58, 0.4, [0, -1.15, 0]);
      b.box(DARK, 0.09, 0.1, 0.62, -0.32, 0.58, 0.4, [0, 1.15, 0]);
      b.box(0xe8dfc8, 0.02, 0.02, 0.68, 0.3, 0.58, 0.1, [0, 0.85, 0]);
      b.box(0xe8dfc8, 0.02, 0.02, 0.68, -0.3, 0.58, 0.1, [0, -0.85, 0]);
      return { body: b.done() };
    case U.CATAPULT:
      wheels(b, 0.42, [0.45, -0.45], 0.19);
      for (const s of [1, -1]) {
        b.box(WOOD, 0.12, 0.14, 1.4, 0.3 * s, 0.28, 0);
        b.box(DARK, 0.1, 0.72, 0.12, 0.3 * s, 0.6, 0.2, [0.25, 0, 0]);
        b.box(DARK, 0.09, 0.6, 0.1, 0.3 * s, 0.55, 0.48, [-0.55, 0, 0]);
      }
      b.box(WOOD, 0.7, 0.12, 0.12, 0, 0.94, 0.28);
      b.box(WOOD, 0.6, 0.1, 0.12, 0, 0.28, -0.6);
      b.box(team, 0.62, 0.22, 0.04, 0, 0.32, 0.72);
      a.box(0x93683c, 0.1, 0.1, 1.05, 0, 0, -0.5);
      a.rod(DARK, 0.18, 0.1, 0.12, 8, 0, 0.06, -1.05);
      a.ball(0x8d8d8a, 0.13, 0, 0.16, -1.05);
      return { body: b.done(), arm: a.done(), pivot: [0, 0.4, 0.1] };
    case U.TREBUCHET:
      for (const s of [1, -1]) {
        b.box(WOOD, 0.16, 0.16, 2.3, 0.5 * s, 0.1, 0);
        b.box(WOOD, 0.13, 2.4, 0.15, 0.42 * s, 1.15, 0.4, [-0.36, 0, 0]);
        b.box(WOOD, 0.13, 2.4, 0.15, 0.42 * s, 1.15, -0.4, [0.36, 0, 0]);
      }
      b.box(WOOD, 1.2, 0.14, 0.16, 0, 0.12, 0.95);
      b.box(WOOD, 1.2, 0.14, 0.16, 0, 0.12, -0.95);
      b.box(team, 0.9, 0.35, 0.04, 0, 0.42, 1.0);
      b.rod(IRON, 0.06, 0.06, 1.05, 7, 0, 2.2, 0, [0, 0, R]);
      a.box(0x93683c, 0.13, 0.13, 2.9, 0, 0, -0.85);
      a.box(IRON, 0.55, 0.6, 0.5, 0, -0.4, 0.6);
      a.ball(0x8d8d8a, 0.2, 0, -0.12, -2.25);
      return { body: b.done(), arm: a.done(), pivot: [0, 2.2, 0] };
    case U.FIRE_CART:
      wheels(b, 0.38, [0.32, -0.32], 0.2);
      b.box(WOOD, 0.62, 0.12, 1.1, 0, 0.36, 0);
      b.box(team, 0.68, 0.12, 0.05, 0, 0.45, 0.56);
      for (const [x, z] of [[-0.16, 0.25], [0.16, 0.25], [-0.16, -0.12], [0.16, -0.12], [0, 0.07]]) b.rod(0x4a2a16, 0.15, 0.15, 0.4, 8, x, 0.62, z);
      b.rod(0x1a1210, 0.15, 0.2, 0.18, 8, 0, 0.92, 0.07);
      return { body: b.done() };
    case U.SAPPER:
      for (const [x, z] of [[-0.24, 0.26], [0.24, 0.26], [-0.24, -0.26], [0.24, -0.26]]) {
        b.box(LEATHER, 0.17, 0.26, 0.13, x, 0.13, z);
        b.box(team, 0.22, 0.24, 0.16, x, 0.37, z);
        b.ball(SKIN, 0.075, x, 0.56, z);
        b.rod(IRON, 0.03, 0.09, 0.07, 7, x, 0.62, z);
      }
      b.rod(0x6e3a1c, 0.15, 0.15, 0.5, 9, 0, 0.42, 0, [R, 0, 0]);
      b.rod(IRON, 0.157, 0.157, 0.04, 9, 0, 0.42, 0.14, [R, 0, 0]);
      b.rod(IRON, 0.157, 0.157, 0.04, 9, 0, 0.42, -0.14, [R, 0, 0]);
      return { body: b.done() };
    case U.RAM:
      wheels(b, 0.52, [0.6, 0, -0.6], 0.18);
      for (const s of [1, -1]) {
        b.box(WOOD, 0.12, 0.12, 1.8, 0.4 * s, 0.25, 0);
        for (const z of [0.75, -0.75]) b.box(DARK, 0.1, 0.8, 0.1, 0.4 * s, 0.68, z);
        b.box(0x6d4a2a, 0.68, 0.07, 1.95, 0.28 * s, 1.23, 0, [0, 0, -0.68 * s]);
        b.box(team, 0.04, 0.3, 1.2, 0.47 * s, 0.78, 0);
      }
      a.rod(0x5d3d20, 0.14, 0.14, 1.9, 8, 0, 0, 0.1, [R, 0, 0]);
      a.cone(IRON, 0.2, 0.36, 8, 0, 0, 1.2, [R, 0, 0]);
      return { body: b.done(), arm: a.done(), pivot: [0, 0.55, 0] };
    case U.PONTOON:
      wheels(b, 0.46, [0.42, -0.42], 0.2);
      b.box(WOOD, 0.8, 0.12, 1.4, 0, 0.34, 0);
      for (let k = 0; k < 4; k++) b.box(k % 2 ? 0x9a7143 : 0x866036, 0.74, 0.07, 1.5, 0, 0.45 + k * 0.08, 0);
      for (const z of [0.35, -0.35]) b.rod(0x5d3d20, 0.17, 0.17, 0.7, 9, 0, 0.9, z, [0, 0, R]);
      b.box(team, 0.82, 0.14, 0.05, 0, 0.42, 0.74);
      return { body: b.done() };
    case U.SIEGE_TOWER:
      wheels(b, 0.72, [0.55, -0.55], 0.24);
      b.box(0x74502c, 1.3, 2.4, 1.4, 0, 1.45, -0.05);
      for (const y of [0.7, 1.45, 2.2]) b.box(DARK, 1.36, 0.1, 1.46, 0, y, -0.05);
      for (const [x, z] of [[-0.62, 0.62], [0.62, 0.62], [-0.62, -0.72], [0.62, -0.72]]) b.box(WOOD, 0.14, 3.3, 0.14, x, 1.8, z);
      b.box(WOOD, 1.4, 0.1, 1.5, 0, 3.42, -0.05);
      b.box(team, 0.9, 0.9, 0.04, 0, 1.4, 0.68);
      a.box(0x8a6238, 1.05, 1.0, 0.09, 0, 0.5, 0);
      a.box(DARK, 1.07, 0.06, 0.11, 0, 0.3, 0);
      a.box(DARK, 1.07, 0.06, 0.11, 0, 0.7, 0);
      return { body: b.done(), arm: a.done(), pivot: [0, 2.6, 0.7] };
    case U.CAULDRON:
      for (const r of [0, 2.1, 4.2]) b.box(IRON, 0.05, 0.75, 0.05, Math.sin(r) * 0.27, 0.36, Math.cos(r) * 0.27, [Math.cos(r) * -0.3, 0, Math.sin(r) * 0.3]);
      b.rod(0x24262a, 0.27, 0.17, 0.3, 10, 0, 0.42, 0);
      b.rod(0xe07a1e, 0.23, 0.23, 0.03, 10, 0, 0.57, 0);
      return { body: b.done() };
    default:
      b.rod(IRON, 0.05, 0.16, 0.5, 6, 0, 0.25, 0);
      b.rod(0x2b2d31, 0.27, 0.13, 0.2, 9, 0, 0.58, 0);
      b.rod(0xff8a24, 0.21, 0.21, 0.04, 9, 0, 0.68, 0);
      return { body: b.done() };
  }
}

export const arrow = () =>
  new Builder().box(0xcdb88f, 0.022, 0.022, 0.62, 0, 0, 0).box(0xf4efe2, 0.075, 0.012, 0.13, 0, 0, -0.27).box(0xf4efe2, 0.012, 0.075, 0.13, 0, 0, -0.27).box(0x3b3f45, 0.045, 0.045, 0.08, 0, 0, 0.33).done();

export const bolt = () =>
  new Builder().rod(0x8a6238, 0.045, 0.045, 1.5, 6, 0, 0, 0, [R, 0, 0]).cone(0x4a4f55, 0.1, 0.3, 6, 0, 0, 0.88, [R, 0, 0]).box(0xf4efe2, 0.24, 0.02, 0.3, 0, 0, -0.65).done();

export function tree(): BufferGeometry {
  return new Builder().rod(0x4d3722, 0.12, 0.18, 1.2, 6, 0, 0.6, 0).cone(0x33521f, 1.05, 1.9, 7, 0, 1.9, 0).cone(0x3d6126, 0.8, 1.6, 7, 0, 2.9, 0).cone(0x48702c, 0.5, 1.2, 7, 0, 3.8, 0).done();
}
