/* The expressway has its own scenery, traffic pool and incident response. */
'use strict';
const ParkingHighwayScene = (() => {
  const colors = [0xe0e5e1,0x7e93b2,0xdd805e,0x98a0a4,0x474f62,0xe9be69];
  const {path, laneOffset, surface, create, incidentAt} = ParkingHighway;
  const clamp = t => Math.max(0, Math.min(1, t));

  function build(THREE, batch, makeBatch, makeCar, poseCar) {
    const model = create();
    const group = new THREE.Group(), geometry = makeBatch(), street = makeBatch();
    const lights = batch(THREE), shadows = makeBatch(), incidents = new THREE.Group();
    const cars = new THREE.Group();
    group.name = 'Downtown · raised 408 and I-4'; cars.name = 'Independent expressway traffic';
    incidents.name = 'Simulated 408 incident';
    const areas = [];
    const fixtures = [];
    function deck(art, route, half, offset, y, from, to, color) {
      const a=route.pose(from,offset), b=route.pose(to,offset);
      const edge = (p, side) => [p.x-p.dz*side*half,p.y+y,p.z+p.dx*side*half];
      art.quad(edge(a,-1),edge(a,1),edge(b,1),edge(b,-1),color);
    }
    function record(points, width) {
      for(let i=1;i<points.length;i++) areas.push([points[i-1],points[i],width]);
    }
    function near(x,z,r) {
      return areas.some(([a,b,w])=> {
        const dx=b[0]-a[0], dz=b[2]-a[2];
        const t=clamp(((x-a[0])*dx+(z-a[2])*dz)/(dx*dx+dz*dz));
        return Math.hypot(x-a[0]-dx*t,z-a[2]-dz*t)<w+r;
      });
    }
    for(const road of surface) {
      const points=road.map(([x,z])=>[x,.10,z]);
      const center=path(points);
      record(points,7);
      for(let i=1;i<center.lengths.length;i++) {
        deck(street,center,6.05,0,-.025,center.lengths[i-1],center.lengths[i],0x55605a);
        deck(street,center,4.85,0,.02,center.lengths[i-1],center.lengths[i],0x3b4546);
      }
      for(let s=5; s<center.length-5; s+=20) deck(street,center,.11,0,.04,s,s+6,0xb19a70);
    }
    for(const road of model.roads) {
      const half=road.lanes*2.1+(road.lanes===1 ? 1 : 1.4);
      record(road.points,half);
      for(let i=1;i<road.lengths.length;i++) {
        const a=road.lengths[i-1], b=road.lengths[i];
        deck(geometry,road,half,0,0,a,b,0x3d4850);
        // Sloped fascia and guardrails use the same section normals as the deck.
        for(const sign of [-1,1]) {
          const x=road.pose(a,half*sign), z=road.pose(b,half*sign);
          const point=(p,y)=>[p.x,Math.max(.105,p.y+y),p.z];
          const wall=(start,end,low,high,color)=>{
            const corners=[point(start,low),point(end,low),point(end,high),point(start,high)];
            if(sign===-1) corners.reverse();
            geometry.quad(...corners,color);
          };
          wall(x,z,-2.7,0,sign===1?0x7a8583:0x616d70);
          const railFrom=Math.max(a,road.split?20:9), railTo=Math.min(b,road.length-10);
          if(railTo>railFrom) {
            wall(road.pose(railFrom,half*sign),road.pose(railTo,half*sign),0,.92,0x8c9996);
            deck(geometry,road,.35,sign*(half-.22),.91,railFrom,railTo,0x9fa6a0);
          }
          deck(geometry,road,.13,sign*(half-.77),.035,a,b,sign===-1?0xbfa46b:0xcbd2c7);
        }
      }
      for(let i=1;i<road.lanes;i++) for(let s=7;s<road.length-6;s+=16)
        deck(geometry,road,.12,laneOffset(road.lanes,i)-2.1,.035,s,s+5.8,0xc6cbd2);
      for(let s=45;s<road.length-26;s+=62) {
        const p=road.pose(s), yaw=Math.atan2(p.dx,p.dz);
        if(p.y<5 || surface.some(points=>points.slice(1).some(([x,z],i)=> {
          const [a,b]=points[i], dx=x-a, dz=z-b, t=clamp(((p.x-a)*dx+(p.z-b)*dz)/(dx*dx+dz*dz));
          return Math.hypot(p.x-a-t*dx,p.z-b-t*dz)<8;
        }))) continue;
        // Skip columns where they would pass through a lower freeway deck.
        if(model.roads.some(other=>other!==road && other.lengths.slice(1).some((_,i)=> {
          const [x,y,z]=other.points[i], [a,b,c]=other.points[i+1];
          const t=clamp(((p.x-x)*(a-x)+(p.z-z)*(c-z))/((a-x)**2+(c-z)**2));
          return y+(b-y)*t < p.y-3 && Math.hypot(p.x-x-t*(a-x),p.z-z-t*(c-z))<other.lanes*2.1+3;
        }))) continue;
        geometry.box(p.x,.03,p.z,road.lanes===1?2.6:4,p.y-2.25,3.8,0x828e84,yaw);
        geometry.box(p.x,p.y-3.5,p.z,half*1.82,1.4,4.1,0x7a8883,yaw);
        shadows.box(p.x,.006,p.z,half*1.85,.006,7,0x1a332e,yaw);
      }
      for(let s=65;s<road.length-25;s+=road.lanes===1?210:100) {
        const lamp=road.pose(s,half-.6), bulb=road.pose(s,half-3.1), y=lamp.y;
        if(y<4) continue;
        geometry.box(lamp.x,y,lamp.z,.55,6,.55,0x829089);
        geometry.box((lamp.x+bulb.x)/2,y+5.8,(lamp.z+bulb.z)/2,2.75,.3,.45,0x829089,Math.atan2(lamp.dx,lamp.dz));
        lights.box(bulb.x,y+5.66,bulb.z,.9,.25,.72,0xffe4af);
        fixtures.push([bulb.x,bulb.y+.045,bulb.z,6.3,10]);
      }
    }

    // Sign gantries identify freeway approaches without floating labels over lanes.
    for(const [id,s] of [['408-East',230],['408-West',350],['I4-to-408-West',721]]) {
      const road=model.roads.find(r=>r.id===id), p=road.pose(s);
      const yaw=Math.atan2(p.dx,p.dz), half=road.lanes*2.1+2;
      for(const side of [-half,half]) {
        const post=road.pose(s,side);
        geometry.box(post.x,p.y-.45,post.z,.58,7.5,.58,0x82938e);
      }
      geometry.box(p.x,p.y+6.8,p.z,half*2.1,.38,.55,0xa3a9a0,yaw);
      for(const side of [-.43,.43]) {
        const sign=road.pose(s,half*side), face=road.pose(s-.29,half*side);
        geometry.box(sign.x,p.y+4.95,sign.z,half*.81,1.9,.52,0x356e59,yaw);
        for(let k=0;k<3;k++) geometry.box(face.x,p.y+5.36+k*.42,face.z,half*(.36-k*.08),.13,.10,0xe3dfbf,yaw);
      }
    }

    // Stylized city blocks outside the original campus extract, clear of the road corridors.
    for(let x=-415;x<700;x+=27) for(let z=440;z<1685;z+=28) {
      const h=((Math.imul(x+611,17597)^Math.imul(z+129,1597))>>>0)%100;
      if(h>56 || near(x,z,13)) continue;
      const accent = h%3===0 ? 0x817963 : h%3===1 ? 0x596b64 : 0x6e766e;
      const ht=3+h%11+(x>520 ? h%8 : 0);
      const px=x+h%5-2, pz=z+(h*3)%5-2;
      street.box(px,.01,pz,16+h%5,.06,15+h%6,0x46534b);
      street.box(px,.08,pz,11+h%10,ht,9+h%8,accent);
      street.box(px,.08+ht,pz,5+h%5,.45,4+h%4,0x738078);
    }
    const nightLamps=lights.mesh();
    nightLamps.material.transparent=true;
    const lampGlow = makeBatch();
    for(const [x,y,z,w,d] of fixtures) lampGlow.box(x,y,z,w,.01,d,0x918260);
    const pools=lampGlow.mesh();
    pools.material.transparent=true; pools.material.depthWrite=false; pools.material.blending=THREE.AdditiveBlending;
    group.add(shadows.mesh(),street.mesh(),geometry.mesh(),nightLamps,pools,cars,incidents);

    const wrecks = [makeCar(false,0xb96b4d,false), makeCar(false,0xc6c4b0,false)];
    const emergency = [makeCar(false,0xdfe5e2,false),makeCar(false,0xe1b150,false)];
    const {width, length, height} = ParkingTraffic.CAR;
    const hazards=wrecks.map(car=>{
      const amber=batch(THREE);
      for(const x of [-1,1]) for(const z of [-1,1]) {
        amber.box(x*width*.35,height*.25,z*length*.502,.55,.30,.13,0xffae32);
      }
      const lamp=amber.mesh(); lamp.name='Wreck hazard lights'; lamp.visible=false;
      car.add(lamp);
      return lamp;
    });
    const lightbars=emergency.map((car,i)=>{
      const bar=makeBatch(); bar.box(0,1.75,-.3,2,.14,.44,0x28333b); car.add(bar.mesh());
      return (i===0?[0xff4435,0x55baff]:[0xff9338,0xffd45a]).map((color,j)=>{
        const light=batch(THREE);
        light.box(j===0?-.57:.57,1.87,-.3,.98,.40,.56,color);
        const lamp=light.mesh(); lamp.name='Response lightbar'; lamp.visible=false;
        car.add(lamp);
        return lamp;
      });
    });
    const cones = Array.from({length:12},()=>{
      const cone=batch(THREE);
      cone.box(0,0,0,.90,.13,.90,0x252b31);
      cone.box(0,.12,0,.65,.69,.65,0xff7939); cone.box(0,.55,0,.68,.14,.68,0xffedcb);
      cone.box(0,.80,0,.34,.28,.34,0xff7939);
      return cone.mesh();
    });
    const smoke=Array.from({length:6},()=> {
      const puff=batch(THREE); puff.box(0,0,0,2,2,2,0x868a86);
      const mesh=puff.mesh(); mesh.material.transparent=true; mesh.material.depthWrite=false;
      return mesh;
    });
    const chopper=ParkingWesh.buildChopper(THREE,makeBatch,()=>batch(THREE));
    incidents.add(...wrecks,...emergency,...cones,...smoke);
    group.add(chopper.group);
    const poolsByColor=colors.map(()=>[]);
    const indicators=[];
    let flashTime=0;
    function turnSignals(car) {
      return [-1,1].map(side=>{
        const art=batch(THREE);
        for(const end of [-1,1]) art.box(side*width*.43,height*.26,end*length*.501,.53,.28,.27,0xffb33f);
        const lamp=art.mesh(); lamp.name='Freeway turn signal'; lamp.visible=false;
        car.add(lamp);
        return lamp;
      });
    }
    const state = {event:null, status:'', queued:0, poses:[]};
    const byId = new Map(model.roads.map(r=>[r.id,r]));
    function flash(now) {
      flashTime=now;
      let changed=false;
      const set=(lamp,on)=>{
        changed ||= lamp.visible!==on;
        lamp.visible=on;
      };
      // Replay compresses minutes into fractions of a second. Use display time so
      // flashes stay readable at any playback speed, including while inspecting a crash.
      const active=incidents.visible;
      const blink=Math.floor(now/450)%2;
      hazards.forEach((lamp,i)=>set(lamp,active && wrecks[i].visible && blink===0));
      lightbars.forEach((lamps,i)=>lamps.forEach((lamp,j)=>set(lamp,
        active && emergency[i].visible && (Math.floor(now/400)+i)%2===j)));
      indicators.forEach(lamp=>set(lamp,blink===0));
      return chopper.flash(now) || changed;
    }
    function update(clock, glow) {
      nightLamps.visible=pools.visible=glow>.02;
      nightLamps.material.opacity=glow;
      pools.material.opacity=glow*.27;
      const used=colors.map(()=>0);
      const poses=model.at(clock), event=incidentAt(clock);
      const queued=poses.filter(p=>p.waiting).length;
      state.event=event; state.queued=queued; state.poses=poses;
      state.point=event ? byId.get(event.road).pose(event.distance) : null;
      const flightEvent=event ?? incidentAt(clock-ParkingWesh.DEPARTURE_LOOKBACK);
      const flightPoint=state.point ?? (flightEvent && byId.get(flightEvent.road).pose(flightEvent.distance));
      state.flight=chopper.update(clock,flightEvent,flightPoint,ParkingHighway.board);
      state.status=event ? `Simulated crash · ${event.road==='408-East'?'Eastbound':'Westbound'} · ${clock<event.clear-660?'2 lanes blocked':'1 lane blocked'} · Chopper 2 overhead` :
        queued ? 'Simulated crash cleared · queue releasing' : state.flight?.departing ? 'Simulated crash cleared · Chopper 2 departing' : 'Simulated traffic · no active incident';
      indicators.forEach(lamp=>{lamp.visible=false;});
      indicators.length=0;
      for(const pose of poses) {
        const pool=poolsByColor[pose.color], index=used[pose.color]++;
        if(!pool[index]) { pool[index]=makeCar(false,colors[pose.color],false); cars.add(pool[index]); }
        const car=pool[index];
        poseCar(car,pose,pose.y+.085);
        if(pose.signal) {
          car.userData.indicators??=turnSignals(car);
          indicators.push(car.userData.indicators[pose.signal==='left'?0:1]);
        }
      }
      poolsByColor.forEach((pool,i)=>{for(let j=used[i];j<pool.length;j++) pool[j].visible=false;});
      incidents.visible=Boolean(event);
      flash(flashTime);
      if(!event) return state;
      const road=byId.get(event.road), age=clock-event.start;
      const early=clock<event.clear-660;
      const fixed=(mesh,s,side,turn=0)=>{
        const p=road.pose(s,side);
        poseCar(mesh,{...p,opacity:1},p.y+.09);
        mesh.rotation.y+=turn;
      };
      fixed(wrecks[0],event.distance,4.65,.72);
      fixed(wrecks[1],event.distance+6,.45,-.48);
      wrecks[1].visible=early;
      emergency.forEach((mesh,i)=>{
        const approach=clamp((age-(i===0?310:750))/165);
        fixed(mesh,event.distance+20+17*i+10*(1-approach),4.4, i===0?-.17:.12);
        mesh.visible=approach>0;
      });
      cones.forEach((mesh,i)=>{
        const side = i<7 ? 6.2-(i/6)*4.8 : -.55;
        const p=road.pose(event.distance-15+i*4,side);
        mesh.visible=age>310+i*12 && (early || i<7 && side>2.1);
        mesh.position.set(p.x,p.y+.07,p.z);
      });
      const p=road.pose(event.distance,4.7);
      smoke.forEach((mesh,i)=>{
        const t=(age/175+i/6)%1;
        mesh.visible=age<930;
        mesh.position.set(p.x+t*6,p.y+2+t*10,p.z+(i%3-1)*1.8-t*4);
        mesh.scale.setScalar(.65+t*1.65);
        mesh.material.opacity=.39*(1-t)*clamp((960-age)/190);
      });
      return state;
    }
    return {group, update, flash, state, bounds:ParkingHighway.bounds};
  }
  return {build};
})();
