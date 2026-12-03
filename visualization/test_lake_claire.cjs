const {test} = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('./vendor/three.min.js');
const LakeClaire = require('./lake-claire.js');
global.window={};
require('./campus.js');
const detail=window.UCFCampus.main.detail;

const pointInside=(p,polygon)=>polygon.reduce((hit,a,i)=>{
  const b=polygon[(i+1)%polygon.length];
  return (a[1]>p[1])!==(b[1]>p[1]) && p[0]<a[0]+(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1]) ? !hit : hit;
},false);
const shoreDistance=(polygon,[x,z])=>{
  let best=Infinity;
  for(let i=0;i<polygon.length;i++) {
    const [ax,az]=polygon[i],[bx,bz]=polygon[(i+1)%polygon.length],dx=bx-ax,dz=bz-az;
    const t=Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz||1)));
    best=Math.min(best,Math.hypot(x-ax-dx*t,z-az-dz*t));
  }
  return best;
};

const lake=detail.water.filter(([kind])=>kind==='lake')
  .map(([,polygon])=>{
    const xs=polygon.map(p=>p[0]), zs=polygon.map(p=>p[1]);
    return {polygon, area:(Math.max(...xs)-Math.min(...xs))*(Math.max(...zs)-Math.min(...zs))};
  }).sort((a,b)=>b.area-a.area)[0].polygon;
const hour=3600, weekday=Date.UTC(2025,8,16)/1000;
const model=LakeClaire.create(lake);

test('the biggest main-campus lake carries daytime kayakers', () => {
  const noon=model.at(weekday+12*hour);
  assert.ok(noon.length>=4, 'several kayakers are out at midday');
  for(const p of noon) {
    assert.ok(pointInside([p.x,p.z],lake),'a kayaker drifted onto shore');
    assert.ok(shoreDistance(lake,[p.x,p.z])>5,`${p.x},${p.z}: hull too close to the reeds`);
    assert.ok(Number.isFinite(p.yaw),'kayaks point along their course');
  }
  const later=model.at(weekday+12*hour+20*60);
  assert.ok(later.length>=4&&later[0]&&later.some((p,i)=>Math.hypot(p.x-noon[i].x,p.z-noon[i].z)>1),'kayaks wander the lake');
  assert.deepEqual(model.at(weekday+4*hour),[],'dawn is too early for the boathouse');
  assert.deepEqual(model.at(weekday+21*hour),[],'kayaks are racked after dusk');
  assert.deepEqual(model.at(NaN),[]);
});

test('midday kayakers stay docked on weekends and during spring break', () => {
  const saturday = Date.UTC(2025, 8, 20, 12) / 1000;
  const springBreakMonday = Date.UTC(2025, 2, 17, 12) / 1000;
  assert.deepEqual(model.at(saturday), [], 'Saturday within the fall term');
  assert.deepEqual(model.at(springBreakMonday), [], 'Monday during spring break');
});

test('kayak hulls render on the Lake Claire surface and hide at night', () => {
  const boxes=[], groups=[];
  const makeBatch=()=>({box:(...args)=>boxes.push(args),quad(){},polygon(){},
    mesh:()=>{const g=new THREE.Group();groups.push(g);return g;}});
  const lake3=LakeClaire.build(THREE,makeBatch,lake);
  assert.ok(lake3.group.name.startsWith('Lake Claire kayakers'));
  lake3.update(weekday+12*hour,1);
  assert.ok(lake3.group.visible);
  assert.equal(lake3.group.children.filter(g=>g.visible).length,5,'the full fleet is on the water');
  lake3.update(weekday+4*hour,1);
  assert.equal(lake3.group.visible,false,'no kayaks before the sun');
  lake3.update(weekday+12*hour,0);
  assert.equal(lake3.group.visible,false,'update still answers with the fleet parked');
});
