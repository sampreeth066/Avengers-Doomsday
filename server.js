require("dotenv").config({ quiet: true });
const path = require("path");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");
const game = require("./game");
const db = require("./db");

const app = express();
app.use(express.static(path.join(__dirname, "public")));
const server = http.createServer(app);
const io = new Server(server);

const rooms = new Map();                 // code -> room
const ROOM_LIFE = 2 * 60 * 60 * 1000;    // empty rooms are deleted after 2 hours
const BLIP = 8000;                       // reconnecting this fast costs no turn
let heroes = [];

const sockets = code => [...(io.sockets.adapter.rooms.get(code) || [])].map(id => io.sockets.sockets.get(id));

// Send each player their own view, and save the room shortly after.
const saveTimers = new Map();
function publish(room) {
  for (const s of sockets(room.code)) s.emit("state", game.view(room, s.data.seat));
  if (room.phase === "over" && !room.recorded) { room.recorded = true; db.saveMatch(room); }
  if (room.phase !== "over") room.recorded = false;
  clearTimeout(saveTimers.get(room.code));
  saveTimers.set(room.code, setTimeout(() => db.saveRoom(room), 400));
}

function newCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do code = "DOOM-" + Array.from({ length: 4 }, () => letters[Math.random() * letters.length | 0]).join("");
  while (rooms.has(code));
  return code;
}

const cleanName = n => String(n || "").replace(/\s+/g, " ").trim().slice(0, 14);
function cleanCode(c) {
  const s = String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return "DOOM-" + (s.length > 4 && s.startsWith("DOOM") ? s.slice(4) : s);
}

function sit(socket, room, seat) {
  socket.join(room.code);
  socket.data = { code: room.code, seat: seat.id };
  room.touched = Date.now();
}

// explicit = the player pressed Exit; otherwise the connection dropped.
function leave(socket, explicit) {
  const { code, seat } = socket.data;
  socket.data = {};
  if (!code) return;
  socket.leave(code);
  const room = rooms.get(code);
  const p = room?.players.find(x => x.id === seat);
  if (!p || sockets(code).some(s => s.data.seat === seat)) return;
  room.touched = Date.now();
  if (room.phase === "lobby" && explicit) room.players = room.players.filter(x => x !== p);
  else { p.away = true; p.leftAt = explicit ? 0 : Date.now(); }
  game.fixHost(room);
  publish(room);
}

io.on("connection", socket => {
  const handle = (event, fn) => socket.on(event, (data, reply) => {
    const done = typeof reply === "function" ? reply : () => {};
    try { fn(data || {}, done); }
    catch (e) { console.error(event, e); done({ error: "Something went wrong on the server." }); }
  });

  handle("create_room", ({ name, token }, done) => {
    name = cleanName(name);
    if (!name || typeof token !== "string" || token.length < 8) return done({ error: "Type your name first." });
    if (rooms.size >= 500) return done({ error: "The server is full. Try again later." });
    leave(socket, true);
    const room = game.createRoom(newCode());
    rooms.set(room.code, room);
    sit(socket, room, game.addPlayer(room, name, token));
    done({ code: room.code });
    publish(room);
  });

  handle("join_room", ({ code, name, token }, done) => {
    name = cleanName(name);
    const room = rooms.get(cleanCode(code));
    if (!name || typeof token !== "string" || token.length < 8) return done({ error: "Type your name first." });
    if (!room) return done({ error: "No room with that code." });
    leave(socket, true);

    // Returning players are matched by their browser token, or by name if their seat is empty.
    const sameName = room.players.find(p => p.name.toLowerCase() === name.toLowerCase());
    let seat = room.players.find(p => p.token === token) || (sameName && !sameName.bot && sameName.away ? sameName : null);

    if (seat) {
      const paused = !room.players.some(p => !p.bot && !p.away);
      for (const s of sockets(room.code)) if (s.data.seat === seat.id) { s.emit("kicked"); s.leave(room.code); s.data = {}; }
      const blip = seat.leftAt && Date.now() - seat.leftAt < BLIP;
      if (seat.away && !blip && room.phase !== "lobby") seat.waitStage = room.stage;
      seat.away = false; seat.token = token;
      sit(socket, room, seat);
      if (paused) game.resume(room);
    } else {
      if (sameName) return done({ error: "That name is taken in this room." });
      if (room.phase !== "lobby") return done({ error: "That game has started. To rejoin, use the name you played with." });
      if (room.players.length >= game.MAX_PLAYERS) return done({ error: "That room is full." });
      sit(socket, room, game.addPlayer(room, name, token));
    }
    game.fixHost(room);
    done({ code: room.code });
    publish(room);
  });

  handle("leave_room", (_, done) => { leave(socket, true); done({}); });
  socket.on("disconnect", () => leave(socket, false));

  // Everything below needs a seat in a room.
  const action = (event, fn) => handle(event, data => {
    const room = rooms.get(socket.data.code);
    const p = room?.players.find(x => x.id === socket.data.seat);
    if (!p) return;
    fn(room, p, data);
    publish(room);
  });
  const hostOnly = fn => (room, p, data) => { if (p.id === room.hostId) fn(room, p, data); };

  action("add_bot", hostOnly(room => game.addBot(room)));
  action("remove_bot", hostOnly((room, _, { id }) => {
    if (room.phase === "lobby") room.players = room.players.filter(p => !(p.bot && p.id === id));
  }));
  action("start_game", hostOnly(room => game.start(room, heroes)));
  action("play_again", hostOnly(room => game.playAgain(room)));
  action("place_bid", (room, p, { amount }) => game.bid(room, p, amount));
  action("pass", (room, p) => game.pass(room, p));
  action("lock_fighter", (room, p, { index }) => game.lockFighter(room, p, index));
  action("ready", (room, p) => game.ready(room, p));
  action("rebuy_decision", (room, p, { buy }) => game.decide(room, p, !!buy));
});

setInterval(() => {
  for (const room of rooms.values()) {
    try {
      if (game.tick(room)) publish(room);
    } catch (e) { console.error(room.code, e); }
    const someone = room.players.some(p => !p.bot && !p.away);
    if (someone) room.touched = Date.now();
    else if (Date.now() - room.touched > ROOM_LIFE) { rooms.delete(room.code); db.deleteRoom(room.code); }
  }
}, 150);

(async () => {
  heroes = await db.loadHeroes();
  for (const room of await db.loadRooms(ROOM_LIFE)) {
    room.players.forEach(p => { if (!p.bot) { p.away = true; p.leftAt = 0; } });
    room.touched = Date.now();
    rooms.set(room.code, room);
  }
  const port = process.env.PORT || 3000;
  server.listen(port, () => {
    console.log(`Avengers Doomsday running at http://localhost:${port}`);
    console.log(db.connected ? `Supabase connected. ${heroes.length} fighters, ${rooms.size} rooms restored.`
      : "No Supabase keys in .env, so nothing will be saved. Using heroes.json.");
  });
})().catch(e => { console.error("Could not start:", e.message); process.exit(1); });
