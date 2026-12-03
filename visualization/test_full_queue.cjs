const {test} = require('node:test');
const assert = require('node:assert/strict');
const traffic = require('./traffic.js');
const {layoutCampus, interiorsOverlap, polygonOverlapArea} = require('./map-layout.js');
global.window = {};
require('./campus.js');

const main = window.UCFCampus.main;
const getLayout = s => layoutCampus(s, traffic, Math.max(...s.size)/96);

test('a right-angle turn cuts a smooth arc instead of following a sharp centerline kink', () => {
  const route = {total:60, segments:[
    {a:[-30,0],b:[0,0],len:30,start:0,dx:1,dz:0,lane:0},
    {a:[0,0],b:[0,30],len:30,start:30,dx:0,dz:1,lane:0}]};
  const apex = traffic.carPose(route,30,true);
  assert.ok(apex.x < -1 && apex.z > 1);
  let yaw = 0;
  for (let s=16;s<=44;s+=.25) {
    const {dx,dz} = traffic.carPose(route,s,true);
    const next = Math.atan2(dz,dx);
    assert.ok(next >= yaw-1e-8 && next-yaw < .07);
    yaw = next;
  }
  assert.equal(yaw, Math.PI / 2);
});

test('a full garage keeps a real line with stable identities while outbound cars pass safely', () => {
  const {routes} = getLayout(main);
  const sim = traffic.createJourneys({A:routes.A});
  const queues = new Map(), pass = new Set();
  let closePass = false;
  for (let t=0; t<8100; t+=30) {
    if (t%900===0 && t<2700) sim.add(t,{A:[100,100,0,40]});
    const cars = sim.at(t).filter(c => c.opacity>.03);
    const lined = cars.filter(c => c.queue);
    for (const c of lined) {
      assert.ok(c.waiting, 'full-queue cars hold near entrance');
      if (!queues.has(c.key)) queues.set(c.key, []);
      queues.get(c.key).push(c);
    }
    for (const [i,a] of cars.entries()) {
      if (a.direction==='out') {
        pass.add(a.key);
        closePass ||= lined.some(b => Math.hypot(b.x-a.x,b.z-a.z)<9);
      }
      for (const b of cars.slice(0,i)) assert.ok(traffic.separation(a,b)>=-.03);
    }
  }
  assert.ok(queues.size>=2 && queues.size<=3);
  assert.ok([...queues.values()].every(list=>list.length>140 && Math.hypot(list[0].x-list.at(-1).x,list[0].z-list.at(-1).z)>.5));
  assert.ok(pass.size>2 && closePass, 'departures can get past the held queue');
});

test('one available space admits the front car and the rest creep forward without respawning', () => {
  const {routes} = getLayout(main);
  const sim = traffic.createJourneys({A:routes.A});
  sim.add(0,{A:[100,100,0,0]});
  const resting=sim.at(900).filter(c=>c.queue).sort((a,b)=>b.progress-a.progress);
  assert.ok(resting.length>=2);
  let frontAtDoor=false, followingAdvanced=false;
  for(let t=900;t<2700;t+=15) {
    if(t%900===0) sim.add(t,{A:[99,100,0,0]});
    const a=sim.at(t), leader=a.find(c=>c.key===resting[0].key), follower=a.find(c=>c.key===resting[1].key);
    frontAtDoor ||= Boolean(leader?.progress>.99);
    followingAdvanced ||= Boolean(follower?.waiting && follower.progress>resting[1].progress+.0015);
    for (const [i,c] of a.entries()) for (const b of a.slice(0,i)) assert.ok(traffic.separation(c,b)>=-.03);
  }
  assert.ok(frontAtDoor && followingAdvanced, {frontAtDoor,followingAdvanced});
  assert.deepEqual(sim.at(2699).filter(c=>c.queue).map(c=>c.key).sort(),resting.slice(1).map(c=>c.key).sort());
});

test('the original queue enters even when measured occupancy stays full', () => {
  for (const source of Object.values(window.UCFCampus)) {
    const {routes} = getLayout(source);
    for (const [id,paths] of Object.entries(routes)) {
      const sim=traffic.createJourneys({[id]:paths});
      const full={[id]:[100,100,0,12]};
      sim.add(0,full);
      const pending=new Set(sim.at(900).filter(c=>c.queue&&c.waiting).map(c=>c.key));
      assert.ok(pending.size>=2,id);
      let clear=false;
      for(let t=900;t<9000;t+=15) {
        if(t%900===0) sim.add(t,full);
        const poses=sim.at(t), cars=poses.filter(c=>c.opacity>.03);
        for(const [i,a] of cars.entries()) for (const b of cars.slice(0,i)) assert.ok(traffic.separation(a,b)>=-.03,id);
        for(const car of poses) if(car.queue&&!car.waiting&&car.progress>.98) pending.delete(car.key);
        clear ||= !poses.some(c=>c.queue);
      }
      assert.equal(pending.size,0,`${id}: never reached the door: ${[...pending]}`);
      assert.ok(clear,`${id}: the line never cleared`);
    }
  }
});

test('every garage can stage more than one car clear of buildings without blocking all departures', () => {
  for (const source of Object.values(window.UCFCampus)) {
    const {routes,campus} = getLayout(source);
    const boxes=campus.buildings, garages=Object.values(campus.garages).map(g=>g.polygon);
    for (const [id,paths] of Object.entries(routes)) {
      const sim=traffic.createJourneys({[id]:paths});
      let departing = false;
      for (let t=0;t<=14400;t+=60) {
        if(t%900===0 && t<2700) sim.add(t,{[id]:[10,10,0,4]});
        if(t<360) continue;
        departing ||= sim.at(t).some(c=>c.direction==='out'&&c.opacity>.1);
        const cars=sim.at(t).filter(c=>c.queue&&c.opacity>.1);
        assert.ok(cars.length>=2,id);
        for(const {x,z,dx,dz} of cars) {
          const w=traffic.CAR.width/2, l=traffic.CAR.length/2;
          const footprint=[[-l,-w],[l,-w],[l,w],[-l,w]].map(([f,r])=>[x+dx*f-dz*r,z+dz*f+dx*r]);
          assert.ok(!boxes.some(b=>interiorsOverlap(b,footprint)) &&
            !garages.some(p=>polygonOverlapArea(p,footprint)>.001),`${id} ${x},${z}`);
        }
      }
      assert.ok(departing, `${id} must keep an exit path open`);
    }
  }
});
