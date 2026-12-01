const test = require('node:test');
const assert = require('node:assert/strict');
const {create, incidentAt} = require('./highway.js');
const {separation} = require('./traffic.js');
const day = Date.UTC(2025, 8, 19) / 1000;
const mean = (model, hour) => Array.from({length:30}, (_,i) => model.at(day+hour*3600+i*110).filter(p=>p.road.startsWith('408')).length).reduce((a,b)=>a+b)/30;

test('free-flow SR 408 and I-4 move only a little faster than campus streets on the same replay clock', () => {
  const {buildRoutes,createJourneys}=require('./traffic.js');
  global.window={}; require('./campus.js');
  const journeys=createJourneys(buildRoutes(window.UCFCampus.main));
  journeys.add(day+12*3600,{A:[100,400,5,0]});
  const street=[];
  for(let t=day+12*3600;t<day+14*3600;t+=45) {
    const [a]=journeys.at(t), [b]=journeys.at(t+45);
    if(a && b?.key===a.key) street.push(Math.hypot(a.x-b.x,a.z-b.z)/45);
  }
  const campusCruise=Math.max(...street);
  assert.ok(campusCruise>.10&&campusCruise<.12);
  const highway=create();
  for(const family of ['408-','I4-']) {
    const speeds=[];
    for(let t=day+10*3600;t<day+12*3600;t+=240) {
      const next=new Map(highway.at(t+45).map(p=>[p.id,p]));
      for(const a of highway.at(t)) {
        if(!/^(408-(East|West)|I4-(North|South))$/.test(a.road)||!a.road.startsWith(family)||a.signal||a.braking) continue;
        const b=next.get(a.id);
        if(b) speeds.push((b.s-a.s)/45);
      }
    }
    assert.ok(speeds.length>25);
    const ratio=speeds.sort((a,b)=>a-b)[speeds.length>>1]/campusCruise;
    assert.ok(ratio>1.03&&ratio<1.25,`${family} median is ${ratio.toFixed(2)}× campus cruise`);
  }
});

test('the raised Downtown expressway runs overnight and grows busier at rush hour', () => {
  const model = create();
  assert.ok(mean(model, 2) > 4);
  assert.ok(mean(model, 17) > mean(model, 2) * 1.6);
  const cars = model.at(day+16*3600);
  assert.deepEqual(cars, model.at(day+16*3600));
  assert.ok(cars.filter(p=>/^408-(East|West)$/.test(p.road)).every(p=>p.y >= 14));
  assert.ok(model.roads.some(r=>r.id==='408-to-I4' && r.points.some(p=>p[1]>35)));
  assert.ok(model.roads.some(r=>r.id==='I4-to-Downtown' && r.points.at(-1)[1]===.12));
});

test('a crash backs up two lanes, leaves a lane open, and releases the queue without overlaps', () => {
  const incident = Array.from({length:12*14}, (_,i) => incidentAt(day+Math.floor(i/14)*86400+14*3600+(i%14)*900)).find(Boolean);
  assert.ok(incident);
  const model = create();
  const sample = t => model.at(t).filter(c=>c.road===incident.road);
  let biggest = 0, open = false, released = false;
  const tracked = new Set();
  for(let t=incident.start; t<incident.clear+1500; t+=5) {
    const cars = sample(t);
    for (let lane=0; lane<3; lane++) {
      const line = cars.filter(c=>c.lane===lane).sort((a,b)=>a.s-b.s);
      assert.ok(line.slice(1).every((c,i)=>c.s-line[i].s>=6.9));
    }
    if(t<incident.clear) {
      const held = cars.filter(c=>c.waiting);
      biggest = Math.max(biggest, held.length);
      held.forEach(c=>tracked.add(c.id));
      open ||= cars.some(c=>c.lane===0 && !c.waiting && c.s>incident.distance+15);
    } else released ||= cars.some(c=>tracked.has(c.id) && !c.waiting && c.s>incident.distance);
  }
  assert.ok(biggest >= 4 && open && released, JSON.stringify({biggest,open,released}));
  assert.ok(!sample(incident.clear+1500).some(c=>c.waiting));
});

test('traffic brakes and makes signalled, gradual merges around a closure', () => {
  const date=day+86400;
  const event=Array.from({length:16},(_,i)=>incidentAt(date+14*3600+i*900)).find(Boolean);
  const model=create(), road=model.roads.find(r=>r.id===event.road);
  const last=new Map(), observed=new Set();
  let slowed=false, accelerated=false, bypassed=false;
  for(let t=event.start-60;t<event.clear+500;t+=10) {
    const cars=model.at(t).filter(p=>p.road===road.id);
    for(const [i,pose] of cars.entries()) {
      for(let j=0;j<i;j++) if(Math.abs(pose.s-cars[j].s)<12) assert.ok(separation(pose,cars[j])>=0);
      const before=last.get(pose.id);
      assert.ok(pose.speed>=0 && pose.speed<=road.speed+1e-6);
      if(pose.signal) observed.add(pose.id);
      if(before) {
        slowed ||= before.speed-pose.speed>.002;
        accelerated ||= pose.speed-before.speed>.002;
        assert.ok(pose.s>=before.s && pose.s-before.s<=road.speed*10+1e-6);
        if(pose.s===before.s) assert.equal(pose.offset,before.offset,'no sideways movement while stopped');
        assert.ok(Math.abs(pose.lane-before.lane)<=1);
        assert.ok(Math.abs(pose.offset-before.offset)<1.25,'no lateral jump');
        if(pose.lane<before.lane && t<event.clear && pose.s<event.distance) {
          assert.equal(before.signal,'left');
          assert.ok(observed.has(pose.id));
          bypassed=true;
        }
      }
      last.set(pose.id,pose);
    }
  }
  assert.ok(slowed&&accelerated&&bypassed,JSON.stringify({slowed,accelerated,bypassed}));
});

test('incidents clear in 30 replay minutes, including after seeking', () => {
  let count=0;
  for(let t=day;t<day+14*86400;t+=900) {
    const event=incidentAt(t);
    if(!event) continue;
    count++;
    assert.equal(event.clear-event.start,1800);
    assert.equal(incidentAt(event.start-1),null);
    assert.deepEqual(incidentAt(event.clear-1),event);
    assert.equal(incidentAt(event.clear),null);
  }
  assert.ok(count>6);
});

test('crashes occur on more days, still with some incident-free days', () => {
  const start=Date.UTC(2025,8,1)/1000;
  let days=0;
  for(let i=0;i<120;i++) {
    const date=start+i*86400;
    if(Array.from({length:16},(_,j)=>incidentAt(date+14*3600+j*900)).some(Boolean)) days++;
  }
  assert.ok(days>=98&&days<=112,`${days} crash days out of 120`);
});

test('Chopper 2 circles in replay time only while the crash is active', () => {
  const {orbitPose}=require('./wesh.js');
  const event=Array.from({length:16},(_,i)=>incidentAt(day+86400+14*3600+i*900)).find(Boolean);
  const road=create().roads.find(r=>r.id===event.road), center=road.pose(event.distance);
  assert.equal(orbitPose(event.start-1,event,center),null);
  assert.equal(orbitPose(event.clear,event,center),null);
  assert.equal(orbitPose(event.start,null,null),null);
  const quadrants=new Set();
  for(let t=event.start;t<event.clear;t+=20) {
    const p=orbitPose(t,event,center), next=orbitPose(t+.1,event,center);
    const radius=Math.hypot(p.x-center.x,p.z-center.z);
    assert.ok(radius>=48&&radius<=78);
    assert.ok(p.y-center.y>=45);
    assert.ok((next.x-p.x)*Math.sin(p.yaw)+(next.z-p.z)*Math.cos(p.yaw)>0);
    assert.deepEqual(orbitPose(t,event,center),p);
    quadrants.add(`${p.x>center.x}/${p.z>center.z}`);
  }
  assert.equal(quadrants.size,4);
});

test('Chopper 2 peels off continuously and leaves via different edges before disappearing', () => {
  const {flightPose, DEPARTURE_LOOKBACK}=require('./wesh.js');
  const {board}=require('./highway.js'), model=create(), edges=new Set();
  for(let i=0;i<16;i++) {
    const event=Array.from({length:16},(_,j)=>incidentAt(day+i*86400+14*3600+j*900)).find(Boolean);
    if(!event) continue;
    const center=model.roads.find(r=>r.id===event.road).pose(event.distance);
    const pose=t=>flightPose(t,event,center,board);
    const before=pose(event.clear-.001), depart=pose(event.clear);
    assert.ok(depart.departing && !before.departing);
    assert.ok(Math.hypot(depart.x-before.x,depart.y-before.y,depart.z-before.z)<.01);
    assert.ok(Math.cos(depart.yaw-before.yaw)>.999);
    let last=depart;
    for(let t=event.clear+1;t<=event.clear+DEPARTURE_LOOKBACK;t++) {
      const next=pose(t);
      if(!next) break;
      assert.ok(Math.hypot(next.x-last.x,next.z-last.z)<4);
      last=next;
    }
    const edge=last.x<board.x-board.w/2?'west':last.x>board.x+board.w/2?'east':last.z>board.z+board.d/2?'south':null;
    assert.ok(edge,'vanishes only after crossing the map boundary');
    edges.add(edge);
    assert.deepEqual(pose(event.clear+1),pose(event.clear+1));
    assert.equal(pose(event.clear+DEPARTURE_LOOKBACK),null);
  }
  assert.equal(edges.size,3);
});

test('cars keep their identity when taking the flyover and drive onto South Street', () => {
  const model = create();
  let last = new Map(), turned = false, reachedStreet = false;
  for (let t=day+17*3600; t<day+18*3600; t+=15) {
    const cars = model.at(t);
    if (last.size) for (const c of cars) {
      if (c.road==='I4-to-408-East' && c.s<14) {
        const before = last.get(c.id);
        assert.ok(before);
        if (before.road==='I4-to-408-West') {
          assert.ok(Math.hypot(c.x-before.x,c.z-before.z)<8);
          turned = true;
        }
      }
      reachedStreet ||= c.road==='I4-to-Downtown' && c.y===.12 && c.x>440;
    }
    last = new Map(cars.map(c=>[c.id,c]));
  }
  assert.ok(turned && reachedStreet);
});