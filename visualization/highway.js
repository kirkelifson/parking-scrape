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
    {id:'408-West', lanes:3, speed:2.45, points:flat(21,[[720,1522],[652,1538],[546,1550],[427,1553],[344,1553],[262,1552],[161,1554],[-80,1558],[-233,1559],[-357.5,1556.8],[-440,1557]])},
    // General-purpose lanes use the projected I-4 ways, not the old Express/ramp
    // endpoints at Robinson. Elevations are schematic; the map only gives layers.
    {id:'I4-South', lanes:3, speed:2.6, points:[
      [413.4,15,-410],[402,15,-339.4],[393.1,12,-250.7],[387.7,11,-165.5],[385.3,12,-79.5],[385.4,14,-28.6],
      [386.2,14,15.4],[390.9,14,179.1],[393,14,217.3],[395,15,339.5],[393.7,16,393.3],[394.8,16,416.5],
      [406.8,14,567.3],[408.1,15,620.6],[409,16,768],[411,17,900],[408,17,1048],[392,18,1192],
      [374,17,1295],[346,14,1403],[320,11,1480],[290,9,1547],[210,6,1710]]},
    {id:'I4-North', lanes:3, speed:2.6, points:[
      [285,6,1710],[362,9,1562],[419,12,1425],[450,16,1295],[463,17,1188],[471.2,17,1048.5],
      [468.5,16,857.6],[452.1,14,567],[447.2,16,417],[445.5,15,341.3],[442.4,14,289.6],[439.5,14,218.1],
      [437.9,14,183.4],[432.5,13,75.8],[430.7,14,15.6],[430.4,14,-28.3],[431,12,-81.5],[432.9,11,-178.1],
      [435.3,12,-252.2],[443.7,15,-333.4],[448.6,15,-377.3],[453.9,15,-410]]},
    {id:'I4-to-408-West', lanes:1, speed:1.84, points:[
      [406.4,25.5,491],[394.3,25,548.2],[384.5,25,605],[380.6,25,668.7],[384.2,25,788.1],
      [391.1,24,854.8],[387.1,25,995.8],[373.4,28,1109.7],[353.4,33,1195.5],[322,39,1296],
      [277,41,1356],[224,42,1407],[164,41,1443],[105,35,1464],[23,32,1489],[-69,29,1516],
      [-162,25,1538],[-229,22,1548],[-265,21,1549.2]]},
    {id:'I4-to-408-East', lanes:1, speed:1.84, split:true, points:[[322,39,1296],[287,41,1385],[248,39,1476],[230,37,1531],[230,36,1569],[241,34,1609],[268,32,1644],[309,31,1677],[344,30,1686],[378,30,1686],[446,30,1672],[511,39,1630],[570,38,1603],[619,32,1586],[685,24,1564],[720,22,1551]]},
    {id:'408-to-I4', lanes:1, speed:1.92, points:[
      [720,27,1490.2],[698.7,30,1490.6],[654.6,34,1484.2],[610.1,39,1468.3],[569,42,1441.6],
      [540.2,41,1413.9],[517.2,39,1381],[501.8,35,1347.4],[489.5,29,1297.6],[485.6,24,1249.9],
      [487.3,21,1184.3],[482.9,17.3,1109]]},
    // Northbound Express exit: South Street junction, then the mapped bypass
    // (1111925033) into northbound South Garland Avenue, not an eastbound jump.
    {id:'I4-to-Downtown', lanes:1, speed:1.35, atGradeFrom:9, points:[
      [252.4,6,1710],[271.6,9,1671.5],[340.5,13,1532.3],[355.3,16,1491.7],[383.8,17,1396],
      [403.7,9.5,1313.2],[417.4,4,1256.2],[420.9,2.2,1239.4],[422.5,1.4,1231.3],[425.9,.12,1217.2],
      [429.3,.12,1207.3],[435.2,.12,1203.4],[474.2,.12,1197.1],[493,.12,1193.6],[501.4,.12,1189.4],
      [508.6,.12,1181.4],[517.4,.12,1169.1]]},
    // The median pair is separately mapped as I-4 Express. The southbound
    // road rises to carry the SR 408 flyover across the general-purpose deck.
    {id:'I4-Express-South', lanes:2, speed:2.6, points:[
      [427.8,15,-410],[421.5,15,-371],[416.6,15,-337.1],[409.1,12,-257.9],[404.4,11,-175.3],
      [400,12,-70.5],[400.5,14,-28.5],[401.7,14,16.7],[406,14,130.8],[407.6,14,174.7],[409,14,219.9],
      [411.5,19,305.5],[411.8,22,340.1],[414.4,24,383.9],[415.5,25,416.5],[420.9,24,523.4],[422.8,22,567.3],
      [428.3,19,689.1],[429.8,19,734.8],[432.6,18,828.6],[432.1,17,910.6],[423.7,17,1049.2],
      [418.5,17,1113.6],[407.5,18,1193.3],[399.8,18,1238.5],[388.6,17,1298.3],[363.5,14,1401.5],
      [350.1,12,1442.7],[331.7,11,1491.4],[313.4,9,1537],[287.4,8,1605.1],[249.4,6,1683.7],[236.5,6,1710]]},
    {id:'I4-Express-North', lanes:2, speed:2.6, points:[
      [265,6,1710],[277,7,1687.3],[312.7,8,1623.1],[362.7,10,1527],[379.5,11,1488.3],[403.5,13,1414.8],
      [419,14,1360.7],[429.5,15,1322.2],[436.6,16,1276.3],[440.2,17,1241.3],[446,17,1190.5],[452.2,17,1049.3],
      [449.2,17,899],[444.5,16,784],[440.7,15,696.8],[435.5,14,566.8],[433,15,511.3],[429.8,16,416.9],
      [426.9,15,340.1],[424.8,14,296.7],[422.4,14,220.6],[420.9,14,175.3],[416.4,13,50],[415.2,14,15.6],
      [413.9,14,-28.3],[412.4,12,-82.5],[412.4,12,-113],[415.5,11,-176.7],[420.2,12,-251.9],
      [429.3,15,-335.5],[430.8,15,-349.3],[439.9,15,-410]]}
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
      // Clamp the heading's center so the tangent still samples inside the road.
      s = clamp(s,0,length);
      const [x,y,z]=sample(s), a=sample(s-6), b=sample(s+6);
      const scale=1/Math.hypot(b[0]-a[0],b[2]-a[2]);
      const dx=(b[0]-a[0])*scale, dz=(b[2]-a[2])*scale;
      return {x:x-dz*offset,y,z:z+dx*offset,dx,dz,pitch:Math.atan((b[1]-a[1])*scale)};
    }
    return {length, lengths, pose};
  }
  const laneOffset = (n,i) => (i-(n-1)/2)*4.2;
  // Keep the mapped additions on the outside of the through lanes. In this
  // reduced-lane schematic they continue to the board edge without weaving;
  // riders retain their identity and never compete for the same pavement.
  const connections={};
  function connect(rampId, roadId, node, taper) {
    const road=roads.find(r=>r.id===roadId), route=path(road.points);
    const start=route.lengths[road.points.findIndex(node)], offset=laneOffset(road.lanes,road.lanes);
    road.auxiliary={start,taper,offset};
    const ramp=roads.find(r=>r.id===rampId), inlet=route.pose(start,offset);
    ramp.join=true;
    ramp.points.push([inlet.x,inlet.y,inlet.z]);
    connections[rampId]={road,route,start,offset};
  }
  connect('408-to-I4','I4-North',p=>p[2]===1048.5,26);
  connect('I4-to-408-West','408-West',p=>p[0]===-357.5,50);
  const expressSouth = roads.find(r=>r.id==='I4-Express-South'), expressPath=path(expressSouth.points);
  const rampApproach = expressPath.lengths[expressSouth.points.findIndex(p=>p[2]===416.5)];
  const exitOffset = laneOffset(expressSouth.lanes,expressSouth.lanes-1);
  const gore = expressPath.pose(rampApproach,exitOffset);
  expressSouth.branch = rampApproach;
  roads.find(r=>r.id==='I4-to-408-West').points.unshift([gore.x,gore.y,gore.z]);
  const lanes = roads.map((r,index)=>({...r, index, ...path(r.points)}));
  for(const lane of lanes) if(connections[lane.id]) {
    const c=connections[lane.id];
    c.length=lane.length+c.route.length-c.start;
  }
  const westRamp = lanes.find(r=>r.id==='I4-to-408-West');
  const eastRamp = lanes.find(r=>r.split);
  const forkIndex = westRamp.points.findIndex(([x,,z])=>x===eastRamp.points[0][0] && z===eastRamp.points[0][2]);
  const fork = westRamp.lengths[forkIndex];
  westRamp.diverge = fork;
  const flyover = path([...westRamp.points.slice(0,forkIndex),...eastRamp.points]);
  const exit = lanes.find(r=>r.id==='I4-to-Downtown');
  const exitTrip = path([...exit.points,[517,.12,1159],[516,.12,1146.7],[513,.12,1125.8]]);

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
  // The seconds *before* a crash, while the traffic is still flowing: callers
  // stage the wreck's run-up like incidentPace slows the clock for it.
  function incidentSoon(clock, lead=300) {
    if (!Number.isFinite(clock) || lead<0) return null;
    const event = incidentFor(Math.floor(clock/DAY));
    return event && clock>=event.start-lead && clock<event.clear ? event : null;
  }
  function incidentPace(clock) {
    if (!Number.isFinite(clock)) return 1;
    const event=incidentFor(Math.floor(clock/DAY));
    if (!event) return 1;
    // Slow the display clock, not the simulated incident or its seek boundaries.
    const approach=300;
    const fade=Math.min(clock-event.start+approach,event.clear+approach-clock)/approach;
    return mix(1,12,smooth(fade));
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

  const mainlines=lanes.filter(road=>road.lanes>1 && road.id!==expressSouth.id);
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
        const connection=connections[road.id];
        const horizon=road===westRamp?Math.max(rampApproach+connection.length,rampApproach+flyover.length,expressPath.length):
          road===exit?exitTrip.length:connection?.length??road.length;
        for(let slot=Math.floor((clock-horizon/road.speed-10)/SLOT);slot<=Math.floor(clock/SLOT);slot++) {
          const trip=dispatch(slot,road,0);
          if(!trip||trip.birth>clock) continue;
          const traveled=(clock-trip.birth)*road.speed;
          const continuing=road===westRamp&&seed(trip.key+82)<.28;
          if(road===westRamp&&(continuing||traveled<rampApproach)) {
            if(traveled<2||traveled>expressPath.length-2) continue;
            cars.push({id:`${road.index}:0:${slot}`,road:expressSouth.id,lane:expressSouth.lanes-1,s:traveled,
              ...expressPath.pose(traveled,exitOffset),speed:road.speed*MOTION_RATE,offset:exitOffset,waiting:false,
              color:Math.floor(seed(trip.key+11)*6),opacity:clamp(Math.min(traveled,expressPath.length-traveled)/12)});
            continue;
          }
          const s=road===westRamp?traveled-rampApproach:traveled;
          const turns=road===westRamp&&seed(trip.key+83)<.38;
          const route=turns?flyover:road===exit?exitTrip:road;
          const joining=turns?null:connection;
          const end=joining?.length??route.length;
          if((road!==westRamp&&s<2)||s>end-2) continue;
          const turned=turns&&s>=fork;
          const joined=joining&&s>=road.length;
          const station=joined?s-road.length+joining.start:turned?s-fork:s;
          cars.push({id:`${road.index}:0:${slot}`,road:joined?joining.road.id:turned?eastRamp.id:road.id,
            lane:joined?joining.road.lanes:0,s:station,...(joined?joining.route.pose(station,joining.offset):route.pose(s)),
            speed:road.speed*MOTION_RATE,offset:joined?joining.offset:0,waiting:false,color:Math.floor(seed(trip.key+11)*6),
            opacity:clamp(Math.min(traveled,end-s)/12)});
        }
      }
      return cars;
    }
    return {roads:lanes.map(road=>({...road,speed:road.speed*MOTION_RATE})),at};
  }
  return {board,bounds,create,incidentAt,incidentSoon,incidentPace,path,laneOffset};
})();
if (typeof module !== 'undefined') module.exports = ParkingHighway;
