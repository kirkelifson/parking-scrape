/* Mapped Addition Financial Arena; court and event activity are illustrative. */
'use strict';
const ParkingArena = (() => {
  const {buildFireworks, fireworksAt} = typeof module !== 'undefined' ? require('./stadium.js') : ParkingStadium;
  const clamp = (v,lo=0,hi=1) => Math.max(lo,Math.min(v,hi));
  const mix = (a,b,t) => a+(b-a)*t;
  const cross = (a,b,c) => (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const dot = ([x,z],[a,b]) => x*a+z*b;
  const along = (a,b,t) => [mix(a[0],b[0],t),mix(a[1],b[1],t)];
  const elevated = ([x,z],y) => [x,y,z];
  const dist = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
  const offset = ([x,z],[a,b],amount) => [x+a*amount,z+b*amount];
  const side = ([x,z]) => [-z,x];
  const signedArea = p => p.reduce((sum,a,i) => sum+cross([0,0],a,p[(i+1)%p.length]),0)/2;
  const direction = (a,b) => { const n=dist(a,b); return [(b[0]-a[0])/n,(b[1]-a[1])/n]; };
  const smooth = v => { const t=clamp(v); return t*t*(3-2*t); };

  function inside([x,z],polygon) {
    return polygon.reduce((hit,[a,b],i)=>{
      const [c,d]=polygon[(i+1)%polygon.length];
      return (b>z)!==(d>z) && x<(c-a)*(z-b)/(d-b)+a ? !hit : hit;
    },false);
  }

  function closest([x,z],a,b) {
    const dx=b[0]-a[0], dz=b[1]-a[1];
    return along(a,b,clamp(((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz || 1)));
  }

  function nearEdge(p,polygon,r) {
    return polygon.some((a,i)=>dist(p,closest(p,a,polygon[(i+1)%polygon.length]))<r);
  }

  function edgeAt(outline,point) {
    return outline.map((a,i) => [a,outline[(i+1)%outline.length]])
      .reduce((best,edge) => dist(along(...edge,.5),point)<dist(along(...best,.5),point) ? edge : best);
  }

  function mesh(parent,art,name) {
    const m=art.mesh(); m.name=name; parent.add(m); return m;
  }

  function layer(THREE,group,name) {
    const g=new THREE.Group(); g.name=name; group.add(g); return g;
  }

  function fill(THREE,art,outline,y,color,holes=[]) {
    const vec = p => p.map(([x,z])=>new THREE.Vector2(x,z));
    const points=outline.concat(...holes);
    for (const ids of THREE.ShapeUtils.triangulateShape(vec(outline),holes.map(vec))) {
      const [a,b,c]=ids.map(i=>points[i]);
      art.polygon(cross(a,b,c)<0 ? [a,b,c] : [c,b,a],y,color);
    }
  }

  const BOWL_X=40.5, BOWL_Z=50;
  const LOBBY=12.2, FLOOR=.21;
  const COURT={x:9.7,z:17.9,y:FLOOR+.18,hoopZ:16.0,hoopY:FLOOR+3.50};
  function shape(THREE,group,makeBatch,plan) {
    const {polygon,height}=plan;
    const outline = signedArea(polygon)>0 ? polygon : [...polygon].reverse();
    // The glazed main lobby faces Knights Plaza. Its central face is a mapped
    // edge between the stepped wings, not the Gemini Blvd curb or The Venue.
    const [frontA,frontB]=edgeAt(outline,[298.3,-461.05]);
    const front=along(frontA,frontB,.5), tangent=direction(frontA,frontB);
    const outward=side(tangent).map(n=>-n);
    const [westA,westB]=edgeAt(outline,[275.35,-538.75]);
    const rearward=direction(westA,westB), across=side(rearward);
    const center=offset(along(westA,westB,.5),across,48.5);
    const yaw=-Math.atan2(across[1],across[0]);
    const world=(x,z)=>offset(offset(center,across,x),rearward,-z);
    const hole=[world(-BOWL_X,-BOWL_Z),world(BOWL_X,-BOWL_Z),world(BOWL_X,BOWL_Z),world(-BOWL_X,BOWL_Z)];
    const roof=layer(THREE,group,'Arena · roof and upper cladding');
    const shell=layer(THREE,group,'Arena · mapped shell and Knights Plaza entrance');
    const interior=layer(THREE,group,'Arena · bowl and court');
    interior.position.set(center[0],0,center[1]); interior.rotation.y=yaw;
    const art=makeBatch(), glass=makeBatch();
    fill(THREE,art,outline,LOBBY,0xb1a99a,[hole]);
    hole.forEach((a,i)=>{
      const b=hole[(i+1)%hole.length];
      art.quad(elevated(a,FLOOR),elevated(b,FLOOR),elevated(b,LOBBY),elevated(a,LOBBY),0x53565a);
    });
    for (const [i,a] of outline.entries()) {
      const b=outline[(i+1)%outline.length], n=dist(a,b);
      const wall=(lo,hi,color,from=0,to=1,target=art)=>{
        const p=along(a,b,from), q=along(a,b,to);
        target.quad(elevated(p,lo),elevated(p,hi),elevated(q,hi),elevated(q,lo),color);
      };
      if (a!==frontA) {
        const tone = a===westA || i<5 ? 0xb7a38b : 0xa19182;
        wall(.06,.56,0x6c6460); wall(.56,LOBBY-.55,tone); wall(LOBBY-.55,LOBBY,0xc4bbac);
      } else {
        const panels=12;
        for(let j=0;j<panels;j++) {
          const f=j/panels, g=(j+1)/panels, jamb=.20/n;
          wall(j>3 && j<9 ? 4.18 : .06,LOBBY,0xa8a298,f,f+jamb);
          const pane=[0xa5aaa4,0x889990,0xc6bba9,0x7f8884][j%4];
          wall(4.35,7.60,pane,f+jamb,g,glass);
          wall(7.80,LOBBY-.42,pane,f+jamb,g,glass);
          if (j<3 || j>=9) wall(.06,4.18,pane,f+jamb,g,glass);
        }
        for (const m of [4.45,-3.9]) wall(.06,4.18,0xa8a298,.5+(m-.15)/n,.5+(m+.15)/n);
        wall(4.18,4.35,0xcbc2a9); wall(7.6,7.8,0xc1bcad); wall(LOBBY-.42,LOBBY,0xcbc4b7);
      }
    }
    mesh(shell,art,'Arena · masonry, glass and entrance bays');
    const lobby=indoor(THREE,shell,glass,'Arena · Knights Plaza glazing');
    const cap=makeBatch();
    const eave=height-4.1;
    const curve=x=>height-4.1*(x/BOWL_X)**2;
    const pt=(x,y,z)=>elevated(world(x,z),y);
    for (const s of [-1,1]) {
      const x=s*BOWL_X;
      cap.quad(pt(x,LOBBY,-s*BOWL_Z),pt(x,eave,-s*BOWL_Z),
        pt(x,eave,s*BOWL_Z),pt(x,LOBBY,s*BOWL_Z),0x67777a);
    }
    for(let i=0;i<16;i++) {
      const x=mix(-BOWL_X,BOWL_X,i/16), a=mix(-BOWL_X,BOWL_X,(i+1)/16);
      cap.quad(pt(x,curve(x),-BOWL_Z),pt(x,curve(x),BOWL_Z),pt(a,curve(a),BOWL_Z),pt(a,curve(a),-BOWL_Z),
        i%4===0 ? 0xc6c5b8 : 0xbebeb4);
      for (const s of [-1,1]) {
        const z=s*BOWL_Z, [left,right]=s>0 ? [a,x] : [x,a];
        cap.quad(pt(left,LOBBY,z),pt(left,curve(left)-.72,z),pt(right,curve(right)-.72,z),pt(right,LOBBY,z),0x253e48);
        cap.quad(pt(left,curve(left)-.72,z),pt(left,curve(left),z),pt(right,curve(right),z),pt(right,curve(right)-.72,z),0xb3b9b5);
      }
    }
    mesh(roof,cap,'Arena · shallow arched roof');
    const foundation=makeBatch();
    foundation.box(0,.08,0,2*BOWL_X,.13,2*BOWL_Z,0x292b2e);
    mesh(interior,foundation,'Arena · lower bowl foundation');
    const xs=polygon.map(p=>p[0]), zs=polygon.map(p=>p[1]);
    const loX=Math.min(...xs),hiX=Math.max(...xs),loZ=Math.min(...zs),hiZ=Math.max(...zs);
    const bounds={x:(loX+hiX)/2,z:(loZ+hiZ)/2,w:hiX-loX,d:hiZ-loZ,h:height,targetY:4.6};
    return {roof,shell,interior,bounds,front,outward,tangent,lobby};
  }

  function locate(route,distance) {
    const {points,ends,length}=route, d=clamp(distance,0,length);
    const i=ends.findIndex((end,i)=>i>0 && end>=d);
    return along(points[i-1],points[i],(d-ends[i-1])/(ends[i]-ends[i-1]));
  }

  function sampleRoute(route,progress,leaving=false) {
    const d=(leaving ? 1-progress : progress)*route.length;
    const [x,z]=locate(route,d), a=locate(route,d-1.2), b=locate(route,d+1.2);
    return {x,z,yaw:Math.atan2(b[0]-a[0],b[1]-a[1])+(leaving ? Math.PI : 0)};
  }

  function plazaRoutes({front,outward,tangent},footprint,corridors,detail) {
    if (!detail) return [];
    const plaza=detail.plazas.find(p=>inside(offset(front,outward,3),p));
    if (!plaza) return [];
    const nearby=corridors.map(c=>c.area).filter(area=>{
      const xs=area.map(p=>p[0]), zs=area.map(p=>p[1]);
      return Math.max(...xs)>front[0]-110 && Math.min(...xs)<front[0]+110 &&
        Math.max(...zs)>front[1]-110 && Math.min(...zs)<front[1]+110;
    });
    const paths=detail.paths.flatMap(([,p])=>p.slice(1).map((b,i)=>[p[i],b]))
      .filter(([a,b])=>dist(front,closest(front,a,b))<100);
    const port=(p,depth)=>offset(offset(front,tangent,p),outward,depth);
    const branches=[
      {walk:[224,-445],spread:[.8,-1.75],turn:[246,-444],door:7.4},
      {walk:[268,-416],spread:[1.8,.56],turn:[276,-429],door:1.3},
      {walk:[300,-407],spread:[1.55,.50],turn:[306,-431],door:-6.7}
    ];
    const radius=1.05, routes=[];
    for (const {walk,spread,turn,door} of branches) for (const n of [-1,0,1]) {
      const hint=offset(walk,spread,n);
      const p=paths.map(([a,b])=>closest(hint,a,b)).sort((a,b)=>dist(a,hint)-dist(b,hint))[0];
      if (!p || dist(p,hint)>5) continue;
      const gate=door+n*1.6;
      const points=[p,offset(turn,spread,n),port(gate,7.1),port(gate,-2.6)];
      const ends=[0];
      for(let i=1;i<points.length;i++) ends.push(ends[i-1]+dist(points[i-1],points[i]));
      const route={points,ends,length:ends.at(-1)};
      function safe(distance) {
        const q=locate(route,distance), inLobby=distance>route.length-2.6 && dot([q[0]-front[0],q[1]-front[1]],outward)<0;
        return (inLobby || inside(q,plaza) || nearEdge(q,plaza,.8)) &&
          (inLobby || !inside(q,footprint)) &&
          nearby.every(area=>!inside(q,area) && !nearEdge(q,area,radius));
      }
      const checks=Math.ceil(route.length/.25);
      if (Array.from({length:checks+1},(_,i)=>route.length*i/checks).every(safe)) routes.push(route);
    }
    return routes;
  }

  const COATS=[0xb7a067,0x677469,0xd1d6c9,0x607f96,0x9b6f60,0xc8aa55,0x8a8998,0xcbbcaf,0x5e6571];
  function figureGeometry(THREE,parts) {
    const positions=[], colors=[], color=new THREE.Color();
    for (const [x,y,z,w,h,d,shade] of parts) {
      const box=new THREE.BoxGeometry(w,h,d), flat=box.toNonIndexed();
      const p=flat.getAttribute('position'), norm=flat.getAttribute('normal');
      color.setHex(shade);
      for (let i=0;i<p.count;i++) {
        positions.push(p.getX(i)+x,p.getY(i)+y,p.getZ(i)+z);
        const tint=.75+Math.max(0,norm.getY(i))*.25+norm.getX(i)*.09+norm.getZ(i)*.04;
        colors.push(color.r*tint,color.g*tint,color.b*tint);
      }
      flat.dispose(); box.dispose();
    }
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    return g;
  }

  function figures(THREE,parent,name,capacity,parts,dynamic=false) {
    const g=figureGeometry(THREE,parts), material=new THREE.MeshBasicMaterial({vertexColors:true});
    const people=new THREE.InstancedMesh(g,material,capacity);
    people.name=name; people.count=0;
    // The matrices are world-local poses reused without generating GPU bounds each frame.
    people.frustumCulled=false;
    if (dynamic) people.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Existing campus teardown disposes geometries, not InstancedMesh buffers.
    g.addEventListener('dispose',()=>people.dispose());
    parent.add(people);
    return people;
  }

  const STANDING=[
    [0,1.05,0,.54,.61,.32,0xffffff],
    [0,1.53,0,.33,.35,.32,0xe2c1a2],
    [-.35,1.02,.03,.15,.52,.15,0xdad1be],[.35,1.02,.03,.15,.52,.15,0xdad1be]
  ];

  function makeWalkers(THREE,group,routes) {
    const perLane=10, capacity=routes.length*perLane;
    const body=figures(THREE,group,'Arena · plaza spectators',capacity,STANDING,true);
    const legs=figures(THREE,group,'Arena · walking strides',capacity*2,[[0,-.31,0,.19,.66,.22,0x51565d]],true);
    const obj=new THREE.Object3D(), ink=new THREE.Color(), poses=[];
    function update(state,clock,daylight,glow) {
      const leaving=state.mode==='postgame', {timing}=state;
      const active=state.mode==='pregame' || leaving;
      const start=leaving ? timing?.end : timing?.arrival;
      const end=leaving ? timing?.clear : timing?.kickoff;
      const window=end-start;
      poses.length=0;
      body.count=legs.count=0;
      if (!active || !(clock>start && clock<end) || !capacity) return;
      routes.forEach((route,i)=>{
        // A finite, seekable wave of illustrated trips per lane. Their displayed
        // movement is slowed relative to the compressed replay/parking clock.
        const duration=Math.min(route.length*24,window*.42);
        const elapsed=clock-start, spread=window-duration;
        for(let j=0;j<perLane;j++) {
          const id=i*perLane+j;
          const fraction=(j+.12+(i*7%13)/16)/(perLane+.15);
          const departure=spread*(leaving ? fraction**1.27 : 1-(1-fraction)**1.35);
          const t=(elapsed-departure)/duration;
          if (t<=0 || t>=1) continue;
          const p=sampleRoute(route,t,leaving), distance=t*route.length;
          const scale=1.52*(.65+.35*smooth(Math.min(distance,route.length-distance)/4));
          const step=distance*4.8 + i*.72;
          poses.push({id,...p,leaving});
          obj.position.set(p.x,.075+.065*Math.cos(step*2),p.z);
          obj.rotation.set(0,p.yaw,0); obj.scale.setScalar(scale); obj.updateMatrix();
          body.setMatrixAt(body.count,obj.matrix);
          body.setColorAt(body.count++,ink.setHex(COATS[(id*7+i)%COATS.length]));
          for(const s of [-1,1]) {
            obj.position.set(p.x+Math.cos(p.yaw)*s*.175*scale,.075+.71*scale,p.z-Math.sin(p.yaw)*s*.175*scale);
            obj.rotation.set(0,p.yaw,0); obj.rotateX(s*Math.sin(step)*.48); obj.updateMatrix();
            legs.setMatrixAt(legs.count++,obj.matrix);
          }
        }
      });
      const light=.40+.60*daylight+.20*glow;
      body.material.color.setRGB(light,Math.min(1,light+.06),Math.min(1,light+.14));
      legs.material.color.copy(body.material.color);
      body.instanceMatrix.needsUpdate=legs.instanceMatrix.needsUpdate=true;
      if (body.instanceColor) body.instanceColor.needsUpdate=true;
    }
    return {body,legs,poses,update};
  }

  // Indoor vertex colors are controlled by the venue lights, not the sky tint.
  function indoor(THREE,parent,art,name) {
    const m=mesh(parent,art,name);
    m.material.onBeforeCompile=THREE.Material.prototype.onBeforeCompile;
    return m;
  }

  function courtMesh(THREE,interior,makeBatch) {
    const art=makeBatch(), {x,z,y,hoopZ,hoopY}=COURT;
    const gold=0xe4b658, chalk=0xfff1ca, dark=0x252729;
    art.box(0,FLOOR,0,24.7,y-FLOOR,42.6,0x232327);
    art.box(0,y,0,2*x,.007,2*z,0xc89a66);
    const woods=[0xd19d66,0xd6a36c,0xd9a872,0xd4a068,0xdcaa73,0xd4a16b];
    for(let i=0;i<27;i++) {
      const width=2*x/27, xx=-x+width*(i+.5), origin=(i*17%9)*.52;
      for(let j=-1;j<7;j++) {
        const a=clamp(-z+origin+6*j,-z,z), b=clamp(-z+origin+6*(j+1),-z,z);
        if (b-a>.08) art.box(xx,y+.007,(a+b)/2,width-.022,.006,b-a-.028,woods[(i*5+j+13)%woods.length]);
      }
    }
    function line(a,b,w,color=chalk,level=y+.036) {
      const n=side(direction(a,b));
      art.polygon([offset(a,n,-w/2),offset(a,n,w/2),offset(b,n,w/2),offset(b,n,-w/2)],level,color);
    }
    function arc(cx,cz,r,a,b,w,color,level) {
      let previous=[cx+Math.cos(a)*r,cz+Math.sin(a)*r];
      for(let i=1;i<=24;i++) {
        const angle=mix(a,b,i/24), next=[cx+Math.cos(angle)*r,cz+Math.sin(angle)*r];
        line(previous,next,w,color,level); previous=next;
      }
    }
    const outline=[[-x,-z],[x,-z],[x,z],[-x,z]];
    outline.forEach((a,i)=>line(a,outline[(i+1)%4],.23));
    line([-x,0],[x,0],.20);
    arc(0,0,2.5,0,Math.PI*2,.18,dark);
    arc(0,0,2.28,0,Math.PI*2,.10,gold);
    for(const sign of [-1,1]) {
      art.box(0,y+.015,sign*14.7,6.8,.015,6.4,dark);
      for(const s of [-1,1]) {
        line([s*3.42,sign*11.5],[s*3.42,sign*z],.19);
        line([s*8.22,sign*13.05],[s*8.22,sign*z],.18);
      }
      line([-3.42,sign*11.5],[3.42,sign*11.5],.19);
      arc(0,sign*11.5,2.08,sign>0 ? Math.PI : 0,sign>0 ? 2*Math.PI : Math.PI,.18);
      arc(0,sign*hoopZ,8.74,sign>0 ? Math.PI+.345 : .345,sign>0 ? 2*Math.PI-.345 : Math.PI-.345,.20);
      const back=sign*17.02;
      art.box(0,FLOOR,sign*19.9,1.15,3.4,1.22,dark);
      art.box(0,3.39,sign*18.45,.42,.24,2.91,0x676969);
      art.box(0,3.55,back,2.87,1.21,.12,0xf1eee5);
      art.box(0,3.62,back-sign*.10,2.68,1.06,.06,0x8eb5b7);
      for(const s of [-1,1]) art.box(s*.41,3.67,back-sign*.16,.105,.64,.06,0xf4eee0);
      art.box(0,4.24,back-sign*.16,.92,.10,.06,0xf4eee0);
      arc(0,sign*hoopZ,.59,0,Math.PI*2,.15,0xff783e,hoopY);
      arc(0,sign*hoopZ,.36,0,Math.PI*2,.065,0xded6c0,hoopY-.62);
      for (let i=0;i<8;i++) {
        const a=i*Math.PI/4, c=Math.cos(a), s=Math.sin(a);
        const upper=[c*.58,hoopY-.03,sign*hoopZ+s*.58];
        const lower=[c*.36,hoopY-.62,sign*hoopZ+s*.36];
        art.quad(upper,lower,[lower[0]+.062,lower[1],lower[2]],[upper[0]+.062,upper[1],upper[2]],0xe0d7c8);
      }
    }
    art.box(-12.8,FLOOR,0,1.4,.86,8.4,0x383b3c);
    for(const sign of [-1,1]) art.box(-12.8,FLOOR,sign*11,1.45,.58,7.3,0x393833);
    return indoor(THREE,interior,art,'Arena · hardwood, court markings and baskets');
  }

  function seating(THREE,interior,makeBatch) {
    const art=makeBatch(), seats=[];
    for (const baseline of [true,false]) for(const sign of [-1,1]) {
      const start=baseline ? 22.0 : 14.25;
      const blocks=baseline ? [[-12.6,-1.2],[1.2,12.6]] : [[-22.5,-9.0],[-7.1,7.1],[9.0,22.5]];
      const orient=(v,d)=>baseline ? [v,sign*d] : [sign*d,v];
      const bench=(v,d,wide,depth,y,h,paint)=>{
        const [x,z]=orient(v,d);
        art.box(x,y,z,baseline ? wide : depth,h,baseline ? depth : wide,paint);
      };
      for(let row=0;row<11;row++) {
        const upper=row>=7, depth=start+row*2.04+(upper ? 1.5 : 0);
        const y=.73+row*.88+(upper ? 1.0 : 0);
        for(const [a,b] of blocks) {
          const middle=(a+b)/2, wide=b-a;
          bench(middle,depth+.99,wide,2.0,FLOOR,y-FLOOR,row%2 ? 0x535354 : 0x595959);
          bench(middle,depth+1.66,wide-.43,.42,y,.51,upper ? 0x5e5140 : 0x6f5a42);
          bench(middle,depth+1.31,wide-.43,.42,y,.22,0x433e3a);
          const n=Math.floor(wide/1.74);
          for(let j=0;j<n;j++) {
            const [x,z]=orient(mix(a,b,(j+.5)/n),depth+1.20);
            seats.push({x,z,y:y+.19,yaw:Math.atan2(-x,-z)});
          }
        }
        // Concrete aisle steps between seating blocks and the break at the upper concourse.
        for(let i=1;i<blocks.length;i++) {
          const a=blocks[i-1][1], b=blocks[i][0];
          for(const [shift,h] of [[.49,-.37],[1.49,-.02]]) bench((a+b)/2,depth+shift,b-a,.98,FLOOR,y+h-FLOOR,0x777571);
        }
        if (row===6 || row===10) bench(0,depth+2.16,blocks.at(-1)[1]*2,.21,y,.83,0x9a8764);
      }
    }
    const stands=indoor(THREE,interior,art,'Arena · lower and upper seating tiers');
    const crowd=figures(THREE,interior,'Arena · seated crowd',seats.length,[
      [0,.48,0,.57,.53,.36,0xffffff], [0,.94,0,.36,.39,.34,0xf4d6b5],
      [0,.14,.25,.48,.27,.58,0x6b696b], [0,-.05,.54,.44,.27,.19,0x686970]
    ]);
    const rand=i=>Math.imul((i+63)^((i+63)<<16),0x45d9f3b)>>>0;
    const ordered=seats.map((s,i)=>({...s,i,order:rand(i)})).sort((a,b)=>a.order-b.order);
    const obj=new THREE.Object3D(), color=new THREE.Color();
    ordered.forEach(({x,z,y,yaw,i},j)=>{
      obj.position.set(x,y,z); obj.rotation.y=yaw; obj.scale.setScalar(1.22+rand(i*3)%6*.054); obj.updateMatrix();
      crowd.setMatrixAt(j,obj.matrix); crowd.setColorAt(j,color.setHex(COATS[rand(i*17)%COATS.length]));
    });
    crowd.instanceMatrix.needsUpdate=crowd.instanceColor.needsUpdate=true;
    return {crowd,stands,capacity:seats.length};
  }

  const START=[[-1.8,-14.6],[-6,-10.2],[5.2,-12.4],[-5.8,-4.0],[4.8,-4.8],
    [-2.9,-9.6],[-6.5,-5.0],[5.5,-6.9],[-3.6,1.2],[4.0,1.6]];
  const TRANSITION=START.slice(5).concat(START.slice(0,5)).map(([x,z])=>[x,-z]);
  const SETS=[START,
    [[-2.8,-3.2],[-7.0,1.0],[6.0,-1.4],[-4.6,5.4],[5.6,7.7],[-2.6,.9],[-6.0,4.5],[5.1,3.0],[-3.7,7.3],[4.0,9.4]],
    [[-.8,1.3],[-7.3,6.1],[7.7,4.2],[-2.4,10.9],[5.4,14.1],[-.3,4.5],[-6.2,8.4],[5.9,7.2],[-4.1,11.4],[3.7,12.0]],
    [[.9,2.9],[-6.2,10.7],[7.1,7.9],[-.9,12.5],[4.35,14.2],[.6,5.9],[-5.6,13.2],[5.7,10.7],[-2.7,14.0],[2.9,13.0]],
    TRANSITION];
  const BEATS=[0,.32,.49,.76,1];
  function position(i,t) {
    const k=BEATS.findIndex((v,j)=>j>0 && t<=v)-1;
    return along(SETS[k][i],SETS[k+1][i],smooth((t-BEATS[k])/(BEATS[k+1]-BEATS[k])));
  }

  function possession(t) {
    const at=(i,dt=0)=>position(i,clamp(t+dt));
    const players=START.map((_,i)=>{
      const [x,z]=at(i), [ax,az]=at(i,-.013), [bx,bz]=at(i,.013);
      const jump=i===3 ? .78*Math.sin(Math.PI*clamp((t-.64)/.22)) : 0;
      return {x,z,y:COURT.y+jump, yaw:Math.atan2(bx-ax,bz-az)};
    });
    const hand=(i,dt)=>offset(position(i,dt),[.58,.45],1);
    const arc=(a,b,h,k,apex,f)=>[mix(a[0],b[0],f),mix(h,k,f)+4*apex*f*(1-f),mix(a[1],b[1],f)];
    function dribble(i,from,to,cycles,high) {
      const p=hand(i,t), f=(t-from)/(to-from);
      return [p[0],mix(1.68,high,smooth((f-.83)/.17))-.98*Math.abs(Math.sin(f*Math.PI*cycles)),p[1]];
    }
    const rim=[0,COURT.hoopZ], begin=hand(0,0), next=[begin[0],-begin[1]];
    let ball;
    if(t<.32) ball=dribble(0,0,.32,5,1.78);
    else if(t<.45) ball=arc(hand(0,.32),hand(3,.45),1.78,1.68,1.5,(t-.32)/.13);
    else if(t<.69) ball=dribble(3,.45,.69,3,3.35);
    else if(t<.85) ball=arc(hand(3,.69),rim,3.35,COURT.hoopY,4.55,(t-.69)/.16);
    else {
      const f=(t-.85)/.15, bounce=1.68-.99*Math.abs(Math.sin(Math.PI*f*2));
      ball=[mix(rim[0],next[0],f),mix(COURT.hoopY,bounce,smooth(f*2.6)),mix(rim[1],next[1],f)];
    }
    return {players,ball};
  }

  function playAt(phase) {
    // Alternate possessions without moving actors discontinuously at the two end lines.
    const f=phase*3.7, half=Math.floor(f), t=f-half;
    const {players,ball}=possession(t);
    if(half%2===0) return {players,ball};
    return {players:players.slice(5).concat(players.slice(0,5)).map(p=>({...p,z:-p.z,yaw:Math.PI-p.yaw})),
      ball:[ball[0],ball[1],-ball[2]]};
  }

  function warmupAt(phase) {
    const players=START.map((_,i)=>{
      const front=i<5 ? 1 : -1, t=phase*11+i*1.24;
      return {x:6.8*Math.cos(t),z:front*(10.9+3.9*Math.sin(t)),yaw:Math.atan2(-6.8*Math.sin(t),front*3.9*Math.cos(t)),y:COURT.y};
    });
    const p=players[0];
    return {players,ball:[p.x+.55,1.65-.96*Math.abs(Math.sin(phase*73)),p.z+.3]};
  }

  function athletesAt(THREE,interior) {
    const body=figures(THREE,interior,'Arena · basketball players',10,STANDING,true);
    const legs=figures(THREE,interior,'Arena · players’ shoes and strides',20,
      [[0,-.28,0,.22,.63,.23,0x817e7c],[0,-.61,.07,.24,.17,.40,0xf3ebdb]],true);
    const ball=new THREE.Mesh(new THREE.SphereGeometry(.44,12,10),new THREE.MeshBasicMaterial({color:0xff8b38}));
    ball.name='Arena · basketball'; interior.add(ball); ball.visible=false;
    const points=Array.from({length:24},(_,i)=>{
      const a=i*Math.PI*2/24; return new THREE.Vector3(.445*Math.cos(a),.445*Math.sin(a),0);
    });
    const seam=new THREE.BufferGeometry().setFromPoints(points), leather=new THREE.LineBasicMaterial({color:0x5a2d12});
    for(let i=0;i<3;i++) {
      const line=new THREE.LineLoop(seam,leather);
      if(i===1) line.rotation.x=Math.PI/2;
      if(i===2) line.rotation.y=Math.PI/2;
      ball.add(line);
    }
    const obj=new THREE.Object3D(), ink=new THREE.Color(), poses=[];
    const palette=[0xffd364,0x9dcde3];
    for(let i=0;i<10;i++) body.setColorAt(i,ink.setHex(palette[+(i>=5)]));
    body.instanceColor.needsUpdate=true;
    function update(state) {
      const phase=Number.isFinite(state.phase) ? state.phase : 0;
      const frame=state.mode==='play' ? playAt(phase) : state.mode==='pregame' && state.warmup ? warmupAt(phase) : null;
      poses.length=0;
      body.count=legs.count=0;
      ball.visible=Boolean(frame);
      if(!frame) return;
      const scale=1.63;
      obj.scale.setScalar(scale);
      frame.players.forEach((p,i)=>{
        const stride=Math.sin(phase*117+i*1.83);
        obj.position.set(p.x,p.y+.065*stride*stride,p.z);
        obj.rotation.set(-.07,p.yaw,0,'YXZ'); obj.updateMatrix();
        body.setMatrixAt(body.count++,obj.matrix); poses.push(p);
        for(const s of [-1,1]) {
          obj.position.set(p.x+s*Math.cos(p.yaw)*.18*scale,p.y+.71*scale,p.z-s*Math.sin(p.yaw)*.18*scale);
          obj.rotation.set(0,p.yaw,0); obj.rotateX(s*stride*.63); obj.updateMatrix();
          legs.setMatrixAt(legs.count++,obj.matrix);
        }
      });
      body.instanceMatrix.needsUpdate=legs.instanceMatrix.needsUpdate=true;
      ball.position.set(...frame.ball); ball.rotation.set(phase*19,phase*13,phase*7);
    }
    return {body,legs,poses,ball,update};
  }

  // 5x7 bitmap alphabet, one base-32 digit per row. No downloaded fonts or DOM canvas.
  const FONT={A:'ehhvhhh',B:'uhhuhhu',C:'ehggghe',D:'uhhhhhu',E:'vgguggv',F:'vgguggg',G:'ehgnhhf',H:'hhhvhhh',
    I:'e44444e',J:'7222iic',K:'hikokih',L:'ggggggv',M:'hrllhhh',N:'hpljhhh',O:'ehhhhhe',P:'uhhuggg',Q:'ehhhlie',
    R:'uhhukih',S:'fgge11u',T:'v444444',U:'hhhhhhe',V:'hhhhha4',W:'hhlllrh',X:'hha4ahh',Y:'hha4444',Z:'v1248gv',
    0:'ehjlphe',1:'4c4444e',2:'eh1248v',3:'u11e11u',4:'26aiv22',5:'vggu11u',6:'egguhhe',
    7:'v124888',8:'ehhehhe',9:'ehhf11e','-':'000v000',"'":'4420000','~':'000dmg0'};

  function display(THREE,cols,rows,w,h,transparent=false) {
    const data=new Uint8Array(cols*rows*4);
    const map=new THREE.DataTexture(data,cols,rows,THREE.RGBAFormat);
    const material=new THREE.MeshBasicMaterial({map,alphaTest:transparent ? .5 : 0});
    const screen=new THREE.Mesh(new THREE.PlaneGeometry(w,h),material);
    const rgba=rgb=>[rgb>>16&255,rgb>>8&255,rgb&255,255];
    function rect(x,y,w,h,rgb) {
      const color=rgba(rgb);
      for(let j=Math.max(0,y);j<Math.min(rows,y+h);j++) for(let i=Math.max(0,x);i<Math.min(cols,x+w);i++) {
        data.set(color,((rows-1-j)*cols+i)*4);
      }
    }
    function text(value,center,y,s,rgb) {
      const left=Math.round(center-(value.length*6-1)*s/2);
      for (const [i,c] of [...value].entries()) {
        const glyph=FONT[c];
        if(!glyph) continue;
        for(let row=0;row<7;row++) for(let col=0;col<5;col++) {
          if(parseInt(glyph[row],32)&1<<(4-col)) rect(left+(6*i+col)*s,y+row*s,s,s,rgb);
        }
      }
    }
    function draw(background,painter) {
      if (background==null) data.fill(0);
      else rect(0,0,cols,rows,background);
      painter(text,rect);
      map.needsUpdate=true;
    }
    return {screen,draw};
  }

  function markings(THREE,{shell,roof,front,outward,interior,bounds}) {
    const sign=display(THREE,152,15,27,2.65);
    sign.draw(0x243940,text=>text('ADDITION FINANCIAL ARENA',76,4,1,0xf4e5c2));
    sign.screen.position.set(front[0],9.38,front[1]);
    sign.screen.rotation.y=Math.atan2(outward[0],outward[1]);
    Object.assign(sign.screen.material,{polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2});
    sign.screen.name='Arena · Knights Plaza nameplate'; shell.add(sign.screen);
    const upper=sign.screen.clone();
    upper.position.set(0,bounds.h-6.15,BOWL_Z).applyEuler(interior.rotation).add(interior.position);
    upper.rotation.copy(interior.rotation);
    upper.scale.set(1.5,1.35,1);
    upper.name='Arena · upper fascia nameplate'; roof.add(upper);
    const logo=display(THREE,22,9,3.95,1.63,true);
    logo.draw(null,text=>text('UCF',11,1,1,0x292729));
    logo.screen.rotation.x=-Math.PI/2; logo.screen.position.y=COURT.y+.052;
    logo.screen.name='Arena · center-court UCF mark'; interior.add(logo.screen);
    return {sign:sign.screen,logo:logo.screen};
  }

  function scorePanel(THREE,interior) {
    const w=27.5,h=11.5;
    const {screen,draw}=display(THREE,168,70,w,h);
    const mount=layer(THREE,interior,'Arena · tilted video board');
    mount.position.set(0,10.7,-33.6); mount.rotation.x=-.63;
    const bezel=new THREE.Mesh(new THREE.BoxGeometry(w+.52,h+.47,.8),new THREE.MeshBasicMaterial({color:0x242528}));
    bezel.position.z=-.43;
    screen.name='Arena · LED basketball scoreboard'; mount.add(bezel,screen);
    const phases={pregame:'PREGAME',play:'IN PLAY',halftime:'HALFTIME',postgame:'POSTGAME'};
    const modeTitle={'mens-basketball':"MEN'S BASKETBALL",'womens-basketball':"WOMEN'S BASKETBALL"};
    const clean=(s,n)=>String(s).toUpperCase().replace(/[^A-Z0-9 '~-]/g,'').trim().slice(0,n);
    const view={};
    let previous;
    function update({mode,game,score,phase},brightness) {
      const label=phases[mode], active=Boolean(label);
      const scoreTotal=score?.total;
      const total=active && mode!=='pregame' && Array.isArray(scoreTotal) && scoreTotal.length===2 && scoreTotal.every(n=>Number.isInteger(n) && n>=0)
        ? [...scoreTotal] : null;
      const away=active ? clean(score?.away || game?.linescore?.away || game?.opponent || 'OPP',7) || 'OPP' : '';
      const sport=game?.sport ?? null;
      const provided=score?.label==='TIPOFF' && phase>.015 ? null : score?.label;
      const status=active ? clean(mode==='pregame' ? label : score?.periodOnly ? 'PERIOD TOTALS' : provided || label,14) : '';
      const estimated=Boolean(total && score?.estimated);
      screen.material.color.setScalar(.48+.52*brightness);
      const key=[sport,away,total,status,estimated].join('/');
      if (key===previous) return;
      previous=key;
      Object.assign(view,{sport,away,total,label:status,estimated});
      draw(0x121b25,(text,rect)=>{
        rect(2,2,164,2,0xb39356); rect(2,66,164,2,0xb39356);
        if (!active) {
          text('UCF',84,11,4,0xf7d07d);
          text('ADDITION FINANCIAL ARENA',84,48,1,0xe4e4da);
          return;
        }
        text(modeTitle[sport] || 'BASKETBALL',84,7,1,0xf4cf82);
        rect(83,19,2,35,0x304454);
        text('UCF',43,17,2,0xf4cf82); text(away,125,17,Math.min(2,Math.floor(80/(away.length*6-1))),0xe4edf0);
        text(total ? String(total[0]) : '--',43,33,3,0xffdd91);
        text(total ? String(total[1]) : '--',125,33,3,0xf1f6f0);
        text(`${estimated ? '~ ' : ''}${status}`,84,57,1,0xe4e4da);
      });
    }
    return {screen,view,update};
  }

  function venueLights(THREE,building,makeBatch,hardwood,seats,assets) {
    const {interior,lobby}=building, art=makeBatch();
    for(const a of [-1,1]) for(const b of [-1,1]) art.box(a*36.6,11.22,b*16.7,.67,.54,7.5,0xffecbd);
    const fixtures=indoor(THREE,interior,art,'Arena · illuminated court fixtures');
    function update(state,clock,light,glow) {
      const {mode,timing}=state;
      let stage=0;
      if(mode==='pregame') stage=state.warmup ? .94 : .68;
      if(mode==='play') stage=1;
      if(mode==='halftime') stage=.83;
      if(mode==='postgame') stage=Number.isFinite(timing?.clear-clock) ? .76*smooth((timing.clear-clock)/(timing.clear-timing.end || 1)) : .49;
      const court=.33+.08*light+.64*stage;
      hardwood.material.color.setRGB(court,court*.985,court*.95);
      seats.stands.material.color.setScalar(.43+.12*light+.42*stage);
      seats.crowd.material.color.setScalar(.6+.38*stage);
      fixtures.visible=stage>.2;
      fixtures.material.color.setScalar(stage);
      assets.logo.material.color.setScalar(court);
      assets.sign.material.color.setScalar(.59+.41*light+.20*glow*stage);
      lobby.material.color.setRGB(.29+.23*light+.55*stage*glow,
        .43+.18*light+.30*stage*glow,.48+.18*light-.14*stage*glow);
      return stage;
    }
    return {lobby,fixtures,update};
  }

  function build(THREE,makeBatch,plan,corridors=[],detail=typeof window==='undefined' ? null : window.UCFCampus?.main?.detail) {
    const group=new THREE.Group(); group.name='Addition Financial Arena';
    const building=shape(THREE,group,makeBatch,plan);
    const routes=plazaRoutes(building,plan.polygon,corridors,detail);
    const walkers=makeWalkers(THREE,group,routes);
    const hardwood=courtMesh(THREE,building.interior,makeBatch);
    const seats=seating(THREE,building.interior,makeBatch);
    const athletes=athletesAt(THREE,building.interior);
    const assets=markings(THREE,building);
    const scoreboard=scorePanel(THREE,building.interior);
    const lights=venueLights(THREE,building,makeBatch,hardwood,seats,assets);
    const fireworks=buildFireworks(THREE,0,0);
    const {x,z}=building.interior.position, [ox,oz]=building.outward;
    fireworks.mesh.name='Arena · victory fireworks';
    fireworks.mesh.position.set(x-ox*18,plan.height,z-oz*18);
    fireworks.mesh.scale.setScalar(.75);
    group.add(fireworks.mesh);
    function update(state={mode:'quiet'},clock,lighting={}) {
      // Use the same game phase as the fans, even when the camera isn't on the arena.
      const open=Boolean(state.game) && state.mode!=='quiet';
      building.roof.visible=!open;
      building.interior.visible=open;
      const light=clamp(lighting.light ?? 1), glow=clamp(lighting.glow ?? 0);
      walkers.update(state,clock,light,glow);
      athletes.update(state);
      seats.crowd.count=state.mode==='quiet' ? 0 : Math.round(seats.capacity*clamp(state.crowd || 0));
      scoreboard.update(state,lights.update(state,clock,light,glow));
      fireworks.update(fireworksAt(state));
    }
    update();
    return {group,...building,routes,walkers,court:COURT,hardwood,seated:seats.crowd,athletes,scoreboard,lights,
      fireworks:fireworks.mesh,update};
  }

  return {build,sampleRoute,playAt};
})();
if (typeof module !== 'undefined') module.exports = ParkingArena;
