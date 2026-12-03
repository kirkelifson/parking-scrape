const {test} = require('node:test');
const assert = require('node:assert/strict');
const traffic = require('./traffic.js');
const greek = require('./greek.js');
const {layoutCampus, signedArea, polygonOverlapArea, buildingOverlapArea} = require('./map-layout.js');
global.window = {};
require('./campus.js');

const source = window.UCFCampus.main;
const prepare = campus => layoutCampus(campus, traffic, Math.max(...campus.size)/96);
const quad = ([x,z,w,d]) => [[x-w/2,z-d/2],[x+w/2,z-d/2],[x+w/2,z+d/2],[x-w/2,z+d/2]];
const find = id => source.detail.buildings.find(building => building.id === id);

test('Main Campus replaces ordinary placeholders with mapped angled building plans', () => {
  const {campus} = prepare(source);
  const plans = campus.contextBuildings ?? [];
  const mapped = find('w154245211');
  const rendered = plans.find(p => p.id === mapped.id);
  assert.ok(rendered, 'Business Administration I renders from its own mapped footprint');
  assert.deepEqual(rendered.polygon, mapped.polygon);
  assert.equal(rendered.height, 12.4);
  assert.ok(rendered.polygon.some(([x,z],i) => {
    const [a,b] = rendered.polygon[(i+1)%rendered.polygon.length];
    return Math.abs(a-x)>5 && Math.abs(b-z)>5;
  }), 'keep diagonal facade alignment');
  assert.ok(Math.abs(signedArea(rendered.polygon)) < rendered.bounds[2]*rendered.bounds[3]*.75, 'do not fill recesses');
  assert.ok(plans.length >= 145, 'replace the bulk of Main Campus with source geometry');
  assert.ok(campus.buildings.every(b => polygonOverlapArea(rendered.polygon, quad(b)) < .01), 'no duplicate underlying box');
});

test('courtyards remain open without replacing the dedicated Main Campus models', () => {
  const {campus} = prepare(source);
  const plans = campus.contextBuildings ?? [];
  const chemistry = plans.find(p => p.id === 'r11356655');
  assert.ok(chemistry, 'Chemistry Building is not replaced by a box');
  assert.deepEqual(chemistry.holes, find(chemistry.id).holes);
  const [x,z] = chemistry.holes[0].reduce(([x,z],[a,b], _, points) => [x+a/points.length,z+b/points.length], [0,0]);
  assert.ok(buildingOverlapArea(chemistry, quad([x,z,.4,.4])) < .001, 'do not reserve empty courtyard as wall');
  assert.equal(greek.housesFor(campus).length, 3);
  assert.ok(greek.housesFor(campus).every(house => plans.every(plan => buildingOverlapArea(plan, quad(house.building)) < .01)));
  assert.ok(plans.every(p => p.id !== 'w157938230' && p.id !== 'r2114002'));
  assert.equal(Object.keys(campus.landmarks).length, 6);
});

test('mapped building footprints do not occupy rendered street, approach or pocket corridors', () => {
  const {campus, corridors} = prepare(source);
  const plans = campus.contextBuildings ?? [];
  assert.ok(plans.length);
  for (const plan of plans) for (const {kind,area} of corridors) assert.ok(buildingOverlapArea(plan,area) < .001, `${plan.id} ${kind}`);
});

test('a wing is shaved only where multiple overlapping road shoulders conflict with its footprint', () => {
  const polygon = [[-18,4],[15,4],[15,20],[9,25],[-12,25],[-18,20]];
  const fit = prepare({size:[160,160], roads:[[[-80,0],[80,0]], [[-15,2],[80,2]]], garages:{}, buildings:[[0,14,33,21,13]],
    detail:{buildings:[{id:'w1',polygon,bounds:[0,14,33,21]}]}});
  const [plan] = fit.campus.contextBuildings ?? [];
  assert.ok(plan, 'retain the mapped wing rather than discarding the structure');
  assert.ok(fit.corridors.filter(({area}) => polygonOverlapArea(polygon,area) > .01).length >= 2);
  assert.ok(fit.corridors.every(({area}) => buildingOverlapArea(plan,area) < .001));
  assert.ok(Math.abs(signedArea(plan.polygon)) > .75*Math.abs(signedArea(polygon)));
  assert.ok(plan.polygon.some(([x,z])=>x===9 && z===25), 'retain unaffected mapped corners');
});
