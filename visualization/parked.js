/* Representative parking stalls, not a record of individual vehicles. */
'use strict';
const ParkingDecks = (() => {
  const {CAR} = typeof module !== 'undefined' ? require('./traffic.js') : ParkingTraffic;
  const palette = [0xbac8bc, 0xc0886c, 0x778ca5, 0xf4dfb4, 0x8bb2a5, 0xac9bb4, 0x9ba39e];
  const levelsFor = (height, unit) => Math.max(3, Math.min(6, Math.round(height / (unit * .79))));

  function occupancyStatus(sample) {
    if (!sample || !Number.isFinite(sample[1]) || sample[1] <= 0) return null;
    if (sample[0] === 0) return 'empty';
    if (sample[0] === sample[1]) return 'full';
    return null;
  }

  function occupiedSlots(totalSlots, sample) {
    if (!sample || !Number.isFinite(sample[0]) || !Number.isFinite(sample[1]) || sample[1] <= 0) return 0;
    return Math.round(totalSlots * Math.max(0, Math.min(1, sample[0] / sample[1])));
  }

  function plan(id, g, unit) {
    let seed = 2166136261;
    for (const c of id) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const levels = levelsFor(g.h, unit), step = g.h / levels, slots = [];
    for (let level = 0; level <= levels; level++) {
      const roof = level === levels;
      const y = unit * .25 + step * (level + .34) + (roof ? unit * .12 : 0);
      for (let side = 0; side < 4; side++) {
        const alongX = side < 2, sign = side % 2 ? 1 : -1;
        const span = alongX ? g.w : g.d, depth = alongX ? g.d : g.w;
        const {width, length, height} = CAR;
        const inset = length / 2 + (roof ? 1.4 : .3);
        const end = span / 2 - (alongX ? width / 2 + .7 : inset + length / 2 + width / 2 + .7);
        const count = Math.min(12, Math.floor(2 * end / (width + .9)) + 1);
        const edge = sign * (depth / 2 - inset);
        // Run the long-face row to the corners, avoiding double parking on the adjacent face.
        for (let j = 0; j < count; j++) {
          const along = count === 1 ? 0 : (2 * j / (count - 1) - 1) * end;
          const dx = alongX ? along : edge, dz = alongX ? edge : along;
          // Keep the roof stairs clear.
          if (roof && Math.abs(dx + g.w * .342) < g.w * .103 + (alongX ? width : length) / 2 &&
              Math.abs(dz - g.d * .32) < g.d * .11 + (alongX ? length : width) / 2) continue;
          const yaw = alongX ? (sign > 0 ? 0 : Math.PI) : sign * Math.PI / 2;
          slots.push({x: g.x + dx, z: g.z + dz, y, width, length, height,
            side, level, yaw, color: palette[Math.floor(random() * palette.length)]});
        }
      }
    }
    for (let i = slots.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [slots[i], slots[j]] = [slots[j], slots[i]];
    }
    return {slots, levels};
  }

  return {levelsFor, occupancyStatus, occupiedSlots, plan};
})();
if (typeof module !== 'undefined') module.exports = ParkingDecks;
