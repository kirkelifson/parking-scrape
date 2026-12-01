const test = require('node:test');
const assert = require('node:assert/strict');
const geo = require('./downtown-detail.js');
const {create, clearance, sweepGap, STEP, berths} = require('./eola.js');
const tuesday = Date.UTC(2025,8,16)/1000;
const start = tuesday+10*3600;
const afternoon = tuesday+14*3600;
const lake = create(geo);

test('swan boats run during daytime rental hours, with stable but date-dependent routes', () => {
  assert.ok(lake.at(afternoon).length >= 7);
  for (const t of [tuesday+3*3600,tuesday+9*3600,tuesday+20*3600,afternoon-86400]) {
    const boats=lake.at(t);
    assert.equal(boats.length,lake.at(afternoon).length);
    assert.ok(boats.every(p=>p.docked&&!p.moving));
  }
  const original = lake.at(afternoon);
  assert.notDeepEqual(lake.at(afternoon+700),original);
  assert.notDeepEqual(lake.at(afternoon+86400),original);
  assert.deepEqual(lake.at(afternoon),original);
});

test('boats use all quadrants and their full swept paths miss hulls, shore, fountain and island', () => {
  const visits = new Set();
  let prior;
  for (let t=start;t<tuesday+19*3600;t+=STEP) {
    const boats=lake.at(t);
    for(const [i,a] of boats.entries()) {
      assert.ok(clearance(geo,[a.x,a.z])>=8);
      visits.add(`${a.x>geo.fountain[0]}:${a.z>geo.fountain[1]}`);
      if (!prior) continue;
      for(const f of [.25,.5,.75]) {
        const p=[prior[i].x+(a.x-prior[i].x)*f,prior[i].z+(a.z-prior[i].z)*f];
        assert.ok(clearance(geo,p)>=7.5);
      }
      for(let j=i+1;j<boats.length;j++) assert.ok(sweepGap(prior[i],a,prior[j],boats[j])>=12.99);
    }
    prior=boats;
  }
  assert.equal(visits.size,4);
});

test('each boat returns along the water to its own slip in staggered evening arrivals', () => {
  const arrivals=new Map();
  const outbound=lake.at(afternoon);
  const end=tuesday+19*3600;
  let before=lake.at(tuesday+17*3600);
  for(let t=tuesday+17*3600+STEP;t<=end;t+=STEP) {
    const boats=lake.at(t);
    assert.deepEqual(boats.map(b=>b.id),outbound.map(b=>b.id));
    for(const [i,b] of boats.entries()) {
      const a=before[i], span=Math.hypot(b.x-a.x,b.z-a.z);
      assert.ok(span<=20);
      if(b.docked&&!a.docked) {
        assert.ok(a.returning);
        assert.ok(span>0&&span<8,'slow final approach');
        arrivals.set(b.id,t);
      }
      for(const f of [0,.25,.5,.75,1]) assert.ok(clearance(geo,[a.x+(b.x-a.x)*f,a.z+(b.z-a.z)*f])>=8);
      for(let j=i+1;j<boats.length;j++) assert.ok(sweepGap(a,b,before[j],boats[j])>=12.99);
    }
    before=boats;
  }
  assert.equal(arrivals.size,outbound.length);
  assert.ok(Math.max(...arrivals.values())-Math.min(...arrivals.values())>=20*60);
  assert.ok(before.every(b=>b.docked&&!b.moving&&b.x===berths[b.id].x&&b.z===berths[b.id].z));
  assert.deepEqual(lake.at(end+2*3600),before);
  assert.deepEqual(lake.at(tuesday+86400+3*3600),before);
  assert.deepEqual(lake.at(afternoon),outbound);
});
