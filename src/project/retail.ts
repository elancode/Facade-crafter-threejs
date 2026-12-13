import type { MaterialGeometryBatcher } from '../building/geometryBatcher';
import type { ShopMatKey as Mat } from './materials';
import { seeded, type BuildingSpec } from './procedural';

// Fixture coordinates are metres from the left jamb and street, looking into the unit.
export function furnishRetail(b:MaterialGeometryBatcher<Mat>,s:BuildingSpec,left:number,front:number,w:number,depth:number,ceiling:number){
  const rng=seeded(s.seed+Math.round(w*113)),floor=.06;
  const back=Math.min(depth-.33,6.25),mid=w/2,wide=w>=5.5,deep=back>=4.6;
  const pos=(x:number,y:number,z:number):[number,number,number]=>[left+x,y,front-z];
  function box(m:Mat,x:number,y:number,z:number,width:number,height:number,d:number){
    b.addBox(m,left+x,y,front-z-d,left+x+width,y+height,front-z);
  }
  function round(m:Mat,x:number,y:number,z:number,r:number,h:number,top=r){
    b.addCylinder(m,left+x,y,y+h,front-z,r,top,10);
  }
  function ball(m:Mat,x:number,y:number,z:number,r:number){
    b.addSphere(m,left+x,y,front-z,r,8,6);
  }
  function bar(m:Mat,x:number,y:number,z:number,X:number,Y:number,Z:number,r:number){
    b.addOrientedCylinder(m,pos(x,y,z),pos(X,Y,Z),r,r,7);
  }
  const palette:Mat[]=['denim','flowerRed','pastryGold','bottleGreen','porcelain','rose','iron'];
  const pick=()=>palette[Math.floor(rng()*palette.length)];
  const shop=s.business;
  const food=shop==='Bakery'||shop==='Patisserie'||shop==='Deli';
  const clinical=shop==='Pharmacy'||shop==='Convenience store';
  const rear:Mat=clinical?'porcelain':shop==='Bookstore'?'counterWood':shop==='Patisserie'?'rose':'interiorWall';
  box(rear,0,floor,back,w,ceiling-floor,.09);
  for(const x of [0,w-.07])box('interiorWall',x,floor,.28,.07,ceiling-floor,back-.28);
  // Service ceiling and visible fixtures, sized for the room.
  const lid=Math.min(ceiling-.1,2.95);
  box('interiorCeiling',.07,lid,.15,w-.14,.07,back-.15);
  if(clinical){
    for(let z=.8;z<back-.2;z+=1.45)box('coolLight',.32,lid-.05,z,w-.64,.05,.19);
  }else{
    const count=Math.max(2,Math.floor(w/1.55));
    const z=deep?back-2:back-1.25;
    for(let i=0;i<count;i++){
      const x=w*(i+.5)/count;
      round('iron',x,2.33,z,.012,lid-2.33);
      round(food?'brass':'iron',x,2.13,z,.19,.2,.055);
      round('warmGlow',x,2.11,z,.145,.02);
    }
  }
  const shelfLeft=.22,shelfWidth=w-.44;
  const units=Math.max(2,Math.min(8,Math.floor(shelfWidth/1.04))),pitch=shelfWidth/units;
  const counterZ=back-(deep?2.12:1.59);
  const frontDisplay=deep&&wide;
  function register(x:number,z:number,y:number){
    box('iron',x-.14,y,z,.28,.035,.2);
    box('steel',x-.035,y+.035,z+.06,.07,.19,.07);
    box('iron',x-.21,y+.16,z+.035,.42,.25,.045);
    box('denim',x-.185,y+.18,z+.029,.37,.21,.006);
  }
  function table(x:number,z:number,length:number,d:number,y=.76){
    for(const u of [x+.06,x+length-.12])for(const v of [z+.05,z+d-.11])
      box('iron',u,floor,v,.06,y-floor-.07,.06);
    box('accentWood',x,y-.07,z,length,.07,d);
  }
  function carton(x:number,y:number,z:number,m:Mat,h:number){
    box('porcelain',x,y,z,.105,h,.11);
    box(m,x,y+.035,z-.004,.105,h*.28,.005);
    box(m,x+.012,y+h-.035,z-.004,.05,.012,.005);
  }
  function cross(x:number,y:number,z:number,size:number){
    const a=size/3;
    box('mint',x-a/2,y-size/2,z,a,size,.045);
    for(const u of [x-size/2,x+a/2])box('mint',u,y-a/2,z,a,a,.045);
  }
  if(shop==='Pharmacy'){
    // Low prescription stations with privacy screens and a central drawer bank.
    const n=Math.min(3,Math.max(1,Math.floor((w-1)/2)));
    const span=Math.min(w-1.05,n*2.12),start=(w-span)/2;
    box('mint',.07,2.08,back-.1,w-.14,.55,.1);
    box('porcelain',mid-.255,2.10,back-.14,.51,.51,.04);
    cross(mid,2.355,back-.185,.41);
    for(let i=0;i<units;i++){
      const x=shelfLeft+i*pitch;
      if(i===Math.floor(units/2)){
        for(let j=0;j<9;j++)for(let k=0;k<3;k++){
          const u=x+k*pitch/3,y=.07+j*.22;
          box('porcelain',u,y,back-.35,pitch/3-.012,.212,.35);
          box('steel',u+.06,y+.09,back-.38,pitch/3-.12,.037,.03);
        }
      }else for(let j=0;j<5;j++){
        const y=.19+j*.38;
        box('porcelain',x,y-.05,back-.34,pitch,.05,.34);
        const color:Mat=j%2?'denim':'mint';
        for(let k=0;k<Math.min(13,Math.floor((pitch-.05)/.13));k++)
          carton(x+.03+k*.13,y,back-.29,k%4===3?'flowerRed':color,.19+.095*rng());
      }
    }
    box('porcelain',start,floor,counterZ,span,.93,.62);
    box('mint',start,.77,counterZ-.018,span,.10,.018);
    box('counterTop',start-.04,.99,counterZ-.04,span+.08,.07,.7);
    for(let i=0;i<n;i++){
      const x=start+i*span/n;
      register(x+.32,counterZ+.2,1.06);
      if(i>0)box('vitrineGlass',x,1.06,counterZ,.018,.68,.56);
      cross(x+span/n*.5,.47,counterZ-.05,.38);
    }
    if(frontDisplay){
      for(const x of [.2,w-1.43]){
        box('porcelain',x,floor,.44,1.23,.49,.58);
        for(const u of [x+.005,x+1.19])box("steel",u,.55,.68,.035,.54,.047);
        for(let j=0;j<3;j++){
          const y=.60+j*.27;
          box('mint',x,y-.05,.44,1.23,.05,.55-j*.12);
          for(let k=0;k<9;k++)carton(x+.05+k*.128,y,.50,k%3?'denim':'mint',.19);
        }
      }
    }
    return;
  }

  if(shop==='Clothing store'){
    // Storefront forms stand on plinths. Each rail carries separate hangers and garments.
    function mannequin(x:number,z:number,m:Mat,dress:boolean){
      round('counterTop',x,floor,z,.35,.15);
      for(const side of [-1,1]){
        bar(dress?'porcelain':'denim',x+side*.105,1.06,z,x+side*.14,.25,z,.073);
        box('iron',x+side*.14-.072,.21,z-.16,.144,.09,.235);
        bar(m,x+side*.19,1.59,z,x+side*.285,1.28,z,.071);
        bar('porcelain',x+side*.285,1.28,z,x+side*.31,1.01,z-.05,.045);
        ball('porcelain',x+side*.31,1.01,z-.05,.053);
      }
      round(m,x,1.01,z,.19,.26,.153);
      round(m,x,1.27,z,.153,.33,.225);
      round(m,x,1.60,z,.225,.075,.083);
      if(dress)round(m,x,.72,z,.295,.49,.16);
      round('brass',x,1.18,z,.18,.042,.17);
      round('porcelain',x,1.67,z,.068,.135);
      ball('porcelain',x,1.895,z,.143);
    }
    function rack(x:number,z:number,length:number){
      for(const u of [x,x+length]){
        box('iron',u-.055,floor,z-.29,.11,.05,.58);
        bar('brass',u,.11,z,u,1.91,z,.025);
      }
      bar('brass',x,1.91,z,x+length,1.91,z,.026);
      let m=pick();
      for(let u=x+.115;u<x+length-.07;u+=.122){
        if(rng()<.32)m=pick();
        bar('steel',u,1.91,z,u,1.775,z,.012);
        for(const side of [-1,1])bar('accentWood',u,1.775,z,u,1.65,z+side*.225,.019);
        const y=.60+rng()*.33;
        box(m,u-.045,y,z-.205,.09,1.67-y,.41);
        box(m,u-.045,1.22,z-.265,.09,.38,.53);
        box(m,u-.043,1.66,z-.10,.086,.09,.2);
      }
    }
    const fitting=Math.min(1.5,w*.31);
    box('accentWood',w-fitting-.17,floor,back-1.14,.07,2.29,1.14);
    box('accentWood',w-fitting-.17,2.35,back-1.14,fitting+.10,.09,1.14);
    for(let j=0;j<16;j++)box('rose',w-fitting-.1+j*fitting/16,.12,back-1.1+j%2*.035,fitting/16,2.23,.065);
    rack(.36,back-.56,Math.min(w-fitting-.92,4.3));
    if(wide&&deep)rack(w-2.05,back-2.36,1.54);
    mannequin(.63,.78,'flowerRed',true);
    if(wide)mannequin(1.38,.94,'denim',false);
    if(frontDisplay){
      const x=w-1.8;
      table(x,.48,1.55,.79);
      for(let i=0;i<3;i++)for(let j=0;j<4;j++)
        box([ 'rose','denim','porcelain' ][i] as Mat,x+.07+i*.495,.76+j*.072,.62,.42,.069,.46);
    }
    return;
  }
  if(shop==='Bookstore'){
    for(let i=0;i<=units;i++)
      box('counterWood',shelfLeft+i*pitch-.033,floor,back-.39,.066,2.61,.39);
    for(let j=0;j<7;j++){
      const y=.17+j*.365;
      box('accentWood',shelfLeft,y-.055,back-.38,shelfWidth,.055,.38);
      for(let i=0;i<units;i++){
        const right=shelfLeft+(i+1)*pitch-.04;
        for(let x=shelfLeft+i*pitch+.04;x<right-.10;){
          const width=.054+.045*rng();
          box(pick(),x,y,back-.31,width,.20+.10*rng(),.25);
          box('brass',x,y+.142,back-.315,width,.013,.005);
          x+=width+.004;
        }
      }
    }
    if(frontDisplay)for(const start of [.28,w-1.74]){
      table(start,.49,1.46,.76,.63);
      for(let row=0;row<3;row++){
        const y=.63+row*.23,z=.54+row*.21;
        if(row)box('counterWood',start,.63,z,1.46,row*.23,.21);
        for(let k=0;k<5;k++){
          const u=start+.045+.282*k;
          box(pick(),u,y,z,.235,.324,.054);
          box('porcelain',u+.022,y+.21,z-.005,.19,.043,.005);
          box('brass',u+.06,y+.17,z-.005,.115,.015,.005);
        }
      }
    }
    const length=Math.min(2.65,w-.98),x=mid-length/2,z=deep?back*.42:1.10;
    table(x,z,length,.88);
    for(let k=0;k<Math.floor(length/.34);k++)for(let row=0;row<2;row++){
      const color=pick(),u=x+.08+k*.34,v=z+.06+row*.41;
      const n=2+Math.floor(rng()*5);
      for(let j=0;j<n;j++){
        box('porcelain',u,.76+j*.05,v,.245,.04,.31);
        box(color,u-.007,.80+j*.05,v-.007,.26,.01,.324);
      }
    }
    return;
  }
  if(shop==='Convenience store'){
    for(let i=0;i<units;i++){
      const x=shelfLeft+i*pitch;
      box('iron',x,floor,back-.42,pitch,2.31,.42);
      box('coolLight',x+.035,2.14,back-.45,pitch-.07,.17,.03);
      for(let j=0;j<5;j++){
        const y=.26+.37*j;
        box('steel',x+.023,y-.04,back-.72,pitch-.046,.04,.3);
        const m=pick();
        for(let k=0;k<Math.min(10,Math.floor((pitch-.11)/.136));k++){
          const u=x+.118+.136*k;
          round(m,u,y,back-.57,.054,.205);
          round('porcelain',u,y+.205,back-.57,.054,.05,.025);
          round(m,u,y+.255,back-.57,.028,.028);
        }
      }
      box('vitrineGlass',x+.036,.15,back-.75,pitch-.072,1.985,.012);
      box('steel',x,.15,back-.75,.036,1.985,.33);
      box('iron',x+.07,.98,back-.80,.04,.44,.05);
    }
    if(frontDisplay)for(const x of [.28,w-1.43]){
      box('porcelain',x,floor,1,1.15,1.32,.46);
      for(let j=0;j<4;j++){
        const y=.24+j*.29;
        box('pastryGold',x,y-.05,.71,1.15,.05,.29);
        for(let i=0;i<6;i++)box(pick(),x+.04+i*.18,y,.76,.155,.213,.17);
      }
    }
    return;
  }
  if(shop==='Market'){
    const crates=(x:number,z:number,n:number,base:number)=>{
      for(let i=0;i<n;i++){
        const u=x+.64*i,m:Mat=([ 'flowerRed','pastryGold','bottleGreen','bottleAmber' ] as const)[i%4];
        box('accentWood',u,floor,z,.61,base-floor,.59);
        for(const v of [z,z+.55])box('rattan',u,base,v,.61,.095,.04);
        for(const v of [u,u+.574])box('counterWood',v,base,z+.04,.036,.12,.51);
        for(let row=0;row<3;row++)for(let j=0;j<4;j++)
          ball(m,u+.103+j*.135,base+.067,z+.13+row*.162,.067);
        for(let j=0;j<3;j++)ball(m,u+.17+j*.135,base+.151,z+.211,.068);
      }
    };
    const n=Math.min(12,Math.floor((w-.38)/.64));
    for(let i=0;i<(deep?3:2);i++)crates(.20,back-.66-i*.65,n,1.29-.33*i);
    if(frontDisplay){crates(.22,.40,2,.61);crates(w-1.5,.40,2,.61);}
    return;
  }
  if(shop==='Bakery'){
    if(frontDisplay)for(const start of [.28,w-1.74]){
      table(start,.49,1.46,.81,.70);
      for(let tier=0;tier<2;tier++){
        const y=.7+tier*.42;
        if(tier){
          for(const u of [start,start+1.41])box('brass',u,.7,.49,.05,.37,.81);
          box('counterWood',start,y-.05,.49,1.46,.05,.81);
        }
        for(let j=0;j<3;j++)for(let k=0;k<4;k++){
          const x=start+.21+k*.34,z=.63+j*.26;
          bar(tier?'rattan':'pastryGold',x-.07,y+.102,z,x+.07,y+.102,z,.102);
          for(const dx of [-.07,.07])ball(tier?'rattan':'pastryGold',x+dx,y+.102,z,.102);
        }
      }
    }
    // Three tiers of loaves and a separate island of baguettes.
    for(let j=0;j<3;j++){
      const y=.62+j*.51;
      box('counterWood',.19,y-.07,back-.52,w-.38,.07,.52);
      for(let x=.43;x<w-.35;x+=.42){
        bar('pastryGold',x,y+.12,back-.37,x,y+.12,back-.15,.12);
        for(let k=0;k<3;k++)bar('rattan',x-.055,y+.23,back-.34+.075*k,x+.055,y+.23,back-.34+.075*k,.012);
      }
    }
    const x=.36;
    table(x,counterZ,w-.72,.69,.86);
    for(let u=x+.25;u<w-.62;u+=.58){
      round('rattan',u,.86,counterZ+.32,.145,.30,.19);
      for(let i=-1;i<=1;i++)bar('pastryGold',u+i*.098,1.10,counterZ+.32,u+i*.17,1.61+.18*rng(),counterZ+.36,.045);
    }
    return;
  }
  // Pâtisserie uses a tiered cake case. Deli has a low cold well and hanging utensils.
  const cake=shop==='Patisserie',length=w-.62;
  const trim:Mat=cake?'brass':'steel';
  box(cake?'porcelain':'steel',.31,floor,counterZ,length,.51,.84);
  box(trim,.31,.57,counterZ,length,.05,.84);
  const top=cake?1.44:1.22;
  for(const x of [.31,w-.35])box(trim,x,.62,counterZ,.04,top-.62,.84);
  box('vitrineGlass',.35,.62,counterZ,length-.08,top-.62,.014);
  box('vitrineGlass',.35,top,counterZ,length-.08,.025,.84);
  box('warmGlow',.35,top-.035,counterZ+.02,length-.08,.035,.04);
  if(cake){
    box('counterTop',.35,.99,counterZ+.035,length-.08,.035,.70);
    for(let j=0;j<2;j++)for(let x=.56;x<w-.54;x+=.41){
      const y=j?1.025:.62;
      round('porcelain',x,y,counterZ+.35,.178,.023);
      round(rng()<.34?'counterWood':j?'rose':'pastryGold',x,y+.023,counterZ+.35,.146,.144);
      round('porcelain',x,y+.167,counterZ+.35,.15,.035);
      for(let k=-1;k<=1;k++)ball('flowerRed',x+k*.07,y+.236,counterZ+.35,.034);
    }
    for(let x=.38;x<w-.3;x+=.46)box('brass',x,.06,back-.03,.018,2.72,.03);
  }else{
    for(let x=.65;x<w-.64;x+=.59){
      box('porcelain',x-.27,.62,counterZ+.08,.54,.14,.62);
      const color:Mat=rng()<.4?'pastryGold':rng()<.5?'bottleGreen':'flowerRed';
      for(let i=0;i<3;i++)for(let j=0;j<3;j++)
        ball(color,x-.148+i*.148,.81,counterZ+.22+j*.16,.072);
      const bottom=1.69+.28*rng();
      round('bottleAmber',x,bottom,back-.24,.088,2.28-bottom);
      for(const y of [bottom+.04,2.22])round('rattan',x,y,back-.24,.09,.016);
      round('iron',x,2.28,back-.24,.009,.11);
    }
    bar('steel',.07,2.39,back-.24,w-.07,2.39,back-.24,.024);
  }
}
