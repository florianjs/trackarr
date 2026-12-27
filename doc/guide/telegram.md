# Telegram channel

A bot can post each new torrent in your Telegram channel, about a minute after it becomes visible on the site. It is off by default.

## Setup

1. In Telegram, write to **@BotFather**, send `/newbot` and copy the token it gives you.
2. Add the bot to your channel as an **administrator** that can post messages.
3. Put the token in `.env` and recreate the app container:

```bash
cd /opt/trackarr
sudo sed -i '/^#\? *TELEGRAM_BOT_TOKEN=/d' .env
printf '\nTELEGRAM_BOT_TOKEN=%s\n' 'your-token' | sudo tee -a .env > /dev/null
sudo docker compose -f docker-compose.prod.yml up -d app
```

`docker compose restart` is not enough: it keeps the old environment, so the **Post new torrents** box and the test button stay disabled.

For a [local production](/guide/local-production) stack, put the token in `.env.local-prod` instead and run this from the project folder:

```bash
docker compose -f docker-compose.local.yml --env-file .env.local-prod up -d app
```

4. In **Administration > Settings > Telegram**, enter the channel: `@name` for a public one, or its numeric ID (`-100...`) for a private one. Send a test message, then turn on **Post new torrents** and save.

The token stays on the server: the admin panel only says whether there is one.

## What is posted

The name, the category, the size and, if you choose it, the start of the description without its links and images.

- A torrent waiting for approval is posted once a moderator approves it.
- Torrents that were already on the site are not posted when you turn the bot on.
- If Telegram refuses or cannot be reached, the panel shows why and the bot tries again. After more than 24 hours, a torrent is no longer posted.
- Nothing is posted in panic mode or on a demo site, not even a test message. A message already on its way to Telegram when you turn panic mode on, turn the bot off or change the channel can still arrive.

## Privacy

- The uploader, the info hash, a download link and the address of your site are never sent. An address written in a torrent name or in a description without `http://` is sent as it is.
- Telegram sees the address of your server and everything posted.
- **A post cannot be taken back from here.** Deleting a torrent on the site does not delete its message, and anyone in the channel can keep a copy. A public channel makes the list of your new torrents public.
