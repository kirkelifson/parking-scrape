const {test} = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('./vendor/three.min.js');
const traffic = require('./traffic.js');
const {layoutCampus, polygonOverlapArea} = require('./map-layout.js');

global.window = {};
require('./campus-detail.js');
require('./campus.js');
const {main} = window.UCFCampus;
const polygon = main.detail.fields.find(([kind]) => kind === 'baseball')[1];
const {campus, corridors} = layoutCampus(main, traffic, Math.max(...main.size) / 96);

// Real Three geometries with the scene batch's ground-anchored box and quad contract.
function batch() {
  const p = [];
  function quad(a,b,c,d) { p.push(...a,...b,...c,...a,...c,...d); }
  function box(x,y,z,w,h,d,_color,yaw = 0) {
    const g = new THREE.BoxGeometry(w,h,d);
    g.rotateY(yaw).translate(x,y+h/2,z);
    const v = g.toNonIndexed().getAttribute('position');
    p.push(...v.array);
  }
  return {quad,box,mesh() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p,3));
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial());
  }};
}

function build(ring = polygon) {
  return require('./baseball-park.js').build(THREE, batch(), ring);
}
function hitAt(group,[x,z]) {
  // Three's raycaster also intersects hidden meshes; sample the visible surface.
  return new THREE.Raycaster(new THREE.Vector3(x,4,z),new THREE.Vector3(0,-1,0))
    .intersectObject(group,true).find(({object})=>{
      for(let node=object;node;node=node.parent) if(!node.visible) return false;
      return true;
    });
}

test('the real diamond is on the southwest corner and faces northeast', () => {
  const {group} = build();
  assert.equal(window.ParkingBaseballPark.build, require('./baseball-park.js').build);
  group.updateMatrixWorld(true);
  // Independent aerial-derived sample near home plate and regulation base geometry.
  for (const p of [[464,-769],[490.9,-763.8],[469.2,-795.9],[496.1,-790.7]]) {
    assert.match(hitAt(group,p).object.name, /base markers/);
  }
  const mound = hitAt(group,[479.2,-779.2]);
  assert.match(mound.object.name, /pitching mound/);
  assert.ok(mound.point.y > .24);
  assert.match(hitAt(group,[532,-812]).object.name, /mown grass/);
});

test('both foul lines reach the same mapped fence positions as their poles', () => {
  const {group}=build();
  const shell=group.getObjectByName('John Euliano Park · stands, fences and lighting');
  const attr=shell.geometry.getAttribute('position');
  const groups=[new Map(),new Map()];
  for(let i=0;i<attr.count;i++) if(Math.abs(attr.getY(i)-10.68)<.001) {
    const p=[attr.getX(i),attr.getZ(i)];
    groups[p[1]<-800?0:1].set(p.join(),p);
  }
  for(const groupPoints of groups) {
    const points=[...groupPoints.values()];
    assert.equal(points.length,4);
    const avg=points.reduce(([x,z],[a,b])=>[x+a/points.length,z+b/points.length],[0,0]);
    const fromHome=[avg[0]-464,avg[1]+769], len=Math.hypot(...fromHome);
    assert.ok(len>94 && len<100);
    const p=[avg[0]-.55*fromHome[0]/len,avg[1]-.55*fromHome[1]/len];
    group.updateMatrixWorld(true);
    assert.match(hitAt(group,p).object.name,/foul chalk/);
  }
});

test('all vertices stay on the board and no structure crosses a mapped traffic corridor or building', () => {
  const {group,bounds} = build();
  group.updateMatrixWorld(true);
  const aabb = new THREE.Box3().setFromObject(group);
  assert.ok(aabb.min.x < 440 && aabb.max.x > 572, 'grandstand and scoreboard extend beyond the playing area');
  assert.ok(aabb.min.z < -866 && aabb.max.z > -741 && aabb.max.y > 20);
  assert.equal(bounds.x, (aabb.min.x + aabb.max.x) / 2);
  assert.equal(bounds.z, (aabb.min.z + aabb.max.z) / 2);
  assert.equal(bounds.w, aabb.max.x - aabb.min.x);
  assert.equal(bounds.d, aabb.max.z - aabb.min.z);
  assert.equal(bounds.h, aabb.max.y);
  assert.ok(bounds.targetY >= 1 && bounds.targetY <= 6);
  const barriers = [...corridors.map(c=>c.area),...campus.contextBuildings.map(b=>b.polygon)]
    .map(p=>({p,xmin:Math.min(...p.map(v=>v[0])),xmax:Math.max(...p.map(v=>v[0])),zmin:Math.min(...p.map(v=>v[1])),zmax:Math.max(...p.map(v=>v[1]))}));
  group.traverse(m=>{
    if (!m.isMesh) return;
    const pos = m.geometry.getAttribute('position'), index = m.geometry.getIndex();
    const point = i => new THREE.Vector3().fromBufferAttribute(pos,index?.getX(i) ?? i).applyMatrix4(m.matrixWorld);
    for(let i=0;i<(index?.count ?? pos.count);i+=3) {
      const v=[point(i),point(i+1),point(i+2)];
      for (const p of v) assert.ok(Math.abs(p.x)<main.size[0]/2 && Math.abs(p.z)<main.size[1]/2);
      const tri=v.map(p=>[p.x,p.z]);
      const [xmin,xmax,zmin,zmax]=[Math.min(...v.map(p=>p.x)),Math.max(...v.map(p=>p.x)),Math.min(...v.map(p=>p.z)),Math.max(...v.map(p=>p.z))];
      for (const box of barriers) if (xmax>box.xmin && xmin<box.xmax && zmax>box.zmin && zmin<box.zmax) {
        assert.ok(polygonOverlapArea(tri,box.p)<.005, `${m.name}: ${JSON.stringify(tri)}`);
      }
    }
  });
  const shuffled=build(polygon.slice().reverse());
  assert.deepEqual(shuffled.bounds,bounds);
});

test('the right-field screen faces home and redraws only when displayed replay values change', () => {
  const {group,update}=build();
  group.updateMatrixWorld(true);
  const screen=group.getObjectByName('John Euliano Park LED scoreboard');
  assert.ok(screen.position.x>571 && screen.position.z>-816 && screen.position.z<-780);
  const eye=new THREE.Vector3(464,3,-769);
  const aim=screen.getWorldPosition(new THREE.Vector3());
  const ray=new THREE.Raycaster(eye,aim.clone().sub(eye).normalize());
  assert.equal(ray.intersectObject(group,true)[0].object,screen);
  const texture=screen.material.map;
  const pixels=()=>Buffer.from(texture.image.data);
  const read=(state)=>{ update(state,1,{light:1}); return pixels(); };
  const blank=read({mode:'quiet'});
  const score={away:'Florida State',label:'INNING 5',total:[4,2],periods:[[2,0],null,[2,2]]};
  const inning=read({mode:'play',game:{},score});
  assert.notDeepEqual(inning,blank);
  const version=texture.version;
  assert.deepEqual(read({mode:'play',game:{},score:{...score}}),inning);
  assert.equal(texture.version,version);
  assert.notDeepEqual(read({mode:'play',game:{},score:{...score,total:[5,2]}}),inning);
  assert.notDeepEqual(read({mode:'play',game:{},score:{...score,periods:[[1,0],null,[3,2]]}}),inning);
  assert.notDeepEqual(read({mode:'play',game:{},score:{...score,estimated:true}}),inning);
  // Records with no verified game window can still carry a recorded final.
  assert.notDeepEqual(read({mode:'quiet',game:{},score:{...score,label:'FINAL',periods:[]}}),blank);
  assert.deepEqual(read({mode:'play',game:{},score}),inning);
  assert.deepEqual(read({mode:'quiet'}),blank);
});

test('focusing Siena’s final keeps the scoreboard lit after clear without waking the players', async () => {
  const baseball = require('./baseball.js');
  const {startReplay} = require('./replay-test-harness.cjs');
  const game = require('./baseball-games.json').seasons['2025'].find(game => game.id === '401750823');
  const clock = game.day + 16 * 3600;
  const park = build();
  const screen = park.group.getObjectByName('John Euliano Park LED scoreboard');
  const pixels = () => Buffer.from(screen.material.map.image.data);
  const logo = pixels();
  park.update({mode:'quiet', score:baseball.scoreAt(game, clock)}, clock, {light:1});
  const final = pixels();
  assert.notDeepEqual(final, logo);
  const months = [{id:'one', first:clock, last:clock}];
  let focus;
  const app = await startReplay({baseball,
    manifest:{months, garages:['A'], firstSeen:{A:clock}, days:[[game.day,1]]},
    files:{'data/one.json':[[clock,[1,10,0,0]]], 'data/baseball-games.json':{seasons:{2025:[game]}}},
    createScene: () => ({
      setCampus() {}, greekStatus() {}, reset() { focus = null; }, debug() {},
      focus(id) { focus = id; }, watchingBallpark: () => focus === 'baseball-scoreboard',
      update(_samples, time, _history, _football, _firstSeen, _wins, _basketball, elapsed, reset, state) {
        park.update(state, time, {light:1}, elapsed, reset);
      },
    }),
  });
  assert.equal(app.state().time, clock);
  assert.ok(clock > baseball.gameWindow(game).clear);
  assert.match(app.element('game-detail').textContent, /Siena.*UCF win/);
  assert.deepEqual(pixels(), logo);
  app.element('focus-scoreboard').click();
  assert.equal(focus, 'baseball-scoreboard');
  assert.equal(app.debug().baseball.mode, 'quiet');
  assert.ok(pixels().equals(final), 'the board displays the same final as the card');
  assert.equal(park.group.getObjectByName('Baseball players').visible, false);
  assert.equal(park.group.getObjectByName('UCF scoring runners').children.length, 0);
  app.element('reset').click();
  assert.deepEqual(pixels(), logo);
});

test('baseball game phases show players in position with reversible illustrative motion', () => {
  const {group,update}=build(), game={id:'test'};
  const state={mode:'play',game};
  update(state,100,{light:1},0,true);
  const lineup=group.getObjectByName('Baseball players');
  assert.ok(lineup?.visible);
  assert.equal(lineup.children.length,11);
  const pitcher=lineup.getObjectByName('Pitcher'), throwingArm=pitcher.getObjectByName('Throwing arm');
  assert.match(hitAt(group.getObjectByName('pitching mound top'),[pitcher.position.x,pitcher.position.z]).object.name,/mound/);
  const start=throwingArm.rotation.x;
  update(state,120,{light:1},.8);
  assert.notEqual(throwingArm.rotation.x,start);
  update(state,120,{light:1},0,true);
  assert.equal(throwingArm.rotation.x,start);
  update({mode:'postgame',game},200,{light:1});
  assert.equal(lineup.visible,false);
});

test('a pitch reaches home, is hit into fair territory, and draws a fielder off his mark', () => {
  const {group,update}=build(), state={mode:'play',game:{id:'test'}};
  update(state,100,{light:1},0,true);
  const ball=group.getObjectByName('Baseball');
  const fielder=group.getObjectByName('Left fielder');
  const mark=fielder.position.clone();
  update(state,110,{light:1},1.38);
  assert.ok(ball?.visible && Math.hypot(ball.position.x-464,ball.position.z+769)<2);
  update(state,120,{light:1},1.05);
  assert.ok(ball.visible && ball.position.y>3 && Math.hypot(ball.position.x-464,ball.position.z+769)>30);
  assert.ok(fielder.position.distanceTo(mark)>1);
  const still=ball.position.clone();
  update(state,120,{light:1},0);
  assert.deepEqual(ball.position,still);
});

test('one gold runner per recorded UCF run touches all bases and home, only once per inning', () => {
  const {group,update}=build(), game={id:'test'};
  let seconds=0, clock=100;
  const score=(mode,periods)=>({game,mode,score:{periods,completed:periods.filter(Boolean).length}});
  const idle=score('play',[null,null,null]);
  update(idle,clock,{light:1},0,true);
  const runners=group.getObjectByName('UCF scoring runners');
  assert.ok(runners);
  const first=score('play',[[3,1],[0,4],null]);
  const checkpoints=[[490.9,-763.8],[496.1,-790.7],[469.2,-795.9],[464,-769]];
  const visits=new Map();
  while(seconds<10) {
    seconds+=.025; clock+=1;
    update(first,clock,{light:1},.025);
    for(const runner of runners.children.filter(child=>child.visible)) {
      if(!visits.has(runner)) visits.set(runner,0);
      const next=visits.get(runner), point=checkpoints[next];
      if(point && Math.hypot(runner.position.x-point[0],runner.position.z-point[1])<1.1) visits.set(runner,next+1);
    }
  }
  assert.deepEqual([...visits.values()],[4,4,4]);
  assert.equal(runners.children.filter(runner=>runner.visible).length,0,'the same settled score never replays');
  const final=score('postgame',[[3,1],[0,4],[1,0]]);
  update(final,clock+1,{light:1},.1);
  update(final,clock+2,{light:1},2);
  assert.equal(runners.children.filter(runner=>runner.visible).length,1,'the last inning can score at the final');
  update(final,clock+2,{light:1},0,true);
  assert.equal(runners.children.filter(runner=>runner.visible).length,0,'seeking does not replay earlier runs');
});

test('the suspended opener’s day rail preserves first pitch without a game window', async () => {
  const baseball = require('./baseball.js');
  const game = require('./baseball-games.json').seasons['2023'].find(game => game.id === 'ucf-baseball-1127');
  const {startReplay} = require('./replay-test-harness.cjs');
  const clock = game.day + 18 * 3600;
  const months = [{id:'one', first:clock, last:clock}];
  const app = await startReplay({baseball,
    manifest:{months, garages:['A'], firstSeen:{A:clock}, days:[[game.day,1]]},
    files:{'data/one.json':[[clock,[1,10,0,0]]], 'data/baseball-games.json':{seasons:{2023:[game]}}},
  });
  assert.equal(app.state().time, clock);
  assert.match(app.element('day-game-caption').textContent, /First pitch 6:04 PM ET.*Suspended/);
});
