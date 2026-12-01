const {test} = require('node:test');
const assert = require('node:assert/strict');
const traffic = require('./traffic.js');
const {createJourneys, separation} = traffic;
const {layoutCampus} = require('./map-layout.js');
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
        waiting ||= a.waiting;
        if (a.waiting) {
          const {points, width} = pockets.get(a.id);
          assert.equal(a.direction, 'in');
          assert.ok(points.some(([x, z]) => Math.hypot(x - a.x, z - a.z) < width / 2));
        }
        released ||= Boolean(last.get(a.key)?.waiting && !a.waiting);
        last.set(a.key, a);
        for (const b of cars.slice(0, i)) assert.ok(separation(a, b) >= 0);
      }
    }
    assert.ok(waiting && released && max >= 5);
    assert.equal(sim.at(27000).length, 0);
  }
});
