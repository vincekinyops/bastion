// Battles with a fixed enemy, limits on what you may bring, and three stars to earn.
import type { Draft } from './blueprint';
import type { MapId, Role } from './config';
import type { BattleResult } from './engine';
import { army, castle, type ArmyId, type CastleId } from './presets';
import type { Sky, Time } from '../three/weather';

export interface Mission {
  id: string;
  name: string;
  text: string;
  /** The side you play. */
  role: Role;
  map: MapId;
  time: Time;
  sky: Sky;
  /** How long the castle has to hold. */
  seconds: number;
  soldiers: number;
  gold: number;
  build: number;
  /** Weapons of all kinds together. */
  weapons: number;
  /** What you begin with. You can change all of it. */
  start: CastleId | ArmyId;
  enemy: () => Draft;
  /** The first star is for winning. */
  stars: { text: string; ok: (r: BattleResult) => boolean }[];
}

/** At least this share of your own soldiers still standing. */
const alive = (side: 0 | 1, share: number) => (r: BattleResult) => r.left[side] >= r.start[side] * share;

export const MISSIONS: Mission[] = [
  {
    id: 'first-watch', name: 'First Watch', role: 'defender', map: 'river', time: 'day', sky: 'clear',
    text: 'Hold the fort for five minutes with 2,000 men against 3,500.',
    seconds: 300, soldiers: 2000, gold: 9000, build: 2200, weapons: 12, start: 'stone', enemy: () => army('river', 'balanced', 0.35),
    stars: [
      { text: 'Hold for 5 minutes', ok: () => true },
      { text: 'Lose fewer than 10 walls', ok: (r) => r.wallsDestroyed < 10 },
      { text: 'Keep half of your men', ok: alive(0, 0.5) },
    ],
  },
  {
    id: 'narrow-way', name: 'The Narrow Way', role: 'defender', map: 'pass', time: 'dusk', sky: 'clear',
    text: 'A horde of 6,000 comes through the mountain pass. There is only one way in.',
    seconds: 300, soldiers: 2500, gold: 11000, build: 2400, weapons: 14, start: 'timber', enemy: () => army('pass', 'rush', 0.6),
    stars: [
      { text: 'Hold for 5 minutes', ok: () => true },
      { text: 'Keep half of your men', ok: alive(0, 0.5) },
      { text: 'Beat every attacker', ok: (r) => r.left[1] === 0 },
    ],
  },
  {
    id: 'night-raid', name: 'Night Raid', role: 'attacker', map: 'plain', time: 'night', sky: 'clear',
    text: 'Take the timber fort before the sun comes up. You have six minutes.',
    seconds: 360, soldiers: 3000, gold: 13000, build: 0, weapons: 10, start: 'rush', enemy: () => castle('plain', 'timber', 0.15),
    stars: [
      { text: 'Take the fort', ok: () => true },
      { text: 'Do it within 4 minutes', ok: (r) => r.seconds <= 240 },
      { text: 'Keep half of your men', ok: alive(1, 0.5) },
    ],
  },
  {
    id: 'headland', name: 'The Headland', role: 'attacker', map: 'coast', time: 'day', sky: 'rain',
    text: 'A star fort with the sea at its back. The only way is up the beach, in the rain.',
    seconds: 480, soldiers: 4000, gold: 18000, build: 0, weapons: 18, start: 'siege', enemy: () => castle('coast', 'star', 0.2),
    stars: [
      { text: 'Take the fort', ok: () => true },
      { text: 'Do it within 6 minutes', ok: (r) => r.seconds <= 360 },
      { text: 'Keep 1,500 men', ok: (r) => r.left[1] >= 1500 },
    ],
  },
  {
    id: 'white-hill', name: 'White Hill', role: 'defender', map: 'hills', time: 'day', sky: 'snow',
    text: 'A siege train of 7,000 climbs the hill in the snow. Hold for eight minutes.',
    seconds: 480, soldiers: 3500, gold: 16000, build: 2600, weapons: 22, start: 'ringed', enemy: () => army('hills', 'siege', 0.7),
    stars: [
      { text: 'Hold for 8 minutes', ok: () => true },
      { text: 'Destroy 10 of their weapons', ok: (r) => r.weaponsLost[1] >= 10 },
      { text: 'Keep half of your men', ok: alive(0, 0.5) },
    ],
  },
  {
    id: 'fog', name: 'Fog on the River', role: 'attacker', map: 'twin', time: 'dusk', sky: 'fog',
    text: 'Two bridges, one small ford, and nobody sees far. Break the ringed keep.',
    seconds: 480, soldiers: 4000, gold: 18000, build: 0, weapons: 18, start: 'balanced', enemy: () => castle('twin', 'ringed', 0.2),
    stars: [
      { text: 'Take the keep', ok: () => true },
      { text: 'Lose no more than 5 weapons', ok: (r) => r.weaponsLost[1] <= 5 },
      { text: 'Keep half of your men', ok: alive(1, 0.5) },
    ],
  },
  {
    id: 'long-wall', name: 'The Long Wall', role: 'defender', map: 'plain', time: 'dusk', sky: 'clear',
    text: 'A whole city to guard, and 10,000 men on the plain in front of it. Hold for ten minutes.',
    seconds: 600, soldiers: 6000, gold: 27000, build: 3000, weapons: 36, start: 'city', enemy: () => army('plain', 'balanced'),
    stars: [
      { text: 'Hold for 10 minutes', ok: () => true },
      { text: 'Lose fewer than 25 walls', ok: (r) => r.wallsDestroyed < 25 },
      { text: 'Beat every attacker', ok: (r) => r.left[1] === 0 },
    ],
  },
  {
    id: 'last-redoubt', name: 'The Last Redoubt', role: 'attacker', map: 'island', time: 'night', sky: 'rain',
    text: 'Double walls, deep water and a drawbridge. Bring everything.',
    seconds: 600, soldiers: 10000, gold: 45000, build: 0, weapons: 60, start: 'siege', enemy: () => castle('island', 'redoubt', 0.5),
    stars: [
      { text: 'Take the redoubt', ok: () => true },
      { text: 'Do it within 8 minutes', ok: (r) => r.seconds <= 480 },
      { text: 'Keep 4,000 men', ok: (r) => r.left[1] >= 4000 },
    ],
  },
];
