// Shared JS mirror of space.js sunspot / noise functions for offline verification scripts.
// Keeps spot-profile.mjs, spot-stats.mjs, spot-render.mjs, and spot-param-scan.mjs
// strictly aligned with space.js without duplicated noise / profile formulas.

export const fract = (x) => x - Math.floor(x);

export function hash31(x, y, z) {
  let px = fract(x * 0.3183099 + 0.1);
  let py = fract(y * 0.3183099 + 0.2);
  let pz = fract(z * 0.3183099 + 0.3);
  px *= 17; py *= 17; pz *= 17;
  return fract(px * py * pz * (px + py + pz));
}

export function noise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const lerp = (a, b, t) => a + (b - a) * t;
  return lerp(
    lerp(
      lerp(hash31(ix, iy, iz), hash31(ix + 1, iy, iz), fx),
      lerp(hash31(ix, iy + 1, iz), hash31(ix + 1, iy + 1, iz), fx),
      fy,
    ),
    lerp(
      lerp(hash31(ix, iy, iz + 1), hash31(ix + 1, iy, iz + 1), fx),
      lerp(hash31(ix, iy + 1, iz + 1), hash31(ix + 1, iy + 1, iz + 1), fx),
      fy,
    ),
    fz,
  );
}

export function fbm3(x, y, z, oct) {
  let s = 0, a = 0.5, n = 0;
  for (let i = 0; i < 6; i++) {
    if (i >= oct) break;
    s += noise3(x, y, z) * a;
    n += a;
    x *= 2.03; y *= 2.03; z *= 2.03;
    a *= 0.5;
  }
  return s / n;
}

export function hash33(x, y, z) {
  let px = fract(x * 0.1031), py = fract(y * 0.1030), pz = fract(z * 0.0973);
  const d = px * (py + 33.33) + py * (px + 33.33) + pz * (pz + 33.33);
  px += d; py += d; pz += d;
  return [fract((px + py) * pz), fract((px + px) * py), fract((py + px) * px)];
}

export const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const mix = (a, b, t) => a + (b - a) * t;

export const SPOT_PARAMS = {
  NLON: 18,
  DLON: (2 * Math.PI) / 18,
  REACH: 0.22,
  RSUN_KM: 695700,
  ENV_THRESHOLD: 0.52,
  RU_MIN: 0.0030,
  RU_MAX: 0.0065,
  PORE_MIN: 0.0011,
  UMBRA_T0: 0.694,
  UMBRA_T1: 1.449,
};

// Mirrors sunSpot() in assets/solar/space.js
export function sunSpot(q, c, rU, ang, asp, seed, fibW) {
  const dx = q[0] - c[0], dy = q[1] - c[1];
  const cs = Math.cos(ang), sn = Math.sin(ang);
  const ex = cs * dx + sn * dy;
  const ey = (-sn * dx + cs * dy) * asp;
  const dl = Math.hypot(ex, ey);
  if (dl > rU * 5.2) return [0, 0];

  const wob = fbm3(ex * (0.40 / rU), ey * (0.40 / rU), seed, 2) - 0.5;
  const wob2 = fbm3(ex * (1.30 / rU), ey * (1.30 / rU), seed + 7.3, 2) - 0.5;
  const t = (dl * (1.0 + 0.28 * wob + 0.18 * wob2)) / rU;

  const um0 = mix(0.694, 0.88, fibW);
  const um1 = mix(1.449, 1.12, fibW);
  const um = 1.0 - smoothstep(um0, um1, t);
  let pd = 0.381 * Math.exp(-Math.max(t - 1.0, 0) / 1.795) * (1.0 - smoothstep(2.783, 5.115, t));
  pd *= smoothstep(0.0020, 0.0045, rU);
  if (fibW > 0.01) {
    const phi = Math.atan2(ey, ex);
    const fib = fbm3(Math.cos(phi) * 22 + seed * 23, Math.sin(phi) * 22 + t * 1.2, seed * 11, 2);
    pd *= mix(1.0, 0.74 + 0.48 * smoothstep(0.22, 0.78, fib), fibW);
  }
  return [um, Math.min(pd * (1.0 - um), 0.48)];
}
