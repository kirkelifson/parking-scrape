/* Campus surface parking: mapped access aisles, illustrative turnover. */
'use strict';
const ParkingSurfaceLots = (() => {
  const Traffic = typeof module !== 'undefined' ? require('./traffic.js') : ParkingTraffic;
  const Layout = typeof module !== 'undefined' ? require('./map-layout.js') : ParkingMapLayout;
  const Paths = typeof module !== 'undefined' ? require('./campus-paths.js') : ParkingCampusPaths;
  const {CAR,separation} = Traffic;
  const BLOCK=2400, DAY=86400, BAY_START=13;
  const AISLE=7.9, STALL_DEPTH=5.8, STALL_WIDTH=3.1, STALL_OFFSET=(AISLE+STALL_DEPTH)/2, STRIPE=.20;
  const clamp = t => Math.max(0,Math.min(1,t));
  const smooth = t => {t=clamp(t);return t*t*(3-2*t);};
  const mix = (a,b,t) => a+(b-a)*t;
  const between = (a,b,t) => [mix(a[0],b[0],t),mix(a[1],b[1],t)];
  const gap = (a,b) => Math.hypot(b[0]-a[0],b[1]-a[1]);
  const unit = (a,b) => { const d=gap(a,b)||1; return [(b[0]-a[0])/d,(b[1]-a[1])/d]; };
  const offset = (p,u,n) => [p[0]+u[0]*n,p[1]+u[1]*n];
  const mod = (n,d) => (n%d+d)%d;
  const poses = (p,d) => ({x:p[0],z:p[1],dx:d[0],dz:d[1]});

  // Entrance-to-row centerlines follow OSM service/parking aisles. Stall depth and markings are illustrative.
  const specs = [
    ['D2', [415,-127], [[421.4,-66.5],[417.4,-79.6],[435.5,-82],[396.3,-184.2]]],
    ['H4', [-438,-27], [[-384.5,-70.6],[-384.3,-46.5],[-383.2,-34.7],[-483.9,-19.3]]],
    ['H9', [-329,-253], [[-389.8,-221.2],[-365.8,-244.9],[-358.8,-236.4],[-351.5,-232.7],[-307.5,-232.7]]],
    ['B3', [-311,488], [[-286.2,426.1],[-287.5,436.4],[-338.2,526.9]]],
    ['B6', [-220,681], [[-274.6,709],[-259.1,701],[-241.7,710.8],[-210.8,652.9]]],
    ['B12',[421,612], [[384.6,626],[395.7,620.2],[412.1,611.7],[446.2,609.5]]],
    ['C2', [440,158], [[497,122.1],[498,130.6],[497.9,136.3],[480.3,158.2],[473.9,164.2],[399.3,179.7]]],
    ['Stadium south',[710,-378], [[739.2,-339.1],[738.8,-355.2],[738.7,-376.4],[686.1,-376.0]]]
  ];

  const frontages = {D2:77,H4:23,H9:23,B3:16,B6:22,B12:15,C2:28,'Stadium south':14};
  // OSM way 305805695 links H9 to Aquarius through H8's service aisle.
  const h8Access=[[-460.3,-69.6],[-461.1,-151],[-350.2,-260.2]];

  // Stationary-only lots. Match the UCF names to an interior point and the
  // corresponding OSM parking footprint. The lines are short excerpts from
  // mapped vehicle service ways, not inferred entrances or pedestrian paths.
  const stationarySpecs = [
    ['D1',[327,-92], [ // parking way 171062397
      [[381.3,-57.5],[373,-81],[362.9,-104.5],[351.1,-128.6],[343.3,-142.3]], // 171062395
      [[275.7,-102],[292.8,-112.8],[368.1,-156.8]], // 171062396
      [[360.3,-51.8],[356.8,-68.3],[346.8,-93.5],[326.9,-132.7]], // 171062404
      [[381.3,-57.5],[370.5,-53.3],[360.3,-51.8],[320.1,-51.2]], // 171062406
      [[320.1,-51.2],[318.5,-59],[299.9,-101.1],[286.6,-123.1],[270.3,-145.6],[257.4,-160.5],[224.6,-192.5]], // 171062407
      [[340.1,-51.5],[339.8,-57.1],[335.6,-69.4],[325.6,-92.2],[314.6,-114.7],[309.8,-122.7]], // 171062409
      [[299.7,-50.9],[291,-74.9],[269.5,-112.6],[261.7,-123.8],[250.9,-137.2],[216.2,-172.6]], // 171062413
      [[292.5,-29.2],[292.8,-50.8]], // 304914991
      [[309.8,-122.7],[303.6,-133],[275.3,-169.8]], // 338565072
      [[326.9,-132.7],[317.5,-146.9],[289,-182.9]], // 338565073
      [[343.3,-142.3],[334.7,-155.6],[309.8,-187.8]], // 338565074
      [[224.6,-192.5],[216.2,-172.6],[210.8,-156.3],[210,-151.4],[235.4,-125.2],[248.2,-107.4],[254.6,-108.4],[266.3,-117.2]], // 338565075
      [[292.8,-50.8],[284.4,-51.6],[281.1,-53.2],[270.6,-74.6],[270.6,-78],[273.4,-81.2],[283.6,-88.3]], // 394254371
      [[309.8,-187.8],[304.3,-190.9],[297.9,-189.5],[289,-182.9],[260.6,-156.8]], // 511295618
      [[396.2,-62.3],[381.3,-57.5]], // 531233314
      [[299.7,-50.9],[292.8,-50.8]], // 1074122388
      [[320.1,-51.2],[299.7,-50.9]], // 1074122389
    ]],
    ['H10',[-254,-405], [ // parking way 271287330
      [[-293.4,-425.4],[-288.1,-430.5],[-276.1,-437.3],[-255.7,-403.4],[-205.9,-443.4]], // 209747681
    ]],
    ['H3',[-453,87], [ // parking way 271287336
      [[-360.2,119],[-377.2,115.7],[-431.8,109.4],[-428.9,86],[-433.1,51.1]], // 271287337
      [[-474,64.5],[-477,84],[-480.8,101.3]], // 304914998
      [[-431.8,109.4],[-480.8,101.3]], // 304914999
      [[-477,84],[-375.6,97.9],[-377.2,115.7]], // 304915000
      [[-474,64.5],[-430.9,70.2]], // 304915001
      [[-480.8,101.3],[-482.6,110.6],[-478.4,129.4]], // 304915002
    ]],
    ['H2',[-296,41], [ // parking way 271287342
      [[-327.7,7.4],[-311.4,30.7],[-311.1,49.6]], // 271287341
      [[-212,49.8],[-212,32],[-311.4,30.7]], // 305010728
      [[-311.1,49.6],[-212,49.8]], // 305010729
    ]],
    ['B1',[-255,403], [ // parking way 271287346
      [[-281.2,426.9],[-235.4,349.2],[-232.5,346.8],[-226.2,343.7]], // 305010735
      [[-212,346.6],[-255.6,421.9],[-272.7,412.2]], // 305010736
      [[-226.2,343.7],[-218.7,343.8],[-212,346.6],[-197.1,354.6],[-196.3,357.8]], // 305010737
    ]],
    ['B2',[-109,459], [ // parking way 271287347
      [[-133.2,515.9],[-125.3,496.8]], // 305010739
      [[-108.1,400.1],[-95.6,412.7],[-137.3,488.4],[-125.3,496.8]], // 305010740
      [[-88.2,439.9],[-86.1,431.6],[-87.9,421.3],[-95.6,412.7]], // 305010741
      [[-88.2,439.9],[-120.4,497.5],[-125.3,496.8]], // 305010742
    ]],
    ['B4',[-168,578], [ // parking way 271287351
      [[-144.6,506.2],[-157.4,521.5],[-204.2,605.7],[-170.9,624.5],[-132.6,558],[-123.3,551.1]], // 305010738
      [[-188.3,614.7],[-133.2,515.9]], // 305010739
    ]],
    ['B5',[-375,592], [ // parking way 271290846
      [[-410,614.1],[-377.9,556.2],[-344,576.1],[-378.9,636.2]], // 305010748
      [[-394.4,625.1],[-361.2,566]], // 305010749
    ]],
    ['B7',[-133,817], [ // parking way 271290849
      [[-157.2,785.6],[-96.5,723.2],[-124.1,696]], // 305010755
      [[-171.4,771.5],[-111,708.9]], // 305010756
      [[-186,757],[-124.1,696]], // 305010758
      [[-129.8,866.1],[-92.6,828],[-134.8,787.4],[-172.2,824.5]], // 305010760
      [[-157.7,838.8],[-120.8,800.9]], // 305010761
      [[-144.1,852.1],[-106.9,814.2]], // 305010762
    ]],
    ['B15',[389,875], [ // parking way 271290851, north end in the replay board
      [[425.9,902],[362.9,904.1]], // 305805689
      [[408.6,1011.6],[398.5,908.3],[401.4,895.7],[401.4,848.6],[383.6,848.3],[383.6,898.9],[381.2,908.8],[391.4,1018.2]], // 305805690
      [[362.9,904.1],[373.1,1025.3]], // 305805691
    ]],
    ['B11',[324,595], [ // parking way 271290855
      [[258.3,626.9],[265.5,627.4],[272.6,625.7],[302.8,604]], // 209747690
      [[296.4,593.9],[277,604.3],[261.1,605]], // 305011383
      [[302.8,604],[296.4,593.9]], // 1063111667
      [[302.8,604],[309.5,604.3],[333.6,587.3]], // 1063111668
    ]],
    ['B10',[246,699], [ // parking way 271290856
      [[221.6,689.2],[233.5,701.2],[257.4,695],[260.8,688.4],[260,668],[254.7,658.7]], // 305011382
    ]],
    ['B9',[164,647], [ // parking way 271290857
      [[214.1,680.3],[205.3,670]], // 305805672
      [[163.4,609.3],[200.9,607.2],[206.1,665],[205.3,670]], // 305805673
      [[205.3,670],[187,680.5],[178.3,683.6],[169.4,684.9],[158.7,686],[137.7,684.4],[130.4,679.4],[122,590.2]], // 305805674
      [[190.3,678.6],[183.5,608.2]], // 305805675
      [[169.4,684.9],[161.6,587.8],[122,590.2]], // 305805676
      [[140.3,589.1],[147.6,685.2]], // 305805677
    ]],
    ['C3',[290,376], [ // parking way 271290858
      [[309.1,326.1],[232.9,380.3]], // 304914992
      [[320.1,341.4],[243.9,395.6]], // 304914993
      [[331.2,356.8],[262.4,406.9]], // 304914994
      [[274.2,422.3],[342.1,371.9]], // 304914995
      [[226.1,370.8],[181.6,403.9]], // 304914996
      [[270.8,433.1],[274.2,422.3]], // 1063111669
      [[262.9,422.1],[274.2,422.3]], // 1063111670
      [[262.4,406.9],[259.8,417.8]], // 1063111671
      [[262.4,406.9],[252.4,407.5]], // 1063111672
    ]],
    ['H7',[-190,-276], [ // parking way 271305856
      [[-257.9,-320.4],[-198.9,-287.6],[-168.2,-286.7],[-162.7,-283]], // 305805696
      [[-198.9,-287.6],[-198.4,-264.2],[-194.7,-261.5],[-162.7,-283],[-147.5,-292.2]], // 305805697
    ]],
    ['H6',[-281,-207], [ // parking way 271305859
      [[-307.5,-232.7],[-290.2,-222.5],[-275.5,-222.3]], // 305805698
      [[-290.2,-222.5],[-290.4,-201.3],[-275.2,-201.3],[-275.5,-222.3]], // 305805699
    ]],
    ['H8',[-404,-183], [ // parking way 271305863
      h8Access, // 305805695
      [[-441.8,-170],[-433.8,-167.3],[-384.8,-167.3],[-385.6,-214.7],[-389.8,-221.2]], // 305805703
      [[-405.2,-206],[-403.4,-200],[-403.4,-167.3]], // 305805704
      [[-423.7,-187.8],[-421.8,-182.2],[-421.5,-167.3]], // 305805705
    ]],
    ['H5',[-331,-114], [ // parking way 271305865
      [[-329.7,-71.2],[-330.3,-131.4]], // 305805706
      [[-312.7,-131.4],[-348.6,-131.4]], // 305805707
      [[-348.6,-131.4],[-348.6,-90.8],[-329.9,-90.6],[-312.2,-91.1],[-312.7,-131.4]], // 305805708
    ]]
  ];

  // Schematic paint-only aisles, surveyed against each paved outline. Coordinates are
  // meters along and across the last mapped drive segment; branches join it or a prior aisle.
  const branches = {
    D2: [[[7.3,0],[7.3,-19.5],[94,-19.5]], [[105,0],[105,19.5],[1,19.5]]],
    H4: [[[7,0],[7,19.5],[102,19.5]], [[99,0],[99,-19.5],[50,-19.5]],
      [[99,-19.5],[99,-35.8],[71,-35.8]], [[6,0],[6,-13],[-35,-13]]],
    H9: [[[0,0],[0,-27],[49,-27]], [[49,-27],[49,-46.5],[23,-46.5]]],
    B3: [[[102,0],[102,19.5],[34,19.5]], [[102,0],[102,-19.5],[10,-19.5]]],
    B6: [[[62.5,0],[62.5,19.5],[0,19.5]], [[62.5,0],[62.5,-19.5],[10,-19.5]]],
    C2: [[[7,0],[7,19.5],[69,19.5]], [[64,19.5],[64,33],[43,33]]],
    'Stadium south': [[[4.5,0],[4.5,15.8],[53,15.8]], [[4.5,0],[4.5,-15.8],[53,-15.8]]]
  };

  function contains(points,[x,z]) {
    let inside = false;
    for(let i=0,j=points.length-1;i<points.length;j=i++) {
      const [a,b]=points[i], [c,d]=points[j];
      if((b>z)!==(d>z) && x < a+(c-a)*(z-b)/(d-b)) inside=!inside;
    }
    return inside;
  }

  function orientedRect({x,z,dx,dz},a,b) {
    return [[-a,-b],[a,-b],[a,b],[-a,b]].map(([p,q])=>[x+p*dx-q*dz,z+p*dz+q*dx]);
  }
  const footprint = (pose,margin=0) => orientedRect(pose,CAR.length/2+margin,CAR.width/2+margin);
  const stallArea = (pose,margin=0) => orientedRect(pose,STALL_DEPTH/2+margin,STALL_WIDTH/2+margin);

  function path(points) {
    const lengths=[0];
    for(let i=1;i<points.length;i++) lengths.push(lengths.at(-1)+gap(points[i-1],points[i]));
    const length=lengths.at(-1);
    function at(s) {
      s=Math.max(0,Math.min(s,length));
      let lo=1,hi=lengths.length-1;
      while(lo<hi) {const mid=(lo+hi)>>>1;if(lengths[mid]<s)lo=mid+1;else hi=mid;}
      const start=lengths[lo-1], span=lengths[lo]-start;
      return between(points[lo-1],points[lo],span?(s-start)/span:0);
    }
    return {points,length,at,pose(s,reverse=false) {
      const p=at(s), dir=unit(at(s-1.1),at(s+1.1));
      return poses(p,reverse ? [-dir[0],-dir[1]] : dir);
    }};
  }

  function curve(a,b,c,steps=12) {
    return Array.from({length:steps+1},(_,i)=>{const t=i/steps;return between(between(a,b,t),between(b,c,t),t);});
  }
  function rounded(points) {
    return [points[0],...points.slice(1,-1).flatMap((p,i)=>{
      const a=points[i], b=points[i+2];
      const turn=Math.min(5.8,gap(a,p)*.27,gap(b,p)*.27);
      return curve(offset(p,unit(p,a),turn),p,offset(p,unit(p,b),turn),6);
    }),points.at(-1)];
  }
  function box([x,z,w,d]) {
    return [[x-w/2,z-d/2],[x+w/2,z-d/2],[x+w/2,z+d/2],[x-w/2,z+d/2]];
  }
  function bounds(points) {
    return [Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))];
  }
  function intersects(a,b,margin) {
    return a[0]<b[2]+margin&&a[1]<b[3]+margin&&a[2]>b[0]-margin&&a[3]>b[1]-margin;
  }

  function region(area) { return {area,bounds:bounds(area)}; }
  function solidOverlap({area,holes},clip) {
    return holes?.length && Layout.buildingOverlapArea ? Layout.buildingOverlapArea({polygon:area,holes},clip) :
      Layout.polygonOverlapArea(area,clip);
  }
  function overlaps(area, ext, other) {
    return intersects(ext,other.bounds,0) && solidOverlap(other,area)>.001;
  }

  function stripeLot(id,polygon,drive,bays,obstacles,board) {
    const a=drive.at(-2), b=drive.at(-1), axis=unit(a,b), normal=[-axis[1],axis[0]];
    const world=([s,t])=>offset(offset(a,axis,s),normal,t);
    const paved=area=>Layout.polygonOverlapArea(polygon,area)>=Math.abs(Layout.signedArea(area))-.001;
    const avoid=area=>{const ext=bounds(area);return obstacles.every(other=>!overlaps(area,ext,other));};
    const marked=bays.map(({parked})=>({parked,...region(stallArea(parked))}));
    const driveAreas=drive.slice(1).map((p,i)=>region(Layout.roadArea(drive[i],p,AISLE,2.5,board)));
    // Share the mapped row's pitch with the animation so painted stops line up exactly.
    const aisles=[], rows=[{a,b,start:BAY_START%STALL_WIDTH}];
    for(const branch of branches[id] ?? []) {
      const points=branch.map(world);
      const strips=points.slice(1).map((p,i)=>region(Layout.roadArea(points[i],p,AISLE,AISLE,board)));
      // Keep a full junction on the connected aisle network, not a corner touch.
      const first=strips[0];
      if(![...driveAreas,...aisles].some(other=>Layout.polygonOverlapArea(other.area,first.area)>AISLE**2/4)) continue;
      if(!strips.every(({area,bounds:ext})=>paved(area)&&avoid(area)&&marked.every(stall=>!overlaps(area,ext,stall)))) continue;
      aisles.push(...strips);
      rows.push({a:points.at(-2),b:points.at(-1),start:STALL_WIDTH/2});
    }
    if(id==='B12') rows.push({a:drive.at(-3),b:a,start:STALL_WIDTH/2});
    const aisleMasks=[...driveAreas,...aisles];
    const sweep=bays.flatMap(bay=>bay.sweep);
    for(const {a,b,start} of rows) {
      const along=unit(a,b), length=gap(a,b);
      for(let s=start;s<=length-STALL_WIDTH/2;s+=STALL_WIDTH) for(const sign of [1,-1]) {
        const across=[-along[1]*sign,along[0]*sign];
        const parked=poses(offset(offset(a,along,s),across,STALL_OFFSET),across);
        const area=stallArea(parked), ext=bounds(area);
        if(!paved(stallArea(parked,.12)) || !avoid(area) ||
          aisleMasks.some(other=>overlaps(area,ext,other)) || marked.some(other=>overlaps(area,ext,other)) ||
          sweep.some(p=>separation(parked,p,.18)<0)) continue;
        marked.push({parked,area,bounds:ext});
      }
    }
    return {stalls:marked.map(({parked,area})=>({parked,area})), aisles:aisles.map(({area})=>area),
      driveAreas:driveAreas.map(({area})=>area)};
  }

  function fitLots(campus, corridors) {
    const parking=campus.detail?.parking;
    if(!parking) return [];
    const obstacles=[...campus.buildings.map(box),...Object.values(campus.garages).map(g=>g.polygon ?? box([g.x,g.z,g.w,g.d])),
      ...Object.values(campus.landmarks).map(p=>p.polygon)];
    if(campus.detail.footprints?.stadium) obstacles.push(campus.detail.footprints.stadium);
    const street=corridors.map(c=>({...c,bounds:bounds(c.area)}));
    const buildings=obstacles.map(area=>({area,bounds:bounds(area),building:true}));
    for(const {polygon,holes} of campus.contextBuildings ?? []) buildings.push({...region(polygon),holes,building:true});
    const masks=[...street,...buildings];
    const entrances=[];
    const animated=specs.flatMap(([id,anchor,drive],index)=>{
      const polygon=parking.find(p=>contains(p,anchor));
      if(!polygon) return [];
      const local=bounds(drive), nearby=[...street,...buildings].filter(b=>intersects(local,b.bounds,12));
      function clear(pose) {
        const corners=footprint(pose,.18), ext=bounds(corners);
        return nearby.every(other=>!intersects(ext,other.bounds,0)||
          (other.building ? solidOverlap(other,corners) : Layout.polygonOverlapArea(corners,other.area))<.005);
      }
      const from=drive.at(-2), till=drive.at(-1), forward=unit(from,till);
      const approach=path(rounded(drive));
      // Start just outside the live street's shoulder, then stay on this separate access aisle.
      let trim=0;
      for(;trim<24;trim+=.6) {
        if ([trim,trim+1.2,trim+3,trim+5].every(s=>clear(approach.pose(s)))) break;
      }
      if (trim>=24) return [];
      const root=approach.at(trim), rowLength=gap(from,till);
      // Keep only the part of the centerline beyond the selected entrance; sampled curves
      // preserve the actual turn into each lot even if the entrance had to be trimmed.
      const prefix=approach.points.filter((_,i)=>i>0&&approach.points[i]!==till);
      let pos=0;
      const base=[root,...prefix.filter((p,i)=>{pos+=gap(i?prefix[i-1]:drive[0],p); return pos>trim+.05;})];
      // First vertices of the row may lie past the start. Stay clear of this transition.
      const bays=[];
      for(let s=BAY_START;s<rowLength-5.5;s+=9.3) for(const sign of [1,-1]) {
        const across=[-forward[1]*sign,forward[0]*sign];
        const center=offset(from,forward,s), point=offset(center,across,6.85);
        const parked=poses(point,across);
        if (!footprint(parked,.48).every(p=>contains(polygon,p))||!clear(parked)) continue;
        const entry=offset(center,forward,-4.2), over=offset(center,forward,4.1);
        const pull=path(curve(entry,center,point)), back=path(curve(point,center,over));
        const incoming=path([...base,entry]);
        const outgoing=path([over,...base.slice().reverse()]);
        const maxLeg=Math.max(incoming.length+pull.length,outgoing.length+back.length);
        if(maxLeg>165) continue;
        // Use the parking-car orientation (reverse along the backing arc). Test the same
        // swept footprint used by final animation so stalls never intersect another run.
        const sample=(r,reverse)=>Array.from({length:Math.ceil(r.length/1.3)+1},(_,i)=>r.pose(r.length*i/Math.ceil(r.length/1.3),reverse));
        const sweep=[...sample(incoming),...sample(pull),...sample(back,true),...sample(outgoing)];
        if (!sweep.every(clear) || bays.some(b=>sweep.some(p=>separation(p,b.parked,.45)<0) ||
          b.sweep.some(p=>separation(p,parked,.45)<0))) continue;
        bays.push({point,parked,entry,incoming,outgoing,pull,back,sweep});
      }
      if(bays.length<3) return [];
      let start=drive[0], lead=[];
      if(id==='H4' || id==='H9') {
        // Only lot-bound cars use this short piece of inner Aquarius. Keep
        // it out of the shared graph so it can't become a through route.
        start=campus.roads[23][5];
        lead=[campus.roads[23][4],...(id==='H9' ? h8Access.slice(0,2) : []),drive[0]];
      }
      let length=0;
      const throat=approach.points.slice(1).filter((p,i)=>{
        length+=gap(approach.points[i],p);
        return length<trim-.05;
      });
      entrances.push({id,roadIndex:frontages[id],drive:[start,...lead,...throat,root]});
      const striping=bounds(polygon);
      const [l,t,r,b]=striping, animated=bays.slice(0,10);
      const diagram=stripeLot(id,polygon,drive,animated,masks.filter(other=>intersects(striping,other.bounds,1)),campus.size);
      return [{id,index,drive,polygon,bounds:{x:(l+r)/2,z:(t+b)/2,w:r-l,d:b-t,h:4},
        nearby:nearby.filter(b=>!b.building),bays:animated,...diagram}];
    });
    const routes=entrances.length ? Traffic.buildLotRoutes(campus,entrances) : {};
    for(const lot of animated) lot.routes=routes[lot.id];
    return [...animated,...fitStationaryLots(campus,masks,animated)];
  }

  function fitStationaryLots(campus, obstacles, animated) {
    const {detail,size}=campus;
    const occupied=new Set(animated.map(lot=>lot.polygon));
    const exclude=[...obstacles,...animated.flatMap(lot=>[...lot.driveAreas,...lot.aisles,
      ...lot.stalls.map(stall=>stall.area)].map(region)),
      ...[...detail.plazas,...detail.mall,...(detail.tailgateLawns ?? []),detail.reflecting,
        ...detail.fields.map(([,p])=>p),...detail.water.map(([,p])=>p)].map(region)];
    for (const [kind,points] of detail.paths) for (let i=1;i<points.length;i++) {
      const [x,z]=points[i-1], inMall=x>54&&x<270&&z>-391&&z<-44;
      const width=inMall?3.9:kind==='boardwalk'?3.4:2.1;
      const area=Layout.roadArea(points[i-1],points[i],width,width*.35,size);
      if(area.length) exclude.push(region(area));
    }
    const swept=animated.flatMap(lot=>lot.bays.flatMap(bay=>bay.sweep));
    for(const {routes} of animated) if(routes) for(const [dir,legs] of Object.entries(routes)) {
      for(const route of legs) for(let s=0;s<route.total;s+=1) swept.push(Traffic.carPose(route,s,dir==='inbound'));
    }
    return stationarySpecs.flatMap(([id,anchor,ways],index)=>{
      const polygon=detail.parking.find(p=>contains(p,anchor));
      if(!polygon || occupied.has(polygon)) return [];
      const ext=bounds(polygon), [l,t,r,b]=ext;
      const nearby=exclude.filter(other=>intersects(ext,other.bounds,1));
      const sweep=swept.filter(p=>p.x>l-4&&p.x<r+4&&p.z>t-4&&p.z<b+4);
      const paved=area=>Layout.polygonOverlapArea(polygon,area)>=Math.abs(Layout.signedArea(area))-.001;
      const clear=area=>{const ext=bounds(area);return nearby.every(other=>!overlaps(area,ext,other));};
      const segments=ways.flatMap(points=>points.slice(1).map((b,i)=>[points[i],b]));
      const axes=segments.map(([a,b])=>{
        const length=gap(a,b), along=unit(a,b);
        return {a,along,length,strip:(s,e)=>orientedRect(poses(offset(a,along,(s+e)/2),along),(e-s)/2,AISLE/2)};
      });
      // Keep every mapped aisle clear, including the turning/merge space at each end.
      const reservations=axes.map(({length,strip})=>region(strip(-2.5,length+2.5)));
      const marked=[], driveAreas=[];
      for (const {a,along,length,strip} of axes) {
        const count=Math.floor(length/STALL_WIDTH), start=(length-count*STALL_WIDTH)/2;
        let first=0;
        for (let i=0;i<=count;i++) {
          if(i<count) {
            const lane=strip(start+i*STALL_WIDTH,start+(i+1)*STALL_WIDTH);
            if(paved(lane) && clear(lane)) continue;
          }
          // Never narrow the drive to squeeze against a curb. Group whole unobstructed
          // lane sections before adding any perpendicular stalls along them.
          if(i-first>=3) {
            driveAreas.push(strip(start+first*STALL_WIDTH,start+i*STALL_WIDTH).reverse());
            for(let j=first;j<i;j++) for(const sign of [1,-1]) {
              const across=[-along[1]*sign,along[0]*sign];
              const parked=poses(offset(offset(a,along,start+(j+.5)*STALL_WIDTH),across,STALL_OFFSET),across);
              const area=stallArea(parked), ext=bounds(area);
              if(!paved(stallArea(parked,.12)) || !clear(area) ||
                reservations.some(other=>overlaps(area,ext,other)) || marked.some(other=>overlaps(area,ext,other)) ||
                sweep.some(p=>separation(parked,p,.18)<0)) continue;
              marked.push({parked,area,bounds:ext});
            }
          }
          first=i+1;
        }
      }
      if(marked.length<3) return [];
      occupied.add(polygon);
      exclude.push(...marked,...driveAreas.map(region));
      return [{id,index:specs.length+index,polygon,bounds:{x:(l+r)/2,z:(t+b)/2,w:r-l,d:b-t,h:4},
        drive:[],bays:[],aisles:[],driveAreas,stalls:marked.map(({parked,area})=>({parked,area}))}];
    });
  }

  function noise(x) {
    x=Math.imul(x^(x>>>16),0x7feb352d);x=Math.imul(x^(x>>>15),0x846ca68b);
    return ((x^(x>>>16))>>>0)/4294967296;
  }

  function routeClear(route,inbound,blocks) {
    for(let s=0;s<route.total;s+=2) if(blocks(Traffic.carPose(route,s,inbound))) return false;
    return !blocks(Traffic.carPose(route,route.total,inbound));
  }

  function protectWalkSites(campus,corridors,lots,signals) {
    const active=lots.filter(lot=>lot.routes);
    if(!active.length || !signals.length) return;
    const sidewalks=[...corridors,...lots.flatMap(lot=>lot.driveAreas.map(area=>({area,kind:'lot'})))];
    const sites=new Map();
    for(const crossing of Paths.crossingsFor(campus,sidewalks,signals)) {
      if(!sites.has(crossing.site)) sites.set(crossing.site,[]);
      sites.get(crossing.site).push(crossing);
    }
    const exclusions=[...sites.values()].map(crossings=>{
      const blocks=pose=>crossings.some(crossing=>crossing.blocks(pose));
      return new Set(active.flatMap(({routes})=>[
        ...routes.inbound.filter(route=>!routeClear(route,true,blocks)),
        ...routes.outbound.filter(route=>!routeClear(route,false,blocks)),
      ]));
    });
    // Protect the most whole walk sites possible while retaining a legal trip
    // in both directions for every lot. Taking the first site can cost two later.
    let best=active.map(lot=>lot.routes), bestCount=0;
    function choose(options,index,count) {
      if(count>bestCount) {best=options; bestCount=count;}
      if(count+exclusions.length-index<=bestCount) return;
      const blocked=exclusions[index];
      const clear=options.map(({inbound,outbound})=>({
        inbound:inbound.filter(route=>!blocked.has(route)),
        outbound:outbound.filter(route=>!blocked.has(route)),
      }));
      if(clear.every(({inbound,outbound})=>inbound.length && outbound.length)) {
        choose(clear,index+1,count+1);
      }
      choose(options,index+1,count);
    }
    choose(best,0,0);
    active.forEach((lot,i)=>{lot.routes=best[i];});
  }

  function planTraffic(lots,signals) {
    const active=lots.filter(lot=>lot.bays.length&&lot.routes);
    const router=Traffic.createJourneys({},{signals});
    const days=new Map(), step=12;
    function plan(day) {
      if(days.has(day)) return days.get(day);
      const start=day*DAY, end=start+DAY;
      const cars=[], reservations=new Map(), byBay=new Map();
      const candidates=active.flatMap(lot=>{
        const skew=lot.index*379;
        const first=Math.ceil((start+5*3600-skew)/BLOCK), last=Math.floor((end-5*3600-skew)/BLOCK);
        return Array.from({length:last-first+1},(_,i)=>{
          const n=first+i, seed=n*197+lot.index*509;
          return {lot,n,seed,clock:n*BLOCK+skew+44+noise(seed+2)*180};
        }).filter(({seed})=>noise(seed+1)<.72);
      }).sort((a,b)=>a.clock-b.clock);

      function clear(from,to,sample) {
        const slots=[];
        // Sample each complete movement at a shared cadence. The extra clearance
        // covers the distance either car can travel between the samples.
        for(let i=Math.round(from/step);i<=Math.round(to/step);i++) {
          const pose=sample(Math.max(from,Math.min(to,i*step)));
          if(reservations.get(i)?.some(other=>separation(pose,other,1.8)<0)) return null;
          slots.push([i,pose]);
        }
        return slots;
      }
      function commit(slots) {
        for(const [i,pose] of slots) {
          if(!reservations.has(i)) reservations.set(i,[]);
          reservations.get(i).push(pose);
        }
      }
      for(const {lot,n,seed,clock} of candidates) {
        const {inbound,outbound}=lot.routes;
        const bay=lot.bays[mod(n+lot.index,lot.bays.length)];
        const previous=byBay.get(bay);
        const inLength=bay.incoming.length+bay.pull.length, outLength=bay.back.length+bay.outgoing.length;
        // Smoothstep peaks at 1.5 times the mean speed. Keep the peak below
        // 3.5 m per 15 replay seconds on both sides of the driveway.
        const enterSpan=inLength*6.6, exitSpan=outLength*6.6;
        for (const [delay,choice] of [[0,0],[150,0],[270,1],[500,0],[720,1]]) {
          const entrance=router.planRoadLeg(inbound[choice]??inbound[0],clock+delay,true);
          if(!entrance) continue;
          const parkedAt=entrance.end+enterSpan;
          if(previous && entrance.end<previous.exit.start) continue;
          const arrival=t=>{
            if(t<entrance.end) return {...entrance.pose(t),leg:'road'};
            const s=smooth((t-entrance.end)/enterSpan)*inLength;
            return {...(s<bay.incoming.length?bay.incoming.pose(s):bay.pull.pose(s-bay.incoming.length)),leg:'aisle',opacity:1};
          };
          const inSlots=clear(entrance.start,parkedAt,arrival);
          if(!inSlots) continue;
          let accepted=false;
          for (const wait of [0,160,360,660,1000]) {
            const depart=parkedAt+2700+2000*noise(seed+3)+wait;
            const exit=router.planRoadLeg(outbound[choice]??outbound[0],depart+exitSpan,false);
            if(!exit||exit.end>=end) continue;
            const leaveAt=exit.start-exitSpan;
            const departure=t=>{
              if(t>=exit.start) return {...exit.pose(t),leg:'road'};
              const s=smooth((t-leaveAt)/exitSpan)*outLength;
              return {...(s<bay.back.length?bay.back.pose(s,true):bay.outgoing.pose(s-bay.back.length)),leg:'aisle',opacity:1};
            };
            const outSlots=clear(leaveAt,exit.end,departure);
            if(!outSlots) continue;
            commit(inSlots); commit(outSlots);
            const car={lot:lot.id,key:`lot:${lot.id}:${n}`,color:Math.floor(noise(seed+4)*6),bay,
              start:entrance.start,end:exit.end,parkedAt,leaveAt,exit,arrival,departure};
            cars.push(car); byBay.set(bay,car); accepted=true;
            break;
          }
          if(accepted) break;
        }
      }
      const result={cars,reservations};
      days.set(day,result);
      if(days.size>3) days.delete(days.keys().next().value);
      return result;
    }
    function at(clock) {
      if(!active.length||!Number.isFinite(clock)) return [];
      const {cars}=plan(Math.floor(clock/DAY));
      return cars.flatMap(car=>{
        if(clock<car.start||clock>=car.end) return [];
        const phase=clock<car.parkedAt?'arriving':clock<car.leaveAt?'parked':'leaving';
        const pose=phase==='arriving'?car.arrival(clock):phase==='leaving'?car.departure(clock):
          {...car.bay.parked,leg:'stall',opacity:1};
        return [{waiting:false,...pose,phase,lot:car.lot,key:car.key,color:car.color}];
      });
    }
    function blocksTraffic(pose,clock) {
      if(!active.length||!Number.isFinite(clock)) return false;
      const {reservations}=plan(Math.floor(clock/DAY));
      return reservations.get(Math.round(clock/step))?.some(other=>separation(pose,other,1.8)<0) ?? false;
    }
    function crossingClear(blocks) {
      // Daily surface-lot itineraries are precommitted, separate from the live
      // street dispatcher. Only grant holds off all of their possible road legs.
      return active.every(lot=>['inbound','outbound'].every(dir=>lot.routes[dir].every(route=>
        routeClear(route,dir==='inbound',blocks))));
    }
    return {at,blocksTraffic,crossingClear};
  }

  function create(campus,corridors) {
    const lots=fitLots(campus,corridors);
    const signals=Traffic.signalApproaches(campus);
    protectWalkSites(campus,corridors,lots,signals);
    const garageIds=Object.keys(campus.garages);
    // Reserve the moving cars' bays. Interleave shuffled stalls by fill fraction
    // so a small reading change adds cars across the campus instead of one row.
    const parked=lots.flatMap(lot=>{
      const active=new Set(lot.bays.map(bay=>bay.parked));
      const seed=(lot.index+1)*9137;
      const stalls=lot.stalls.flatMap(({parked},i)=>active.has(parked) ? [] :
        [{...parked,lot:lot.id,color:Math.floor(noise(seed+i*7+1)*6),order:noise(seed+i*7)}]);
      return stalls.sort((a,b)=>a.order-b.order).map(({order,...pose},i)=>({...pose,rank:(i+.5)/stalls.length}));
    }).sort((a,b)=>a.rank-b.rank);
    function parkedCount(readings) {
      let occupied=0, capacity=0;
      for (const id of garageIds) {
        const [used,size]=readings?.[id] ?? [];
        if (!Number.isFinite(used) || !Number.isFinite(size) || size<=0 || used<0 || used>size) continue;
        occupied+=used;
        capacity+=size;
      }
      return capacity ? Math.round(parked.length*occupied/capacity) : 0;
    }
    return {lots,parked,parkedCount,...planTraffic(lots,signals)};
  }

  function draw(art, lot, board, center) {
    const lane=lot.drive;
    for(let i=1;i<lane.length;i++) {
      const strip=Layout.roadArea(lane[i-1],lane[i],7.1,2.5,board,center);
      art.polygon(strip,.082,0x475558);
    }
    for(const area of lot.aisles) art.polygon(area,.082,0x475558);
    if(!lot.bays.length) for(const area of lot.driveAreas) art.polygon(area,.082,0x475558);
    const dividers=new Set();
    for(const {parked:{x,z,dx,dz}} of lot.stalls) {
      const yaw=Math.atan2(dx,dz);
      for(const s of [-1,1]) {
        const px=x-dz*s*STALL_WIDTH/2, pz=z+dx*s*STALL_WIDTH/2;
        const key=`${px.toFixed(4)},${pz.toFixed(4)}`;
        if(dividers.has(key)) continue;
        dividers.add(key);
        art.box(px,.088,pz,STRIPE,.013,STALL_DEPTH,0x969c88,yaw);
      }
      const end=STALL_DEPTH/2-STRIPE/2;
      art.box(x+dx*end,.088,z+dz*end,STALL_WIDTH,.013,STRIPE,0x969c88,yaw);
    }
  }

  function reserve(lots,x,z,margin) {
    return lots.some(({drive})=>drive.slice(1).some(([bx,bz],i)=>{
      const [a,b]=drive[i], dx=bx-a, dz=bz-b;
      const t=clamp(((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz));
      return Math.hypot(x-a-dx*t,z-b-dz*t)<4+margin;
    }));
  }

  function build(THREE, model, makeCar, poseCar, elevation, body) {
    const group=new THREE.Group(), palettes=[0xe7e4d8,0x9daeb3,0xaf7356,0x749daf,0xa4976b,0x6c7684];
    const pools=palettes.map(()=>[]), active=new Map();
    group.name='Simulated surface-lot cars';
    const state={poses:[],parkedCount:0};
    const parked=new THREE.InstancedMesh(body.geometry,body.material,model.parked.length);
    parked.name='Parked surface cars';
    parked.frustumCulled=false;
    const transform=new THREE.Object3D(), color=new THREE.Color();
    for (const [i,p] of model.parked.entries()) {
      transform.position.set(p.x,elevation,p.z);
      transform.rotation.y=Math.atan2(p.dx,p.dz);
      transform.updateMatrix();
      parked.setMatrixAt(i,transform.matrix);
      parked.setColorAt(i,color.setHex(palettes[p.color]));
    }
    parked.count=0;
    group.add(parked);
    function update(clock,readings) {
      parked.count=state.parkedCount=Number.isFinite(clock) ? model.parkedCount(readings) : 0;
      state.poses=model.at(clock);
      const keys=new Set(state.poses.map(p=>p.key));
      for(const [key,{mesh,color}] of active) if(!keys.has(key)) {
        mesh.visible=false;
        pools[color].push(mesh);
        active.delete(key);
      }
      for(const p of state.poses) {
        if(!active.has(p.key)) {
          const mesh=pools[p.color].pop()??makeCar(false,palettes[p.color]);
          if(!mesh.parent) group.add(mesh);
          mesh.userData.parking=p.key;
          active.set(p.key,{mesh,color:p.color});
        }
        poseCar(active.get(p.key).mesh,p,elevation,true);
      }
    }
    return {group,model,state,update};
  }
  return {create,draw,contains,build,reserve};
})();
if(typeof module !== 'undefined') module.exports = ParkingSurfaceLots;
