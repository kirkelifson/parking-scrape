/* Greek Park scenery: fictional events and approximate doorway placement. */
'use strict';
const ParkingGreek = (() => {

  const clamp = t => Math.max(0, Math.min(1, t));
  const mix = (a,b,t) => a+(b-a)*t;

  function housesFor(campus) {
    return (campus.greekRow ?? []).flatMap(({x,z,side,walk,offset=0}, index) => {
      const building = campus.buildings.find(b => Math.hypot(b[0]-x,b[1]-z)<9 && b[2]>22 && b[3]>16);
      if (!building) return [];
      return [{index,building,side,walk,door:[building[0]+side*building[2]/2,building[1]+offset]}];
    });
  }

  function hash(seed) {
    seed = Math.imul(seed ^ (seed >>> 16), 0x7feb352d);
    seed = Math.imul(seed ^ (seed >>> 15), 0x846ca68b);
    return ((seed ^ (seed >>> 16)) >>> 0) / 4294967296;
  }


  function guestsAt(party, house, clock) {
    if (!party || clock<party.start || clock>=party.end) return [];
    const elapsed = clock-party.start, remaining = party.end-clock;
    const crowd = [];
    for (let i=0; i<12; i++) {
      const inbound = i%2===0;
      const shift = (inbound ? 40 : 1200) + Math.floor(i/2)*560;
      const stride = 3800+Math.floor(hash(i+39)*480);
      if (elapsed<shift || (inbound && remaining<950) || (!inbound && elapsed<1200)) continue;
      const phase = ((elapsed-shift)%stride)/stride;
      if (phase>.77) continue;
      const t = phase/.77;
      const along = inbound ? 1-t : t;
      const distance = .16+(house.walk-.16)*along;
      // Opposite lanes meet the two sides of the same doorway; nobody crosses the wall.
      const lateral = (inbound ? 1 : -1) * mix(.68,1.55,clamp(distance/4));
      const fork = Math.floor(i/2)%3-1;
      const x = house.door[0]+house.side*distance;
      const z = house.door[1]+lateral + fork*3.8*along*along;
      crowd.push({i,x,z,distance,inbound,stride:t*15,
        visibility:Math.min(1,clamp(distance/1.1),clamp((1-along)*10))});
    }
    return crowd;
  }

  function reserve(houses,x,z,margin) {
    return houses.some(h => {
      const [dx,dz] = h.door, f = (x-dx)*h.side;
      return f>=-2-margin && f<=h.walk+margin && Math.abs(z-dz)<9+margin;
    });
  }

  function build(THREE, batch, makeBatch, spillFor, houses, origin) {
    const group = new THREE.Group();
    group.name = 'Greek Park houses';
    const walk=ParkingGreekWalk.create(houses,origin);
    const colors = [0x9d7359,0xaa8065,0x98927e], roofs = [0x485450,0x66524d,0x50504c];
    const shirts = [0xf2b44d,0x8ec7b5,0xd66c80,0xf0dcc6,0x80a1d2,0x9f89c5];
    function guest(parent,i,fan=false) {
      const person = new THREE.Group();
      const upper = makeBatch(), foot = makeBatch(), peer = makeBatch();
      const tone = [0xb97856,0xd79d6e,0x8b5540,0xe9b197][i%4];
      upper.box(0,1.02,0,1.07,1.02,.74,fan ? (i%3===0?0x383632:0xf3bd53) : shirts[i%shirts.length]);
      upper.box(0,2.0,.04,.74,.64,.68,tone);
      upper.box(0,2.58,-.04,.78,.21,.68,i%3===1 ? 0x9b663f : 0x352d33);
      foot.box(-.26,0,0,.43,1.05,.43,0x313943);
      peer.box(.26,0,0,.43,1.05,.43,0x313943);
      const left=foot.mesh(), right=peer.mesh();
      person.add(upper.mesh(),left,right); person.visible=false;
      parent.add(person);
      return {person,left,right};
    }
    const fanGroup=new THREE.Group(); fanGroup.name='Postgame fans walking to Greek Park'; group.add(fanGroup);
    const fans=Array.from({length:ParkingGreekWalk.GUESTS},(_,i)=>guest(fanGroup,i,true));
    const paths=makeBatch(), marked=new Set();
    for(const steps of walk.routes.values()) for(const {a,b,len,yaw,crossing} of steps) {
      const key=JSON.stringify([a,b]);
      if(marked.has(key))continue;
      marked.add(key);
      if(crossing) {
        for(let s=1.25;s<len-1;s+=1.65) paths.box(mix(a[0],b[0],s/len),.184,mix(a[1],b[1],s/len),3.15,.02,.72,0xdedbc7,yaw);
      } else paths.box((a[0]+b[0])/2,.089,(a[1]+b[1])/2,2.4,.028,len+.24,0x898b77,yaw);
    }
    const trail=paths.mesh();trail.name='Greek Park sidewalks and marked crosswalks';group.add(trail);
    const signals=ParkingGreekWalk.crossings.filter(c=>c.signal!=null).map(crossing=>{
      const base=makeBatch(), red=batch(THREE), green=batch(THREE);
      const {a,b}=crossing, len=Math.hypot(a[0]-b[0],a[1]-b[1]);
      const dx=(b[0]-a[0])/len,dz=(b[1]-a[1])/len;
      for(const [i,[x,z]] of [a,b].entries()) {
        const side=i?1:-1, px=x+dz*2.3*side,pz=z-dx*2.3*side;
        base.box(px,.1,pz,.24,4.4,.24,0x8e9790);
        base.box(px,3.05,pz,.72,1.62,.72,0x26302f);
        red.box(px,4.13,pz,.79,.37,.79,0xff5140);
        green.box(px,3.21,pz,.79,.37,.79,0x7cffa2);
      }
      const stop=red.mesh(), go=green.mesh();
      stop.name=`${crossing.name} · Wait`;go.name=`${crossing.name} · Walk`;
      group.add(base.mesh(),stop,go);
      return {crossing,stop,go};
    });
    const homes = houses.map(house => {
      const {index,building:[x,z,w,d,h],side,door:[dx,dz],walk} = house;
      const base = makeBatch(), party = batch(THREE);
      const home = new THREE.Group();
      home.name = `Greek Park house ${index+1}`;
      const box = base.box;
      const trim = 0xcfc1a5;
      box(x,.06,z,w,.22,d,0x5e655a);
      box(x,.28,z,w,h,d,colors[index]);
      const ridge = w>d;
      for(let i=0;i<5;i++) box(x,h+.28+i*.62,z,w*(ridge ? .99 : .99-i*.15),.66,d*(ridge ? .99-i*.15 : .99),roofs[index]);
      const facade = dx+side*.04;
      // A recessed-looking dark door, lit transom, porch columns and walk to the lawn.
      box(facade,.50,dz,.12,2.94,3.05,0x2d2929);
      box(facade+side*.10,3.00,dz,.12,.36,3.36,trim);
      for(const s of [-1,1]) box(facade+side*.10,.50,dz+s*1.63,.13,2.82,.27,trim);
      box(dx+side*1.35,.06,dz,2.7,.44,9.4,0xaba08d);
      box(dx+side*3.16,.05,dz,.95,.21,8.8,0x9b9284);
      box(dx+side*2.1,3.65,dz,4.0,.44,9.4,roofs[index]);
      for (const s of [-1,1]) box(dx+side*3.42,.47,dz+s*4.03,.39,3.2,.39,trim);
      box(dx+side*(walk+3)/2,.037,dz,walk-3,.022,3.6,0x9e9582);
      for(const sideWall of [-1,1]) for(const level of [2.35,5.65]) for(const n of [-.34,-.19,.19,.34]) {
        const xx = x+sideWall*(w/2+.045), zz=z+d*n;
        if(sideWall===side && Math.abs(zz-dz)<4.6) continue;
        box(xx,level,zz,.10,1.65,2.8,trim);
        box(xx+sideWall*.06,level+.14,zz,.10,1.37,2.46,0x3e5555);
        if(sideWall===side) party.box(xx+sideWall*.12,level+.24,zz,.10,1.16,2.18,n<0 ? 0xf0bd75 : 0xf0a47f);
      }
      party.box(dx+side*.17,.62,dz,.10,2.35,2.35,0xd59353);
      for(let i=0;i<8;i++) party.box(dx+side*3.82,3.42,dz-4.15+i*1.18,.29,.27,.26,i%3===1 ? 0xffcf79 : 0xffece1);
      const lights=party.mesh(); lights.name='Fictional party lights'; lights.visible=false;
      const spill=spillFor('Greek Park porch spill', [[dx+side*4.8,.18,dz,7,8]],0xffbb6a);
      home.add(base.mesh(),lights,spill);
      const actors = Array.from({length:12},(_,i)=>guest(home,i));
      const minglers = Array.from({length:3},(_,i)=>guest(home,i+12));
      group.add(home);
      return {house,lights,spill,actors,minglers};
    });

    const state={party:null,walkers:[]};
    function update(clock, glow, wins) {
      const {party:active,walkers}=walk.at(wins,clock);
      state.party=active;state.walkers=walkers;
      for(const {crossing,stop,go} of signals) {
        go.visible=ParkingGreekWalk.signalAt(crossing,clock)==='walk';
        stop.visible=!go.visible;
      }
      for(const {person} of fans) person.visible=false;
      for(const p of walkers) {
        const {person,left,right}=fans[p.id];
        const step=Math.sin(p.stride*Math.PI*2)*.29;
        person.visible=p.opacity>.04;
        person.scale.setScalar(p.opacity*1.15);
        person.position.set(p.x,.19+Math.abs(step)*.23,p.z);
        person.rotation.y=p.yaw;
        left.position.z=step;
        right.position.z=-step;
      }
      for (const {house,actors,lights,spill,minglers} of homes) {
        const event = active?.house===house.index ? active : null;
        lights.visible=Boolean(event);
        spill.visible=Boolean(event && glow>.02);
        spill.material.uniforms.power.value=spill.visible ? .22*glow : 0;
        for(const a of actors) a.person.visible=false;
        for (const [i,{person,left,right}] of minglers.entries()) {
          person.visible=Boolean(event && clock-event.start>1100 && event.end-clock>720);
          if (!person.visible) continue;
          const t=(clock-event.start)/400+i*2;
          person.position.set(house.door[0]+house.side*(5.2+i*1.6+Math.sin(t)*.28),.08,
            house.door[1]+(i===2 ? -1 : 1)*(6.45+i*.5));
          person.rotation.y=(i%2 ? 1.1 : -1.7)+Math.sin(t*.55)*.33;
          left.position.z=Math.sin(t)*.09;
          right.position.z=-left.position.z;
        }
        for (const pose of guestsAt(event,house,clock)) {
          const {person,left,right}=actors[pose.i];
          person.visible=pose.visibility>.04;
          person.scale.setScalar(pose.visibility);
          const rise = pose.distance<2.8 ? .50 : pose.distance<3.8 ? .23 : .07;
          const step = Math.sin(pose.stride*Math.PI*2)*.29;
          person.position.set(pose.x,rise+Math.abs(step)*.23,pose.z);
          person.rotation.y=Math.PI/2*house.side*(pose.inbound ? -1 : 1);
          left.position.z=step;
          right.position.z=-step;
        }
      }
      return active;
    }
    return {group,update,homes,walk,state};
  }
  return {housesFor, guestsAt, reserve, build};
})();
if (typeof module !== 'undefined') module.exports = ParkingGreek;
