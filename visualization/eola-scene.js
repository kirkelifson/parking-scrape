/* Mapped Downtown streets and buildings, Lake Eola Park, and illustrated Swan Boats. */
'use strict';
const ParkingEolaScene = (() => {
  const eastBoard={x:1200,z:280,w:960,d:1380};
  const bounds={x:1334,z:593,w:535,d:414,h:38};
  const overview={x:610,z:255,w:2060,d:1350,h:145};
  const {inside,edgeDistance,dockWalk,berths,bridge}=ParkingEola;
  const mix=(a,b,t)=>a+(b-a)*t;
  const clamp=t=>Math.max(0,Math.min(1,t));
  const TAU=Math.PI*2;

  function build(THREE,makeBatch,batch,glowMesh,setSpill,data) {
    const group=new THREE.Group(), roads=makeBatch(), city=makeBatch(), park=makeBatch(), bulbs=batch(THREE);
    const model=ParkingEola.create(data);
    group.name='Lake Eola · Downtown east wing';
    const point=([x,z],y)=>[x,y,z];
    const fill=(art,points,y,c)=>ParkingLandscape.fill(THREE,art,points,y,c);
    const oriented=p=>ParkingMapLayout.signedArea(p)<0?p:p.slice().reverse();
    function strip(art,a,b,w,y,c) {
      const dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz);
      if(len<.001) return;
      const nx=-dz*w/2/len,nz=dx*w/2/len;
      const at=([x,z],s)=>[x+nx*s,y,z+nz*s];
      art.quad(at(a,-1),at(a,1),at(b,1),at(b,-1),c);
    }
    function prism(art,polygon,start,end,roof,walls) {
      const ring=oriented(polygon);
      fill(art,ring,end,roof);
      ring.forEach((a,i)=>{
        const b=ring[(i+1)%ring.length];
        art.quad(point(a,start),point(b,start),point(b,end),point(a,end),walls[i%walls.length]);
      });
    }
    const ring=(x,z,r,count=20)=>Array.from({length:count},(_,i)=>[x+Math.cos(i*TAU/count)*r,z+Math.sin(i*TAU/count)*r]);
    // City blocks keep the mapped footprint and heights where supplied by OSM.
    for(const [i,[poly,h,parking]] of data.buildings.entries()) {
      if(poly.some(p=>inside(data.lake,p))) continue;
      const glass=!parking&&h>=36;
      const palettes=glass?[0x547277,0x768f8d,0x526978,0x677d7c]:[0x9d8d76,0x847e71,0x8a938b,0x99816f];
      const walls=palettes.map((_,j)=>palettes[(i+j)%palettes.length]);
      prism(city,poly,.09,h,glass?[0x8d9e9a,0x8d958b,0xa49a85][i%3]:[0xa3927a,0x9eaba0,0x7b847d][i%3],walls);
      if(h<14) continue;
      const plan=oriented(poly);
      plan.forEach((a,j)=>{
        const b=plan[(j+1)%plan.length], dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);
        if(length<7) return;
        const yaw=-Math.atan2(dz,dx), nx=-dz/length,nz=dx/length, levels=Math.min(21,Math.floor(h/4));
        for(let level=1;level<=levels;level++) {
          const y=1+(h-4)*level/(levels+1);
          if(glass) city.box((a[0]+b[0])/2+nx*.06,y,(a[1]+b[1])/2+nz*.06,length*.93,1.9,.18,level%3===1?0x344f64:0x456272,yaw);
          for(let k=0,count=Math.min(10,Math.floor(length/6));k<count;k++) {
            const t=(k+.5)/count, x=mix(a[0],b[0],t),z=mix(a[1],b[1],t);
            if(!glass&&level%2===1) city.box(x+nx*.07,y,z+nz*.07,3,1.15,.22,0x475d59,yaw);
            if((i*13+j*23+level*17+k*7)%11<3) bulbs.box(x+nx*.20,y+.2,z+nz*.20,2.8,1.2,.16,level%4===0?0xa9c5cf:0xe5bb79,yaw);
          }
        }
      });
    }
    for(const [a,b,w] of data.roads) {
      strip(roads,a,b,w+4,.057,0x687671);
      strip(roads,a,b,w,.071,w<5?0x46524f:0x3c4950);
      const n=Math.hypot(b[0]-a[0],b[1]-a[1]);
      if(w>=6.7) for(let s=5;s<n-5;s+=15) {
        const pos=d=>[mix(a[0],b[0],d/n),mix(a[1],b[1],d/n)];
        strip(roads,pos(s-2.4),pos(s+2.4),.21,.079,w>=8?0xc0a77c:0xa3b2a8);
      }
    }
    for(const p of data.grounds) fill(park,p,.033,0x50784f);
    fill(park,data.park,.041,0x588554);
    fill(park,data.pond,.092,0x317886);
    fill(park,data.lake,.09,0x2b7186);
    fill(park,data.island,.11,0x52794e);
    const shore=oriented(data.lake);
    function outlineOffset(points,r) {
      return points.map(([x,z],i)=>{
        const a=points[(i+points.length-1)%points.length], b=points[(i+1)%points.length];
        const dx=b[0]-a[0], dz=b[1]-a[1], len=Math.hypot(dx,dz)||1;
        return [x-dz*r/len,z+dx*r/len];
      });
    }
    const trail=outlineOffset(shore,6.8);
    const shallows=outlineOffset(shore,-6.5);
    for(const [i,a] of shore.entries()) {
      const next=(i+1)%shore.length;
      if(inside(data.lake,shallows[i])&&inside(data.lake,shallows[next])) {
        park.quad(point(a,.107),point(shore[next],.107),point(shallows[next],.107),point(shallows[i],.107),0x357e89);
      }
      strip(park,a,shore[next],2.1,.116,0x92a599);
      strip(park,trail[i],trail[next],3.9,.114,0xc4b797);
    }
    const ripples=makeBatch();
    for(let i=0;i<240;i++) {
      const x=1115+(i*127.31)%448,z=425+(i*87.49)%325;
      if(!inside(data.lake,[x,z])||inside(data.island,[x,z])||edgeDistance(data.lake,[x,z])<13) continue;
      const length=3+i%11;
      strip(ripples,[x-length/2,z],[x+length/2,z+.18],.35,.102,i%3?0x387e90:0x4a8a99);
    }
    const waterDetail=ripples.mesh(); waterDetail.name='Lake Eola water highlights';
    group.add(waterDetail);
    const lakeside=[];
    for(const [i,[x,z]] of outlineOffset(shore,14).entries()) {
      if(i%2||!inside(data.park,[x,z])||inside(data.lake,[x,z])||inside(data.amphitheater,[x,z])) continue;
      const scale=.76+i%5*.10;
      park.box(x,.04,z,1.2,7*scale,1.2,0x6b6748);
      park.box(x,4.1*scale,z,8.4*scale,4.2*scale,7.5*scale,i%3?0x588c56:0x456d50,.1+i*.63);
      park.box(x-.7,7.5*scale,z+.4,5.2*scale,2.7*scale,4.7*scale,0x74a567,.17);
    }
    for(const [i,[x,z]] of trail.entries()) {
      if(i%4||!inside(data.park,[x,z])||inside(data.lake,[x,z])) continue;
      park.box(x,.13,z,.48,5.5,.48,0x6e8176);
      bulbs.box(x,5.45,z,.95,.37,.95,0xffda9c);
      lakeside.push([x,.19,z,5.6,5.6]);
    }
    for(let i=1;i<bridge.length;i++) strip(park,bridge[i-1],bridge[i],4.55,.32,0xbda783);
    prism(park,data.pier,.12,.58,0xb49d79,[0x776954]);
    // West-side rental dock and the amphitheater's rainbow stage shell.
    const dockZ=dockWalk[1][0][1];
    for(const [a,b,w] of dockWalk) strip(park,a,b,w,.81,0xa58a62);
    for(const {x,side} of berths) {
      park.box(x,.13,dockZ+side*5.4,3.2,.68,6.2,0xb49d79);
      park.box(x,.13,dockZ+side*8,.55,1.32,.55,0x766956);
    }
    fill(park,data.amphitheater,.16,0xb6a18a);
    const amph=new THREE.Group(), shell=makeBatch();
    amph.position.set(1119,0,603); amph.rotation.y=-.91;
    const stage=shell.box;
    stage(0,.18,0,24,1.15,16.8,0x8c7d76);
    stage(0,1.1,-6,20,7.6,1.8,0x5a7b81);
    for(const [i,c] of [0xc56864,0xcf965c,0xd9ba70,0x83a268,0x6692a8].entries())
      stage(0,7.6+i*1.2,-4.7,24-i*3,1.22,6-i*.55,c);
    for(let row=0;row<6;row++) stage(0,.25+row*.29,11+row*2.4,22+row*2,.55,1.55,0x9a8f85);
    amph.add(shell.mesh()); amph.name='Walt Disney Amphitheater'; group.add(amph);
    const pagoda=park.box;
    pagoda(1562,.13,490,8,3,7,0xa6a18a);
    for(let i=0;i<3;i++) pagoda(1562,3.1+i*1.3,490,11-i*2.3,1.35,10-i*2.4,0x4e756e,.22);
    prism(park,ring(1169,705,3.2,8),.14,3.75,0x986d59,[0xb39470]);
    park.box(1169,3.75,705,6.1,1.3,5.9,0x8b6c59,.2);

    const [fx,fz]=data.fountain, fountain=new THREE.Group(), base=makeBatch();
    fountain.name='Linton E. Allen Centennial Fountain';
    prism(base,ring(fx,fz,10.7),.08,.62,0x779c92,[0x5e8079]);
    prism(base,ring(fx,fz,9.3),.60,1.22,0x4f8a81,[0x427b74]);
    for(let i=0;i<6;i++) {
      const r=8.3-i*.96;
      prism(base,ring(fx,fz,r,20),1.2+i*.82,2.02+i*.82,[0x5c9f8e,0x66a596][i%2],[0x528e85,0x467f80]);
    }
    prism(base,ring(fx,fz,2.2,12),6.1,6.8,0x9fba9d,[0x729a88]);
    const spray=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial(),89);
    spray.frustumCulled=false; spray.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    fountain.add(base.mesh(),spray);group.add(fountain);
    const pencil=new THREE.Object3D(), color=new THREE.Color();
    const fountainPool=glowMesh('Fountain light on water',[[fx,.132,fz,25,25]],0x53bcdc);
    const promenadePool=glowMesh('Lake Eola promenade light',lakeside,0xffcd84);
    group.add(fountainPool,promenadePool);
    const night=bulbs.mesh();night.material.transparent=true;night.material.depthWrite=false;
    group.add(roads.mesh(),city.mesh(),park.mesh(),night);

    const boats=new THREE.Group();boats.name='Lake Eola swan boats';group.add(boats);
    function boat(i) {
      const shape=makeBatch(), {box}=shape, g=new THREE.Group();
      const hull=[[-2.05,-2.4],[1.95,-2.4],[2.30,-1.75],[2.24,.9],[1.65,2.85],[.72,3.45],[-.72,3.45],[-1.65,2.85],[-2.24,.9],[-2.30,-1.75]];
      prism(shape,hull,.18,1.03,0xc9d2ca,[0xe0e2d2,0xbdcfc8,0xe3e5d5]);
      box(0,.98,-.68,3.12,.27,2.45,0x40595a);
      for(const side of [-1,1]) {
        box(side*1.66,.93,-.1,.88,1.03,4.6,0xe1e7de,side*.10);
        box(side*1.53,1.8,-.43,1.06,.65,3.7,0xf8f0db,side*.08);
        box(side*1.66,2.36,-1.35,.73,.40,2.14,0xe9e9dd);
        const outfit=[0xa96252,0x689c9e,0xd1aa62,0x875d76][(i+(side===1?2:0))%4];
        box(side*.64,1.20,-.93,.83,.97,.64,outfit);
        box(side*.64,2.17,-.82,.61,.58,.61,i%2?0xba8967:0x895e44);
      }
      box(0,.92,2.26,1.37,1.5,1.15,0xdfe6db);
      box(0,2.07,2.55,.95,1.66,.94,0xf0ede3);
      box(0,3.36,2.80,.81,1.14,.83,0xfff6e3);
      box(0,4.20,3.04,1.07,.73,1.24,0xfaf0dc);
      box(0,4.31,3.83,.57,.27,.61,0xe8a54e);
      for(const s of [-1,1]) box(s*.52,4.56,3.40,.08,.21,.25,0x282f38);
      const foam=batch(THREE);
      for(const s of [-1,1]) {
        strip(foam,[s*.9,-2.35],[s*3.9,-8],.26,.027,0x9bcfd0);
        strip(foam,[s*1.9,-4.5],[s*4.9,-8.75],.11,.026,0x76aeb6);
      }
      const wake=foam.mesh();wake.material.transparent=true;wake.material.opacity=.52;wake.material.depthWrite=false;
      const hullMesh=shape.mesh();hullMesh.scale.setScalar(1.16);g.add(hullMesh,wake);boats.add(g);
      return {g,wake,hullMesh};
    }
    const fleet=Array.from({length:10},(_,i)=>boat(i));
    const state={boats:[]};
    function update(clock,glow) {
      state.boats=model.at(clock);
      for(const [i,{g,wake,hullMesh}] of fleet.entries()) {
        const p=state.boats[i]; g.visible=Boolean(p);
        if(!p) continue;
        g.position.set(p.x,.103,p.z);g.rotation.y=p.yaw;
        wake.visible=p.moving;
        const wakeSize=Math.min(1,p.speed/14);
        wake.scale.z=wakeSize;
        wake.material.opacity=.52*wakeSize;
        hullMesh.position.y=.05+Math.sin(clock/132+i*3)*.09;
        hullMesh.rotation.z=Math.sin(clock/185+i)*.036;
      }
      night.visible=glow>.02;night.material.opacity=glow;
      setSpill(promenadePool,glow*.34);setSpill(fountainPool,glow*.43);
      const t=Number.isFinite(clock)?clock:0;
      color.setRGB(mix(.51,.32,glow),mix(.80,.77,glow),mix(.87,1,glow));
      let count=0;
      for(let arm=0;arm<22;arm++) for(let j=0;j<4;j++) {
        const angle=arm*TAU/22, phase=(t/700+j*.25+(arm%4)*.05)%1;
        const distance=2.8+phase*11.7;
        pencil.position.set(fx+Math.cos(angle)*distance,2.3+Math.sin(phase*Math.PI)*(9.2+Math.sin(t/890)*2),fz+Math.sin(angle)*distance);
        pencil.scale.set(.68+.39*(1-phase),1.12,.71);pencil.updateMatrix();
        spray.setMatrixAt(count,pencil.matrix);spray.setColorAt(count++,color);
      }
      pencil.position.set(fx,9.9+Math.sin(t/780)*1.2,fz);pencil.scale.set(1.15,6.9,1.15);pencil.updateMatrix();
      spray.setMatrixAt(count,pencil.matrix);spray.setColorAt(count++,color);
      spray.count=count;spray.instanceMatrix.needsUpdate=true;spray.instanceColor.needsUpdate=true;
    }
    return {group,bounds,model,state,update};
  }
  return {build,eastBoard,overview};
})();
