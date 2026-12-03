/* Stylized scenery from the mapped Main Campus landscape. */
'use strict';
const ParkingLandscape = (() => {
  const Layout = typeof module !== 'undefined' ? require('./map-layout.js') : ParkingMapLayout;
  function inside(x, z, polygon) {
    let result = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [ax, az] = polygon[i], [bx, bz] = polygon[j];
      if ((az > z) !== (bz > z) && x < (bx-ax) * (z-az) / (bz-az) + ax) result = !result;
    }
    return result;
  }

  function rect(points) {
    const x = points.map(p => p[0]), z = points.map(p => p[1]);
    return [Math.min(...x), Math.min(...z), Math.max(...x), Math.max(...z)];
  }

  function within(x,z,margin,{points,limits:[l,t,r,b]}) {
    if (x<l-margin || x>r+margin || z<t-margin || z>b+margin) return false;
    if (inside(x,z,points)) return true;
    // The entire disk matters, including diagonal contact and short shoreline segments.
    return points.some(([ax,az],i)=> {
      const [bx,bz]=points[(i+1)%points.length], dx=bx-ax, dz=bz-az, len2=dx*dx+dz*dz;
      const f=len2 ? Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/len2)) : 0;
      return (x-ax-dx*f)**2+(z-az-dz*f)**2 <= margin*margin;
    });
  }

  function buildFlag(THREE, x, z) {
    const width = 190, height = 130, canton = 76;
    const red = [194,38,55], white = [247,246,243], blue = [26,66,146];
    const pixels = new Uint8Array(width * height * 4);
    for (let y=0; y<height; y++) for (let u=0; u<width; u++) {
      const fromTop = height - 1 - y;
      const color = u<canton && fromTop<70 ? blue : (Math.floor(fromTop/10)%2 ? white : red);
      pixels.set([...color,255], (y*width+u)*4);
    }
    // Nine alternating rows of six and five stars, simplified to pixel crosses.
    for (let row=0; row<9; row++) for (let col=0; col<6-row%2; col++) {
      const u=Math.round(canton*(col+1+(row%2)*.5)/7);
      const y=height-1-Math.round(70*(row+1)/10);
      for (const [dx,dy] of [[0,0],[-1,0],[1,0],[0,-1],[0,1]])
        pixels.set([...white,255], ((y+dy)*width+u+dx)*4);
    }
    const map = new THREE.DataTexture(pixels,width,height);
    map.needsUpdate = true;
    const geometry = new THREE.PlaneGeometry(1,1,28,5);
    const {position,uv} = geometry.attributes;
    position.setUsage(THREE.DynamicDrawUsage);
    const mesh = new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({map,side:THREE.DoubleSide}));
    mesh.name = 'Memory Mall · American flag';
    mesh.position.set(x+.22,24.15,z);
    let lastClock, lastLight;
    function gust(n) {
      n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
      n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    }
    function update(clock, light) {
      clock = light > 0 && Number.isFinite(clock) ? clock : 0;
      if (clock===lastClock && light===lastLight) return;
      lastClock=clock; lastLight=light;
      const cell=clock/2600, n=Math.floor(cell), t=cell-n;
      const burst=gust(n)+(gust(n+1)-gust(n))*t*t*(3-2*t);
      const wind=light*(.24+.76*burst), phase=clock/420;
      for (let i=0; i<position.count; i++) {
        const u=uv.getX(i), v=uv.getY(i), fall=u*u;
        const wave=phase-u*8+v*.7;
        position.setXYZ(i,
          u*(7.1+2.9*wind)+Math.cos(wave)*fall*.33*wind,
          (v-1)*5.25-fall*(2.4-wind*1.9)+Math.sin(wave)*fall*.68*wind,
          u*.36+u*Math.sin(wave)*1.22*wind+fall*.42*Math.sin(phase*.62-u*13)*wind);
      }
      position.needsUpdate=true;
      mesh.material.color.setRGB(.48+.52*light,.56+.44*light,.75+.25*light);
    }
    update(0,0);
    // Fixed conservative bound for all of the animated positions, including at the fly end.
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(5,-3,0),8);
    return {mesh,update};
  }

  function fill(THREE, art, points, y, color, holes=[]) {
    const vectors = ring => ring.map(([x,z]) => new THREE.Vector2(x,z));
    const vertices = [...points, ...holes.flat()];
    for (const face of THREE.ShapeUtils.triangulateShape(vectors(points), holes.map(vectors))) {
      const [a,b,c] = face.map(i => vertices[i]);
      art.polygon((b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]) < 0 ? [a,b,c] : [c,b,a], y, color);
    }
  }

  const landmarkStyle = {
    arena:['Addition Financial Arena',0x878e85,0xa5aea7,2],
    union:['Student Union',0xa38568,0xaf9b81,3],
    library:['John C. Hitt Library',0xa8987c,0xc0b69d,4],
    millican:['Millican Hall',0xb29a7d,0xc0ae8d,3],
    alumni:['FAIRWINDS Alumni Center',0x977859,0x786458,2],
    recreation:['Recreation and Wellness Center',0x8a9891,0xa4ada4,2]
  };

  function wallOpenings(a,b,doors) {
    const [x,z]=a, dx=b[0]-x, dz=b[1]-z, length=Math.hypot(dx,dz);
    return doors.map(door=>{
      const [px,pz]=door.center, along=((px-x)*dx+(pz-z)*dz)/length;
      const offset=Math.abs((pz-z)*dx-(px-x)*dz)/length;
      return offset<.05 && along>door.width/2 && along<length-door.width/2 ?
        {...door,left:(along-door.width/2)/length,right:(along+door.width/2)/length} : null;
    }).filter(Boolean).sort((a,b)=>a.left-b.left);
  }

  const doorHeight=5;
  function doorWall(art,a,b,openings,wall,skirt,low,base,high) {
    const [x,z]=a, dx=b[0]-x, dz=b[1]-z;
    const p=(f,y)=>[x+dx*f,y,z+dz*f];
    const face=(left,right,bottom,top,color)=>{
      if (right>left && top>bottom) art.quad(p(left,bottom),p(right,bottom),p(right,top),p(left,top),color);
    };
    let from=0;
    for (const {left,right,depth,normal:[nx,nz]} of openings) {
      face(from,left,low,base,skirt);
      face(from,left,base,doorHeight,wall);
      const inset=(f,y)=>{const [x,,z]=p(f,y);return [x-nx*depth,y,z-nz*depth];};
      art.quad(p(left,.08),inset(left,.08),inset(left,doorHeight),p(left,doorHeight),0x645d4e);
      art.quad(inset(right,.08),p(right,.08),p(right,doorHeight),inset(right,doorHeight),0x645d4e);
      art.quad(inset(left,.08),inset(right,.08),inset(right,doorHeight),inset(left,doorHeight),0x272d2c);
      art.quad(p(left,doorHeight),inset(left,doorHeight),inset(right,doorHeight),p(right,doorHeight),0x514d44);
      art.quad(p(left,.067),p(right,.067),inset(right,.067),inset(left,.067),0x918774);
      from=right;
    }
    face(from,1,low,base,skirt);
    face(from,1,base,doorHeight,wall);
    face(0,1,doorHeight,high,wall);
  }

  function buildLandmark(THREE, art, lamps, id, {polygon,height}, doors=[]) {
    const [name,wall,roof,floors] = landmarkStyle[id];
    const outline = Layout.signedArea(polygon)<0 ? polygon : [...polygon].reverse();
    fill(THREE,art,outline,height,roof);
    const pt = ([x,z],y) => [x,y,z];
    for (const [i,a] of outline.entries()) {
      const b = outline[(i+1)%outline.length];
      const dx=b[0]-a[0], dz=b[1]-a[1], length=Math.hypot(dx,dz);
      if (length<.05) continue;
      const side=(color,low,high)=>art.quad(pt(a,low),pt(b,low),pt(b,high),pt(a,high),color);
      const shade=.83+.15*(dx-dz)/length/Math.SQRT2;
      const tone = [16,8,0].reduce((color,shift)=>color | (Math.floor(((wall>>shift)&255)*shade)<<shift),0);
      const openings=wallOpenings(a,b,doors);
      if (openings.length) doorWall(art,a,b,openings,tone,0x65736c,.16,.64,height-.66);
      else {
        side(tone,.64,height-.66);
        side(0x65736c,.16,.64);
      }
      side(roof,height-.66,height);
      const step=id==='arena'?13:6, count=Math.floor(length/step), yaw=-Math.atan2(dz,dx);
      for (let j=0; j<count; j++) {
        const f=(j+.5)/count, x=a[0]+dx*f-dz*.065/length, z=a[1]+dz*f+dx*.065/length;
        for (let k=0; k<floors; k++) {
          const level=height*(.28+.58*k/floors), band=height/(floors+2)*.43;
          art.box(x,level,z,step*.50,band,.22,0x3f6567,yaw);
          if ((i+j+k*5)%7===0) lamps.box(x-dz*.125/length,level,z+dx*.125/length,step*.45,band*.85,.13,0xd6ad70,yaw);
        }
      }
    }
    const mesh=art.mesh(); mesh.name=name;
    return mesh;
  }

  const warmWindows=[0xf4d7a3,0xe4ba86,0xffe6bc];
  const coolWindows=[0xe4e9d7,0xc4dbea,0xf5eddb];
  function windowNoise(seed,floor,bay) {
    let n=seed^Math.imul(floor+1,0x9e3779b1)^Math.imul(bay+1,0x85ebca6b);
    n=Math.imul(n^(n>>>16),0x7feb352d);
    return ((n^(n>>>15))>>>0)/4294967296;
  }

  function academicWindowGroup(faceSeed,floor,room) {
    const seed=windowNoise(faceSeed,floor,room+300)*4294967296;
    const interval=Math.floor(10+windowNoise(seed,0,1)*17);
    return {seed,interval,offset:Math.floor(windowNoise(seed,0,2)*interval),academic:true,
      bias:(windowNoise(faceSeed,floor,700)-.5)*.14};
  }

  function buildBuildingWindows(THREE, panes, {name='Downtown lit windows'}={}) {
    const geometry=new THREE.BufferGeometry();
    const positions=new Float32Array(panes.length*12), colors=new Float32Array(positions.length);
    const indices=new THREE.BufferAttribute(new Uint32Array(panes.length*6),1).setUsage(THREE.DynamicDrawUsage);
    const groups=[...new Set(panes.map(pane=>pane.group))];
    const groupIds=new Map(groups.map((group,id)=>[group,id]));
    const rooms=panes.map(({corners,color,group},i)=>{
      const rgb=[(color>>16)/255,((color>>8)&255)/255,(color&255)/255];
      for (let corner=0;corner<4;corner++) {
        positions.set(corners[corner],i*12+corner*3);
        colors.set(rgb,i*12+corner*3);
      }
      return groupIds.get(group);
    });
    geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
    geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
    geometry.setIndex(indices);
    geometry.setDrawRange(0,0);
    const material=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false});
    const mesh=new THREE.Mesh(geometry,material);
    mesh.name=name;
    mesh.renderOrder=2;
    mesh.visible=false;
    const occupied=new Uint8Array(groups.length);
    const step=180; // Replay seconds between lighting updates.
    let lastTick;

    function update(clock,glow) {
      mesh.visible=Number.isFinite(clock)&&glow>.025;
      if (!mesh.visible) return;
      material.opacity=glow;
      const tick=Math.floor(clock/step);
      if (tick===lastTick) return;
      lastTick=tick;
      // Stagger groups on the absolute replay clock, so midnight does not reset the skyline.
      const hour=((tick*step/3600+6)%24+24)%24;
      const late=Math.max(0,Math.min(1,(hour-2)/6));
      const morning=Math.max(0,Math.min(1,(hour-11)/2));
      for (const [i,{seed,interval,offset,bias,residential,academic}] of groups.entries()) {
        const slot=Math.floor((tick+offset)/interval);
        let chance;
        if (academic) {
          // Sample once per room interval; classrooms and labs thin out overnight.
          const startHour=((slot*interval-offset)*step/3600%24+30)%24;
          chance=.38-.23*Math.max(0,Math.min(1,(startHour-2)/6))+bias;
        } else {
          chance=residential ? .47-.26*late+.14*morning : .45-.26*late+.08*morning+bias;
        }
        occupied[i]=Number(windowNoise(seed,slot,0)<chance);
      }
      let count=0;
      for (let i=0;i<rooms.length;i++) if (occupied[rooms[i]]) {
        const p=i*4;
        indices.array[count++]=p; indices.array[count++]=p+1; indices.array[count++]=p+2;
        indices.array[count++]=p; indices.array[count++]=p+2; indices.array[count++]=p+3;
      }
      indices.needsUpdate=true;
      geometry.setDrawRange(0,count);
    }
    return {mesh,update};
  }

  const buildTowerWindows=buildBuildingWindows;

  function drawBuildings(THREE, art, lamps, plans = [], {downtown=false, academic=false, doors=()=>[]}={}) {
    const panes=[];
    const colors=[[0x7a7361,0x9b9786],[0x706f61,0x909287],[0x797067,0x9b9386],[0x777d75,0x959f97]];
    const styles={glass:[0x507079,0x889999],brick:[0x94775e,0x9f8f79],civic:[0x9d9890,0xb1ada3],
      academic:[0x9b8d79,0xaaa59b],arena:[0x6f8087,0x9aa9ac]};
    const orient=(ring,sign)=>Math.sign(Layout.signedArea(ring))===sign ? ring : [...ring].reverse();
    function volume({id,kind,polygon,holes=[],height,levels,style}, bottom=0, campusRooms=false) {
      const seed=[...id].reduce((n,ch)=>Math.imul(n,31)+ch.charCodeAt(0)|0,0)>>>0;
      const [wall,roof]=styles[style] ?? colors[seed%colors.length];
      const outline=orient(polygon,-1), courts=holes.map(r=>orient(r,1));
      const rise=height-bottom, fascia=Math.min(.63,rise*.14), base=bottom+Math.min(.48,rise*.12);
      const tower=downtown&&(rise>=34||(height>=42&&rise>=18&&style==='glass'));
      const residential=['apartments','residential','dormitory','hotel'].includes(kind);
      const floors=Math.max(1,Math.min(tower||style==='glass'||style==='civic'?36:10,Math.round(levels ?? rise/3.65)));
      const entries=bottom===0&&height-fascia>=doorHeight ? doors(id) : [];
      fill(THREE,art,outline,height,roof,courts);
      for (const [r,ring] of [outline,...courts].entries()) for (const [i,[x,z]] of ring.entries()) {
        const [a,b]=ring[(i+1)%ring.length], dx=a-x, dz=b-z, length=Math.hypot(dx,dz);
        if (length<.05) continue;
        const nx=-dz/length, nz=dx/length;
        const shade=.86+.13*(nx-nz)/Math.SQRT2;
        const tone=[16,8,0].reduce((color,shift)=>color | Math.floor(((wall>>shift)&255)*shade)<<shift,0);
        const p=(f,y,gap)=>[x+dx*f+nx*gap,y,z+dz*f+nz*gap];
        const face=(batch,color,low,high,start=0,end=1,gap=0)=>
          batch.quad(p(start,low,gap),p(end,low,gap),p(end,high,gap),p(start,high,gap),color);
        const openings=r===0 ? wallOpenings([x,z],[a,b],entries) : [];
        if (openings.length) doorWall(art,[x,z],[a,b],openings,tone,0x4d5f55,.025,base,height-fascia);
        else {
          face(art,0x4d5f55,bottom+.025,base);
          face(art,tone,base,height-fascia);
        }
        face(art,roof,height-fascia,height);
        if (kind==='parking') continue;
        const glass=style==='glass'||style==='arena';
        const count=Math.floor(length/(tower?3.5:5.2)), pitch=(height-fascia-base)/floors;
        if (glass && count>1) for(let k=0;k<floors;k++) {
          const y=base+(k+.54)*pitch;
          if (!openings.length||y-pitch*.29>=doorHeight)
            face(art,k%3===0?0x3a5263:0x435f70,y-pitch*.29,y+pitch*.28,.04,.96,.016);
        }
        const faceSeed=seed^Math.imul(1+i+r*997,0x27d4eb2d), palette=residential?warmWindows:coolWindows;
        const half=tower ? Math.min(1.5,pitch*.31) : Math.min(1.05,pitch*.22), inset=tower ? .14 : .23;
        const rooms=tower||campusRooms ? new Map() : null;
        for (let k=0; k<floors; k++) for (let j=0; j<count; j++) {
          const center=base+(k+.54)*pitch;
          if (center-half<doorHeight&&openings.some(({left,right})=>(j+1)/count>left&&j/count<right)) continue;
          face(art,0x435e5a,center-half,center+half,(j+inset)/count,(j+1-inset)/count,.022);
          if (!rooms) {
            if ((seed+i*3+j*5+k*7)%13===0)
              face(lamps,0xd1af77,center-half*.85,center+half*.85,(j+.28)/count,(j+.72)/count,.036);
            continue;
          }
          if (tower && !residential && windowNoise(faceSeed,k,j)>=.94) continue;
          // Apartments are independent; adjacent panes share a classroom, lab, or suite.
          const unit=residential?j:Math.floor(j/(campusRooms?2:3)), key=k*count+unit;
          let group=rooms.get(key);
          if (!group) {
            if (campusRooms) group=academicWindowGroup(faceSeed,k,unit);
            else {
              const roomSeed=windowNoise(faceSeed,k,unit+300)*4294967296;
              const interval=Math.floor((residential?14:19)+windowNoise(roomSeed,0,1)*19);
              group={seed:roomSeed,residential,interval,offset:Math.floor(windowNoise(roomSeed,0,2)*interval),
                bias:(windowNoise(seed,k,700)-.5)*.26};
            }
            rooms.set(key,group);
          }
          const tint=windowNoise(faceSeed,k,unit+500), low=center-half*.92, high=center+half*.92;
          const trim=campusRooms?.26:.17, start=(j+trim)/count, end=(j+1-trim)/count, gap=.036;
          panes.push({group,color:palette[Math.floor(tint*palette.length)],
            corners:[p(start,low,gap),p(end,low,gap),p(end,high,gap),p(start,high,gap)]});
        }
      }
    }
    for (const plan of plans) {
      const campusRooms=academic&&!downtown&&(plan.kind==='university'||plan.style==='academic');
      volume(plan,0,campusRooms);
      for (const part of plan.parts ?? []) volume({...part,style:plan.style ?? part.style},plan.height,campusRooms);
    }
    return panes;
  }

  const unionDeck = ([kind,points]) => kind==='boardwalk' && points.every(([x,z])=>x>-60&&x<160&&z>-65&&z<60);
  // Match the ends of the exact OSM ways in the pedestrian graph, not the
  // graph's array indices. The scenery import simplifies curves and drops
  // short ways like the paved landing between the deck and the west curb.
  const unionSidewalkEnds = [
    [[154.8,54.6],[145.8,53.8]], // 1562070216: boardwalk landing
    [[53.9,156.9],[282.9,36.5]], // 964569218: inside sidewalk
    [[282.6,47.5],[107.8,148.3]], // 964569219: outside sidewalk
    [[164.6,56],[175.1,74]], // 1562070212: outside curb to shared branch node
    [[167.2,60.7],[196.7,58.6]], // 334082506: concrete branch from that node
  ];
  const samePoint = ([x,z],[px,pz])=>x===px && z===pz;
  const matchesEnds = (points,[a,b])=>samePoint(points[0],a) && samePoint(points.at(-1),b);
  function unionPavement(paths) {
    if (!paths.some(unionDeck)) return paths;
    const mapped = typeof module !== 'undefined' ? require('./campus-pedestrian-map.js') : ParkingPedestrianMap;
    const sidewalks = unionSidewalkEnds.flatMap(ends=>{
      const way=mapped.walks.find(w=>matchesEnds([mapped.points[w[0]],mapped.points[w.at(-1)]],ends));
      return way ? [way.map(i=>mapped.points[i])] : [];
    });
    return [...paths.filter(([kind,p])=>kind!=='walk' || !sidewalks.some(s=>matchesEnds(p,[s[0],s.at(-1)]))),
      ...sidewalks.map(p=>['sidewalk',p])];
  }
  const interpolate = ([ax,az],[bx,bz],t)=>[ax+(bx-ax)*t,az+(bz-az)*t];
  const fraction = (x,z,[ax,az],dx,dz,len)=>((x-ax)*dx+(z-az)*dz)/(len*len);
  const unit = ([ax,az],[bx,bz])=>{
    const dx=bx-ax,dz=bz-az,len=Math.hypot(dx,dz);
    return {dx,dz,len,nx:-dz/len,nz:dx/len};
  };
  const clip01=t=>Math.max(0,Math.min(1,t));

  function boardwalks(art, paths, walks, reserve) {
    const {box,quad}=art;
    const connections=[...paths.filter(([kind])=>kind!=='boardwalk').map(([,points])=>points),...walks.map(w=>w.points)]
      .flatMap(points=>points.slice(1).map((b,i)=>({a:points[i],b,...unit(points[i],b)})))
      .filter(({a,b,len})=>len>.05 && Math.min(a[0],b[0])<153 && Math.max(a[0],b[0])>-52 &&
        Math.min(a[1],b[1])<59 && Math.max(a[1],b[1])>-56);
    const profiles=[];
    const atY=([x,z],y)=>[x,y,z];
    for (const [,points] of paths.filter(unionDeck)) {
      const half=points[0][0]>100 ? 2.23 : 2.04;
      let length=0;
      const legs=points.slice(1).map((b,i)=>{
        const a=points[i], dir=unit(a,b), start=length;
        length+=dir.len;
        return {a,b,start,...dir};
      });
      function height(s) {return .061+.72*clip01(Math.min(s,length-s)/5.5);}
      const edges=points.map(([x,z],i)=>{
        const a=legs[Math.max(0,i-1)],b=legs[Math.min(i,legs.length-1)];
        const scale=half/(1+a.nx*b.nx+a.nz*b.nz);
        const dx=(a.nx+b.nx)*scale,dz=(a.nz+b.nz)*scale;
        return [[x-dx,z-dz],[x+dx,z+dz]];
      });
      for(const [i,leg] of legs.entries()) {
        const [a,b]=[edges[i],edges[i+1]];
        const surface=[a[0],a[1],b[1],b[0]];
        reserve(surface);
        profiles.push({leg,height,area:surface,limits:rect(surface)});
        // Mitered side edges share the exact same corners on consecutive runs.
        const count=Math.ceil(leg.len/.65);
        const row=t=>({s:leg.start+leg.len*t,y:height(leg.start+leg.len*t),sides:a.map((p,j)=>interpolate(p,b[j],t))});
        const ribbon=(p,q,color)=>quad(atY(p.sides[0],p.y),atY(p.sides[1],p.y),atY(q.sides[1],q.y),atY(q.sides[0],q.y),color);
        const slat=(p,q,base,h,color)=>{
          const [a,b,c,d]=[atY(p.point,p.y+base),atY(q.point,q.y+base),atY(q.point,q.y+base+h),atY(p.point,p.y+base+h)];
          quad(a,b,c,d,color); quad(b,a,d,c,color);
        };
        function side(row,sign) {return {point:interpolate(...row.sides,sign ? .98 : .02),y:row.y};}
        function gap([x,z]) {
          return connections.some(({a,b,dx,dz,len})=>{
            if(Math.abs(dx*leg.dz-dz*leg.dx)<len*leg.len*.44) return false;
            const t=fraction(x,z,a,dx,dz,len);
            if(t<0||t>1) return false;
            // Only a path passing through a side gets a break in the rails.
            const cross=(u)=>((u[0]-x)*leg.nx+(u[1]-z)*leg.nz);
            return cross(a)*cross(b)<0 && Math.hypot(x-a[0]-dx*t,z-a[1]-dz*t)<1.35;
          });
        }
        for(let j=0;j<count;j++) {
          const p=row(j/count), joint=row((j+.94)/count), q=row((j+1)/count), mid=row((j+.5)/count);
          ribbon(p,joint,[0x9c8a74,0xa59580,0x988774,0xa1937c][(j*7+i*13)%4]);
          ribbon(joint,q,0x736554);
          for(const sign of [0,1]) {
            const pa=side(p,sign),qa=side(q,sign), m=side(mid,sign);
            slat(pa,qa,-.16,.16,0x605140);
            if(mid.s<1 || mid.s>length-1 || gap(m.point)) continue;
            for(const base of [.22,.46,.70]) slat(pa,qa,base,.13,0x8d765d);
            slat(pa,qa,.97,.18,0xb29a7c);
            const cap=row=>[sign?.955:0,sign?1:.045].map(t=>atY(interpolate(...row.sides,t),row.y+1.15));
            const [l,r]=cap(p),[u,v]=cap(q);
            quad(l,r,v,u,0xc2ac90);
            if(Math.floor(p.s/2.4)!==Math.floor(q.s/2.4) || j===0) {
              box(m.point[0],Math.max(0,m.y-.12),m.point[1],.19,1.3,.19,0x74614d);
              if(m.y>.3) box(m.point[0],0,m.point[1],.22,m.y,.22,0x4b4537);
            }
          }
        }
      }
    }
    return (x,z)=>{
      let best=Infinity, y=0;
      for(const {leg,height,area,limits} of profiles) {
        if(!within(x,z,.045,{points:area,limits})) continue;
        const {a,dx,dz,len,start}=leg, t=clip01(fraction(x,z,a,dx,dz,len));
        const distance=(x-a[0]-dx*t)**2+(z-a[1]-dz*t)**2;
        if(distance<best) {best=distance;y=height(start+t*len);}
      }
      return y;
    };
  }

  // The mapped wood covers the western arm. The central/eastern canopy
  // envelope is traced approximately from the aerial, not a tree inventory.
  const eastCypress=[[24,21],[40,-1],[48,-18],[66,-39],[80,-50],[95,-43],[101,-25],[101,-3],
    [105,17],[123,42],[129,53],[113,74],[93,86],[73,78],[77,59],[58,45],[37,32]];
  function cypressGrove(detail, deckHeight) {
    const west=detail.woods.find(([kind,points])=>kind==='wood'&&inside(30,-20,points))?.[1];
    const patches=west ? [west,eastCypress] : [];
    const zones=patches.map(points=>({points,limits:rect(points)}));
    const contains=(x,z,margin=0)=>zones.some(site=>within(x,z,margin,site));
    function drawCypress(art, blocked) {
      const trees=[];
      if(!patches.length) return trees;
      for(let i=-12;i<=34;i++) for(let j=-15;j<=23;j++) {
        const x=i*3.9+(windowNoise(i,j,21)-.5)*3.2, z=j*3.9+(windowNoise(i,j,22)-.5)*3.2;
        if(!contains(x,z)) continue;
        const radius=2.6+windowNoise(i,j,23)*1.8, height=7.5+windowNoise(i,j,24)*8;
        if(blocked(x,z,radius) || deckHeight(x,z) || trees.some(p=>Math.hypot(x-p.x,z-p.z)<3.05)) continue;
        const a=windowNoise(i,j,25)*Math.PI*2, lean=(windowNoise(i,j,26)-.48)*1.4;
        const bark=[0x756956,0x6b6554,0x8b7d64], green=[0x536b38,0x637a42,0x47643b,0x737e4e];
        function rings(levels,palette,sides,rough) {
          const ring=([f,r],k)=>Array.from({length:sides},(_,n)=>{
            const t=a+n*2*Math.PI/sides, v=r*(1-rough*windowNoise(i+n,j,k+51));
            return [x+lean*f+v*Math.cos(t),height*f,z+lean*f*.43+v*Math.sin(t)];
          });
          let low=ring(levels[0],0);
          for(let k=1;k<levels.length;k++) {
            const upper=ring(levels[k],k);
            for(let n=0;n<sides;n++) {
              const m=(n+1)%sides;
              art.quad(low[n],upper[n],upper[m],low[m],palette[(n+k+Math.abs(i+j))%palette.length]);
            }
            low=upper;
          }
        }
        const trunk=.24+windowNoise(i,j,29)*.25;
        rings([[0,trunk*1.85],[.075,trunk],[.64,trunk*.55],[.91,.05]],bark,7,.16);
        const crown=radius-Math.hypot(lean,lean*.43);
        rings([[.44,.12],[.56,crown*.78],[.67,crown],[.74,crown*.86],[.81,crown*.95],[.91,crown*.67],[1,.08]],green,8,.20);
        trees.push({x,z,radius,height});
      }
      return trees;
    }
    return {contains,drawCypress};
  }

  function draw(THREE, art, detail, size, center, activeLots = new Set(), walks = [], boardwalkArt = art) {
    const {box, polygon} = art;
    const surface = (points,y,color) => fill(THREE,art,points,y,color);
    function stroke(a, b, width, y, color) {
      polygon(Layout.roadArea(a,b,width,width * .35,size,center), y, color);
    }
    const reserved = [], aquatic = [], paths = [];
    function reserve(points, water=false) {
      const site={points, limits:rect(points)};
      reserved.push(site);
      if (water) aquatic.push(site);
    }
    for (const [kind, points] of detail.woods) surface(points, .006, kind === 'wetland' ? 0x28574b : 0x27543e);
    for (const points of detail.tailgateLawns ?? []) {
      surface(points, .035, 0x567c4c);
      reserve(points);
    }
    for (const points of detail.plazas) { surface(points, .026, 0x817568); reserve(points); }
    for (const points of detail.parking) {
      surface(points, .022, 0x435357);
      reserve(points);
      if (activeLots.has(points)) continue;
      const [left,top,right,bottom] = rect(points);
      const alongX = right-left > bottom-top;
      const along = alongX ? [left,right] : [top,bottom], across = alongX ? [top,bottom] : [left,right];
      for (let v = across[0]+4; v < across[1]-5; v += 16) {
        for (let u = along[0]+4; u < along[1]-3; u += 3.1) {
          const a = alongX ? [u,v] : [v,u], b = alongX ? [u,v+4.4] : [v+4.4,u];
          if (inside(...a, points) && inside(...b, points)) stroke(a,b,.22,.025,0x85908a);
        }
      }
    }
    for (const [kind, points] of detail.fields) {
      const hard = ['tennis','basketball','volleyball'].includes(kind);
      const color = kind === 'athletics' ? 0x8a5850 : hard ? 0x526a6c : kind === 'beachvolleyball' ? 0xb59c77 : 0x4b7951;
      surface(points,.034,color);
      reserve(points);
      if (points.length !== 4 || kind === 'athletics') continue;
      const [x,z] = points.reduce(([a,b], [px,pz]) => [a+px/4,b+pz/4], [0,0]);
      const border = points.map(([px,pz]) => [x+(px-x)*.88,z+(pz-z)*.88]);
      border.forEach((a,i) => stroke(a,border[(i+1)%4],.42,.037,0xbbc3a8));
      const mid = (i,j) => [(border[i][0]+border[j][0])/2,(border[i][1]+border[j][1])/2];
      const edge = Math.hypot(border[0][0]-border[1][0],border[0][1]-border[1][1]);
      const cross = Math.hypot(border[1][0]-border[2][0],border[1][1]-border[2][1]);
      stroke(...(edge > cross ? [mid(0,1),mid(2,3)] : [mid(1,2),mid(3,0)]),.44,.037,0xbbc3a8);
    }
    for (const [kind, points] of detail.water) {
      surface(points,.038,kind === 'pool' ? 0x3d8c9c : 0x296574);
      reserve(points,true);
      const [left,top,right,bottom] = rect(points);
      for (let z = top+6; z < bottom-5; z += 10) for (let x = left+8; x < right-7; x += 21) {
        if (inside(x-3,z,points) && inside(x+3,z,points)) box(x,.038,z,5+(Math.abs(x|0)%8),.002,.5,0x367485);
      }
    }
    const pool = detail.reflecting;
    reserve(pool,true);
    const [ax,az,bx,bz] = rect(pool), px = (ax+bx)/2, pz = (az+bz)/2;
    const rim = pool.map(([x,z]) => [px+(x-px)*1.10,pz+(z-pz)*1.10]);
    surface(rim,.04,0xcfbfa8);
    surface(pool,.043,0x477f89);
    for (const dx of [-12,0,12]) box(px+dx,.044,pz,1.1,3.5,1.1,0xa6dae0,.62);
    for (const points of detail.mall) {
      reserve(points);
      const [left,top,right,bottom] = rect(points);
      for (let z = top; z < bottom; z += 6.5) {
        const band = Layout.clipEdge(Layout.clipEdge(points,1,z,-1),1,z+6.5,1);
        if (band.length >= 3) surface(band,.043,Math.floor((z-top)/6.5)%2 ? 0x64894b : 0x6d9150);
      }
      points.forEach((a,i) => stroke(a,points[(i+1)%points.length],2.2,.046,0x9c997c));
    }
    const pavement=unionPavement(detail.paths);
    const deckHeight=boardwalks(boardwalkArt,pavement,walks,reserve);
    const cypress=cypressGrove(detail,deckHeight);
    for (const [kind, points] of pavement.filter(path=>!unionDeck(path))) for (let i=1; i<points.length; i++) {
      const a = points[i-1], b = points[i], inMall = a[0] > 54 && a[0] < 270 && a[1] > -391 && a[1] < -44;
      if (kind==='sidewalk') {
        const strip=Layout.roadArea(a,b,2.1,1.2,size,center);
        if (strip.length) {
          // Stand above the schematic shoulder, but not above the traffic lanes.
          polygon(strip,.069,0x9d9c8d);
          reserve(strip);
        }
        continue;
      }
      stroke(a,b,inMall ? 3.9 : kind === 'boardwalk' ? 3.4 : 2.1,.051,
        kind === 'boardwalk' ? 0x967955 : inMall ? 0xb0a58f : 0x7d8679);
      paths.push([Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[0],b[0]),Math.max(a[1],b[1])]);
    }
    // Use the actual trip centerlines to fill gaps left by simplified basemap
    // paths and short entrance ways. Stop at the door rather than paving inside.
    const painted=new Set();
    for (const {points,startPad,endPad,crossing,crossingIndex} of walks) for (let i=startPad ? 2 : 1; i<points.length-(endPad ? 1 : 0); i++) {
      const a=points[i-1], b=points[i], key=[a.join(','),b.join(',')].sort().join('/');
      if (painted.has(key)) continue;
      painted.add(key);
      const strip=Layout.roadArea(a,b,2.9,1.2,size,center);
      if (!strip.length) continue;
      polygon(strip,.05,0x7d8679);
      reserve(strip);
      if (crossing && crossingIndex===i-1) {
        const dx=(b[0]-a[0])/crossing.span,dz=(b[1]-a[1])/crossing.span,yaw=Math.atan2(dx,dz);
        for (let s=.9;s<crossing.span-.45;s+=1.65) {
          const x=a[0]+dx*s,z=a[1]+dz*s;
          if(crossing.onRoad(x,z)) box(x,.185,z,2.85,.014,.62,0xe3dfca,yaw);
        }
      }
    }
    const [mx,mz] = detail.memorial;
    const ring = radius => Array.from({length:18}, (_,i) => [mx+radius*Math.cos(i*Math.PI/9), mz+radius*Math.sin(i*Math.PI/9)]);
    surface(ring(9.5),.054,0xb8a38d);
    surface(ring(6.0),.056,0x775c48);
    surface(ring(4.8),.058,0xd0bda2);
    box(mx,.058,mz,.53,24.4,.53,0xd5d8cc);
    for (let i=0; i<5; i++) {
      const angle = Math.PI * (.21 + i * .31);
      box(mx+Math.sin(angle)*4.1,.06,mz+Math.cos(angle)*4.1,1.8,1.15,5,0xe0d3b9,angle);
    }
    const flag = buildFlag(THREE,mx,mz);

    function palm(x,z) {
      box(x,0,z,.82,8.4,.82,0x9b8461);
      for (let i=0; i<7; i++) {
        const a = i * Math.PI * 2 / 7;
        box(x+Math.sin(a)*1.5,8.0+i%2*.39,z+Math.cos(a)*1.5,1.25,1.0,4.2,i%2 ? 0x6c8e53 : 0x547e4b,a);
      }
      box(x,8.4,z,2.2,1.1,2.3,0x81a25d);
    }
    // Two lines of palms frame the axis; leave the lawn centers and the memorial open.
    for (const points of detail.mall) {
      const [left,top,right,bottom] = rect(points);
      const x = (left+right)/2, z = (top+bottom)/2;
      const along = [.455,-.89], side = [.89,.455];
      for (const sign of [-1,1]) for (let t=-30; t<=30; t+=20) {
        const tx=x+along[0]*t+side[0]*24*sign, tz=z+along[1]*t+side[1]*24*sign;
        // A frond reaches 3.6m along its axis, plus its corner width.
        if (Math.hypot(tx-mx,tz-mz)>14 && !inside(tx,tz,points) && !aquatic.some(site=>within(tx,tz,3.7,site))) palm(tx,tz);
      }
    }
    return {
      flag,
      deckHeight, drawCypress:cypress.drawCypress, cypressArea:cypress.contains,
      reserved(x,z,margin = 0) {
        return reserved.some(site=>within(x,z,margin,site)) ||
          (x>45-margin && x<280+margin && z>-387-margin && z<-49+margin) ||
          (margin >= 4 && paths.some(([l,t,r,b]) => x>=l-3 && x<=r+3 && z>=t-3 && z<=b+3));
      },
      woods: detail.woods.map(([,points]) => {const [l,t,r,b] = rect(points);return [(l+r)/2,(t+b)/2];})
    };
  }
  return {draw,drawBuildings,buildBuildingWindows,buildTowerWindows,academicWindowGroup,buildFlag,buildLandmark,fill};
})();
if (typeof module !== 'undefined') module.exports = ParkingLandscape;
