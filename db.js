// Supabase access. The secret key stays on the server and is never sent to a browser.
const { createClient } = require("@supabase/supabase-js");
const localHeroes = require("./heroes.json");

const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
const db = SUPABASE_URL && SUPABASE_SECRET_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

async function loadHeroes() {
  if (!db) return localHeroes;
  const rows = check(await db.from("heroes").select("*"));
  if (rows.length < 16) throw new Error("The heroes table is nearly empty. Run supabase.sql in the SQL Editor.");
  return rows.map(h => ({ id: h.id, name: h.name, base: h.base_price, atk: h.atk, def: h.def, hp: h.max_hp, line: h.line, img: h.image_url }));
}

async function loadRooms(maxAgeMs) {
  if (!db) return [];
  const since = new Date(Date.now() - maxAgeMs).toISOString();
  return check(await db.from("rooms").select("state").gte("updated_at", since)).map(row => row.state);
}

// Writes are queued per room so an older snapshot can never overwrite a newer one.
const queues = new Map();
function queue(code, job) {
  const next = (queues.get(code) || Promise.resolve()).then(job).catch(e => console.error("Supabase:", e.message));
  queues.set(code, next);
  return next;
}

const saveRoom = room => db && queue(room.code, async () =>
  check(await db.from("rooms").upsert({ code: room.code, state: room, updated_at: new Date().toISOString() })));

const deleteRoom = code => db && queue(code, async () => check(await db.from("rooms").delete().eq("code", code)));

const saveMatch = room => db && queue(room.code, async () => check(await db.from("matches").insert({
  room_code: room.code,
  winner: room.players.find(p => p.id === room.winner).name,
  rounds: room.round,
  players: room.players.map(p => ({ name: p.name, bot: p.bot, budget: p.budget, roster: p.roster.map(f => f.name) })),
})));

module.exports = { connected: !!db, loadHeroes, loadRooms, saveRoom, deleteRoom, saveMatch };
