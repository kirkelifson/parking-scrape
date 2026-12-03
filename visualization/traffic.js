/* Schematic replay routes over the mapped street centerlines. */
'use strict';
const ParkingTraffic = (() => {
  const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = t => Math.max(0, Math.min(1, t));
  const wrap = t => t - Math.floor(t);
  function seededFraction(slot, salt) {
    let x = Math.imul(slot, 0x9e3779b1) ^ salt;
    x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
    x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
    return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
  }
  const drivePhase = (time, phase, slot = 900) => wrap(((time / slot) % 3 + phase) / 3);
  const LANE_WIDTH = 4.5;
  const MAIN_TRAFFIC_HISTORY_SLOTS = 36;
  const CAR = Object.freeze({width: 2.6, length: 5.2, height: 1.8});
  const DRIVEWAY = Object.freeze({width: LANE_WIDTH * 2, lanes: 2, paint: 'access'});
  const isMainCampus = campus => Boolean(campus.stadium);
  const knownSample = ([occupied, capacity] = []) => Number.isFinite(occupied) &&
    Number.isFinite(capacity) && capacity > 0 && occupied >= 0 && occupied <= capacity;
  // Matched to the OSM centerlines in MAP-SOURCES.md. Fixed lane counts are
  // schematic where temporary turn pockets widen a carriageway at a junction.
  const mainOneWays = new Map([
    [0,3], [1,3], [2,3], [3,3], [4,2], [5,2], [14,2], [18,2], [19,2],
    [27,2], [30,2], [33,2], [34,2], [36,3], [37,3], [38,2],
    [43,1], [45,1], [47,2], [51,1], [52,1], [53,2], [54,1], [55,1], [56,1], [61,1], [78,1],
  ]);
  // Original segment indices (inclusive) where only part of a polyline is one-way.
  const mainPartialWays = new Map([[15,[1,8,-1]], [16,[1,26,1]], [22,[0,1,-1]],
    [35,[0,5,1]], [68,[1,7,1]]]);
  const andromedaLoop = new Set([16,38]);
  const geminiNorthWest = new Set([8,9,25,26,42,44]);
  const geminiSouthEast = new Set([10,11,13,17,20]);
  const geminiLoop = new Set([...geminiNorthWest,...geminiSouthEast]);
  const distanceOn = (route, roads) => route.segments.reduce((meters, segment) =>
    meters + (roads.has(segment.roadIndex) ? segment.len : 0), 0);

  function roadMeta(campus, roadIndex) {
    const stored = campus.roadMeta?.[roadIndex];
    return stored ?? (isMainCampus(campus) && mainOneWays.has(roadIndex)
      ? {oneway:1, lanes:mainOneWays.get(roadIndex)} : undefined);
  }

  function roadStyle(campus, roadIndex) {
    const meta = roadMeta(campus, roadIndex);
    if (meta?.width) {
      const {width, lanes, oneway} = meta;
      const paint = oneway ? 'one-way' : lanes === 1 || meta.access ? 'access' : 'two-way';
      return {width, lanes, paint};
    }
    if (meta?.oneway) return {width: LANE_WIDTH * meta.lanes, lanes: meta.lanes, paint: 'one-way'};
    if (meta?.access) return {width: LANE_WIDTH, lanes: 1, paint: 'access'};
    return {width: LANE_WIDTH * 2, lanes: 2, paint: 'two-way'};
  }

  function streetPaths(campus) {
    const roads = campus.roads || [];
    // Downtown uses the actual clipped OSM ways, not inferred board approaches.
    if (campus.mappedStreets) return roads;
    const points = roads.flat();
    const limits = [0, 1].map(i => [Math.min(...points.map(p => p[i])), Math.max(...points.map(p => p[i]))]);
    const half = campus.size.map(n => n / 2);
    // The main-campus board was widened for the stadium after these polylines
    // were clipped. Carry their outermost endpoints to the new board rim.
    function portal(p, adjacent, roadIndex) {
      if (!adjacent || p.some((v, i) => Math.abs(Math.abs(v) - half[i]) < 1)) return null;
      for (let axis = 0; axis < 2; axis++) {
        const sign = Math.sign(p[axis]), side = sign < 0 ? 0 : 1;
        const run = half[axis] - Math.abs(p[axis]);
        if (run <= 0 || run > 70 || Math.abs(p[axis] - limits[axis][side]) > .05) continue;
        const other = 1 - axis, extension = [...p];
        const slope = (p[other] - adjacent[other]) / Math.max(Math.abs(p[axis] - adjacent[axis]), 1);
        extension[axis] = sign * half[axis];
        extension[other] = Math.max(-half[other], Math.min(half[other], p[other] + (2 * clamp(slope / 1.3 + .5) - 1) * run * .65));
        return extension;
      }
      // Continue short, outward-facing through streets to the rim, not access stubs
      // or endpoints already connected to another street in the interior.
      if (roadMeta(campus, roadIndex)?.access) return null;
      const heading = p.map((v, i) => v - adjacent[i]), length = Math.hypot(...heading);
      const candidates = heading.map((step, axis) => {
        if (Math.abs(step) < length * .62 || !step) return null;
        const edge = Math.sign(step) * half[axis], delta = (edge - p[axis]) / step;
        return delta > 0 && delta * length <= 44 ? {axis, edge, delta} : null;
      }).filter(Boolean).sort((a,b) => a.delta - b.delta);
      if (!candidates.length) return null;
      const connected = roads.some((line,index) => index !== roadIndex && line.slice(1).some((b,i) => {
        const a = line[i], dx = b[0]-a[0], dz = b[1]-a[1], len2 = dx*dx+dz*dz;
        if (!len2) return false;
        const t = clamp(((p[0]-a[0])*dx+(p[1]-a[1])*dz)/len2);
        return Math.hypot(p[0]-a[0]-dx*t,p[1]-a[1]-dz*t) <= 1.8;
      }));
      if (connected) return null;
      const {axis, edge, delta} = candidates[0], other = 1-axis;
      const extension = p.map((v,i) => v+heading[i]*delta);
      extension[axis] = edge;
      return Math.abs(extension[other]) <= half[other] ? extension : null;
    }
    return roads.map((road,index) => {
      if (road.length < 2) return road;
      const start = portal(road[0], road[1], index), end = portal(road.at(-1), road.at(-2), index);
      return [...(start ? [start] : []), ...road, ...(end ? [end] : [])];
    });
  }

  // OSM highway=traffic_signals, not the separately controlled Greek/arena pedestrian crossings.
  // [OSM node ID, street index, projected node, phase group, direction, setback in meters].
  // Direction-tagged Alafaya signals are on the outer approaches. Elsewhere,
  // move upstream from the intersection node to place a schematic stop line.
  const signalSites = [
    ['alafaya-corporate', [
      ['8554618291',0,[-675.3,-521],0,1,0], ['8554618289',1,[-691.7,-566.6],0,1,0],
      ['8554618290',4,[-707.4,-533.4],1,1,0], ['8554618288',8,[-660,-549.5],1,1,0],
    ]],
    ['alafaya-centaurus', [
      ['8554618287',0,[-682.6,60.6],0,1,0], ['8554618285',1,[-700.4,20.8],0,1,0],
      ['8554618284',34,[-667.4,34.5],1,1,0],
    ]],
    ['alafaya-strategy', [
      ['8554618280',0,[-686.7,272.3],0,1,0], ['8554618279',1,[-704.5,233.2],0,1,0],
      ['8554618278',67,[-718.8,252.6],1,-1,0],
    ]],
    ['alafaya-university', [
      ['8554618276',0,[-689.8,577.6],0,1,0], ['8554618274',1,[-709.6,522],0,1,0],
      ['8554618277',3,[-732.1,558.2],1,1,0], ['8554618275',37,[-671.7,535.6],1,1,0],
    ]],
    ['gemini-university', [
      ['552001471',26,[-516.8,442.6],0,1,11], ['552001494',20,[-507.1,432.0],0,1,11],
      ['552001471',36,[-516.8,442.6],1,1,11],
    ]],
    ['gemini-centaurus', [
      ['583618198',42,[-502.9,46.6],0,1,10], ['583614085',25,[-491.4,36.2],0,1,10],
      ['583614274',33,[-491.1,46.4],1,1,10], ['583614085',34,[-491.4,36.2],1,1,10],
    ]],
    ['gemini-central-florida', [
      ['583621699',10,[-269.9,603.8],0,1,11], ['583611086',20,[-281.1,583.7],0,1,11],
      ['583610967',30,[-263.9,593.6],1,1,13],
    ]],
    ['gemini-libra', [
      ['583621959',10,[331.1,525.8],0,1,11], ['583622764',13,[325.8,513.8],0,1,11],
      ['583622764',15,[325.8,513.8],1,1,10], ['583621959',15,[331.1,525.8],1,-1,12],
    ]],
    ['gemini-ken-dixon', [
      ['583624953',11,[426.8,-264.9],0,1,11], ['583625237',9,[419.2,-252.3],0,1,11],
      ['583624953',14,[426.8,-264.9],1,1,12],
    ]],
  ];
  const SIGNAL_HALF = 1050, SIGNAL_GREEN = 840, SIGNAL_AMBER = 130;
  function signalPhase({offset,group}, clock) {
    const cycle = 2*SIGNAL_HALF, elapsed = ((clock+offset-group*SIGNAL_HALF)%cycle+cycle)%cycle;
    return elapsed < SIGNAL_GREEN ? 'green' : elapsed < SIGNAL_GREEN+SIGNAL_AMBER ? 'amber' : 'red';
  }

  function pedestrianWindow({offset}, previous, clock) {
    const elapsed=((clock+offset)%SIGNAL_HALF+SIGNAL_HALF)%SIGNAL_HALF;
    // Both road groups are red after amber. Include an all-red interval
    // sampled over between display frames before latching the walk phase.
    return elapsed>=SIGNAL_GREEN+SIGNAL_AMBER || previous<clock-elapsed;
  }

  function signalApproaches(campus, routes) {
    if (routes?.signals) return routes.signals;
    if (!isMainCampus(campus)) return [];
    return mapSignalApproaches(campus,streetPaths(campus));
  }

  function mapSignalApproaches(campus, streets) {
    return signalSites.flatMap(([site, specs], index) => specs.flatMap(([osm,roadIndex,point,group,direction,setback]) => {
      const road = streets[roadIndex], style = roadStyle(campus,roadIndex);
      const center = path(direction===1 ? road : [...road].reverse());
      let closest, minGap = 2;
      for (const {a,dx,dz,len,start} of center.segments) {
        const along = clamp(((point[0]-a[0])*dx+(point[1]-a[1])*dz)/len)*len;
        const gap = Math.hypot(a[0]+dx*along-point[0],a[1]+dz*along-point[1]);
        if (gap < minGap) { minGap=gap; closest=start+along; }
      }
      if (!(closest > setback)) return [];
      const s = closest-setback, {dx,dz} = center.segments[segmentAt(center,s)];
      const [px,pz] = pointAt(center,s), width = style.paint==='one-way' ? style.width : LANE_WIDTH;
      const shift = style.paint==='two-way' ? width/2 : 0;
      return [{id:`${site}:${roadIndex}:${direction}`, site, osm, roadIndex, group, offset:index*293,
        x:px-dz*shift,z:pz+dx*shift,dx,dz,width}];
    }));
  }

  function path(points, roads = [], campus = {}) {
    let total = 0;
    const segments = [];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], len = distance(a, b);
      if (len < .001) continue;
      const dx = (b[0] - a[0]) / len, dz = (b[1] - a[1]) / len;
      const roadIndex = roads[i - 1];
      const style = roadIndex === -1 ? DRIVEWAY : roadStyle(campus, roadIndex);
      const lane = campus.mappedStreets && roadIndex >= 0
        ? (style.width - style.width / style.lanes) / 2
        : style.lanes % 2 === 0 ? LANE_WIDTH / 2 : 0;
      segments.push({a, b, len, start: total, dx, dz, roadIndex,
        lane, oneWayLanes:style.paint==='one-way' ? style.lanes : 0});
      total += len;
    }
    const turns = [];
    if (isMainCampus(campus)) for (let i=1; i<segments.length; i++) {
      const a = segments[i-1], b = segments[i];
      if (a.oneWayLanes<2 || a.roadIndex===b.roadIndex || !(b.roadIndex>=0) || a.len<18 || b.len<8) continue;
      const cross = a.dx*b.dz-a.dz*b.dx, dot = a.dx*b.dx+a.dz*b.dz;
      if (Math.abs(cross)<.52 || dot<-.72) continue;
      const lane = Math.sign(cross)*(a.oneWayLanes-1)*LANE_WIDTH/2;
      if (a.lane!==lane) turns.push({at:b.start, enter:Math.min(30,a.len), leave:Math.min(12,b.len), lane});
    }
    return {points, segments, total, turns};
  }

  function garageWalls(polygon) {
    const area = polygon.reduce((sum,[x,z],i) => {
      const [a,b] = polygon[(i+1)%polygon.length];
      return sum + x*b - z*a;
    }, 0);
    const winding = Math.sign(area);
    return polygon.flatMap((a,i) => {
      const b = polygon[(i+1)%polygon.length], length = distance(a,b);
      if (length < 1e-6) return [];
      const dx = (b[0]-a[0])/length, dz = (b[1]-a[1])/length;
      const nx = winding*dz, nz = -winding*dx;
      return [{a,b,length,dx,dz,nx,nz,edge:a[0]*nx+a[1]*nz}];
    });
  }

  function garagePortal(g) {
    const door = g.access?.at(-1);
    if (!door) return null;
    if (g.polygon) {
      const before = g.access.at(-2) ?? door;
      const candidates = garageWalls(g.polygon).map(wall => {
        const {a,b,dx,dz,nx,nz,edge,length} = wall;
        const t = clamp(((door[0]-a[0])*dx + (door[1]-a[1])*dz) / length);
        const point = [lerp(a[0],b[0],t),lerp(a[1],b[1],t)];
        return {wall, gap:distance(door,point), facing:(before[0]-point[0])*nx+(before[1]-point[1])*nz,
          point, normal:[nx,nz], edge};
      });
      // At a corner use the wall facing the approach, not a tiny adjacent return.
      candidates.sort((a,b) => Math.abs(a.gap-b.gap) < .15 ? b.facing-a.facing : a.gap-b.gap);
      return candidates[0];
    }
    const axis = Math.abs(Math.abs(door[0] - g.x) - g.w / 2) < Math.abs(Math.abs(door[1] - g.z) - g.d / 2) ? 0 : 1;
    const center = axis ? g.z : g.x, sign = Math.sign(door[axis] - center) || 1;
    return {point:door, normal:axis ? [0,sign] : [sign,0], edge: center * sign + (axis ? g.d : g.w) / 2};
  }

  function buildRoutes(campus, lotEntrances) {
    const mapped = campus.mappedStreets;
    const streets = streetPaths(campus);
    const links = streets.flatMap((road, roadIndex) => {
      const offset = road.indexOf(campus.roads[roadIndex][0]);
      const partial = isMainCampus(campus) && mainPartialWays.get(roadIndex);
      const {oneway, nodeIds, osm, restricted, restrictedBefore = 0} = roadMeta(campus, roadIndex) ?? {};
      if (restricted) return [];
      return road.slice(1).flatMap((b, i) => {
        const index = i-offset;
        if ((restrictedBefore && index < restrictedBefore) || (mapped && (!nodeIds?.[i] || !nodeIds?.[i+1]))) return [];
        return [{a:road[i], b, cuts:[], roadIndex,
          aId:nodeIds?.[i], bId:nodeIds?.[i+1], osm,
          oneway: partial && index >= partial[0] && index <= partial[1] ? partial[2] : oneway}];
      });
    })
      .filter(({a, b}) => distance(a, b) > .001);
    function nearest(point, interiorOnly = false, way = null, roadIndex = null) {
      const [x, z] = point;
      let best;
      for (const edge of links) {
        if (way !== null && edge.osm !== way || roadIndex !== null && edge.roadIndex !== roadIndex) continue;
        const {a, b} = edge, dx = b[0] - a[0], dz = b[1] - a[1];
        const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz));
        if (interiorOnly && (t <= .0001 || t >= .9999 || a === point || b === point)) continue;
        const join = t === 0 ? a : t === 1 ? b : [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
        const gap = distance(point, join);
        if (!best || gap < best.gap) best = {gap, t, point: join, edge};
      }
      return best;
    }
    // A simplified through-road may no longer have an explicit vertex at a spur junction.
    const connectors = [];
    const activeEndpoints = new Set(links.flatMap(({a,b}) => [a,b]));
    if (!mapped) for (const road of streets) {
      for (const endpoint of [road[0], road.at(-1)]) {
        if (!activeEndpoints.has(endpoint)) continue;
        const join = nearest(endpoint, true);
        if (!join || join.gap > 1.8) continue;
        join.edge.cuts.push(join);
        connectors.push({a: endpoint, b: join.point, cuts: []});
      }
    }
    const entrances = lotEntrances ? lotEntrances.flatMap(({id, drive, roadIndex}) => {
      // Use the surveyed frontage, never an adjacent lane across a median or a sidewalk.
      const best=nearest(drive[0], false, null, roadIndex);
      if (!best || best.gap>4.5 || drive.length<2) return [];
      best.edge.cuts.push(best);
      return [{id,access:drive,point:best.point}];
    }) : Object.entries(campus.garages).map(([id, {access, accessNode, accessWay}]) => {
      if (!access || access.length < 2) return {id};
      if (mapped) {
        // Garage entrances are the only authorized off-OSM edges. Attach to a
        // surveyed node or an explicit way at the garage frontage, never any near road.
        if (accessNode) {
          const edge = links.find(e => e.aId === accessNode || e.bId === accessNode);
          const point = edge?.aId === accessNode ? edge?.a : edge?.b;
          return point && distance(point, access[0]) < 1 ? {id, access, point, key:accessNode} : {id};
        }
        const best = accessWay && nearest(access[0], false, accessWay);
        if (!best || best.gap >= 1) return {id};
        const {edge, t, point} = best;
        const key = t === 0 ? edge.aId : t === 1 ? edge.bId : `garage:${id}`;
        if (t > 0 && t < 1) edge.cuts.push({...best, key});
        return {id, access:[point,...access.slice(1)], point, key};
      }
      const best = nearest(access[0]);
      if (best && best.gap < 4) {
        best.edge.cuts.push(best);
        return {id, access, point: best.point};
      }
      return {id, access};
    });
    const nodes = new Map();
    const vertex = (point, key = point.map(v => Math.round(v * 1000)).join(',')) => {
      if (!nodes.has(key)) nodes.set(key, {key, point, out: new Map(), in: new Map(), adjacent: new Set()});
      return nodes.get(key);
    };
    for (const {a, b, aId, bId, cuts, oneway, roadIndex} of [...links, ...connectors]) {
      const points = [{point:a, key:aId}, ...cuts.sort((p, q) => p.t - q.t), {point:b, key:bId}];
      for (let i = 1; i < points.length; i++) {
        const p = vertex(points[i - 1].point, points[i - 1].key), q = vertex(points[i].point, points[i].key);
        if (p === q) continue;
        const length = distance(p.point, q.point);
        p.adjacent.add(q); q.adjacent.add(p);
        const connect = (from, to) => {
          const edge = {length, roadIndex, from, to};
          // A Map keyed only by the next vertex loses parallel OSM ways.
          from.out.set(mapped ? edge : to, edge); to.in.set(mapped ? edge : from, edge);
        };
        if (oneway !== -1) connect(p, q);
        if (oneway !== 1) connect(q, p);
      }
    }
    const [w, d] = campus.size;
    const rimTolerance = mapped ? .001 : 1;
    const gateways = [...nodes.values()].filter(({point, adjacent, in: entering, out: leaving}) => {
      if (adjacent.size !== 1 || !(Math.abs(Math.abs(point[0]) - w / 2) <= rimTolerance ||
        Math.abs(Math.abs(point[1]) - d / 2) <= rimTolerance)) return false;
      // Do not spawn garage trips from a cut in a lot's service alley.
      return !mapped || [...entering.values(), ...leaving.values()].some(({roadIndex}) =>
        roadMeta(campus, roadIndex)?.highway !== 'service');
    });

    function canTurn(incoming, outgoing, via) {
      if (!incoming || !outgoing) return true;
      // Reversing immediately is not a replay route, and cannot bypass a restriction.
      if (incoming.from === outgoing.to) return false;
      const from = campus.roadMeta[incoming.roadIndex], to = campus.roadMeta[outgoing.roadIndex];
      return !(from.turnRestrictions ?? []).some(turn => turn.via === via.key && turn.kind !== 'no_u_turn' &&
        (turn.kind.startsWith('only_') !== turn.to.includes(to.osm)));
    }

    function searchMapped(start, outbound, multiplier) {
      // State includes the edge used at this vertex. A longer arrival from a
      // different approach may be the only one from which the next turn is legal.
      const costs = new Map([[start, 0]]), best = new Map([[start, start]]);
      const stateCosts = new Map([[start, 0]]), previous = new Map(), pending = new Set([start]);
      while (pending.size) {
        let state;
        for (const entry of pending) if (!state || stateCosts.get(entry) < stateCosts.get(state)) state = entry;
        pending.delete(state);
        const via = state === start ? start : outbound ? state.to : state.from;
        for (const edge of via[outbound ? 'out' : 'in'].values()) {
          const prior = state === start ? null : state;
          if (!(outbound ? canTurn(prior, edge, via) : canTurn(edge, prior, via))) continue;
          const cost = stateCosts.get(state) + edge.length * multiplier(edge.roadIndex);
          if (cost >= (stateCosts.get(edge) ?? Infinity)) continue;
          stateCosts.set(edge,cost); previous.set(edge,state); pending.add(edge);
          const next = outbound ? edge.to : edge.from;
          if (cost < (costs.get(next) ?? Infinity)) { costs.set(next,cost); best.set(next,edge); }
        }
      }
      return {costs, parents:{best, previous, outbound, start}};
    }

    function search(start, outbound, multiplier = () => 1) {
      if (mapped) return searchMapped(start, outbound, multiplier);
      const costs = new Map([[start, 0]]), parents = new Map(), pending = new Set([start]);
      while (pending.size) {
        let current;
        for (const node of pending) if (!current || costs.get(node) < costs.get(current)) current = node;
        pending.delete(current);
        for (const [node, {length, roadIndex}] of current[outbound ? 'out' : 'in']) {
          const cost = costs.get(current) + length * multiplier(roadIndex);
          if (cost >= (costs.get(node) ?? Infinity)) continue;
          costs.set(node, cost); parents.set(node, {node:current, roadIndex}); pending.add(node);
        }
      }
      return {costs, parents};
    }
    function trace(node, parents) {
      const points = [node.point], roads = [];
      if (mapped) {
        const {best, previous, outbound, start} = parents;
        for (let edge = best.get(node); edge && edge !== start; edge = previous.get(edge)) {
          points.push((outbound ? edge.from : edge.to).point);
          roads.push(edge.roadIndex);
        }
        return {points, roads};
      }
      for (let link = parents.get(node); link; link = parents.get(link.node)) {
        points.push(link.node.point);
        roads.push(link.roadIndex);
      }
      return {points, roads};
    }
    function attach(node, parents, access, outbound) {
      const {points, roads} = trace(node, parents);
      for (const p of access) {
        if (distance(p, points.at(-1)) < .001) continue;
        points.push(p); roads.push(-1);
      }
      if (outbound) { points.reverse(); roads.reverse(); }
      return path(points,roads,campus);
    }
    if (lotEntrances) return Object.fromEntries(entrances.flatMap(({id, access, point}) => {
      function linked(outbound) {
        const {costs, parents}=search(vertex(point),outbound);
        return gateways.filter(node=>costs.has(node)&&costs.get(node)>0)
          .sort((a,b)=>costs.get(a)-costs.get(b)).slice(0,3)
          .map(node=>({...attach(node,parents,access,outbound),lotAccess:true}));
      }
      const inbound=linked(false), outbound=linked(true);
      return inbound.length&&outbound.length ? [[id,{inbound,outbound}]] : [];
    }));
    const span = Math.min(w, d);
    function findRoutes(id, access, point, key, outbound) {
      if (!access || !point) return [];
      const start = vertex(point, key);
      const {costs, parents} = search(start, outbound);
      let choices = gateways.filter(node => (costs.get(node) || 0) > span * .27);
      if (!choices.length) choices = gateways.filter(node => costs.has(node));
      choices.sort((a, b) => Math.abs(costs.get(a) - span * .60) - Math.abs(costs.get(b) - span * .60));
      const picked = [];
      for (const node of choices) {
        if (picked.some(p => distance(p.point, node.point) < span * .28)) continue;
        picked.push(node);
        if (picked.length === 3) break;
      }
      function assemble(node, links) {
        return {...attach(node,links,access,outbound), portal: garagePortal(campus.garages[id])};
      }

      const routes = picked.map(node => assemble(node, parents));
      if (!routes.length) return routes;
      // Keep the ordinary trips and add a few bounded alternatives using underused streets.
      // Search the same directed graph so detours can't loop, shortcut across lots or go wrong-way.
      const uses = new Map();
      const remember = route => {
        for (const index of new Set(route.segments.map(seg => seg.roadIndex))) {
          if (Number.isInteger(index) && index >= 0) uses.set(index, (uses.get(index) ?? 0) + 1);
        }
      };
      routes.forEach(remember);
      const longest = Math.max(...routes.map(route => route.total));
      const limit = Math.max(longest, Math.min(1900, longest + span * .38));
      const reachable = gateways.filter(node => costs.has(node));
      for (let i = 0; i < 3; i++) {
        const biased = search(start, outbound, road => 1 + Math.min(3, uses.get(road) ?? 0));
        let best, score = 0;
        for (const node of reachable) for (const links of [biased.parents, parents]) {
          const route = assemble(node, links);
          if (route.total <= span * .24 || route.total > limit || route.total > costs.get(node) * 1.8 + 25) continue;
          const novelty = route.segments.reduce((sum, {roadIndex, len}) =>
            sum + (Number.isInteger(roadIndex) && roadIndex >= 0 && !uses.has(roadIndex) ? len : 0), 0);
          const value = novelty - Math.max(0, route.total - costs.get(node)) * .12;
          if (novelty >= span * .035 && value > score) { best = route; score = value; }
        }
        if (!best) break;
        remember(best);
        routes.push({...best, alternate: true});
      }
      return routes;
    }
    const routes = Object.fromEntries(entrances.map(({id, access, point, key}) => {
      const inbound = findRoutes(id, access, point, key, false);
      Object.defineProperty(inbound, 'outbound', {value: findRoutes(id, access, point, key, true)});
      return [id, inbound];
    }));
    if (isMainCampus(campus)) {
      function throughRoutes({prefer, maxLength, detour, accept = () => true}) {
        const choices = [];
        for (const start of gateways) {
          const {costs, parents} = search(start, true, road =>
            roadMeta(campus, road)?.access ? Infinity : prefer?.has(road) ? .18 : 1);
          for (const end of gateways) {
            const direct = distance(start.point,end.point);
            const limit = Math.min(direct*detour,maxLength);
            if (direct < span*.24 || !(costs.get(end) <= limit)) continue;
            const {points, roads} = trace(end,parents);
            const route = path(points.reverse(),roads.reverse(),campus);
            if (route.total <= limit && accept(route)) {
              choices.push({...route, through:true});
            }
          }
        }
        return choices;
      }
      // Keep finite trips from real approaches, not endless laps or invented connections
      // between the vehicle ring and the pedestrian circles inside it.
      const circulation = {
        andromeda: throughRoutes({prefer:andromedaLoop, maxLength:2300, detour:2.6,
          accept:route => distanceOn(route,andromedaLoop) >= 100}),
        gemini: throughRoutes({prefer:geminiLoop, maxLength:3050, detour:2.6,
          accept:route => distanceOn(route,geminiLoop) >= 880 &&
            distanceOn(route,geminiNorthWest) > 200 && distanceOn(route,geminiSouthEast) > 200}),
      };
      Object.defineProperty(routes,'through',{value:throughRoutes({maxLength:1850,detour:1.65})});
      Object.defineProperty(routes,'circulation',{value:circulation});
      Object.defineProperty(routes,'signals',{value:mapSignalApproaches(campus,streets)});
    }
    return routes;
  }

  const buildLotRoutes=(campus,entrances)=>buildRoutes(campus,entrances);

  // Positive on any separating axis means the two oriented car footprints do not meet.
  function separation(a, b, clearance = 0) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const radius = Math.hypot(CAR.length, CAR.width) + clearance;
    if (dx * dx + dz * dz > radius ** 2) return radius;
    let gap = -Infinity;
    const axes = [[a.dx, a.dz], [a.dz, -a.dx], [b.dx, b.dz], [b.dz, -b.dx]];
    for (const [x, z] of axes) {
      const extent = ({dx: fx, dz: fz}) =>
        (CAR.length * Math.abs(x * fx + z * fz) + CAR.width * Math.abs(x * fz - z * fx)) / 2;
      gap = Math.max(gap, Math.abs(dx * x + dz * z) - (extent(a) + extent(b) + clearance));
    }
    return gap;
  }

  function segmentAt(route, s) {
    let lo = 0, hi = route.segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1, seg = route.segments[mid];
      if (s > seg.start + seg.len) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function pointAt(route, s) {
    const seg = route.segments[segmentAt(route, s)], t = clamp((s - seg.start) / seg.len);
    return [lerp(seg.a[0], seg.b[0], t), lerp(seg.a[1], seg.b[1], t)];
  }

  function roundedPointAt(route, s) {
    const i = segmentAt(route, s);
    for (const j of [i - 1, i]) {
      const a = route.segments[j], b = route.segments[j + 1];
      if (!a || !b || a.dx*b.dx + a.dz*b.dz > .995) continue;
      const radius = Math.min(7, a.len*.38, b.len*.38), delta = s - b.start;
      if (Math.abs(delta) >= radius) continue;
      const t = (delta + radius) / (2*radius), k = 1-t;
      return [b.a[0] + radius * (b.dx*t*t - a.dx*k*k), b.a[1] + radius * (b.dz*t*t - a.dz*k*k)];
    }
    return pointAt(route, s);
  }

  // Blend lane cross-sections briefly at joins, then drive the center of the right lane.
  function laneAt(route, s) {
    const i = segmentAt(route, s), here = route.segments[i], delta = s - here.start;
    const blend = Math.min(here.len / 2, 6);
    const [neighbor, t] = delta < blend ? [route.segments[i - 1], delta / blend] :
      [route.segments[i + 1], (here.len - delta) / blend];
    const cruise = neighbor && t < 1 ? lerp((here.lane + neighbor.lane) / 2, here.lane, t) : here.lane;
    let lane = cruise, best = 0;
    for (const turn of route.turns ?? []) {
      const delta = s-turn.at;
      const mix = delta<0 ? smooth((delta+turn.enter)/Math.max(1,turn.enter-12)) : smooth(1-delta/turn.leave);
      if (mix>best) { best=mix; lane=lerp(cruise,turn.lane,mix); }
    }
    return lane;
  }

  const pocketCache = new WeakMap();

  function pocketFor(paths) {
    if (pocketCache.has(paths)) return pocketCache.get(paths);
    const route = paths[0];
    const entry = route?.segments.find(seg => seg.roadIndex === -1);
    if (!entry || entry.start < 22) return null;
    // An on-driveway pocket needs room for two cars and the no-stopping throat at the door.
    const driveway = route.total - entry.start >= CAR.length * 5;
    const end = driveway ? route.total - 2.5 : entry.start + Math.min(4, (route.total - entry.start) * .6);
    const start = driveway ? Math.max(entry.start, end - 43) : entry.start - 32;
    const stop = driveway ? route.total - 7 : entry.start - 7;
    const pocket = {route, start: Math.max(0, start), end, stop, width: LANE_WIDTH,
      lane: driveway ? LANE_WIDTH / 2 : LANE_WIDTH * 1.48, spacing: CAR.length + 2, driveway};
    pocketCache.set(paths, pocket);
    return pocket;
  }

  function pocketBlend(pocket, s) {
    if (!pocket) return 0;
    return smooth((s - pocket.start) / 7) * smooth((pocket.end - s) / 8);
  }

  function smooth(t) { t = clamp(t); return t*t*(3-2*t); }

  function lanePoint(route, s, inbound, pocket) {
    const [x, z] = roundedPointAt(route, s);
    const a = roundedPointAt(route, s - 3.5), b = roundedPointAt(route, s + 3.5), len = distance(a, b);
    if (!len) return [x, z];
    // Right is (-dz, dx) in map coordinates (x east, z south). Fade toward the garage door.
    const end = inbound ? route.total - s : s;
    const taper = route.through ? 1 : route.lotAccess ? smooth((end-2.5)/8) : clamp(end/5);
    const lane = lerp(laneAt(route, s), pocket?.lane ?? 0, pocketBlend(pocket, s)) * taper;
    return [x - (b[1] - a[1]) * lane / len, z + (b[0] - a[0]) * lane / len];
  }

  function carPose(route, s, inbound, pocket) {
    const [x, z] = lanePoint(route, s, inbound, pocket);
    const a = lanePoint(route, Math.max(0, s - 2.5), inbound, pocket);
    const b = lanePoint(route, Math.min(route.total, s + 2.5), inbound, pocket);
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1;
    return {x, z, dx: dx / len, dz: dz / len};
  }

  function carOpacity(route, s, inbound, {x,z}, clearance) {
    const edge = inbound ? s : route.total - s;
    if (route.lotAccess) return clamp(edge / (CAR.length*.9));
    const portal = route.portal;
    const distanceToDoor = inbound ? route.total - s : s;
    const facade = portal && distanceToDoor < CAR.length * 3
      ? x * portal.normal[0] + z * portal.normal[1] - portal.edge - clearance
      : distanceToDoor;
    return clamp(Math.min(edge, facade) / (CAR.length * .9));
  }

  function queueBays(pocket, outbound) {
    if (pocket.bays) return pocket.bays;
    const {route} = pocket;
    const front = pocket.driveway ? Math.min(pocket.stop, route.total - 10) : Math.min(pocket.stop, pocket.end - 9);
    const bays = [];
    // Keep at least one departure route clear through the entry throat. The inside
    // of a tight dogleg can sweep across the inbound lane even with correct lane offsets.
    let exits = outbound.map(exit => Array.from({length: Math.ceil(Math.min(exit.total, 110) / .8)},
      (_,i) => carPose(exit, i*.8, false)));
    // Don't hold a third car deep in a long driveway; it can miss the drain window
    // while the leading car clears a curved access road.
    const back = Math.max(pocket.start + 7.5, pocket.driveway ? route.total - CAR.length * 5 : 0);
    for (let s = front; s >= back && bays.length < 3; s -= .8) {
      const pose = carPose(route, s, true, pocket);
      const rear = carPose(route, s-1.2, true, pocket);
      if (!bays.every(bay => separation(pose, carPose(route, bay, true, pocket), 3.1) >= 0) ||
          carOpacity(route, s, true, pose, 4.5) <= .8) continue;
      const clear = exits.filter(exit => exit.every(b => separation(pose,b,1.14)>=0 && separation(rear,b,1.14)>=0));
      if (exits.length && !clear.length) continue;
      exits = clear;
      bays.push(s);
    }
    return pocket.bays = bays;
  }

  function turnPockets(campus, routes = buildRoutes(campus)) {
    return Object.entries(routes).flatMap(([id, paths]) => {
      const pocket = pocketFor(paths);
      if (!pocket) return [];
      const {route, start, end, width} = pocket;
      const steps = Math.ceil((end - start) / 1.4);
      const points = Array.from({length: steps + 1}, (_, i) => lanePoint(route, lerp(start, end, i / steps), true, pocket));
      return [{id, points, width, portal: pocket.driveway ? route.portal : null}];
    });
  }

  function createJourneys(routes, {slot = 900, secondsPerSlot = .65, crossingBlocked, crossingRequested, signals = routes.signals ?? []} = {}) {
    const hz = 120, tickRate = hz * secondsPerSlot / slot;
    const maxHold = 2700 * tickRate;
    const reservations = new Map(), trips = [], profiles = new WeakMap();
    const split = paths => ({regular: paths.filter(p => !p.alternate), alternate: paths.filter(p => p.alternate)});
    const optionsByGarage = Object.fromEntries(Object.entries(routes).map(([id, paths]) =>
      [id, {in: split(paths), out: split(paths.outbound ?? [])}]));
    const main = Boolean(routes.through);
    const queues = new Map(), staged = [];
    let lastSlot, reservedThrough = 0, queueSerial = 0;

    function routeSignals(route, inbound, pocket) {
      const matches = new Map();
      for (const seg of route.segments) for (const signal of signals) {
        if (signal.roadIndex !== seg.roadIndex || matches.has(signal.id)) continue;
        const {x,z,dx,dz,width} = signal;
        const alignment = seg.dx*dx+seg.dz*dz;
        if (alignment < .98) continue;
        const along = ((x-seg.a[0])*dx+(z-seg.a[1])*dz)/alignment;
        if (along < -.001 || along > seg.len+.001) continue;
        const lateral = Math.abs((seg.a[0]+seg.dx*along-x)*dz-(seg.a[1]+seg.dz*along-z)*dx);
        if (lateral > width/2+.1) continue;
        let stop = seg.start+along-CAR.length/2-.65;
        // Keep the complete front bumper upstream, even if an approach bends.
        for (let i=0; i<9 && stop>0; i++,stop-=.5) {
          const p = carPose(route,stop,inbound,pocket);
          const nose = (p.x-x)*dx+(p.z-z)*dz + CAR.length/2*Math.abs(p.dx*dx+p.dz*dz) +
            CAR.width/2*Math.abs(p.dx*dz-p.dz*dx);
          if (nose <= -.35) break;
        }
        if (stop > 0 && stop < route.total) matches.set(signal.id,{stop,signal});
      }
      return [...matches.values()];
    }

    function profile(route, inbound, pocket, wait, queueRank) {
      let variants = profiles.get(route);
      if (!variants) profiles.set(route, variants = new Map());
      const key = `${inbound}:${Boolean(pocket)}:${wait}:${queueRank}`;
      if (variants.has(key)) return variants.get(key);
      const stops = routeSignals(route,inbound,pocket);
      if (wait) {
        const stop = Math.max(pocket.start+5,pocket.stop-queueRank*pocket.spacing);
        if (!stops.some(s=>Math.abs(s.stop-stop)<2)) stops.push({stop,wait});
      }
      const halts = new Set(stops.map(s=>s.stop));
      const nodes = [0, route.total, ...halts];
      for (let s=4; s<route.total; s+=4) if (!stops.some(p=>Math.abs(s-p.stop)<=.25)) nodes.push(s);
      nodes.sort((a,b)=>a-b);
      for (let i=nodes.length-1; i>0; i--) if (halts.has(nodes[i]) && halts.has(nodes[i-1])) {
        nodes.splice(i,0,(nodes[i]+nodes[i-1])/2);
      }
      const speeds=nodes.map(s=>{
        if (halts.has(s)) return 0;
        const a=carPose(route,Math.max(0,s-4),inbound,pocket), b=carPose(route,Math.min(route.total,s+4),inbound,pocket);
        const alignment=a.dx*b.dx+a.dz*b.dz;
        const limit=route.segments[segmentAt(route,s)].roadIndex===-1?69:150;
        return Math.min(limit,150-83*clamp((1-alignment)*2.9));
      });
      // Cap speed in both directions along the path, so braking starts before
      // the turn or stop and acceleration only resumes once there is room.
      for (let i=1;i<nodes.length;i++) speeds[i]=Math.min(speeds[i],Math.sqrt(speeds[i-1]**2+2*190*(nodes[i]-nodes[i-1])));
      for (let i=nodes.length-2;i>=0;i--) speeds[i]=Math.min(speeds[i],Math.sqrt(speeds[i+1]**2+2*250*(nodes[i+1]-nodes[i])));
      const timeline=[0];
      for (let i=1;i<nodes.length;i++) timeline.push(timeline[i-1]+(nodes[i]-nodes[i-1])*2*hz/(speeds[i]+speeds[i-1]));
      let i=0, elapsed=0;
      function poseAt(clock) {
        while(i<timeline.length-2 && timeline[i+1]<clock) i++;
        const t=clamp((clock-timeline[i])/(timeline[i+1]-timeline[i]));
        const u=t*(2*speeds[i]+(speeds[i+1]-speeds[i])*t)/(speeds[i]+speeds[i+1]);
        const s=lerp(nodes[i],nodes[i+1],u);
        const pose = carPose(route, s, inbound, pocket);
        // Fade before the full-size car reaches solid facade geometry.
        const opacity = carOpacity(route, s, inbound, pose, Math.hypot(CAR.length, CAR.width) / 2 + 1.6);
        return {...pose, opacity, progress:s/route.total, braking:speeds[i+1]<speeds[i]-1, waiting:false};
      }
      const poses = [poseAt(0)], checkpoints = [];
      for (const item of [...stops.sort((a,b)=>a.stop-b.stop),{stop:route.total}]) {
        const next = timeline[nodes.indexOf(item.stop)], ticks = Math.ceil(next-elapsed);
        for (let tick=1; tick<=ticks; tick++) poses.push(poseAt(lerp(elapsed,next,tick/ticks)));
        elapsed = next;
        if (item.signal || item.wait) checkpoints.push({...item,age:poses.length-1});
      }
      const result = {poses,checkpoints};
      variants.set(key,result);
      return result;
    }

    function timedPoses({poses,checkpoints}, start) {
      if (!checkpoints.length) return poses;
      const held = [];
      let from=0;
      for (const {age,signal,wait} of checkpoints) {
        for (; from<age; from++) held.push(poses[from]);
        let dwell = wait ?? 0;
        if (signal) {
          // An amber light is not permission to start; leave enough green to
          // accelerate from the line before the travel phase changes again.
          const clears = tick=>signalPhase(signal,tick/tickRate)==='green' &&
            signalPhase(signal,tick/tickRate+180)==='green';
          const limit = Math.ceil(2*SIGNAL_HALF*tickRate)+1;
          while (!clears(start+held.length+dwell) && dwell<limit) dwell++;
          if (dwell===limit) return null;
        }
        if (!dwell) continue;
        const stopped = {...poses[age],waiting:true,signalId:signal?.id};
        for (let j=0; j<dwell; j++) held.push(stopped);
      }
      for (; from<poses.length; from++) held.push(poses[from]);
      return held;
    }

    // A surface-lot leg shares the street motion profile and its stop-light timing.
    // Only its board-edge end fades; the other end meets the local parking maneuver.
    function planRoadLeg(route, clock, inbound) {
      const tick=Math.ceil(clock*tickRate), poses=timedPoses(profile(route,inbound,null,0,0),tick);
      if (!poses) return null;
      const start=tick/tickRate, end=(tick+poses.length-1)/tickRate;
      return {start,end,pose(time) {
        if (time<=start) return poses[0];
        if (time>=end) return poses.at(-1);
        const age=Math.min(poses.length-1,(time-start)*tickRate), index=Math.floor(age), f=age-index;
        const a=poses[index],b=poses[index+1]??a;
        const dx=lerp(a.dx,b.dx,f), dz=lerp(a.dz,b.dz,f), len=Math.hypot(dx,dz)||1;
        return {...a,x:lerp(a.x,b.x,f),z:lerp(a.z,b.z,f),dx:dx/len,dz:dz/len,opacity:lerp(a.opacity,b.opacity,f)};
      }};
    }

    function stagedAt(track, tick) {
      const age = tick - track.start;
      if (age < 0) return track.before;
      if (age >= track.poses.length) return track.hold ? track.poses.at(-1) : null;
      return track.poses[Math.floor(age)];
    }

    function blockedByQueue(pose, tick, ignore) {
      for (const track of staged) {
        if (track === ignore || Math.abs(pose.x-track.anchor.x)>58 || Math.abs(pose.z-track.anchor.z)>58) continue;
        const other = stagedAt(track, tick);
        if (other && separation(pose, other, .9) < 0) return true;
      }
      return false;
    }

    function reserve(poses, start) {
      // Reserve the whole trip before a car enters. Conflicts delay departure; they cannot
      // erase a visible car, force it sideways, or strand it indefinitely at a junction.
      for (let i = 0; i < poses.length; i++) {
        const lane = reservations.get(start + i);
        if (crossingRequested?.(poses[i]) || crossingBlocked?.(poses[i], (start+i)/tickRate) ||
            lane?.some(other => separation(poses[i], other, .9) < 0) || blockedByQueue(poses[i], start + i)) return false;
      }
      for (const [i, pose] of poses.entries()) {
        const tick = start + i;
        if (!reservations.has(tick)) reservations.set(tick, []);
        reservations.get(tick).push(pose);
      }
      reservedThrough = Math.max(reservedThrough, start + poses.length - 1);
      return true;
    }

    function stageMotion(line, track, from, to, start, ticks, hold) {
      const {route, pocket} = line;
      const poses = Array.from({length:ticks + 1}, (_, i) => {
        const t = i / ticks, s = lerp(from,to,smooth(t));
        const pose = carPose(route,s,true,pocket);
        return {...pose, opacity: carOpacity(route,s,true,pose,4.5) * (track ? 1 : clamp(t * 2.7)),
          progress: s / route.total, waiting: hold, roadIndex: route.segments[segmentAt(route,s)].roadIndex};
      });
      // Hold an occupied bay against all trips already committed, not just this frame.
      const last = hold ? Math.max(start+ticks, reservedThrough, ...staged.map(c => c.start+c.poses.length)) : start+ticks;
      for (let tick = start; tick <= last; tick++) {
        const pose = poses[Math.min(tick-start,ticks)];
        if ((!track && crossingRequested?.(pose)) || crossingBlocked?.(pose,tick/tickRate) ||
            reservations.get(tick)?.some(other => separation(pose,other,.9)<0) || blockedByQueue(pose,tick,track)) return false;
      }
      const motion = {start, poses, hold, to, before: track ? track.poses.at(-1) : null};
      if (track) Object.assign(track,motion);
      else staged.push({...motion, joined:start, id:line.id, anchor:line.anchor, key:`queue:${line.id}:${queueSerial++}`});
      return true;
    }

    function updateQueues(now, samples) {
      for (let i = staged.length-1; i >= 0; i--) {
        const track = staged[i];
        if (!track.hold && now >= track.start+track.poses.length) staged.splice(i,1);
      }
      for (const [id, paths] of Object.entries(routes)) {
        const sample = samples?.[id] ?? [], [occupied, capacity] = sample;
        const known = knownSample(sample);
        const full = known && occupied === capacity;
        let line = queues.get(id);
        if (!line && full) {
          const pocket = pocketFor(paths);
          if (!pocket) continue;
          const bays = queueBays(pocket, paths.outbound ?? []);
          if (!bays.length) continue;
          line = {id, pocket, route:pocket.route, bays, free:0, permits:0, draining:false,
            anchor:carPose(pocket.route,bays[0],true,pocket)};
          queues.set(id,line);
        }
        if (!line) continue;
        if (known) {
          const free = capacity - occupied;
          line.permits = Math.min(free, line.permits + Math.max(0, free-line.free));
          line.free = free;
        }
        const held = staged.filter(c=>c.id===id && c.hold).sort((a,b)=>b.to-a.to);
        const [front] = held;
        // Net occupancy can stay full through real turnover. Drain the illustrative
        // line periodically without claiming that an extra measured stall opened.
        if (front && now-front.joined >= maxHold) line.draining = true;
        let followAt = now;
        if ((line.draining || known && !full && line.permits > 0) && front && now >= front.start+front.poses.length-1) {
          for (const delay of [0, 26, 52, Math.max(78, reservedThrough-now+1)]) {
            const duration = Math.ceil((line.route.total-front.to)/.11);
            if (!stageMotion(line,front,front.to,line.route.total,now+delay,duration,false)) continue;
            if (known && line.permits > 0) line.permits--;
            held.shift();
            followAt = now + delay + 78;
            break;
          }
        }
        for (const [i, car] of held.entries()) {
          const bay = line.bays[i];
          if (bay-car.to < 1 || now < car.start+car.poses.length-1) continue;
          if (stageMotion(line,car,car.to,bay,followAt,Math.ceil((bay-car.to)/.084),true)) followAt += 64;
        }
        // A full observation can show a short illustrative line even at zero net flow.
        if (full && !line.draining) for (let i=held.length; i<line.bays.length; i++) {
          const bay = line.bays[i];
          if (!stageMotion(line,null,bay-1.2,bay,Math.max(followAt,now+i*8),58,true)) break;
        }
        if ((line.draining || known && !full) && !staged.some(c => c.id===id)) queues.delete(id);
      }
    }

    function add(time, samples) {
      if (!Number.isFinite(time) || (lastSlot !== undefined && time <= lastSlot)) return;
      lastSlot = time;
      const now = Math.round(time * tickRate);
      for (const tick of reservations.keys()) if (tick < now) reservations.delete(tick);
      for (let i = trips.length - 1; i >= 0; i--) if (trips[i].end < now) trips.splice(i, 1);
      updateQueues(now, samples);
      const ids = Object.keys(routes), slotIndex = Math.floor(time / slot);
      const rotation = ids.length ? (slotIndex % ids.length + ids.length) % ids.length : 0;
      let budget = main ? 4 : Infinity;
      for (const [rank, id] of [...ids.slice(rotation), ...ids.slice(0, rotation)].entries()) {
        const sample = samples?.[id], paths = routes[id];
        for (const direction of ['in', 'out']) {
          const inbound = direction === 'in';
          if (inbound && queues.has(id)) continue;
          const {regular, alternate} = optionsByGarage[id][direction];
          const flow = sample?.[inbound ? 2 : 3];
          if (!Number.isFinite(flow) || flow <= 0 || !regular.length || budget === 0 || (main && !knownSample(sample))) continue;
          // Main-campus samples count observed changes, not literal individual sprites.
          // Seeded stochastic rounding preserves proportional flow without replay history.
          const salt = ids.indexOf(id) * 281 + (inbound ? 14519 : 10433);
          if (main && seededFraction(slotIndex, salt) >= Math.min(1, flow / 48)) continue;
          const count = !main && flow >= 110 ? 2 : 1;
          for (let i = 0; i < count; i++) {
            const startAt = now + Math.round((rank * 7 + i * 17 + (inbound ? 0 : 9)) % (hz * secondsPerSlot));
            const detour = alternate.length && (slotIndex + rank * 3 + i * 2 + (inbound ? 0 : 1)) % 4 === 3;
            const pocket = !detour && inbound && flow >= 10 ? pocketFor(paths) : null;
            const rotate = (list, index) => [...list.slice(index % list.length), ...list.slice(0, index % list.length)];
            const usual = rotate(regular, slotIndex + rank + i);
            const alternateChoices = rotate(alternate, Math.floor(slotIndex / 4) + rank + i);
            const choices = pocket ? [pocket.route, ...(main || staged.length ? [...usual, ...alternateChoices].filter(r => r !== pocket.route) : [])] : detour
              ? [...alternateChoices, ...usual] : [...usual, ...(staged.length ? alternateChoices : [])];
            let scheduled = false;
            for (let delay = 0; delay <= hz * 4 && !scheduled; delay += 22) {
              for (const route of choices) {
                if (!route.total) continue;
                const start = startAt + delay;
                const wait = pocket?.route === route ? pocket : null;
                const poses = timedPoses(profile(route,inbound,wait,wait ? 76 : 0,wait ? i : 0),start);
                if (!poses || main && start+poses.length-1 > now+MAIN_TRAFFIC_HISTORY_SLOTS*slot*tickRate) continue;
                if (!reserve(poses, start)) continue;
                trips.push({id, direction, route, key: `${time}:${id}:${direction}:${i}`, poses, start, end: start + poses.length - 1});
                budget--;
                scheduled = true;
                break;
              }
            }
          }
        }
      }
      const through = routes.through;
      if (through?.length && ids.some(id => knownSample(samples?.[id] ?? []))) {
        const period = 8, bucket = Math.floor(slotIndex / period);
        const departure = bucket * period + Math.floor(period * seededFraction(bucket, 18903));
        if (slotIndex !== departure) return;
        // Reuse the same sparse schedule, favoring the inner southern loop while
        // retaining some perimeter and ordinary cross-board traffic.
        const loops = routes.circulation;
        const preferred = [loops?.andromeda, loops?.gemini, loops?.andromeda, through][((bucket % 4) + 4) % 4];
        const startAt = now + Math.round(hz * secondsPerSlot * seededFraction(bucket, 23777));
        if (trips.filter(trip=>trip.direction==='through' && trip.end>startAt).length>=3) return;
        for (const pool of preferred?.length && preferred !== through ? [preferred,through] : [through]) {
          const pick = Math.floor(pool.length * seededFraction(bucket, 9239));
          for (let i = 0; i < Math.min(5,pool.length); i++) {
            const route = pool[(pick+i)%pool.length], poses = timedPoses(profile(route,true,null,0,0),startAt);
            if (!poses || startAt+poses.length-1 > now+MAIN_TRAFFIC_HISTORY_SLOTS*slot*tickRate || !reserve(poses,startAt)) continue;
            trips.push({direction:'through', route, key:`through:${time}`, poses, start:startAt, end:startAt+poses.length-1});
            return;
          }
        }
      }
    }

    function at(time) {
      const tick = time * tickRate;
      const cars = [];
      for (const track of staged) {
        const a = stagedAt(track,tick);
        if (!a) continue;
        const b = stagedAt(track,tick+1) ?? a;
        const f = tick - Math.floor(tick), dx = lerp(a.dx,b.dx,f), dz = lerp(a.dz,b.dz,f), len = Math.hypot(dx,dz)||1;
        cars.push({...a, id:track.id, key:track.key, direction:'in', queue:true,
          x:lerp(a.x,b.x,f),z:lerp(a.z,b.z,f),dx:dx/len,dz:dz/len,
          opacity:lerp(a.opacity,b.opacity,f),progress:lerp(a.progress,b.progress,f)});
      }
      for (const {id, direction, route, key, poses, start, end} of trips) {
        if (tick < start || tick >= end) continue;
        const age = tick - start, i = Math.floor(age), f = age - i;
        const a = poses[i], b = poses[i + 1];
        const dx = lerp(a.dx, b.dx, f), dz = lerp(a.dz, b.dz, f), len = Math.hypot(dx, dz) || 1;
        const progress = lerp(a.progress, b.progress, f);
        cars.push({id, direction, key, x: lerp(a.x, b.x, f), z: lerp(a.z, b.z, f), dx: dx / len, dz: dz / len,
          progress, opacity: lerp(a.opacity, b.opacity, f), waiting: a.waiting, braking:a.braking, signalId:a.signalId,
          alternate: Boolean(route.alternate), roadIndex: route.segments[segmentAt(route, route.total * progress)].roadIndex});
      }
      return cars;
    }

    function reset() {
      trips.length = staged.length = 0;
      queues.clear(); reservations.clear();
      reservedThrough = queueSerial = 0;
      lastSlot = undefined;
    }
    function crossingClear(blocks,clock) {
      const first=Math.floor(clock*tickRate);
      for (const [tick,poses] of reservations) if(tick>=first && poses.some(blocks)) return false;
      // Held turn-pocket cars may remain beyond the last travel reservation.
      return staged.every(track=>track.start+track.poses.length<first && !track.hold ||
        (!track.before || track.start<=first || !blocks(track.before)) &&
        track.poses.slice(Math.min(track.poses.length-1,Math.max(0,first-track.start))).every(pose=>!blocks(pose)));
    }
    return {add, at, reset, planRoadLeg, crossingClear};
  }

  return {CAR, LANE_WIDTH, DRIVEWAY, carPose, garageWalls, garagePortal, buildRoutes, buildLotRoutes, separation, drivePhase, roadStyle, streetPaths,
    turnPockets, signalApproaches, signalPhase, pedestrianWindow, createJourneys, MAIN_TRAFFIC_HISTORY_SLOTS};
})();
if (typeof module !== 'undefined') module.exports = ParkingTraffic;
