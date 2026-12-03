const test = require('node:test');
const assert = require('node:assert/strict');
const {create, incidentAt, incidentPace} = require('./highway.js');
const {frameProgress, SLOT} = require('./replay.js');
const {separation} = require('./traffic.js');
const day = Date.UTC(2025, 8, 19) / 1000;
const mean = (model, hour) => Array.from({length:30}, (_,i) => model.at(day+hour*3600+i*110).filter(p=>p.road.startsWith('408')).length).reduce((a,b)=>a+b)/30;

test('free-flow SR 408 and I-4 move only a little faster than campus streets on the same replay clock', () => {
  const {buildRoutes,createJourneys}=require('./traffic.js');
  global.window={}; require('./campus.js');
  const journeys=createJourneys(buildRoutes(window.UCFCampus.main));
  journeys.add(day+12*3600,{A:[100,400,48,0]});
  const street=[];
  for(let t=day+12*3600;t<day+14*3600;t+=45) {
    const a=journeys.at(t).find(car=>car.id==='A' && car.direction==='in');
    const b=a && journeys.at(t+45).find(car=>car.key===a.key);
    if(b) street.push(Math.hypot(a.x-b.x,a.z-b.z)/45);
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

test('road poses beyond either endpoint retain the clamped position and heading', () => {
  for(const road of create().roads.filter(r=>r.id.startsWith('408-'))) {
    for(const [station,end] of [[-150,0],[road.length+150,road.length]]) {
      const pose=road.pose(station,4.2);
      assert.ok(Object.values(pose).every(Number.isFinite),`${road.id} pose at ${station} m must be finite`);
      assert.deepEqual(pose,road.pose(end,4.2));
    }
  }
});

test('I-4 follows the two mapped carriageways across the Downtown core and the north edge', () => {
  const {board}=require('./highway.js');
  const model=create(), northEdge=board.z-board.d/2;
  // Projected OSM way positions on the north edge and at Amelia, Livingston and Robinson.
  const profiles=[
    ['I4-South',1,[[413.3,-410],[385.7,-10],[392.2,203],[394.0,400]]],
    ['I4-North',-1,[[453.9,-410],[430.5,-10],[438.8,203],[446.8,400]]],
  ];
  for(const [id,direction,points] of profiles) {
    const road=model.roads.find(r=>r.id===id);
    assert.equal(road.points.at(direction>0?0:-1)[2],northEdge);
    for(const [x,z] of points) {
      const nearest=Array.from({length:Math.ceil(road.length)+1},(_,s)=>road.pose(s))
        .reduce((a,b)=>Math.abs(a.z-z)<Math.abs(b.z-z)?a:b);
      assert.ok(Math.abs(nearest.x-x)<2,`${id} centerline drift at z=${z}`);
      assert.ok(nearest.y>=8,`${id} should leave street clearance at z=${z}`);
      assert.ok(direction*nearest.dz>.9);
    }
    assert.ok(road.points.slice(1).every(([x,y,z],i)=>{
      const [a,b,c]=road.points[i];
      return direction*(z-c)>0 && Math.abs(y-b)/Math.hypot(x-a,z-c)<.09;
    }));
  }
  // Coverage is not geometry-only: both directions carry seekable traffic through the old cutoff.
  const seen=new Set();
  for(let t=day+16*3600;t<day+18*3600;t+=60) {
    model.at(t).filter(p=>p.z<340 && p.z>-395 && p.y>=8).forEach(p=>seen.add(p.road));
  }
  for(const [id] of profiles) assert.ok(seen.has(id));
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

test('at 1× the crash stays visible long enough to watch without changing its archive times', () => {
  const event=Array.from({length:16},(_,i)=>incidentAt(day+14*3600+i*900)).find(Boolean);
  assert.ok(event);
  assert.equal(incidentPace(event.start-900),1);
  assert.equal(incidentPace(event.clear+900),1);
  assert.equal(incidentPace(NaN),1);
  assert.ok(incidentPace(event.start-150)>1 && !incidentAt(event.start-150));
  assert.ok(incidentPace(event.clear+150)>1 && !incidentAt(event.clear+150));
  function visibleMs(speed) {
    let frame=Math.floor(event.start/SLOT)*SLOT, phase=(event.start-frame)/SLOT, elapsed=0;
    while (frame+phase*SLOT<event.clear && elapsed<40_000) {
      const next=frameProgress(phase,16,speed/incidentPace(frame+phase*SLOT));
      if(next.advance) frame+=SLOT;
      phase=next.phase;
      elapsed+=16;
    }
    assert.ok(frame+phase*SLOT>=event.clear,'playback must still advance through the crash');
    return elapsed;
  }
  const one=visibleMs(1), two=visibleMs(2);
  assert.ok(one>=15_000 && one<=20_000, `crash visible for ${one} ms at 1×`);
  assert.ok(Math.abs(one/2-two)<=16, 'the selected speed multiplier still applies');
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

test('the mapped I-4 Express pair reaches the north edge and the westbound lanes feed SR 408', () => {
  const model=create(), west=model.roads.find(r=>r.id==='I4-Express-South');
  const east=model.roads.find(r=>r.id==='I4-Express-North');
  assert.ok(west && east,'render both median carriageways');
  assert.ok(Math.hypot(west.points[0][0]-427.8,west.points[0][2]+410)<1);
  assert.ok(Math.hypot(east.points.at(-1)[0]-439.9,east.points.at(-1)[2]+410)<1);
  let handoffs=0, last=new Map();
  for(let t=day+16*3600;t<day+20*3600;t+=20) {
    const cars=model.at(t);
    for(const c of cars.filter(c=>c.road==='I4-to-408-West')) {
      const before=last.get(c.id);
      if(before?.road!==west.id) continue;
      assert.ok(Math.hypot(c.x-before.x,c.y-before.y,c.z-before.z)<3);
      assert.ok(c.opacity>.9 && Math.abs(c.z-416.5)<4);
      handoffs++;
    }
    last=new Map(cars.map(c=>[c.id,c]));
  }
  assert.ok(handoffs>=2);
});

test('cars keep their identity through the SR 408 flyover split', () => {
  const model = create();
  let last = new Map(), turned = false;
  for (let t=day+16*3600; t<day+21*3600; t+=15) {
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
    }
    last = new Map(cars.map(c=>[c.id,c]));
  }
  assert.ok(turned);
});

test('the northbound South Street exit takes the mapped bypass onto northbound Garland', () => {
  const model=create(), exit=model.roads.find(r=>r.id==='I4-to-Downtown');
  // OSM 1038854836 -> 1126631240 -> 1111925033 -> 209116835, in oneway order.
  const end=exit.pose(exit.length);
  assert.ok(Math.hypot(end.x-517.4,end.z-1169.1)<1 && end.dz<-.75 && end.y===.12, 'ramp joins Garland on the far side of South Street');
  const last=new Map();
  let viaSouthStreet=false, reachedGarland=false;
  for(let t=day+17*3600;t<day+19*3600;t+=15) {
    for(const c of model.at(t).filter(c=>c.road===exit.id)) {
      const before=last.get(c.id);
      if(before) assert.ok(Math.hypot(c.x-before.x,c.y-before.y,c.z-before.z)<2);
      assert.ok(c.dz<.05);
      viaSouthStreet ||= c.y===.12&&Math.hypot(c.x-425.9,c.z-1217.2)<2;
      reachedGarland ||= c.y===.12&&c.x>513&&c.z<1167;
      last.set(c.id,c);
    }
  }
  assert.ok(viaSouthStreet && reachedGarland);
});

test('the SR 408 flyover joins I-4 northbound without disappearing or overlapping through traffic', () => {
  const model=create(), ramp=model.roads.find(r=>r.id==='408-to-I4');
  // OSM 842757629 -> 727482798 at Church Street and the I-4 added lane.
  assert.ok(Math.hypot(ramp.points[0][0]-720,ramp.points[0][2]-1490)<2);
  const end=ramp.pose(ramp.length);
  assert.ok(Math.abs(end.z-1048.5)<2 && Math.abs(end.x-471.2)<10 && end.dz<-.95);
  let last=new Map(), joined=new Set();
  for(let t=day+15*3600;t<day+20*3600;t+=20) {
    const cars=model.at(t), north=cars.filter(c=>c.road==='I4-North');
    for(const c of north) {
      const before=last.get(c.id);
      if(before?.road===ramp.id) {
        assert.ok(Math.hypot(c.x-before.x,c.y-before.y,c.z-before.z)<3);
        assert.ok(c.opacity>.9);
        joined.add(c.id);
      }
      if(joined.has(c.id)) for(const other of north) {
        if(other!==c && Math.abs(c.s-other.s)<10) assert.ok(separation(c,other)>=0);
      }
    }
    last=new Map(cars.map(c=>[c.id,c]));
  }
  assert.ok(joined.size>=3);
});

test('the westbound flyover adds a lane to SR 408 without clipping the through lane', () => {
  const model=create(), start=day+6*3600;
  const ramp=model.roads.find(r=>r.id==='I4-to-408-West');
  assert.ok(Math.abs(ramp.pose(ramp.length).x+357.5)<1, 'joins at OSM way 593508533’s westbound node');
  let last=new Map(), handoffs=0;
  for(let t=start;t<start+8*3600;t+=12) {
    const cars=model.at(t).filter(c=>c.road==='I4-to-408-West'||c.road==='408-West');
    for(const a of cars) {
      const before=last.get(a.id);
      if(a.road==='408-West' && before?.road===ramp.id) {
        assert.ok(Math.hypot(a.x-before.x,a.z-before.z)<2 && a.opacity>.9);
        handoffs++;
      }
      if(a.x<-220) for(const b of cars) {
        if(a.id!==b.id && Math.hypot(a.x-b.x,a.z-b.z)<8 && Math.abs(a.y-b.y)<2) assert.ok(separation(a,b)>=0);
      }
    }
    last=new Map(cars.map(c=>[c.id,c]));
  }
  assert.ok(handoffs>=3);
});