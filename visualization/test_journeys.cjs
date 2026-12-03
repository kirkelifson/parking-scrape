const {test} = require('node:test');
const assert = require('node:assert/strict');
const traffic = require('./traffic.js');
const {createJourneys, separation} = traffic;
const {layoutCampus} = require('./map-layout.js');
const {plan, paintFor} = require('./parked.js');
global.window = {};
require('./campus.js');

test('inbound trips start at the map edge and outbound trips exit at the edge', () => {
  for (const campus of Object.values(window.UCFCampus)) {
    const [width, depth] = campus.size;
    const edge = ([x, z]) => Math.abs(Math.abs(x) - width / 2) <= 1 || Math.abs(Math.abs(z) - depth / 2) <= 1;
    const layout = layoutCampus(campus, traffic, Math.max(...campus.size) / 96);
    for (const [id, paths] of Object.entries(layout.routes)) {
      for (const route of paths) assert.ok(edge(route.points[0]), `${id}: ${route.points[0]}`);
      for (const route of paths.outbound) {
        assert.deepEqual(route.points[0], layout.campus.garages[id].access.at(-1));
        assert.ok(edge(route.points.at(-1)), `${id}: ${route.points.at(-1)}`);
      }
    }
  }
});

test('a spawned car keeps its identity and route after the next reading falls to zero', () => {
  const campus = window.UCFCampus.main;
  const unit = Math.max(...campus.size) / 96;
  const sim = createJourneys(layoutCampus(campus, traffic, unit).routes);
  sim.add(0, {C: [100, 200, 80, 80]});
  const tracked = new Map(), finished = new Set();
  for (let t = 0; t < 20000; t += 12) {
    if (t === 900) sim.add(t, {C: [100, 200, 0, 0]});
    const cars = sim.at(t);
    for (const [key, last] of tracked) if (!cars.some(c => c.key === key) && !finished.has(key)) {
      assert.ok(last.progress > .98, `disappeared at ${last.progress}`);
      finished.add(key);
    }
    for (const car of cars) {
      assert.ok(!finished.has(car.key), 'a finished trip may not loop');
      const last = tracked.get(car.key);
      if (last) {
        assert.ok(last.progress <= car.progress, 'car reversed on its route');
        assert.ok(Math.hypot(car.x - last.x, car.z - last.z) < unit * .25);
      } else assert.ok(car.progress < .02, 'spawns only at the start of a route');
      tracked.set(car.key, car);
    }
  }
  assert.equal(finished.size, 2);
  assert.equal(sim.at(20100).length, 0);
});

test('street trips use the garage paint palette regardless of direction', () => {
  const source=window.UCFCampus.main;
  const {campus,routes}=layoutCampus(source,traffic,Math.max(...source.size)/96);
  const expected=new Set(plan('A',campus.garages.A).slots.map(p=>p.color));
  const sim=createJourneys(routes), paints={in:new Set(),out:new Set(),through:new Set()}, seen=new Map();
  const samples=Object.fromEntries(Object.keys(routes).map(id=>[id,[70,100,45,45]]));
  for(let slot=900;slot<81*900;slot+=900) {
    sim.add(slot,samples);
    for(let t=slot;t<slot+900;t+=60) for(const car of sim.at(t)) {
      const paint=paintFor(car.key);
      assert.ok(expected.has(paint));
      if(seen.has(car.key)) assert.equal(paint,seen.get(car.key));
      seen.set(car.key,paint);
      paints[car.direction].add(paint);
    }
  }
  assert.deepEqual(paints.in,expected);
  assert.deepEqual(paints.out,expected);
  assert.ok(paints.through.size>=4);
});

test('small measured main-campus flows do not spawn a car per reading', () => {
  const {main, downtown} = window.UCFCampus;
  function count(campus, flow) {
    const {routes} = layoutCampus(campus, traffic, Math.max(...campus.size)/96);
    const sim = createJourneys(routes), id = Object.keys(routes)[0];
    const seen = new Set();
    for (let t=0; t<32*900; t+=45) {
      if (t%900===0) sim.add(t, {[id]:[20,100,flow,0]});
      for (const car of sim.at(t)) if (car.id===id) seen.add(car.key);
    }
    return seen.size;
  }
  assert.equal(count(main,0),0);
  const low = count(main,6), busy = count(main,60);
  assert.ok(low > 0 && low < busy / 3, `low=${low}, busy=${busy}`);
  assert.ok(busy >= 20 && busy <= 32, busy);
  assert.ok(count(downtown,6) >= 28, 'downtown retains its existing flow');
});

test('zero-flow main campus has sparse seeded through-trips, but missing readings and downtown do not', () => {
  const {main, downtown} = window.UCFCampus;
  function capture(campus, readings) {
    const {routes} = layoutCampus(campus, traffic, Math.max(...campus.size)/96);
    const sim = createJourneys(routes), seen = new Map();
    let peak = 0;
    for (let t=0; t<50*900; t+=30) {
      if (t%900===0) sim.add(t, readings);
      const cars = sim.at(t);
      peak = Math.max(peak,cars.length);
      for (const car of cars) {
        assert.equal(car.direction,'through');
        assert.ok(car.roadIndex !== -1 && !car.queue);
        if (!seen.has(car.key)) seen.set(car.key,{first:car});
        seen.get(car.key).last = car;
      }
    }
    return {seen,peak};
  }
  const samples = {A:[20,100,0,0]};
  const {seen,peak} = capture(main,samples);
  assert.ok(seen.size >= 4 && seen.size <= 8 && peak <= 3, `trips=${seen.size}, peak=${peak}`);
  assert.ok([...seen.values()].filter(({first,last}) => {
    const rim = ({x,z}) => Math.abs(Math.max(Math.abs(x),Math.abs(z))-910)<5;
    return first.progress<.01 && last.progress>.99 && rim(first) && rim(last);
  }).length >= 3, 'through-trips start and finish at the board edge');
  assert.deepEqual(capture(main,samples),{seen,peak});
  assert.equal(capture(main,{}).seen.size,0);
  assert.equal(capture(main,{A:[null,100,90,90]}).seen.size,0);
  assert.equal(capture(downtown,{Amelia:[20,100,0,0]}).seen.size,0);
});

test('garage-bound traffic slows for turns and the driveway without reversing', () => {
  const campus=window.UCFCampus.main;
  const {routes}=layoutCampus(campus,traffic,Math.max(...campus.size)/96);
  const sim=createJourneys({C:routes.C});
  sim.add(0,{C:[100,200,6,0]});
  let previous, street=0, driveway=Infinity, braking=false;
  for(let t=0;t<20000;t+=12) {
    const car=sim.at(t)[0];
    if(!car) continue;
    if(previous) {
      assert.ok(car.progress>=previous.progress);
      const pace=car.progress-previous.progress;
      if(car.roadIndex>=0) street=Math.max(street,pace);
      if(car.roadIndex===-1&&car.progress<.998) driveway=Math.min(driveway,pace);
    }
    braking ||= Boolean(car.braking);
    previous=car;
  }
  assert.ok(braking&&driveway<street*.83,JSON.stringify({braking,street,driveway}));
});

test('mapped intersection signals hold actual traffic upstream and release it on green', () => {
  const {main,downtown} = window.UCFCampus;
  const {campus,routes} = layoutCampus(main,traffic,Math.max(...main.size)/96);
  const signals = traffic.signalApproaches?.(campus,routes) ?? [];
  assert.ok(signals.length>=12 && signals.some(s=>s.osm==='8554618288'), 'use mapped directional OSM signals');
  assert.equal(new Set(signals.map(s=>s.id)).size,signals.length);
  assert.deepEqual(traffic.signalApproaches(downtown),[]);
  for (const s of signals) {
    assert.ok(Math.abs(Math.hypot(s.dx,s.dz)-1)<.001 && s.width>=traffic.LANE_WIDTH,s.id);
    assert.deepEqual(new Set(Array.from({length:80},(_,i)=>traffic.signalPhase(s,i*49))),new Set(['red','amber','green']));
  }
  for (const a of signals) for (const b of signals.filter(s=>s.site===a.site&&s.group!==a.group)) {
    for (let t=0;t<2400;t+=17) assert.ok(traffic.signalPhase(a,t)!=='green'||traffic.signalPhase(b,t)!=='green');
  }
  const sim = createJourneys(routes,{signals});
  const samples = Object.fromEntries(Object.keys(routes).map(id=>[id,[70,100,90,90]]));
  const byId = new Map(signals.map(s=>[s.id,s])), previous = new Map();
  const releases = new Set(), holds = new Set();
  let heldFrame;
  for (let t=0;t<41*900;t+=15) {
    if (t%900===0 && t<10*900) sim.add(t,samples);
    const cars = sim.at(t);
    for (const [i,c] of cars.entries()) {
      const prior = previous.get(c.key);
      if (c.signalId) {
        const s = byId.get(c.signalId);
        assert.ok(s && c.waiting);
        const along = (c.x-s.x)*s.dx + (c.z-s.z)*s.dz;
        assert.ok(along < -traffic.CAR.length/2 + .01 && along > -8, `${s.id} ${along}`);
        if (traffic.signalPhase(s,t)==='red') {
          holds.add(c.key);
          heldFrame ??= {t,cars};
        }
        if (prior?.signalId===c.signalId) assert.ok(Math.hypot(c.x-prior.x,c.z-prior.z)<.2);
      }
      if (prior?.signalId && !c.signalId) {
        const s = byId.get(prior.signalId);
        assert.equal(traffic.signalPhase(s,t),'green',s.id);
        assert.ok(c.progress>=prior.progress);
        releases.add(c.key);
      }
      if (prior) for (const s of signals) {
        if (s.roadIndex!==c.roadIndex || c.dx*s.dx+c.dz*s.dz<.8) continue;
        const front = p => (p.x-s.x)*s.dx+(p.z-s.z)*s.dz+
          traffic.CAR.length/2*Math.abs(p.dx*s.dx+p.dz*s.dz)+traffic.CAR.width/2*Math.abs(p.dx*s.dz-p.dz*s.dx);
        const a=front(prior), b=front(c), lateral=Math.abs((c.x-s.x)*s.dz-(c.z-s.z)*s.dx);
        if (a<0 && b>=0 && lateral<s.width/2) assert.equal(traffic.signalPhase(s,t-15+15*(-a)/(b-a)),'green',`${s.id}: ${c.key}`);
      }
      previous.set(c.key,c);
      for (const b of cars.slice(0,i)) assert.ok(separation(c,b)>=-.01);
    }
  }
  assert.ok([...holds].filter(key=>releases.has(key)).length>=5, `holds=${holds.size}, releases=${releases.size}`);
  sim.reset();
  for (let t=0;t<=heldFrame.t&&t<10*900;t+=900) sim.add(t,samples);
  assert.deepEqual(sim.at(heldFrame.t),heldFrame.cars,'seeking rebuilds the same traffic stopped at red');
});

test('planned trips hold briefly at busy turn pockets and do not overlap across real maps', () => {
  for (const campus of Object.values(window.UCFCampus)) {
    const unit = Math.max(...campus.size) / 96;
    const {routes, turnPockets} = layoutCampus(campus, traffic, unit);
    const sim = createJourneys(routes);
    const samples = Object.fromEntries(Object.keys(routes).map(id => [id, [100, 200, 120, 120]]));
    const pockets = new Map(turnPockets.map(pocket => [pocket.id, pocket]));
    assert.deepEqual([...pockets.keys()], Object.keys(routes));
    let waiting = false, released = false, max = 0;
    const last = new Map();
    for (let t = 0; t < 26000; t += 30) {
      if (t < 4500 && t % 900 === 0) sim.add(t, samples);
      const cars = sim.at(t);
      max = Math.max(max, cars.length);
      for (const [i, a] of cars.entries()) {
        waiting ||= a.waiting && !a.signalId;
        if (a.waiting && !a.signalId) {
          const {points, width} = pockets.get(a.id);
          assert.equal(a.direction, 'in');
          assert.ok(points.some(([x, z]) => Math.hypot(x - a.x, z - a.z) < width / 2));
        }
        const prior = last.get(a.key);
        released ||= Boolean(prior?.waiting && !prior.signalId && !a.waiting);
        last.set(a.key, a);
        for (const b of cars.slice(0, i)) assert.ok(separation(a, b) >= 0);
      }
    }
    assert.ok(waiting && released && max >= 5);
    assert.equal(sim.at((5+traffic.MAIN_TRAFFIC_HISTORY_SLOTS)*900).length, 0);
  }
});
