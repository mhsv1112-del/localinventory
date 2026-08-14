Deployment steps — Backend (Render) and Frontend (Netlify)

1) Push this repository to GitHub (branch: `main`).

2) Backend: Deploy to Render (recommended)
- In Render dashboard, create a new Web Service > Connect to GitHub repo > select `main` branch.
- Environment: `Node` (not static).
- Build Command: `npm install`
- Start Command: `npm start`
- Add an Environment Variable named `OPENROUTER_API_KEY` with your OpenRouter secret (value only on Render dashboard).
- (Optional) Add `OPENROUTER_BASE_URL` and `OPENROUTER_MODEL` if you changed defaults.
- Deploy — Render will give you a public URL such as `https://<your-service>.onrender.com`.

3) Verify backend publicly (replace <BACKEND_URL> below with your Render URL):

- Health check:
  curl -sS <BACKEND_URL>/api/health

- Create a product (public POST):
  curl -sS -X POST <BACKEND_URL>/api/products \
    -H "Content-Type: application/json" \
    -d '{ "name": "Test Widget", "category": "Tools", "purchasePrice": 10, "sellingPrice": 15, "currentStock": 5, "minimumStock": 3 }'

4) Frontend: Configure and deploy to Netlify
- In Netlify site settings (or in `netlify.toml`), set `VITE_API_URL` to your backend URL (e.g. `https://<your-service>.onrender.com`).
- Build command: `npm run build`
- Publish directory: `dist`
- Trigger a deploy.

5) Test the full app (after Netlify deploy):
- Open your Netlify site and:
  1) Add product via the frontend form.
  2) Visit the dashboard and confirm it refreshes and shows the new product.
  3) Verify low-stock alert appears when `currentStock <= minimumStock`.
  4) Use AI question UI with: "Which products need restocking?" — backend will answer using OpenRouter if `OPENROUTER_API_KEY` is set, otherwise the local fallback.

6) Useful debugging commands (replace <BACKEND_URL>):
- Check products: `curl <BACKEND_URL>/api/products`
- Dashboard: `curl <BACKEND_URL>/api/dashboard`
- AI sample: `curl -sS -X POST <BACKEND_URL>/api/ai/inventory -H "Content-Type: application/json" -d '{"question":"Which products need restocking?"}'`

Notes:
- Do NOT add `OPENROUTER_API_KEY` to the frontend (no VITE_ prefix). Keep it only on the backend host.
- `.env` is ignored by git; use `.env.example` as reference.
