# Intake

Quote a project, then collect everything the client needs to send, all from one private link.

| Address | What happens there |
| --- | --- |
| https://quote.bysnstudio.com | You write quotes and settings. Clients read and accept. |
| https://content.bysnstudio.com | Clients send content. You review it. |

It's one app and one database behind both addresses. Accepting a quote moves the client to the content site. You sign in to each address once, with the same key.

1. Pick services and hours. Intake works out the price, tax and deposit.
2. Send the client their link. They read the quote and type their name to accept it.
3. The same link becomes a checklist built from the services they accepted.
4. Approve what they send, or ask for a change. Copy a reminder that lists only what's missing.

Clients never see your hours or hourly rate.

## Run it on your computer

Needs Node 22.19 or later.

```
npm install
echo 'OWNER_KEY="choose-a-long-key-here"' > .dev.vars
npm run dev
```

Open the address it prints and sign in with that key.

## Put it live

The D1 database `intake` and the R2 bucket `intake-files` already exist, and both addresses are set in `wrangler.toml`.

1. Cloudflare Workers Builds deploys on every push to `main`, with `npx wrangler deploy`.
2. Once, after the first deploy, add a secret called `OWNER_KEY` in the Cloudflare dashboard, under Workers & Pages, `intake`, Settings, Variables and Secrets. Use a long random key: anyone who has it can see every project. Changing it signs everyone out.

A new file in `migrations/` must be applied before the code that needs it goes live:

```
npx wrangler d1 migrations apply intake --remote
```

## What is where

| Path | What it is |
| --- | --- |
| `src/services.js` | The services and what each one asks the client for. Edit this to change the checklists. |
| `src/worker.js` | The API: signing in, quotes, checklists, files |
| `public/shared.js` | Money and dates, used by the pages and the API |
| `public/app.js` | Your side |
| `public/client.js` | The client's side |
| `migrations/` | The database |

Changing `src/services.js` affects quotes accepted from then on. Checklists already started stay as they are.

## Limits

- 95 MB a file (Cloudflare allows 100 MB a request on Free and Pro), 300 files and 3 GB a project.
- Anyone with a client's link can see and change that project. "Make a new link" stops the old one.
- It doesn't send email. You send the link and reminders yourself.
- One key for the whole studio, with no separate logins.

## Checks

```
npm test
```

Runs the real Worker with a throwaway database, then plays both sides in a browser. Needs Playwright with Chromium.

The font is Atkinson Hyperlegible Next, under the SIL Open Font License (`public/atkinson-license.txt`).
