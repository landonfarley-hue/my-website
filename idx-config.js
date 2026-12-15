/* ============ LISTING SEARCH SETTINGS ============
   apiBase: the address of your Cloudflare Worker (no slash at the end), e.g.
            "https://simplyrets-proxy.yourname.workers.dev"
            Leave it empty and the search shows a "coming soon" message.
   disclaimer: RASE's required IDX disclaimer. Replace it with the exact
            wording RASE gives you. {updated} is filled in with the feed's
            last-update time.
================================================== */
window.IDX_CONFIG = {
  apiBase: "https://simplyrets-proxy.landonfarley.workers.dev",
  pageSize: 24,
  cities: ["Sioux Falls", "Brandon", "Harrisburg", "Tea", "Lennox", "Hartford", "Dell Rapids", "Crooks", "Renner", "Baltic", "Canton", "Worthing"],
  disclaimer: "Listing information is provided by the Realtor Association of the Sioux Empire, Inc. (RASE) Multiple Listing Service for consumers' personal, non-commercial use and may not be used for any purpose other than to identify prospective properties consumers may be interested in purchasing. Information is deemed reliable but is not guaranteed. Listings held by brokerages other than Keller Williams Sioux Falls are marked with the listing brokerage's name. Data last updated {updated}."
};
