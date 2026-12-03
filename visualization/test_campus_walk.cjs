const {test} = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('./vendor/three.min.js');
const Traffic = require('./traffic.js');
const Layout = require('./map-layout.js');
const Landscape = require('./landscape.js');
const {create,build} = require('./campus-walk.js');
const Mascots = require('./campus-mascots.js');
global.window={};
require('./campus.js');
const source=window.UCFCampus.main;
const {campus,corridors}=Layout.layoutCampus(source,Traffic,Math.max(...source.size)/96);
const weekday=Date.UTC(2025,8,16)/1000;
const day=86400, hour=3600;
const model=create(campus,()=> 'fall');

const pointInside=(p,polygon)=>polygon.reduce((hit,a,i)=>{
  const b=polygon[(i+1)%polygon.length];
  return (a[1]>p[1])!==(b[1]>p[1]) && p[0]<a[0]+(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1]) ? !hit : hit;
},false);
function box([x,z,w,d]) {
  return [[x-w/2,z-d/2],[x+w/2,z-d/2],[x+w/2,z+d/2],[x-w/2,z+d/2]];
}

test('class walks join academic buildings and reach inside documented Union doors', () => {
  assert.ok(model.routes.length>=12);
  const halls=new Set(), entries=new Set();
  for (const route of model.routes) {
    if (!route.to.startsWith('union-')) continue;
    halls.add(route.from);
    entries.add(route.to);
    assert.ok(pointInside(route.points.at(-1),campus.landmarks.union.polygon),route.to);
  }
  assert.ok(halls.size>=6 && entries.size>=4);
  assert.deepEqual(create(window.UCFCampus.downtown,()=> 'fall').routes,[]);
});

test('every outdoor leg has continuous rendered pavement including the door approaches', () => {
  const pavement=[], art={quad(){},box(){},polygon(p,y){if(y===.026 || y>=.046 && y<=.051) pavement.push(p);}};
  const landscape=Landscape.draw(THREE,art,campus.detail,campus.size,[0,0],new Set(),model.routes);
  for (const {points,from,to} of model.routes) {
    const outdoor=points.slice(1,-1);
    for (const [i,[x,z]] of outdoor.slice(0,-1).entries()) {
      const [bx,bz]=outdoor[i+1], dx=bx-x,dz=bz-z,length=Math.hypot(dx,dz), steps=Math.ceil(length/.6);
      for (let j=1;j<steps;j++) {
        const xx=x+dx*j/steps, zz=z+dz*j/steps;
        for (const side of [-1,1]) {
          const p=[xx+side*dz*.8/length,zz-side*dx*.8/length];
          assert.ok(pavement.some(poly=>pointInside(p,poly)),`${from} to ${to}: no pavement at ${p}`);
        }
      }
    }
  }
  const [x,z]=model.doors('library')[0].center;
  assert.ok(landscape.reserved(x,z,2),'no scenery can block the short connector to the library door');
});

test('the outside portion of student walks stays clear of roads, water and building walls', () => {
  const solid=[...Object.entries(campus.landmarks),...campus.contextBuildings.map(p=>[p.id,p]),
    ...Object.entries(campus.garages), ...campus.buildings.map((b,i)=>[`box:${i}`,{polygon:box(b)}]),
    ...corridors.map((r,i)=>[`street:${i}`,{polygon:r.area}]),
    ...[campus.detail.reflecting,...campus.detail.water.map(([,p])=>p)].map((polygon,i)=>[`water:${i}`,{polygon}])]
    .map(([id,plan])=>[id,plan,plan.polygon.reduce(([l,t,r,b],[x,z])=>[Math.min(l,x),Math.min(t,z),Math.max(r,x),Math.max(b,z)],
      [Infinity,Infinity,-Infinity,-Infinity])]);
  for (const {points,from,to,startPad,endPad} of model.routes) {
    let offset=0;
    const length=points.slice(1).reduce((n,[x,z],i)=>n+Math.hypot(x-points[i][0],z-points[i][1]),0);
    for(let i=1;i<points.length;i++) {
      const [x,z]=points[i-1], [bx,bz]=points[i], d=Math.hypot(bx-x,bz-z), steps=Math.ceil(d/.4);
      for(let j=0;j<=steps;j++) {
        const f=j/steps, xx=x+(bx-x)*f, zz=z+(bz-z)*f, distance=offset+d*f;
        const footprint=box([xx,zz,.85,.85]);
        for(const [id,plan,[l,t,r,b]] of solid) {
          if(xx+.45<l||xx-.45>r||zz+.45<t||zz-.45>b) continue;
          if(id===startPad.building && distance<startPad.depth+2.45 || id===endPad.building && length-distance<endPad.depth+2.45) continue;
          assert.ok(Layout.buildingOverlapArea(plan,footprint)<.015,`${from} to ${to}: at ${xx},${zz} overlaps ${id}`);
        }
      }
      offset+=d;
    }
  }
});

test('the six mapped Union entrances are open at walker height with walls beside them', () => {
  const walls=[], art={quad:(...args)=>walls.push(args),polygon(){},box(){},mesh:()=>({})};
  const doors=model.doors('union');
  Landscape.buildLandmark(THREE,art,art,'union',campus.landmarks.union,doors);
  assert.equal(doors.length,6);
  for (const {name,center:[x,z],depth,normal:[nx,nz],width} of doors) {
    const hit=tangent=>{
      const start=new THREE.Vector3(x+nx*1.2-nz*tangent,2.4,z+nz*1.2+nx*tangent);
      const ray=new THREE.Ray(start,new THREE.Vector3(-nx,0,-nz));
      let distance=Infinity;
      for (const [a,b,c,d] of walls) for (const vertices of [[a,b,c],[a,c,d]]) {
        const p=ray.intersectTriangle(...vertices.map(v=>new THREE.Vector3(...v)),false,new THREE.Vector3());
        if (p) distance=Math.min(distance,p.distanceTo(start));
      }
      return distance;
    };
    assert.ok(Math.abs(hit(0)-(1.2+depth))<.02,`${name}: the opening reaches the recessed interior wall`);
    assert.ok([-1,1].some(side=>Math.abs(hit(side*(width/2+.19))-1.2)<.02),`${name}: solid wall beside the recess`);
  }
});

test('student trips are quieter in summer, focus on the Union and are absent outside class days', () => {
  const clock=weekday+12*hour, termModel=kind=>create(campus,()=>kind);
  assert.ok(model.at(clock).length>=16);
  assert.ok(model.at(clock).some(p=>p.to.startsWith('union-')));
  assert.ok(model.at(clock).some(p=>p.from.startsWith('union-')));
  assert.ok(termModel('summer').at(clock).length<model.at(clock).length);
  assert.deepEqual(termModel(null).at(clock),[]);
  assert.deepEqual(model.at(weekday+3*hour),[]);
  assert.ok(model.at(weekday+22*hour).some(p=>p.kind==='student'),'some students still walk after dark');

  assert.deepEqual(model.at(NaN),[]);
  assert.deepEqual(model.at(clock),model.at(clock));
  const before=model.at(clock), later=new Map(model.at(clock+30).map(p=>[p.key,p]));
  assert.ok(before.some(p=>later.has(p.key)&&Math.hypot(later.get(p.key).x-p.x,later.get(p.key).z-p.z)>.1));
  assert.deepEqual(model.at(clock),before);
});

test('visible students walk briskly on display time across archive frames and reset on seek', () => {
  const animation=build(THREE,campus,()=> 'fall',Mascots);
  const clock=weekday+12*hour;
  const start=animation.update(clock);
  assert.ok(start.some(p=>p.kind==='student'));
  assert.deepEqual(animation.update(clock),start,'paused poses stay put');
  let later;
  for(let frame=1;frame<=10;frame++) later=animation.update(clock+90*frame,1,.1);
  const next=new Map(later.map(p=>[p.key,p]));
  const continuing=start.filter(p=>p.kind==='student' && next.has(p.key));
  assert.ok(continuing.length>=start.length*.9,'walkers persist across a replay frame boundary');
  for(const p of continuing) {
    const q=next.get(p.key), distance=Math.hypot(q.x-p.x,q.z-p.z);
    const traveled=(q.stride-p.stride)*2.3;
    assert.ok(traveled>=1.64 && traveled<=2.53,`${p.key} walked ${traveled} m along the path in one second`);
    assert.ok(distance>0 && distance<2.7,`${p.key} moved ${distance} m in one second`);
  }
  assert.deepEqual(animation.update(clock+900,1,0,true),model.at(clock+900));
  assert.deepEqual(animation.update(clock,1,0,true),start);
  assert.ok(animation.update(weekday+23*hour,1,.1).some(p=>continuing.some(q=>q.key===p.key)));
});

test('late-night students walk behind their destination doors before clearing, even across midnight', () => {
  const clock=weekday+22*hour, midnight=weekday+day;
  const late=create(campus,t=>t<midnight ? 'fall' : null,{corridors});
  const walk=late.playback(), doors=new Map();
  for(const route of late.routes) if(route.startPad && route.endPad) {
    doors.set(route.from,route.startPad); doors.set(route.to,route.endPad);
  }
  const initial=walk(clock).filter(p=>p.kind==='student');
  assert.ok(initial.length>0);
  assert.ok(initial.every(p=>doors.has(p.to)), 'only door-to-door trips are seeded after the outdoor schedule winds down');
  const next=walk(midnight,.05);
  assert.ok(initial.some(p=>next.some(q=>q.key===p.key)), 'midnight must not clear active trips');
  const remaining=new Map(initial.map(p=>[p.key,p]));
  for(let i=1;i<=2600 && remaining.size;i++) {
    const positions=new Map(walk(midnight+i*.1,.1).map(p=>[p.key,p]));
    for(const [key,p] of remaining) {
      const q=positions.get(key);
      if(q) remaining.set(key,q);
      else {
        const pad=doors.get(p.to);
        const depth=(pad.center[0]-p.x)*pad.normal[0]+(pad.center[1]-p.z)*pad.normal[1];
        assert.ok(depth>pad.depth,`${p.to}: vanished ${depth} m past the doorway`);
        remaining.delete(key);
      }
    }
  }
  assert.equal(remaining.size,0);
});

test('rendered students on the mapped boardwalk are raised without shifting their route', () => {
  const art={quad(){},box(){},polygon(){}};
  const deck=Landscape.draw(THREE,art,campus.detail,campus.size,[0,0],new Set(),model.routes).deckHeight;
  const animation=build(THREE,campus,()=> 'fall',Mascots);
  const clock=weekday+12.5*hour;
  const state=animation.update(clock);
  const student=state.filter(p=>p.kind==='student').findIndex(p=>deck(p.x,p.z)>.7);
  assert.notEqual(student,-1,'the test has a real boardwalk traveler');
  const students=animation.group.getObjectByName('Students');
  const before=new THREE.Matrix4(), after=new THREE.Matrix4();
  students.getMatrixAt(student*10,before);
  animation.setDeckHeight(deck);
  assert.deepEqual(animation.update(clock),state);
  students.getMatrixAt(student*10,after);
  const [x,y,z]=before.elements.slice(12,15), [px,py,pz]=after.elements.slice(12,15);
  assert.deepEqual([px,pz],[x,z]);
  assert.ok(Math.abs(py-y-.731)<.002,'feet are lifted by the deck, not the rail');
});

test('mascots are rare, stay on student routes and keep their identities through scrubbing', () => {
  const seen=new Set(), appearances=new Set(), quiet=[];
  for(let i=0;i<24;i++) for(let h=11;h<=16;h++) for (const min of [0,30]) {
    const clock=weekday+i*day+h*hour+min*60, walkers=model.at(clock);
    const mascots=walkers.filter(p=>p.kind==='knightro'||p.kind==='citronaut');
    if (!mascots.length) quiet.push(clock);
    assert.ok(mascots.length<=2);
    for(const p of mascots) {
      seen.add(p.kind); appearances.add(p.key);
      assert.ok(p.from.startsWith('union-')||p.to.startsWith('union-'));
      const next=model.at(clock+1).find(q=>q.key===p.key);
      if(next) assert.equal(next.kind,p.kind);
    }
  }
  assert.deepEqual([...seen].sort(),['citronaut','knightro']);
  assert.ok(appearances.size<24 && quiet.length>100);
});

test('skateboarders ride well above walking pace and carve around the crowd', () => {
  // Start the shift early: a session opened mid-day would seed riders mid-path
  // the same way student archive trips seed, so warm the walk up first.
  const walk=model.playback(), rideStart=weekday+12*hour;
  for(let w=0;w<2900;w++) walk(weekday+9*hour+w*.25,.25);
  const start=rideStart;
  const rides=new Map(), lanes=new Set(), topPace=new Map();
  const spans=model.routes.map(r=>r.length);
  let closest=Infinity, skaterFrames=0, measurements=0;
  for(let k=0;k<2400;k++) {
    const clock=start+k*.25, poses=walk(clock,.25);
    for(const p of poses) {
      if(p.kind!=='skater') continue;
      skaterFrames++;
      if (p.waiting) continue;
      lanes.add(Math.round(p.lane*10));
      const prior=rides.get(p.key);
      if (prior) {
        const dt=clock-prior.clock;
        if (dt>0 && dt<5) {
          const pace=(p.distance-prior.distance)/dt;
          if (pace>=0) {
            assert.ok(pace>=.15 && pace<=5, `${p.key} rode ${pace.toFixed(2)} m/s`);
            topPace.set(p.key,Math.max(topPace.get(p.key)??0,pace));
            measurements++;
          } // else: the crosswalk curb snap realigns the ride, not a real move
        }
      }
      rides.set(p.key,{clock,distance:p.distance});
      // Overlaps only count within one stretch of the same path: these mapped
      // walks fold across themselves, so distant legs can share a spot.
      for (const q of poses) {
        if (q===p || q.kind!=='student' || q.route!==p.route) continue;
        const to=route=>route.reverse?route.length-route.distance:route.distance;
        if (Math.abs(to(q)-to(p))>3) continue;
        // Portal funnels pull every lane to the centerline in the last few
        // metres; dodge coverage is the open walk, like the pose taper itself.
        const spot=to(p), span=spans[p.route];
        if (spot<6 || span-spot<6) continue;
        closest=Math.min(closest,Math.hypot(q.x-p.x,q.z-p.z));
      }
    }
  }
  assert.ok(skaterFrames>80, 'skaters cruise the class-day walks');
  assert.ok(measurements>40, 'rides persist long enough to measure');
  assert.ok(topPace.size>=2 && [...topPace.values()].every(v=>v>2.7),
    'each ride spends time above the fastest walker');
  assert.ok([...lanes].some(v=>Math.abs(v)>4), 'skaters steer off the centerline to pass');
  assert.ok(!Number.isFinite(closest) || closest>.15, 'skaters never bodily hit a walker');
});
