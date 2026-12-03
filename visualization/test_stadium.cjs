const {test} = require('node:test');
const assert = require('node:assert/strict');
const { playAt, gameAt, gameWindow, scoreAt, periodLabel, fireworksAt, build, dayGameBands, archiveGameMarkers } = require('./stadium.js');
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

test('the game rail uses the selected sport timing instead of football defaults', () => {
  const game={day:86400,scheduled:90000};
  const [band]=dayGameBands([game],86400,{gameWindow:()=>({kickoff:90000,end:93600}),recordedFinish:()=>93600});
  assert.deepEqual([band.start,band.end,band.estimated],[90000,93600,false]);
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

test('men’s basketball shows halves and overtime without revealing later points', () => {
  const game = {sport:'mens-basketball', kickoff:36000, halftime:[38300,39200], final:44000,
    linescore:{away:'BYU', periods:[[31,30],[34,35],[12,9]], ends:[38300,43200,44000]}};
  assert.deepEqual(game.linescore.periods.map((_, i) => periodLabel(i, game)), ['1H','2H','OT']);
  assert.equal(scoreAt(game, 36000).label, 'TIPOFF');
  assert.equal(scoreAt(game, 39000).label, 'HALFTIME');
  assert.deepEqual(scoreAt(game, 39000).total, [31,30]);
  assert.deepEqual(scoreAt(game, 43500).total, [65,65]);
  assert.deepEqual(scoreAt(game, 44000).total, [77,74]);
});

test('women’s basketball shows quarters and does not invent scores from a final total', () => {
  const game = {sport:'womens-basketball', scheduled:36000, final:43000, completed:true, finalScore:[67,61],
    opponent:'Houston'};
  assert.equal(periodLabel(3, game), 'Q4');
  assert.equal(scoreAt(game, 40000), null);
  assert.deepEqual(scoreAt(game, 43000).total, [67,61]);
  assert.deepEqual(scoreAt(game, 43000).periods, []);
  const withQuarters = {...game, linescore:{away:'HOU', periods:[[15,13],[16,17],[14,14],[22,17]],
    ends:[37300,38600,40700,43000]}};
  assert.equal(scoreAt(withQuarters, 38600).label, 'HALFTIME');
  assert.deepEqual(scoreAt(withQuarters, 41000).total, [45,44]);
});

test('basketball scores change at recorded plays and roll back accurately when seeking', () => {
  const game = {sport:'mens-basketball', scheduled:36000, halftime:[39000,39900], final:43000,
    linescore:{away:'BYU', periods:[[5,2],[2,3]], ends:[39000,43000],
      scoring:[[[1150,2,0,36230],[940,2,2,36790],[380,5,2,38210]], [[900,5,3,40410],[120,7,5,42780]]]}};
  assert.deepEqual(scoreAt(game,36229).total,[0,0]);
  assert.deepEqual(scoreAt(game,36230).total,[2,0]);
  assert.equal(scoreAt(game,36230).estimated,false);
  assert.deepEqual(scoreAt(game,36800).periods,[null,null]);
  assert.deepEqual(scoreAt(game,36800).total,[2,2]);
  assert.deepEqual(scoreAt(game,39100).periods,[[5,2],null]);
  assert.deepEqual(scoreAt(game,40410).total,[5,3]);
  assert.deepEqual(scoreAt(game,43000).total,[7,5]);
  assert.deepEqual(scoreAt(game,36230).total,[2,0]);
});

test('missing play wall clocks use the game clock between observed anchors', () => {
  const game = {sport:'womens-basketball', scheduled:36000, final:42500,
    linescore:{away:'HOU', periods:[[2,3],[4,6],[7,6],[8,10]], ends:[37500,38700,41200,42500],
      scoring:[[[480,0,2,36300],[360,2,2,null],[240,2,3,36900]],null,null,null]}};
  assert.deepEqual(scoreAt(game,36599).total,[0,2]);
  assert.deepEqual(scoreAt(game,36600).total,[2,2]);
  assert.equal(scoreAt(game,36600).estimated,true);
  assert.equal(scoreAt(game,36900).estimated,false);
  assert.equal(scoreAt(game,37600).periodOnly,true);
});

test('observed second-half points are not delayed by an estimated halftime', () => {
  const game = {sport:'mens-basketball', scheduled:36000, final:43000,
    linescore:{away:'BYU', periods:[[30,22],[40,35]], ends:[null,43000],
      scoring:[[[1,30,22,39500]],[[1140,32,22,40180],[0,70,57,43000]]]}};
  assert.equal(gameWindow(game).halftime[0],39500);
  assert.equal(gameWindow(game).halftime[1],40180);
  assert.deepEqual(scoreAt(game,40180).total,[32,22]);
  assert.equal(scoreAt(game,40180).estimated,false);
});

test('a missing break clock stays estimated and reveals the first half at the illustrated halftime', () => {
  const game = {sport:'mens-basketball', scheduled:36000,
    linescore:{away:'BYU', periods:[[18,12],[20,23]], ends:[null,null]}};
  const start = gameWindow(game).halftime[0];
  assert.deepEqual(scoreAt(game, start - 1).total, [0,0]);
  assert.deepEqual(scoreAt(game, start).total, [18,12]);
  assert.equal(scoreAt(game, start).label, 'HALFTIME');
  assert.equal(scoreAt(game, start).estimated, true);
});

test('arena phases use a short arrival window, have no tailgates, and favor play over arrivals', () => {
  const first = {sport:'womens-basketball', scheduled:36000, attendance:2400};
  const second = {sport:'mens-basketball', scheduled:43200, attendance:7500};
  const times = gameWindow(first);
  assert.ok(times.arrival > first.scheduled - 5400 && times.end < first.scheduled + 9000);
  assert.equal(gameAt([first], times.arrival - 1).mode, 'quiet');
  assert.equal(gameAt([first], first.scheduled - 60).mode, 'pregame');
  const active = gameAt([second, first], times.end - 1);
  assert.equal(active.game, first);
  assert.equal(active.mode, 'play');
  assert.equal(active.tailgate, 0);
  assert.ok(active.crowd > 0 && active.crowd < .5);
  assert.equal(gameAt([first], times.end).mode, 'postgame');
  assert.equal(gameAt([first], times.clear).mode, 'quiet');
  assert.equal(gameAt([{...first, scheduled:null}], first.scheduled).mode, 'quiet');
});

test('Acrisure Bounce House occupies the northeast of Main Campus only', () => {
  const {main, downtown} = window.UCFCampus;
  const {x, z, w, d, tailgates} = main.stadium;
  assert.ok(x > 700 && z < -550 && x + w / 2 <= main.size[0] / 2);
  assert.ok(tailgates.some(([, tz]) => tz < z - d / 2));
  assert.ok(tailgates.some(([, tz]) => tz > z + d / 2));
  assert.equal(downtown.stadium, undefined);
});

test('every tailgate setup fits on a real lawn with room away from pavement', () => {
  const {main} = window.UCFCampus;
  const Traffic = require('./traffic.js');
  const {layoutCampus, polygonOverlapArea, roadArea} = require('./map-layout.js');
  const {campus, corridors} = layoutCampus(main, Traffic, Math.max(...main.size)/96);
  const {detail, stadium} = campus;
  const lawns = [...(detail.tailgateLawns ?? []), ...detail.mall];
  assert.ok(stadium.tailgates.length >= 6);
  const walkways = detail.paths.flatMap(([,points])=>points.slice(1).map((end,i)=>roadArea(points[i],end,4,1,main.size)));
  const hardscape = [...corridors.map(c=>c.area),...detail.parking,...detail.plazas,...walkways,
    ...detail.fields.map(([,p])=>p),detail.footprints.stadium,...campus.contextBuildings.map(p=>p.polygon)];
  const pads = stadium.tailgates.map(([x,z])=>[[x-16.5,z-14],[x+16.5,z-14],[x+16.5,z+14],[x-16.5,z+14]]);
  for (const [i, pad] of pads.entries()) {
    assert.ok(lawns.some(lawn=>polygonOverlapArea(lawn,pad)>33*28-.01), `not on grass: ${stadium.tailgates[i]}`);
    assert.ok(hardscape.every(p=>polygonOverlapArea(p,pad)<.01), `blocks paving or a building: ${stadium.tailgates[i]}`);
    assert.ok(pads.slice(i+1).every(p=>polygonOverlapArea(p,pad)<.01), 'tailgate setups need separate space');
  }
  assert.ok(pads.some(pad=>detail.mall.some(lawn=>polygonOverlapArea(lawn,pad)>33*28-.01)), 'Memory Mall hosts tailgates');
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

function stadiumBatch(_,tint) {
  let n = 0;
  return {box(){n+=3;},quad(){n+=6;},mesh(){
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(n*3),3));
    const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial());
    mesh.userData.tint=tint;
    return mesh;
  }};
}

test('the stadium bowl, pitch and fireworks share a mapped local origin and heading', () => {
  const spec = window.UCFCampus.main.stadium;
  const {group,bowl,players,fireworks,scoreboard,update} = build(THREE,stadiumBatch,spec);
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

test('football floodlights brighten the field and fans through a night game without lighting the exterior', () => {
  const ambient={value:new THREE.Color(.42,.56,.79)};
  const stadium=build(THREE,stadiumBatch,window.UCFCampus.main.stadium,ambient);
  const field=stadium.bowl.getObjectByName('Football field and markings');
  const tiers=stadium.bowl.getObjectByName('Stadium seating tiers');
  const exterior=stadium.bowl.getObjectByName('Stadium exterior');
  const lamps=stadium.bowl.getObjectByName('Stadium floodlight lenses');
  assert.ok(field&&tiers&&exterior&&lamps,'floodlights have separately lit surfaces');
  const game={kickoff:72000,final:82800,halftime:[76600,77800]}, times=gameWindow(game);
  const read=mesh=>mesh.userData.tint.value.r;
  const state=t=>gameAt([game],t);
  stadium.update(state(game.kickoff),{glow:0});
  assert.equal(lamps.visible,false);
  assert.equal(read(field),.42);
  stadium.update(state(game.kickoff),{glow:.35});
  const dusk=read(field);
  assert.ok(dusk>.42 && lamps.material.opacity>0 && lamps.material.opacity<1);
  for (const time of [times.arrival+1,game.kickoff,times.halftime[0],times.end+1]) {
    stadium.update(state(time),{glow:1});
    assert.ok(lamps.visible && read(field)>.9 && read(field)>dusk);
    assert.ok(read(tiers)>.65 && read(tiers)<read(field));
    assert.equal(read(stadium.stands),read(tiers));
    assert.equal(read(stadium.players[0]),read(field));
    assert.equal(read(exterior),.42);
  }
  for (const time of [times.clear,times.arrival-1]) {
    stadium.update(state(time),{glow:1});
    assert.equal(lamps.visible,false);
    assert.equal(read(field),.42);
    assert.equal(read(stadium.stands),.42);
  }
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

test('both basketball teams celebrate confirmed wins after the replay finish, even if the finish is estimated', () => {
  for (const sport of ['mens-basketball','womens-basketball']) {
    const game = {sport, id:'23', scheduled:36000, result:'win', completed:true};
    const sample = (t, g=game) => fireworksAt(gameAt([g], gameWindow(g).end + t));
    assert.equal(sample(-1), null);
    assert.ok(sample(60) && sample(1800));
    assert.ok(sample(60, {...game, final:44000}));
    assert.equal(sample(2160), null);
    for (const change of [{result:'loss'}, {result:'tie'}, {result:undefined}, {completed:false}]) {
      assert.equal(sample(60,{...game,...change}),null);
    }
  }
});
