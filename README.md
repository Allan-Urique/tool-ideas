# Idea Vault

A small website where friends suggest tools for me to build.

(The repo, the Cloudflare Worker and the database are still called `tool-ideas`, so the site's address and its data stay as they are. Only the name people see changed.)

![Screenshot](docs/screenshot.png)

- A list of ideas with an **+ Add idea** button at the top.
- **Pin** ideas to a section at the top, and **drag** cards (⋮⋮ handle) to reorder them. Anyone can do both.
- Every idea has a **status** (Idea, Planned, In progress, Testing, Released, Won't build). Only the owner changes it, and each change is posted to the comments.
- **Comments** on every idea.
- Each idea can link to a **GitHub repo**. When that repo has a release, a **Download** button appears for the latest one.
- **Watch** an idea to get an email and/or WhatsApp message whenever someone comments or the status changes. Each message has a one-click "stop watching" link.

- **Upvote** ideas (one vote per person), **filter** by status, and **sort** by your order, most votes or newest.
- Built-in **spam protection** for new ideas and comments, with nothing to set up (see below).
- An **Install app** link in the footer to add the site to the home screen or desktop (Android, Windows, Mac Chrome/Edge). On iPhone and iPad, which have no install prompt, it shows the Share → Add to Home Screen steps. It hides itself once installed.
- A **Settings** tab to switch between **English and Portuguese** and between the **dark** (default) and **light** themes. Each choice is saved in the visitor's browser, and notifications go out in the language the watcher was using.

Friends don't need accounts. The first time someone adds an idea, comments, votes, pins or watches, the site asks for their name and the browser remembers it. They can change it in the **Settings** tab.

Everything runs on free plans: [Cloudflare Workers](https://workers.cloudflare.com/) hosts the site and its [D1](https://developers.cloudflare.com/d1/) database (always on, no sleeping), [Brevo](https://www.brevo.com/) sends email (300 a day free), and [CallMeBot](https://www.callmebot.com/blog/free-api-whatsapp-messages/) sends WhatsApp messages (free for personal use).

## Put it online (about 10 minutes, free)

1. **Create a free Cloudflare account** at [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up). No card needed.
2. **Connect this repo:** in the dashboard go to **Workers & Pages → Create → Import a repository**, connect GitHub, and pick this repo. Keep the defaults (deploy command `npx wrangler deploy`) and click **Deploy**. Cloudflare creates the database by itself on the first deploy.
3. **Set your owner key:** open the new Worker → **Settings → Variables and Secrets → Add**, type `ADMIN_KEY`, choose **Secret**, and enter a password you pick. Save; it redeploys.
4. **Open the site** at the `https://tool-ideas.<your-name>.workers.dev` address shown on the Worker's page, and share it with your friends.

From then on, every push to `main` redeploys the site automatically.

Instead of steps 2 and 3 you can use this button. It copies the repo into your GitHub account and asks for the settings on the way:

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Allan-Urique/tool-ideas)

### Turn on email notifications (optional, free)

1. Create a free account at [brevo.com](https://www.brevo.com/).
2. Under **Senders, Domains & Dedicated IPs → Senders**, add and verify the email address the messages should come from.
3. Under **SMTP & API → API Keys**, create an API key.
4. In the Worker's **Variables and Secrets**, add `BREVO_API_KEY` (secret) and `MAIL_FROM` (the verified address). Optionally add `MAIL_FROM_NAME`.

Until these are set, the watch form only offers WhatsApp.

Tip: messages sent from a free Gmail or Outlook address through another service sometimes land in spam. If that happens, ask friends to mark the first one as "not spam", or verify a domain of your own in Brevo.

### WhatsApp notifications

There's no setup for you. WhatsApp's official API charges for messages, so this uses CallMeBot's free service instead. Each friend who wants WhatsApp alerts does this once:

1. Open [CallMeBot's page](https://www.callmebot.com/blog/free-api-whatsapp-messages/) and save the bot's number in their contacts.
2. Send it the WhatsApp message `I allow callmebot to send me messages`.
3. Paste the key it replies with into the **Watch** form, along with their number.

CallMeBot is a free hobby service: it is meant for personal use, sometimes stops taking new people for a while, and messages can be slow. Email is the more dependable channel.

### Spam protection

These work out of the box, for free:

- A hidden form field that people never see but bots fill in.
- A short minimum time between opening a form and sending it.
- Each visitor can post at most 5 ideas and 20 comments an hour (counted by a hash of their IP address; the address itself is never stored).
- At most 3 links per idea or comment.

You're never limited while logged in as owner. If spam still gets through, turn on [Cloudflare Turnstile](https://www.cloudflare.com/application-services/products/turnstile/), Cloudflare's free CAPTCHA alternative: create a widget in the Cloudflare dashboard under **Turnstile**, then add `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` to the Worker's **Variables and Secrets**. The add form then shows a quick check.

## Owner mode

Click **Owner login** at the bottom of the page and enter your `ADMIN_KEY`. Then:

- The status becomes a dropdown.
- Opening an idea shows **Edit idea** (title, details, who suggested it, a **link to get it**, GitHub repo) and **Delete idea**. When an idea has a link, its card shows a bold **Get it here** button (for example a Chrome Web Store page). Only http(s) links are accepted, and only the owner can set one, so visitors can't put their own links on the buttons. The **Add idea** form also shows the link field while you're logged in.
- Every comment gets **Edit** and **Delete** links.
- Comments you write while logged in get a light tint and a small 🤠 by your name (hover for its tooltip). The server sets this, so nobody else can fake it. Older comments of yours can be marked with **That's me**.

## Troubleshooting

Open `https://<your-site>/api/health`. It shows whether the database works and whether an owner key is set, without showing the key.

- **"That key is not right" / `ownerKeySet: false`:** the key has to be on the Worker itself: **Workers & Pages → tool-ideas → Settings → Variables and Secrets**, named exactly `ADMIN_KEY`. The **Build → Variables** section is something else and the site can't see it. Saving a change there deploys a new version within a few seconds; reload the site afterwards.
- **Ideas don't appear:** reload the page. Errors now show at the bottom of the screen; if one says the database binding is missing, check that the Worker has a D1 binding named `DB` under **Settings → Bindings**.

## Free plan limits

Cloudflare's free plan allows 100,000 requests a day and a 500 MB database, far more than a group of friends will use. GitHub release lookups happen in each visitor's own browser, so GitHub's limit of 60 an hour applies per person. Brevo's free plan sends up to 300 emails a day.

## Run it on your computer

```sh
npm install
cp .dev.vars.example .dev.vars   # then set ADMIN_KEY
npm run dev                      # http://localhost:8787
```

## How it's built

- `public/`: the page (plain HTML, CSS and JavaScript, with [SortableJS](https://github.com/SortableJS/Sortable) for dragging).
- `src/worker.js`: the API, running on Cloudflare Workers.
- `src/schema.js`: creates the database tables on first run, so there are no migrations to apply.
- `src/guard.js`: spam protection.
- `src/notify.js`: email (Brevo) and WhatsApp (CallMeBot) notifications.
- `public/i18n.js` and `src/i18n.js`: English and Portuguese text for the page and for notifications.
- `public/manifest.webmanifest`, `public/sw.js`, `public/icons/`: make the site installable as an app. The service worker always loads from the network first, so new versions show up right away; it only keeps the page for when you're offline.
- `wrangler.jsonc`: Cloudflare settings.
