/* The expressway has its own scenery, traffic pool and incident response. */
'use strict';
const ParkingHighwayScene = (() => {
  const colors = [0xe0e5e1,0x7e93b2,0xdd805e,0x98a0a4,0x474f62,0xe9be69];
  const {laneOffset, create, incidentAt, incidentSoon} = ParkingHighway;
  // The two wrecked cars drive up during LEAD replay seconds, then skid and
  // twist into their final wrecked poses over SETTLE replay seconds.
  const LEAD = 330, SETTLE = 90;
  const clamp = t => Math.max(0, Math.min(1, t));
  const mix = (a, b, t) => a + (b - a) * t;

  function build(THREE, batch, makeBatch, makeCar, poseCar, groundRoads=[]) {
    const model = create();
    const group = new THREE.Group(), geometry = makeBatch();
    const lights = batch(THREE), shadows = makeBatch(), incidents = new THREE.Group();
    const cars = new THREE.Group();
    group.name = 'Downtown · raised 408 and I-4'; cars.name = 'Independent expressway traffic';
    incidents.name = 'Simulated 408 incident';
    const fixtures = [];
    function deck(art, route, half, offset, y, from, to, color) {
      const a=route.pose(from,offset), b=route.pose(to,offset);
      const edge = (p, side) => [p.x-p.dz*side*half,p.y+y,p.z+p.dx*side*half];
      art.quad(edge(a,-1),edge(a,1),edge(b,1),edge(b,-1),color);
    }
    const groundSegments=groundRoads.flatMap(line=>line.slice(1).map(([x,z],i)=>[...line[i],x,z]));
    const {x:boardX,z:boardZ,w,d}=ParkingHighway.board;
    const rim={x:[boardX-w/2,boardX+w/2],z:[boardZ-d/2,boardZ+d/2]};
    const project=(p,x,z,a,b)=>{
      const dx=a-x, dz=b-z;
      const t=clamp(((p.x-x)*dx+(p.z-z)*dz)/(dx*dx+dz*dz||1));
      return [t,Math.hypot(p.x-x-t*dx,p.z-z-t*dz)];
    };
    const halfWidth=road=>road.lanes*2.1+(road.lanes===1?1:1.4);
    for(const road of model.roads) {
      const half=halfWidth(road), aux=road.auxiliary;
      const atGrade=road.lengths[road.atGradeFrom]??Infinity;
      const edge=(sign,s)=>sign*half+(aux&&sign===1?4.2*clamp((s-aux.start+aux.taper)/aux.taper):0);
      const gaps={
        [-1]:[...(road.join?[[road.length-36,road.length]]:[]),...(road.diverge?[[road.diverge-8,road.diverge+40]]:[])],
        [1]:[...(aux?[[aux.start-aux.taper,aux.start]]:[]),...(road.branch?[[road.branch-9,road.branch+42]]:[])]
      };
      const stations=[...new Set([...road.lengths,...gaps[-1].flat(),...gaps[1].flat()])].sort((a,b)=>a-b);
      const point=(s,offset,y)=>{
        const p=road.pose(s,offset);
        // End the entire cross-section at the map rim, including shoulders.
        if(s===0 || s===road.length) {
          const center=road.pose(s);
          for(const [axis,heading] of [['x','dx'],['z','dz']]) {
            const bound=rim[axis].find(value=>Math.abs(center[axis]-value)<.015);
            if(bound===undefined||Math.abs(p[heading])<.4) continue;
            const step=(bound-p[axis])/p[heading];
            p.x+=p.dx*step; p.z+=p.dz*step; p.y+=Math.tan(p.pitch)*step;
          }
        }
        return [p.x,Math.max(.105,p.y+y),p.z];
      };
      const strip=(a,b,left,right,y,color,reverse=false)=>{
        const corners=[point(a,left(a),y),point(a,right(a),y),point(b,right(b),y),point(b,left(b),y)];
        if(reverse) corners.reverse();
        geometry.quad(...corners,color);
      };
      for(let i=1;i<stations.length;i++) {
        const a=stations[i-1], b=stations[i];
        strip(a,b,s=>edge(-1,s),s=>edge(1,s),0,0x3d4850);
        if(a<atGrade) strip(a,b,s=>edge(-1,s),s=>edge(1,s),-2.7,0x616d70,true);
        for(const sign of [-1,1]) {
          const wall=(from,to,low,high,color)=>{
            const corners=[point(from,edge(sign,from),low),point(to,edge(sign,to),low),
              point(to,edge(sign,to),high),point(from,edge(sign,from),high)];
            if(sign===-1) corners.reverse();
            geometry.quad(...corners,color);
          };
          if(a<atGrade) wall(a,b,-2.7,0,sign===1?0x7a8583:0x616d70);
          const opening=gaps[sign].some(([open,close])=>a>=open&&b<=close);
          const railFrom=Math.max(a,road.split?26:road.id==='I4-to-408-West'?30:9);
          const railTo=Math.min(b,road.length-10,atGrade-8);
          if(!opening && railTo>railFrom) {
            wall(railFrom,railTo,0,.92,0x8c9996);
            strip(railFrom,railTo,s=>edge(sign,s)-.22*sign-.35,s=>edge(sign,s)-.22*sign+.35,.91,0x9fa6a0);
          }
          if(!opening) strip(a,b,s=>edge(sign,s)-.77*sign-.13,s=>edge(sign,s)-.77*sign+.13,
            .035,sign===-1?0xbfa46b:0xcbd2c7);
        }
      }
      for(let i=1;i<road.lanes;i++) for(let s=7;s<road.length-6;s+=16)
        deck(geometry,road,.12,laneOffset(road.lanes,i)-2.1,.035,s,s+5.8,0xc6cbd2);
      if(aux) for(let s=aux.start;s<road.length-6;s+=16)
        deck(geometry,road,.12,aux.offset-2.1,.035,s,s+5.8,0xc6cbd2);
      const feasible=p=>p.y>=6 && !groundSegments.some(([x,z,a,b])=>project(p,x,z,a,b)[1]<9.5) &&
        // Never drive a column through the pavement of a lower deck.
        !model.roads.some(other=>other!==road && other.lengths.slice(1).some((_,i)=> {
          const [x,y,z]=other.points[i], [a,b,c]=other.points[i+1];
          const [t,distance]=project(p,x,z,a,c);
          return y+(b-y)*t<p.y-2.7 && distance<halfWidth(other)+2.9+(other.auxiliary?4.2:0);
        }));
      let lastSupport=-Infinity;
      for(let s=45;s<road.length-26;s+=62) {
        const station=[s,s-10,s+10,s-17,s+17,s-24,s+24].find(at=>at-lastSupport>=32 && at<road.length-20 && feasible(road.pose(at)));
        if(station===undefined) continue;
        lastSupport=station;
        const p=road.pose(station), yaw=Math.atan2(p.dx,p.dz);
        const cap=road.pose(station,(edge(1,station)+edge(-1,station))/2);
        const span=(edge(1,station)-edge(-1,station))*.91;
        geometry.box(p.x,.03,p.z,road.lanes===1?2.6:4,p.y-2.25,3.8,0x828e84,yaw);
        geometry.box(cap.x,p.y-3.5,cap.z,span,1.4,4.1,0x7a8883,yaw);
        shadows.box(cap.x,.006,cap.z,span,.006,7,0x1a332e,yaw);
      }
      for(let s=65;s<road.length-25;s+=road.lanes===1?210:100) {
        const lamp=road.pose(s,edge(1,s)-.6), bulb=road.pose(s,edge(1,s)-3.1), y=lamp.y;
        if(y<4 || gaps[1].some(([open,close])=>s>=open&&s<=close)) continue;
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

    const nightLamps=lights.mesh();
    nightLamps.material.transparent=true;
    const lampGlow = makeBatch();
    for(const [x,y,z,w,d] of fixtures) lampGlow.box(x,y,z,w,.01,d,0x918260);
    const pools=lampGlow.mesh();
    pools.material.transparent=true; pools.material.depthWrite=false; pools.material.blending=THREE.AdditiveBlending;
    group.add(shadows.mesh(),geometry.mesh(),nightLamps,pools,cars,incidents);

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
      const active=incidents.visible && state.crashed;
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
      // Stage the run-up: incidentSoon returns the crash LEAD seconds early,
      // while the wrecked cars are still driving with the traffic flow.
      const nearing = event ?? incidentSoon(clock, LEAD);
      const queued=poses.filter(p=>p.waiting).length;
      state.event=event; state.queued=queued; state.crashed=Boolean(event); state.poses=poses;
      state.point=nearing ? byId.get(nearing.road).pose(nearing.distance) : null;
      const flightEvent=event ?? incidentAt(clock-ParkingWesh.DEPARTURE_LOOKBACK);
      const flightPoint=state.point ?? (flightEvent && byId.get(flightEvent.road).pose(flightEvent.distance));
      state.flight=chopper.update(clock,flightEvent,flightPoint,ParkingHighway.board);
      state.status=event ? `Crash · ${event.road==='408-East'?'Eastbound':'Westbound'} · ${clock<event.clear-660?'2 lanes blocked':'1 lane blocked'} · Chopper 2 overhead` :
        queued ? 'Crash cleared · queue releasing' : state.flight?.departing ? 'Crash cleared · Chopper 2 departing' : '';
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
      incidents.visible=Boolean(nearing);
      flash(flashTime);
      if(!nearing) return state;
      const road=byId.get(nearing.road), age=clock-nearing.start;
      const early=clock<nearing.clear-660;
      const settling=clamp(age/SETTLE);
      const bend=t=>t*t*(3-2*t);
      // Before the impact both cars stream along their own lanes; afterwards
      // they skid a short way and cant into the familiar wrecked angles.
      const speed=road.speed; // create() supplies meters per replay second.
      const skid=t=>settling*SETTLE*speed*t;
      const w0=age<0 ? {s:nearing.distance+age*speed,side:4.2,turn:0}
        : {s:nearing.distance+2.4*bend(settling)+skid(.2),side:mix(4.2,4.65,bend(settling)),turn:.72*bend(settling)};
      const w1=age<0 ? {s:nearing.distance+6+age*speed*.93,side:.9,turn:0}
        : {s:nearing.distance+6+1.3*bend(settling)+skid(.12),side:mix(.9,.45,bend(settling)),turn:-.48*bend(settling)};
      const fixed=(mesh,s,side,turn=0)=>{
        const p=road.pose(s,side);
        poseCar(mesh,{...p,opacity:1},p.y+.09);
        mesh.rotation.y+=turn;
      };
      fixed(wrecks[0],w0.s,w0.side,w0.turn);
      fixed(wrecks[1],w1.s,w1.side,w1.turn);
      wrecks[1].visible=early;
      emergency.forEach((mesh,i)=>{
        const approach=clamp((age-(i===0?310:750))/165);
        fixed(mesh,nearing.distance+20+17*i+10*(1-approach),4.4, i===0?-.17:.12);
        mesh.visible=approach>0;
      });
      cones.forEach((mesh,i)=>{
        const side = i<7 ? 6.2-(i/6)*4.8 : -.55;
        const p=road.pose(nearing.distance-15+i*4,side);
        mesh.visible=age>310+i*12 && (early || i<7 && side>2.1);
        mesh.position.set(p.x,p.y+.07,p.z);
      });
      const p=road.pose(nearing.distance,4.7);
      smoke.forEach((mesh,i)=>{
        const t=(age/175+i/6)%1;
        mesh.visible=age>=0 && age<930;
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
