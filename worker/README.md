# Turning on MLS search

The search pages (`listings.html`, `listing.html`) get listings through a small
Cloudflare Worker so the SimplyRETS key and secret never appear in this public repo.

1. Sign up free at https://dash.cloudflare.com.
2. Workers & Pages > Create > Create Worker. Name it `simplyrets-proxy`, click Deploy.
3. Edit code: replace everything with the contents of `simplyrets-proxy.js`. Deploy.
4. Settings > Variables and Secrets > Add, type **Secret**:
   - `SR_KEY` = your SimplyRETS API key
   - `SR_SECRET` = your SimplyRETS API secret
5. Copy the Worker's address (like `https://simplyrets-proxy.NAME.workers.dev`).
   Check it: open `https://simplyrets-proxy.NAME.workers.dev/properties?limit=1`;
   you should see RASE listing data.
6. In `idx-config.js`, paste that address into `apiBase`, then commit.

Preview the layout before step 6 with `listings.html?demo=1` (SimplyRETS sample data).
Replace the `disclaimer` text in `idx-config.js` with RASE's exact required wording.
