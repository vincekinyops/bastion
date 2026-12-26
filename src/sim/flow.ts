import { MAP_H, MAP_W, TILES } from './config';

const INF = 65535;
/** From this cost up a tile counts as solid: no cutting its corners. */
const SOLID = 40;
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];

// Shared scratch for the bucket queue. Costs stay under 256, so 256 buckets in a ring are enough.
const head = new Int32Array(256);
const node = new Int32Array(TILES * 9);
const link = new Int32Array(TILES * 9);

/** Distance to one goal from everywhere, so any number of units can share one search. */
export class FlowField {
  /** Cost of stepping onto each tile. 0 = never. */
  readonly cost = new Uint8Array(TILES);
  readonly dist = new Uint16Array(TILES).fill(INF);

  compute(goal: number) {
    const { cost, dist } = this;
    dist.fill(INF);
    head.fill(-1);
    dist[goal] = 0;
    node[0] = goal;
    link[0] = -1;
    head[0] = 0;
    let used = 1;
    let pending = 1;
    for (let d = 0; pending > 0 && d < INF - 256; d++) {
      let e = head[d & 255];
      head[d & 255] = -1;
      while (e >= 0) {
        const c = node[e];
        e = link[e];
        pending--;
        if (dist[c] !== d) continue;
        const x = c % MAP_W;
        const y = (c / MAP_W) | 0;
        // Walking n -> c costs what c costs to enter.
        const enter = c === goal ? 5 : cost[c];
        for (let k = 0; k < 8; k++) {
          const nx = x + DX[k];
          const ny = y + DY[k];
          if (nx < 0 || ny < 0 || nx >= MAP_W || ny >= MAP_H) continue;
          const n = ny * MAP_W + nx;
          if (cost[n] === 0) continue;
          let step = enter;
          if (k >= 4) {
            if (enter >= SOLID || cost[n] >= SOLID) continue;
            const a = cost[y * MAP_W + nx];
            const b = cost[ny * MAP_W + x];
            if (a === 0 || b === 0 || a >= SOLID || b >= SOLID) continue;
            step = (enter * 7 / 5) | 0;
          }
          const nd = d + step;
          if (nd >= dist[n]) continue;
          dist[n] = nd;
          node[used] = n;
          link[used] = head[nd & 255];
          head[nd & 255] = used++;
          pending++;
        }
      }
    }
  }

  /** Best tile to step to from c, c itself at the goal, or -1 when there is no way. */
  next(c: number): number {
    const { cost, dist } = this;
    if (dist[c] === 0) return c;
    const x = c % MAP_W;
    const y = (c / MAP_W) | 0;
    let best = INF;
    let to = -1;
    for (let k = 0; k < 8; k++) {
      const nx = x + DX[k];
      const ny = y + DY[k];
      if (nx < 0 || ny < 0 || nx >= MAP_W || ny >= MAP_H) continue;
      const n = ny * MAP_W + nx;
      if (dist[n] === INF || cost[n] === 0) continue;
      let step = cost[n];
      if (k >= 4) {
        if (step >= SOLID) continue;
        const a = cost[y * MAP_W + nx];
        const b = cost[ny * MAP_W + x];
        if (a === 0 || b === 0 || a >= SOLID || b >= SOLID) continue;
        step = (step * 7 / 5) | 0;
      }
      const total = dist[n] + step;
      if (total < best) {
        best = total;
        to = n;
      }
    }
    return to;
  }
}
