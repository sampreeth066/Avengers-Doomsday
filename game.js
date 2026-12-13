// All game rules live here. The browser only ever receives what view() returns,
// so hidden stats never leave the server until the game is over.

const BUDGET = 100, SQUAD = 4, MAX_PLAYERS = 6;
const TIME = { auction: 10, quickAuction: 3, sold: 2.2, select: 30, reveal: 25, rebuy: 20, idle: 8 };
const BOT_NAMES = ["Valeria", "Kang", "Mephisto", "Ultron", "Thanos"];

const rnd = (a, b) => a + Math.random() * (b - a);
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

const standing = p => p.roster.filter(f => f.hp > 0);
const alive = r => r.players.filter(p => standing(p).length);
const byId = (r, id) => r.players.find(p => p.id === id);
// Someone who just rejoined watches until the next lot or round.
const canAct = (r, p) => !p.bot && !p.away && p.waitStage !== r.stage;
const humansHere = r => r.players.filter(p => !p.bot && !p.away);
const canTake = (p, price) => standing(p).length < SQUAD && p.budget >= price;
const surge = r => r.round >= 12 ? 3 : r.round >= 8 ? 2 : r.round >= 4 ? 1.5 : 1;
const setClock = (r, seconds) => { r.deadline = Date.now() + seconds * 1000; };
const log = (r, text) => { r.log.unshift(text); r.log.length = Math.min(r.log.length, 30); };

function createRoom(code) {
  return { code, phase: "lobby", hostId: null, players: [], nextId: 1, stage: 0, round: 0, log: [], deadline: 0, lot: null, touched: Date.now() };
}

function addPlayer(r, name, token) {
  const p = { id: r.nextId++, name, token, bot: !token, greed: rnd(1, 1.55), budget: BUDGET, roster: [], away: false, waitStage: -1 };
  r.players.push(p);
  if (!r.hostId && !p.bot) r.hostId = p.id;
  return p;
}

function addBot(r) {
  if (r.phase !== "lobby" || r.players.length >= MAX_PLAYERS) return;
  const name = BOT_NAMES.find(n => !r.players.some(p => p.name === n));
  if (name) addPlayer(r, name, null);
}

function fixHost(r) {
  const host = byId(r, r.hostId);
  if (!host || host.away) r.hostId = (humansHere(r)[0] || r.players.find(p => !p.bot))?.id ?? null;
}

/* ---------- auction ---------- */
function start(r, heroes) {
  if (r.phase !== "lobby") return;
  r.players = r.players.filter(p => p.bot || !p.away);
  if (r.players.length < 2) return;
  r.heroes = Object.fromEntries(heroes.map(h => [h.id, h]));
  r.players.forEach(p => { p.budget = BUDGET; p.roster = []; });
  Object.assign(r, { round: 0, log: [], deck: shuffle(heroes.map(h => h.id)), unsold: [], secondPass: false, pool: [], kind: "draft", lotNo: 0, winner: null, tie: false });
  nextLot(r);
}

function nextLot(r) {
  if (r.kind === "reserve") {
    while (r.queue.length) {
      const id = r.queue.shift();
      const bidders = r.buyers.filter(pid => canTake(byId(r, pid), r.heroes[id].base));
      if (bidders.length) return openLot(r, id, bidders);
    }
    return startSelect(r);
  }
  for (;;) {
    const open = r.players.filter(p => standing(p).length < SQUAD);
    if (!open.length) return endDraft(r);
    if (!r.deck.length) {
      if (r.secondPass) return endDraft(r);
      r.secondPass = true; r.deck = r.unsold; r.unsold = [];
    }
    r.deck = r.deck.filter(id => {
      const ok = open.some(p => p.budget >= r.heroes[id].base);
      if (!ok) r.unsold.push(id);
      return ok;
    });
    if (r.deck.length) return openLot(r, r.deck.shift(), open.map(p => p.id));
    if (r.secondPass) return endDraft(r);
  }
}

function openLot(r, heroId, bidders) {
  r.phase = "auction"; r.stage++; r.lotNo++;
  const base = r.heroes[heroId].base;
  const limits = {};
  for (const id of bidders) {
    const p = byId(r, id);
    if (!p.bot) continue;
    const reserve = Math.max(0, SQUAD - standing(p).length - 1) * 6;
    limits[id] = Math.min(Math.round(base * p.greed * rnd(.7, 1.45)), p.budget - reserve);
  }
  r.lot = { heroId, price: base, leader: null, bidders, passed: [], limits, plans: {}, bids: [], done: false };
  restartLotClock(r);
}

const couldBid = (r, id) => {
  const p = byId(r, id), l = r.lot;
  return canAct(r, p) && l.leader !== id && !l.passed.includes(id) && canTake(p, l.leader ? l.price + 1 : l.price);
};

function planBots(r, window) {
  r.lot.plans = {};
  for (const id in r.lot.limits) r.lot.plans[id] = Date.now() + rnd(.5, Math.min(4.5, window * .8)) * 1000;
}

// The clock is short when no person is able to bid on this lot.
function restartLotClock(r) {
  const seconds = r.lot.bidders.some(id => couldBid(r, id)) ? TIME.auction : TIME.quickAuction;
  setClock(r, seconds);
  planBots(r, seconds);
}

function bid(r, p, amount) {
  const l = r.lot;
  if (r.phase !== "auction" || !l || l.done || !Number.isInteger(amount)) return;
  if (!l.bidders.includes(p.id) || l.leader === p.id || l.passed.includes(p.id)) return;
  if (!p.bot && !canAct(r, p)) return;
  if (!canTake(p, amount) || (l.leader ? amount <= l.price : amount < l.price)) return;
  l.price = amount; l.leader = p.id;
  l.bids.unshift({ name: p.name, amount });
  l.bids.length = Math.min(l.bids.length, 5);
  restartLotClock(r);
}

function pass(r, p) {
  const l = r.lot;
  if (r.phase !== "auction" || !l || l.done || l.leader === p.id || !l.bidders.includes(p.id) || l.passed.includes(p.id)) return;
  l.passed.push(p.id);
  if (!l.bidders.some(id => couldBid(r, id))) r.deadline = Math.min(r.deadline, Date.now() + TIME.quickAuction * 1000);
}

const fighterFrom = (hero, paid) => ({ id: hero.id, name: hero.name, line: hero.line, img: hero.img, atk: hero.atk, def: hero.def, max: hero.hp, hp: hero.hp, paid, record: "Not tested yet" });

function give(p, fighter) {
  // A new fighter takes the place of a fallen one.
  if (p.roster.length >= SQUAD) p.roster.splice(p.roster.findIndex(f => f.hp <= 0), 1);
  p.roster.push(fighter);
}

function sell(r) {
  const l = r.lot, hero = r.heroes[l.heroId], w = l.leader && byId(r, l.leader);
  l.done = true;
  if (w) {
    w.budget -= l.price;
    give(w, fighterFrom(hero, l.price));
    if (r.kind === "reserve") r.pool.splice(r.pool.indexOf(l.heroId), 1);
    log(r, `${w.name} bought ${hero.name} for $${l.price}M.`);
  } else if (r.kind === "draft") r.unsold.push(l.heroId);
  setClock(r, TIME.sold);
}

function endDraft(r) {
  r.pool = [...r.deck, ...r.unsold];
  for (const p of r.players) if (!p.roster.length && r.pool.length) {
    const hero = r.heroes[r.pool.shift()];
    give(p, fighterFrom(hero, 0));
    log(r, `${p.name} bought nobody and was handed ${hero.name}.`);
  }
  startSelect(r);
}

/* ---------- battle ---------- */
function startSelect(r) {
  r.lot = null;
  if (alive(r).length < 2) return finish(r);
  r.round++; r.stage++; r.phase = "select";
  const order = shuffle(alive(r).map(p => p.id));
  r.bye = order.length % 2 ? order.pop() : null;
  r.duels = [];
  while (order.length) { const [a, b] = order.splice(0, 2); r.duels.push({ a, b }); }
  r.picks = {};
  const waiting = r.duels.some(d => [d.a, d.b].some(id => canAct(r, byId(r, id))));
  setClock(r, waiting ? TIME.select : 2.5);
}

const duelists = r => r.duels.flatMap(d => [d.a, d.b]);

function lockFighter(r, p, index) {
  if (r.phase !== "select" || !canAct(r, p) || !duelists(r).includes(p.id) || r.picks[p.id] !== undefined) return;
  if (!(p.roster[index]?.hp > 0)) return;
  r.picks[p.id] = index;
}

// Used for computer players, and for people who are away or ran out of time.
function autoPick(p) {
  return p.roster.map((f, i) => [f.hp > 0 ? f.paid * .6 + f.hp * .04 + rnd(0, 7) : -1, i]).sort((a, b) => b[0] - a[0])[0][1];
}

function damage(attacker, defender) {
  const gap = attacker.atk - defender.def;
  if (gap > 0) return Math.min(95, Math.round(50 + gap * .375)); // heavy
  if (gap === 0) return 0;                                       // stalemate
  return Math.max(10, 15 + gap);                                 // chip
}

function resolve(r) {
  for (const d of r.duels) {
    const a = byId(r, d.a), b = byId(r, d.b);
    const fa = a.roster[r.picks[d.a] ?? autoPick(a)], fb = b.roster[r.picks[d.b] ?? autoPick(b)];
    let pctB = Math.round(damage(fa, fb) * surge(r)), pctA = Math.round(damage(fb, fa) * surge(r));
    if (!pctA && !pctB && r.round >= 6) pctA = pctB = 10; // stops endless stalemates
    const hit = (f, pct) => Math.min(f.hp, Math.round(f.max * pct / 100));
    const toA = hit(fa, pctA), toB = hit(fb, pctB);
    const snap = (f, dmg) => ({ name: f.name, img: f.img, id: f.id, max: f.max, before: f.hp, hp: f.hp - dmg, dmg });
    d.fa = snap(fa, toA); d.fb = snap(fb, toB);
    fa.hp -= toA; fb.hp -= toB;
    fa.record = `Last fight: hit ${fb.name} for ${toB}, took ${toA}.`;
    fb.record = `Last fight: hit ${fa.name} for ${toA}, took ${toB}.`;
    const side = (p, f) => `${p.name}'s ${f.name} ${f.hp ? `(${f.hp} HP)` : "(knocked out)"}`;
    log(r, `${side(a, fa)} fought ${side(b, fb)}.`);
  }
  r.phase = "reveal"; r.ready = [];
  setClock(r, humansHere(r).length ? TIME.reveal : TIME.idle);
}

/* ---------- re-buy ---------- */
function startRebuy(r) {
  if (alive(r).length < 2) return finish(r);
  if (!r.pool.length) return startSelect(r);
  const cheapest = Math.min(...r.pool.map(id => r.heroes[id].base));
  const can = p => standing(p).length > 0 && standing(p).length < SQUAD && p.budget >= cheapest;
  r.phase = "rebuy"; r.stage++;
  r.buyers = r.players.filter(p => p.bot && can(p) && Math.random() < .75).map(p => p.id);
  r.asking = r.players.filter(p => canAct(r, p) && can(p)).map(p => p.id);
  r.answered = [];
  if (!r.asking.length) return startReserve(r);
  setClock(r, TIME.rebuy);
}

function decide(r, p, buy) {
  if (r.phase !== "rebuy" || !r.asking.includes(p.id) || r.answered.includes(p.id)) return;
  r.answered.push(p.id);
  if (buy) r.buyers.push(p.id);
}

function startReserve(r) {
  if (!r.buyers.length) return startSelect(r);
  shuffle(r.pool);
  r.kind = "reserve"; r.queue = r.pool.slice(0, 3);
  nextLot(r);
}

function finish(r) {
  // If the last squads fall together, the fuller wallet takes it.
  const w = alive(r)[0] || [...r.players].sort((a, b) => b.budget - a.budget)[0];
  r.phase = "over"; r.tie = !alive(r).length; r.winner = w.id; r.lot = null; r.deadline = 0;
}

function playAgain(r) {
  if (r.phase !== "over") return;
  r.players = r.players.filter(p => p.bot || !p.away);
  r.players.forEach(p => { p.budget = BUDGET; p.roster = []; p.waitStage = -1; });
  Object.assign(r, { phase: "lobby", round: 0, log: [], lot: null, duels: [] });
  fixHost(r);
}

/* ---------- clock ---------- */
const ready = (r, p) => { if (r.phase === "reveal" && !p.away && !r.ready.includes(p.id)) r.ready.push(p.id); };

// Moves the game forward. Returns true when something changed.
function tick(r) {
  // The game pauses while every person is out of the room.
  if (!humansHere(r).length || r.phase === "lobby" || r.phase === "over") return false;
  const now = Date.now(), late = now >= r.deadline;

  if (r.phase === "auction") {
    const l = r.lot;
    if (l.done) { if (late) nextLot(r); return late; }
    for (const id in l.plans) {
      if (now < l.plans[id] || l.leader === +id) continue;
      const next = l.leader ? l.price + 1 + (Math.random() * 3 | 0) : l.price;
      const amount = next <= l.limits[id] ? next : l.leader ? l.price + 1 : next;
      delete l.plans[id];
      if (amount <= l.limits[id]) { bid(r, byId(r, +id), amount); return true; }
    }
    if (late) sell(r);
    return late;
  }
  if (r.phase === "select") {
    const people = duelists(r).filter(id => canAct(r, byId(r, id)));
    const allIn = people.length && people.every(id => r.picks[id] !== undefined);
    if (allIn || late) { resolve(r); return true; }
  }
  if (r.phase === "reveal") {
    if (late || humansHere(r).every(p => r.ready.includes(p.id))) { startRebuy(r); return true; }
  }
  if (r.phase === "rebuy") {
    if (late || r.asking.every(id => r.answered.includes(id) || byId(r, id).away)) { startReserve(r); return true; }
  }
  return false;
}

// Gives everyone a fresh clock when a paused room comes back to life.
function resume(r) {
  if (r.phase === "auction") r.lot.done ? setClock(r, TIME.sold) : restartLotClock(r);
  else if (r.phase === "select") setClock(r, TIME.select);
  else if (r.phase === "reveal") setClock(r, TIME.reveal);
  else if (r.phase === "rebuy") setClock(r, TIME.rebuy);
}

/* ---------- what one player is allowed to see ---------- */
function view(r, meId) {
  const me = byId(r, meId);
  const open = r.phase === "over";
  const v = {
    code: r.code, phase: r.phase, you: meId, hostId: r.hostId, stage: r.stage, round: r.round, surge: surge(r), log: r.log,
    timeLeft: Math.max(0, r.deadline - Date.now()),
    waiting: me.waitStage === r.stage && r.phase !== "lobby" && r.phase !== "over",
    out: r.phase !== "lobby" && r.phase !== "auction" && !standing(me).length,
    players: r.players.map(p => ({
      id: p.id, name: p.name, bot: p.bot, away: p.away, budget: p.budget,
      roster: p.roster.map(f => ({
        id: f.id, name: f.name, img: f.img, hp: f.hp, max: f.max,
        ...(p.id === meId && { record: f.record }),
        ...(open && { atk: f.atk, def: f.def }),
      })),
    })),
  };
  if (r.phase === "auction") {
    const l = r.lot, h = r.heroes[l.heroId];
    v.lot = {
      no: r.lotNo, reserve: r.kind === "reserve", hero: { id: h.id, name: h.name, line: h.line, base: h.base, img: h.img },
      price: l.price, leader: l.leader, done: l.done, bids: l.bids,
      bidding: l.bidders.includes(meId), passed: l.passed.includes(meId),
    };
  }
  if (r.phase === "select") {
    const d = r.duels.find(x => x.a === meId || x.b === meId);
    v.select = { foe: d ? byId(r, d.a === meId ? d.b : d.a).name : null, pick: r.picks[meId] ?? null, locked: Object.keys(r.picks).map(Number) };
  }
  if (r.phase === "reveal") {
    v.duels = r.duels.map(d => ({ a: d.a, b: d.b, fa: d.fa, fb: d.fb }));
    v.bye = r.bye;
    v.ready = r.ready.includes(meId);
  }
  if (r.phase === "rebuy") v.rebuy = { asked: r.asking.includes(meId), answered: r.answered.includes(meId) };
  if (open) { v.winner = r.winner; v.tie = r.tie; }
  return v;
}

module.exports = { MAX_PLAYERS, createRoom, addPlayer, addBot, fixHost, start, bid, pass, lockFighter, ready, decide, playAgain, tick, resume, view };
