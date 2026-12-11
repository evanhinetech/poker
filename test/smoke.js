// Quick check: start the server, seat two people and three computer players, play a few hands.
// Run with: npm test
const { spawn } = require('child_process');
const WebSocket = require('ws');
const PORT = 3999;
const srv = spawn(process.execPath, [__dirname + '/../server.js'], { env: { ...process.env, PORT }, stdio: 'inherit' });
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
    const total = evan.S.players.reduce((a, p) => a + Object.entries(p.chips).reduce((x, [k, n]) => x + n * { k: 100, b: 50, g: 25, r: 10, w: 5 }[k], 0), 0);
    if (total !== 5000 + 1000 * evan.S.players.reduce((a, p) => a + p.buyins - 1, 0)) fail('chips not conserved: ' + total);
    console.log('hand', h, 'ok:', evan.S.log[evan.S.log.length - 1]);
  }
  console.log('PASS'); srv.kill(); process.exit(0);
})();
