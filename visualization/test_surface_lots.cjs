const test = require('node:test');
const assert = require('node:assert/strict');
const traffic = require('./traffic.js');
const layout = require('./map-layout.js');
const {create, contains, draw} = require('./surface-lots.js');
global.window = {};
require('./campus.js');
const day=Date.UTC(2025,8,19)/1000;
const prepare = source => layout.layoutCampus(source,traffic,Math.max(...source.size)/96);
const {campus,corridors} = prepare(window.UCFCampus.main);
const model = create(campus,corridors);
const area = polygon => Math.abs(layout.signedArea(polygon));
const overlap = (subject, clip) => layout.polygonOverlapArea(subject,clip);
const rect = ([x,z,w,d]) => [[x-w/2,z-d/2],[x+w/2,z-d/2],[x+w/2,z+d/2],[x-w/2,z+d/2]];
const obstacleAreas = [...corridors.map(c=>c.area),...campus.buildings.map(rect),
  ...Object.values(campus.garages).map(g=>g.polygon),
  ...Object.values(campus.landmarks).map(b=>b.polygon),campus.detail.footprints.stadium];
const mappedBuildings = campus.contextBuildings ?? [];

test('a blocked connector cannot leave a disconnected aisle or orphan stalls', () => {
  const c2=model.lots.find(l=>l.id==='C2');
  const [a,b]=c2.drive.slice(-2), len=Math.hypot(b[0]-a[0],b[1]-a[1]);
  const dx=(b[0]-a[0])/len, dz=(b[1]-a[1])/len;
  const polygon=rect([a[0]+dx*7-dz*15,a[1]+dz*7+dx*15,2,2]);
  assert.ok(c2.aisles.some(aisle=>overlap(polygon,aisle)>1));
  const blocked=create({...campus,contextBuildings:[...mappedBuildings,{polygon}]},corridors).lots.find(l=>l.id==='C2');
  assert.deepEqual(blocked.bays.map(b=>b.parked),c2.bays.map(b=>b.parked),'the mapped drive is still open');
  assert.equal(blocked.aisles.length,0,'the downstream branch must not survive the blocked connection');
  assert.ok(blocked.stalls.length<c2.stalls.length);
});

test('only the existing eight Main Campus lots have animated bays', () => {
  const animated = model.lots.filter(lot=>lot.bays.length);
  assert.deepEqual(animated.map(lot=>lot.id),['D2','H4','H9','B3','B6','B12','C2','Stadium south']);
  for (const lot of animated) {
    assert.ok(campus.detail.parking.includes(lot.polygon));
    assert.ok(lot.bays.length>=3,lot.id);
    for(const {point} of lot.bays) assert.ok(contains(lot.polygon,point));
    assert.ok(lot.routes?.inbound.length && lot.routes?.outbound.length,`${lot.id}: missing street connection`);
    for (const route of lot.routes.inbound) {
      assert.deepEqual(route.points.at(-1),lot.bays[0].incoming.points[0],`${lot.id}: arrival must meet the aisle`);
    }
    for (const route of lot.routes.outbound) {
      assert.deepEqual(route.points[0],lot.bays[0].outgoing.points.at(-1),`${lot.id}: departure must meet the aisle`);
    }
  }
  const downtown=prepare(window.UCFCampus.downtown);
  const downtownLots=create(downtown.campus,downtown.corridors);
  assert.deepEqual(downtownLots.at(day),[]);
  assert.deepEqual(downtownLots.parked,[]);
});

test('occupancy fills additional mapped lots across the north, west, south and east', () => {
  // These verified interior locations disambiguate footprints with a neighboring lot.
  const points={D1:[327,-92],H10:[-254,-405],H3:[-453,87],H2:[-296,41],H8:[-404,-183],
    H5:[-331,-114],H6:[-281,-207],H7:[-190,-276],B1:[-255,403],B2:[-109,459],B4:[-168,578],
    B5:[-375,592],B7:[-133,817],B9:[164,647],B10:[246,699],B11:[324,595],B15:[389,875],C3:[290,376]};
  const populated=new Set(model.parked.slice(0,model.parkedCount({A:[50,100]})).map(p=>p.lot));
  for (const [id,point] of Object.entries(points)) {
    const lot=model.lots.find(lot=>lot.id===id);
    assert.ok(lot,`${id}: missing mapped lot`);
    assert.equal(lot.polygon,campus.detail.parking.find(p=>contains(p,point)));
    assert.equal(lot.bays.length,0,id);
    assert.ok(populated.has(id),`${id}: no occupied stalls at 50%`);
  }
  assert.equal(new Set(model.lots.map(lot=>lot.polygon)).size,model.lots.length);
  assert.ok(model.parked.length>=1800,'expansion must add meaningful capacity');
});

test('the mapped lots are striped beyond the handful of animated bays', () => {
  const capacity = {D2:120,H4:110,H9:48,B3:100,B6:85,B12:20,C2:45,'Stadium south':50};
  for (const [id, minimum] of Object.entries(capacity)) {
    const lot=model.lots.find(l=>l.id===id);
    assert.ok(lot,id);
    const boxes=[];
    draw({box:(...args)=>boxes.push(args),polygon(){}},lot,campus.size,[0,0]);
    // One back line for each diagrammed space; side dividers may be shared.
    const count=boxes.filter(([, , ,w, ,d])=>w>d).length;
    assert.equal(count,lot.stalls.length);
    assert.ok(count>=minimum,`${id}: ${count} striped stalls, expected at least ${minimum}`);
    assert.ok(lot.bays.length<=10,`${id}: striping must not create more animated bays`);
    for (const [x,,z,w,,d,,yaw] of boxes) {
      const co=Math.cos(yaw), si=Math.sin(yaw);
      const stripe=rect([0,0,w,d]).map(([u,v])=>[x+co*u+si*v,z-si*u+co*v]);
      assert.ok(overlap(lot.polygon,stripe)>=area(stripe)-.002,`${id}: paint leaks past the lot perimeter`);
    }
  }
});

test('striped stalls and connected full-width aisles fit the actual pavement without crossing obstacles', () => {
  for (const lot of model.lots) {
    const paved = polygon => overlap(lot.polygon,polygon) >= area(polygon)-.002;
    const clear = polygon => obstacleAreas.every(obstacle=>overlap(obstacle,polygon)<.002) &&
      mappedBuildings.every(plan=>layout.buildingOverlapArea(plan,polygon)<.002);
    const network=[...lot.driveAreas];
    for (const aisle of lot.aisles) {
      assert.ok(paved(aisle) && clear(aisle),`${lot.id}: aisle uses unmapped or obstructed pavement`);
      const sides=aisle.map(([x,z],i)=>Math.hypot(aisle[(i+1)%aisle.length][0]-x,aisle[(i+1)%aisle.length][1]-z));
      assert.ok(Math.min(...sides)>=7.8,`${lot.id}: narrow aisle`);
      assert.ok(network.some(link=>overlap(link,aisle)>15),`${lot.id}: disconnected aisle`);
      network.push(aisle);
    }
    for (const [index,{area:stall,parked:{x,z,dx,dz}}] of lot.stalls.entries()) {
      const label=`${lot.id} stall ${index}`;
      assert.ok(paved(stall) && clear(stall),`${label}: outside clear pavement`);
      assert.ok(network.every(aisle=>overlap(aisle,stall)<.002),`${label}: blocks a drive aisle`);
      assert.ok(lot.stalls.slice(index+1).every(other=>overlap(other.area,stall)<.002),`${label}: overlaps another stall`);
      // Mouth of each stall opens directly onto its aisle, not a back-to-back row or a curb.
      for (const side of [-1,1]) {
        assert.ok(network.some(aisle=>contains(aisle,[x-3.4*dx-side*dz,z-3.4*dz+side*dx])),`${label}: no aisle at the entrance`);
      }
    }
    for (const bay of lot.bays) assert.ok(lot.stalls.some(stall=>stall.parked===bay.parked),`${lot.id}: stop has no painted stall`);
  }
});

test('stationary lots paint full-width, upward-facing aisles without covering pedestrian lanes', () => {
  const paths=campus.detail.paths.flatMap(([kind,points])=>points.slice(1).map((b,i)=>{
    const a=points[i], [x,z]=a;
    const w=x>54&&x<270&&z>-391&&z<-44 ? 3.9 : kind==='boardwalk' ? 3.4 : 2.1;
    return layout.roadArea(a,b,w,w*.35,campus.size);
  }).filter(p=>p.length));
  for (const lot of model.lots.filter(lot=>!lot.bays.length)) {
    const {x,z,w,d}=lot.bounds;
    const nearby=paths.filter(path=>overlap(path,rect([x,z,w+4,d+4]))>0);
    const painted=[];
    draw({box(){},polygon:area=>painted.push(area)},lot,campus.size,[0,0]);
    assert.equal(painted.length,lot.driveAreas.length,lot.id);
    assert.ok(painted.length>0,lot.id);
    for (const aisle of painted) {
      assert.ok(layout.signedArea(aisle)<0,`${lot.id}: underside faces the camera`);
      assert.ok(overlap(lot.polygon,aisle)>=area(aisle)-.002,`${lot.id}: invalid aisle pavement`);
      assert.ok(aisle.every(([x,z],i)=>Math.hypot(x-aisle[(i+1)%aisle.length][0],z-aisle[(i+1)%aisle.length][1])>=7.8),lot.id);
      assert.ok(obstacleAreas.every(obstacle=>overlap(obstacle,aisle)<.002),`${lot.id}: aisle covers a road or building`);
      assert.ok(mappedBuildings.every(plan=>layout.buildingOverlapArea(plan,aisle)<.002),`${lot.id}: aisle covers a mapped building`);
      assert.ok(nearby.every(path=>overlap(path,aisle)<.002),`${lot.id}: aisle covers a footway`);
    }
    for (const {area:stall} of lot.stalls) {
      assert.ok(nearby.every(path=>overlap(path,stall)<.002),`${lot.id}: stall covers a footway`);
    }
  }
});

test('a car pulls into a bay, dwells for a while, and eventually drives out with the same identity', () => {
  const found=new Map();
  for(let t=day+6*3600;t<day+21*3600;t+=30) for(const car of model.at(t)) {
    if (!found.has(car.key)) found.set(car.key,{phases:new Set(),parked:[],lot:car.lot});
    const item=found.get(car.key);
    item.phases.add(car.phase);
    if(car.phase==='parked') item.parked.push([t,car.x,car.z,car.dx,car.dz]);
  }
  const parkedLots=new Set();
  for (const {lot,phases,parked} of found.values()) if(phases.size===3) {
    parkedLots.add(lot);
    assert.ok(parked.at(-1)[0]-parked[0][0]>=1800);
    for(const [, ...pose] of parked) assert.deepEqual(pose,parked[0].slice(1));
  }
  assert.ok(parkedLots.size>=6);
  assert.deepEqual(model.at(day+14*3600),create(campus,corridors).at(day+14*3600));
});

test('animated lot cars stay fully visible through the driveway in both directions', () => {
  const trips=new Map(), [halfW,halfD]=campus.size.map(n=>n/2);
  for(let t=day;t<day+86400;t+=15) for(const car of model.at(t)) {
    if (!trips.has(car.key)) trips.set(car.key,{lot:car.lot,phases:[],prior:null});
    const trip=trips.get(car.key);
    if (car.opacity<.999) assert.ok(Math.min(halfW-Math.abs(car.x),halfD-Math.abs(car.z))<10,
      `${car.lot}: fades inside the map`);
    if (trip.prior) {
      assert.ok(t-trip.prior.t<=15,`${car.key}: disappeared between frames`);
      assert.ok(Math.hypot(car.x-trip.prior.x,car.z-trip.prior.z)<3.5,`${car.key}: jumped`);
      assert.equal(car.color,trip.prior.color);
    }
    const phase=`${car.phase}:${car.leg}`;
    if(trip.phases.at(-1)!==phase) trip.phases.push(phase);
    trip.prior={...car,t};
  }
  const completed=new Set();
  const itinerary=['arriving:road','arriving:aisle','parked:stall','leaving:aisle','leaving:road'];
  for (const {lot,phases} of trips.values()) {
    assert.deepEqual(phases,itinerary,lot);
    completed.add(lot);
  }
  assert.deepEqual([...completed].sort(),model.lots.filter(l=>l.bays.length).map(l=>l.id).sort());
});

test('garage and through traffic reserve space around surface-lot trips on shared streets', () => {
  const routes=prepare(window.UCFCampus.main).routes;
  const trips=traffic.createJourneys(routes,{crossingBlocked:model.blocksTraffic});
  const samples=Object.fromEntries(Object.keys(routes).map(id=>[id,id==='B'?[100,100,0,30]:[70,100,46,40]]));
  let sameRoadTraffic=0;
  for(let start=day+5*3600;start<day+21*3600;start+=900) {
    trips.add(start,samples);
    for(let clock=start;clock<start+900;clock+=20) {
      const surface=model.at(clock).filter(car=>car.leg==='road'&&car.opacity>0);
      const street=trips.at(clock).filter(car=>car.opacity>0);
      for(const car of surface) {
        assert.equal(model.blocksTraffic(car,clock),true,'street portion was reserved');
        for(const other of street) {
          if(Math.hypot(car.x-other.x,car.z-other.z)<40) sameRoadTraffic++;
          assert.ok(traffic.separation(car,other)>=0,`${car.key} overlaps ${other.key} at ${clock}`);
        }
      }
    }
  }
  assert.ok(sameRoadTraffic>20,'the test observed both traffic streams sharing a corridor');
});

test('parked surface cars follow capacity-weighted Main Campus garage occupancy', () => {
  assert.equal(typeof model.parkedCount,'function');
  const total = model.lots.reduce((sum,lot)=>sum+lot.stalls.length-lot.bays.length,0);
  assert.equal(model.parked.length,total);
  assert.equal(model.parkedCount({A:[0,100],B:[0,300]}),0);
  assert.equal(model.parkedCount({A:[100,100],B:[0,300]}),Math.round(total/4));
  assert.equal(model.parkedCount({A:[100,100],B:[300,300]}),total);
  assert.equal(model.parkedCount({A:[50,100],B:null,H:[10,0],D:[101,100],Amelia:[0,500]}),Math.round(total/2));
  assert.equal(model.parkedCount({Amelia:[100,100],H:[-1,100],Libra:null}),0);
  assert.equal(model.parkedCount(),0);
});

test('the same surface cars fill scattered stalls without blocking the animated bays', () => {
  assert.ok(model.parked?.length>300);
  const sparse = model.parked.slice(0,model.parkedCount({A:[20,100]}));
  const busy = model.parked.slice(0,model.parkedCount({A:[80,100]}));
  assert.deepEqual(busy.slice(0,sparse.length),sparse);
  assert.deepEqual(create(campus,corridors).parked,model.parked);
  for (const lot of model.lots) {
    const cars = model.parked.filter(p=>p.lot===lot.id);
    assert.equal(cars.length,lot.stalls.length-lot.bays.length);
    const painted = new Set(lot.stalls.map(({parked})=>`${parked.x}:${parked.z}`));
    const moving = new Set(lot.bays.map(({parked})=>`${parked.x}:${parked.z}`));
    assert.ok(cars.every(p=>painted.has(`${p.x}:${p.z}`) && !moving.has(`${p.x}:${p.z}`)));
    const inLot = sparse.filter(p=>p.lot===lot.id).length;
    assert.ok(Math.abs(inLot-cars.length*.2)<=1);
  }
});

test('each complete maneuver clears full-size parked neighbors, streets and building footprints', () => {
  const obstacles=[...obstacleAreas.map(polygon=>({polygon})),...mappedBuildings].map(plan=>{
    const {polygon}=plan, xs=polygon.map(p=>p[0]), zs=polygon.map(p=>p[1]);
    return {plan,min:[Math.min(...xs),Math.min(...zs)],max:[Math.max(...xs),Math.max(...zs)]};
  });
  const {length,width}=traffic.CAR;
  const radius=Math.hypot(length,width)/2;
  const stationary=model.lots.filter(lot=>!lot.bays.length).flatMap(lot=>lot.stalls.map(stall=>stall.parked));
  for (const lot of model.lots) for (const bay of lot.bays) {
    const neighbors=lot.stalls.filter(s=>s.parked!==bay.parked).map(stall=>stall.parked);
    const legs=[[bay.incoming,false],[bay.pull,false],[bay.back,true],[bay.outgoing,false]];
    for (const [leg,reverse] of legs) {
      const xs=leg.points.map(p=>p[0]), zs=leg.points.map(p=>p[1]);
      const l=Math.min(...xs)-2*radius, r=Math.max(...xs)+2*radius;
      const t=Math.min(...zs)-2*radius, b=Math.max(...zs)+2*radius;
      const nearby=stationary.filter(p=>p.x>l && p.x<r && p.z>t && p.z<b);
      const steps=Math.ceil(leg.length/.35);
      for(let i=0;i<=steps;i++) {
        const p=leg.pose(leg.length*i/steps,reverse),{x,z,dx,dz}=p;
        assert.ok(neighbors.every(s=>traffic.separation(p,s)>=0),`${lot.id}: hits a neighboring stall's car`);
        assert.ok(nearby.every(s=>traffic.separation(p,s)>=0),`${lot.id}: hits a car in an adjacent stationary-only lot`);
        const footprint=[[-1,-1],[-1,1],[1,1],[1,-1]].map(([u,v])=>[
          x+u*dx*length/2-v*dz*width/2,z+u*dz*length/2+v*dx*width/2]);
        assert.ok(obstacles.every(({plan,min,max})=>x+radius<min[0]||x-radius>max[0]||z+radius<min[1]||z-radius>max[1]||
          (plan.holes?.length ? layout.buildingOverlapArea(plan,footprint) : overlap(plan.polygon,footprint))<.002),
        `${lot.id}: hits a road or building`);
      }
    }
  }
});

test('moving lot cars avoid parked neighbors and the garage traffic corridors', () => {
  const byLot = new Map(model.lots.map(lot=>[lot.id,lot]));
  for(let t=day+8*3600;t<day+22*3600;t+=65) {
    const cars=model.at(t);
    for(const [i,a] of cars.entries()) {
      assert.ok(cars.slice(i+1).every(b=>traffic.separation(a,b)>=0),a.key);
      const {x,z,dx,dz}=a;
      const corners=[[-1,-1],[-1,1],[1,1],[1,-1]].map(([u,v])=>[
        x+u*dx*2.6-v*dz*1.3,z+u*dz*2.6+v*dx*1.3]);
      if(a.leg!=='road') assert.ok(byLot.get(a.lot).nearby.every(({area})=>layout.polygonOverlapArea(corners,area)<.04),a.key);
    }
  }
});
