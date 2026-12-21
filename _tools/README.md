# Blog tools (not published on the site)

Folders starting with `_` are skipped by GitHub Pages, so nothing here appears on discoversiouxfallshomes.com.

- `new_post.py` publishes a blog post from a JSON spec: `python3 _tools/new_post.py _tools/posts/<slug>.json`.
  It writes the article page, puts the card at the top of the blog (the newest post is featured),
  refreshes the homepage "From the blog" cards and updates `sitemap.xml`. Run it from the repo root.
- `posts/` keeps the JSON spec of each post, so a post can be checked or rebuilt later.
- `fonts/` holds Lora and Inter (SIL Open Font License). Title graphics are no longer used: every post needs a real photo that matches the article, and `new_post.py` refuses a spec without one.
- `blog-log.md` lists every scheduled post with its target search phrase, so topics don't repeat.

Photos for posts live in `images/library/` (Sioux Falls photos) and the existing `images/post-*.jpg` files.
