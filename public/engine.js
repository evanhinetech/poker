/* ENGINE: pure game logic, shared by the server (server.js) and the browser.
   Easy places to change things are in CONFIG: chip colours and values, blinds, buy-in. */
const CONFIG = {
  chips: [ // biggest first
    {key:'k', name:'Black', value:10000, color:'#1c1c1e', edge:'#e9e4d8'},
    {key:'b', name:'Blue',  value:5000,  color:'#1f5fbf', edge:'#ffffff'},
    {key:'g', name:'Green', value:2500,  color:'#1e8a4c', edge:'#ffffff'},
    {key:'r', name:'Red',   value:1000,  color:'#c62a2a', edge:'#ffffff'},
    {key:'w', name:'White', value:500,   color:'#ffffff', edge:'#8a8f98'},
  ],
  blinds: [[500,1000],[1000,2000],[2500,5000],[5000,10000]],
  buyInChips: 100000, buyInPounds: 100000, // £100,000 buy-in = 100,000 chips (1 chip = £1)
  startingStack: {k:5, b:4, g:6, r:10, w:10}, // = 100,000
  maxSeats: 9,
  decks: 2, // how many 52-card decks are shuffled together each hand (2 = up to 8 of the same rank)
};
// Smallest chip value: every bet is a multiple of this.
const UNIT=Math.min(...CONFIG.chips.map(c=>c.value));
// Numbers for people: 1,250,000 (full) or 100k / 1.5M (short, for chip labels).
const fmt=n=>Number(n).toLocaleString('en-GB');
const fmtShort=n=>n>=1e6?+(n/1e6).toFixed(2)+'M':n>=1e3?+(n/1e3).toFixed(1)+'k':String(n);
const RANKS='23456789TJQKA';
const HANDS=['High card','Pair','Two pair','Three of a kind','Straight','Flush','Full house','Four of a kind','Straight flush','Five of a kind'];
const DEN=CONFIG.chips.map(c=>[c.key,c.value]);
const BETTING=['preflop','flop','turn','river'];
const val=st=>DEN.reduce((a,[k,v])=>a+((st&&st[k])||0)*v,0);
const count=st=>DEN.reduce((a,[k])=>a+((st&&st[k])||0),0);
function emptyStack(){return Object.fromEntries(DEN.map(([k])=>[k,0]))}
function greedy(st,rem){const t={};for(const [k,v] of DEN){const n=Math.min(st[k]||0,Math.floor(rem/v));if(n){st[k]-=n;t[k]=n;rem-=n*v}}return [t,rem]}
function change(v){let rem=v;const out={};for(const [k,d] of DEN){if(d>=v)continue;const n=Math.floor(rem/d);if(n){out[k]=n;rem-=n*d}}return out}
// Swap one chip for smaller ones of a chosen colour ("to"). Only swapping down is allowed.
// If it doesn't divide evenly (25 into 10s) the rest comes as the next smaller chips.
function swapDown(st,key,to){const v=(DEN.find(d=>d[0]===key)||[])[1],tv=(DEN.find(d=>d[0]===to)||[])[1];
  if(!v||!tv||tv>=v||!(st[key]>0))return false;st[key]--;st[to]=(st[to]||0)+Math.floor(v/tv);
  let r=v%tv;for(const [k,d] of DEN){if(d>=tv)continue;const n=Math.floor(r/d);if(n){st[k]=(st[k]||0)+n;r-=n*d}}return true}
// What one chip swaps into, for the swap buttons: e.g. swapResult('g','r') -> {r:2,w:1}
function swapResult(key,to){const st={...emptyStack(),[key]:1};swapDown(st,key,to);delete st[key];for(const k in st)if(!st[k])delete st[k];return st}
function breakChip(st,key){const v=DEN.find(d=>d[0]===key)[1];if(!(st[key]>0)||v===DEN[DEN.length-1][1])return false;st[key]--;const c=change(v);for(const k in c)st[k]=(st[k]||0)+c[k];return true}
// Pay an amount from a stack using the largest chips first (the house chip rule),
// breaking a bigger chip into change only when the exact amount can't be made.
function payFrom(stack,amt){
  const st={...emptyStack(),...stack},paid={};let rem=amt,swaps=0;
  for(let g=0;rem>0&&g<60;g++){
    const [t,r]=greedy(st,rem);for(const k in t)paid[k]=(paid[k]||0)+t[k];rem=r;
    if(rem>0){const big=[...DEN].reverse().find(([k,v])=>(st[k]||0)>0&&v>rem);if(!big)break;breakChip(st,big[0]);swaps++}
  }
  return {stack:st,paid,swaps,short:rem};
}
function addTo(stack,amt){const st={...emptyStack(),...stack};for(const [k,v] of DEN){const n=Math.floor(amt/v);st[k]+=n;amt-=n*v}return st}
function subStack(a,b){const st={...emptyStack(),...a};for(const k in b){st[k]-=b[k];if(st[k]<0)return null}return st}
// The swap rule applied to a bet built by clicking: if the same total can be paid with
// fewer, bigger chips from the stack, use those instead.
function applySwapRule(stack,pile){const amt=val(pile);const [t,r]=greedy({...stack},amt);return (r===0&&count(t)<count(pile))?t:pile}

function newDeck(rand){const d=[];for(let n=0;n<(CONFIG.decks||1);n++)for(const r of RANKS)for(const s of 'shdc')d.push(r+s);for(let i=d.length-1;i>0;i--){const j=Math.floor(rand()*(i+1));[d[i],d[j]]=[d[j],d[i]]}return d}
function score5(cs){
  const rs=cs.map(c=>RANKS.indexOf(c[0])).sort((a,b)=>b-a);
  const flush=cs.every(c=>c[1]===cs[0][1]);
  const cnt={};rs.forEach(r=>cnt[r]=(cnt[r]||0)+1);
  const gs=Object.entries(cnt).map(([r,n])=>[n,+r]).sort((a,b)=>b[0]-a[0]||b[1]-a[1]);
  const u=[...new Set(rs)];let sh=-1;
  if(u.length===5){if(u[0]-u[4]===4)sh=u[0];else if(u.join()==='12,3,2,1,0')sh=3}
  let cat,tb;
  if(gs[0][0]===5){cat=9;tb=[gs[0][1]]} // only possible with more than one deck
  else if(sh>=0&&flush){cat=8;tb=[sh]}else if(gs[0][0]===4){cat=7;tb=gs.map(g=>g[1])}
  else if(gs[0][0]===3&&gs[1][0]===2){cat=6;tb=gs.map(g=>g[1])}else if(flush){cat=5;tb=rs}
  else if(sh>=0){cat=4;tb=[sh]}else if(gs[0][0]===3){cat=3;tb=gs.map(g=>g[1])}
  else if(gs[0][0]===2&&gs[1][0]===2){cat=2;tb=gs.map(g=>g[1])}else if(gs[0][0]===2){cat=1;tb=gs.map(g=>g[1])}
  else{cat=0;tb=rs}
  let s=cat;for(let i=0;i<5;i++)s=s*13+(tb[i]||0);return {score:s,cat,tb,cards:cs};
}
function best7(cards){let best=null;const n=cards.length;
  for(let a=0;a<n;a++)for(let b=a+1;b<n;b++){const five=cards.filter((_,i)=>i!==a&&i!==b);if(five.length!==5)continue;const r=score5(five);if(!best||r.score>best.score)best=r}
  if(!best)best=score5(cards);return {score:best.score,cat:best.cat,name:HANDS[best.cat],detail:describe(best),five:showFive(best)}}
function showFive(b){const SU={s:'♠',h:'♥',d:'♦',c:'♣'};return [...b.cards].sort((x,y)=>RANKS.indexOf(y[0])-RANKS.indexOf(x[0])).map(c=>(c[0]==='T'?'10':c[0])+SU[c[1]]).join(' ')}
// Plain-English description of a hand, with the kicker that decides ties.
function describe(b){const R_=i=>'23456789TJQKA'[i].replace('T','10'),t=b.tb,k=i=>' with '+R_(t[i])+' kicker';
  switch(b.cat){case 0:return R_(t[0])+' high';case 1:return 'Pair of '+R_(t[0])+'s, kickers '+[1,2,3].map(i=>R_(t[i])).join(' ');case 2:return 'Two pair, '+R_(t[0])+'s and '+R_(t[1])+'s'+k(2);
  case 3:return 'Three '+R_(t[0])+'s'+k(1);case 4:return 'Straight, '+R_(t[0])+' high';case 5:return 'Flush, '+R_(t[0])+' high';
  case 6:return 'Full house, '+R_(t[0])+'s over '+R_(t[1])+'s';case 7:return 'Four '+R_(t[0])+'s'+k(1);case 8:return 'Straight flush, '+R_(t[0])+' high';default:return 'Five '+R_(t[0])+'s'}}

const P=(S,id)=>S.players.find(p=>p.id===id);
const inHand=p=>p.status==='active'||p.status==='allin';
const canAct=p=>p.status==='active';
function orderAfter(S,id,pred){const ps=S.players,i=ps.findIndex(p=>p.id===id),out=[];for(let k=1;k<=ps.length;k++){const p=ps[(i+k+ps.length)%ps.length];if(pred(p))out.push(p.id)}return out}
function log(S,msg){S.log=[...(S.log||[]),msg].slice(-40)}
function newTable(hostId){return {v:1,hostId,level:0,blinds:CONFIG.blinds[0],handNo:0,step:0,stage:'idle',players:[],left:[],dealerId:null,board:[],queue:[],toAct:null,currentBet:0,betMade:false,allinOrder:[],showOrder:[],results:[],log:['Table opened.'],startStacks:{}}}

// Bring seat sign-ups into the table state. Leaving and rebuys only happen between hands.
function syncSeats(S,seats,between){
  for(const id in seats){const s=seats[id];let p=P(S,id);
    if(!p&&!s.leave&&S.players.length<CONFIG.maxSeats){
      p={id,name:String(s.name||'Player').slice(0,20),chips:{...CONFIG.startingStack},buyins:1,rebuysDone:s.rebuys||0,changeDone:s.change?s.change.id:null,status:'out',bet:0,total:0,shown:null,hand:null,enc:null};
      S.players.push(p);log(S,p.name+' sat down with '+fmt(val(p.chips))+' chips.');}
    if(!p)continue;
    if(s.name&&p.name!==String(s.name).slice(0,20))p.name=String(s.name).slice(0,20);
    if(s.change&&s.change.id!==p.changeDone){p.changeDone=s.change.id;if(s.change.to?swapDown(p.chips,s.change.key,s.change.to):breakChip(p.chips,s.change.key))log(S,p.name+' changed a '+CONFIG.chips.find(c=>c.key===s.change.key).name.toLowerCase()+' chip for smaller ones.')}
    // A rebuy only counts if the player has lost all their chips.
    if(between&&(s.rebuys||0)>p.rebuysDone){let did=false;while(p.rebuysDone<s.rebuys){p.rebuysDone++;if(val(p.chips)===0){did=true;p.buyins++;for(const k in CONFIG.startingStack)p.chips[k]=(p.chips[k]||0)+CONFIG.startingStack[k]}}
      if(did)log(S,p.name+' bought in again (now '+p.buyins+' buy-ins).')}
  }
  if(between){for(const p of S.players)if(p.ai&&val(p.chips)===0){p.chips={...CONFIG.startingStack};p.buyins++;log(S,p.name+' rebought.')}
  S.players=S.players.filter(p=>{const s=seats[p.id];if(p.ai||(s&&!s.leave))return true;
    S.left=[...(S.left||[]),{name:p.name,buyins:p.buyins,chips:val(p.chips)}];log(S,p.name+' left the table with '+fmt(val(p.chips))+' chips.');return false})}
}
function eligible(p){return val(p.chips)>0}
const AI_NAMES=['Ace Bot','Lucky Bot','Bluff Bot'];
function addAIs(S,n){let added=0;for(let i=0;i<AI_NAMES.length&&added<n;i++){const id='ai'+(i+1);if(P(S,id)||S.players.length>=CONFIG.maxSeats)continue;
  S.players.push({id,ai:true,name:AI_NAMES[i],chips:{...CONFIG.startingStack},buyins:1,rebuysDone:0,changeDone:null,status:'out',bet:0,total:0,shown:null,hand:null,enc:null});log(S,AI_NAMES[i]+' (computer) sat down.');added++}}
function removeAIs(S){const gone=S.players.filter(p=>p.ai);for(const p of gone){S.left=[...(S.left||[]),{name:p.name,buyins:p.buyins,chips:val(p.chips)}]}S.players=S.players.filter(p=>!p.ai)}
// The computer players: a simple, slightly random strategy based on hand strength.
function aiDecide(S,D,p){
  const h=D.hole[p.id],need=S.currentBet-p.bet,have=val(p.chips),bb=S.blinds[1],r=Math.random();
  const rk=c=>RANKS.indexOf(c[0]);let st;
  if(S.board.length===0){const a=Math.max(rk(h[0]),rk(h[1])),b=Math.min(rk(h[0]),rk(h[1]));
    st=a===b?.55+a/12*.4:(a+b)/24*.55+(h[0][1]===h[1][1]?.08:0)+(a-b<=2?.05:0)}
  else{const cat=['High card','Pair','Two pair','Three of a kind','Straight','Flush','Full house','Four of a kind','Straight flush','Five of a kind'].indexOf(best7([...h,...S.board]).name);
    st=[.2,.5,.7,.8,.88,.9,.95,.98,1,1][cat]}
  st+=(r-.5)*.25;
  if(need>0){
    if(need>=have)return st>.5?{type:'put',amount:have}:{type:'fold'};
    if(need<=bb&&st>.2)return {type:'put',amount:need};
    if(st<.3||(need>have*.4&&st<.55))return {type:'fold'};
    return {type:'put',amount:need};
  }
  if(!S.betMade&&st>.62&&Math.random()<.7){const b=Math.min(have,bb*(2+Math.floor(Math.random()*3)));return {type:'put',amount:b}}
  return {type:'check'};
}
function startHand(S,rand){
  const el=S.players.filter(eligible);
  if(el.length<2)return 'Need at least two players with chips.';
  S.handNo++;S.blinds=CONFIG.blinds[S.level]||CONFIG.blinds[0];S.board=[];S.results=[];S.showOrder=[];S.allinOrder=[];S.startStacks={};
  for(const p of S.players){S.startStacks[p.id]={...p.chips};p.status=eligible(p)?'active':'out';p.bet=0;p.total=0;p.shown=null;p.hand=null;p.enc=null}
  const dIdx=S.dealerId&&P(S,S.dealerId)?S.dealerId:S.players[S.players.length-1].id;
  S.dealerId=orderAfter(S,dIdx,eligible)[0];
  const ord=orderAfter(S,S.dealerId,eligible); // first = left of dealer, last = dealer
  const sb=el.length===2?S.dealerId:ord[0], bb=el.length===2?ord[0]:ord[1];
  S.sbId=sb;S.bbId=bb;
  const deck=newDeck(rand),hole={};let i=0;
  for(const id of ord)hole[id]=[deck[i++],deck[i++]];
  const D={hand:S.handNo,deck,ptr:i,hole};
  log(S,'Hand '+S.handNo+': blinds '+fmt(S.blinds[0])+'/'+fmt(S.blinds[1])+'.');
  put(S,sb,S.blinds[0]);put(S,bb,S.blinds[1]);for(const id of S.allinOrder)log(S,P(S,id).name+' is all-in on the blind.');
  S.currentBet=Math.max(...S.players.map(p=>p.bet));S.betMade=true;S.stage='preflop';
  S.queue=orderAfter(S,bb,canAct);
  S.step++;
  if(!S.queue.length)endStage(S,D);else S.toAct=S.queue[0];
  return D;
}
function put(S,id,amt,pile){const p=P(S,id);const have=val(p.chips);amt=Math.min(amt,have);
  let rest=pile&&val(pile)===amt?subStack(p.chips,pile):null;
  if(!rest)rest=payFrom(p.chips,amt).stack;
  p.chips=rest;p.bet+=amt;p.total+=amt;
  if(val(p.chips)===0&&p.status==='active'){p.status='allin';S.allinOrder=[...S.allinOrder,id]}
  return amt}
// One action from the player whose turn it is. Returns false if not allowed.
function act(S,D,id,a){
  if(!BETTING.includes(S.stage)||S.toAct!==id)return false;
  const p=P(S,id),need=S.currentBet-p.bet,have=val(p.chips),bb=S.blinds[1];
  let raised=false;
  if(a.type==='fold'){p.status='folded';p.shown=D.hole[id];log(S,p.name+' folds and shows '+p.shown.join(' ')+'.')}
  else if(a.type==='check'){if(need!==0)return false;log(S,p.name+' checks.')}
  else if(a.type==='put'){const amt=Math.round(+a.amount||0);
    if(amt<=0||amt%UNIT||amt>have)return false;
    if(amt===have){put(S,id,amt,a.pile);log(S,p.name+' goes all-in for '+fmt(amt)+'.');if(p.bet>S.currentBet){S.currentBet=p.bet;S.betMade=true;raised=true}}
    else if(need>0&&amt===need){put(S,id,amt,a.pile);log(S,p.name+' calls '+fmt(amt)+'.')}
    else if(need===0&&!S.betMade&&amt>=bb){put(S,id,amt,a.pile);S.currentBet=p.bet;S.betMade=true;raised=true;log(S,p.name+' bets '+fmt(amt)+'.')}
    else return false;
  } else return false;
  S.queue=raised?orderAfter(S,id,q=>canAct(q)&&q.bet<S.currentBet):S.queue.filter(q=>q!==id);
  advance(S,D);return true;
}
function advance(S,D){
  S.step++;
  const live=S.players.filter(inHand);
  if(live.length===1){winAll(S,live[0]);return}
  S.queue=S.queue.filter(id=>{const q=P(S,id);return q&&canAct(q)});
  if(!S.queue.length)endStage(S,D);else S.toAct=S.queue[0];
}
function dealBoard(S,D,n){for(let k=0;k<n&&S.board.length<5;k++)S.board=[...S.board,D.deck[D.ptr+S.board.length]]}
function endStage(S,D){
  for(const p of S.players)p.bet=0;S.currentBet=0;S.betMade=false;S.queue=[];S.toAct=null;
  const actives=S.players.filter(canAct),allin=S.players.some(p=>p.status==='allin');
  if(allin||actives.length<2){dealBoard(S,D,5);if(allin)log(S,'All-in: every remaining card is revealed.');showdown(S,D);return}
  if(S.stage==='river'){showdown(S,D);return}
  S.stage=S.stage==='preflop'?'flop':S.stage==='flop'?'turn':'river';
  dealBoard(S,D,S.stage==='flop'?3:1);
  log(S,S.stage[0].toUpperCase()+S.stage.slice(1)+': '+S.board.join(' ')+'.');
  S.queue=orderAfter(S,S.dealerId,canAct);S.toAct=S.queue[0];
}
function winAll(S,w){const pot=S.players.reduce((a,p)=>a+p.total,0);
  w.chips=addTo(w.chips,pot);for(const p of S.players)p.bet=0;
  S.results=[{id:w.id,won:pot,hand:null}];S.stage='done';S.toAct=null;S.queue=[];S.currentBet=0;
  log(S,w.name+' won '+fmt(pot)+' (everyone else folded).')}
function buildPots(players){
  const c=players.map(p=>({id:p.id,amt:p.total,live:inHand(p)}));const pots=[];
  while(c.some(x=>x.amt>0)){
    const la=c.filter(x=>x.live&&x.amt>0).map(x=>x.amt);
    if(!la.length){const rest=c.reduce((a,x)=>a+x.amt,0);if(pots.length)pots[pots.length-1].amount+=rest;c.forEach(x=>x.amt=0);break}
    const lvl=Math.min(...la);let amount=0;const elig=[];
    for(const x of c){const t=Math.min(x.amt,lvl);amount+=t;x.amt-=t;if(x.live&&t===lvl)elig.push(x.id)}
    pots.push({amount,elig});
  }
  return pots;
}
function showdown(S,D){
  const live=S.players.filter(inHand);
  for(const p of live){p.shown=D.hole[p.id];{const b=best7([...p.shown,...S.board]);p.hand=b.detail;p.five=b.five;p.handCat=b.cat;p.handName=b.name}}
  const rest=orderAfter(S,S.dealerId,inHand).filter(id=>!S.allinOrder.includes(id));
  S.showOrder=[...S.allinOrder.filter(id=>inHand(P(S,id))),...rest];
  const won={},order=orderAfter(S,S.dealerId,()=>true);
  for(const pot of buildPots(S.players)){
    const sc=pot.elig.map(id=>({id,s:best7([...D.hole[id],...S.board]).score}));
    const top=Math.max(...sc.map(x=>x.s));const ws=order.filter(id=>sc.some(x=>x.id===id&&x.s===top));
    const share=Math.floor(pot.amount/ws.length/UNIT)*UNIT;let extra=pot.amount-share*ws.length;
    for(const id of ws){let g=share;if(extra>0){const e=Math.min(UNIT,extra);g+=e;extra-=e}won[id]=(won[id]||0)+g}
  }
  S.results=[];
  for(const id in won){const p=P(S,id);p.chips=addTo(p.chips,won[id]);const net=won[id]-p.total;
    const rival=live.filter(q=>q.id!==id&&q.handCat===p.handCat).sort((a,b)=>best7([...D.hole[b.id],...S.board]).score-best7([...D.hole[a.id],...S.board]).score)[0];
    S.results.push({id,won:won[id],hand:p.hand,handName:p.handName,five:p.five,beat:rival?rival.name+"'s "+rival.hand+' ['+rival.five+']':null});if(won[id]>0)log(S,p.name+' won '+fmt(won[id])+' with '+withArticle(p.handName)+'.')}
  S.stage='showdown';S.toAct=null;S.queue=[];
}
// "Flush" -> "a flush", "Two pair" -> "two pair": for short win messages.
function withArticle(name){const n=String(name||'').toLowerCase();return /^(two pair|three|four|five|high card)/.test(n)||!n?n:'a '+n}
function cancelHand(S){for(const p of S.players){if(S.startStacks&&S.startStacks[p.id])p.chips={...S.startStacks[p.id]};p.bet=0;p.total=0;p.status='out';p.shown=null;p.enc=null;p.hand=null}
  S.stage='idle';S.board=[];S.queue=[];S.toAct=null;S.results=[];S.currentBet=0;S.step++;log(S,'Hand '+S.handNo+' was cancelled and all bets returned.')}

// Lets the server load this same file (the browser just uses the globals above).
if(typeof module!=='undefined')module.exports={UNIT,fmt,fmtShort,swapDown,swapResult,withArticle,CONFIG,RANKS,HANDS,DEN,BETTING,val,count,emptyStack,greedy,change,breakChip,payFrom,addTo,subStack,applySwapRule,newDeck,score5,best7,describe,P,inHand,canAct,orderAfter,log,newTable,syncSeats,eligible,addAIs,removeAIs,aiDecide,startHand,put,act,advance,endStage,winAll,buildPots,showdown,cancelHand};
