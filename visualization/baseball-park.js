// John Euliano Park. Pass a fresh scene makeBatch() instance; build consumes it
// into its returned group. The scene should add only that group, not art.mesh().
(function () {
  'use strict';

  // The footprint is the mapped playing area, not the footprint of the stadium.
  // Seats, light standards and the board belong outside the appropriate edges.
  // These are approximate north-up imagery tie points in the campus meter grid;
  // do not infer the axes from a vertex index or the field's bounding-box diagonal.
  const SITE = {west:445.7,east:571.7,north:-865.6,south:-745.5};
  const HOME = [464,-769];
  const TURN = .19;
  const COS = Math.cos(TURN), SIN = Math.sin(TURN);
  const BASE = 27.432, RUBBER = 18.4404;
  const local = (first,third) => [HOME[0]+COS*first+SIN*third, HOME[1]+SIN*first-COS*third];
  const diamond = (right,center) => local((center+right)*Math.SQRT1_2,(center-right)*Math.SQRT1_2);
  const disk = (x,z,r,n=32) => Array.from({length:n},(_,i)=>{
    const a = i*2*Math.PI/n;
    return [x+r*Math.cos(a),z+r*Math.sin(a)];
  });
  const lerp = (a,b,t) => [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
  const mul = (v,s) => [v[0]*s,v[1]*s];
  const add = (a,b) => [a[0]+b[0],a[1]+b[1]];
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1];

  function planFor(THREE, polygon) {
    const xmin = Math.min(...polygon.map(p=>p[0])), xmax = Math.max(...polygon.map(p=>p[0]));
    const zmin = Math.min(...polygon.map(p=>p[1])), zmax = Math.max(...polygon.map(p=>p[1]));
    const sx = (xmax-xmin)/(SITE.east-SITE.west), sz = (zmax-zmin)/(SITE.south-SITE.north);
    const world = ([x,z]) => [xmin+(x-SITE.west)*sx,zmin+(z-SITE.north)*sz];
    const xy = ([x,z],y) => [x,y,z];
    const tri = ring => THREE.ShapeUtils.triangulateShape(ring.map(p=>new THREE.Vector2(...p)),[])
      .map(ids=>ids.map(i=>ring[i]));
    const ground = [];
    function surface(ring,y,color,name) {
      ground.push({triangles:tri(ring),y,color,name});
    }
    function strip(a,b,width,y,color,name) {
      const dx=b[0]-a[0], dz=b[1]-a[1], n=Math.hypot(dx,dz);
      const side=[-dz*width/(2*n),dx*width/(2*n)];
      surface([add(a,side),add(b,side),add(b,mul(side,-1)),add(a,mul(side,-1))],y,color,name);
    }
    function clip(poly,normal,limit,sign) {
      return poly.flatMap((a,i)=>{
        const b=poly[(i+1)%poly.length], da=(dot(a,normal)-limit)*sign, db=(dot(b,normal)-limit)*sign;
        return [...(da>=0?[a]:[]),...((da>=0)!==(db>=0)?[lerp(a,b,da/(da-db))]:[])];
      });
    }
    // The sourced outline includes the warning track and nooks at each pole.
    surface(polygon,.091,0x99654c,'clay warning track');
    const center=world(diamond(0,58));
    const turf=polygon.map(p=>lerp(p,center,.065));
    const axis=[.90,.44], step=8.2;
    const strips=tri(turf);
    for(let i=Math.floor(Math.min(...turf.map(p=>dot(p,axis)))/step);i*step<Math.max(...turf.map(p=>dot(p,axis)));i++) {
      const triangles=strips.flatMap(t=>tri(clip(clip(t,axis,i*step,1),axis,(i+1)*step,-1)));
      ground.push({triangles,y:.105,color:i%2?0x43773a:0x4d813e,name:'mown grass'});
    }
    const W = p => p.map(world);
    const arc = Array.from({length:27},(_,i)=> {
      const a=(i/26-.5)*1.73;
      return diamond(46.5*Math.sin(a),46.5*Math.cos(a));
    });
    surface(W([local(-1.8,12),...arc,local(12,-1.8)]),.125,0xaa7150,'infield clay');
    surface(W([[3,7],[9,3],[23.6,3],[25,4.5],[25,23.9],[23.9,25],[4.5,25],[3,23.6]].map(p=>local(...p))),.145,0x4b7f3e,'infield grass');
    surface(W(disk(...HOME,4.8)),.142,0xb77c55,'home plate circle');
    const cross = (a,b) => a[0]*b[1]-a[1]*b[0];
    const home=world(HOME);
    const fouls=[[1,0],[0,1]].map(([first,third])=>{
      const d=add(world(local(first,third)),mul(home,-1));
      let nearest=Infinity;
      polygon.forEach((a,i)=>{
        const edge=add(polygon[(i+1)%polygon.length],mul(a,-1)), den=cross(d,edge);
        if(Math.abs(den)<1e-8) return;
        const rel=add(a,mul(home,-1)), t=cross(rel,edge)/den, u=cross(rel,d)/den;
        if(t>0 && u>=0 && u<=1) nearest=Math.min(nearest,t);
      });
      const pos=add(home,mul(d,nearest));
      strip(add(home,mul(d,4.4)),add(pos,mul(d,-.13)),.17,.157,0xe9e2c9,'foul chalk');
      return pos;
    });
    for (const right of [-1,1]) {
      const c=right*1.22;
      const box=[[c-.62,-.95],[c+.62,-.95],[c+.62,1.55],[c-.62,1.55]].map(p=>world(diamond(...p)));
      box.forEach((a,i)=>strip(a,box[(i+1)%4],.105,.157,0xe9e2c9,'batter boxes'));
    }
    surface(W([[0,-.29],[-.37,.12],[-.37,.45],[.37,.45],[.37,.12]].map(p=>diamond(...p))),.175,0xfff3d7,'base markers');
    for (const [a,b] of [[BASE,0],[BASE,BASE],[0,BASE]]) {
      surface(W([[a-.42,b-.42],[a+.42,b-.42],[a+.42,b+.42],[a-.42,b+.42]].map(p=>local(...p))),.191,0xfff3d7,'base markers');
    }
    const pitch=diamond(0,RUBBER-.46);
    const moundRings=[[2.95,.147],[2.32,.175],[1.53,.251],[.74,.365]].map(([r,y])=>[W(disk(...pitch,r,28)),y]);
    const mound=[];
    for(let j=1;j<moundRings.length;j++) {
      const [a,ay]=moundRings[j-1], [b,by]=moundRings[j];
      a.forEach((p,i)=>{
        const k=(i+1)%a.length;
        mound.push([xy(p,ay),xy(b[i],by),xy(a[k],ay)],[xy(a[k],ay),xy(b[i],by),xy(b[k],by)]);
      });
    }
    surface(moundRings.at(-1)[0],.365,0xbc8157,'pitching mound top');
    surface(W([[-.45,0],[.45,0],[.45,.22],[-.45,.22]].map(([r,v])=>diamond(r,RUBBER+v))),.382,0xffedcc,'pitching rubber');
    return {ground,mound,world,fouls};
  }

  function drawGround(THREE,group,plan,parkMaterial) {
    // Bake one mesh per named material layer for ray picking/site verification.
    const pending=new Map();
    function face(name,v,color) {
      if(!pending.has(name)) pending.set(name,{positions:[],colors:[]});
      const {positions,colors}=pending.get(name);
      positions.push(...v.flat());
      for(const _ of v) colors.push((color>>16&255)/255,(color>>8&255)/255,(color&255)/255);
    }
    for(const {triangles,y,color,name} of plan.ground) for(const t of triangles) {
      const [a,b,c]=t;
      const cross=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
      face(name,(cross>0?[a,c,b]:t).map(([x,z])=>[x,y,z]),color);
    }
    for(const t of plan.mound) face('pitching mound',t,0xae734d);
    for(const [name,{positions,colors}] of pending) {
      const g=new THREE.BufferGeometry();
      g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
      // Share the baked scene material, including its replay daylight tint.
      const mesh=new THREE.Mesh(g,parkMaterial);
      mesh.name=name;
      group.add(mesh);
    }
  }

  function buildStructures(art, {world,fouls}, polygon) {
    const dark=0x293635, rail=0x4c5854, cap=0xb19760, concrete=0xa3a096, seat=0x455755, steel=0xa6aba4;
    function box([x,z],y,w,h,d,color,yaw) { art.box(x,y,z,w,h,d,color,yaw); }

    function run(a,b,draw) {
      const dx=b[0]-a[0], dz=b[1]-a[1], len=Math.hypot(dx,dz);
      if (len < .001) return;
      const m=lerp(a,b,.5), yaw=-Math.atan2(dz,dx), n=[-dz/len,dx/len];
      draw({len,yaw,offset:d=>add(m,mul(n,d))});
    }
    function beam(a,b,y,h,w,color) {
      run(a,b,({len,yaw,offset})=>box(offset(0),y,len+.034,h,w,color,yaw));
    }
    function chain(path,y,h,w,color) {
      path.slice(1).forEach((b,i)=>beam(path[i],b,y,h,w,color));
    }
    // Fences follow the mapped warning track; their thin wall is below the batter's eye and netting.
    chain(polygon.concat([polygon[0]]),.091,1.48,.22,dark);
    const canonical = p => p.map(world);
    chain(canonical([[478,-864.6],[484,-865.5],[508.3,-863.1],[518.1,-861.5],[531,-857.3],[550.2,-846.2],
      [563.2,-832.5],[569.9,-814],[571.7,-795.8],[568.1,-771.3],[560.6,-745.6]]),1.571,.14,.28,cap);
    chain(canonical([[549.2,-846.4],[552.9,-844],[558.4,-838.1],[564.3,-832.1]]),1.32,3.55,.24,0x263330);
    for(const p of fouls) box(p,.08,.24,10.6,.24,0xdcb74a);

    const standEdge=canonical([[449,-786],[444.5,-774],[445,-761],[451.5,-753],[461.4,-749],[483,-747.8],[507,-747.8]]);
    const net=canonical([[448.8,-781],[445.8,-772.3],[446.3,-762.1],[452.1,-753.4],[461.4,-749.6],[474,-749.6]]);
    for(const y of [2.05,2.85,3.65,4.45,5.25,6.05]) chain(net,y,.049,.042,rail);
    net.slice(1).forEach((b,i)=>{
      const a=net[i], count=Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/.79);
      for(let j=0;j<count;j++) box(lerp(a,b,j/count),1.47,j%5?.026:.18,4.67,j%5?.026:.18,rail);
    });
    box(net.at(-1),1.47,.18,4.67,.18,rail);

    const sections=standEdge.slice(1).map((b,i)=>[standEdge[i],b]);
    for(const [i,[a,b]] of sections.entries()) run(a,b,({len,yaw,offset})=>{
      const covered=i>0 && i<4, lower=i<4?6:5, width=len-.61;
      for(let j=0;j<lower;j++) {
        const z=.95+j*.88, y=.34+j*.47;
        box(offset(z),.085,width,y,.95,concrete,yaw);
        box(offset(z+.18),y+.08,width,.16,.53,i<4?seat:steel,yaw);
        if(i<4) for(let x=1;x<width-.2;x+=.53) {
          const p=add(offset(z+.35),mul([Math.cos(yaw),-Math.sin(yaw)],x-width/2));
          box(p,y+.20,.41,.30,.16,j%3?seat:0x566761,yaw);
        }
      }
      if (!covered && i<4) return;
      const base=covered?2.55:4.48, upperRows=covered?4:6;
      box(offset(7.2),base,width,.55,5.5,dark,yaw);
      for(const f of [-.30,.30]) {
        const p=add(offset(8.45),mul([Math.cos(yaw),-Math.sin(yaw)],len*f));
        box(p,.08,.5,base+1,.55,rail,yaw);
        if(covered) box(p,base+.9,.32,6.5,.32,steel,yaw);
      }
      for(let j=0;j<upperRows;j++) {
        const z=5+.73*j, y=base+.64+.46*j;
        box(offset(z),base+.35,width,y-base-.34,.79,concrete,yaw);
        box(offset(z+.17),y,width,.14,.48,steel,yaw);
      }
      if (covered) {
        box(offset(10.6),.09,len+.14,7.9,3.9,0x6e6659,yaw);
        box(offset(8.66),5.75,len-.38,2.13,.11,0x293c3a,yaw);
        for(let x=1;x<len-.3;x+=1.8) {
          const p=add(offset(8.58),mul([Math.cos(yaw),-Math.sin(yaw)],x-len/2));
          box(p,5.72,.12,2.23,.12,concrete,yaw);
        }
        box(offset(8.38),8.06,len+1.03,.39,9.75,0xc1c2b6,yaw);
        box(offset(3.44),8.08,len+.5,.22,.41,rail,yaw);
      } else {
        box(offset(9.18),7.61,len,.10,.16,rail,yaw);
      }
    });
    // Low dugouts in front of the grandstands, with open fieldward fronts.
    for(const [a,b] of [[[454.3,-798],[447.2,-779]],[[473,-749.8],[496,-749.8]]].map(canonical)) {
      run(a,b,({len,yaw,offset})=>{
        box(offset(.75),.08,len,1.95,.33,dark,yaw);
        box(offset(-.48),2.13,len+.44,.25,2.86,rail,yaw);
        box(offset(.18),.29,len-.7,.32,.53,concrete,yaw);
        for(const p of [a,b]) box(add(p,mul(add(offset(-1),mul(offset(0),-1)),1.55)),.08,.23,2.09,.23,rail,yaw);
      });
    }
    // Low purpose-built right-field deck (schematic), and field lighting towers.
    const deck=world([571.7,-774.5]);
    box(deck,.07,15.6,.53,6.6,dark,1.32);
    box(deck,3.90,15.9,.44,6.9,0xc4c6b5,1.32);
    for(const dz of [-6.2,0,6.2]) for(const dx of [-2.25,2.25])
      box(world([571.7+dx+dz*.22,-774.5+dz]),.48,.21,3.52,.21,rail);
    for(const [x,z,h] of [[508,-869,23],[545,-854,23.8],[573,-815,25],[574,-776,25],
      [540,-746,24],[474,-743,23],[439,-788,24]]) {
      const p=world([x,z]);
      box(p,.07,.95,.31,.95,concrete);
      box(p,.37,.38,h-.37,.38,0x9da094);
      const yaw=-Math.atan2(513-x,-808-z)-Math.PI/2;
      box(p,h-.2,3.72,1.57,.37,rail,yaw);
      for(let i=-2;i<=2;i++) for(const j of [0,1]) {
        const dx=Math.cos(yaw), dz=-Math.sin(yaw);
        box(add(p,[i*.68*dx+dz*.22,i*.68*dz-dx*.22]),h+.14+j*.58,.41,.38,.18,0xe6dfbd,yaw);
      }
    }
  }

  const FONT = {
    0:[7,5,5,5,7],1:[2,6,2,2,7],2:[7,1,7,4,7],3:[7,1,7,1,7],4:[5,5,7,1,1],
    5:[7,4,7,1,7],6:[7,4,7,5,7],7:[7,1,2,2,2],8:[7,5,7,5,7],9:[7,5,7,1,7],
    A:[2,5,7,5,5],B:[6,5,6,5,6],C:[7,4,4,4,7],D:[6,5,5,5,6],E:[7,4,6,4,7],F:[7,4,6,4,4],
    G:[7,4,5,5,7],H:[5,5,7,5,5],I:[7,2,2,2,7],J:[1,1,1,5,7],K:[5,5,6,5,5],L:[4,4,4,4,7],
    M:[5,7,7,5,5],N:[5,7,7,7,5],O:[2,5,5,5,2],P:[6,5,6,4,4],Q:[7,5,5,7,1],R:[6,5,6,5,5],
    S:[7,4,7,1,7],T:[7,2,2,2,2],U:[5,5,5,5,7],V:[5,5,5,5,2],W:[5,5,7,7,5],X:[5,5,2,5,5],
    Y:[5,5,2,2,2],Z:[7,1,2,4,7],'-':[0,0,7,0,0]
  };

  function scoreboard(THREE,art,world) {
    const width=152, height=92, pixels=new Uint8Array(width*height*4);
    const texture=new THREE.DataTexture(pixels,width,height,THREE.RGBAFormat);
    texture.magFilter=THREE.NearestFilter;
    texture.minFilter=THREE.LinearFilter;
    const [x,z]=world([574.7,-802]);
    const yaw=Math.atan2(-1,.22);
    const board=(horizontal,y,forward)=>[x+Math.cos(yaw)*horizontal+Math.sin(yaw)*forward,y,
      z-Math.sin(yaw)*horizontal+Math.cos(yaw)*forward];
    const box=(horizontal,y,w,h,d,color)=>{
      const [bx,,bz]=board(horizontal,y,0);
      art.box(bx,y,bz,w,h,d,color,yaw);
    };
    const gold=0xe4c582, amber=0xf4a946, white=0xe8e9d8, frame=0x2e3936;
    box(0,3.15,13.6,8.15,.85,frame);
    box(0,11.25,13.7,.28,1,0x746849);
    for(const side of [-1,1]) {
      box(side*4.55,.07,.72,3.65,.88,frame);
      box(side*6.48,3.15,.62,8.2,1,0x58615a);
    }
    // The historic right-field display has an arched black top truss.
    function truss(ax,ay,bx,by,w,color) {
      for(const front of [-.24,.24]) {
        const a=board(ax,ay,front), b=board(bx,by,front), c=board(bx,by+w,front), d=board(ax,ay+w,front);
        art.quad(...(front>0?[a,b,c,d]:[d,c,b,a]),color);
      }
    }
    const arch=[[-6.65,11.42],[-4.55,12.55],[-2.3,13.1],[0,13.29],[2.3,13.1],[4.55,12.55],[6.65,11.42]];
    arch.slice(1).forEach(([b,y],i)=>truss(...arch[i],b,y,.28,frame));
    for(const [i,d] of [[1,-1.1],[2,1],[4,-1],[5,1.1]]) truss(arch[i][0]+d,11.50,...arch[i],.16,frame);
    box(0,12.19,1.85,1.02,.57,0xa89058);

    const screen=new THREE.Mesh(new THREE.PlaneGeometry(12.25,7.62),new THREE.MeshBasicMaterial({map:texture,toneMapped:false}));
    screen.name='John Euliano Park LED scoreboard';
    screen.position.set(...board(0,7.2,.51));
    screen.rotation.y=yaw;
    function rect(x0,y0,w,h,color) {
      for(let y=y0;y<y0+h;y++) for(let x=x0;x<x0+w;x++) {
        if(x<0||x>=width||y<0||y>=height) continue;
        const p=((height-1-y)*width+x)*4;
        pixels[p]=color>>16; pixels[p+1]=color>>8; pixels[p+2]=color; pixels[p+3]=255;
      }
    }
    function text(value,mid,y,scale,color) {
      let x=Math.round(mid-(value.length*4-1)*scale/2);
      for(const c of value) {
        FONT[c]?.forEach((bits,row)=>{
          for(let col=0;col<3;col++) if(bits&(4>>col)) rect(x+col*scale,y+row*scale,scale,scale,color);
        });
        x+=4*scale;
      }
    }
    const sanitize=(v,n)=>String(v??'').toUpperCase().replace(/[^A-Z0-9 -]/g,'').trim().slice(0,n);
    const number=v=>Number.isInteger(v)&&v>=0 ? String(v) : '-';
    let previous;
    function update(state,_clock,_lighting) {
      const score=state?.score;
      const unavailable=!score && state?.game && state.mode!=='quiet' ? true : false;
      const away=sanitize(score?.away,16)||'OPP';
      const label=sanitize(score?.label,25);
      const total=[number(score?.total?.[0]),number(score?.total?.[1])];
      const periods=Array.isArray(score?.periods)?score.periods:[];
      const first=Math.max(0,periods.length-9);
      const innings=periods.slice(first).map(p=>[number(p?.[0]),number(p?.[1])]);
      const key=JSON.stringify([Boolean(score),unavailable,away,label,total,first,innings,Boolean(score?.estimated)]);
      if(key===previous) return;
      previous=key;
      rect(0,0,width,height,0x141e1d);
      rect(0,0,width,16,0x413829);
      rect(0,15,width,1,0xac8950);
      text('JOHN EULIANO PARK',76,3,2,gold);
      if(!score) {
        text(unavailable?'SCORE UNAVAILABLE':'UCF KNIGHTS',76,34,2,gold);
        text(unavailable?'HISTORICAL REPLAY':'BASEBALL',76,58,2,white);
      } else {
        rect(75,21,1,32,0x62553a);
        text('UCF',37,21,2,gold);
        text(away,114,21,away.length>9?1:2,white);
        text(total[0],37,34,4,amber);
        text(total[1],114,34,4,amber);
        text(label,76,58,label.length>17?1:2,white);
        if(score.estimated) text('EST TIMING',114,70,1,gold);
        if(innings.length) {
          rect(0,76,width,1,0x65563b);
          text('UCF',13,82,1,gold);
          text('VIS',13,87,1,white);
          innings.forEach((pair,i)=>{
            const mid=29+i*13;
            text(String(first+i+1),mid,77,1,gold);
            text(pair[0],mid,82,1,amber);
            text(pair[1],mid,87,1,white);
          });
        }
      }
      texture.needsUpdate=true;
    }
    update();
    return {screen,update};
  }

  function lineup(THREE,group,world) {
    const players=new THREE.Group(), cube=new THREE.BoxGeometry(), materials=new Map();
    players.name='Baseball players'; players.visible=false;
    const runners=new THREE.Group(); runners.name='UCF scoring runners';
    const ball=new THREE.Mesh(new THREE.SphereGeometry(.64,8,6),new THREE.MeshBasicMaterial({color:0xfff7d8}));
    ball.name='Baseball'; ball.visible=false;
    group.add(players,runners,ball);
    const skin=0xc28e6a, belt=0x292720, gold=0xffcc69, black=0x262927;
    const opponent=0xe1edf0;
    function material(color) {
      if(!materials.has(color)) materials.set(color,new THREE.MeshBasicMaterial({color}));
      return materials.get(color);
    }
    function block(parent,x,y,z,w,h,d,color) {
      const part=new THREE.Mesh(cube,material(color));
      part.position.set(x,y,z); part.scale.set(w,h,d); parent.add(part);
      return part;
    }
    const spots=[['Pitcher',0,RUBBER-.46,.36],['Catcher',0,-1.25,.14],
      ['First baseman',17.6,23],['Second baseman',11,35],['Shortstop',-12,33],['Third baseman',-17.3,22],
      ['Left fielder',-33,61],['Center fielder',0,82],['Right fielder',35,61],
      ['Batter',1.35,.35,.14],['Plate umpire',0,-2.65,.14]];
    function figure(name,shirt,pants,cap,parent) {
      const root=new THREE.Group(), torso=new THREE.Group();
      root.name=name; root.add(torso); parent.add(root);
      const jersey=[block(torso,0,1.37,0,.76,.63,.42,shirt)], legs=[];
      block(torso,0,1.04,0,.71,.12,.43,belt);
      block(torso,0,1.88,0,.42,.41,.4,skin);
      block(torso,0,2.09,0,.46,.17,.43,cap);
      block(torso,0,2.025,.24,.39,.07,.21,cap);
      const arms=[-1,1].map(side=>{
        const arm=new THREE.Group(); arm.position.set(side*.46,1.62,0); torso.add(arm);
        jersey.push(block(arm,0,-.16,0,.24,.38,.24,shirt));
        block(arm,0,-.51,0,.19,.37,.18,skin);
        const leg=new THREE.Group(); leg.position.set(side*.2,1,0); root.add(leg); legs.push(leg);
        block(leg,0,-.45,0,.28,.92,.31,pants);
        block(leg,0,-.91,.075,.29,.18,.45,cap);
        return arm;
      });
      return {root,torso,arms,legs,jersey};
    }
    const figures=spots.map(([name,right,depth,elevation=.13],i)=>{
      const actor=figure(name,i===9 ? opponent : i===10 ? 0x42607a : gold,
        i===10 ? black : i===9 ? 0x7e8d99 : 0xe4e2cd,i>=9 ? 0x284e6f : black,players);
      const {root,arms}=actor;
      const [x,z]=world(diamond(right,depth));
      const [tx,tz]=world(diamond(0,i===1 || i>=9 ? RUBBER : -.7));
      const yaw=Math.atan2(tx-x,tz-z);
      root.position.set(x,elevation,z); root.rotation.y=yaw;
      if(i===0) arms[1].name='Throwing arm';
      if(i===9) block(arms[1],0,-.93,.12,.12,1,.14,0xc4915e).rotation.x=.32;
      if(i<9) block(arms[0],0,-.68,.12,.31,.32,.19,0x654327);
      return {...actor,mark:[x,z],yaw};
    });
    const path=[[0,0],[BASE,0],[BASE,BASE],[0,BASE],[0,0]].map(point=>world(local(...point)));
    const landing=[[-22,71],[13,82],[25,66]].map(point=>world(diamond(...point)));
    const contact=world(diamond(.58,.46)), rubber=figures[0].mark;
    ball.position.set(rubber[0],2,rubber[1]);
    const PITCH=.92, HIT=1.38, FIELD=2.8, CYCLE=4.4;
    const LAP=4.8, SPACING=.38, SAFE=.32;
    const clamp=t=>Math.max(0,Math.min(t,1));
    const smooth=t=>{t=clamp(t);return t*t*(3-2*t);};
    const pool=[], queue=[];
    let time=0, game, light, completed=0, wave=null, waveTime=0;
    material(gold); material(opponent);
    return (state,lighting,elapsed,reset)=>{
      const score=state?.score, next=score?.completed ?? 0;
      if(reset || (state?.game && game!==state.game)) {
        time=waveTime=0; completed=next; wave=null; queue.length=0;
        game=state?.game;
      } else {
        const step=Number.isFinite(elapsed) ? Math.max(0,elapsed) : 0;
        time+=step;
        if(wave) waveTime+=step;
        if(state?.game && next>completed) {
          // Only settled, verified home inning totals can start a procession.
          for(let inning=completed;inning<next;inning++) {
            const count=score.periods?.[inning]?.[0];
            if(Number.isSafeInteger(count) && count>0) queue.push({count,inning});
          }
          completed=next;
        }
        if(wave && waveTime>=HIT+LAP+SPACING*(wave.count-1)+SAFE) wave=null;
        if(!wave && queue.length) {wave=queue.shift();waveTime=0;}
      }
      players.visible=Boolean(wave) || state?.mode==='play';
      const play=wave ? waveTime : time%CYCLE;
      const shot=(wave ? wave.inning : Math.floor(time/CYCLE))%landing.length;
      const destination=landing[shot];
      const pitch=clamp((play-PITCH)/(HIT-PITCH)), flight=clamp((play-HIT)/(FIELD-HIT));
      ball.visible=players.visible && play>=PITCH && play<=FIELD+.12;
      if(ball.visible) {
        const [x,z]=play<HIT ? lerp(rubber,contact,pitch) : lerp(contact,destination,flight);
        const y=play<HIT ? 2-.65*pitch : (1-flight)*1.35+.72*flight+9*Math.sin(Math.PI*flight);
        ball.position.set(x,y,z);
      }
      while(pool.length<(wave?.count ?? 0)) {
        const runner=figure(`UCF runner ${pool.length+1}`,gold,0xe4e2cd,black,runners);
        pool.push(runner);
      }
      for(const [i,{root,torso,arms,legs}] of pool.entries()) {
        const age=waveTime-HIT-i*SPACING;
        root.visible=Boolean(wave) && i<wave.count && age>=0 && age<=LAP+SAFE;
        if(!root.visible) continue;
        const distance=4*clamp(age/LAP), leg=Math.min(3,Math.floor(distance));
        const a=path[leg],b=path[leg+1], [x,z]=lerp(a,b,distance-leg);
        root.position.set(x,.19,z); root.rotation.y=Math.atan2(b[0]-a[0],b[1]-a[1]);
        const stride=age<LAP ? .72*Math.sin(age*18) : 0;
        legs[0].rotation.x=stride; legs[1].rotation.x=-stride;
        arms[0].rotation.x=-.48-stride; arms[1].rotation.x=-.48+stride;
        torso.rotation.x=.17;
      }
      if(!players.visible) return;
      const brightness=lighting?.light ?? 1;
      if(light!==brightness) {
        light=brightness;
        for(const [color,material] of materials) material.color.setHex(color).multiplyScalar(.58+.42*light);
      }
      const cue=(start,duration)=>play>=start && play<start+duration ? Math.sin(Math.PI*(play-start)/duration) : 0;
      const chase=smooth((play-HIT)/(.85*(FIELD-HIT)))*(1-smooth((play-FIELD-.14)/1.23));
      for(const [i,{root,torso,arms,legs,jersey,mark,yaw}] of figures.entries()) {
        const sway=.06*Math.sin(time*2.1+i);
        const moving=i>=2 && i<=8;
        const lead=i===6+shot;
        const move=moving ? chase*(lead?1:i>=6?.15:.05) : 0;
        const [x,z]=lerp(mark,destination,move);
        root.position.x=x; root.position.z=z;
        const step=i>=2 && i<=8 && play>HIT && chase>0 ? Math.sin(play*17+i)*.56*(lead?1:.65) : 0;
        const facing=play<FIELD+.14 ? 1 : -1;
        root.rotation.y=move>.001 ? Math.atan2((destination[0]-mark[0])*facing,(destination[1]-mark[1])*facing) : yaw;
        legs[0].rotation.x=step; legs[1].rotation.x=-step;
        if(i!==10) for(const part of jersey) part.material=material((i===9)===Boolean(wave) ? gold : opponent);
        torso.rotation.z=sway;
        arms[0].rotation.x=-.44-sway-step;
        arms[1].rotation.x=.18+sway+step;
        if(i===0) arms[1].rotation.x-=2.75*cue(.35,1.55);
        if(i===1 || i===10) {torso.position.y=-.30; torso.rotation.x=.20+.14*cue(1.3,.65);}
        if(i===9) {torso.rotation.y=-.65+1.65*cue(1.06,.68); arms[1].rotation.x=-1.5-.55*cue(1.06,.68);}
      }
    };
  }

  function build(THREE,art,polygon) {
    const group=new THREE.Group();
    group.name='John Euliano Park';
    const plan=planFor(THREE,polygon);
    buildStructures(art,plan,polygon);
    const {screen,update:updateBoard}=scoreboard(THREE,art,plan.world);
    const shell=art.mesh();
    shell.name='John Euliano Park · stands, fences and lighting';
    group.add(shell,screen);
    drawGround(THREE,group,plan,shell.material);
    const aabb=new THREE.Box3().setFromObject(group);
    const bounds={x:(aabb.min.x+aabb.max.x)/2,z:(aabb.min.z+aabb.max.z)/2,
      w:aabb.max.x-aabb.min.x,d:aabb.max.z-aabb.min.z,h:aabb.max.y,targetY:3};
    const {x,y,z}=screen.position;
    const boardBounds={x,z,w:18,d:9,h:14,targetY:y,yaw:screen.rotation.y};
    const updatePlayers=lineup(THREE,group,plan.world);
    function update(state,clock,lighting,elapsed=0,reset=false) {
      updateBoard(state,clock,lighting);
      updatePlayers(state,lighting,elapsed,reset);
    }
    return {group,bounds,boardBounds,update};
  }
  const api={build};
  if(typeof window!=='undefined') window.ParkingBaseballPark=api;
  if(typeof module!=='undefined') module.exports=api;
}());
