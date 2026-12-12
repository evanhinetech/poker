// Quick check: start the server, seat two people and three computer players, play a few hands.
// Run with: npm test
const { spawn } = require('child_process');
const WebSocket = require('ws');
const PORT = 3999;
// two decks shuffled together: 104 cards, 8 of each rank, five of a kind beats a straight flush
{ const E = require('../public/engine.js'), d = E.newDeck(Math.random);
  if (d.length !== 104 || d.filter(c => c[0] === 'K').length !== 8) { console.error('FAIL: expected two decks'); process.exit(1); }
  const a = E.best7('Ks Kh Kd Kc Ks 2c 3d'.split(' ')), b = E.best7('9s 8s 7s 6s 5s 2c 3d'.split(' '));
  if (a.name !== 'Five of a kind' || a.score <= b.score) { console.error('FAIL: five of a kind ranking'); process.exit(1); } }
const srv = spawn(process.execPath, [__dirname + '/../server.js'], { env: { ...process.env, PORT, DEAL_SECONDS: 2 }, stdio: 'inherit' });
const fail = m => { console.error('FAIL:', m); srv.kill(); process.exit(1); };
setTimeout(() => fail('timed out'), 170000);

function client(name) {
  return new Promise(res => {
    const ws = new WebSocket('ws://localhost:' + PORT);
    const c = { ws, name, S: null, mine: null, seen: [] };
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', room: 'TEST1' })));
    ws.on('message', d => {
      const m = JSON.parse(d);
      if (m.type === 'welcome') { c.me = m.me; ws.send(JSON.stringify({ type: 'join', name })); res(c); }
      if (m.type === 'state') {
        c.S = m.S; c.mine = m.mine;
        // no player may ever see someone else's unrevealed hole cards
        const leaked = JSON.stringify(m).match(/"hole"|"deck"/);
        if (leaked) fail('secret data sent to ' + name);
        // play: call or check whenever it's my turn
        const S = m.S; if (S && S.toAct === c.me && ['preflop','flop','turn','river'].includes(S.stage)) {
          const p = S.players.find(p => p.id === c.me), need = S.currentBet - p.bet;
          ws.send(JSON.stringify({ type: 'action', hand: S.handNo, step: S.step, a: need > 0 ? { type: 'put', amount: need } : { type: 'check' } }));
        }
        if (S && (S.stage === 'showdown' || S.stage === 'done') && !c.seen.includes(S.handNo)) c.seen.push(S.handNo);
      }
    });
  });
}
(async () => {
  await new Promise(r => setTimeout(r, 600));
  const evan = await client('Evan'); await new Promise(r => setTimeout(r, 200));
  const sam = await client('Sam'); await new Promise(r => setTimeout(r, 200));
  if (evan.S.hostId !== evan.me) fail('first player should deal');
  evan.ws.send(JSON.stringify({ type: 'addai' }));
  for (let h = 1; h <= 3; h++) {
    evan.ws.send(JSON.stringify({ type: 'deal' }));
    await new Promise(r => setTimeout(r, 300));
    if (!evan.mine || evan.mine.cards.length !== 2) fail('Evan did not get his cards');
    if (sam.mine.cards.join() === evan.mine.cards.join()) fail('same cards');
    const t0 = Date.now();
    while (!evan.seen.includes(h)) { if (Date.now() - t0 > 45000) fail('hand ' + h + ' did not finish ' + JSON.stringify({stage:evan.S.stage,toAct:evan.S.toAct,me:evan.me,sam:sam.me,log:evan.S.log.slice(-6)})); await new Promise(r => setTimeout(r, 200)); }
    const total = evan.S.players.reduce((a, p) => a + Object.entries(p.chips).reduce((x, [k, n]) => x + n * { k: 10000, b: 5000, g: 2500, r: 1000, w: 500 }[k], 0), 0);
    if (total !== 500000 + 100000 * evan.S.players.reduce((a, p) => a + p.buyins - 1, 0)) fail('chips not conserved: ' + total);
    console.log('hand', h, 'ok:', evan.S.log[evan.S.log.length - 1]);
  }
  // the next hand should be dealt by itself (DEAL_SECONDS is 2 in this test)
  { const t0 = Date.now(); while (evan.S.handNo < 4) { if (Date.now() - t0 > 6000) fail('next hand was not dealt automatically'); await new Promise(r => setTimeout(r, 200)); } console.log('auto-deal ok'); }
  // swapping one chip down: a black 100 into two blue 50s
  { const me = () => sam.S.players.find(p => p.id === sam.me).chips; const before = { ...me() };
    sam.ws.send(JSON.stringify({ type: 'change', key: 'k', to: 'w' })); await new Promise(r => setTimeout(r, 300)); // asked for white, but only the next size down (blue) is allowed
    const after = me(); if (after.k !== before.k - 1 || after.b !== before.b + 2) fail('swap did not work ' + JSON.stringify([before, after]));
    sam.ws.send(JSON.stringify({ type: 'change', key: 'w', to: 'k' })); await new Promise(r => setTimeout(r, 300));
    if (JSON.stringify(me()) !== JSON.stringify(after)) fail('swapping up should not be allowed');
    console.log('swap ok');
    // buying in again is refused while you still have chips
    const buyins = () => sam.S.players.find(p => p.id === sam.me).buyins;
    sam.ws.send(JSON.stringify({ type: 'rebuy' })); await new Promise(r => setTimeout(r, 400));
    if (buyins() !== 1) fail('rebuy allowed while holding chips');
    console.log('rebuy refused ok'); }
  console.log('PASS'); srv.kill(); process.exit(0);
})();
