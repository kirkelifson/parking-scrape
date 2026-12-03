const {test} = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('./vendor/three.min.js');
const Landscape = require('./landscape.js');
const {signedArea, polygonOverlapArea} = require('./map-layout.js');
const detail = require('./campus-detail.js');

const rect = (x,z,w,h) => [[x,z],[x+w,z],[x+w,z+h],[x,z+h]];
const recorder = () => {
  const roofs=[], walls=[], boxes=[];
  return {roofs,walls,boxes,polygon: (...p)=>roofs.push(p),quad: (...p)=>walls.push(p),box: (...p)=>boxes.push(p)};
};
const fixture = ({water=[], mall=[], reflecting=rect(70,70,12,8)}={}) => ({water,mall,reflecting,woods:[],parking:[],
  plazas:[],fields:[],paths:[], memorial:[100,100]});
const render = (data, art=recorder()) => Landscape.draw(THREE,art,data,[2400,2400],[0,0]);

test('irregular water blocks canopy reach along a diagonal, not just at four probe points', () => {
  const lake = [[2.3,2.6],[3.8,2.4],[5.1,2.6],[5.2,4],[3.7,3.2],[2.9,4.1]];
  const landscape = render(fixture({water:[['lake',lake]]}));
  assert.equal(landscape.reserved(0,0,4), true, 'a dry center may still have canopy over water');
  assert.equal(landscape.reserved(0,0,3), false, 'a clear canopy in the expanded bounding box is still allowed');
  assert.equal(landscape.reserved(3,2.7), true, 'water excludes even zero-radius placement');
});

test('the clearance also follows all real lake edges and the reflecting pond', () => {
  const landscape = render(detail);
  for (const points of [...detail.water.map(([,p])=>p),detail.reflecting]) {
    for (const [i,[x,z]] of points.entries()) {
      const [a,b]=points[(i+1)%points.length], dx=a-x, dz=b-z, l=Math.hypot(dx,dz);
      if (l<1) continue;
      const outward = Math.sign(signedArea(points));
      const p=[(x+a)/2+outward*dz*1.9/l,(z+b)/2-outward*dx*1.9/l];
      assert.ok(landscape.reserved(...p,2),p.join(','));
    }
  }
  assert.ok(landscape.reserved(1000,1000,20) === false);
});

test('Student Union decks follow all three mapped branches and grade down at their approaches', () => {
  const art=recorder(), landscape=render(detail,art);
  const branches=detail.paths.filter(([kind,points])=>kind==='boardwalk' && points.every(([x,z])=>x>-60&&x<160&&z>-65&&z<60));
  assert.equal(branches.length,3);
  for(const [,points] of branches) {
    const i=Math.floor(points.length/2)-1, [a,b]=points.slice(i,i+2);
    const mid=a.map((n,j)=>(n+b[j])/2);
    assert.ok(landscape.deckHeight(...mid)>.45,`raised deck at ${mid}`);
    assert.ok(landscape.deckHeight(...points[0])<.1,'walk-on approach starts at grade');
    assert.ok(landscape.deckHeight(...points.at(-1))<.1,'walk-off approach ends at grade');
    assert.ok(landscape.reserved(...mid,0),'scenery cannot grow on deck');
  }
  assert.equal(landscape.deckHeight(200,0),0);
  assert.ok(art.walls.some(([a,b])=>a[1]>1.3&&b[1]>1.3 && a[0]<150 && a[2]<60),'rails above the deck');
});

test('the Cypress Dome places tall varied trees around, not on, the walk and pond', () => {
  const art=recorder(), landscape=render(detail), trees=landscape.drawCypress(art,landscape.reserved);
  assert.ok(trees.length>=36);
  assert.ok(trees.some(p=>p.x<0) && trees.some(p=>p.x>86),'canopy on both arms of the wetland');
  assert.ok(trees.some(p=>p.height>13) && trees.some(p=>p.height<10),'not a uniform grove');
  assert.ok(art.walls.every(f=>f.slice(0,4).every(([,y])=>y<=15.5)),'grove does not tower over academic buildings');
  assert.ok(trees.every(p=>!landscape.reserved(p.x,p.z,p.radius)),'full canopy clears water and paths');
  assert.ok(art.walls.length>trees.length*12,'model tapered trunks and layered foliage');
  const neighbors=trees.filter(a=>trees.some(b=>a!==b&&Math.hypot(a.x-b.x,a.z-b.z)<.8*(a.radius+b.radius)));
  assert.ok(neighbors.length>trees.length*.65,'most crowns form a joined canopy rather than isolated trees');
});

test('hand-placed Memory Mall palms also skip water within the reach of their fronds', () => {
  const mall=[rect(-3,-3,6,6)], p = [7.71,37.62];
  const nearPalm = art => art.boxes.some(([x,,z,,,,color])=>color===0x9b8461 && Math.hypot(x-p[0],z-p[1])<.01);
  const dry = recorder(), wet = recorder();
  render(fixture({mall}),dry);
  render(fixture({mall,water:[['lake',rect(p[0]+1.5,p[1]+1.5,1,1)]]}),wet);
  assert.ok(nearPalm(dry), 'the trunk would normally be dry');
  assert.equal(nearPalm(wet), false, 'the fronds would extend over water');
});

test('mapped building meshes follow angled walls and do not roof over courtyards', () => {
  const polygon = [[0,-20],[18,-2],[8,8],[12,12],[1,23],[-22,0]];
  const holes = [rect(-4,-1,5,4)];
  const art=recorder(), lamps=recorder();
  Landscape.drawBuildings?.(THREE,art,lamps,[{id:'w100', height:13, levels:4, kind:'university', polygon,holes}]);
  assert.ok(art.roofs.length, 'build mapped roof triangles');
  const expected = Math.abs(signedArea(polygon)) - Math.abs(signedArea(holes[0]));
  const covered = art.roofs.reduce((sum,[tri,y])=>{
    assert.equal(y,13);
    assert.ok(signedArea(tri)<0, 'upward-facing roof');
    assert.ok(polygonOverlapArea(tri,holes[0])<.001, 'leave courtyard uncovered');
    return sum + Math.abs(signedArea(tri));
  },0);
  assert.ok(Math.abs(covered-expected)<.001);
  assert.ok(art.walls.some(([a,b])=>a[0]===0 && a[2]===-20 && b[0]===18 && b[2]===-2 ||
    b[0]===0 && b[2]===-20 && a[0]===18 && a[2]===-2), 'full-height articulated wall runs along a mapped diagonal');
  assert.ok(lamps.walls.length>0, 'render a small selection of dusk windows in the shared lighting layer');
});

function towerFrame(geometry) {
  const {count}=geometry.drawRange, {array}=geometry.index;
  assert.equal(count%6,0);
  return Array.from({length:count/6},(_,i)=>array[i*6]);
}

test('Downtown towers mix lit and dark windows across the actual floors, and suites change at different times', () => {
  const {buildings}=require('./downtown-detail.js');
  for (const name of ['City National Bank of Florida','Sky House']) {
    const plan=buildings.find(b=>b.name===name), day=recorder(), lamps=recorder();
    const panes=Landscape.drawBuildings(THREE,day,lamps,[plan],{downtown:true});
    const {mesh,update}=Landscape.buildTowerWindows(THREE,panes);
    const {geometry}=mesh, positions=geometry.getAttribute('position'), colors=geometry.getAttribute('color');
    const windows=day.walls.filter(w=>w[4]===0x435e5a);
    const evening=Date.UTC(2025,8,16,21)/1000;
    update(evening,1);
    const first=towerFrame(geometry), ratio=first.length/windows.length;
    assert.ok(ratio>.16 && ratio<.55, `${name}: ${(ratio*100).toFixed(1)}% of panes lit`);
    assert.ok(new Set(first.map(i=>colors.getX(i))).size>=3, `${name}: varied indoor lighting`);
    assert.ok(new Set(first.map(i=>positions.getY(i))).size>=12, `${name}: lights on different floors`);
    const version=geometry.index.version;
    update(evening+1,1);
    assert.equal(geometry.index.version,version, 'no rebuild each render frame');

    update(evening+1800,1);
    const later=new Set(towerFrame(geometry)), initial=new Set(first);
    const switchedOff=first.filter(i=>!later.has(i)).length;
    const switchedOn=[...later].filter(i=>!initial.has(i)).length;
    assert.ok(switchedOff>=5 && switchedOn>=5, `${name}: rooms switch both on and off in half an hour`);
    assert.ok(switchedOff<first.length/2, `${name}: most occupied rooms stay lit over a short interval`);
    update(evening+6*3600,1);
    assert.ok(towerFrame(geometry).length<first.length, `${name}: fewer lights after midnight`);
    update(evening+86400,1);
    assert.notDeepEqual(towerFrame(geometry),first, `${name}: no identical every-night repeat`);
    update(evening+15*3600,0);
    assert.equal(mesh.visible,false,'not visible during daylight');
    update(evening,1);
    assert.equal(mesh.visible,true);
    assert.deepEqual(towerFrame(geometry),first,'rewind restores the exact configuration');
    const repeat=recorder();
    const rebuilt=Landscape.buildTowerWindows(THREE,Landscape.drawBuildings(THREE,recorder(),repeat,[plan],{downtown:true}));
    rebuilt.update(evening,1);
    assert.deepEqual(towerFrame(rebuilt.mesh.geometry),first, 'light layout remains stable when rebuilding the scene');
  }
});
