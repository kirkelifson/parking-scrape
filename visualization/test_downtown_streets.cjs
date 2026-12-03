const {test} = require('node:test');
const assert = require('node:assert/strict');
const T = require('./traffic.js');
const streetAsset = require('./downtown-streets.js');
global.window = {};
require('./campus.js');

function fixture(roads, metadata, accessNode, accessWay) {
  const join = accessNode ? roads[metadata.findIndex(m => m.nodeIds.includes(accessNode))]
    [metadata.find(m => m.nodeIds.includes(accessNode)).nodeIds.indexOf(accessNode)] : [0,0];
  return {mappedStreets: true, size:[200,200], roads,
    roadMeta:metadata.map(m => ({lanes:2, width:6, oneway:0, ...m})),
    garages:{X:{access:[join,[join[0],join[1]+10]], accessNode, accessWay, x:0,z:10,w:10,d:10}}};
}

const link = (osm, nodeIds, fields={}) => ({osm, nodeIds, ...fields});

test('mapped widths drive the pavement and lane positions rather than widening narrow streets', () => {
  const campus = fixture([[[-100,0],[0,0],[100,0]]], [link('road',['west','cross','east'],{width:6})], 'cross');
  assert.deepEqual(T.roadStyle(campus,0), {width:6, lanes:2, paint:'two-way'});
  const route = T.buildRoutes(campus).X[0];
  assert.equal(Math.abs(T.carPose(route,20,true).z), 1.5);
  assert.deepEqual(T.roadStyle({roadMeta:[{oneway:-1,lanes:1,width:3.3}]},0), {width:3.3, lanes:1, paint:'one-way'});
});

test('mapped street geometry does not add synthetic portals or join independent node IDs', () => {
  for (const gap of [0, 1]) {
    const campus = fixture([[[-100,0],[0,0],[100,0]], [[0,gap],[0,60]]],
      [link('arterial',['west','cross','east']), link('frontage',['overpass','door'])], 'door');
    assert.deepEqual(T.streetPaths(campus), campus.roads, 'render exactly the clipped OSM polylines');
    const routes = T.buildRoutes(campus).X;
    assert.equal(routes.length + routes.outbound.length, 0, 'nearby or coincident unrelated nodes cannot connect');
  }
  const campus = fixture([[[-100,0],[0,0],[100,0]], [[0,0],[0,60]]],
    [link('arterial',['west','cross','east']), link('frontage',['cross','door'])], 'door');
  const routes = T.buildRoutes(campus).X;
  assert.equal(routes.length, 2);
  assert.equal(routes.outbound.length, 2);
});

test('mapped turn restrictions and reverse oneways apply in both route searches', () => {
  const campus = fixture([[[-100,0],[0,0]], [[0,0],[100,0]], [[0,100],[0,0]], [[0,0],[0,-40]]],
    [link('west',['west','cross'],{oneway:1, turnRestrictions:[{via:'cross',to:['gate'],kind:'no_left_turn'}]}),
      link('east',['cross','east'],{oneway:-1}), link('south',['south','cross'],{oneway:-1}),
      link('gate',['cross','door'])], 'door');
  const routes = T.buildRoutes(campus).X;
  assert.deepEqual(routes.map(r => r.points[0]), [[100,0]]);
  assert.deepEqual(routes.outbound.map(r => r.points.at(-1)), [[0,100]]);
});

test('clipped service alleys may connect streets but are not replay entry portals', () => {
  const campus = fixture([[[-100,0],[0,0],[100,0]], [[0,0],[0,100]]],
    [link('road',['west','cross','east']), link('service',['cross','alley'],{highway:'service'})], 'cross');
  const routes = T.buildRoutes(campus).X;
  assert.equal(routes.length, 2);
  assert.equal(routes.outbound.length, 2);
  assert.ok([...routes, ...routes.outbound].every(r => r.segments.every(s => s.roadIndex !== 1)));
});

test('garage trips use the real Downtown street approaches and never travel wrong-way', () => {
  const campus = window.UCFCampus.downtown;
  assert.equal(campus.roads, streetAsset.core.roads, 'Downtown uses the generated core roads');
  assert.equal(campus.roadMeta, streetAsset.core.roadMeta);
  assert.deepEqual(campus.outerStreets, [streetAsset.south, streetAsset.eastConnector, streetAsset.east]);
  assert.ok(streetAsset.south.roadMeta.some(meta => meta.name === 'West Church Street'));
  assert.ok(streetAsset.east.roadMeta.some(meta => meta.name === 'East Washington Street'));
  const routes = T.buildRoutes(campus);
  for (const [id, frontage] of [['Amelia','Ronald Blocker Avenue'], ['Parramore','North Parramore Avenue']]) {
    const inbound = routes[id], outbound = inbound.outbound;
    assert.ok(inbound.length >= 2 && outbound.length >= 2, id);
    for (const route of [...inbound, ...outbound]) {
      const street = route.segments.filter(s => s.roadIndex !== -1);
      assert.equal(campus.roadMeta[inbound.includes(route) ? street.at(-1).roadIndex : street[0].roadIndex].name, frontage);
      for (const {a,b,roadIndex} of street) {
        const meta = campus.roadMeta[roadIndex];
        assert.ok(meta && !meta.restricted && !meta.highway.startsWith('motorway'), `${id} mapped streets only`);
        const points = campus.roads[roadIndex];
        const follows = points.slice(1).some((end,i) => {
          const start = points[i], dx = end[0]-start[0], dz = end[1]-start[1], len = Math.hypot(dx,dz);
          const liesOn = ([x,z]) => {
            const along = ((x-start[0])*dx+(z-start[1])*dz)/len;
            return Math.abs((x-start[0])*dz-(z-start[1])*dx)/len < .001 && along >= -.001 && along <= len+.001;
          };
          return liesOn(a) && liesOn(b) && (!meta.oneway || meta.oneway*((b[0]-a[0])*dx+(b[1]-a[1])*dz) > 0);
        });
        assert.ok(follows, `${id}: ${meta.osm} (${meta.name}) ${a} → ${b}`);
      }
    }
  }
});

test('named streets meet at the same coordinates across the former district seams', () => {
  const {core,south,eastConnector}=streetAsset;
  function pointsAt(section, name, axis, rim) {
    return new Set(section.roads.flatMap((line,i)=>section.roadMeta[i].name===name ?
      line.filter(p=>p[axis]===rim).map(p=>p.join(',')) : []));
  }
  for (const name of ['West Amelia Street','West Livingston Street','West Robinson Street']) {
    const other = pointsAt(eastConnector,name,0,440);
    assert.ok([...pointsAt(core,name,0,440)].some(p=>other.has(p)), name);
  }
  for (const name of ['Chatham Avenue','North Parramore Avenue','North Terry Avenue']) {
    const other = pointsAt(south,name,1,410);
    assert.ok([...pointsAt(core,name,1,410)].some(p=>other.has(p)), name);
  }
});
