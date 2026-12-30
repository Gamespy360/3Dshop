# Deploy KeyForge Free on Railway

Railway's Permanent Free plan costs **$0/month** (no credit card required), includes **$5/mo free usage credit**, and supports a **0.5 GB persistent volume** so submitted customer order folders stay saved across sleeps and restarts.

## Steps

1. **Create a GitHub repository** (free, can be Private) and upload this folder's files.
   - `.gitignore` automatically skips `orders/`, `tools/cloudflared.exe`, and `config/admin.json` so your private password and local files are never uploaded.
   - Make sure `Dockerfile`, `railway.json`, `server.py`, `config/pricing.json`, and `public/` are uploaded.

2. **Deploy on Railway**
   - Go to https://railway.com and sign in with GitHub (Free plan — no credit card required).
   - Click **New Project → Deploy from GitHub repo** and pick your repository.
   - Railway detects `Dockerfile` and `railway.json` automatically and builds in ~10–15 seconds.

3. **Keep orders saved permanently (Volume + Variables)**
   - Click your service → **Volumes → Add Volume**, mount path: **`/data`**.
   - Go to **Variables** and add:
     - `ORDERS_DIR` = `/data/orders`
     - `KEYFORGE_ADMIN_PASSWORD` = *(your chosen private password for opening the **Orders** tab)*

4. **Get your public HTTPS link**
   - Go to **Settings → Networking → Generate Domain**.
   - Share that `https://...up.railway.app` link with anyone!

## Updating prices later
- Edit `config/pricing.json` in your GitHub repo and commit — Railway automatically redeploys with the new `Tk` prices while keeping all saved orders on `/data/orders`.

## How to download orders
- Open your live `https://...up.railway.app` site → click **Orders** → enter your `KEYFORGE_ADMIN_PASSWORD` → click **.ZIP** (or individual `base.stl`, `order_details.txt`).
