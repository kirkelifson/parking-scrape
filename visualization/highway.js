/* Schematic Downtown freeways. OSM centerlines, illustrative grades and all traffic. */
'use strict';
const ParkingHighway = (() => {
  const board = {x:140,z:650,w:1160,d:2120};
  const bounds = {x:170,z:1495,w:770,d:365,h:47};
  const DAY = 86400, GAP = 7, SLOT = 19;
  // Advance motion and dispatch together, at 36 blocks per replay day. Keep
  // crash windows on the replay clock, independent of the traffic speed.
  const STEP = 3, BLOCK = 144, SIGNAL = 6, MERGE_DISTANCE = 42;
  const MOTION_DAY = 36 * BLOCK, MOTION_RATE = MOTION_DAY / DAY;
  const clamp = (x, a=0, b=1) => Math.max(a, Math.min(b, x));
  const mix = (a,b,t) => a + (b-a)*t;
  const smooth = t => { t=clamp(t); return t*t*(3-2*t); };
  function seed(n) {
    n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
    n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  const flat = (y, points) => points.map(([x,z]) => [x,y,z]);
  const roads = [
    {id:'408-East', lanes:3, speed:2.45, points:flat(21,[[-440,1578],[-233,1577],[20,1575],[201,1572],[399,1570],[549,1571],[665,1557],[720,1540]])},
    {id:'408-West', lanes:3, speed:2.45, points:flat(21,[[720,1522],[652,1538],[546,1550],[427,1553],[344,1553],[262,1552],[161,1554],[-80,1558],[-233,1559],[-440,1557]])},
    {id:'I4-South', lanes:3, speed:2.6, points:[[415.4,.14,410],[410,6,490],[407,14,567],[409,16,768],[409,17,900],[408,17,1048],[392,18,1192],[374,17,1295],[346,14,1403],[320,11,1480],[290,9,1547],[210,6,1710]]},
    {id:'I4-North', lanes:3, speed:2.6, points:[[285,6,1710],[362,9,1562],[419,12,1425],[450,16,1295],[463,17,1188],[471,17,1049],[468,16,858],[452,14,567],[433,4,455],[429.8,.14,410]]},
    {id:'I4-to-408-West', lanes:1, speed:1.84, points:[[394.7,.14,410],[385,14,580],[381,15,690],[384,17,788],[391,20,855],[387,23,996],[373,28,1110],[353,33,1195],[322,39,1296],[277,41,1356],[224,42,1407],[164,41,1443],[105,35,1464],[23,32,1489],[-69,29,1516],[-162,25,1538],[-229,22,1548],[-355,21,1546],[-440,21,1546]]},
    {id:'I4-to-408-East', lanes:1, speed:1.84, split:true, points:[[322,39,1296],[287,41,1385],[248,39,1476],[230,37,1531],[230,36,1569],[241,34,1609],[268,32,1644],[309,31,1677],[344,30,1686],[378,30,1686],[446,30,1672],[511,39,1630],[570,38,1603],[619,32,1586],[685,24,1564],[720,22,1551]]},
    {id:'408-to-I4', lanes:1, speed:1.92, points:[[720,22,1512],[699,29,1491],[655,34,1484],[610,39,1468],[569,42,1442],[540,41,1414],[517,39,1381],[502,35,1347],[489,29,1298],[486,24,1250],[487,21,1184],[483,18,1109],[480,17,1052],[478,16,858],[462,14,567],[444,4,455],[440,.14,410]]},
    {id:'I4-to-Downtown', lanes:1, speed:1.35, points:[[251,6,1710],[287,11,1637],[340,13,1532],[355,16,1492],[384,18,1396],[404,13,1313],[417,8,1256],[421,4,1239],[426,.12,1217]]}
  ];
  const surface = [
    [[-233,410],[-231,606],[-228,812],[-226,1018],[-224,1226],[-222,1420],[-219,1710]],
    [[-440,602],[-231,606],[168,612],[365,609],[484,608],[720,607]],
    [[-440,812],[-228,812],[169,812],[373,808],[482,809],[720,810]],
    [[-440,1019],[-226,1018],[171,1015],[375,1012],[487,1004],[720,1001]],
    [[-440,1122],[-225,1120],[172,1118]], [[-440,1226],[-224,1226],[176,1221],[356,1218],[426,1217],[518,1212],[720,1211]],
    [[-440,1426],[-222,1420],[71,1416],[180,1429],[285,1450],[400,1460],[520,1465],[720,1465]],
    [[167,410],[168,612],[169,812],[171,1015],[176,1221],[180,1429],[182,1710]],
    [[-371,410],[-369,1018],[-375,1226]], [[-32,410],[-29,812],[-25,1225],[-21,1420]],
    [[482,408],[480,612],[482,809],[487,1004],[517,1169],[518,1212]],
    [[620,410],[617,810],[618,1004],[621,1211],[625,1465]],
    [[426,1217],[435,1203],[474,1197],[501,1189],[517,1169]]
  ];

  function path(points) {
    const lengths = [0];
    for(let i=1;i<points.length;i++) lengths.push(lengths.at(-1)+Math.hypot(points[i][0]-points[i-1][0],points[i][2]-points[i-1][2]));
    const length = lengths.at(-1);
    function sample(s) {
      s = clamp(s,0,length);
      let i=1;
      while(i<lengths.length-1 && lengths[i]<s) i++;
      const a=points[i-1], b=points[i], t=(s-lengths[i-1])/(lengths[i]-lengths[i-1]);
      return [mix(a[0],b[0],t),mix(a[1],b[1],t),mix(a[2],b[2],t)];
    }
    function pose(s, offset=0) {
      const [x,y,z]=sample(s), a=sample(s-6), b=sample(s+6);
      const scale=1/Math.hypot(b[0]-a[0],b[2]-a[2]);
      const dx=(b[0]-a[0])*scale, dz=(b[2]-a[2])*scale;
      return {x:x-dz*offset,y,z:z+dx*offset,dx,dz,pitch:Math.atan((b[1]-a[1])*scale)};
    }
    return {length, lengths, pose};
  }
  const lanes = roads.map((r,index)=>({...r, index, ...path(r.points)}));
  const laneOffset = (n,i) => (i-(n-1)/2)*4.2;
  const westRamp = lanes.find(r=>r.id==='I4-to-408-West');
  const eastRamp = lanes.find(r=>r.split);
  const forkIndex = westRamp.points.findIndex(([x,,z])=>x===eastRamp.points[0][0] && z===eastRamp.points[0][2]);
  const fork = westRamp.lengths[forkIndex];
  const flyover = path([...westRamp.points.slice(0,forkIndex),...eastRamp.points]);
  const exit = lanes.find(r=>r.id==='I4-to-Downtown');
  const exitTrip = path([...exit.points,[470,.12,1215],[518,.12,1212],[575,.12,1211.7]]);

  function incidentFor(day) {
    if (seed(day*67+181) > .88) return null;
    const start = day*DAY+Math.round((14.3+seed(day*67+182)*2.3)*3600);
    const clear = start+30*60;
    return {start,clear,road:seed(day*67+184)>.5 ? '408-East' : '408-West',distance:460+Math.round(seed(day*67+185)*220)};
  }
  function incidentAt(clock) {
    if (!Number.isFinite(clock)) return null;
    const event = incidentFor(Math.floor(clock/DAY));
    return event && clock>=event.start && clock<event.clear ? event : null;
  }
  function intensity(time) {
    const h=Math.floor(((time%DAY+DAY)%DAY)/360)/10;
    const rush=(peak,width)=>Math.max(0,1-Math.abs(h-peak)/width);
    return .17+.33*smooth((h-4.8)/3.2)*smooth((23-h)/3.3) + .35*Math.max(rush(8,2.1),rush(17.2,2.5));
  }
  function dispatch(slot, road, lane) {
    const key=slot*311+road.index*23+lane*7;
    const birth=slot*SLOT+seed(key+5)*6;
    const phase=2*Math.PI*(birth/245+road.index*.39+lane*.16);
    const wave=.66+.34*Math.sin(phase);
    const multiplier=road.index<2 ? 1 : road.index<4 ? .63 : road===exit ? .10 : .41;
    const guaranteed=road.index<2 && (slot + road.index*2 + lane*3)%10===0;
    return guaranteed || seed(key+6) < intensity(birth/MOTION_RATE)*wave*multiplier ? {birth,key} : null;
  }

  const mainlines=lanes.filter(road=>road.lanes>1);
  const ramps=lanes.filter(road=>road.lanes===1 && !road.split);
  const occupies=(car,lane)=>car.lane===lane||car.merge?.to===lane;
  const closure=(event,lane,time)=>event&&lane>0&&time>=event.start&&time<event.clear-(lane===1?660*MOTION_RATE:0);
  const clone=roads=>roads.map(cars=>cars.map(car=>({...car})));

  function advance(road, cars, time, event) {
    const end=time+STEP;
    cars.sort((a,b)=>b.s-a.s);
    const stop=event?event.distance-24:Infinity;
    const closed=[0,1,2].map(lane=>closure(event,lane,end));
    for(const [i,car] of cars.entries()) {
      if(car.merge||time<car.nextMerge||car.v<.42||car.s<55||car.s>road.length-85) continue;
      const blocked=closed[car.lane]&&car.s<=stop&&car.s>stop-210;
      if(blocked&&car.s>stop-MERGE_DISTANCE-17) continue;
      const ahead=cars.slice(0,i).findLast(other=>occupies(other,car.lane));
      const slow=ahead&&ahead.s-car.s<42&&ahead.v<car.cruise-.23;
      const choice=(blocked||slow)?car.lane-1:car.lane+1;
      if(choice<0||choice>=road.lanes||closed[choice]&&car.s<event.distance+32) continue;
      const front=cars.slice(0,i).findLast(other=>occupies(other,choice));
      const rear=cars.slice(i+1).find(other=>occupies(other,choice));
      // Use a gap at both ends of the manoeuvre; never cross two lanes at once.
      const horizon=SIGNAL+MERGE_DISTANCE/Math.max(1,car.v);
      const nose=front?front.s-car.s:Infinity, tail=rear?car.s-rear.s:Infinity;
      const needFront=GAP+4+Math.max(0,car.v-(front?.v??car.v))*horizon;
      const needRear=GAP+4+Math.max(0,(rear?.v??car.v)-car.v)*horizon;
      if(nose<needFront||tail<needRear||choice>car.lane&&(nose<50||car.v<road.speed*.65||front&&front.v<car.v-.20)) continue;
      car.merge={to:choice,start:time+SIGNAL,origin:null};
    }

    const leaders=[];
    for(const car of cars) {
      let cap=Infinity, target=car.cruise;
      for(let lane=0;lane<road.lanes;lane++) {
        if(!occupies(car,lane)) continue;
        const leader=leaders[lane];
        if(leader) {
          cap=Math.min(cap,leader.s-GAP);
          target=Math.min(target,Math.max(0,leader.v+(leader.s-car.s-GAP-STEP*car.v)/12));
        }
        if(closed[lane] && car.s<=stop) {
          cap=Math.min(cap,stop);
          target=Math.min(target,(stop-car.s)/10);
        }
      }
      const v=car.v+clamp(target-car.v,-.24*STEP,.10*STEP);
      const next=Math.max(car.s,Math.min(cap,car.s+v*STEP));
      const speed=(next-car.s)/STEP;
      car.braking=speed<car.v-.08||speed<.30;
      car.v=speed;
      car.s=next;
      // Reserve both lanes for the entire signal and lateral move.
      leaders[car.lane]=car;
      if(car.merge) {
        leaders[car.merge.to]=car;
        if(car.merge.origin===null && end>=car.merge.start) car.merge={...car.merge,origin:car.s};
        if(car.merge.origin!==null && car.s>=car.merge.origin+MERGE_DISTANCE) {
          car.lane=car.merge.to;
          car.merge=null;
          car.nextMerge=end+85;
        }
      }
    }
    // Move the invisible leader beyond the fade-out before removing it, so
    // interpolation on the exit frame cannot compress the gap to its follower.
    for(let i=cars.length-1;i>=0;i--) if(cars[i].s>=road.length+GAP+8) cars.splice(i,1);
    for(let lane=0;lane<road.lanes;lane++) for(let slot=Math.floor((time-6)/SLOT);slot<=Math.floor(end/SLOT);slot++) {
      const trip=dispatch(slot,road,lane);
      if(!trip||trip.birth<=time||trip.birth>end||cars.some(car=>car.s<16&&occupies(car,lane))) continue;
      const cruise=road.speed*(.74+.26*seed(trip.key+15));
      cars.push({id:`${road.index}:${lane}:${slot}`,lane,s:0,v:cruise,cruise,merge:null,nextMerge:end+35,
        color:Math.floor(seed(trip.key+11)*6),braking:false});
    }
  }

  function create() {
    const days=new Map(), blocks=new Map();
    function blockAt(clock) {
      const start=Math.floor(clock/BLOCK)*BLOCK;
      if(blocks.has(start)) return blocks.get(start);
      const day=Math.floor(start/MOTION_DAY), incident=incidentFor(day);
      const event=incident && {...incident,start:incident.start*MOTION_RATE,clear:incident.clear*MOTION_RATE};
      if(!days.has(day)) {
        if(days.size===3) days.delete(days.keys().next().value);
        days.set(day,new Map([[day*MOTION_DAY-1200,mainlines.map(()=>[])]]));
      }
      const saved=days.get(day);
      let time=Math.max(...[...saved.keys()].filter(t=>t<=start));
      const cars=clone(saved.get(time));
      const step=()=>{mainlines.forEach((road,i)=>advance(road,cars[i],time,event?.road===road.id?event:null));time+=STEP;};
      while(time<start) {step();if(time%BLOCK===0) saved.set(time,clone(cars));}
      const frames=[clone(cars)];
      while(time<start+BLOCK) {step();frames.push(clone(cars));}
      saved.set(time,frames.at(-1));
      if(blocks.size===4) blocks.delete(blocks.keys().next().value);
      const block={start,frames};
      blocks.set(start,block);
      return block;
    }

    function at(clock) {
      if(!Number.isFinite(clock)) return [];
      clock *= MOTION_RATE;
      const {start,frames}=blockAt(clock);
      const frame=Math.floor((clock-start)/STEP), f=(clock-start)/STEP-frame, cars=[];
      for(const [i,road] of mainlines.entries()) {
        const next=new Map(frames[frame+1][i].map(car=>[car.id,car]));
        for(const car of frames[frame][i]) {
          const after=next.get(car.id), s=mix(car.s,after?.s??road.length,f);
          if(s<2||s>road.length-2) continue;
          const merge=car.merge??after?.merge;
          const u=merge?.origin==null?0:clamp((s-merge.origin)/MERGE_DISTANCE);
          const fraction=smooth(u);
          const offset=laneOffset(road.lanes,merge?mix(car.lane,merge.to,fraction):car.lane);
          const p=road.pose(s,offset);
          const shift=merge?(laneOffset(road.lanes,merge.to)-laneOffset(road.lanes,car.lane))*6*u*(1-u)/MERGE_DISTANCE:0;
          const dx=p.dx-p.dz*shift, dz=p.dz+p.dx*shift, norm=Math.hypot(dx,dz);
          const speed=mix(car.v,after?.v??car.v,f)*MOTION_RATE;
          cars.push({...p,dx:dx/norm,dz:dz/norm,id:car.id,road:road.id,lane:car.lane,s,offset,speed,
            waiting:speed<.12*MOTION_RATE,braking:car.braking,signal:merge?(merge.to<car.lane?'left':'right'):null,
            color:car.color,opacity:clamp(Math.min(s,road.length-s)/12)});
        }
      }
      for(const road of ramps) {
        const horizon=road===westRamp?Math.max(road.length,flyover.length):road===exit?exitTrip.length:road.length;
        for(let slot=Math.floor((clock-horizon/road.speed-10)/SLOT);slot<=Math.floor(clock/SLOT);slot++) {
          const trip=dispatch(slot,road,0);
          if(!trip||trip.birth>clock) continue;
          const s=(clock-trip.birth)*road.speed;
          const turns=road===westRamp&&seed(trip.key+83)<.38;
          const route=turns?flyover:road===exit?exitTrip:road;
          if(s<2||s>route.length-2) continue;
          const turned=turns&&s>=fork;
          cars.push({id:`${road.index}:0:${slot}`,road:turned?eastRamp.id:road.id,lane:0,s:turned?s-fork:s,
            ...route.pose(s),speed:road.speed*MOTION_RATE,offset:0,waiting:false,color:Math.floor(seed(trip.key+11)*6),
            opacity:clamp(Math.min(s,route.length-s)/12)});
        }
      }
      return cars;
    }
    return {roads:lanes.map(road=>({...road,speed:road.speed*MOTION_RATE})),at};
  }
  return {board,bounds,surface,create,incidentAt,path,laneOffset};
})();
if (typeof module !== 'undefined') module.exports = ParkingHighway;
