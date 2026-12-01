/* Schematic sidewalk connections and mapped crossings from the Bounce House to Greek Park. */
'use strict';
const ParkingGreekWalk = (() => {
  const PERIOD=125, GREEN=48, GUESTS=18, PARTY_LENGTH=3.5*3600;
  const crossings=[
    {name:'Mensa Lane', osm:'2188619556', a:[400.7,-508.4], b:[395,-499]},
    {name:'East Plaza Drive', osm:'1324926447', a:[330.6,-395], b:[316.5,-402.7], signal:13},
    {name:'West Plaza Drive', osm:'1312695365', a:[212.2,-424.4], b:[196.2,-424.4], signal:56},
    {name:'Gemini Blvd at Greek Park Drive', osm:'934115761', a:[-293.2,-437.8], b:[-315.8,-424.8], signal:91},
    {name:'Greek Court', osm:'934115763', a:[-490,-527], b:[-506.3,-529.1]},
  ];
  const middle=[[[455,-580],[445,-580]],[],[[267.5,-415]],
    [[161,-427],[127,-420],[40,-385],[-111,-343],[-183,-342],[-236,-369],[-269,-411]]];
  const branches=[[[ -342.5,-462.5],crossings[4],[ -513,-496.6]],
    [[-337.5,-457.5],[-415,-457.5],[-425,-447.5],[-462.5,-447.5],[-480,-464.35]], [[-319,-429.1]]];
  const phase=(crossing,time)=>((time+crossing.signal)%PERIOD+PERIOD)%PERIOD;
  const signalAt=(crossing,time)=>crossing.signal==null?'yield':phase(crossing,time)<GREEN?'walk':'wait';
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  function pointGap(a,b,x,z) {
    const dx=b[0]-a[0],dz=b[1]-a[1];
    const f=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz)));
    return Math.hypot(x-a[0]-f*dx,z-a[1]-f*dz);
  }

  function winEvents(games,recordedFinish) {
    return games.flatMap(game=>{
      if(game.completed!==true || game.result!=='win')return [];
      const final=recordedFinish(game);
      if(!Number.isFinite(final))return [];
      return [{game,final,house:((Math.floor(final/86400)%3)+3)%3}];
    }).sort((a,b)=>b.final-a.final);
  }

  function create(houses,origin=[675,-787]) {
    const routes=new Map(), plans=new WeakMap();
    for(const house of houses) {
      const points=[...middle.flatMap((points,i)=>[...points,crossings[i]]),...branches[house.index],
        [house.door[0]+house.side*.35,house.door[1]]];
      const steps=[];
      let a=origin;
      const add=(b,crossing)=>{
        const len=distance(a,b);
        if(len>.01)steps.push({a,b,len,crossing,yaw:Math.atan2(b[0]-a[0],b[1]-a[1])});
        a=b;
      };
      for(const point of points) {
        if(Array.isArray(point)) add(point);
        else {add(point.a);add(point.b,point);}
      }
      routes.set(house.index,steps);
    }
    function plan(event) {
      if(plans.has(event)) return plans.get(event);
      const steps=routes.get(event.house);
      if(!steps) return null;
      const windows=new Map(), nextEntry=new Map();
      const walks=Array.from({length:GUESTS},(_,id)=>{
        const speed=1.14+(id%3)*.025;
        const start=event.final+3*60+Math.floor(id/3)*365+(id%3)*14;
        let clock=start;
        const legs=steps.map(step=>{
          const crossing=step.crossing, duration=step.len/speed;
          const ready=clock;
          if(crossing) {
            clock=Math.max(clock+4,nextEntry.get(crossing)??0);
            if(crossing.signal!=null && phase(crossing,clock)+duration>=GREEN-2) clock+=PERIOD-phase(crossing,clock);
            nextEntry.set(crossing,clock+4);
            if(!windows.has(crossing))windows.set(crossing,[]);
            windows.get(crossing).push([clock-24,clock+duration+24]);
          }
          const leg={...step,ready,start:clock,end:clock+duration};
          clock=leg.end;
          return leg;
        });
        return {id,start,end:clock,legs};
      });
      const start=Math.min(...walks.map(p=>p.end));
      const result={...event,steps,walks,windows,start,end:start+PARTY_LENGTH};
      plans.set(event,result);
      return result;
    }
    function at(events,time) {
      const event=events.find(e=>time>=e.final && time<e.final+5*3600);
      const trip=event && plan(event);
      if(!trip||time>=trip.end) return {party:null,walkers:[]};
      const walkers=trip.walks.flatMap(({id,start,end,legs})=>{
        if(time<start||time>=end)return [];
        const leg=legs.find(p=>time<p.end), waiting=time<leg.start;
        const f=waiting?0:(time-leg.start)/(leg.end-leg.start);
        const [ax,az]=leg.a,[bx,bz]=leg.b;
        return [{id,x:ax+(bx-ax)*f,z:az+(bz-az)*f,yaw:leg.yaw,waiting,
          crossing:waiting?null:leg.crossing, curb:waiting?leg.crossing:null,
          opacity:Math.min(1,(time-start)/4,(end-time)/3),stride:waiting?0:(time-start)*1.65}];
      });
      const party=time>=trip.start ? {game:trip.game,house:trip.house,start:trip.start,end:trip.end} : null;
      return {party,walkers};
    }
    function blocksTraffic(events,{x,z},time) {
      const event=events.find(e=>time>=e.final && time<e.final+2*3600);
      if(!event)return false;
      for(const [crossing,windows] of plan(event)?.windows??[]) {
        const {a,b}=crossing;
        if(x<Math.min(a[0],b[0])-6||x>Math.max(a[0],b[0])+6||z<Math.min(a[1],b[1])-6||z>Math.max(a[1],b[1])+6)continue;
        if(pointGap(a,b,x,z)<6 && windows.some(([start,end])=>time>=start&&time<=end)) return true;
      }
      return false;
    }
    const reserve=(x,z,margin)=>[...routes.values()].some(steps=>steps.some(({a,b})=>
      x>=Math.min(a[0],b[0])-margin-2 && x<=Math.max(a[0],b[0])+margin+2 &&
      z>=Math.min(a[1],b[1])-margin-2 && z<=Math.max(a[1],b[1])+margin+2 && pointGap(a,b,x,z)<margin+2));
    return {at,plan,routes,reserve,blocksTraffic};
  }
  return {crossings,signalAt,winEvents,create,GUESTS};
})();
if(typeof module!=='undefined') module.exports=ParkingGreekWalk;
