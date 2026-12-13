-- Avengers Doomsday: run this whole file once in Supabase > SQL Editor > New query > Run.
-- It is safe to run again. Running it again resets fighter stats to the values below.

create table if not exists public.heroes (
  id         text primary key,
  name       text not null,
  base_price int  not null check (base_price > 0),
  atk        int  not null check (atk between 1 and 100),
  def        int  not null check (def between 1 and 100),
  max_hp     int  not null default 100 check (max_hp > 0),
  line       text not null default '',
  image_url  text
);

-- One row per open room, so games survive a server restart.
create table if not exists public.rooms (
  code       text primary key,
  state      jsonb not null,
  updated_at timestamptz not null default now()
);

-- History of finished games.
create table if not exists public.matches (
  id          bigint generated always as identity primary key,
  room_code   text not null,
  winner      text not null,
  rounds      int  not null,
  players     jsonb not null,
  finished_at timestamptz not null default now()
);

-- Lock everything: browsers get no access. Only your server (secret key) can read and write.
alter table public.heroes  enable row level security;
alter table public.rooms   enable row level security;
alter table public.matches enable row level security;

revoke all on public.heroes, public.rooms, public.matches from anon, authenticated;
grant all on public.heroes, public.rooms, public.matches to service_role;

insert into public.heroes (id, name, base_price, atk, def, max_hp, line) values
  ('doctor-doom', 'Doctor Doom', 16, 95, 85, 100, 'Monarch of Latveria'),
  ('thor', 'Thor', 15, 90, 70, 100, 'God of Thunder'),
  ('scarlet-witch', 'Scarlet Witch', 14, 95, 45, 100, 'Chaos magic'),
  ('hulk', 'Hulk', 14, 85, 80, 100, 'Strongest there is'),
  ('captain-marvel', 'Captain Marvel', 13, 80, 75, 100, 'Binary powered'),
  ('doctor-strange', 'Doctor Strange', 13, 75, 80, 100, 'Sorcerer Supreme'),
  ('iron-man', 'Iron Man', 13, 80, 65, 100, 'Armoured Avenger'),
  ('magneto', 'Magneto', 12, 85, 65, 100, 'Master of magnetism'),
  ('captain-america', 'Captain America', 11, 65, 85, 100, 'The shield'),
  ('black-panther', 'Black Panther', 11, 70, 70, 100, 'King of Wakanda'),
  ('deadpool', 'Deadpool', 10, 85, 60, 100, 'Merc with a mouth'),
  ('wolverine', 'Wolverine', 11, 80, 55, 100, 'Adamantium claws'),
  ('spider-man', 'Spider-Man', 10, 70, 60, 100, 'Friendly neighbour'),
  ('loki', 'Loki', 9, 65, 60, 100, 'God of Mischief'),
  ('thing', 'Thing', 9, 60, 90, 100, 'Clobbering time'),
  ('namor', 'Namor', 9, 75, 60, 100, 'King of Talokan'),
  ('gambit', 'Gambit', 8, 70, 45, 100, 'Charged cards'),
  ('shang-chi', 'Shang-Chi', 8, 65, 65, 100, 'Master of kung fu'),
  ('winter-soldier', 'Winter Soldier', 7, 60, 55, 100, 'Metal arm'),
  ('shuri', 'Shuri', 7, 55, 45, 100, 'Wakandan genius'),
  ('yelena-belova', 'Yelena Belova', 6, 55, 50, 100, 'Black Widow'),
  ('ant-man', 'Ant-Man', 6, 45, 55, 100, 'Size shifter'),
  ('falcon', 'Falcon', 6, 50, 60, 100, 'Takes wing'),
  ('invisible-woman', 'Invisible Woman', 8, 45, 95, 100, 'Force fields'),
  ('mister-fantastic', 'Mister Fantastic', 7, 50, 75, 100, 'Stretched thin'),
  ('cyclops', 'Cyclops', 8, 75, 45, 100, 'Optic blast')
on conflict (id) do update set
  name = excluded.name, base_price = excluded.base_price, atk = excluded.atk,
  def = excluded.def, max_hp = excluded.max_hp, line = excluded.line;
