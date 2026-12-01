/* Seekable, illustrative swan-boat traffic on the mapped Lake Eola shoreline. */
'use strict';
const ParkingEola = (() => {
  const STEP=60, DAY=86400, OPEN=10*3600, RETURN=17.75*3600, CLOSE=19*3600, CLEAR=13;
  // Illustrative west-shore rental pier. The same deck segments drive the renderer and navigation.
  const dockWalk=[[[1153,503],[1172,518],4.4],[[1172,518],[1253,518],5]];
  const berths=[-1,1].flatMap(side=>Array.from({length:5},(_,i)=>({x:1190+i*14,z:518+side*14,side,yaw:side<0?0:Math.PI})));
  const bridge=[[1486.1,662.1],[1502,650.4],[1527.8,692.5]];
  const clamp=t=>Math.max(0,Math.min(1,t));
  const lerp=(a,b,t)=>a+(b-a)*t;
  const gap=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

  function pointSegment([x,z],[a,b],[c,d]) {
    const dx=c-a,dz=d-b;
    const t=clamp(((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz||1));
    return Math.hypot(x-a-dx*t,z-b-dz*t);
  }
  function inside(outline,[x,z]) {
    let hit=false;
    for(let i=0,j=outline.length-1;i<outline.length;j=i++) {
      const [a,b]=outline[i], [c,d]=outline[j];
      if((b>z)!==(d>z) && x<a+(c-a)*(z-b)/(d-b)) hit=!hit;
    }
    return hit;
  }
  function edgeDistance(outline,p) {
    return Math.min(...outline.map((a,i)=>pointSegment(p,a,outline[(i+1)%outline.length])));
  }
  function clearance(data,p) {
    if(!inside(data.lake,p)||inside(data.island,p)) return -1;
    return Math.min(edgeDistance(data.lake,p),edgeDistance(data.island,p),edgeDistance(data.pier,p),
      gap(data.fountain,p)-21,...dockWalk.map(([a,b,w])=>pointSegment(p,a,b)-w/2),
      pointSegment(p,bridge[0],bridge[1])-2,pointSegment(p,bridge[1],bridge[2])-2);
  }

  // The entire two-boat time interval, not just endpoints: closest point of the relative segment to zero.
  function sweepGap(a,b,c,d) {
    const x=a.x-c.x,z=a.z-c.z, dx=b.x-d.x-x, dz=b.z-d.z-z;
    const t=clamp(-(x*dx+z*dz)/(dx*dx+dz*dz||1));
    return Math.hypot(x+dx*t,z+dz*t);
  }
  function random(seed) {
    return ()=>{
      let v=seed+=0x6d2b79f5;
      v=Math.imul(v^(v>>>15),v|1); v^=v+Math.imul(v^(v>>>7),v|61);
      return ((v^(v>>>14))>>>0)/4294967296;
    };
  }

  function create(data) {
    const nodes=[], grid=new Map(), stride=14;
    const moorings=new Set(berths.map(({x,z})=>`${x}/${z}`));
    const xs=data.lake.map(p=>p[0]), zs=data.lake.map(p=>p[1]);
    for(let x=Math.ceil(Math.min(...xs)/stride);x<=Math.max(...xs)/stride;x++)
      for(let z=Math.ceil(Math.min(...zs)/stride);z<=Math.max(...zs)/stride;z++) {
        const p=[x*stride,z*stride];
        if(moorings.has(p.join('/'))||clearance(data,p)<10) continue;
        const node={i:nodes.length,gx:x,gz:z,x:p[0],z:p[1],neighbors:[]};
        nodes.push(node); grid.set(`${x}/${z}`,node);
      }
    for(const a of nodes) for(let dx=-1;dx<=1;dx++) for(let dz=-1;dz<=1;dz++) {
      if(!dx&&!dz) continue;
      const b=grid.get(`${a.gx+dx}/${a.gz+dz}`);
      if(b&&[.25,.5,.75].every(t=>clearance(data,[lerp(a.x,b.x,t),lerp(a.z,b.z,t)])>=10)) a.neighbors.push(b);
    }
    const connected=new Set([nodes[0]]), queue=[nodes[0]];
    for(let i=0;i<queue.length;i++) for(const b of queue[i].neighbors) if(!connected.has(b)) {connected.add(b);queue.push(b);}
    const homes=berths.map(({x,z,side},owner)=>{
      let previous=grid.get(`${x/stride}/${(z+side*14)/stride}`);
      for(const distance of [7,3,0]) {
        const node={i:nodes.length,x,z:z+side*distance,owner,neighbors:[]};
        if(previous) {previous.neighbors.push(node);node.neighbors.push(previous);}
        nodes.push(node);
        previous=node;
      }
      return previous;
    });
    const distances=new Map(), days=new Map();
    function ranks(goal) {
      if(distances.has(goal)) return distances.get(goal);
      const cost=new Uint16Array(nodes.length).fill(65535), pending=[goal]; cost[goal.i]=0;
      for(let i=0;i<pending.length;i++) {
        const a=pending[i];
        for(const b of a.neighbors) if(cost[b.i]===65535) {cost[b.i]=cost[a.i]+1; pending.push(b);}
      }
      distances.set(goal,cost);
      return cost;
    }

    function plan(day) {
      if(days.has(day)) return days.get(day);
      const fleet=[];
      const horizon=(CLOSE-OPEN)/STEP;
      for(const [boat,home] of homes.entries()) {
        let route;
        for(let attempt=0;attempt<12;attempt++) {
          const rng=random(day*1777+boat*113+attempt*37);
          const launch=boat*3+attempt*3+Math.floor(rng()*3);
          // Spread the closing fleet across dusk; keep enough time for a crossing and a careful approach.
          const returning=(RETURN-OPEN)/STEP+boat*4+Math.floor(rng()*5);
          let a=home, previous=a, goal, costs;
          const path=[a];
          for(let i=1;i<=horizon;i++) {
            if(i<=launch || (i>=returning&&a===home)) {path.push(a);continue;}
            if(i===returning) {
              goal=home;
              costs=ranks(goal);
            } else if(i<returning && (!goal||a===goal||i%37===0)) {
              // Waypoints are seeded across the whole navigable surface, not fixed laps.
              for(let pick=0;pick<8;pick++) {
                goal=queue[Math.floor(rng()*queue.length)];
                if(Math.hypot(a.x-goal.x,a.z-goal.z)>95) break;
              }
              costs=ranks(goal);
            }
            let winner, best=Infinity;
            for(const b of [...a.neighbors,a]) {
              if(b.owner!==undefined && b.owner!==boat) continue;
              if(i<returning && b===home && a!==home) continue;
              // Also reserve slips of boats that have not been planned yet or never launch.
              if(a.x<1270&&a.z<560&&homes.some((p,j)=>j!==boat&&pointSegment([p.x,p.z],[a.x,a.z],[b.x,b.z])<CLEAR)) continue;
              if(fleet.some(p=>sweepGap(a,b,p.path[i-1],p.path[i])<CLEAR)) continue;
              const dx=b.x-a.x,dz=b.z-a.z, px=a.x-previous.x,pz=a.z-previous.z;
              const dir=(dx*px+dz*pz)/(Math.hypot(dx,dz)*Math.hypot(px,pz)||1);
              const score=costs[b.i]*1.34-dir*.56+rng()*.54+(b===a?.6:0);
              if(score<best) {winner=b;best=score;}
            }
            if(!winner) break;
            previous=a; a=winner; path.push(a);
          }
          if(path.length===horizon+1 && a===home && path.some(p=>p!==home)) {route={path,returning};break;}
        }
        // A boat stays moored rather than appearing on the water with no safe route home.
        fleet.push(route??{path:Array(horizon+1).fill(home),returning:0});
      }
      if(days.size===3) days.delete(days.keys().next().value);
      days.set(day,fleet);
      return fleet;
    }

    function at(clock) {
      if(!Number.isFinite(clock)) return [];
      const day=Math.floor(clock/DAY), weekday=((day+4)%7+7)%7, face=clock-day*DAY;
      if(weekday===1||face<OPEN||face>=CLOSE) return berths.map(({x,z,yaw},id)=>({id,x,z,yaw,moving:false,docked:true,speed:0}));
      const clockStep=(face-OPEN)/STEP, i=Math.floor(clockStep), t=clockStep-i;
      return plan(day).map(({path:p,returning},id)=>{
        const a=p[i],b=p[i+1], prev=p[Math.max(0,i-1)], next=p[Math.min(p.length-1,i+2)];
        const dx=lerp(b.x-prev.x,next.x-a.x,t), dz=lerp(b.z-prev.z,next.z-a.z,t);
        const docked=a===b&&a===homes[id], inSlip=a.owner===id||b.owner===id;
        const yaw=docked||inSlip ? berths[id].yaw : Math.atan2(dx,dz);
        return {id,x:lerp(a.x,b.x,t),z:lerp(a.z,b.z,t),yaw,moving:a!==b,docked,speed:Math.hypot(a.x-b.x,a.z-b.z),
          ...(docked?{}:{returning:i+1>=returning})};
      });
    }
    return {at,nav:queue};
  }
  return {create,clearance,sweepGap,STEP,inside,edgeDistance,dockWalk,berths,bridge};
})();
if(typeof module!=='undefined') module.exports=ParkingEola;
