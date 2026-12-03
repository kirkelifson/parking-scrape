const {test} = require('node:test');
const assert = require('node:assert/strict');
const {housesFor, guestsAt} = require('./greek.js');
const {layoutCampus, interiorsOverlap} = require('./map-layout.js');
const traffic = require('./traffic.js');
global.window = {};
require('./campus.js');

test('only completed wins with a recorded finish start a celebration', () => {
  const {winEvents} = require('./greek-walk.js');
  const win={id:'1',completed:true,result:'win',final:80000};
  const games=[win,{...win,result:'loss'},{...win,result:'tie'},{...win,completed:false},{...win,final:null}];
  assert.deepEqual(winEvents(games, g=>g.final).map(e=>[e.game,e.final]),[[win,80000]]);
});

test('fans walk from the tailgate to each Greek house using only designated crossings', () => {
  const {create,signalAt} = require('./greek-walk.js');
  const source=window.UCFCampus.main;
  const {campus,corridors}=layoutCampus(source,traffic,Math.max(...source.size)/96);
  const houses=housesFor(campus), walk=create(houses,campus.stadium.tailgates[0]);
  for(const house of houses) {
    const e={house:house.index,final:80000};
    const plan=walk.plan(e);
    assert.deepEqual(plan.steps[0].a, source.stadium.tailgates[0]);
    assert.ok(plan.steps.at(-1).b.every((v,i)=>Math.abs(v-house.door[i])<1));
    assert.equal(walk.at([e],e.final-1).party,null);
    assert.equal(walk.at([e],plan.start-1).party,null);
    assert.equal(walk.at([e],plan.start).party.house,house.index);
    assert.equal(walk.at([e],plan.end).party,null);
    for(const step of plan.steps) for (let i=0;i<=Math.ceil(step.len);i++) {
      const f=i/Math.ceil(step.len), at=step.a.map((v,k)=>v+(step.b[k]-v)*f);
      const overRoad=corridors.some(c=>interiorsOverlap([...at,.6,.6],c.area));
      assert.ok(!overRoad||step.crossing,`uncrossed road at ${at}`);
    }
    let waited=false,crossed=false;
    for(let t=e.final;t<plan.start+1800;t+=3) for(const p of walk.at([e],t).walkers) {
      if(p.waiting) waited=true;
      if(!p.crossing) continue;
      crossed=true;
      if(p.crossing.signal) assert.equal(signalAt(p.crossing,t),'walk');
      assert.ok(walk.blocksTraffic([e],{x:p.x,z:p.z},t));
    }
    assert.ok(waited&&crossed);
  }
});

test('walking paths stay outside houses and run to their front doors', () => {
  const source=window.UCFCampus.main;
  const {campus,corridors}=layoutCampus(source,traffic,Math.max(...source.size)/96);
  const houses=housesFor(campus);
  assert.equal(houses.length,3);
  assert.deepEqual(housesFor(window.UCFCampus.downtown),[]);
  for (const [i,house] of houses.entries()) {
    const [x,z,w,d]=house.building;
    assert.equal(house.door[0],x+house.side*w/2);
    let arrived=false,left=false;
    for(let t=60;t<13500;t+=45) for(const guest of guestsAt({house:i,start:0,end:13500},house,t)) {
      assert.ok((guest.x-house.door[0])*house.side>=0);
      assert.ok(!corridors.some(c=>interiorsOverlap([guest.x,guest.z,.7,.7],c.area)));
      assert.ok(guest.z>z-d/2-11&&guest.z<z+d/2+11);
      arrived ||= guest.inbound&&guest.distance<2;
      left ||= !guest.inbound&&guest.distance>9;
    }
    assert.ok(arrived&&left);
  }
});
