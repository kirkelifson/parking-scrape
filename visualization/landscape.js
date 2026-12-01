/* Stylized scenery from the mapped Main Campus landscape. */
'use strict';
const ParkingLandscape = (() => {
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

  function fill(THREE, art, points, y, color) {
    const vertices = points.map(([x,z]) => new THREE.Vector2(x,z));
    for (const face of THREE.ShapeUtils.triangulateShape(vertices, [])) {
      const [a,b,c] = face.map(i => points[i]);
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

  function buildLandmark(THREE, art, lamps, id, {polygon,height}) {
    const [name,wall,roof,floors] = landmarkStyle[id];
    const outline = ParkingMapLayout.signedArea(polygon)<0 ? polygon : [...polygon].reverse();
    fill(THREE,art,outline,height,roof);
    const pt = ([x,z],y) => [x,y,z];
    for (const [i,a] of outline.entries()) {
      const b = outline[(i+1)%outline.length];
      const dx=b[0]-a[0], dz=b[1]-a[1], length=Math.hypot(dx,dz);
      if (length<.05) continue;
      const side=(color,low,high)=>art.quad(pt(a,low),pt(b,low),pt(b,high),pt(a,high),color);
      const shade=.83+.15*(dx-dz)/length/Math.SQRT2;
      const tone = [16,8,0].reduce((color,shift)=>color | (Math.floor(((wall>>shift)&255)*shade)<<shift),0);
      side(tone,.64,height-.66);
      side(roof,height-.66,height);
      side(0x65736c,.16,.64);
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

  function draw(THREE, art, detail, size, center, activeLots = new Set()) {
    const {box, polygon} = art;
    const surface = (points,y,color) => fill(THREE,art,points,y,color);
    function stroke(a, b, width, y, color) {
      polygon(ParkingMapLayout.roadArea(a,b,width,width * .35,size,center), y, color);
    }
    const reserved = [], paths = [];
    function reserve(points) { reserved.push({points, limits:rect(points)}); }
    for (const [kind, points] of detail.woods) surface(points, .006, kind === 'wetland' ? 0x28574b : 0x27543e);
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
      reserve(points);
      const [left,top,right,bottom] = rect(points);
      for (let z = top+6; z < bottom-5; z += 10) for (let x = left+8; x < right-7; x += 21) {
        if (inside(x-3,z,points) && inside(x+3,z,points)) box(x,.038,z,5+(Math.abs(x|0)%8),.002,.5,0x367485);
      }
    }
    const pool = detail.reflecting;
    reserve(pool);
    const [ax,az,bx,bz] = rect(pool), px = (ax+bx)/2, pz = (az+bz)/2;
    const rim = pool.map(([x,z]) => [px+(x-px)*1.10,pz+(z-pz)*1.10]);
    surface(rim,.04,0xcfbfa8);
    surface(pool,.043,0x477f89);
    for (const dx of [-12,0,12]) box(px+dx,.044,pz,1.1,3.5,1.1,0xa6dae0,.62);
    for (const points of detail.mall) {
      reserve(points);
      const [left,top,right,bottom] = rect(points);
      for (let z = top; z < bottom; z += 6.5) {
        const band = ParkingMapLayout.clipEdge(ParkingMapLayout.clipEdge(points,1,z,-1),1,z+6.5,1);
        if (band.length >= 3) surface(band,.043,Math.floor((z-top)/6.5)%2 ? 0x64894b : 0x6d9150);
      }
      points.forEach((a,i) => stroke(a,points[(i+1)%points.length],2.2,.046,0x9c997c));
    }
    for (const [kind, points] of detail.paths) for (let i=1; i<points.length; i++) {
      const a = points[i-1], b = points[i], inMall = a[0] > 54 && a[0] < 270 && a[1] > -391 && a[1] < -44;
      stroke(a,b,inMall ? 3.9 : kind === 'boardwalk' ? 3.4 : 2.1,.051,
        kind === 'boardwalk' ? 0x967955 : inMall ? 0xb0a58f : 0x7d8679);
      paths.push([Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[0],b[0]),Math.max(a[1],b[1])]);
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
        if (Math.hypot(tx-mx,tz-mz)>14 && !inside(tx,tz,points)) palm(tx,tz);
      }
    }
    return {
      flag,
      reserved(x,z,margin = 0) {
        return reserved.some(({points,limits:[l,t,r,b]}) => x>=l-margin && x<=r+margin && z>=t-margin && z<=b+margin &&
          (inside(x,z,points) || (margin > 0 && [[-margin,0],[margin,0],[0,-margin],[0,margin]].some(([dx,dz]) => inside(x+dx,z+dz,points))))) ||
          (x>45-margin && x<280+margin && z>-387-margin && z<-49+margin) ||
          (margin >= 4 && paths.some(([l,t,r,b]) => x>=l-3 && x<=r+3 && z>=t-3 && z<=b+3));
      },
      woods: detail.woods.map(([,points]) => {const [l,t,r,b] = rect(points);return [(l+r)/2,(t+b)/2];})
    };
  }
  return {draw,buildFlag,buildLandmark,fill};
})();
if (typeof module !== 'undefined') module.exports = ParkingLandscape;
