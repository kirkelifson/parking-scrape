const {test} = require('node:test');
const assert = require('node:assert/strict');
const {DAY, SLOT} = require('./replay.js');
const {startReplay, settle} = require('./replay-test-harness.cjs');

async function startNavigation() {
  const first = DAY + 12 * SLOT, downtownStart = 2 * DAY + 12 * SLOT;
  const months = [{id:'old', first, last:first}, {id:'new', first:downtownStart, last:downtownStart}];
  const manifest = {months, garages:['A','Amelia'], firstSeen:{A:first, Amelia:downtownStart}, days:[[DAY,1],[2*DAY,1]]};
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  const app = await startReplay({manifest, files: {'data/old.json': [[first, [1,10,0,0], null]], 'data/new.json': delayed}});
  assert.equal(app.state().time, first, 'initial frame loaded');
  return {...app, first, downtownStart,
    async finishLoad() { release([[downtownStart, [1,10,0,0], [1,10,0,0]]]); await settle(); },
  };
}

test('Main selection wins over a pending jump to the first Downtown reading', async () => {
  const app = await startNavigation();
  app.downtown.click();
  assert.equal(app.state().pending, true);
  app.main.click();
  assert.equal(app.state().pending, false);
  await app.finishLoad();
  assert.equal(app.state().campus, 'main');
  assert.equal(app.state().time, app.first);
  assert.equal(app.state().pending, false);
  assert.equal(app.hash(), '#campus=main');
});

test('Main selection does not cancel automatic stepping into a loading month', async () => {
  const app = await startNavigation();
  app.element('play').click();
  app.tick(1);
  app.tick(1001);
  assert.equal(app.state().pending, true);
  app.main.click();
  await app.finishLoad();
  assert.equal(app.state().campus, 'main');
  assert.equal(app.state().time, app.downtownStart);
  assert.equal(app.state().pending, false);
});
