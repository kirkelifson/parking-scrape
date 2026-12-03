const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildRoutes, buildLotRoutes, createJourneys, carPose, drivePhase, roadStyle, streetPaths} = require('./traffic.js');
global.window = {};
require('./campus.js');

test('a parking driveway on a one-way street connects the legal board entrances without fading at the lot', () => {
  const campus={size:[300,300], roads:[[[-150,0],[150,0]], [[0,-15],[0,-150]]],
    roadMeta:[{oneway:1,lanes:1,width:5},{restricted:true}]};
  const lots=buildLotRoutes(campus,[{id:'lot',roadIndex:0,drive:[[0,0],[0,-9],[1,-16]]},
    {id:'restricted',roadIndex:1,drive:[[0,-38],[15,-38]]},
    {id:'unmatched',roadIndex:0,drive:[[0,-16],[0,-32]]}]);
  const {inbound,outbound}=lots.lot;
  assert.deepEqual(inbound[0].points,[[-150,0],[0,0],[0,-9],[1,-16]]);
  assert.deepEqual(outbound[0].points,[[1,-16],[0,-9],[0,0],[150,0]]);
  assert.equal(lots.restricted,undefined);
  assert.equal(lots.unmatched,undefined);
  const timer=createJourneys({});
  const arrival=timer.planRoadLeg(inbound[0],1000,true);
  const exit=timer.planRoadLeg(outbound[0],9000,false);
  assert.equal(arrival.pose(arrival.start).opacity,0);
  assert.equal(arrival.pose(arrival.end).opacity,1);
  assert.equal(exit.pose(exit.start).opacity,1);
  assert.equal(exit.pose(exit.end).opacity,0);
  assert.deepEqual([arrival.pose(arrival.end).x,arrival.pose(arrival.end).z],[1,-16]);
});

test('Gemini carriageways have two same-direction lanes, except the single slip lane', () => {
  const {main, downtown} = window.UCFCampus, unit = main.size[0] / 96;
  for (const i of [6, 7, 8, 9, 10, 11, 13, 17, 20, 25, 26, 42, 44]) {
    const {paint, lanes, width} = roadStyle(main, i, unit);
    assert.equal(paint, 'one-way', i);
    assert.equal(lanes, 2, i);
    assert.ok(width < 11, `do not pave over Gemini's median (${i})`);
  }
  assert.equal(roadStyle(main, 46, unit).lanes, 1);
  const alexander = downtown.roadMeta.findIndex(m => m.name === 'Alexander Place' && !m.oneway);
  for (const [campus, i] of [[main, 21], [downtown, alexander]]) {
    assert.equal(roadStyle(campus, i, unit).paint, 'two-way');
    assert.equal(roadStyle(campus, i, unit).lanes, 2);
  }
  assert.equal(roadStyle(main, 72, unit).paint, 'access');
});

test('motion continues across adjacent replay frames', () => {
  assert.equal(drivePhase(900, 1), drivePhase(1800, 0));
  assert.equal(drivePhase(1800, 1), drivePhase(2700, 0));
  assert.equal(drivePhase(0, .75), .25);
});

test('every garage connects to a long and varied campus street route', () => {
  for (const campus of Object.values(window.UCFCampus)) {
    const routes = buildRoutes(campus);
    for (const [id, garage] of Object.entries(campus.garages)) {
      assert.ok(routes[id].length >= 2, id);
      for (const route of routes[id]) {
        assert.ok(route.total > Math.min(...campus.size) * .24, `${id}: ${route.total}`);
        assert.deepEqual(route.points.at(-1), garage.access.at(-1));
      }
    }
  }
});

test('routes travel forwards on both mapped Gemini carriageways, inbound and outbound', () => {
  const campus = window.UCFCampus.main, routes = buildRoutes(campus);
  const streets = streetPaths(campus);
  const traversed = new Set();
  for (const paths of Object.values(routes)) {
    assert.ok(paths.outbound?.length >= 2);
    for (const route of [...paths, ...paths.outbound]) {
      for (const {a, b, roadIndex} of route.segments) {
        if (roadStyle(campus, roadIndex, 1).paint !== 'one-way') continue;
        const road = streets[roadIndex];
        const following = road.slice(1).some((end, i) => {
          const start = road[i], dx = end[0] - start[0], dz = end[1] - start[1];
          const liesOn = ([x, z]) => {
            const dot = (x - start[0]) * dx + (z - start[1]) * dz;
            return Math.abs((x - start[0]) * dz - (z - start[1]) * dx) < .2 && dot >= -.2 && dot <= dx * dx + dz * dz + .2;
          };
          return liesOn(a) && liesOn(b) && (b[0] - a[0]) * dx + (b[1] - a[1]) * dz > 0;
        });
        assert.ok(following, `wrong-way travel on road ${roadIndex}`);
        traversed.add(roadIndex);
      }
    }
  }
  assert.ok(traversed.has(8) && traversed.has(9), 'routes use both North carriageways');
});

test('on a two-lane carriageway a left turn starts from the left lane', () => {
  const routes = buildRoutes(window.UCFCampus.main);
  const route = routes.H.outbound.find(r=>r.segments.some((seg,i)=>seg.roadIndex===12&&r.segments[i-1]?.roadIndex===9));
  assert.ok(route,'Garage H uses the mapped Gemini to West Plaza left turn');
  const turn = route.segments.find(seg=>seg.roadIndex===12);
  const approach = route.segments[route.segments.indexOf(turn)-1];
  const lateralAt = meters => {
    const car = carPose(route,turn.start-meters,false);
    return (car.z-turn.a[1])*approach.dx-(car.x-turn.a[0])*approach.dz;
  };
  assert.ok(lateralAt(31)>0,'cruises in the right lane');
  assert.ok(lateralAt(12)<-1.5,'merges to the left lane before making the left turn');
});

test('other divided arterials never route cars against their mapped carriageways', () => {
  const campus = window.UCFCampus.main, routes = buildRoutes(campus);
  const streets = streetPaths(campus);
  const divided = [0, 1, 2, 3, 4, 5, 14, 18, 19, 27, 30, 33, 34, 36, 37];
  const traversed = new Set();
  const all = [...Object.values(routes).flatMap(paths=>[...paths,...paths.outbound]),
    ...routes.through, ...Object.values(routes.circulation).flat()];
  for (const route of all) {
    for (const {a, b, roadIndex} of route.segments) {
      if (!divided.includes(roadIndex)) continue;
      const road = streets[roadIndex];
      assert.ok(road.slice(1).some((end, i) => {
        const start = road[i], dx = end[0] - start[0], dz = end[1] - start[1];
        const length = Math.hypot(dx, dz);
        const on = ([x,z]) => {
          const along = ((x-start[0])*dx+(z-start[1])*dz)/length;
          return along >= -.001 && along <= length+.001 && Math.abs((x-start[0])*dz-(z-start[1])*dx)/length<.001;
        };
        return on(a) && on(b) && (b[0]-a[0])*dx+(b[1]-a[1])*dz>0;
      }), `wrong way on divided road ${roadIndex}: ${a} → ${b}`);
      traversed.add(roadIndex);
    }
  }
  for (const road of [0, 1, 14, 18, 19, 36, 37]) assert.ok(traversed.has(road), road);
  assert.equal(roadStyle(campus, 0).paint, 'one-way');
});
