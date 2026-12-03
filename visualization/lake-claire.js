/* Seekable, illustrative kayakers on Lake Claire during class-day daylight. */
'use strict';
const ParkingLakeClaire = (() => {
  const {termAt} = typeof module !== 'undefined' ? require('./school-calendar.js') : ParkingSchoolCalendar;
  const TAU = Math.PI * 2, DAY = 86400, HOUR = 3600;
  const OUT = 8 * HOUR, IN = 19.5 * HOUR, RAMP = 1.4 * HOUR;
  // Same daylight edges the class-day walks use, tightened to paddle hours.
  const clamp = t => Math.max(0, Math.min(1, t));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = t => { t = clamp(t); return t * t * (3 - 2 * t); };
  const inside = (outline, [x, z]) => {
    let hit = false;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
      const [a, b] = outline[i], [c, d] = outline[j];
      if ((b > z) !== (d > z) && x < a + (c - a) * (z - b) / (d - b)) hit = !hit;
    }
    return hit;
  };
  const shoreDistance = (outline, [x, z]) => {
    let best = Infinity;
    for (let i = 0; i < outline.length; i++) {
      const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
      const dx = bx - ax, dz = bz - az;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1));
      best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
    }
    return best;
  };

  function create(polygon) {
    if (!polygon || polygon.length < 3) return {at: () => []};
    const xs = polygon.map(p => p[0]), zs = polygon.map(p => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    // One lazy lap of the open water: ray the mapped shoreline from the middle,
    // then soften the reach so kayakers never scout an inlet or hug the reeds.
    const SAMPLES = 144;
    let radii = [];
    for (let k = 0; k < SAMPLES; k++) {
      const a = k / SAMPLES * TAU, dx = Math.cos(a), dz = Math.sin(a);
      let t = 0;
      while (t < 2000 && inside(polygon, [cx + dx * t, cz + dz * t])) t += 2;
      radii.push(.52 * t);
    }
    for (let pass = 0; pass < 4 && radii.length; pass++) {
      const soft = radii.map((r, k) => (r * 2 + radii[(k + 1) % SAMPLES] + radii[(k - 1 + SAMPLES) % SAMPLES]) / 4);
      radii = soft;
    }
    // Spot-check every anchorage; keep pulling it toward the middle until the
    // hull clears the mapped shore with room for the paddle.
    const berth = (k, lane) => {
      const a = (k % SAMPLES) / SAMPLES * TAU;
      const r = radii[k % SAMPLES] * lane;
      let [x, z] = [cx + Math.cos(a) * r, cz + Math.sin(a) * r];
      for (let s = 1; s < 10 && shoreDistance(polygon, [x, z]) < 11; s++) {
        x = cx + (x - cx) * .82; z = cz + (z - cz) * .82;
      }
      return [x, z];
    };
    // Lanes circulate the same way so nobody crosses bows; two circuits with
    // staggered phases. Pure clock arithmetic stays seekable in the replay.
    const fleet = [
      {lane: 1.14, phase: .02, spin: TAU / 640},
      {lane: 1.0, phase: .47, spin: TAU / 700},
      {lane: 1.14, phase: .58, spin: TAU / 640},
      {lane: 1.0, phase: .77, spin: TAU / 700},
      {lane: 1.14, phase: .91, spin: TAU / 640},
    ];
    function at(clock) {
      if (!Number.isFinite(clock)) return [];
      const local = ((clock % DAY) + DAY) % DAY;
      const paddling = smooth((local - OUT) / RAMP) * smooth((IN - local) / RAMP);
      if (paddling <= .02 || !termAt(clock)) return [];
      return fleet.map(({lane, phase, spin}) => {
        const angle = (phase + clock * spin / TAU) % 1 * SAMPLES;
        const k = Math.floor(angle) % SAMPLES, f = angle - Math.floor(angle);
        const ahead = ((k + 1) % SAMPLES + SAMPLES) % SAMPLES;
        const [x0, z0] = berth(k, lane), [bx, bz] = berth(ahead, lane);
        const t = smooth(f);
        if (!Number.isFinite(x0) || !Number.isFinite(z0)) return null;
        const x = mix(x0, bx, t), z = mix(z0, bz, t);
        const yaw = Math.atan2(bx - x0, bz - z0);
        return {x, z, yaw, drift: Math.sin(clock / 2.6 + phase * 9) * .11};
      });
    }
    return {at, bounds: {x: cx, z: cz}};
  }

  const OUTFITS = [0xb96663, 0x65a4b1, 0x9682a7, 0xe6be54, 0x769671];
  const HULLS = [0xc2553f, 0xd8863b, 0x4b7f8c, 0x8a5a33, 0x51623d];
  function build(THREE, makeBatch, polygon) {
    const model = create(polygon);
    const group = new THREE.Group();
    group.name = 'Lake Claire kayakers';
    const fleet = Array.from({length: 5}, (_, i) => {
      const art = makeBatch(), {box} = art, g = new THREE.Group();
      const hull = HULLS[i % HULLS.length];
      box(0, .10, 0, .62, .22, 2.4, hull);
      box(0, .17, -.86, .44, .10, .62, hull);            // stern
      box(0, .17, 1.02, .16, .13, .70, hull);            // bow taper
      box(0, .24, 0, .56, .05, 1.0, 0x2b3330);           // cockpit deck
      box(0, .88, .12, .52, .66, .42, OUTFITS[i % OUTFITS.length]); // paddler lean
      box(0, 1.34, .02, .46, .44, .40, i % 2 ? 0xba8967 : 0x895e44);
      box(0, 1.66, .02, .5, .18, .46, i % 2 ? 0x2e3b45 : 0x584a3c); // cap
      const paddle = makeBatch();
      paddle.box(-.62, .12, 0, .5, .06, .09, 0xd8c98d);
      paddle.box(.62, .12, 0, .5, .06, .09, 0xd8c98d);
      paddle.box(0, .12, 0, 1.74, .05, .05, 0x7a6a4f);   // loom
      const blades = paddle.mesh();
      blades.position.set(0, .98, .12);
      g.add(art.mesh(), blades);
      group.add(g);
      return {g, blades};
    });
    let prior;
    function update(clock, glow = 1) {
      const kayaks = Number.isFinite(clock) ? model.at(clock) : [];
      if (clock === prior && !kayaks.length) return;
      prior = clock;
      for (const [i, boat] of fleet.entries()) {
        const p = kayaks[i];
        boat.g.visible = Boolean(p);
        if (!p) continue;
        boat.g.position.set(p.x, .062 + p.drift * .12, p.z);
        boat.g.rotation.y = p.yaw;
        boat.g.rotation.z = Math.sin(clock / 1.5 + i * 2.1) * .045;
        boat.blades.rotation.z = Math.sin(clock / .9 + i * 1.7) * .95;
      }
      group.visible = kayaks.length > 0 && glow > 0;
    }
    update(NaN);
    return {group, update, model, bounds: model.bounds};
  }
  return {create, build};
})();

if (typeof module !== 'undefined') module.exports = ParkingLakeClaire;
