create table if not exists blueprints (
  id text primary key,
  role text not null check (role in ('defender', 'attacker')),
  map text not null,
  name text not null,
  soldiers integer not null,
  body text not null,
  created_at text not null default (datetime('now'))
);

create table if not exists battles (
  id text primary key,
  defender_id text not null references blueprints (id),
  attacker_id text not null references blueprints (id),
  seed integer not null,
  strict integer not null,
  sim_version integer not null,
  winner text not null check (winner in ('defender', 'attacker')),
  stats text not null,
  created_at text not null default (datetime('now'))
);
