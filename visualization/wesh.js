/* Accident-driven Chopper 2, with a replayable flight out of Downtown. */
'use strict';
const ParkingWesh = (() => {
  const TAU = Math.PI * 2;
  const DEPARTURE_LOOKBACK = 20 * 60;

  function orbit(clock, event, point) {
    const age = clock - event.start;
    const angle = (event.road === '408-East' ? .7 : 2.2) + TAU * age / 780;
    const dx = -68 * Math.sin(angle), dz = 54 * Math.cos(angle);
    return {x:point.x + 68 * Math.cos(angle),z:point.z + 54 * Math.sin(angle),
      y:point.y + 50 + 2 * Math.sin(2 * angle),yaw:Math.atan2(dx,dz),bank:.17};
  }

  function orbitPose(clock,event,point) {
    return event && point && clock>=event.start && clock<event.clear ? orbit(clock,event,point) : null;
  }

  function flightPose(clock,event,point,board) {
    const circling=orbitPose(clock,event,point);
    if(circling)return circling;
    if(!event || !point || !Number.isFinite(clock) || clock<event.clear || clock>=event.clear+DEPARTURE_LOOKBACK) return null;
    const p=orbit(event.clear,event,point), start=[p.x,p.z];
    // Use the incident seed rather than render time so rewinding preserves the route.
    const hash=Math.imul(event.start ^ (event.start>>>16),0x9e3779b1)>>>0;
    const f=((hash>>>8)&255)/255, side=hash%3;
    const heading=side===0?[-1,0]:side===1?[1,0]:[0,1];
    const end=side===2 ? [board.x+board.w*(f-.5)*.83,board.z+board.d/2+58] :
      [board.x+heading[0]*(board.w/2+58),board.z+board.d/2-45-155*f];
    const distance=Math.hypot(end[0]-p.x,end[1]-p.z);
    const duration=Math.min(DEPARTURE_LOOKBACK-1,875+distance*.33);
    const t=(clock-event.clear)/duration;
    if(t>=1)return null;
    const lead=Math.min(70,distance*.34), tail=Math.min(130,distance*.43);
    const a=[p.x+Math.sin(p.yaw)*lead,p.z+Math.cos(p.yaw)*lead];
    const b=end.map((v,i)=>v-heading[i]*tail);
    const u=1-t;
    const position=start.map((v,i)=>u**3*v+3*u*u*t*a[i]+3*u*t*t*b[i]+t**3*end[i]);
    const tangent=start.map((v,i)=>u*u*(a[i]-v)+2*u*t*(b[i]-a[i])+t*t*(end[i]-b[i]));
    return {x:position[0],z:position[1],y:p.y+24*t*t,yaw:Math.atan2(...tangent),bank:p.bank*u,departing:true};
  }

  function placard(THREE, lines, width, height, background, ink) {
    const canvas = document.createElement('canvas');
    canvas.width=256; canvas.height=64;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle=background; ctx.fillRect(0,0,256,64);
    ctx.fillStyle=ink; ctx.textAlign='center'; ctx.textBaseline='middle';
    lines.forEach((line,i)=>{
      ctx.font=`bold ${lines.length===1?52:i===0?27:19}px sans-serif`;
      ctx.fillText(line,128,lines.length===1?33:20+28*i,246);
    });
    const map=new THREE.CanvasTexture(canvas);
    map.minFilter=THREE.NearestFilter; map.magFilter=THREE.NearestFilter;
    return new THREE.Mesh(new THREE.PlaneGeometry(width,height),new THREE.MeshBasicMaterial({map}));
  }

  function buildChopper(THREE, makeBatch, unlit) {
    const group=new THREE.Group(), body=new THREE.Group(), rotor=new THREE.Group();
    const art=makeBatch(), blades=unlit(), lamp=unlit();
    group.name='WESH Chopper 2 · simulated'; rotor.name='Chopper 2 main rotor';
    group.visible=false;
    const blue=0x296cc9, navy=0x144276, glass=0x243748, white=0xe6eef2;
    art.box(0,-1.3,1,3.35,2.45,5.6,blue);
    art.box(0,-1.04,3.82,2.7,1.45,1.43,blue);
    art.box(0,.35,3.65,2.5,.83,1.53,glass);
    art.box(0,1.15,.25,2.35,.9,2.9,navy);
    art.box(0,1.9,.28,.35,.7,.35,0x9ba5a8);
    art.box(0,.43,-3.9,.83,.82,5.8,blue);
    art.box(0,.72,-6.5,.37,1.95,1.15,navy);
    art.box(0,.95,-5.7,3.15,.21,.75,blue);
    art.box(-.56,1.58,-6.58,.2,.26,1.6,glass);
    art.box(-.56,1.03,-6.58,.2,1.35,.22,glass);
    art.box(0,-1.86,3.9,.9,.75,.93,glass);
    for(const side of [-1,1]) {
      art.box(side*1.68,.17,2.22,.05,.72,2.48,glass);
      art.box(side*1.68,-.72,.4,.07,.20,4.17,white);
      art.box(side*1.42,-2.11,1.1,.23,.94,.25,white);
      art.box(side*1.42,-2.11,-1.18,.23,.94,.25,white);
      art.box(side*1.48,-2.16,.6,.28,.23,5,glass);
      const logo=placard(THREE,['WESH 2'],2.75,.69,'#2161af','#ffffff');
      logo.position.set(side*1.73,-.24,-.12); logo.rotation.y=side*Math.PI/2;
      body.add(logo);
    }
    blades.box(0,0,0,14.4,.19,.58,0x2a353d);
    for(const s of [-1,1]) blades.box(s*6.7,.19,0,.85,.052,.58,white);
    lamp.box(0,1.98,-.91,.36,.22,.36,0xff5439);
    rotor.position.set(0,2.55,.28); rotor.add(blades.mesh());
    const beacon=lamp.mesh();
    body.add(art.mesh(),rotor,beacon); group.add(body); group.scale.setScalar(1.45);
    function update(clock,event,point,board) {
      const p=flightPose(clock,event,point,board);
      group.visible=Boolean(p);
      if(p) {
        group.position.set(p.x,p.y,p.z);
        group.rotation.y=p.yaw; body.rotation.z=p.bank;
      }
      return p;
    }
    function flash(now) {
      if(!group.visible) return false;
      const tick=Math.floor(now/45), angle=(tick%7)*Math.PI/7, on=now%1050<150;
      if(rotor.rotation.y===angle && beacon.visible===on) return false;
      rotor.rotation.y=angle; beacon.visible=on;
      return true;
    }
    return {group,update,flash};
  }
  return {DEPARTURE_LOOKBACK,orbitPose,flightPose,buildChopper};
})();
if(typeof module!=='undefined') module.exports=ParkingWesh;
