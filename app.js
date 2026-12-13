/* Browser side: draws what the server says and sends back the player's choices.
   No game rules or hidden stats live here. */

const $ = (s, el = document) => el.querySelector(s);
const stage = $("#stage");
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const wait = ms => new Promise(r => setTimeout(r, ms));

// Storage can be blocked in private windows, so every access is guarded.
const keep = {
  get(box, k) { try { return window[box].getItem(k); } catch { return null; } },
  set(box, k, v) { try { v === null ? window[box].removeItem(k) : window[box].setItem(k, v); } catch { /* ignore */ } },
};
// One token per tab, so two tabs on the same computer count as two players.
const token = keep.get("sessionStorage", "dd-token") || Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(36)).join("");
keep.set("sessionStorage", "dd-token", token);

const socket = io();
let view = null, inRoom = false, screenKey = "", doorName = "", busy = false, clockEnd = 0, keyBid = null;

const send = (event, data) => socket.emit(event, data);
const mine = () => view.players.find(p => p.id === view.you);
const playerName = id => id === view.you ? "You" : view.players.find(p => p.id === id)?.name ?? "";
const isHost = () => view.you === view.hostId;

function toast(text) {
  const t = $("#toast");
  t.textContent = text; t.classList.add("on");
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.remove("on"), 3200);
}

/* ---------- entering and leaving ---------- */
function enter(event, data) {
  inRoom = true; // the first state can arrive right after the reply
  socket.timeout(70000).emit(event, { ...data, token }, (err, res) => {
    if (err || res.error) {
      inRoom = false;
      toast(err ? "The server didn't answer. Try again." : res.error);
      if (data.auto) { keep.set("sessionStorage", "dd-code", null); home(); }
      return;
    }
    keep.set("sessionStorage", "dd-code", res.code);
    keep.set("localStorage", "dd-last", JSON.stringify({ code: res.code, name: data.name }));
    keep.set("localStorage", "dd-name", data.name);
    history.replaceState(null, "", location.pathname);
  });
}

socket.on("connect", () => {
  const code = keep.get("sessionStorage", "dd-code"), name = keep.get("localStorage", "dd-name");
  if (code && name) enter("join_room", { code, name, auto: true });
});
socket.on("disconnect", () => toast("Connection lost. Reconnecting..."));
socket.on("kicked", () => { keep.set("sessionStorage", "dd-code", null); home(); toast("You joined this room from somewhere else."); });
socket.on("state", v => {
  if (!inRoom) return;
  view = v;
  clockEnd = performance.now() + v.timeLeft;
  if (!busy) draw();
});

$("#exitBtn").onclick = () => $("#exitDialog").showModal();
$("#exitDialog").onclose = e => {
  if (e.target.returnValue !== "leave") return;
  e.target.returnValue = "";
  keep.set("sessionStorage", "dd-code", null);
  send("leave_room");
  home();
};

/* ---------- shared UI ---------- */
function show(html) {
  stage.innerHTML = html;
  stage.classList.remove("enter"); void stage.offsetWidth; stage.classList.add("enter");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// Abstract seal built from the fighter's name, used when there is no portrait image.
function seal(h) {
  let n = [...h.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const pick = m => { n = (n * 1103515245 + 12345) >>> 0; return (n >>> 16) % m; };
  const sides = 3 + pick(6), spokes = 6 + pick(12), hue = 135 + pick(40);
  const poly = r => Array.from({ length: sides }, (_, i) => {
    const a = i / sides * Math.PI * 2 - Math.PI / 2;
    return `${50 + r * Math.cos(a)},${50 + r * Math.sin(a)}`;
  }).join(" ");
  const ticks = Array.from({ length: spokes }, (_, i) =>
    `<line x1="50" y1="${3 + pick(5)}" x2="50" y2="${13 + pick(6)}" transform="rotate(${i * 360 / spokes} 50 50)"/>`).join("");
  const initials = h.name.split(/[ -]/).map(w => w[0]).slice(0, 2).join("");
  return `<span class="seal"><svg viewBox="0 0 100 100" fill="none" stroke="hsl(${hue} 60% 55%)" aria-hidden="true">
    <g class="ring" stroke-width="1.4">${ticks}<circle cx="50" cy="50" r="44" stroke-dasharray="${8 + pick(30)} ${3 + pick(8)}"/></g>
    <g class="ring back"><polygon points="${poly(36)}" stroke="#b9c9c2" stroke-width="1"/><polygon points="${poly(29)}" transform="rotate(${180 / sides} 50 50)" stroke-width=".8"/></g>
  </svg><i>${esc(initials)}</i>${h.img ? `<img src="${esc(h.img)}" alt="" onerror="this.remove()">` : ""}</span>`;
}

const pct = (hp, max) => Math.round(hp / max * 100);
const bar = (hp, max = 100) => `<div class="hp"><u style="width:${pct(hp, max)}%"></u><i style="width:${pct(hp, max)}%"></i></div>`;
const waitNote = () => view.waiting ? `<p class="waitnote">Welcome back. You're in again from the next turn.</p>` : "";

async function doors(title) {
  const s = $("#shutter");
  busy = true;
  s.querySelector("b").textContent = title;
  s.classList.add("on"); void s.offsetWidth; s.classList.add("closed");
  await wait(850);
  busy = false;
  if (inRoom) draw();
  s.classList.remove("closed");
  await wait(450);
  s.classList.remove("on");
}

/* ---------- home ---------- */
function home() {
  inRoom = false; view = null; screenKey = ""; doorName = ""; keyBid = null;
  $("#layout").classList.add("solo");
  $("#side").hidden = $("#exitBtn").hidden = $("#roomTag").hidden = true;
  $("#phaseTag").textContent = "";
  let last = null;
  try { last = JSON.parse(keep.get("localStorage", "dd-last")); } catch { /* ignore */ }
  const invited = new URLSearchParams(location.search).get("room") || "";
  show(`
    <div class="kicker chrome-text">Avengers</div>
    <h1 class="chrome-text">Doomsday</h1>
    <p class="sub">Bid on fighters you can't read. Send one into the dark. Outlast the table.</p>
    <div class="panel narrow">
      <label for="name">Your name</label>
      <input id="name" maxlength="14" autocomplete="off" placeholder="Commander" value="${esc(keep.get("localStorage", "dd-name") || "")}">
      <button class="btn green wide" id="create" type="button">Create room</button>
      <div class="or">or join a friend</div>
      <form class="joinline" id="join">
        <input id="code" maxlength="9" autocomplete="off" placeholder="DOOM-XXXX" aria-label="Room code" value="${esc(invited)}">
        <button class="btn">Join room</button>
      </form>
      ${last ? `<button class="btn ghost wide" id="rejoin" type="button">Rejoin ${esc(last.code)} as ${esc(last.name)}</button>` : ""}
    </div>
    <div class="rules">
      <div><b>Bid blind</b>$100M each. Draft four. Attack, defence and health stay sealed.</div>
      <div><b>Clash</b>Pick one fighter in secret. Watch the health bars to work out what's hidden.</div>
      <div><b>Survive</b>Lose all four and you spectate. Spare cash buys replacements.</div>
    </div>`);
  const name = () => { const n = $("#name").value.trim(); if (!n) { toast("Type your name first."); $("#name").focus(); } return n; };
  $("#create").onclick = () => { const n = name(); if (n) enter("create_room", { name: n }); };
  $("#join").onsubmit = e => {
    e.preventDefault();
    const n = name(), code = $("#code").value.trim();
    if (!n) return;
    if (!code) return toast("Type the room code your friend sent.");
    enter("join_room", { name: n, code });
  };
  if (last) $("#rejoin").onclick = () => enter("join_room", last);
}

/* ---------- drawing the current state ---------- */
function draw() {
  const v = view;
  const door = v.phase === "auction" ? (v.lot.reserve ? "Reserves" : "The Auction")
    : v.phase === "select" ? `Round ${v.round}`
    : v.phase === "over" ? (v.winner === v.you ? "Victory" : "Fallen") : "";
  if (door && door !== doorName) { doorName = door; return doors(door); }

  $("#roomTag").textContent = v.code;
  $("#roomTag").hidden = $("#exitBtn").hidden = false;
  $("#phaseTag").textContent = { lobby: "Lobby", auction: "Auction", select: `Round ${v.round}`, reveal: `Round ${v.round}`, rebuy: "Re-buy", over: "Game over" }[v.phase];
  $("#layout").classList.toggle("solo", v.phase === "lobby");
  $("#side").hidden = v.phase === "lobby";
  if (v.phase !== "lobby") drawSide();

  const key = `${v.phase}:${v.stage}`;
  const fresh = key !== screenKey || v.phase === "lobby";
  if (fresh) { screenKey = key; keyBid = null; }
  screens[v.phase](fresh);
}

function drawSide() {
  $("#players").innerHTML = view.players.map(p => {
    const up = p.roster.filter(f => f.hp > 0), down = p.roster.filter(f => f.hp <= 0);
    const slots = [...up, ...down];
    return `<section class="player ${p.id === view.you ? "me" : ""} ${view.round && !up.length ? "out" : ""}">
      <header><div>${esc(p.name)}<em class="tag">${p.id === view.you ? "you" : p.bot ? "computer" : p.away ? "away" : ""}</em></div><span>$${p.budget}M</span></header>
      <div class="slots">${Array.from({ length: 4 }, (_, i) => {
        const f = slots[i];
        return f ? `<div class="slot ${f.hp <= 0 ? "dead" : ""}">${bar(f.hp, f.max)}${esc(f.name)}</div>` : `<div class="slot">${bar(0)}open</div>`;
      }).join("")}</div></section>`;
  }).join("");
  $("#log").innerHTML = view.log.map(t => `<li>${esc(t)}</li>`).join("");
}

const screens = {
  lobby() {
    const host = isHost();
    const list = view.players.map(p => `<li><span>${esc(p.name)}</span><span><em>${
      p.id === view.you ? "you" : p.id === view.hostId ? "host" : p.bot ? "computer" : p.away ? "away" : "ready"}</em>${
      host && p.bot ? `<button class="mini" data-remove="${p.id}" type="button">Remove</button>` : ""}</span></li>`).join("");
    const html = `<div class="panel narrow">
        <p class="sub" style="margin:0">Room code</p>
        <div class="code chrome-text">${esc(view.code)}</div>
        <div class="row" style="margin-top:8px"><button class="mini" id="copy" type="button">Copy code</button><button class="mini" id="link" type="button">Copy invite link</button></div>
        <ul class="joined">${list}</ul>
        ${host ? `<div class="row">
            <button class="btn ghost" id="bot" type="button" ${view.players.length >= 6 ? "disabled" : ""}>Add computer player</button>
            <button class="btn green" id="go" type="button" ${view.players.length < 2 ? "disabled" : ""}>Start the auction</button></div>`
          : `<p class="sub" style="margin:18px 0 0">Waiting for the host to start.</p>`}
      </div>
      <p class="sub" style="margin-top:16px">${view.players.length} of 6 seats filled. You need at least 2.</p>`;
    if (stage.dataset.lobby === html && $("#copy")) return; // nothing changed, don't re-animate
    const first = !$("#copy");
    stage.dataset.lobby = html;
    if (first) show(html); else { stage.classList.remove("enter"); stage.innerHTML = html; }
    const copy = text => (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => toast("Copied."), () => toast(text));
    $("#copy").onclick = () => copy(view.code);
    $("#link").onclick = () => copy(`${location.origin}/?room=${view.code}`);
    if (host) {
      $("#bot").onclick = () => send("add_bot");
      $("#go").onclick = () => send("start_game");
      stage.querySelectorAll("[data-remove]").forEach(b => b.onclick = () => send("remove_bot", { id: +b.dataset.remove }));
    }
  },

  auction(fresh) {
    const lot = view.lot, h = lot.hero, me = mine();
    if (fresh) {
      show(`${waitNote()}
        <p class="sub" style="margin:0 0 14px">${lot.reserve ? "Reserve auction" : `Opening draft, lot ${lot.no}. Everyone needs four.`}</p>
        <div class="auction">
          <article class="lot"><div class="lot-in">${seal(h)}
            <h4>${esc(h.name)}</h4><p>${esc(h.line)}. Opens at $${h.base}M</p>
            <div class="sealed"><span><b>??</b>Attack</span><span><b>??</b>Defence</span><span><b>??</b>Health</span></div>
          </div></article>
          <div class="block" id="block">
            <div class="clockline">
              <div class="clock" id="clock"><svg viewBox="0 0 120 120"><circle class="track" cx="60" cy="60" r="52"/><circle class="arc" cx="60" cy="60" r="52"/></svg><b></b></div>
              <div><div class="price chrome-text" id="price"></div><div class="leader" id="leader"></div></div>
            </div>
            <div class="bids">
              <button class="btn green" data-add="1"></button>
              <button class="btn" data-add="3"></button>
              <button class="btn" data-add="7"></button>
              <button class="btn ghost" id="pass">Pass</button>
            </div>
            <div class="hint" id="hint"></div>
            <ul class="feed" id="feed"></ul>
          </div>
        </div>`);
      stage.querySelectorAll("[data-add]").forEach(b => b.onclick = () => send("place_bid", { amount: +b.dataset.amount }));
      $("#pass").onclick = () => send("pass");
      keyBid = i => { const b = stage.querySelectorAll("[data-add]")[i]; if (b && !b.disabled) b.click(); };
    }

    const open = 4 - me.roster.filter(f => f.hp > 0).length;
    const blocked = lot.done || view.waiting || lot.passed || lot.leader === view.you || !lot.bidding;
    const amount = add => lot.leader ? lot.price + add : lot.price + add - 1;
    stage.querySelectorAll("[data-add]").forEach(b => {
      const v = amount(+b.dataset.add);
      b.dataset.amount = v;
      b.textContent = `Bid $${v}M`;
      b.disabled = blocked || open <= 0 || me.budget < v;
    });
    $("#pass").disabled = blocked;
    const price = $("#price"), text = `$${lot.price}M`;
    if (price.textContent !== text) {
      price.textContent = text;
      price.classList.remove("bump"); void price.offsetWidth; price.classList.add("bump");
    }
    $("#leader").textContent = !lot.leader ? "No bids yet" : lot.leader === view.you ? "You hold the bid" : `${playerName(lot.leader)} holds the bid`;
    $("#leader").classList.toggle("you", lot.leader === view.you);
    $("#feed").innerHTML = lot.bids.map(b => `<li><span>${esc(b.name)}</span><span>$${b.amount}M</span></li>`).join("");
    $("#hint").textContent =
      view.out ? "You're spectating." :
      !lot.bidding ? (open <= 0 ? "Your squad is full." : "You're sitting this one out.") :
      view.waiting ? "Watch this one. You can bid on the next." :
      lot.passed ? "You passed." :
      me.budget < amount(1) ? "Not enough cash for this one." :
      `You have $${me.budget}M and ${open} open ${open > 1 ? "slots" : "slot"}. Keys 1, 2, 3 bid.`;
    if (lot.done && !$(".stamp", stage)) {
      const label = !lot.leader ? "Unsold" : lot.leader === view.you ? "Yours" : "Sold";
      $("#block").insertAdjacentHTML("beforeend", `<div class="stamp ${lot.leader ? "" : "none"}">${label}</div>`);
    }
  },

  select(fresh) {
    const s = view.select, me = mine();
    const canPick = s.foe && !view.waiting && s.pick === null;
    if (fresh) {
      const title = !s.foe ? (view.out ? "You're spectating. Fighters are being chosen." : "You sit this round out.")
        : `You face ${esc(s.foe)}. Choose in secret.`;
      show(`${waitNote()}
        <h3 class="chrome-text">Round ${view.round}</h3>
        <p class="sub">${title}${view.surge > 1 ? ` Doomsday clock: all damage ×${view.surge}.` : ""}</p>
        ${s.foe ? `<div class="squad">${me.roster.map((f, i) => `
          <button class="pick" data-i="${i}" data-dead="${f.hp <= 0 ? 1 : ""}"><div>${seal(f)}
            <strong>${esc(f.name)}</strong>${bar(f.hp, f.max)}
            <small>${f.hp > 0 ? `${f.hp} HP. ${esc(f.record)}` : "Knocked out"}</small></div></button>`).join("")}
        </div>
        <div class="row"><button class="btn green" id="lock" disabled>Lock in</button></div>` : ""}
        <div class="countdown" id="count"></div>`);
      let choice = null;
      stage.querySelectorAll(".pick").forEach(b => b.onclick = () => {
        stage.querySelectorAll(".pick").forEach(x => x.classList.toggle("sel", x === b));
        choice = +b.dataset.i;
        $("#lock").disabled = false;
        $("#lock").textContent = `Send ${me.roster[choice].name}`;
      });
      if ($("#lock")) $("#lock").onclick = () => send("lock_fighter", { index: choice });
    }
    stage.querySelectorAll(".pick").forEach(b => {
      b.disabled = !canPick || !!b.dataset.dead;
      if (s.pick !== null) b.classList.toggle("sel", +b.dataset.i === s.pick);
    });
    if ($("#lock") && !canPick) {
      $("#lock").disabled = true;
      $("#lock").textContent = s.pick !== null ? "Locked in. Waiting for others" : "Choosing for you this round";
    }
  },

  reveal(fresh) {
    if (fresh) animateDuel();
    const go = $("#continue");
    if (go && view.ready) { go.disabled = true; go.textContent = "Waiting for others"; }
  },

  rebuy(fresh) {
    const me = mine(), lost = 4 - me.roster.filter(f => f.hp > 0).length;
    const asking = view.rebuy.asked && !view.rebuy.answered;
    if (fresh || (!asking && $("[data-v]", stage))) {
      show(`${waitNote()}<div class="panel narrow" style="text-align:center">
        <h3 class="chrome-text">${asking ? "Reinforce?" : "Hold on"}</h3>
        <p class="sub">${asking ? `You're ${lost} ${lost > 1 ? "fighters" : "fighter"} short and hold $${me.budget}M.` : "Others are deciding whether to buy."}</p>
        ${asking ? `<div class="row"><button class="btn green" data-v="1">Enter the re-buy</button><button class="btn ghost" data-v="">Hold the cash</button></div>` : ""}
        <div class="countdown" id="count"></div></div>`);
      stage.querySelectorAll("[data-v]").forEach(b => b.onclick = () => send("rebuy_decision", { buy: !!b.dataset.v }));
    }
  },

  over(fresh) {
    if (fresh) {
      const w = view.players.find(p => p.id === view.winner);
      show(`<div class="champion">
        <p class="sub">${view.tie ? "Everyone fell. The fullest wallet wins." : "Last squad standing"}</p>
        <h1 class="chrome-text">${w.id === view.you ? "You" : esc(w.name)}</h1>
        <p class="sub">${view.round} ${view.round > 1 ? "rounds" : "round"} fought, $${w.budget}M unspent. Sealed files are now open.</p>
        <div class="squad">${w.roster.map(f => `
          <div class="pick"><div>${seal(f)}<strong>${esc(f.name)}</strong>${bar(f.hp, f.max)}<small>Attack ${f.atk}, defence ${f.def}, ${f.hp} HP</small></div></div>`).join("")}</div>
        <div class="row" id="again"></div>
      </div>`);
    }
    $("#again").innerHTML = isHost() ? `<button class="btn green">Play again with this room</button>` : `<p class="sub">The host can start another game.</p>`;
    if (isHost()) $("#again button").onclick = () => send("play_again");
  },
};

async function animateDuel() {
  const d = view.duels.find(x => x.a === view.you || x.b === view.you) || view.duels[0];
  const flip = d.b === view.you; // you always stand on the left
  const [a, b, fa, fb] = flip ? [d.b, d.a, d.fb, d.fa] : [d.a, d.b, d.fa, d.fb];
  const card = (who, f, cls) => `
    <div class="fighter ${cls}">
      <div class="frame"><div>${seal(f)}</div></div>
      <h4>${esc(f.name)}</h4><div class="who">${esc(playerName(who))}</div>
      ${bar(f.before, f.max)}<div class="num">${f.before} HP</div>
    </div>`;
  const others = view.duels.filter(x => x !== d).map(x =>
    `<p>${esc(playerName(x.a))}: ${esc(x.fa.name)} (${x.fa.hp} HP) fought ${esc(playerName(x.b))}: ${esc(x.fb.name)} (${x.fb.hp} HP)</p>`).join("")
    + (view.bye ? `<p>${esc(view.bye === view.you ? "You sat" : playerName(view.bye) + " sat")} this round out.</p>` : "");
  show(`${waitNote()}
    <h3 class="chrome-text">Round ${view.round}</h3>
    <p class="sub">${a === view.you ? "Your fight" : "Spectating"}${view.surge > 1 ? `. Doomsday clock ×${view.surge}` : ""}</p>
    <div class="arena" id="arena">${card(a, fa, "left")}<div class="vs chrome-text">vs</div>${card(b, fb, "right")}</div>
    <div class="verdict" id="verdict"></div>
    <div class="others">${others}</div>
    <div class="row"><button class="btn green" id="continue" disabled>Continue</button></div>`);

  const arena = $("#arena"), [left, right] = stage.querySelectorAll(".fighter");
  const here = () => arena.isConnected; // the server may have moved on
  await wait(1100); if (!here()) return;
  left.classList.add("strike"); right.classList.add("strike");
  await wait(270); if (!here()) return;
  document.body.insertAdjacentHTML("beforeend", `<div class="flash"></div>`);
  setTimeout(() => $(".flash")?.remove(), 500);
  arena.classList.add("shake");
  for (const [el, f] of [[left, fa], [right, fb]]) {
    el.insertAdjacentHTML("beforeend", `<div class="float ${f.dmg ? "" : "zero"}">${f.dmg ? "−" + f.dmg : "Held"}</div>`);
    $(".hp i", el).style.width = $(".hp u", el).style.width = pct(f.hp, f.max) + "%";
    $(".num", el).textContent = `${f.hp} HP`;
    const float = $(".float", el);
    float.onanimationend = () => float.remove();
  }
  await wait(1200); if (!here()) return;
  for (const [el, f] of [[left, fa], [right, fb]]) if (!f.hp) {
    el.classList.remove("left", "right", "strike");
    el.style.animation = "none";
    el.classList.add("dead");
    el.insertAdjacentHTML("beforeend", `<div class="stamp">Down</div>`);
  }
  $("#verdict").textContent = !fa.dmg && !fb.dmg ? "Stalemate. Neither one gave ground."
    : fa.dmg === fb.dmg ? "An even trade." : `${fa.dmg < fb.dmg ? fa.name : fb.name} came out ahead.`;
  const go = $("#continue");
  go.disabled = view.ready;
  go.onclick = () => { go.disabled = true; go.textContent = "Waiting for others"; send("ready"); };
}

/* ---------- timers, keys ---------- */
setInterval(() => {
  if (!view) return;
  const left = Math.max(0, (clockEnd - performance.now()) / 1000);
  const clock = $("#clock");
  if (clock) {
    const t = view.lot?.done ? 0 : left;
    $("b", clock).textContent = Math.ceil(t);
    $(".arc", clock).style.strokeDashoffset = 326.7 * (1 - Math.min(1, t / 10));
    clock.classList.toggle("urgent", t <= 3);
  }
  const count = $("#count");
  if (count) count.textContent = `${Math.ceil(left)}s`;
}, 100);
addEventListener("keydown", e => { if (keyBid && "123".includes(e.key) && !e.repeat && !e.target.closest("input")) keyBid(+e.key - 1); });

/* ---------- background: a storm over a ruined city ---------- */
(function sky() {
  const c = $("#sky"), g = c.getContext("2d");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const city = document.createElement("canvas");
  let W, H, bolt = null, nextBolt = 2500;
  const r = (a, b) => a + Math.random() * (b - a);
  const clouds = Array.from({ length: 16 }, () => ({ x: Math.random(), y: r(0, .42), s: r(.18, .42), v: r(.000004, .000016) }));
  const rain = Array.from({ length: 130 }, () => ({ x: Math.random(), y: Math.random(), v: r(.008, .016), l: r(8, 22) }));

  // Skylines are painted once and reused every frame.
  function paintCity() {
    city.width = W; city.height = H;
    const k = city.getContext("2d");
    const layer = (base, min, max, colour, windows) => {
      for (let x = -20; x < W;) {
        const w = r(26, 80), edge = Math.abs(x + w / 2 - W / 2) / (W / 2 || 1);
        const h = r(min, max) * H * (.45 + edge * .75), top = base - h;
        k.fillStyle = colour;
        k.beginPath();
        k.moveTo(x, H); k.lineTo(x, top);
        if (Math.random() < .35) k.lineTo(x + w * .5, top - r(20, 70));                   // spire
        else { k.lineTo(x + w * .3, top - r(0, 16)); k.lineTo(x + w * .55, top + r(4, 26)); } // broken roof
        k.lineTo(x + w, top + r(0, 14)); k.lineTo(x + w, H); k.fill();
        if (windows) for (let i = 0; i < h / 30; i++) if (Math.random() < .3) {
          k.fillStyle = "#2fe07c55";
          k.fillRect(x + r(5, w - 8), top + r(18, h), 2, 5);
        }
        x += w + r(-4, 10);
      }
    };
    layer(H * .93, .1, .27, "#0a2418", false);
    layer(H * .99, .06, .2, "#04120c", true);
    layer(H * 1.03, .03, .11, "#020906", false);
  }

  function fork(x, y, end, spread) {
    const points = [[x, y]];
    while (y < end) { y += r(18, 42); x += r(-spread, spread); points.push([x, y]); }
    return points;
  }

  function strike(t) {
    const main = fork(r(.08, .92) * W, -10, H * r(.45, .75), 34);
    const from = main[main.length * .4 | 0];
    bolt = { born: t, paths: [main, fork(from[0], from[1], from[1] + H * .2, 40)] };
  }

  function size() { W = c.width = innerWidth; H = c.height = innerHeight; paintCity(); if (still) frame(0); }

  function frame(t) {
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, "#020806"); sky.addColorStop(.6, "#08271a"); sky.addColorStop(1, "#14593a");
    g.fillStyle = sky; g.fillRect(0, 0, W, H);

    for (const cl of clouds) {
      const x = ((cl.x + t * cl.v) % 1.4 - .2) * W, y = cl.y * H, s = cl.s * Math.max(W, 700);
      const fog = g.createRadialGradient(x, y, 0, x, y, s);
      fog.addColorStop(0, "#1c6e4738"); fog.addColorStop(1, "#1c6e4700");
      g.fillStyle = fog; g.fillRect(x - s, y - s, s * 2, s * 2);
    }

    if (!still && t > nextBolt) { strike(t); nextBolt = t + r(5000, 11000); }
    if (bolt) {
      const fade = 1 - (t - bolt.born) / 600;
      if (fade <= 0) bolt = null;
      else {
        g.fillStyle = `rgba(90, 255, 160, ${fade * .07})`; g.fillRect(0, 0, W, H);
        g.strokeStyle = `rgba(215, 255, 232, ${fade * .8})`;
        g.shadowColor = "#2fe07c"; g.shadowBlur = 18;
        bolt.paths.forEach((path, i) => {
          g.lineWidth = i ? 1 : 2.2;
          g.beginPath(); path.forEach(([x, y]) => g.lineTo(x, y)); g.stroke();
        });
        g.shadowBlur = 0;
      }
    }

    g.drawImage(city, 0, 0);
    g.strokeStyle = "#b9ffd622"; g.lineWidth = 1; g.beginPath();
    for (const d of rain) {
      d.y += d.v; if (d.y > 1) { d.y = -.05; d.x = Math.random(); }
      g.moveTo(d.x * W, d.y * H); g.lineTo(d.x * W - d.l * .25, d.y * H + d.l);
    }
    g.stroke();

    // Darken the middle so text stays easy to read.
    g.fillStyle = "#01060455"; g.fillRect(0, 0, W, H);
    if (!still) requestAnimationFrame(frame);
  }

  addEventListener("resize", size);
  size();
  if (!still) requestAnimationFrame(frame);
})();

home();
