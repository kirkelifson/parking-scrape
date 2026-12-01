/* Campus surface parking: mapped access aisles, illustrative turnover. */
'use strict';
const ParkingSurfaceLots = (() => {
  const Traffic = typeof module !== 'undefined' ? require('./traffic.js') : ParkingTraffic;
  const Layout = typeof module !== 'undefined' ? require('./map-layout.js') : ParkingMapLayout;
  const {CAR,separation} = Traffic;
  const BLOCK=2400, DAY=86400;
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

  function contains(points,[x,z]) {
    let inside = false;
    for(let i=0,j=points.length-1;i<points.length;j=i++) {
      const [a,b]=points[i], [c,d]=points[j];
      if((b>z)!==(d>z) && x < a+(c-a)*(z-b)/(d-b)) inside=!inside;
    }
    return inside;
  }

  function footprint({x,z,dx,dz}, margin=0) {
    const a=CAR.length/2+margin,b=CAR.width/2+margin;
    return [[-a,-b],[a,-b],[a,b],[-a,b]].map(([p,q])=>[x+p*dx-q*dz,z+p*dz+q*dx]);
  }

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

  function fitLots(campus, corridors) {
    const parking=campus.detail?.parking;
    if(!parking) return [];
    const obstacles=[...campus.buildings.map(box),...Object.values(campus.garages).map(g=>box([g.x,g.z,g.w,g.d])),
      ...Object.values(campus.landmarks).map(p=>p.polygon)];
    const street=corridors.map(c=>({...c,bounds:bounds(c.area)}));
    const buildings=obstacles.map(area=>({area,bounds:bounds(area),building:true}));
    return specs.flatMap(([id,anchor,drive],index)=>{
      const polygon=parking.find(p=>contains(p,anchor));
      if(!polygon) return [];
      const local=bounds(drive), nearby=[...street,...buildings].filter(b=>intersects(local,b.bounds,12));
      function clear(pose) {
        const corners=footprint(pose,.18), ext=bounds(corners);
        return nearby.every(({bounds,area,building})=>!intersects(ext,bounds,0)||
          (building ? Layout.polygonOverlapArea(area,corners) : Layout.polygonOverlapArea(corners,area))<.005);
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
      for(let s=13;s<rowLength-5.5;s+=9.3) for(const sign of [1,-1]) {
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
      const [l,t,r,b]=bounds(polygon);
      return [{id,index,drive,polygon,bounds:{x:(l+r)/2,z:(t+b)/2,w:r-l,d:b-t,h:4},
        nearby:nearby.filter(b=>!b.building),bays: bays.slice(0,10)}];
    });
  }

  function noise(x) {
    x=Math.imul(x^(x>>>16),0x7feb352d);x=Math.imul(x^(x>>>15),0x846ca68b);
    return ((x^(x>>>16))>>>0)/4294967296;
  }

  function create(campus,corridors) {
    const lots=fitLots(campus,corridors);
    function at(clock) {
      if (!Number.isFinite(clock)) return [];
      const result=[];
      for(const lot of lots) {
        const skew=lot.index*379, block=Math.floor((clock-skew)/BLOCK), linger=Math.min(2+lot.index%3,lot.bays.length-1);
        for(let n=block-linger;n<=block;n++) {
          const seed=n*197+lot.index*509, origin=n*BLOCK+skew;
          const hour=mod(origin,DAY)/3600;
          if(noise(seed+1)>(hour>=7&&hour<21?.83:.18)) continue;
          const bay=lot.bays[mod(n* (lot.bays.length%2===0 ? -1 : 2)+lot.index,lot.bays.length)];
          const enter=origin+44+noise(seed+2)*180;
          const enterSpan=(bay.incoming.length+bay.pull.length)*5.55;
          const leave=origin+linger*BLOCK+1200+noise(seed+3)*126;
          const leaveSpan=(bay.back.length+bay.outgoing.length)*5.72;
          if(clock<enter||clock>=leave+leaveSpan) continue;
          let pose=bay.parked,opacity=1,phase='parked';
          if(clock<enter+enterSpan) {
            phase='arriving';
            const s=smooth((clock-enter)/enterSpan)*(bay.incoming.length+bay.pull.length);
            pose=s<bay.incoming.length?bay.incoming.pose(s):bay.pull.pose(s-bay.incoming.length);
            opacity=clamp(s/5.6);
          } else if(clock>=leave) {
            phase='leaving';
            const s=smooth((clock-leave)/leaveSpan)*(bay.back.length+bay.outgoing.length);
            pose=s<bay.back.length?bay.back.pose(s,true):bay.outgoing.pose(s-bay.back.length);
            opacity=clamp((bay.back.length+bay.outgoing.length-s)/5.6);
          }
          result.push({...pose,opacity,phase,lot:lot.id,key:`lot:${lot.id}:${n}`,color:Math.floor(noise(seed+4)*6),waiting:false});
        }
      }
      return result;
    }
    return {lots,at};
  }

  function draw(art, lot, board, center) {
    const lane=lot.drive;
    for(let i=1;i<lane.length;i++) {
      const strip=Layout.roadArea(lane[i-1],lane[i],7.1,2.5,board,center);
      art.polygon(strip,.082,0x475558);
    }
    for(const {parked:{x,z,dx,dz}} of lot.bays) {
      const yaw=Math.atan2(dx,dz);
      for(const s of [-1,1]) art.box(x-dz*s*1.75,.088,z+dx*s*1.75,.14,.013,5.8,0x969c88,yaw);
      art.box(x+dx*2.8,.088,z+dz*2.8,3.42,.013,.14,0x969c88,yaw);
    }
  }

  function reserve(lots,x,z,margin) {
    return lots.some(({drive})=>drive.slice(1).some(([bx,bz],i)=>{
      const [a,b]=drive[i], dx=bx-a, dz=bz-b;
      const t=clamp(((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz));
      return Math.hypot(x-a-dx*t,z-b-dz*t)<4+margin;
    }));
  }

  function build(THREE, model, makeCar, poseCar, elevation) {
    const group=new THREE.Group(), palettes=[0xe7e4d8,0x9daeb3,0xaf7356,0x749daf,0xa4976b,0x6c7684];
    const pools=palettes.map(()=>[]);
    group.name='Simulated surface-lot cars';
    const state={poses:[]};
    function update(clock) {
      state.poses=model.at(clock);
      const used=palettes.map(()=>0);
      for(const p of state.poses) {
        const pool=pools[p.color], index=used[p.color]++;
        if(!pool[index]) {
          pool[index]=makeCar(false,palettes[p.color]);
          group.add(pool[index]);
        }
        const mesh=pool[index];
        mesh.userData.parking=p.key;
        poseCar(mesh,p,elevation,true);
      }
      pools.forEach((pool,i)=>{for(let j=used[i];j<pool.length;j++)pool[j].visible=false;});
    }
    return {group,model,state,update};
  }
  return {create,draw,contains,build,reserve};
})();
if(typeof module !== 'undefined') module.exports = ParkingSurfaceLots;
