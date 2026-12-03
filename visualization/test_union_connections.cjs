const {test} = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('./vendor/three.min.js');
const Landscape = require('./landscape.js');
const detail = require('./campus-detail.js');
const {points,walks} = require('./campus-pedestrian-map.js');
const {roadArea,roadBands} = require('./map-layout.js');
const Traffic = require('./traffic.js');
global.window = {};
require('./campus.js');
const {main} = window.UCFCampus;

const same = ([x,z],[a,b]) => x===a && z===b;
function mappedWalk(start,end) {
  const way = walks.find(w=>same(points[w[0]],start) && same(points[w.at(-1)],end));
  assert.ok(way,`mapped way ${start} → ${end}`);
  return way.map(i=>points[i]);
}
function contains(p,ring) {
  return ring.every(([x,z],i)=>{
    const [a,b]=ring[(i+1)%ring.length];
    return (a-x)*(p[1]-z)-(b-z)*(p[0]-x)<=1e-8;
  });
}
const interpolate = (a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
function *samples(points) {
  for(let i=1;i<points.length;i++) {
    const a=points[i-1], b=points[i], n=Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])*4);
    for(let j=0;j<=n;j++) yield interpolate(a,b,j/n);
  }
}
function render() {
  const strips=[], decks=[];
  const art={polygon:(p,y)=>{if(p.length===4 && y>=.05 && y<.12) strips.push([p,y]);},box(){},quad(){}};
  const landscape=Landscape.draw(THREE,art,detail,main.size,[0,0],new Set(),[],{
    box(){},quad:(...p)=>decks.push(p)
  });
  return {landscape,strips,decks};
}

// Exact local endpoints of OSM ways 1562070216, 964569218 and 964569219.
const boardwalkEnd=[145.8,53.8], curb=[154.8,54.6], oppositeCurb=[164.6,56];

test('the eastern deck meets continuous, reserved pavement up to the mapped Pegasus Drive sidewalk', () => {
  const {landscape,strips,decks}=render();
  const approach=mappedWalk(curb,boardwalkEnd);
  assert.ok(decks.length && Math.abs(landscape.deckHeight(...boardwalkEnd)-.061)<.001);
  for (const p of samples(approach)) {
    assert.ok(strips.some(([ring,y])=>Math.abs(y-.061)<.02 && contains(p,ring)),`paved landing at ${p}`);
    assert.ok(landscape.reserved(...p,0),`reserve landing at ${p}`);
  }
});

test('both Pegasus Drive sidewalks follow the unsimplified curb bends without paving across the road', () => {
  const {strips}=render();
  const near=mappedWalk([53.9,156.9],[282.9,36.5]);
  const far=mappedWalk([282.6,47.5],[107.8,148.3]);
  assert.ok(near.some(p=>same(p,curb)) && far.some(p=>same(p,oppositeCurb)));
  const roads=Traffic.streetPaths(main);
  const index=roads.findIndex(p=>p.some(v=>same(v,[160.5,46.5])));
  assert.ok(index>=0);
  const road=roads[index], {pavement}=roadBands(Traffic.roadStyle(main,index));
  const lanes=road.slice(1).map((b,i)=>roadArea(road[i],b,pavement.width,pavement.extend,main.size));
  for (const path of [near,far]) for (const p of samples(path)) {
    // The stylized road can cover the inner edge of a mapped curb strip.
    if(lanes.some(ring=>contains(p,ring))) continue;
    assert.ok(strips.some(([ring])=>contains(p,ring)),`continuous curb at ${p}`);
  }
  for (const p of [[159.9,55.1],[173.6,41.2]]) {
    assert.ok(lanes.some(ring=>contains(p,ring)),`road control at ${p}`);
    assert.ok(!strips.some(([ring])=>contains(p,ring)),`keep road center unpainted at ${p}`);
  }
});

test('the small paved branch on the east side joins its shared sidewalk node', () => {
  const {strips,landscape}=render();
  // OSM way 1562070212 shares its middle vertex with way 334082506.
  const branch=mappedWalk(oppositeCurb,[175.1,74]);
  const junction=[167.2,60.7];
  assert.ok(branch.some(p=>same(p,junction)));
  for (const p of samples(branch)) {
    assert.ok(strips.some(([ring])=>contains(p,ring)),`branch pavement at ${p}`);
    assert.ok(landscape.reserved(...p,0),`reserve branch at ${p}`);
  }
});
