// Every texture is painted here, so there are no image files to load.
import { CanvasTexture, DataTexture, RepeatWrapping, RGBAFormat, SRGBColorSpace } from 'three';
import { U } from '../sim/config';
import { mulberry32 } from '../sim/rng';

function paint(w: number, h: number, draw: (c: CanvasRenderingContext2D, rnd: () => number) => void): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!, mulberry32(w * 31 + h));
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

const grey = (v: number) => `rgb(${v | 0} ${v | 0} ${v | 0})`;

export const bricks = () =>
  paint(256, 256, (c, rnd) => {
    c.fillStyle = grey(104);
    c.fillRect(0, 0, 256, 256);
    const rows = 5;
    const high = 256 / rows;
    for (let r = 0; r < rows; r++) {
      for (let k = -1; k < 3; k++) {
        const x = k * 128 + (r % 2) * 64;
        const v = 168 + rnd() * 46;
        c.fillStyle = grey(v);
        // Drawn twice, one width apart, so the seam meets.
        for (const wrap of [0, 256]) c.fillRect(x + wrap + 3, r * high + 3, 122, high - 6);
      }
    }
    for (let i = 0; i < 2600; i++) {
      c.fillStyle = rnd() < 0.5 ? 'rgb(0 0 0 / 0.07)' : 'rgb(255 255 255 / 0.07)';
      c.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 4, 2 + rnd() * 3);
    }
  });

export const timber = () =>
  paint(128, 128, (c, rnd) => {
    for (let k = 0; k < 4; k++) {
      const g = c.createLinearGradient(k * 32, 0, k * 32 + 32, 0);
      g.addColorStop(0, '#3a2614');
      g.addColorStop(0.45, '#a3764a');
      g.addColorStop(1, '#3a2614');
      c.fillStyle = g;
      c.fillRect(k * 32, 0, 32, 128);
    }
    for (let i = 0; i < 260; i++) {
      c.fillStyle = 'rgb(30 16 6 / 0.16)';
      c.fillRect(rnd() * 128, rnd() * 128, 1.4, 6 + rnd() * 26);
    }
  });

export const speckle = () =>
  paint(256, 256, (c, rnd) => {
    c.fillStyle = grey(222);
    c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 9000; i++) {
      const v = 150 + rnd() * 105;
      c.fillStyle = `rgb(${v | 0} ${v | 0} ${v | 0} / 0.4)`;
      c.fillRect(rnd() * 256, rnd() * 256, 1 + rnd() * 3, 1 + rnd() * 3);
    }
  });

/** Ripples as a normal map. Whole-number waves, so the edges meet. */
export function ripples(): DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const waves = [[1, 2, 0.3], [3, -1, 1.7], [2, 4, 4.1], [-5, 2, 2.2], [6, 5, 0.9], [-3, 7, 5.2]];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let dx = 0;
      let dy = 0;
      for (const [kx, ky, at] of waves) {
        const a = Math.cos((2 * Math.PI * (kx * x + ky * y)) / size + at) * 0.09;
        dx += a * kx * 0.6;
        dy += a * ky * 0.6;
      }
      const l = Math.sqrt(dx * dx + dy * dy + 1);
      const o = (y * size + x) * 4;
      data[o] = (-dx / l * 0.5 + 0.5) * 255;
      data[o + 1] = (-dy / l * 0.5 + 0.5) * 255;
      data[o + 2] = (1 / l * 0.5 + 0.5) * 255;
      data[o + 3] = 255;
    }
  }
  const t = new DataTexture(data, size, size, RGBAFormat);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

export const TEAM_CSS = ['#2c67c4', '#bf3426'];
export const TEAM_HEX = [0x2c67c4, 0xbf3426];

/** The sign on each kind's banner, in a 100 by 100 box. */
export function emblem(c: CanvasRenderingContext2D, type: number) {
  c.lineWidth = 9;
  c.lineCap = c.lineJoin = 'round';
  c.strokeStyle = c.fillStyle = '#fbf1d8';
  const line = (...p: number[]) => {
    c.beginPath();
    c.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
    c.stroke();
  };
  if (type === U.VIKING) {
    // Axe
    line(36, 84, 60, 18);
    c.beginPath();
    c.moveTo(56, 20);
    c.quadraticCurveTo(88, 14, 86, 52);
    c.quadraticCurveTo(66, 38, 48, 46);
    c.fill();
  } else if (type === U.ELF) {
    // Bow and arrow
    c.beginPath();
    c.arc(34, 50, 36, -1.25, 1.25);
    c.stroke();
    c.lineWidth = 4;
    line(45, 16, 45, 84);
    c.lineWidth = 7;
    line(18, 50, 86, 50);
    line(74, 38, 87, 50, 74, 62);
  } else if (type === U.SPARTAN) {
    // Lambda
    c.lineWidth = 13;
    line(22, 82, 50, 18, 78, 82);
  } else if (type === U.ROMAN) {
    // Tall shield
    c.lineWidth = 8;
    c.strokeRect(28, 14, 44, 72);
    line(50, 24, 50, 76);
    line(36, 50, 64, 50);
  } else {
    // Crossed swords
    line(22, 80, 76, 20);
    line(78, 80, 24, 20);
    line(20, 62, 38, 80);
    line(80, 62, 62, 80);
  }
}

/** Banners: five emblems across, blue on the top row and red below, and brown for the pole at the end. */
export const banners = () =>
  paint(768, 256, (c) => {
    for (let row = 0; row < 2; row++) {
      for (let k = 0; k < 5; k++) {
        c.fillStyle = TEAM_CSS[row];
        c.fillRect(k * 128, row * 128, 128, 128);
        c.fillStyle = 'rgb(251 241 216 / 0.85)';
        c.fillRect(k * 128, row * 128, 128, 7);
        c.fillRect(k * 128, row * 128 + 121, 128, 7);
        c.save();
        c.translate(k * 128 + 14, row * 128 + 14);
        emblem(c, k);
        c.restore();
      }
    }
    c.fillStyle = '#5b3f25';
    c.fillRect(640, 0, 128, 256);
  });
