const {test} = require('node:test');
const assert = require('node:assert/strict');
const Traffic = require('./traffic.js');
const Layout = require('./map-layout.js');
const Landscape = require('./landscape.js');
const Surface = require('./surface-lots.js');
const THREE = require('./vendor/three.min.js');
const {create} = require('./campus-walk.js');
global.window={};
require('./campus.js');
const source=window.UCFCampus.main;
const {campus,corridors,routes}=Layout.layoutCampus(source,Traffic,Math.max(...source.size)/96);
const signals=Traffic.signalApproaches(campus,routes);
const noon=Date.UTC(2025,8,16,12)/1000;
const surface=Surface.create(campus,corridors);
const walkCorridors=[...corridors,...surface.lots.flatMap(lot=>lot.driveAreas.map(area=>({area,kind:'lot'})))];
const model=create(campus,()=> 'fall',{corridors:walkCorridors,signals,acceptCrossing:c=>surface.crossingClear(c.blocks)});

test('class-day walks reach every garage and the Memory Mall paths, plus the academic core', () => {
  for (const [id,{x,z,w,d}] of Object.entries(campus.garages)) {
    const count=model.routes.filter(route=>route.district===`Garage ${id}` &&
      route.points.some(([px,pz])=>Math.abs(px-x)<w/2+44 && Math.abs(pz-z)<d/2+44)).length;
    assert.ok(count>=2,`Garage ${id}: ${count} sidewalk routes`);
  }
  assert.ok(model.routes.filter(route=>route.district==='Memory Mall').length>=4);
  const crowd=model.at(noon);
  assert.ok(crowd.length>=100,`only ${crowd.length} walkers at noon`);
  assert.ok(crowd.some(p=>p.to.startsWith('union-')));
});

test('students wait at mapped curbs, enter a protected crossing and finish at walking speed', () => {
  assert.ok(new Set(model.crossings?.map(c=>c.site)).size>=3,'use at least three distinct signalized intersections');
  const walk=model.playback(), held=new Map(), entered=new Map(), finished=new Set();
  let requested=false;
  assert.ok(model.at(noon).every(p=>!p.crossing),'a direct seek never places a walker in a live road');
  for(let frame=0;frame<=650;frame++) {
    const people=walk(noon+frame,.2,false,()=>frame>=100);
    for(const p of people) {
      if(p.waiting && frame<100) {
        const prior=held.get(p.key);
        if(prior) assert.deepEqual([p.x,p.z,p.stride],[prior.x,prior.z,prior.stride]);
        held.set(p.key,p);
        const crossing=model.crossings.find(c=>c.id===p.curb);
        assert.ok([crossing.a,crossing.b].some(([x,z])=>Math.hypot(x-p.x,z-p.z)<1.4));
        assert.ok(!crossing.onRoad(p.x,p.z));
        requested ||= walk.blocksDeparture(p) && !walk.blocksTraffic(p);
      }
      if(p.crossing) {
        const crossing=model.crossings.find(c=>c.id===p.crossing);
        assert.ok(frame>=100 && walk.isProtected(crossing.site));
        assert.ok(walk.blocksTraffic({x:p.x,z:p.z}));
        if(entered.has(p.key)) {
          const prior=entered.get(p.key);
          assert.ok(Math.hypot(p.x-prior.x,p.z-prior.z)<.56,'keep a steady pace even in the street');
        }
        entered.set(p.key,p);
      } else if(entered.has(p.key)) finished.add(p.key);
    }
  }
  assert.ok(requested,'a waiting student stops new dispatch without stopping traffic already committed');
  assert.ok(held.size>=3 && [...finished].some(key=>held.has(key)),'the same students wait, cross, and walk out');
  walk(noon,0,true);
  assert.ok(model.crossings.every(c=>!walk.isProtected(c.site)),'a seek releases stale reservations');
});

test('expanded sidewalks stay out of drive lanes and the crossings are painted on the road', () => {
  const marks=[], pavement=new Set(), key=points=>points.map(p=>p.join(',')).sort().join('/');
  const art={quad(){},box(x,y,z,w,h,d,color){if(y===.185&&color===0xe3dfca) marks.push([x,z]);},
    polygon(points,y){if(y===.05) pavement.add(key(points));}};
  Landscape.draw(THREE,art,campus.detail,campus.size,[0,0],new Set(surface.lots.map(l=>l.polygon)),model.routes);
  for(const route of model.routes.filter(r=>r.district)) for(let i=0;i<route.points.length-1;i++) {
    const a=route.points[i],b=route.points[i+1];
    const width=Layout.roadArea(a,b,2.29,1.13,campus.size);
    const band=Layout.roadArea(a,b,2.9,1.2,campus.size);
    assert.ok(pavement.has(key(band)),`${route.district}: missing paint at ${a} → ${b}`);
    const crosses=walkCorridors.some(c=>Layout.polygonOverlapArea(width,c.area)>.004);
    assert.equal(crosses,route.crossingIndex===i,`${route.district}: ${a} → ${b}`);
  }
  for(const crossing of model.crossings) {
    assert.ok(marks.filter(([x,z])=>crossing.blocks({x,z})&&crossing.onRoad(x,z)).length>=4,crossing.id);
    assert.ok(crossing.posts.some(Boolean),'there is a visible signal on a curb');
  }
});

test('a protected crossing starts only when committed street traffic is clear', () => {
  let draining=false;
  const controller=Traffic.createJourneys(routes,{crossingRequested:()=>draining});
  const samples=Object.fromEntries(Object.keys(routes).map(id=>[id,[50,100,90,90]]));
  controller.add(noon,samples);
  let visited;
  for(let dt=120;dt<2500 && !visited;dt+=15) visited=controller.at(noon+dt).find(p=>p.opacity>.9);
  assert.ok(visited);
  assert.equal(controller.crossingClear(p=>Math.hypot(p.x-visited.x,p.z-visited.z)<4,noon),false);
  assert.equal(controller.crossingClear(p=>p.x>2000,noon),true);
  const original=new Set();
  for(let dt=0;dt<=12600;dt+=90) for(const car of controller.at(noon+dt)) original.add(car.key);
  draining=true;
  for(let dt=900;dt<=12600;dt+=900) {
    controller.add(noon+dt,samples);
    assert.ok(controller.at(noon+dt+60).every(car=>original.has(car.key)),'no new trips enter before the request is served');
  }
  assert.equal(Traffic.pedestrianWindow({offset:0},970,995),true);
  assert.equal(Traffic.pedestrianWindow({offset:0},1100,1120),false);
  assert.equal(Traffic.pedestrianWindow({offset:0},920,1120),true,'retain a clearance interval skipped between display frames');
});
