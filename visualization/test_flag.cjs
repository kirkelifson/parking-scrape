const test = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('./vendor/three.min.js');
const {buildFlag} = require('./landscape.js');

test('Memory Mall flag has a blue upper-hoist canton and 13 red and white stripes on both sides', () => {
  const {mesh} = buildFlag(THREE, 108.9, -88.7);
  assert.equal(mesh.material.side, THREE.DoubleSide);
  const {data, width, height} = mesh.material.map.image;
  const read = (x,y) => [...data.slice((y*width+x)*4,(y*width+x)*4+3)];
  const top = read(width-1,height-1), white = read(width-1,height-11);
  const blue = read(0,height-1);
  assert.ok(top[0]>top[1]*2 && white.every(c=>c>=225));
  assert.ok(blue[2]>blue[0]*2);
  for(let stripe=0;stripe<13;stripe++) assert.deepEqual(read(width-1,height-1-(stripe*10)),stripe%2 ? white : top);
  assert.deepEqual(read(0,height-71),white);
  assert.ok(data.some((_,i)=>i%4===0 && Math.floor(i/4)%width<width*.40 && Math.floor(i/4/width)>height-65 && data[i]>225));
});

test('cloth flaps deterministically in daylight, stays attached, and rests at night', () => {
  const {mesh,update} = buildFlag(THREE, 108.9, -88.7);
  const {position,uv} = mesh.geometry.attributes;
  const points = () => Array.from(position.array);
  const time = Date.UTC(2025,8,20,12)/1000;
  update(time,1);
  const first = points();
  update(time+467,1);
  const second = points();
  assert.notDeepEqual(second,first);
  for(let i=0;i<uv.count;i++) if(uv.getX(i)===0)
    assert.deepEqual(first.slice(i*3,i*3+3),second.slice(i*3,i*3+3));
  update(time,1);
  assert.deepEqual(points(),first);
  update(time,0);
  const rest = points();
  update(time+467,0);
  assert.deepEqual(points(),rest);
  assert.notDeepEqual(rest,first);
});
