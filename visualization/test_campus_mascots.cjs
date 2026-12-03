const {test} = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('./vendor/three.min.js');

const build = kind => require('./campus-mascots.js').build(THREE,kind);

function front(group,x,y) {
  group.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(x,y,10),new THREE.Vector3(0,0,-1));
  const hit = ray.intersectObject(group,true)[0];
  assert.ok(hit,`visible geometry at (${x}, ${y})`);
  const colors = hit.object.geometry.getAttribute('color');
  const color = colors ? new THREE.Color().fromBufferAttribute(colors,hit.face.a) : new THREE.Color();
  return color.multiply(hit.object.material.color).getHSL({});
}

const black = ({l}) => l<.16;
const gold = ({h,s,l}) => h>.07 && h<.16 && s>.35 && l>.30;
const white = ({s,l}) => s<.30 && l>.62;

test('Knightro reads as gold armor with a black crest and slotted gold face guard', () => {
  const {group} = build('knightro');
  const bounds = new THREE.Box3().setFromObject(group,true);
  assert.ok(Math.abs(bounds.min.y)<1e-6,'soles at the local origin');
  assert.ok(bounds.max.y>=4 && bounds.max.y<=4.8,'crowd-scale total height');
  assert.ok(black(front(group,0,4.49)),'black plume rises above the gold helmet');
  assert.ok(white(front(group,.25,3.88)),'white eye visible in the black mask');
  assert.ok(gold(front(group,0,3.42)),'gold bar down the center of the mask');
  assert.ok(black(front(group,.28,3.44)),'dark opening alongside the gold bar');
  assert.ok(gold(front(group,.82,2.80)),'gold shoulder armor broadens the silhouette');
  assert.ok(gold(front(group,0,2.40)),'gold breastplate');
});

test('Citronaut reads as a round orange under a green leaf bowtie and a white space helmet', () => {
  const {group} = build('citronaut');
  const bounds = new THREE.Box3().setFromObject(group,true);
  assert.ok(Math.abs(bounds.min.y)<1e-6,'soles at the local origin');
  assert.ok(bounds.max.y>=4 && bounds.max.y<=4.8,'crowd-scale total height');
  const orange = ({h,s,l}) => h>.025 && h<.10 && s>.50 && l>.35;
  const green = ({h,s}) => h>.18 && h<.43 && s>.28;
  assert.ok(orange(front(group,0,1.62)),'orange fruit body, not an orange spacesuit');
  for (const side of [-1,1]) {
    assert.ok(orange(front(group,side*.91,1.73)),'fruit reads as a wide round silhouette');
    assert.ok(green(front(group,side*.38,2.92)),'green citrus leaf at the neck');
    assert.ok(white(front(group,side*.55,3.55)),'white helmet shell frames the face');
    assert.ok(white(front(group,side*.38,.16)),'white retro space boots');
  }
  assert.ok(green(front(group,0,4.17)),'green cap insert');
  assert.ok(green(front(group,0,3.52)),'visible lime green face inside the helmet');
});

for (const kind of ['knightro','citronaut']) {
  test(`${kind} alternates the legs and counter-swings the arms without clipping the ground`, () => {
    const {group,update} = build(kind);
    const limbs = group.children.filter(child=>child.isGroup)
      .sort((a,b)=>a.position.y-b.position.y || a.position.x-b.position.x);
    assert.equal(limbs.length,4);
    const tips = limbs.map(({children:[{geometry}]})=>{
      const vertices = geometry.getAttribute('position');
      geometry.computeBoundingBox();
      const low = geometry.boundingBox.min.y+.22;
      const tip = new THREE.Vector3(), point = new THREE.Vector3();
      let count = 0;
      for (let i=0;i<vertices.count;i++) if (vertices.getY(i)<low) {
        tip.add(point.fromBufferAttribute(vertices,i));
        count++;
      }
      return tip.divideScalar(count);
    });
    const tipDepths = () => {
      group.updateMatrixWorld(true);
      return limbs.map((limb,i)=>limb.localToWorld(tips[i].clone()).z);
    };
    const rest = tipDepths();
    update(.25);
    const changes = tipDepths().map((z,i)=>z-rest[i]);
    for (const change of changes) assert.ok(Math.abs(change)>.07 && Math.abs(change)<.43,`modest limb swing: ${change}`);
    assert.equal(Math.sign(changes[0]),-Math.sign(changes[1]),'one foot steps forward');
    assert.equal(Math.sign(changes[0]),-Math.sign(changes[2]),'opposite hand swings forward');
    for (let i=0;i<16;i++) {
      update(i/16);
      const bottom = new THREE.Box3().setFromObject(group,true).min.y;
      assert.ok(bottom>=-.001 && bottom<.12,'feet stay near the ground');
    }
    update(0);
    assert.deepEqual(tipDepths(),rest,'seeking to phase zero restores the same pose');
  });
}

test('daylight dims a mascot at night without affecting another instance', () => {
  const {group,update} = build('knightro');
  const other = build('knightro').group;
  const daylight = front(group,0,2.40).l;
  update(0,0);
  const night = front(group,0,2.40).l;
  assert.ok(night<daylight*.8 && night>daylight*.4);
  assert.equal(front(other,0,2.40).l,daylight);
  update(0,.5);
  assert.ok(front(group,0,2.40).l>night && front(group,0,2.40).l<daylight);
  update(0);
  assert.equal(front(group,0,2.40).l,daylight);
});
