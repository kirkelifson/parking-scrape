const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const THREE = require('./vendor/three.min.js');
const {buildStreetSignals, sceneryTreeScale} = require('./scene.js');

const read = name => readFileSync(join(__dirname,name),'utf8');

test('Main Campus tree size stays in world metres regardless of map extent', () => {
  assert.equal(typeof sceneryTreeScale,'function');
  for (const sample of [0,.25,.5,.75,1]) {
    const scale=sceneryTreeScale(25,true,sample);
    assert.equal(scale,sceneryTreeScale(50,true,sample));
    assert.ok(2.76*scale>=6 && 2.76*scale<=14);
  }
  assert.ok(sceneryTreeScale(25,true,0)<sceneryTreeScale(25,true,1));
});

test('the site keeps replay context in About instead of listing simulated scenery', () => {
  const html = read('index.html');
  assert.doesNotMatch(html,/Vehicle and swan boat routes|Chopper 2 flights|victory fireworks are illustrated/);
  assert.match(html,/<summary>About the replay<\/summary>/);
  assert.match(html,/garage space counts/);
  assert.doesNotMatch(read('app.js'),/Simulated (?:victory party|fan walk|surface parking)/);
  assert.doesNotMatch(read('highway-scene.js'),/Simulated crash ·|Simulated traffic ·/);
});

test('intersection models display one active light and a stop line per approach', () => {
  assert.equal(typeof buildStreetSignals,'function');
  const approaches = [{id:'north',x:10,z:20,dx:0,dz:1,width:7},{id:'east',x:26,z:18,dx:-1,dz:0,width:3.5}];
  const phase = (a,t) => (t<5) === (a.id==='north') ? 'red' : t===5 ? 'amber' : 'green';
  const signs = buildStreetSignals(THREE,approaches,phase);
  assert.equal(signs.records.length,2);
  const active = () => signs.records.map(record=>Object.keys(record.lamps).filter(key=>record.lamps[key].visible));
  signs.update(2);
  assert.deepEqual(active(),[['red'],['green']]);
  signs.update(5);
  assert.deepEqual(active(),[['amber'],['red']]);
  signs.update(7);
  assert.deepEqual(active(),[['green'],['red']]);
  signs.update(2);
  assert.deepEqual(active(),[['red'],['green']]);
  for (const [i,{line}] of signs.records.entries()) {
    const {x,z,dx,dz,width}=approaches[i];
    const bounds = new THREE.Box3().setFromObject(line);
    const size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3());
    assert.ok(Math.abs(center.x-x)<.01 && Math.abs(center.z-z)<.01);
    assert.ok(Math.abs(Math.abs(dx)*size.z+Math.abs(dz)*size.x-width)<.01);
  }
});
