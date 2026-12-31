-- Teleophthalmology database. Safe to run again: it only creates what is missing.
create schema if not exists tele;

-- The two roles: 'remote' (the remote doctor at the village) and 'doctor' (the ophthalmologist).
create table if not exists tele.users (
  id            serial primary key,
  username      text not null unique,
  name          text not null,
  role          text not null check (role in ('doctor', 'remote')),
  password_hash text not null,
  mobile        text not null default '',
  fails         int  not null default 0,
  locked_until  timestamptz,
  created_at    timestamptz not null default now()
);

create table if not exists tele.sessions (
  token_hash text primary key,
  user_id    int not null references tele.users on delete cascade,
  expires_at timestamptz not null
);

-- running numbers: patient IDs per day, case numbers
create table if not exists tele.counters (
  k text primary key,
  n int not null
);

create table if not exists tele.patients (
  pid          text primary key,
  name         text not null,
  surname      text not null,
  age          int check (age between 0 and 120),
  sex          text not null default '',
  village      text not null,
  mobile       text not null,
  aadhaar_last4 text not null default '',
  aadhaar_hash text unique,
  created_by   int not null references tele.users,
  created_at   timestamptz not null default now()
);

create table if not exists tele.cases (
  id          serial primary key,
  no          text not null unique,
  pid         text not null references tele.patients,
  remote_user int  not null references tele.users,
  status      text not null default 'New' check (status in ('New', 'Prescribed', 'Call for exam')),
  chief       text not null,
  systemic    text not null default '',
  ocular      text not null default '',
  lens        text not null default '',
  impressions jsonb not null default '[]',   -- suggestions from the complaints at the time of sending
  photos      jsonb not null,                -- photo details; the picture bytes are in tele.files
  created_at  timestamptz not null default now(),
  dx          text,
  rx          text,
  advice      text,
  note        text,
  answered_by int references tele.users,
  answered_at timestamptz,
  send_key    text,                          -- set by the sender, so that sending the same intake twice makes one case
  unique (remote_user, send_key)
);
create index if not exists cases_remote on tele.cases (remote_user, created_at desc);
create index if not exists cases_patient on tele.cases (pid);

-- picture files, named by the SHA-256 of their bytes (so the same picture is stored once),
-- cut into parts because a single web request is limited in size
create table if not exists tele.files (
  id         text primary key,
  type       text not null,
  size       int  not null,
  parts      int  not null,
  created_by int  not null references tele.users,
  created_at timestamptz not null default now()
);
create table if not exists tele.file_parts (
  file_id text not null,
  seq     int  not null,
  data    bytea not null,
  primary key (file_id, seq)
);
