const {test} = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('./vendor/three.min.js');
const traffic = require('./traffic.js');
const {layoutCampus, polygonOverlapArea, signedArea} = require('./map-layout.js');

global.window = {};
require('./campus-detail.js');
require('./campus.js');
const {main} = window.UCFCampus;
const {campus, corridors} = layoutCampus(main, traffic, Math.max(...main.size) / 96);
const plan = campus.landmarks.arena;

// Exercise the same ground-anchored box/quad API as the scene, with real Three geometry.
function makeBatch() {
  const vertices = [];
  function quad(a,b,c,d) { vertices.push(...a,...b,...c,...a,...c,...d); }
  function box(x,y,z,w,h,d,_color,yaw=0) {
    const corners = new THREE.BoxGeometry(w,h,d).getAttribute('position');
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (let i=0;i<corners.count;i++) {
      const a = corners.getX(i), b = corners.getZ(i);
      vertices.push(x+c*a+s*b, y+h/2+corners.getY(i), z-s*a+c*b);
    }
  }
  function polygon(points,y) {
    for (let i=1;i<points.length-1;i++) for (const p of [points[0],points[i],points[i+1]]) vertices.push(p[0],y,p[1]);
  }
  return {quad,box,polygon,mesh() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices,3));
    return new THREE.Mesh(geometry,new THREE.MeshBasicMaterial());
  }};
}

const dist = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
function edgeDistance([x,z],a,b) {
  const dx=b[0]-a[0], dz=b[1]-a[1];
  const t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz || 1)));
  return Math.hypot(x-a[0]-t*dx,z-a[1]-t*dz);
}
function distanceToEdges(p,poly) {
  return Math.min(...poly.map((a,i)=>edgeDistance(p,a,poly[(i+1)%poly.length])));
}
function inside([x,z],poly) {
  return poly.reduce((hit,[a,b],i) => {
    const [c,d]=poly[(i+1)%poly.length];
    return (b>z)!==(d>z) && x<(c-a)*(z-b)/(d-b)+a ? !hit : hit;
  },false);
}

function build() {
  return require('./basketball-arena.js').build(THREE, makeBatch, plan, corridors);
}

test('the arena roof, walls and interior fit the actual concave footprint', () => {
  const {group,bounds,roof,shell,interior} = build();
  assert.equal(plan.polygon,main.detail.footprints.arena);
  assert.ok(Math.abs(signedArea(plan.polygon)) > 17000);
  assert.ok(corridors.every(c=>polygonOverlapArea(plan.polygon,c.area)<.03));
  assert.ok(roof.visible && shell.visible && !interior.visible);
  assert.ok(inside([bounds.x,bounds.z],plan.polygon));
  assert.ok(bounds.w > 150 && bounds.d > 200 && bounds.h >= plan.height);
  group.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  for (const layer of [roof,shell,interior]) {
    let count = 0;
    layer.traverse(m=>{
      if (!m.isMesh || m.isInstancedMesh) return;
      const p=m.geometry.getAttribute('position');
      for(let i=0;i<p.count;i++) {
        v.fromBufferAttribute(p,i).applyMatrix4(m.matrixWorld);
        const point = [v.x,v.z];
        assert.ok(inside(point,plan.polygon) || distanceToEdges(point,plan.polygon)<.002, `${m.name}: ${point}`);
        count++;
      }
    });
    assert.ok(count > 10);
  }
});

const timing = {arrival:1000,kickoff:4900,halftime:[8030,8910],end:11900,clear:14600};
const daylight = {light:1,glow:0,period:'Day'};
function event(mode,clock,options={}) {
  return {mode,game:{sport:'womens-basketball'},crowd:.7,phase:(clock-timing.kickoff)/3600,
    timing,...options};
}

test('the roof follows the game window from arrivals through exits, including after seeking', () => {
  const {gameAt,gameWindow}=require('./stadium.js');
  const {roof,shell,interior,update}=build();
  for (const sport of ['mens-basketball','womens-basketball']) {
    const game={sport,kickoff:4900,halftime:[8030,8910],final:11900,completed:true};
    const {arrival,kickoff,halftime,end,clear}=gameWindow(game);
    for (const [clock,mode,open] of [[arrival-1,'quiet',false],[arrival,'pregame',true],
      [kickoff,'play',true],[halftime[0],'halftime',true],[end,'postgame',true],[clear-1,'postgame',true],
      [clear,'quiet',false],[end+300,'postgame',true],[arrival-1,'quiet',false]]) {
      const state=gameAt([game],clock);
      assert.equal(state.mode,mode);
      update(state,clock,daylight);
      assert.equal(roof.visible,!open,`${sport} ${mode} at ${clock}: roof`);
      assert.equal(interior.visible,open,`${sport} ${mode} at ${clock}: interior`);
      assert.equal(shell.visible,true,'exterior walls stay present');
    }
  }
});

test('Knights Plaza routes reach mapped walks and pass through real doors without touching travel lanes', () => {
  const {routes,front,outward} = build();
  assert.ok(front[0]<320 && front[1]>-477 && outward[1]>.85 && outward[0]<0);
  assert.ok(routes.length>=6);
  const {sampleRoute}=require('./basketball-arena.js');
  for (const route of routes) {
    const first=sampleRoute(route,0), last=sampleRoute(route,1);
    assert.ok(route.length>=22 && route.length<110);
    assert.ok(main.detail.paths.some(([,p])=>p.slice(1).some((b,i)=>edgeDistance([first.x,first.z],p[i],b)<.1)));
    assert.ok(inside([last.x,last.z],plan.polygon));
    assert.ok(dist([last.x,last.z],front)<10);
    for(let i=0;i<=128;i++) {
      const a=sampleRoute(route,i/128), b=sampleRoute(route,1-i/128,true), p=[a.x,a.z];
      assert.ok(dist(p,[b.x,b.z])<1e-8);
      assert.ok(Math.cos(a.yaw-b.yaw)<-.9999);
      assert.ok(corridors.every(c=>!inside(p,c.area) && distanceToEdges(p,c.area)>.85),`${p}: roadway`);
      const onPlaza=main.detail.plazas.some(poly=>inside(p,poly) || distanceToEdges(p,poly)<.85);
      assert.ok(onPlaza || inside(p,plan.polygon),`${p}: not on the plaza or in the lobby`);
    }
  }
});

test('only pregame and postgame draw spectators walking, in opposite directions and with deterministic poses', () => {
  const {update,walkers} = build();
  const take = (mode,clock) => {
    update(event(mode,clock),clock,daylight);
    assert.equal(walkers.body.count,walkers.poses.length);
    return walkers.poses.map(p=>({...p}));
  };
  const entering=take('pregame',3300), leaving=take('postgame',13100);
  assert.ok(entering.length>8 && leaving.length>8);
  assert.ok(entering.every(p=>!p.leaving) && leaving.every(p=>p.leaving));
  assert.deepEqual(take('pregame',timing.arrival),[]);
  assert.deepEqual(take('pregame',timing.kickoff),[]);
  assert.deepEqual(take('play',7300),[]);
  assert.deepEqual(take('halftime',8300),[]);
  assert.deepEqual(take('postgame',timing.clear),[]);
  assert.deepEqual(take('quiet',19000),[]);
  assert.deepEqual(take('pregame',3300),entering);
  const after=take('pregame',3310);
  assert.ok(entering.some(p=>after.some(q=>q.id===p.id && dist([p.x,p.z],[q.x,q.z])>.1)));
});

test('both teams play 5-on-5 within the court, including dribbles and an arcing shot', () => {
  const {update,athletes,court}=build();
  const frames=[];
  for (let i=0;i<=160;i++) {
    const clock=timing.kickoff+i*17;
    update(event('play',clock),clock,daylight);
    assert.equal(athletes.body.count,10);
    assert.ok(athletes.ball.visible);
    assert.ok(athletes.poses.every(p=>Math.abs(p.x)<court.x && Math.abs(p.z)<court.z));
    const {x,y,z}=athletes.ball.position;
    assert.ok(Math.abs(x)<court.x && Math.abs(z)<court.z && y>=court.y);
    frames.push([x,y,z]);
  }
  assert.ok(frames.some(([,y])=>y>6.5) && frames.some(([,y])=>y<1.2));
  assert.ok(Math.max(...frames.map(p=>p[2]))>13 && Math.min(...frames.map(p=>p[2]))<-13);
  for(const [mode,clock,warmup,count] of [['quiet',0,false,0],['pregame',2500,false,0],['pregame',4500,true,10],
    ['halftime',8200,false,0],['postgame',13000,false,0],['play',4900,false,10]]) {
    const state=event(mode,clock,{warmup,game:{sport:'mens-basketball'}});
    update(state,clock,daylight);
    assert.equal(athletes.body.count,count,mode);
    assert.equal(athletes.ball.visible,count>0,mode);
  }
  assert.deepEqual(athletes.ball.position.toArray(),frames[0]);
});

test('players remain distinct and change possessions without teleporting', () => {
  const {playAt}=require('./basketball-arena.js');
  const tracks = Array.from({length:1201},(_,i)=>playAt(i/2220).players);
  for (let i=0;i<tracks.length;i++) {
    const players=tracks[i];
    for (const [j,p] of players.entries()) {
      assert.ok(players.slice(j+1).every(q=>dist([p.x,p.z],[q.x,q.z])>=1),`overlapping players at frame ${i}`);
      const q=tracks[i-1]?.[j];
      if (q) assert.ok(dist([p.x,p.z],[q.x,q.z])<.48,`discontinuous play at frame ${i}`);
    }
  }
});

test('seated spectators fill and clear with the event, while keeping previously populated seats fixed', () => {
  const {update,seated}=build();
  const matrix=new THREE.Matrix4();
  const take=(mode,clock,crowd)=>{
    update(event(mode,clock,{crowd}),clock,daylight);
    return Array.from({length:seated.count},(_,i)=>{seated.getMatrixAt(i,matrix); return matrix.toArray();});
  };
  const early=take('pregame',3400,.18), full=take('play',5400,.88);
  assert.ok(early.length>40 && full.length>early.length*3);
  assert.ok(new Set(full.map(m=>m[13])).size>6);
  assert.deepEqual(full.slice(0,early.length),early);
  assert.deepEqual(take('postgame',13000,.18),early);
  assert.equal(take('quiet',16000,.8).length,0);
});

test('scoreboard shows supplied phase and scores without inventing points, and rewinds cleanly', () => {
  const {update,scoreboard}=build();
  const sport='mens-basketball';
  const score={away:'KU',total:[38,35],label:'HALFTIME',estimated:true};
  update(event('pregame',4000,{game:{sport},score}),4000,daylight);
  assert.equal(scoreboard.view.total,null);
  const pre=scoreboard.screen.material.map.image.data.slice();
  update(event('halftime',8300,{game:{sport},score}),8300,daylight);
  assert.deepEqual(scoreboard.view,{sport,away:'KU',total:[38,35],label:'HALFTIME',estimated:true});
  const atHalf=scoreboard.screen.material.map.image.data.slice();
  assert.notDeepEqual(atHalf,pre);
  update(event('postgame',12000,{game:{sport},score:{...score,total:[81,76],label:'FINAL'}}),12000,daylight);
  assert.notDeepEqual(scoreboard.screen.material.map.image.data,atHalf);
  update(event('halftime',8300,{game:{sport},score}),8300,daylight);
  assert.deepEqual(scoreboard.screen.material.map.image.data,atHalf);
  update(event('play',5000,{game:{sport:'womens-basketball'}}),5000,daylight);
  assert.equal(scoreboard.view.sport,'womens-basketball');
  assert.equal(scoreboard.view.total,null);
});

test('the arena stays built at night while court and lobby illumination track activity', () => {
  const {update,roof,hardwood,lights}=build();
  const night={light:0,glow:1,period:'Night'};
  update({mode:'quiet'},0,night);
  const quiet=hardwood.material.color.r;
  assert.ok(roof.visible && !lights.fixtures.visible && lights.lobby.material.color.r<.45);
  update(event('play',7300),7300,night);
  assert.ok(hardwood.material.color.r>quiet+.45);
  assert.ok(lights.fixtures.visible && lights.lobby.material.color.r>.65);
  const lit=lights.lobby.material.color.r;
  update(event('play',7300),7300,daylight);
  assert.ok(lights.fixtures.visible && lights.lobby.material.color.r<lit);
  update({mode:'quiet'},16000,night);
  assert.equal(hardwood.material.color.r,quiet);
});

test('arena fireworks launch above the roofline while fans exit after a win', () => {
  const {group,fireworks,roof,update} = build();
  const {gameAt} = require('./stadium.js');
  const game = {sport:'womens-basketball', scheduled:4900, final:11900, completed:true, result:'win'};
  const sample = (clock, g=game) => update(gameAt([g],clock),clock,daylight);
  sample(game.final - 1);
  assert.equal(fireworks.visible,false);
  sample(game.final + 60);
  assert.equal(fireworks.parent,group);
  assert.ok(!roof.visible && fireworks.visible && fireworks.count > 0);
  fireworks.updateWorldMatrix(true,false);
  const m = new THREE.Matrix4();
  for (let i=0;i<fireworks.count;i++) {
    fireworks.getMatrixAt(i,m);
    const spark = new THREE.Vector3().setFromMatrixPosition(m).applyMatrix4(fireworks.matrixWorld);
    assert.ok(spark.y > plan.height);
  }
  sample(game.final + 60,{...game,result:'loss'});
  assert.equal(fireworks.visible,false);
});
