const {test} = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('./vendor/three.min.js');
const {buildEngineeringCenter} = require('./scene.js');
const landscape = require('./landscape.js');
const {buildingOverlapArea, layoutCampus, signedArea} = require('./map-layout.js');
const traffic = require('./traffic.js');
global.window = {};
require('./campus.js');

const source = window.UCFCampus.main;
const {campus, corridors} = layoutCampus(source, traffic, Math.max(...source.size)/96);
const plan = campus.contextBuildings.find(p => p.id === 'w154245241');
const ray = (mesh, position, direction) => new THREE.Raycaster(new THREE.Vector3(...position),
  new THREE.Vector3(...direction).normalize()).intersectObject(mesh)[0];
const rgb = (mesh, hit) => Array.from(mesh.geometry.attributes.color.array.slice(hit.face.a*3,hit.face.a*3+3));

test('no legacy schematic building blocks the north glass facade', () => {
  assert.ok(!campus.buildings.some(([x,z])=>Math.hypot(x-295.95,z-216.2)<8),
    'the mapped HEC replaces the old frontage block');
});

test('HEC preserves its fitted outline and open rear recess, with taller wings than its curtain wall', () => {
  const {mesh} = buildEngineeringCenter(THREE, plan, landscape);
  const mapped = source.detail.buildings.find(p => p.id === plan.id);
  assert.ok(Math.abs(signedArea(plan.polygon)/signedArea(mapped.polygon)) > .99);
  assert.ok(corridors.every(({area}) => buildingOverlapArea(plan, area) < .001));
  const roof = (x,z) => ray(mesh,[x,40,z],[0,-1,0])?.point.y;
  const main = roof(280,235);
  assert.ok(main > 14 && main < 19, 'four-storey glass body');
  assert.ok(roof(247,241) > main, 'raised western brick end');
  assert.ok(roof(320,224) > main + 3, 'raised canopy on the eastern end');
  assert.equal(roof(271,256), undefined, 'no roof over the rear notch');
  assert.equal(roof(259,219), undefined, 'no bounding box over the front lawn');
});

test('HEC focus faces the curved, four-storey blue glass facade and contrasting brick end', () => {
  const {mesh, bounds} = buildEngineeringCenter(THREE, plan, landscape);
  const toward = [-Math.sin(bounds.yaw), 0, -Math.cos(bounds.yaw)];
  assert.ok(toward[1] === 0 && toward[2] > .9, 'camera looks from the lawn north of the building');
  for (const x of [258, 270, 285]) for (const y of [2.7,6.3,10.2,14.3]) {
    const hit = ray(mesh,[x,y,207],toward);
    assert.ok(hit, `glass hit at ${x},${y}`);
    const [r,g,b] = rgb(mesh,hit);
    assert.ok(b > r*1.3 && g > r*1.3, `blue glazing at ${x},${y}`);
  }
  const wing = ray(mesh,[237,12.7,218],toward);
  assert.ok(wing);
  const [r,g,b] = rgb(mesh,wing);
  assert.ok(r > g && g > b, 'warm brick at the west wing');
});

test('HEC canopy fits over the mapped east wing', () => {
  const {mesh} = buildEngineeringCenter(THREE, plan, landscape);
  const vertices = mesh.geometry.attributes.position;
  for (let i=0; i<vertices.count; i++) {
    if (vertices.getY(i)<19) continue;
    const x=vertices.getX(i), z=vertices.getZ(i);
    assert.ok(buildingOverlapArea(plan,[[x-.01,z-.01],[x+.01,z-.01],[x+.01,z+.01],[x-.01,z+.01]]) > .00039,
      `canopy at ${x},${z} stays within the outline`);
  }
});

test('HEC rooms light actual glazing at different times and rewind consistently', () => {
  const {mesh,panes} = buildEngineeringCenter(THREE, plan, landscape);
  assert.ok(panes?.length > 24);
  const lights = landscape.buildBuildingWindows(THREE,panes);
  const sample = seconds => {
    lights.update(seconds,1);
    return Array.from(lights.mesh.geometry.index.array.slice(0,lights.mesh.geometry.drawRange.count));
  };
  const first = sample(22*3600), later = sample(23*3600);
  assert.ok(first.length > 0 && first.length < panes.length*6);
  assert.notDeepEqual(later,first);
  assert.deepEqual(sample(22*3600),first);
  const corners = panes.flatMap(pane=>pane.corners);
  const roofHeight = mesh.geometry.boundingBox.max.y;
  assert.ok(corners.every(([,y])=>y>0 && y<roofHeight));
  lights.update(12*3600,0);
  assert.equal(lights.mesh.visible,false);
});