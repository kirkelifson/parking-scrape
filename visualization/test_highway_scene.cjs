const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const THREE = require('./vendor/three.min.js');
const ParkingHighway = require('./highway.js');
const ParkingTraffic = require('./traffic.js');
// The unrelated helicopter placards need a browser canvas.
const ParkingWesh = {buildChopper:()=>({group:new THREE.Group(),update:()=>null,flash:()=>false})};
const context = {ParkingHighway, ParkingTraffic, ParkingWesh};
const HighwayScene = vm.runInNewContext(fs.readFileSync(path.join(__dirname,'highway-scene.js'),'utf8')+';ParkingHighwayScene',context);

function build(groundRoads) {
  const boxes=[], quads=[];
  const makeBatch=()=>({box:(...args)=>boxes.push(args),quad:(...args)=>quads.push(args),
    mesh:()=>new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial())});
  const scene=HighwayScene.build(THREE,makeBatch,makeBatch,()=>new THREE.Group(),(mesh,p,y)=>{
    mesh.position.set(p.x,y,p.z);
    mesh.rotation.set(-(p.pitch??0),Math.atan2(p.dx,p.dz),0,'YXZ');
    mesh.visible=p.opacity>0;
  },groundRoads);
  return {boxes, quads, scene};
}

function incidentScene(day,hour,roadId) {
  const event=ParkingHighway.incidentAt(Date.UTC(2025,8,day,hour)/1000);
  assert.equal(event?.road,roadId);
  const {scene}=build([]);
  const incident=scene.group.getObjectByName('Simulated 408 incident');
  const wrecks=incident.children.filter(car=>car.getObjectByName('Wreck hazard lights'));
  assert.equal(wrecks.length,2);
  const sample=age=>{
    scene.update(event.start+age,0);
    scene.group.updateMatrixWorld(true);
    return wrecks.map(car=>{
      assert.ok(incident.visible && car.visible,`${roadId} at ${age}s: both wreck cars must be visible`);
      assert.ok(car.matrixWorld.elements.every(Number.isFinite),`${roadId} at ${age}s: finite wreck transform`);
      return {position:car.getWorldPosition(new THREE.Vector3()),yaw:car.rotation.y};
    });
  };
  return {event, scene, incident, sample};
}

function contains(quad, {x,z}) {
  const sides=quad.map(([a,,b],i)=> {
    const [c,,d]=quad[(i+1)%quad.length];
    return (c-a)*(z-b)-(d-b)*(x-a);
  });
  return sides.every(v=>v>0)||sides.every(v=>v<0);
}

test('the I-4 northbound added lane has pavement and the South Street join has no guardrail', () => {
  const {quads}=build([]), north=ParkingHighway.create().roads.find(r=>r.id==='I4-North');
  const outside=north.pose(north.length-96,8.4);
  assert.ok(quads.some(q=>q[4]===0x3d4850 && contains(q.slice(0,4),outside)), 'lane is painted on the same deck it drives on');
  const sidewalkBarriers=quads.filter(q=>q[4]===0x8c9996 && q.slice(0,4).every(([x,y,z])=>x>425&&x<518&&z>1170&&z<1218&&y<1.1));
  assert.equal(sidewalkBarriers.length,0,'no tall bridge rail at the grade-level intersection');
});

test('piers use the supplied surface streets without leaving long unsupported spans', () => {
  const piers=({boxes})=>boxes.filter(b=>b[6]===0x828e84);
  const before=piers(build([]));
  const center=before.find(([x,,z])=>x>380&&x<400&&z>-275&&z<0);
  assert.ok(center,'a normal support exists on the approach to the Amelia underpass');
  const [x,,z]=center;
  const after=piers(build([[[x-180,z],[x+180,z]]]));
  assert.ok(after.every(([,,b])=>Math.abs(b-z)>=9),'no pier intersects the mapped crossing');
  assert.ok(after.some(([a,,b])=>Math.abs(a-x)<4&&Math.abs(b-z)<27),'place a support nearby instead of dropping the span');
});

test('a flyover branch does not drive through the parent deck guardrail', () => {
  const {quads}=build([]), branch=ParkingHighway.create().roads.find(r=>r.id==='I4-to-408-East');
  const rail=quads.filter(q=>q[4]===0x8c9996);
  const side=(a,b,p)=>(b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x);
  for(let s=0;s<40;s+=2) {
    const a=branch.pose(s), b=branch.pose(s+2);
    assert.ok(!rail.some(([[x,y,z],[u,,v]])=>{
      if(Math.abs(y-a.y)>3) return false;
      const p={x,z}, q={x:u,z:v};
      return side(p,q,a)*side(p,q,b)<0 && side(a,b,p)*side(a,b,q)<0;
    }),'reserved lane through the gore needs an open guardrail');
  }
});

const incidentFixtures=[[19,15,'408-East'],[20,16,'408-West']];

test('the SR 408 wreck run-up covers normal traffic distance over the full lead-in', () => {
  for(const [day,hour,roadId] of incidentFixtures) {
    const {event, scene, incident, sample}=incidentScene(day,hour,roadId);
    scene.update(event.start-331,0);
    assert.equal(incident.visible,false);
    const start=sample(-330), next=sample(-300);
    assert.equal(scene.state.event,null);
    const impact=sample(0);
    assert.deepEqual(scene.state.event,event);
    for(const [i, {position}] of start.entries()) {
      const speed=position.distanceTo(next[i].position)/30;
      assert.ok(speed>.13 && speed<.148,`${roadId} wreck ${i} approaches at ${speed} m/replay sec`);
      const meters=position.distanceTo(impact[i].position);
      const [min,max]=i===0?[48,49]:[44.5,45.5];
      assert.ok(meters>min && meters<max,`${roadId} wreck ${i} approaches over ${meters} m`);
    }
    scene.update(event.clear,0);
    assert.equal(incident.visible,false);
    assert.equal(scene.state.event,null);
  }
});

test('SR 408 impact is continuous and the wrecks skid forward over the settling window', () => {
  for(const [day,hour,roadId] of incidentFixtures) {
    const {event, sample}=incidentScene(day,hour,roadId);
    const before=sample(-.001), impact=sample(0), after=sample(.001);
    const first=sample(1), middle=sample(45), end=sample(90);
    const road=ParkingHighway.create().roads.find(r=>r.id===roadId);
    const {dx,dz}=road.pose(event.distance);
    for(const [i, {position,yaw}] of impact.entries()) {
      for(const side of [before[i],after[i]]) {
        assert.ok(position.distanceTo(side.position)<.001,'no position jump at impact');
        assert.ok(Math.cos(yaw-side.yaw)>.999999,'no yaw jump at impact');
      }
      const forward=pose=>(pose.position.x-position.x)*dx+(pose.position.z-position.z)*dz;
      const skid=forward(end[i]);
      const [min,max]=i===0?[4.9,5.2]:[2.7,3.1];
      assert.ok(skid>min && skid<max,`${roadId} wreck ${i} skids ${skid} m by 90s`);
      const midway=forward(middle[i]);
      assert.ok(forward(first[i])>0 && forward(first[i])<midway);
      assert.ok(midway>skid*.45 && midway<skid*.55);
    }
    assert.deepEqual(sample(91),end,'the wrecks stop moving when they settle');
  }
});
