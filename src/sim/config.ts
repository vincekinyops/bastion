// Every number that shapes the game lives here. No DOM, no React: this folder runs anywhere.

/** Raise this whenever a change would make an old replay play out differently. */
export const SIM_VERSION = 5;

export const MAP_W = 200;
export const MAP_H = 120;
export const TILES = MAP_W * MAP_H;
export const HZ = 20;
export const DT = 1 / HZ;

// To move up to 70,000: SOLDIER_LIMIT = 70000 and SQUAD_SIZE = 100, then rebalance.
export const SOLDIER_LIMIT = 10000;
export const SQUAD_SIZE = 10;
export const BUILD_LIMIT = 3000;
/** What one side may spend on soldiers. Enough for 10,000 mixed troops, not for 10,000 of the best. */
export const GOLD_LIMIT = 45000;

export const BATTLE_SECONDS = 600;
export const CAPTURE_SECONDS = 10;
/** Chance that one archer's arrow misses, rolled for every arrow. */
export const ARROW_MISS = 0.1;
export const KEEP = { x: 150, y: 60, r: 3 } as const;
export const KEEP_TILE = KEEP.y * MAP_W + KEEP.x;
export const ATTACK_MAX_X = 56;
export const DEFEND_MIN_X = 100;

export type Role = 'defender' | 'attacker';
export const DEF = 0;
export const ATT = 1;

// ---------- Ground ----------
/** ROCK is a mountainside: nobody climbs it and shots stop at it. */
export const G = { GRASS: 0, DIRT: 1, SAND: 2, FORD: 3, DEEP: 4, POND: 5, SPAN: 6, ROCK: 7 } as const;
/** Ground nobody can cross without a bridge. */
export const WATER = new Uint8Array(8);
WATER[G.DEEP] = 1;
WATER[G.POND] = 1;

// ---------- Structures ----------
export const S = {
  NONE: 0, WOOD: 1, STONE: 2, GATE: 3, TOWER: 4, MOAT: 5, BRIDGE: 6, RUBBLE: 7, PONTOON: 8, SPIKES: 9, TAR: 10, BARRICADE: 11,
  /** A drawbridge, down and up. Only the first can be built. */
  DRAW: 12, LIFTED: 13,
} as const;

export interface StructDef {
  id: number;
  name: string;
  note: string;
  cost: number;
  hp: number;
}

/** What the defender can build, in palette order. */
export const STRUCTS: StructDef[] = [
  { id: S.WOOD, name: 'Wood wall', note: 'Cheap. Burns.', cost: 2, hp: 500 },
  { id: S.STONE, name: 'Stone wall', note: 'Tough. Troops can stand on it.', cost: 5, hp: 2000 },
  { id: S.GATE, name: 'Gatehouse', note: 'Very tough. Your troops walk through.', cost: 12, hp: 3600 },
  { id: S.TOWER, name: 'Watchtower', note: 'Elves here shoot further.', cost: 15, hp: 2800 },
  { id: S.MOAT, name: 'Moat', note: 'Turns land into deep water.', cost: 4, hp: 0 },
  { id: S.BRIDGE, name: 'Bridge', note: 'Crosses river or moat. Can be destroyed.', cost: 6, hp: 900 },
  { id: S.DRAW, name: 'Drawbridge', note: 'Crosses water. Lifts when enemies come near, and falls open when it is hacked loose.', cost: 10, hp: 1400 },
  { id: S.SPIKES, name: 'Spike trap', note: 'Hurts attackers, fast ones most.', cost: 1, hp: 300 },
  { id: S.BARRICADE, name: 'Barricade', note: 'Slows attackers and stops a charge. Burns.', cost: 1, hp: 240 },
  { id: S.TAR, name: 'Tar pit', note: 'Attackers wade through it slowly. Your arrows set it on fire, once.', cost: 2, hp: 0 },
];

export const PONTOON_HP = 700;
export const STRUCT_HP = new Float64Array(16);
export const STRUCT_COST = new Uint8Array(16);
for (const s of STRUCTS) {
  STRUCT_HP[s.id] = s.hp;
  STRUCT_COST[s.id] = s.cost;
}
STRUCT_HP[S.PONTOON] = PONTOON_HP;
STRUCT_HP[S.LIFTED] = STRUCT_HP[S.DRAW];

/** Stops shots and movement while it stands. Troops can be posted on top. */
export const BLOCKS = new Uint8Array(16);
BLOCKS[S.WOOD] = BLOCKS[S.STONE] = BLOCKS[S.GATE] = BLOCKS[S.TOWER] = 1;
/** In the attackers' way until it is broken: walls, and a drawbridge that is up. */
export const SHUT = BLOCKS.slice();
SHUT[S.LIFTED] = 1;
export const WOODEN = new Uint8Array(16);
WOODEN[S.WOOD] = WOODEN[S.BRIDGE] = WOODEN[S.PONTOON] = WOODEN[S.BARRICADE] = WOODEN[S.DRAW] = WOODEN[S.LIFTED] = 1;
/** Dry crossing over water. */
export const DECK = new Uint8Array(16);
DECK[S.BRIDGE] = DECK[S.PONTOON] = DECK[S.DRAW] = 1;

// ---------- Units ----------
export const U = {
  VIKING: 0, ELF: 1, SPARTAN: 2, ROMAN: 3, BARBARIAN: 4,
  BALLISTA: 5, CATAPULT: 6, FIRE_CART: 7, SAPPER: 8, RAM: 9, PONTOON: 10, SIEGE_TOWER: 11, TREBUCHET: 12,
  CAULDRON: 13, BRAZIER: 14,
} as const;
/** Kill credit that isn't a unit. */
export const BY_SPIKES = 15;
export const BY_COLLAPSE = 16;
export const SOURCES = 17;

export interface UnitDef {
  id: number;
  name: string;
  note: string;
  side: 'both' | Role;
  soldier: boolean;
  /** Most of this weapon one side may field. */
  cap: number;
  /** Per soldier, or for the whole weapon. */
  hp: number;
  speed: number;
  /** Melee damage a second, per soldier. */
  dps: number;
  range: number;
  minRange: number;
  /** Seconds between shots. */
  reload: number;
  dmg: number;
  wallDmg: number;
  splash: number;
  /** Share of arrow and bolt damage that is blocked. */
  arrowBlock: number;
  wooden: boolean;
  /** Gold per soldier. */
  price: number;
  /** How badly losses shake them: 0.5 is steady, above 1 is jumpy. */
  nerve: number;
  color: [number, number, number];
  /** Drawn half-size in tiles. */
  size: number;
}

const base: Omit<UnitDef, 'id' | 'name' | 'note' | 'color'> = {
  side: 'both', soldier: false, cap: 0, hp: 100, speed: 0, dps: 0, range: 0, minRange: 0, reload: 0,
  dmg: 0, wallDmg: 0, splash: 0, arrowBlock: 0, wooden: false, price: 0, nerve: 1, size: 0.9,
};
const man = { ...base, soldier: true, size: 0.32 };
const engine = { ...base, wooden: true, arrowBlock: 0.3 };

export const UNITS: UnitDef[] = [
  { ...man, id: U.VIKING, name: 'Viking', note: 'Hits hard. Double damage to wood. Barely slowed by fords.', color: [92, 142, 196], hp: 100, speed: 2.0, dps: 9, arrowBlock: 0.05, price: 3, nerve: 0.9 },
  { ...man, id: U.ELF, name: 'Elf', note: 'Long-range archer. Further still from walls and towers.', color: [52, 178, 104], hp: 60, speed: 2.1, dps: 3, range: 14, reload: 5, dmg: 7, wallDmg: 3, price: 5, nerve: 1.2 },
  { ...man, id: U.SPARTAN, name: 'Spartan', note: 'Shield blocks 65% of arrows. Slow. Holds bridges and breaches.', color: [186, 48, 56], hp: 160, speed: 1.35, dps: 7.5, arrowBlock: 0.65, price: 7, nerve: 0.5 },
  { ...man, id: U.ROMAN, name: 'Roman', note: 'All-rounder. Shield wall, and good against gates.', color: [132, 84, 178], hp: 120, speed: 1.7, dps: 7.5, arrowBlock: 0.4, price: 4, nerve: 0.75 },
  { ...man, id: U.BARBARIAN, name: 'Barbarian', note: 'Fastest. Big first hit after a run-up. Weak to arrows and traps.', color: [228, 126, 44], hp: 85, speed: 2.9, dps: 9, arrowBlock: -0.2, price: 2, nerve: 1.1 },

  { ...engine, id: U.BALLISTA, name: 'Ballista', note: 'Bolt goes through a line of soldiers.', color: [176, 128, 74], cap: 20, hp: 260, speed: 0.9, range: 22, reload: 3.5, dmg: 95, wallDmg: 130 },
  { ...engine, id: U.CATAPULT, name: 'Catapult', note: 'Stone with splash. Good on walls and crowds.', color: [166, 116, 66], cap: 15, hp: 320, speed: 0.8, range: 28, minRange: 5, reload: 6, dmg: 240, wallDmg: 300, splash: 1.9 },
  { ...engine, id: U.FIRE_CART, name: 'Fire oil cart', note: 'Rolls into wood or crowds and sets them alight.', color: [214, 92, 36], side: 'attacker', cap: 12, hp: 380, speed: 1.5, dmg: 180, wallDmg: 300, splash: 2.4 },
  { ...base, id: U.SAPPER, name: 'Sapper team', note: 'Runs to a wall and blows a breach.', color: [206, 178, 92], side: 'attacker', cap: 10, hp: 420, speed: 2.4, dmg: 150, wallDmg: 2000, splash: 1.6, arrowBlock: 0.3, size: 0.55 },
  { ...engine, id: U.RAM, name: 'Battering ram', note: 'Shrugs off arrows. Wrecks gates and walls.', color: [128, 86, 50], side: 'attacker', cap: 6, hp: 2000, speed: 0.9, dps: 170, arrowBlock: 0.9, size: 1.1 },
  { ...engine, id: U.PONTOON, name: 'Pontoon rig', note: 'Lays a floating bridge over deep water.', color: [150, 124, 86], side: 'attacker', cap: 4, hp: 1000, speed: 1.1, arrowBlock: 0.7, size: 1.1 },
  { ...engine, id: U.SIEGE_TOWER, name: 'Siege tower', note: 'Locks onto a wall so troops can climb over it.', color: [142, 98, 58], side: 'attacker', cap: 4, hp: 2400, speed: 0.8, arrowBlock: 0.85, size: 1.25 },
  { ...engine, id: U.TREBUCHET, name: 'Trebuchet', note: 'Longest range, huge boulder, slow.', color: [158, 108, 62], side: 'attacker', cap: 3, hp: 520, speed: 0.6, range: 52, minRange: 10, reload: 11, dmg: 420, wallDmg: 900, splash: 2.6, size: 1.4 },

  { ...base, id: U.CAULDRON, name: 'Oil cauldron', note: 'Goes on a wall or gate. Pours fire on enemies below.', color: [92, 96, 104], side: 'defender', cap: 16, hp: 300, range: 2.6, reload: 6, dmg: 260, splash: 1.8, arrowBlock: 0.6, size: 0.5 },
  { ...base, id: U.BRAZIER, name: 'Fire brazier', note: 'Elves within 6 tiles shoot fire arrows.', color: [240, 150, 50], side: 'defender', cap: 12, hp: 160, range: 6, arrowBlock: 0.6, size: 0.45 },
];

// ---------- Orders ----------
export const O = { DEFAULT: 0, WAIT: 1, NORTH: 2, SOUTH: 3, BREACH: 4, HOLD: 5, CHARGE: 6 } as const;
export interface OrderDef {
  id: number;
  name: string;
  note: string;
}
export const ORDERS: Record<Role, OrderDef[]> = {
  attacker: [
    { id: O.DEFAULT, name: 'Attack', note: 'Straight at the castle.' },
    { id: O.WAIT, name: 'Wait a minute', note: 'Stay back for one minute, then attack.' },
    { id: O.NORTH, name: 'Go round north', note: 'Walk round the north side and attack from there.' },
    { id: O.SOUTH, name: 'Go round south', note: 'Walk round the south side and attack from there.' },
    { id: O.BREACH, name: 'Wait for a breach', note: 'Attack once a wall has fallen.' },
  ],
  defender: [
    { id: O.DEFAULT, name: 'Guard', note: 'Fight nearby enemies and run to where the wall breaks.' },
    { id: O.HOLD, name: 'Hold this spot', note: 'Never leave this place.' },
    { id: O.CHARGE, name: 'Charge out', note: 'Leave the castle and attack. Troops on walls stay there.' },
  ],
};
/** A squad is saved as one number: its kind, plus 32 for each step of its order. */
export const kindOf = (squad: number) => squad & 31;
export const orderOf = (squad: number) => squad >> 5;
export const squadOf = (kind: number, order: number) => kind + order * 32;

export const SOLDIERS = UNITS.filter((u) => u.soldier);
export const WEAPONS = UNITS.filter((u) => !u.soldier);
export const weaponsFor = (role: Role) => WEAPONS.filter((u) => u.side === 'both' || u.side === role);
export const sourceName = (id: number) =>
  id === BY_SPIKES ? 'Spike traps' : id === BY_COLLAPSE ? 'Collapsed bridges and walls' : UNITS[id].name;

// ---------- Maps ----------
export const MAPS = [
  { id: 'river', name: 'River Valley', note: 'Two fords and three bridges.' },
  { id: 'twin', name: 'Twin Bridges', note: 'Two bridges, one small ford in the north.' },
  { id: 'island', name: 'Island Keep', note: 'Water all round. One bridge, one ford.' },
  { id: 'pass', name: 'Mountain Pass', note: 'One narrow way in between the mountains.' },
  { id: 'coast', name: 'Castle by the Sea', note: 'Sea on three sides. They can only come by land.' },
  { id: 'plain', name: 'Open Plain', note: 'No water and nowhere to hide.' },
  { id: 'hills', name: 'High Hill', note: 'The castle looks down on everyone. Archers shoot further downhill.' },
] as const;
export type MapId = (typeof MAPS)[number]['id'];
