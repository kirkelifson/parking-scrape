const ParkingCampusWalk = (() => {
  const Walkways = typeof module !== 'undefined' ? require('./campus-walkways.js') : ParkingCampusWalkways;
  const Paths = typeof module !== 'undefined' ? require('./campus-paths.js') : ParkingCampusPaths;
  const DAY=86400, HOUR=3600;
  const CURB_LOOKBACK=120, WALK_PACE=1.5, SLOWEST=1.104*WALK_PACE, FASTEST=1.679*WALK_PACE;
  // Skateboarders cruise the same mapped walks well above foot traffic.
  const SKATER_MIN=3.1, SKATER_MAX=4.4, SKATER_HEADWAY=210, SKATER_SIDE=.62;
  const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
  const mix=(a,b,f)=>a+(b-a)*f;
  const smooth=t=>{ t=clamp(t,0,1); return t*t*(3-2*t); };
  const union=name=>name.startsWith('union-');
  const dayAt=clock=>Math.floor(clock/DAY);

  function noise(seed,salt) {
    let n=Math.imul(seed^Math.imul(salt,0x9e3779b1),0x7feb352d);
    n=Math.imul(n^(n>>>16),0x846ca68b);
    return ((n^(n>>>16))>>>0)/4294967296;
  }

  function portal(name,points,polygon) {
    const [x,z]=points[0], [approachX,approachZ]=points[1], [building,node]=Walkways.doors[name];
    let hit=null;
    for (const [i,[ax,az]] of polygon.entries()) {
      const [bx,bz]=polygon[(i+1)%polygon.length], dx=bx-ax, dz=bz-az, length=Math.hypot(dx,dz);
      if (length<.2) continue;
      const t=clamp(((x-ax)*dx+(z-az)*dz)/length,0,length);
      const px=ax+dx*t/length,pz=az+dz*t/length;
      const distance=Math.hypot(px-x,pz-z);
      if (hit && distance>=hit.distance-1e-6) continue;
      const side=Math.sign((approachX-px)*-dz+(approachZ-pz)*dx)||1;
      const nx=side*-dz/length,nz=side*dx/length;
      const width=Math.max(0,Math.min(3.8,2*Math.min(t,length-t)-.18)), depth=2.9;
      const finish=depth+.9;
      hit={name,building,node,center:[px,pz],inside:[px-finish*nx,pz-finish*nz],normal:[nx,nz],width,depth,distance};
    }
    return hit;
  }

  function path(names,points,portals) {
    const [from,to]=names,startPad=portals.get(from),endPad=portals.get(to);
    const line=[startPad.inside,startPad.center,...points.slice(1,-1),endPad.center,endPad.inside];
    return withSegments({from,to,startPad,endPad,points:line,union:union(to)});
  }

  function withSegments(route) {
    const line=route.points;
    let length=0;
    const segments=line.slice(1).map(([x,z],i)=>{
      const [ax,az]=line[i], dx=x-ax,dz=z-az,size=Math.hypot(dx,dz);
      const s={ax,az,dx,dz,size,start:length}; length+=size; return s;
    });
    return {...route,segments,length};
  }

  function activity(clock, doorToDoor) {
    const local=(clock-dayAt(clock)*DAY)/HOUR;
    const edges=smooth((local-7.25)/1.25)*smooth((21-local)/2.4);
    // An illustrative school day: a steady trickle with class-change and lunch peaks.
    const passing=Math.max(0,1-Math.abs((local+.37)%1.5-.75)/.29);
    const lunch=Math.max(0,1-Math.abs(local-12.7)/2.7);
    // After the outdoor schedule tapers out, leave a small late-evening
    // trickle between known doors. Don't apply either gate to existing trips.
    const evening=doorToDoor ? .24*smooth((local-18)/2)*smooth((24-local)/1.8) : 0;
    return Math.max(evening,edges*(.45+.29*passing+.26*lunch));
  }

  function pose(route,reverse,distance,lane) {
    if (reverse) distance=route.length-distance;
    const s=route.segments.find(s=>distance<=s.start+s.size) ?? route.segments.at(-1);
    const t=clamp((distance-s.start)/s.size,0,1);
    const direction=reverse?-1:1;
    // Taper the narrow walking lanes at every bend and doorway.
    const offset=lane*smooth(Math.min(t,1-t)*s.size/1.8)*smooth((Math.min(distance,route.length-distance)-4)/3);
    return {x:s.ax+s.dx*t+s.dz/s.size*offset*direction,z:s.az+s.dz*t-s.dx/s.size*offset*direction,
      yaw:Math.atan2(s.dx*direction,s.dz*direction)};
  }

  function crosswalkPose(route,reverse,distance,key,speed,lane,motion) {
    const crossing=route.crossing, leg=route.segments[route.crossingIndex];
    const start=reverse ? route.length-leg.start-leg.size : leg.start, end=start+leg.size;
    const stop=start-(.22+lane*2.1);
    let trip=motion?.crossers.get(key);
    if (!trip) {
      const atCurb=distance>=stop&&distance<end;
      trip={distance:atCurb?stop:distance,time:motion?.time,started:distance>=end};
      if (!motion) return {distance:trip.distance,curb:atCurb?crossing.id:null};
      motion.crossers.set(key,trip);
    }
    // Boards meter themselves to a careful walking pace while in the street.
    const advance=(motion.time-trip.time)*Math.min(speed,trip.started?2.5:speed);
    trip.time=motion.time;
    trip.distance+=advance;
    if (!trip.started && trip.distance>=stop) {
      trip.distance=stop;
      trip.readyAt??=motion.time+1;
      const permit=motion.permits.get(crossing.site);
      const ready=motion.time>=trip.readyAt && advance>0 && (distance+end-stop)/speed<route.length/SLOWEST+CURB_LOOKBACK-1;
      const joining=permit && permit.crossing===crossing && motion.time<permit.until;
      const requested=motion.requests.get(crossing.site);
      if (!joining && ready && (!requested || requested===crossing)) {
        // Stop dispatching new conflicting trips, but leave existing plans
        // and the current traffic phases intact until the road clears.
        motion.requests.set(crossing.site,crossing);
        motion.pending.add(crossing.site);
      } else if (requested===crossing) motion.pending.add(crossing.site);
      const open=permit ? joining :
        motion.requests.get(crossing.site)===crossing && motion.canStart(crossing);
      if (ready && open) {
        if (!permit) {
          motion.requests.delete(crossing.site);
          motion.permits.set(crossing.site,{crossing,until:motion.time+1.8});
        }
        trip.started=true;
      } else return {distance:stop,curb:crossing.id};
    }
    const onRoad=trip.started && trip.distance>=stop && trip.distance<end;
    if (onRoad) motion.inUse.add(crossing.site);
    return {distance:trip.distance,crossing:onRoad?crossing.id:null};
  }

  function create(campus,termAt,{corridors,signals,acceptCrossing}={}) {
    const portals=new Map(), routes=[];
    if (campus?.detail) {
      const plans=new Map([...Object.entries(campus.landmarks),...campus.contextBuildings.map(p=>[p.id,p])]);
      for (const [a,b,points] of Walkways.walks) {
        if (!portals.has(a)) portals.set(a,portal(a,points,plans.get(Walkways.doors[a][0]).polygon));
        if (!portals.has(b)) portals.set(b,portal(b,[points.at(-1),points.at(-2)],plans.get(Walkways.doors[b][0]).polygon));
        routes.push(path([a,b],points,portals));
      }
      routes.push(...Paths.routesFor(campus,corridors,signals,acceptCrossing).map(withSegments));
    }
    const doors=building=>[...portals.values()].filter(p=>p.building===building && p.width>=2);
    const crossings=[...new Set(routes.map(r=>r.crossing).filter(Boolean))];
    const mascotRoutes=routes.filter(r=>r.union && r.length>100 && r.length<440);
    let knownDay=NaN, term=null;
    function termFor(clock) {
      const now=dayAt(clock);
      if (knownDay!==now) {knownDay=now; term=termAt(clock);}
      return term;
    }

    function at(clock, motion) {
      if (!Number.isFinite(clock)||!routes.length) return [];
      const result=[], walkTime=motion?.time ?? clock;
      function add(route,routeIndex,reverse,kind,key,seed,born,speed,lane,progress) {
        const nominal=progress??(walkTime-born)*speed;
        if (nominal<0 || nominal>route.length && !motion?.crossers.has(key)) return;
        const part=route.crossing ? crosswalkPose(route,reverse,nominal,key,speed,lane,motion) : {distance:nominal};
        const {distance,curb,crossing}=part;
        if (distance>route.length) return;
        const step=pose(route,reverse,distance,lane);
        if (curb) {
          const a=reverse?route.crossing.b:route.crossing.a,b=reverse?route.crossing.a:route.crossing.b;
          step.yaw=Math.atan2(b[0]-a[0],b[1]-a[1]);
        }
        result.push({...step,kind,key,seed,stride:distance/2.3,waiting:Boolean(curb),curb,crossing,district:route.district,
          route:routeIndex,reverse,distance,speed,lane,
          from:reverse?route.to:route.from,to:reverse?route.from:route.to});
      }
      for (const [i,route] of routes.entries()) {
        // Shorter trips need shorter headways to keep the same crowd density.
        const headway=(route.headway ?? (route.union ? (route.length<170 ? 23 : 54) : 66))/WALK_PACE;
        const doorToDoor=Boolean(route.startPad && route.endPad);
        const lookback=route.length/SLOWEST+(route.crossing && motion ? CURB_LOOKBACK : 0);
        const last=Math.floor(walkTime/headway), first=Math.floor((walkTime-lookback)/headway);
        if(motion) {
          for(let slot=motion.oldest[i]??first;slot<first;slot++) {
            const key=`s${i}:${slot}`;
            motion.departures.delete(key);
            motion.crossers.delete(key);
          }
          motion.oldest[i]=first;
        }
        for(let slot=first;slot<=last;slot++) {
          const seed=Math.imul(slot,41)+i, born=(slot+noise(seed,1))*headway;
          if (born>walkTime) continue;
          const key=`s${i}:${slot}`;
          let reverse=motion?.departures.get(key);
          if (reverse===undefined) {
            // Seed existing trips from archive time. New departures use the current
            // class activity and keep that decision as the archive runs ahead.
            const departure=motion && born>motion.anchor ? clock : born;
            const departureTerm=termFor(departure), local=departure-dayAt(departure)*DAY;
            const eligible=departureTerm && noise(seed,2)<activity(departure,doorToDoor)*(departureTerm==='summer'?.51:1)*(route.union?1.16:.83);
            const lunch=local>=11.4*HOUR&&local<14.2*HOUR;
            reverse=eligible ? noise(seed,3)>(route.union&&lunch?.63:.5) : null;
            motion?.departures.set(key,reverse);
          }
          if (reverse!==null) add(route,i,reverse,'student',key,seed,born,mix(SLOWEST,FASTEST,noise(seed,4)),
            mix(.14,route.district ? .27 : .49,noise(seed,5)));
        }
      }
      // Skateboarders share the same mapped walks, riding well above foot pace.
      // Aboard the board they read the crowd ahead: a burst to pass, a brake
      // behind someone slow, and a carve left or right around whoever blocks.
      for (const [i,route] of routes.entries()) {
        if (route.length<70) continue;
        const headway=SKATER_HEADWAY/WALK_PACE;
        const lookback=route.length/SKATER_MIN+(route.crossing && motion ? CURB_LOOKBACK : 0);
        const last=Math.floor(walkTime/headway), first=Math.floor((walkTime-lookback)/headway);
        if (motion) {
          // Retire skater ledgers the way student departures are pruned.
          for (let slot=motion.skaterOldest?.[i]??first;slot<first;slot++) {
            const stale=`k${i}:${slot}`;
            motion.skaters.delete(stale);
            motion.crossers.delete(stale);
          }
          motion.skaterOldest??=[]; motion.skaterOldest[i]=first;
        }
        for (let slot=first;slot<=last;slot++) {
          const seed=Math.imul(slot,97)+i, key=`k${i}:${slot}`;
          const born=(slot+noise(seed,21))*headway;
          if (born>walkTime) continue;
          const term=termFor(clock);
          const eligible=Boolean(term) && noise(seed,22)<.42*activity(clock,false);
          const trip=motion?.skaters.get(key);
          if (!eligible && !trip) continue;
          const reverse=noise(seed,23)<.5;
          const cruise=mix(SKATER_MIN,SKATER_MAX,noise(seed,24));
          let lane=mix(-.12,.3,noise(seed,25));
          let progress=(walkTime-born)*cruise;
          if (motion) {
            const dt=walkTime-(trip?.time??walkTime);
            if (!trip || dt<=0 || dt>90) {
              // Seed an untracked ride at its nominal spot; late slots stay gone.
              if (progress<0 || progress>route.length) continue;
              motion.skaters.set(key,{distance:progress,v:cruise,lane,time:walkTime});
            } else {
              // Positions measured along the mapped path from its start end;
              // reverse riders run it backwards, so scale by travel direction.
              const spot=(rev,d)=>rev?route.length-d:d;
              const dir=reverse?-1:1;
              // The crossing ledger owns the board on a signaled walk: metered
              // pace in the street, held at the curb, then handed back.
              const crosser=route.crossing ? motion.crossers.get(key) : null;
              let onStreet=false;
              if (crosser) {
                const leg=route.segments[route.crossingIndex];
                const line=reverse?route.length-leg.start-leg.size:leg.start, far=line+leg.size;
                const curb=line-(.22+trip.lane*2.1);
                if (crosser.started && crosser.distance<far) {trip.distance=crosser.distance; onStreet=true;}
                else if (!crosser.started && trip.distance>=curb) {trip.distance=crosser.distance; onStreet=true;}
                else {crosser.distance=trip.distance; crosser.time=walkTime;}
                trip.time=walkTime;
              }
              const mineSpot=spot(reverse,trip.distance);
              let follower=null, blockGap=Infinity, oncoming=Infinity, oncomingLane=0;
              for (const p of result) {
                if (p.route!==i) continue;
                const pSpot=spot(p.reverse,p.distance);
                if (p.reverse===reverse) {
                  const gap=(pSpot-mineSpot)*dir;
                  if (gap>.25 && gap<blockGap) {blockGap=gap; follower=p;}
                } else {
                  const gap=(pSpot-mineSpot)*dir;
                  // Hold the carve through the pass: the closing moment is
                  // exactly where a head-on walker is beside the board.
                  if (gap>-1 && gap<oncoming) {oncoming=gap; oncomingLane=p.lane;}
                }
              }
              let target=cruise, laneTarget=0, obstacleLane=null, ahead=Infinity;
              if (onStreet) {
                // In the street the board holds its line at a careful pace.
                target=2.4;
              } else if (Number.isFinite(blockGap) && blockGap<9) {
                // Carve past the whole knot of walkers on that stretch, not
                // just the nearest pair of heels.
                let maxLane=0;
                for (const p of result) {
                  if (p.route!==i || p.reverse!==reverse) continue;
                  const gap=(spot(p.reverse,p.distance)-mineSpot)*dir;
                  if (gap>.25 && gap<9) maxLane=Math.max(maxLane,p.lane);
                }
                laneTarget=Math.min(1,maxLane+SKATER_SIDE);
                obstacleLane=follower.lane; ahead=blockGap;
              }
              if (!onStreet && oncoming<8) {
                // Steer to the side their own wander leaves open, not a fixed
                // side of the path.
                const side=oncomingLane>=0?1:-1;
                laneTarget=side*Math.min(1,Math.abs(oncomingLane)+SKATER_SIDE);
                obstacleLane=-oncomingLane; ahead=oncoming;
              }
              if (obstacleLane!==null) {
                // Lane offsets taper out at bends and doorways; where the paint
                // narrows there is no room to thread, so yield with the board.
                const seg=route.segments.find(s=>mineSpot>=s.start&&mineSpot<=s.start+s.size) ?? route.segments.at(-1);
                const ft=(mineSpot-seg.start)/seg.size;
                const taper=smooth(Math.min(ft,1-ft)*seg.size/1.8)*smooth((Math.min(mineSpot,route.length-mineSpot)-4)/3);
                if (taper*Math.abs(laneTarget-obstacleLane)<.55) {
                  if (blockGap<9 && Number.isFinite(blockGap)) {
                    if (ahead<3.2) target=Math.max(.35,follower.speed-(3.2-ahead)*1.6);
                  } else target=Math.max(.35,.55+.5*Math.max(0,ahead-.6));
                } else if (Number.isFinite(blockGap) && blockGap>2.2) {
                  target=cruise*1.08;   // push through the overtake with a burst
                }
              }
              trip.lane+=clamp(laneTarget-trip.lane,-2.4*dt,2.4*dt);
              trip.v=clamp(trip.v+clamp(target-trip.v,-3.2*dt,1.9*dt),0,cruise*1.12);
              trip.distance+=trip.v*dt;
              trip.time=walkTime;
              if (trip.distance>route.length && !motion.crossers.has(key)) {
                motion.skaters.delete(key);
                continue;
              }
              lane=trip.lane; progress=Math.min(trip.distance,route.length);
            }
          }
          if (progress<0 || progress>route.length && !motion?.crossers.has(key)) continue;
          add(route,i,reverse,'skater',key,seed,born,motion&&trip?trip.v:cruise,lane,progress);
        }
      }
      const currentTerm=termFor(clock), day=dayAt(clock), summer=currentTerm==='summer';
      if (!mascotRoutes.length||!currentTerm) return result;
      if(motion && motion.cameoDay!==day) {motion.cameoDay=day; motion.cameos.clear();}
      for (const [i,kind] of ['knightro','citronaut'].entries()) {
        const seed=day*17+i;
        if (noise(seed,7)>(summer?.21:.43)) continue;
        const route=mascotRoutes[Math.floor(noise(seed,8)*mascotRoutes.length)];
        const reverse=noise(seed,9)<.40;
        const crossing=day*DAY+(11*HOUR+Math.floor(noise(seed,10)*21)*900);
        // One seeded walk on selected days, within sight of the Union on a scrubber tick.
        const target=reverse?35:route.length-35;
        const archiveBirth=crossing-target/1.08;
        let born=archiveBirth;
        if (motion) {
          const age=clock-archiveBirth;
          if (!motion.cameos.has(kind) && age>=0 && age<=route.length/1.08) motion.cameos.set(kind,walkTime-age);
          born=motion.cameos.get(kind);
          if (born===undefined) continue;
        }
        add(route,routes.indexOf(route),reverse,kind,`${kind}:${day}`,seed,born,1.08,.11);
      }
      return result;
    }

    function playback() {
      let motion;
      const walk=(clock,elapsed=0,reset=false,canStart=()=>false)=>{
        if (!Number.isFinite(clock)) {motion=undefined; return [];}
        if (reset || !motion) {
          motion={anchor:clock,time:clock,departures:new Map(),oldest:[],cameos:new Map(),crossers:new Map(),
            skaters:new Map(),permits:new Map(),inUse:new Set(),requests:new Map(),pending:new Set()};
        } else motion.time+=elapsed;
        motion.canStart=canStart;
        motion.inUse.clear();
        motion.pending.clear();
        const state=at(clock,motion);
        for (const site of motion.permits.keys()) if (!motion.inUse.has(site)) motion.permits.delete(site);
        for (const site of motion.requests.keys()) if (!motion.pending.has(site)) motion.requests.delete(site);
        return state;
      };
      walk.reset=()=>{motion=undefined;};
      walk.isProtected=site=>motion?.permits.has(site) ?? false;
      walk.hasWalk=crossing=>motion?.permits.get(crossing.site)?.crossing===crossing;
      walk.blocksTraffic=pose=>{
        if(motion) for (const {crossing} of motion.permits.values()) if(crossing.blocks(pose)) return true;
        return false;
      };
      walk.blocksDeparture=pose=>{
        if(motion) for (const crossing of motion.requests.values()) if(crossing.blocks(pose)) return true;
        return false;
      };
      return walk;
    }
    return {routes,doors,at,playback,crossings};
  }

  const shirts=[0xe6be54,0x30333d,0xe1e1d2,0x65a4b1,0xb96663,0x9682a7,0x769671,0xead4ae,0x515b75];
  const skin=[0xe1ae85,0x8a543d,0xbc865e,0xf2c7a4,0x704835,0x9d6049];
  const trousers=[0x25353a,0x4f5f75,0x4d4a51,0x887663];
  const MAX=256, PARTS=10;

  function build(THREE,campus,termAt,mascots,options) {
    const model=create(campus,termAt,options);
    const walk=model.playback();
    const group=new THREE.Group(); group.name='Main Campus class-day pedestrians';
    const geometry=new THREE.BoxGeometry(), material=new THREE.MeshBasicMaterial();
    const students=new THREE.InstancedMesh(geometry,material,MAX*PARTS);
    students.name='Students'; students.frustumCulled=false; students.count=0;
    students.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(students);
    const characters=new Map(['knightro','citronaut'].map(kind=>[kind,mascots.build(THREE,kind)]));
    for (const {group:figure} of characters.values()) {figure.visible=false; group.add(figure);}
    const root=new THREE.Object3D(), part=new THREE.Object3D(), world=new THREE.Matrix4(), tint=new THREE.Color();
    let state=[], priorClock, priorLight, deckHeight=()=>0;

    function update(clock,light=1,elapsed=0,reset=false,canStart) {
      if (!reset && !elapsed && clock===priorClock && light===priorLight) return state;
      priorClock=clock; priorLight=light;
      state=walk(clock,elapsed,reset,canStart);
      for (const {group:figure} of characters.values()) figure.visible=false;
      let count=0;
      for (const p of state) {
        const rise=Math.max(0,deckHeight(p.x,p.z)-.05);
        const character=characters.get(p.kind);
        if (character) {
          const {group:figure}=character;
          figure.visible=true;
          figure.position.set(p.x,.085+rise,p.z); figure.rotation.y=p.yaw;
          character.update(p.stride,light);
          continue;
        }
        if (count>=MAX*PARTS) continue;
        const swing=p.kind==='skater' ? (p.waiting?0:Math.sin(p.stride*Math.PI*2*1.5)) : (p.waiting ? 0 : Math.sin(p.stride*Math.PI*2)*.46);
        const bob=p.kind==='skater' ? Math.abs(swing)*.045 : Math.abs(swing)*.14;
        const cloth=shirts[Math.floor(noise(p.seed,11)*shirts.length)];
        const face=skin[Math.floor(noise(p.seed,12)*skin.length)];
        const pants=trousers[Math.floor(noise(p.seed,13)*trousers.length)];
        const size=mix(.88,1.08,noise(p.seed,14));
        root.rotation.y=p.yaw; root.position.set(p.x,.07+bob+rise,p.z);root.scale.setScalar(size);root.updateMatrix();
        function block(x,y,z,w,h,d,color,rx=0) {
          part.position.set(x,y,z);part.scale.set(w,h,d);part.rotation.x=rx;part.updateMatrix();
          students.setMatrixAt(count,world.multiplyMatrices(root.matrix,part.matrix));
          tint.setHex(color).multiplyScalar(mix(.28,1,light)); students.setColorAt(count++,tint);
        }
        if (p.kind==='skater') {
          // Board underfoot, knees bent, arms out: the push cadence rides the stride.
          block(0,.10,0,.26,.07,.96,noise(p.seed,16)<.5?0x8a5a33:0x50332a);
          for (const z of [-.31,.31]) block(0,.045,z,.32,.09,.13,0xd9c37e);
          block(0,.30,.26,.5,.14,.5,cloth);                      // crouch reach over the nose
          for (const z of [.30,-.30]) {
            block(0,.86,z,.36,1.14,.42,pants,z>.2?-.22:.2);
            block(0,.20,z+.04,.46,.13,.30,0x31353c);
          }
          block(0,1.9,.12,.94,1.0,.56,cloth,.14);
          block(0,2.6,.2,.6,.6,.56,face,.1);
          block(0,2.83,.22,.66,.2,.62,noise(p.seed,17)<.55?0x2f6dbf:0x352c26);
          for (const side of [-1,1]) block(side*.62,2.02,-.02,.24,.84,.3,cloth,side*-.5);
          continue;
        }
        block(0,2.03,0,1.04,1.10,.61,cloth);
        block(0,2.87,.025,.65,.65,.62,face);
        block(0,3.16,-.045,.68,.21,.67,noise(p.seed,15)<.16?cloth:0x352c26);
        block(0,2.02,-.42,.73,.76,.34,noise(p.seed,16)<.5?0x615b4c:0x344852);
        for (const side of [-1,1]) {
          const angle=swing*side;
          block(side*.28,.88,Math.sin(angle)*.63,.40,1.46,.44,pants,-angle);
          block(side*.28,.21,Math.sin(angle)*1.24+.12,.43,.29,.65,0x31353c);
          block(side*.65,1.99,-Math.sin(angle)*.48,.28,.93,.36,cloth,angle);
        }
      }
      students.count=count;
      students.instanceMatrix.needsUpdate=true;
      if (students.instanceColor) students.instanceColor.needsUpdate=true;
      group.visible=state.length>0;
      return state;
    }
    return {group,model,update,walk,setDeckHeight(sample){deckHeight=sample;priorClock=undefined;},
      bounds:{x:-7,z:128,w:142,d:166,h:34,targetY:6},get state(){return state;}};
  }
  return {create,build};
})();

if (typeof module !== 'undefined') module.exports = ParkingCampusWalk;
