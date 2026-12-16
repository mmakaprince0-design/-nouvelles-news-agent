-- Run this once in Supabase: SQL Editor > New query > paste > Run.
-- It creates the table the agent uses for drafts. Your existing "articles" table is not touched.

create table if not exists public.news_drafts (
  id                   bigserial primary key,
  created_at           timestamptz not null default now(),
  decided_at           timestamptz,

  source_name          text not null,
  source_url           text not null unique,
  source_title         text,
  source_published_at  timestamptz,

  headline             text,
  summary              text,
  category             text,
  confidence           text,

  -- pending = waiting for you, published = live, rejected = you said no,
  -- skipped = the AI judged it unsuitable, failed = publish error (tap Approve again to retry)
  status               text not null default 'pending'
                       check (status in ('pending','approved','published','rejected','skipped','failed')),
  telegram_message_id  bigint,
  article_slug         text,
  error                text
);

create index if not exists news_drafts_status_idx  on public.news_drafts (status);
create index if not exists news_drafts_created_idx on public.news_drafts (created_at desc);
create index if not exists news_drafts_message_idx on public.news_drafts (telegram_message_id);

-- Lock the table: nobody can read or write it with the public (anon) key that your website uses.
-- The agent uses the service-role key, which bypasses these rules.
alter table public.news_drafts enable row level security;
