# Nouvelles News agent

A daily agent that finds news leads, writes short **original** drafts with Claude, sends them to your
Telegram for approval, and publishes only the ones you approve. It replaces the news API.

```
Every morning (GitHub Actions)
  read RSS feeds (and X, once you add access)
  -> remove spam, old items and duplicates
  -> Claude writes an original headline + summary, with the source credited
  -> drafts saved in Supabase (status: pending)
  -> each draft arrives in Telegram with [Approve] [Reject]

Every 30 minutes (GitHub Actions)
  read your taps and edit replies from Telegram
  -> Approve: article inserted into your "articles" table
  -> your site repo is told to rebuild and deploy
```

Nothing is published without your tap. The agent never copies another outlet's text or photos: it writes a
short summary in its own words and links to the source.

## About X (Twitter)

X blocks scraping and its terms forbid it. The safe route is the **official X API**, which needs a paid
developer plan (check current prices at developer.x.com). Until you have that, the agent runs on RSS feeds from
Nigerian news sites. When you get access, add two settings and X turns on by itself:

- secret `X_BEARER_TOKEN`
- variable `X_ACCOUNTS`, for example `PunchNewsNG,channelstv,TheCableNG`

The X part (`src/x.js`) was written from X's public API documentation and has not been tested against a live
account, so check the first daily Telegram summary after you switch it on.

## Setup (about 30 minutes)

### 1. Put this folder on GitHub
Create a new **private** repository (for example `nouvelles-news-agent`) and upload everything in this folder.
Do not upload a `.env` file.

### 2. Create the drafts table in Supabase
Supabase > SQL Editor > New query > paste the contents of `sql/setup.sql` > Run.
It only creates a new table, `news_drafts`. Your `articles` table is not changed.

### 3. Tell the agent your articles columns
The agent saves approved stories into your `articles` table. In Supabase > Table Editor > articles, look at the
column names. By default it fills these:

| Draft field | Default column |
|---|---|
| headline | `title` |
| slug | `slug` |
| category | `category` |
| summary | `excerpt` |
| full text | `content` |
| author | `author` |
| source link | `source_url` |
| publish time | `published_at` |

If yours are different, add a repository **variable** named `ARTICLE_COLUMNS` (step 6), for example:

```
{"title":"headline","slug":"slug","category":"section","summary":"summary","published_at":"created_at"}
```

Remove any key your table does not have. If your table needs fixed extra values, add `ARTICLE_EXTRA`, for example
`{"status":"published"}`. If the first approval fails, Telegram shows the exact column error and keeps the
Approve button so you can retry after fixing it.

### 4. Create the Telegram bot
1. In Telegram, open **@BotFather**, send `/newbot`, and follow the steps. Copy the **token**.
2. Open your new bot and press **Start**.
3. To find your chat id, message **@userinfobot**, which replies with your numeric id.

### 5. Get your keys
- **Supabase URL and service-role key:** Project Settings > API. The `service_role` key is a secret. Never put
  it in your website code.
- **Anthropic key:** console.anthropic.com > API keys. A daily run of about 12 drafts with the default
  `claude-haiku-5-5` model costs very little, but check current pricing and set a monthly spend limit there.

### 6. Add them to GitHub
Repository > Settings > Secrets and variables > Actions.

**Secrets:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, `TELEGRAM_BOT_TOKEN`,
`TELEGRAM_CHAT_ID`

**Variables (optional):** `ARTICLE_COLUMNS`, `ARTICLE_EXTRA`, `BYLINE`, `FEEDS_JSON`, `MAX_DRAFTS_PER_RUN`

### 7. Test it
Actions tab > **Daily news drafts** > Run workflow. Within a minute or two your Telegram should show draft
cards and a summary message. Tap Approve on one, then run **Process Telegram approvals** and check the new row in your
`articles` table.

### 8. Make approved stories go live
Your site is a static export, so it must be rebuilt after each approval. Doing that on GitHub's servers also fixes
your slow-internet deploy problem.

1. Copy `site-repo-template/deploy-site.yml` into your **site** repo as `.github/workflows/deploy-site.yml`.
2. In your site folder run `firebase init hosting:github` once. It creates the `FIREBASE_SERVICE_ACCOUNT` secret for you.
3. In the site repo, add secrets `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   (the same names as in your `.env.local`).
4. Create a GitHub personal access token that can run workflows in the site repo (a fine-grained token with
   **Contents: Read and write** on that repo; add Actions write if GitHub asks). Save it in the **agent** repo as the secret
   `SITE_REPO_TOKEN`, and add the variable `SITE_REPO` = `yourname/your-site-repo`.

The site also rebuilds every 6 hours, so it can't go stale again.

## Using it each day
- You get draft cards in Telegram around 06:00 Nigerian time.
- **Approve** publishes (within about 30 minutes, then the site rebuilds). **Reject** discards.
- To change a draft, reply to its message:
  ```
  title: Your better headline
  summary: Your corrected text
  category: Politics
  ```
  The card updates, then tap Approve. Categories: Politics, Business, Sports, Entertainment, Lifestyle.
- For faster approvals, change `*/30` in `.github/workflows/review.yml` (see the note in that file about free minutes).

## Settings
| Setting | Default | What it does |
|---|---|---|
| `MAX_DRAFTS_PER_RUN` | 12 | Most drafts sent per day |
| `MAX_PER_SOURCE` | 5 | Most leads from one outlet |
| `MAX_AGE_HOURS` | 36 | Ignore older items |
| `CLAUDE_MODEL` | `claude-haiku-5-5` | Use a bigger model for better writing at higher cost |
| `FEEDS_JSON` | 6 Nigerian outlets | Your own list: `[{"name":"Punch","url":"https://punchng.com/feed/"}]` |

If a feed address has moved, the daily Telegram summary lists it under "Feeds that failed", and you can fix it
with `FEEDS_JSON`.

## Quality and legal notes
- Always read a draft before approving it. Drafts only use facts from the lead, but a lead can itself be wrong.
- Each article links to its source and names it in the text. That is good practice, but it is not legal advice.
  The agent does not use other outlets' photos, so add your own or licensed images.
- Real original reporting is what makes a news site stand out to Google. Use these drafts as a starting
  point and add your own stories alongside them.

## Run it on your computer
```
npm install
cp .env.example .env     # then fill it in
npm run collect:local
npm run review:local
npm test
```
Needs Node 20.6 or newer.

## Files
- `src/collect.js` daily job. `src/review.js` approvals job.
- `src/rss.js`, `src/x.js` sources. `src/draft.js` Claude drafting and copy checks.
- `src/store.js` Supabase. `src/telegram.js` bot. `src/publish.js` article row. `src/deploy.js` site rebuild.
- `sql/setup.sql`, `.github/workflows/*`, `site-repo-template/deploy-site.yml`, `test/*`

---

# Trends agent: what people search for

Every morning (04:30 UTC) it sends a Telegram digest of the top topics people are searching for in Nigeria,
with a suggested original story angle for each. Run by hand: `npm run trends:local`. Setup: run `sql/trends.sql`
in Supabase, then add `.github/workflows/trends.yml` secrets (same ones as the news agent).

| Source | What it gives | What you need |
|---|---|---|
| Google Trends "Trending now" | The terms trending now, rough search counts, related headlines | Nothing |
| Bing | Weekly Bing searches for each term | Bing API key: Bing Webmaster Tools > Settings > API Access |
| Keyword Planner | Average monthly Google searches | Either exports (below) or Google Ads API access |
| Claude | Why people search it, and a story angle | `ANTHROPIC_API_KEY` |

A source that is not set up is skipped, and the digest's last line says so.

**Keyword Planner without the API (works today):** in Google Ads > Tools > Keyword Planner, enter your
keywords, choose Nigeria, click Download keyword ideas, and put the file in `data/keyword-planner/`.
Commit it. Refresh the file now and then; the numbers are monthly averages.

**Keyword Planner through the API:** needs a Google Ads account, an OAuth refresh token and approved API
access. Google controls approval and may refuse or limit it; this path is the hardest to get working.
Low-spend accounts see ranges (1K to 10K) instead of exact numbers.

## Be aware (not verified against the live services)
- The workspace this was built in could not reach Google Trends, Bing or Google Ads. The code was tested
  with simulated replies built from the public documentation. The first real run is the real test. If Google
  Trends changes its feed, you get a Telegram message saying so instead of a silent failure.
- Google's real Trends API is invitation-only (alpha). This uses the public Trending now RSS export.
- Bing often has no data for small markets; those terms are shown without a Bing number.
- Angles are suggestions from headlines only. Check facts before you publish.
