const {test} = require('node:test');
const assert = require('node:assert/strict');
const { playAt, gameAt, scoreAt, fireworksAt, build, dayGameBands, archiveGameMarkers } = require('./stadium.js');
const THREE = require('./vendor/three.min.js');
global.window = {};
require('./campus.js');

test('daily game bands show exact kickoff and finish, clip at midnight, and flag estimated or unknown timing', () => {
  const game = {day:86400,kickoff:86400+82800,final:86400+93600};
  const [night] = dayGameBands([game],86400);
  const [morning] = dayGameBands([game],172800);
  assert.deepEqual([night.left,night.right,night.kickoff,night.estimated], [82800/86400,1,82800/86400,false]);
  assert.deepEqual([morning.left,morning.right,morning.kickoff],[0,7200/86400,null]);
  assert.equal(dayGameBands([{day:86400,scheduled:90000}],86400)[0].estimated,true);
  const [unknown] = dayGameBands([{day:86400,scheduled:null}],86400);
  assert.equal(unknown.left,null);
  assert.deepEqual(dayGameBands([game],259200),[]);
});

test('archive football markers follow the calendar and do not imply parking coverage', () => {
  const games=[{day:0},{day:86400,scheduled:null},{day:172800},{day:259200},{day:345600}];
  const markers=archiveGameMarkers(games,86400,3,[96,0,12]);
  assert.deepEqual(markers.map(m=>[m.game.day,m.position,m.observed]),[[86400,0,true],[172800,.5,false],[259200,1,true]]);
});

test('the scorecard reveals only completed quarters and includes overtime without leaking final scores', () => {
  const game={kickoff:36000,halftime:[41000,43000],final:49800,
    linescore:{away:'UNC',periods:[[7,0],[3,7],[0,3],[7,7],[7,3]],ends:[38500,null,null,49000,49800]}};
  assert.deepEqual(scoreAt(game,35999).total,null);
  assert.deepEqual(scoreAt(game,36000).total,[0,0]);
  assert.deepEqual(scoreAt(game,38500).periods,[[7,0],null,null,null,null]);
  assert.equal(scoreAt(game,38500).estimated,false);
  assert.deepEqual(scoreAt(game,41800).total,[10,7]);
  assert.equal(scoreAt(game,41800).label,'HALFTIME');
  assert.equal(scoreAt(game,48000).estimated,true);
  assert.deepEqual(scoreAt(game,49600).total,[17,17]);
  assert.deepEqual(scoreAt(game,49800).total,[24,20]);
  assert.equal(scoreAt(game,49800).label,'FINAL');
  assert.equal(scoreAt({},49800),null);
});

test('Acrisure Bounce House occupies the northeast of Main Campus only', () => {
  const {main, downtown} = window.UCFCampus;
  const {x, z, w, d, tailgates} = main.stadium;
  assert.ok(x > 700 && z < -550 && x + w / 2 <= main.size[0] / 2);
  assert.ok(tailgates.some(([, tz]) => tz < z - d / 2));
  assert.ok(tailgates.some(([, tz]) => tz > z + d / 2));
  assert.equal(downtown.stadium, undefined);
});

test('a two-team play stays within the field, with an airborne pass and continuous loop', () => {
  const lineup = playAt(0), pass = playAt(.39);
  assert.equal(lineup.players.length, 22);
  assert.deepEqual(playAt(1), lineup);
  assert.notDeepEqual(pass.players, lineup.players);
  assert.ok(pass.ball[1] > 5);
  for (let i = 0; i < 200; i++) {
    for (const [x, z] of playAt(i / 200).players) assert.ok(Math.abs(x) < 25 && Math.abs(z) <= 55);
  }
});

test('the stadium bowl, pitch and fireworks share a mapped local origin and heading', () => {
  const spec = window.UCFCampus.main.stadium;
  const batch = () => {
    let n = 0;
    return {box(){n+=3;},quad(){n+=6;},mesh(){
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(n*3),3));
      return new THREE.Mesh(geometry,new THREE.MeshBasicMaterial());
    }};
  };
  const {group,bowl,players,fireworks,scoreboard,update} = build(THREE,batch,spec);
  assert.ok(Math.abs(bowl.position.x-779.3)<1 && Math.abs(bowl.position.z+618.8)<1);
  assert.equal(bowl.rotation.y,spec.yaw);
  assert.equal(bowl.parent,group);
  assert.ok(players.every(p=>p.parent===bowl) && fireworks.parent===bowl);
  assert.equal(scoreboard.screen.parent,bowl);
  const off=scoreboard.screen.material.map.image.data.slice();
  const game={kickoff:36000,final:49800,linescore:{away:'UNC',periods:[[7,0],[3,7],[0,3],[7,7]],ends:[38500,41000,47000,49800]}};
  update(gameAt([game],38500));
  const first=scoreboard.screen.material.map.image.data.slice();
  assert.notDeepEqual(first,off);
  update(gameAt([game],49800));
  assert.notDeepEqual(scoreboard.screen.material.map.image.data,first);
  update(gameAt([game],38500));
  assert.deepEqual(scoreboard.screen.material.map.image.data,first);
});

test('stadium activity follows kickoff, halftime, and the finish, with attendance-based crowds', () => {
  const game = {day: 86400, scheduled: 140400, kickoff: 141360, final: 153600, halftime: [147000, 148200], attendance: 9000};
  assert.equal(gameAt([game], game.kickoff - 4 * 3600).mode, 'quiet');
  assert.ok(gameAt([game], game.kickoff - 3600).tailgate > 0);
  assert.equal(gameAt([game], game.kickoff - 1).mode, 'pregame');
  const play = gameAt([game], game.kickoff);
  assert.equal(play.mode, 'play');
  assert.ok(play.crowd > 0 && play.crowd < .30);
  assert.equal(gameAt([game], 147000).mode, 'halftime');
  assert.equal(gameAt([game], 148200).mode, 'play');
  assert.equal(gameAt([game], game.final).mode, 'postgame');
  assert.equal(gameAt([game], game.final + 7200).mode, 'quiet');
  assert.equal(gameAt([{...game, kickoff:null, scheduled:null}], game.kickoff).mode, 'quiet');
});

test('student-section fireworks celebrate a confirmed UCF win after its timed finish only', () => {
  const game = {id:'401754640', kickoff:86400, final:99000, halftime:[91800,93000], completed:true, result:'win'};
  const sample = (t, g=game) => fireworksAt(gameAt([g], game.final + t));
  const frames = Array.from({length:55}, (_, i) => sample(i * 20));
  const bursts = frames.filter(Boolean);
  assert.ok(sample(60) && bursts.length > 8);
  assert.ok(bursts.every(b => b.z < -56 && Math.abs(b.x) < 26 && b.progress >= 0 && b.progress < 1));
  assert.deepEqual(Array.from({length:55}, (_, i) => sample(i * 20)), frames);
  assert.notDeepEqual(sample(60, {...game,id:'401856869'}), sample(60));
  for (const t of [-13000,-12000,-7000,-900,-1,1200,21600]) assert.equal(sample(t), null);
  for (const change of [{result:'loss'}, {result:'tie'}, {result:undefined}, {completed:false}, {final:undefined}])
    assert.equal(sample(60,{...game,...change}),null);
});
