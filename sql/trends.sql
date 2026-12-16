-- Run once in the Supabase SQL editor.
create table if not exists trend_topics (
  id bigint generated always as identity primary key,
  day date not null,
  term text not null,
  rank int,
  score numeric,
  google_traffic bigint,
  bing_weekly numeric,
  planner_volume bigint,
  news jsonb default '[]'::jsonb,
  angle text,
  category text,
  created_at timestamptz not null default now(),
  unique (day, term)
);
alter table trend_topics enable row level security; -- no policies: only the service-role key can read/write
