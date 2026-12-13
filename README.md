# NearbyAlert

A text-only emergency messaging PWA for people in the same area. Works on iPhone, Android and desktop. Messages go only to people within your chosen distance (250 m, 500 m or 1 km) and are deleted after 24 hours.

## How it works

- Your phone's location is rounded to about 100 m and placed on a grid of roughly 1 km cells.
- You send to and receive from your cell and the 8 around it, then the app filters by your chosen distance.
- Messages travel over the internet (Wi-Fi or mobile data) through a free Supabase database with realtime updates.
- Quick buttons send tagged alerts: needs medical help, danger, needs water or food, safe.
- If you are offline, messages wait on the phone and send when you reconnect. The app opens offline once installed.

## Setup (about 15 minutes)

1. Create a free project at supabase.com.
2. In **Authentication > Providers**, turn on **Anonymous Sign-Ins**.
3. In **SQL Editor**, paste all of `supabase.sql` and run it.
4. In **Project Settings > API**, copy the Project URL and the `anon` public key into `config.js`.
5. Create a GitHub repository and upload everything in this folder to the repository root.
6. In the repository, go to **Settings > Pages**, choose the main branch and root folder, and save.
7. Open the Pages link on a phone (it must be https).
   - iPhone: Safari > Share > **Add to Home Screen**, then open it from the home screen.
   - Android: Chrome menu > **Install app**.
8. Allow location when asked, then enter a name in Settings.

## Data charges

A message is a few hundred bytes, so usage is tiny, but it is still internet data. To make it truly free:

- Ask your mobile carrier to zero-rate your site's domain (the GitHub Pages domain and your Supabase project domain). Many carriers do this for community or emergency services.
- Or use Wi-Fi.

## Limits you should know

- It needs internet. If the mobile network and Wi-Fi are both down, nothing can be delivered. For that case, also install an offline Bluetooth mesh app (for example Bitchat or Briar) on every phone.
- iPhone and Android browsers only report location while the app is open, so you only get messages for your area while it is open or recently in use.
- Alerts on iPhone require the app to be added to the Home Screen (iOS 16.4 or later). Alerts when the app is fully closed need a push server, which this version does not include.
- Anyone can post, so a bad actor could send false alerts. The database limits posting to one message every 2 seconds per device. For a larger community, add moderation or invite-only access.
- Do not rely on this app instead of calling your local emergency number.

## Files

| File | Purpose |
| --- | --- |
| `index.html`, `style.css`, `app.js` | The app |
| `config.js` | Your Supabase URL and key |
| `supabase.sql` | Database tables, rules, rate limit, realtime |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installable and offline support |
