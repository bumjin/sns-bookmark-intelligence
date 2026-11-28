# Android Share Target (PWA)

Chrome on Android installs the web app as a PWA. After installation, the app appears in the system share sheet of X, Threads, Chrome and other apps. `manifest.webmanifest` declares:

```json
"share_target": { "action": "/share", "method": "GET", "params": { "title": "title", "text": "text", "url": "url" } }
```

## Requirements

- HTTPS. `localhost` only counts as secure on the device itself, so a phone needs a real HTTPS URL.
- An installed PWA. The manifest, 192/512 icons and a registered service worker are included.

## Testing on a phone with a tunnel

```powershell
docker compose up -d
cloudflared tunnel --url http://localhost:3000     # prints https://<random>.trycloudflare.com
```

Set `COOKIE_SECURE=true` in `.env` when serving over HTTPS, then run `docker compose up -d api`.

## Manual checklist

1. Open the tunnel URL in Chrome on Android and log in.
2. Chrome menu → **Install app** or **Add to Home screen**. Confirm the app icon appears.
3. In the X app, open a post, tap Share, and choose **SNS Bookmark Intelligence**. You should see "저장 완료", followed by the Inbox.
4. Within a few seconds the card shows the post text and author.
5. Repeat from Threads and from Chrome (Share → app).
6. Share the same X post again. You should see "이미 저장된 항목이에요" and no new card.
7. Log out (Settings), then share again. The app asks you to log in and saves the shared URL after login.

The X app usually sends `text = "<caption> https://x.com/…"` with no `url`. `parseShareParams` extracts the URL from `text`, and the unit tests in `packages/schemas` cover that case.
