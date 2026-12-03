/* Match the bounds of schematic buildings to the actual rendered street corridors. */
'use strict';
const ParkingMapLayout = (() => {
  const EPS = 1e-7;
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

  function clipEdge(polygon, axis, limit, sign) {
    return clipPlane(polygon, p => sign * (p[axis] - limit)).map(p =>
      Math.abs(p[axis]-limit)<EPS ? (axis ? [p[0],limit] : [limit,p[1]]) : p);
  }

  function clipPlane(polygon, distance) {
    const clipped = [];
    for (let i = 0; i < polygon.length; i++) {
      const p = polygon[i], q = polygon[(i+1) % polygon.length];
      const dp = distance(p), dq = distance(q);
      const inP = dp <= 0, inQ = dq <= 0;
      if (inP) clipped.push(p);
      if (inP !== inQ) {
        const t = dp/(dp-dq);
        clipped.push([p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t]);
      }
    }
    return clipped;
  }

  function clipPortal(area, {normal:[nx,nz],edge}) {
    return clipPlane(area, ([x,z]) => edge-x*nx-z*nz);
  }

  function roadArea(a, b, width, extend, size, center = [0, 0]) {
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    if (len < EPS) return [];
    const ux = dx / len, uz = dz / len, side = width / 2, cap = extend / 2;
    const corner = (p, along, cross) => [p[0] + along * ux - cross * uz, p[1] + along * uz + cross * ux];
    let polygon = [corner(a,-cap,side), corner(b,cap,side), corner(b,cap,-side), corner(a,-cap,-side)];
    for (const axis of [0, 1]) for (const sign of [-1, 1]) {
      polygon = clipEdge(polygon, axis, center[axis] + sign * size[axis] / 2, sign);
    }
    return polygon.length >= 3 ? polygon : [];
  }

  function roadBands({width, paint}) {
    const side = paint === 'one-way' ? 1 : paint === 'access' ? 1.4 : 2;
    return {shoulder: {width: width + side, extend: width * .33},
      pavement: {width, extend: width * .27}};
  }

  function bounds(area) {
    return [Math.min(...area.map(p => p[0])), Math.max(...area.map(p => p[0])),
      Math.min(...area.map(p => p[1])), Math.max(...area.map(p => p[1]))];
  }

  function signedArea(points) {
    return points.reduce((sum,[x,z],i) => {
      const [a,b]=points[(i+1)%points.length];
      return sum+x*b-z*a;
    },0)/2;
  }

  function rectangle([x,z,w,d]) {
    return [[x-w/2,z-d/2],[x+w/2,z-d/2],[x+w/2,z+d/2],[x-w/2,z+d/2]];
  }

  // Subject may be concave; the clip polygon (a road band or a box) is convex.
  // Edges that link disconnected clipped fragments cancel out in the signed area.
  function polygonOverlapArea(subject, clip) {
    if (clip.length < 3) return 0;
    const direction = Math.sign(signedArea(clip));
    if (!direction) return 0;
    let polygon=subject;
    for (const [i,[x,z]] of clip.entries()) {
      const [a,b]=clip[(i+1)%clip.length];
      const distance = ([p,q]) => direction*((a-x)*(q-z)-(b-z)*(p-x));
      const out=[];
      for (let j=0; j<polygon.length; j++) {
        const p=polygon[j], q=polygon[(j+1)%polygon.length];
        const dp=distance(p), dq=distance(q);
        if (dp>=0) out.push(p);
        if ((dp>=0)!==(dq>=0)) {
          const t=dp/(dp-dq);
          out.push([p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])]);
        }
      }
      if(out.length<3) return 0;
      polygon=out;
    }
    return Math.abs(signedArea(polygon));
  }

  function buildingOverlapArea({polygon,holes=[]}, convex) {
    const outer = polygonOverlapArea(polygon,convex);
    return outer > EPS ? Math.max(0,outer-holes.reduce((sum,hole)=>sum+polygonOverlapArea(hole,convex),0)) : outer;
  }

  function trimWing(polygon, distance) {
    const out = [];
    let cuts = 0;
    for (let i=0; i<polygon.length; i++) {
      const p=polygon[i], q=polygon[(i+1)%polygon.length], dp=distance(p), dq=distance(q);
      if (dp>0) out.push(p);
      if ((dp>0)!==(dq>0)) {
        const t=dp/(dp-dq);
        out.push([p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])]);
        cuts++;
      }
    }
    // A single cut keeps a simple ring with no artificial seams across setbacks.
    return cuts <= 2 ? out : [];
  }

  function fitOutline(plan, obstacles) {
    const {polygon,holes=[]}=plan, ext=bounds(polygon);
    const sourceArea=Math.abs(signedArea(polygon));
    let choices=[{polygon, area:sourceArea}];
    for (const {area,ext:[l,r,t,b],direction} of obstacles) {
      if (l>=ext[1] || r<=ext[0] || t>=ext[3] || b<=ext[2]) continue;
      choices=choices.flatMap(current=> {
        if (buildingOverlapArea({polygon:current.polygon,holes},area)<EPS) return [current];
        return area.flatMap(([x,z],i)=> {
          const [a,b]=area[(i+1)%area.length], dx=a-x, dz=b-z, length=Math.hypot(dx,dz);
          if (length<EPS) return [];
          const distance=([p,q])=>direction*(dz*(p-x)-dx*(q-z))/length-.10;
          if (holes.some(hole=>hole.some(p=>distance(p)<=0))) return [];
          const trimmed=trimWing(current.polygon,distance), size=Math.abs(signedArea(trimmed));
          return size>=sourceArea*.55 ? [{polygon:trimmed,area:size}] : [];
        });
      }).sort((a,b)=>b.area-a.area).slice(0,6);
      if (!choices.length) return null;
    }
    return choices[0].polygon;
  }

  function interiorsOverlap([x,z,w,d], area) {
    if (area.length < 3) return false;
    const [left,right,top,bottom] = bounds(area);
    if (x+w/2 <= left+EPS || x-w/2 >= right-EPS || z+d/2 <= top+EPS || z-d/2 >= bottom-EPS) return false;
    // Separating axes: the remaining axes (beyond X/Z) are the road polygon's edge normals.
    return area.every((a, i) => {
      const b = area[(i+1) % area.length], nx = a[1]-b[1], nz = b[0]-a[0];
      if (Math.hypot(nx,nz) < EPS) return true;
      const dot = x*nx+z*nz, reach = Math.abs(nx)*w/2+Math.abs(nz)*d/2;
      const projections = area.map(([px,pz]) => px*nx+pz*nz);
      return dot+reach > Math.min(...projections)+EPS && dot-reach < Math.max(...projections)-EPS;
    });
  }

  function fit([x,z,w,d,h], corridors, unit, footprints=[]) {
    const margin = unit * .12;
    const blocked = ([cx,cz,cw,cd], areas) => areas.some(area => interiorsOverlap([cx,cz,cw+margin*2,cd+margin*2], area));
    const candidates = corridors.filter(area => blocked([x,z,w,d], [area]));
    const mapped = footprints.filter(p => polygonOverlapArea(p,rectangle([x,z,w,d]))>EPS);
    if (!candidates.length && !mapped.length) return [x,z,w,d,h];
    const n = 16, dx = w/n, dz = d/n, left = x-w/2, top = z-d/2;
    const clear = Array.from({length: n}, (_, row) => Array.from({length: n}, (_, col) => {
      const cell=[left+(col+.5)*dx,top+(row+.5)*dz,dx,dz];
      return !blocked(cell,candidates) && !mapped.some(p=>polygonOverlapArea(p,rectangle(cell))>EPS);
    }));
    let best = null, score = 0;
    for (let row = 0; row < n; row++) {
      const columns = Array(n).fill(true);
      for (let end = row; end < n; end++) {
        let from = 0;
        for (let col = 0; col <= n; col++) {
          columns[col] &&= Boolean(clear[end][col]);
          if (columns[col]) continue;
          const rw = (col-from)*dx, rd = (end-row+1)*dz;
          const cx = left+(from+col)*dx/2, cz = top+(row+end+1)*dz/2;
          const value = rw*rd - Math.hypot(cx-x,cz-z)*.01;
          if (rw > unit*.18 && rd > unit*.18 && value > score) { best = [cx,cz,rw,rd,h]; score = value; }
          from = col+1;
        }
      }
    }
    return best;
  }

  function attachDoor(access, old, fitted) {
    const [x,z,w,d] = fitted, oldDoor = access.at(-1);
    const xEdge = Math.abs(Math.abs(oldDoor[0]-old.x)-old.w/2);
    const zEdge = Math.abs(Math.abs(oldDoor[1]-old.z)-old.d/2);
    const newDoor = xEdge < zEdge
      ? [x+(oldDoor[0]<old.x ? -1 : 1)*w/2, clamp(oldDoor[1],z-d*.44,z+d*.44)]
      : [clamp(oldDoor[0],x-w*.44,x+w*.44), z+(oldDoor[1]<old.z ? -1 : 1)*d/2];
    if (Math.hypot(newDoor[0]-oldDoor[0], newDoor[1]-oldDoor[1]) < EPS) return access;
    // Retain the street connection; replace the last point with the new facade.
    return [...access.slice(0,-1), newDoor];
  }

  function fitTower(tower, corridors, unit) {
    const foundation = tower.diameter * .58, safety = foundation + unit * .18;
    const clear = (x,z) => !corridors.some(area => interiorsOverlap([x,z,safety,safety], area));
    if (clear(tower.x,tower.z)) return {...tower, foundation};
    // Keep the landmark recognizably at the mapped site, but off the stylized, wider pavement.
    for (let r = .5; r < tower.diameter; r += .5) for (let sector = 0; sector < 24; sector++) {
      const angle = sector * Math.PI / 12, x = tower.x+r*Math.cos(angle), z = tower.z+r*Math.sin(angle);
      if (clear(x,z)) return {...tower, x,z,foundation};
    }
    return {...tower, foundation};
  }

  function layoutCampus(source, traffic, unit) {
    const corridors = [];
    const add = (path, style, kind, portal, section = source) => {
      const {width,extend} = roadBands(style).shoulder;
      for (let i = 1; i < path.length; i++) {
        let area = roadArea(path[i-1], path[i], width, extend, section.size, section.center);
        if (portal && i === path.length - 1) area = clipPortal(area, portal);
        if (area.length >= 3) corridors.push({area, kind});
      }
    };
    for (const [i, path] of traffic.streetPaths(source).entries()) add(path, traffic.roadStyle(source,i), 'street');
    const roads = corridors.map(c => c.area);
    for (const district of source.outerStreets ?? []) for (const [i, path] of district.roads.entries()) {
      add(path, traffic.roadStyle(district,i), 'street', null, district);
    }
    const obstaclesFor = areas => areas.map(area=>({area, ext:bounds(area), direction:Math.sign(signedArea(area))}));
    const streetObstacles = obstaclesFor(roads);
    const garages = Object.fromEntries(Object.entries(source.garages).map(([id, g]) => {
      if (g.polygon) {
        let polygon = g.polygon;
        if (g.driveSetback) {
          const {normal:[nx,nz], edge} = traffic.garagePortal(g);
          polygon = clipPlane(polygon, ([x,z]) => x*nx + z*nz - edge + g.driveSetback);
        }
        polygon = fitOutline({polygon}, streetObstacles) ?? polygon;
        const [l,r,t,b] = bounds(polygon);
        const garage = {...g, polygon, x:(l+r)/2, z:(t+b)/2, w:r-l, d:b-t};
        const portal = traffic.garagePortal(garage);
        if (portal) garage.access = [...g.access.slice(0,-1), portal.point];
        return [id,garage];
      }
      const original = [g.x,g.z,g.w,g.d,g.h];
      const fitted = fit(original, roads, unit) || original;
      const [x,z,w,d] = fitted;
      return [id, {...g, x,z,w,d, access: g.access?.length ? attachDoor(g.access, g, fitted) : g.access}];
    }));
    const campus = {...source, garages};
    const routes = traffic.buildRoutes(campus);
    for (const g of Object.values(garages)) if (g.access) add(g.access, traffic.DRIVEWAY, 'approach', traffic.garagePortal(g));
    const turnPockets = traffic.turnPockets(campus, routes);
    for (const pocket of turnPockets) add(pocket.points,{width:pocket.width,paint:'access'}, 'pocket', pocket.portal);
    const setbacks = corridors.map(c => c.area);
    const height = {arena:25,union:15,library:17,millican:13,alumni:9,recreation:14};
    campus.landmarks = {};
    const matched = [];
    const footprints = [];
    for (const [id, outline] of Object.entries(source.detail?.footprints ?? {})) {
      if (id==='stadium') { footprints.push(outline); continue; }
      // Set back one short east-side library projection from the wider replay service lane.
      const polygon = id==='library' ? outline.map(([x,z])=>x>-34 && z>224 && z<241 ? [x-4,z] : [x,z]) : outline;
      footprints.push(polygon);
      matched.push(source.detail.landmarks[id]);
      campus.landmarks[id]={polygon,height:height[id]};
    }
    const sameBounds = (a,b) => a.slice(0,4).every((v,i)=>Math.abs(v-b[i])<.25);
    const original = (source.buildings ?? []).filter(b => !matched.some(outline=>sameBounds(outline,b)));
    // Leave the existing Greek Park house meshes and their doorway connections to that model.
    const houses=(source.greekRow ?? []).map(({x,z})=>original.find(b=>Math.hypot(b[0]-x,b[1]-z)<9 && b[2]>22 && b[3]>16)).filter(Boolean);
    const fittedHouses=new Map(houses.map(b=>[b,fit(b,setbacks,unit,footprints)]));
    const garageFootprints = Object.values(garages).map(g=>g.polygon ?? rectangle([g.x,g.z,g.w,g.d]));
    const obstacles=obstaclesFor([...setbacks,...garageFootprints,
      ...[...fittedHouses.values()].filter(Boolean).map(rectangle)]);
    const replaced=new Set();
    campus.contextBuildings=(source.eola?.buildings ?? source.detail?.buildings ?? []).flatMap(mapped=>{
      const legacy=original.find(b=>sameBounds(b,mapped.bounds));
      if (fittedHouses.has(legacy)) return [];
      const polygon=fitOutline(mapped,obstacles);
      if (!polygon) return [];
      if (legacy) replaced.add(legacy);
      const residential=['apartments','residential','dormitory'].includes(mapped.kind);
      const parts=mapped.parts?.flatMap(part=>{
        const polygon=fitOutline(part,obstacles);
        return polygon ? [{...part,polygon}] : [];
      });
      return [{...mapped, polygon, ...(parts ? {parts} : {}), height: mapped.height ?? legacy?.[4] ?? (residential ? 9 : 6)}];
    });
    const reserved=[...footprints,...garageFootprints,...campus.contextBuildings.map(p=>p.polygon)];
    campus.buildings=original.filter(b=>!replaced.has(b)).map(b=>fittedHouses.has(b) ? fittedHouses.get(b) : fit(b,setbacks,unit,reserved)).filter(Boolean);
    if (source.waterTower) campus.waterTower = fitTower(source.waterTower, setbacks, unit);
    return {campus, routes, turnPockets, corridors};
  }

  return {roadArea, roadBands, clipEdge, clipPortal, interiorsOverlap, polygonOverlapArea, buildingOverlapArea, signedArea, layoutCampus};
})();
if (typeof module !== 'undefined') module.exports = ParkingMapLayout;
