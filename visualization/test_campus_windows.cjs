const {test} = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('./vendor/three.min.js');
const Landscape = require('./landscape.js');
const {lightingPalette} = require('./scene.js');
const {daylight} = require('./replay.js');
const {layoutCampus} = require('./map-layout.js');
const traffic = require('./traffic.js');
global.window = {};
require('./campus.js');
const source = window.UCFCampus.main;
const {campus:{contextBuildings:buildings}} = layoutCampus(source,traffic,Math.max(...source.size)/96);

const evening = Date.UTC(2025,8,16,21)/1000;
const recorder = () => ({walls: [], polygon() {}, quad(...face) {this.walls.push(face);}});
function mappedWindows(id) {
  const walls=recorder(), fixtures=recorder();
  const plan=buildings.find(plan=>plan.id===id);
  assert.ok(plan, `no mapped building ${id}`);
  const panes=Landscape.drawBuildings(THREE,walls,fixtures,[plan],{academic:true});
  return {panes,walls:walls.walls,fixtures:fixtures.walls};
}
function frame(layer,clock) {
  layer.update(clock,lightingPalette(daylight(clock).light).glow);
  const {drawRange:{count},index:{array}}=layer.mesh.geometry;
  return layer.mesh.visible ? Array.from({length:count/6},(_,i)=>array[i*6]/4) : [];
}

test('Main Campus academic windows switch both on and off at staggered replay times', () => {
  for (const id of ['w154245211','r11356655']) { // Business Administration I, Chemistry
    const {panes,walls,fixtures}=mappedWindows(id);
    assert.ok(panes.length>30, `${id} has dynamic façade panes`);
    assert.equal(panes.length,walls.filter(face=>face[4]===0x435e5a).length,'each drawn pane can light up');
    assert.equal(fixtures.length,0,'no static night windows behind the dynamic panes');
    const layer=Landscape.buildBuildingWindows(THREE,panes,{name:'Main Campus lit windows'});
    const first=frame(layer,evening), baseline=new Set(first), changeTimes=[];
    assert.ok(first.length>0 && first.length<panes.length, 'mix of lit and dark windows');
    let previous=first, on=0, off=0;
    for (let minute=3;minute<=60;minute+=3) {
      const current=frame(layer,evening+minute*60);
      const before=new Set(previous), after=new Set(current);
      const added=current.filter(pane=>!before.has(pane)).length;
      const removed=previous.filter(pane=>!after.has(pane)).length;
      if (added || removed) changeTimes.push(minute);
      on+=added;
      off+=removed;
      previous=current;
    }
    assert.ok(on>0 && off>0, 'some rooms light up while others go dark');
    assert.ok(changeTimes.length>=3, 'rooms change at different times');
    assert.ok(previous.some(pane=>!baseline.has(pane)), 'the window arrangement evolves over the hour');
  }
});

test('Main Campus windows hide in daylight and rewind to the same room states', () => {
  const {panes}=mappedWindows('w154245211');
  const layer=Landscape.buildBuildingWindows(THREE,panes);
  const first=frame(layer,evening);
  const version=layer.mesh.geometry.index.version;
  assert.deepEqual(frame(layer,evening+1),first);
  assert.equal(layer.mesh.geometry.index.version,version,'no per-render geometry update');
  assert.notDeepEqual(frame(layer,evening+5*3600),first,'the pattern changes overnight');
  assert.deepEqual(frame(layer,evening+15*3600),[]);
  assert.equal(layer.mesh.visible,false);
  assert.notDeepEqual(frame(layer,evening+24*3600),first,'the following night differs');
  assert.deepEqual(frame(layer,evening),first,'rewind restores the same pattern');
  const rebuilt=Landscape.buildBuildingWindows(THREE,mappedWindows('w154245211').panes);
  assert.deepEqual(frame(rebuilt,evening),first,'rebuilding the campus does not reseed it');
});

test('nonacademic campus buildings keep their static night windows', () => {
  const {panes,fixtures}=mappedWindows('w154739799'); // Brevard Hall dormitory
  assert.equal(panes.length,0);
  assert.ok(fixtures.length>0);
});
