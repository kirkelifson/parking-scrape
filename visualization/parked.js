/* Representative parking stalls, not a record of individual vehicles. */
'use strict';
const ParkingDecks = (() => {
  const {CAR, DRIVEWAY, garageWalls, garagePortal, separation} = typeof module !== 'undefined' ? require('./traffic.js') : ParkingTraffic;
  const {polygonOverlapArea} = typeof module !== 'undefined' ? require('./map-layout.js') : ParkingMapLayout;
  const palette = [0xbac8bc, 0xc0886c, 0x778ca5, 0xf4dfb4, 0x8bb2a5, 0xac9bb4, 0x9ba39e];

  function hashKey(key) {
    let seed = 2166136261;
    for (const c of key) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
    return seed >>> 0;
  }

  function paintFor(tripKey) {
    return palette[hashKey(tripKey) % palette.length];
  }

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

  // Use the wall as the common local frame for facade geometry, lamps, parking and stripes.
  function wallPoint({a,dx,dz,nx,nz}, along, inset = 0) {
    return [a[0] + dx*along - nx*inset, a[1] + dz*along - nz*inset];
  }

  function plan(id, garage) {
    let seed = hashKey(id);
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const {polygon, decks:levels, h} = garage, walls = garageWalls(polygon), portal = garagePortal(garage);
    const step = (h-.34)/(levels-1), floor = level => .34 + level*step;
    const slots = [], stallDepth=5.8, stallWidth=3.25;
    const bounds = (wall, along, inset, w, d) => [[-1,-1],[1,-1],[1,1],[-1,1]]
      .map(([a,b])=>wallPoint(wall,along+a*w/2,inset+b*d/2));
    const fits = (foot, area) => polygonOverlapArea(polygon,foot) >= area-.002;
    const isEntry = (side, along, clearance) => {
      if (!portal) return false;
      const [x,z] = wallPoint(walls[side],along);
      return Math.hypot(x-portal.point[0],z-portal.point[1]) < clearance;
    };
    const cores = [];
    const count = id==='C' || id==='H' ? 3 : 2;
    for (const wall of [...walls].sort((a,b)=>b.length-a.length)) {
      if (cores.length >= count || wall.length<22) break;
      for (const along of [9,wall.length-9,wall.length*.5]) {
        if (cores.length >= count) break;
        const [x,z] = wallPoint(wall,along,4.35), w = 6.7, d = 7.5;
        const foot = bounds(wall,along,4.35,w+.35,d+.35);
        if (!fits(foot,(w+.35)*(d+.35)) || isEntry(walls.indexOf(wall),along,12) ||
            cores.some(c=>Math.hypot(x-c.x,z-c.z)<(count===3 ? 27 : 43))) continue;
        cores.push({x,z,w,d,yaw:-Math.atan2(wall.dz,wall.dx),bounds:foot});
      }
    }
    const rows = [];
    for (const [side,wall] of walls.entries()) {
      if (wall.length<15) continue;
      const inset = stallDepth/2+1.15, yaw = Math.atan2(wall.nx,wall.nz);
      const count = Math.min(18,1+Math.floor((wall.length-15)/stallWidth));
      for (let j=0; j<count; j++) {
        const along = wall.length/2 + (j-(count-1)/2)*stallWidth;
        const foot = bounds(wall,along,inset,stallWidth,stallDepth);
        if (!fits(foot,stallWidth*stallDepth) || cores.some(c=>polygonOverlapArea(c.bounds,foot)>.001)) continue;
        const [x,z] = wallPoint(wall,along,inset);
        const pose = {x,z,dx:wall.nx,dz:wall.nz};
        if (rows.some(r=>separation(r.pose,pose,.15)<0)) continue;
        rows.push({x,z,pose,side,along,inset,yaw,groundClear:!isEntry(side,along,DRIVEWAY.width*.85),roofRow:false});
      }
    }
    // Add schematic back-to-back rows on the open roof, leaving a driving aisle on each side.
    const axis = walls.reduce((longest,w) => w.length>longest.length ? w : longest);
    const side = walls.indexOf(axis), depth = axis.edge - Math.min(...polygon.map(([x,z])=>x*axis.nx+z*axis.nz));
    for (const split of depth>73 ? [.32,.68] : [.5]) for (const sign of [-1,1]) {
      const inset = depth*split + sign*stallDepth/2, yaw = Math.atan2(axis.nx*sign,axis.nz*sign);
      const count = Math.min(22,1+Math.floor((axis.length-19)/stallWidth));
      for (let j=0; j<count; j++) {
        const along = axis.length/2+(j-(count-1)/2)*stallWidth;
        const foot = bounds(axis,along,inset,stallWidth,stallDepth);
        if (!fits(foot,stallWidth*stallDepth) || cores.some(c=>polygonOverlapArea(c.bounds,foot)>.001)) continue;
        const [x,z] = wallPoint(axis,along,inset), pose = {x,z,dx:axis.nx*sign,dz:axis.nz*sign};
        if (!rows.some(r=>separation(r.pose,pose,.15)<0)) rows.push({x,z,pose,side,along,inset,yaw,roofRow:true});
      }
    }
    for (let level=0; level<levels; level++) for (const {x,z,side,along,inset,yaw,groundClear,roofRow} of rows) {
      if ((!level && !groundClear) || (roofRow && level!==levels-1)) continue;
      slots.push({x,z,y:floor(level),...CAR,side,along,inset,level,yaw,roofRow,color:palette[Math.floor(random()*palette.length)]});
    }
    for (let i = slots.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [slots[i], slots[j]] = [slots[j], slots[i]];
    }
    return {slots, levels, step, floor, walls, cores, stallDepth, stallWidth, isEntry};
  }

  return {occupancyStatus, occupiedSlots, plan, wallPoint, paintFor};
})();
if (typeof module !== 'undefined') module.exports = ParkingDecks;
