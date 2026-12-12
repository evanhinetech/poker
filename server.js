/* Poker table server.
   - Serves the page in /public.
   - Runs every table ("room") itself, so nobody's browser has to stay open as the dealer.
   - Each player only ever receives their own two hole cards; other players' cards are
     sent only when they are shown (fold or showdown).
   Settings you might want to change: TURN_SECONDS and AI_DELAY_MS below; game rules live in public/engine.js. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const E = require('./public/engine.js');

const PORT = process.env.PORT || 3000;
const TURN_SECONDS = 10;            // time each player gets to act (keep in step with public/index.html)
const DEAL_SECONDS = Number(process.env.DEAL_SECONDS) || 30;           // after a hand ends, the next one is dealt automatically after this long (keep in step with public/index.html)
const AI_DELAY_MS = [1200, 2100];   // computer players "think" for a random time in this range
const ROOM_IDLE_HOURS = 12;         // empty tables are forgotten after this long

const rand = () => crypto.randomInt(0, 2 ** 32) / 2 ** 32;
const rid = (n = 8) => crypto.randomBytes(n).toString('base64url').slice(0, n);
const clone = o => JSON.parse(JSON.stringify(o));

/* ---------- static files ---------- */
const PUB = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') { res.writeHead(200); return res.end('ok'); }
  let file = url.pathname === '/' || url.pathname.startsWith('/t/') ? 'index.html' : url.pathname.slice(1);
  const full = path.join(PUB, path.normalize(file));
  if (!full.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

/* ---------- rooms ---------- */
// room = { code, S (public table state), D (secret deck + hole cards), seats, tokens: token->playerId,
//          sockets: Set, timers, touched }
const rooms = new Map();
function getRoom(code) {
  let r = rooms.get(code);
  if (!r) {
    r = { code, S: null, D: null, seats: {}, tokens: {}, sockets: new Set(), turnTimer: null, turnKey: '', dealTimer: null, dealHand: -1, aiTimer: null, aiKey: '', touched: Date.now() };
    rooms.set(code, r);
  }
  return r;
}
setInterval(() => {
  for (const [code, r] of rooms) if (!r.sockets.size && Date.now() - r.touched > ROOM_IDLE_HOURS * 3600e3) { clearTimeout(r.turnTimer); clearTimeout(r.aiTimer); clearTimeout(r.dealTimer); rooms.delete(code); }
}, 10 * 60e3);

const online = r => [...new Set([...r.sockets].map(ws => ws.pid))];

function send(ws, msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }
function broadcast(r) {
  const seats = {};
  for (const id in r.seats) { const s = r.seats[id]; seats[id] = { id, name: s.name, rebuys: s.rebuys || 0, leave: !!s.leave }; }
  const on = online(r);
  for (const ws of r.sockets) {
    const mine = r.D && r.S && r.D.hand === r.S.handNo && r.D.hole[ws.pid] ? { hand: r.D.hand, cards: r.D.hole[ws.pid] } : null;
    send(ws, { type: 'state', me: ws.pid, S: r.S, seats, online: on, mine, now: Date.now() });
  }
}
function toast(ws, text) { send(ws, { type: 'toast', text }); }

// After anything changes: bring seats into the table, set up turn timer and computer players, then send.
function update(r) {
  r.touched = Date.now();
  const S = r.S;
  if (S) {
    const betting = E.BETTING.includes(S.stage);
    E.syncSeats(S, r.seats, !betting);
    // the dealer left the table: pass dealing to someone still seated (online people first)
    if (!E.P(S, S.hostId) && !(r.seats[S.hostId] && !r.seats[S.hostId].leave)) {
      const on = online(r), people = S.players.filter(p => !p.ai);
      const next = people.find(p => on.includes(p.id)) || people[0];
      if (next) { S.hostId = next.id; E.log(S, next.name + ' is now dealing.'); }
    }
    const dk = betting && S.toAct ? S.handNo + ':' + S.step : null;
    S.dlKey = dk;
    const tp = S.toAct && E.P(S, S.toAct);
    // turn timer for people
    if (dk && tp && !tp.ai && r.turnKey !== dk) {
      clearTimeout(r.turnTimer); r.turnKey = dk;
      r.turnTimer = setTimeout(() => {
        const T = r.S; if (!T || T.handNo + ':' + T.step !== dk || !T.toAct) return;
        const q = E.P(T, T.toAct), free = T.currentBet - q.bet <= 0;
        E.log(T, q.name + ' ran out of time: ' + (free ? 'auto-check.' : 'auto-fold.'));
        E.act(T, r.D, T.toAct, { type: free ? 'check' : 'fold' });
        update(r);
      }, TURN_SECONDS * 1000 + 400);
    }
    if (!dk) { clearTimeout(r.turnTimer); r.turnKey = ''; }
    // next-hand timer: once a hand is over, deal the next one after DEAL_SECONDS
    const over = S.stage === 'showdown' || S.stage === 'done';
    if (over && r.dealHand !== S.handNo) {
      clearTimeout(r.dealTimer); r.dealHand = S.handNo; S.nextDealAt = Date.now() + DEAL_SECONDS * 1000;
      r.dealTimer = setTimeout(() => {
        const T = r.S; if (!T || T.handNo !== r.dealHand || !(T.stage === 'showdown' || T.stage === 'done')) return;
        deal(r); update(r);
      }, DEAL_SECONDS * 1000);
    }
    if (!over) { clearTimeout(r.dealTimer); S.nextDealAt = null; }
    // computer players
    if (dk && tp && tp.ai && r.aiKey !== dk) {
      clearTimeout(r.aiTimer); r.aiKey = dk;
      r.aiTimer = setTimeout(() => {
        const T = r.S; if (!T || T.handNo + ':' + T.step !== dk || T.toAct !== tp.id) return;
        E.act(T, r.D, tp.id, E.aiDecide(T, r.D, E.P(T, tp.id))) || E.act(T, r.D, tp.id, { type: 'fold' });
        update(r);
      }, AI_DELAY_MS[0] + Math.random() * (AI_DELAY_MS[1] - AI_DELAY_MS[0]));
    }
  }
  broadcast(r);
}

// Deal a new hand. Returns an error message if it can't.
function deal(r) {
  const S = r.S;
  E.syncSeats(S, r.seats, true);
  const d = E.startHand(S, rand);
  if (typeof d === 'string') { S.nextDealAt = null; return d; }
  r.D = d;
}

/* ---------- messages from browsers ---------- */
function handle(ws, m) {
  const r = ws.room, me = ws.pid, S = r.S, isHost = S && S.hostId === me;
  const seat = r.seats[me];
  const mid = S && E.BETTING.includes(S.stage);
  switch (m.type) {
    case 'join': { // take a seat (or come back after leaving)
      const name = String(m.name || '').trim().slice(0, 20);
      if (!name) return;
      if (!S) r.S = E.newTable(me);
      if (seat) { seat.name = name; seat.leave = false; }
      else {
        if (r.S.players.length >= E.CONFIG.maxSeats) return toast(ws, 'The table is full.');
        r.seats[me] = { id: me, name, leave: false, rebuys: 0, change: null };
      }
      break;
    }
    case 'action': { // fold / check / put chips in
      if (!S || !mid || S.toAct !== me || m.hand !== S.handNo || m.step !== S.step || !r.D) return;
      const a = { type: m.a?.type, amount: m.a?.amount, pile: m.a?.pile && typeof m.a.pile === 'object' ? m.a.pile : null };
      if (!E.act(S, r.D, me, a)) toast(ws, "That move isn't allowed right now.");
      break;
    }
    case 'change': // swap one chip for smaller ones (always the next smaller chip)
      { const i = E.DEN.findIndex(d => d[0] === m.key); // only one step down: the next smaller chip
        if (seat && i >= 0 && i < E.DEN.length - 1) seat.change = { id: rid(6), key: m.key, to: E.DEN[i + 1][0] }; }
      break;
    case 'rebuy': { // only allowed after losing everything, between hands
      const pl = S && E.P(S, me);
      if (!seat || !pl) break;
      if (mid || E.val(pl.chips) > 0) { toast(ws, 'You can only buy in again once you have lost all your chips.'); break; }
      seat.rebuys = (seat.rebuys || 0) + 1; break; }
    case 'leave': if (seat) seat.leave = true; break;
    case 'takeover':
      if (!S || !E.P(S, me) || isHost) return;
      if (online(r).includes(S.hostId)) return toast(ws, 'The dealer is still here.');
      S.hostId = me; E.log(S, E.P(S, me).name + ' took over dealing.'); break;
    default: { // dealer-only controls
      if (!isHost) return;
      if (m.type === 'deal') {
        if (mid) return;
        const err = deal(r);
        if (err) { toast(ws, err); break; }
      } else if (m.type === 'level') {
        const lv = +m.level; if (!E.CONFIG.blinds[lv]) return;
        S.level = lv; E.log(S, 'Blinds set to ' + E.CONFIG.blinds[lv].map(E.fmt).join('/') + ' from next hand.');
      } else if (m.type === 'addai') { if (!mid) E.addAIs(S, 3); }
      else if (m.type === 'noai') { if (!mid) E.removeAIs(S); }
      else if (m.type === 'foldfor') { if (mid && S.toAct && r.D) E.act(S, r.D, S.toAct, { type: 'fold' }); }
      else if (m.type === 'cancel') { if (mid) E.cancelHand(S); }
      else if (m.type === 'reset') {
        r.S = E.newTable(me); r.D = null; r.dealHand = -1; clearTimeout(r.dealTimer);
        for (const id in r.seats) { if (r.seats[id].leave) delete r.seats[id]; else { r.seats[id].rebuys = 0; r.seats[id].change = null; } }
      } else return;
    }
  }
  update(r);
}

/* ---------- websockets ---------- */
const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });
wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.type === 'ping') return send(ws, { type: 'pong' });
    if (m.type === 'hello') { // first message: which room, and who am I (a secret token kept in the browser)
      const code = String(m.room || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
      if (!code || ws.room) return;
      const r = getRoom(code);
      let token = typeof m.token === 'string' && m.token.length >= 16 && m.token.length <= 64 ? m.token : null;
      if (!token || !r.tokens[token]) { token = token || rid(24); r.tokens[token] = 'p' + rid(8); }
      ws.room = r; ws.pid = r.tokens[token];
      r.sockets.add(ws);
      send(ws, { type: 'welcome', token, me: ws.pid });
      return update(r);
    }
    if (!ws.room) return;
    try { handle(ws, m); } catch (e) { console.error(e); toast(ws, 'Server error: ' + e.message); }
  });
  ws.on('close', () => { if (ws.room) { ws.room.sockets.delete(ws); broadcast(ws.room); } });
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); } }, 30e3);

server.listen(PORT, () => console.log('Poker table running on http://localhost:' + PORT));
