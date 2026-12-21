#!/usr/bin/env python3
"""
Publish a blog post on discoversiouxfallshomes.com from a JSON spec.

Usage (from the repo root):
    python3 _tools/new_post.py _tools/posts/<slug>.json

The spec (JSON) needs:
  slug        url slug, lowercase-hyphenated, e.g. "closing-costs-sioux-falls"
  title       full headline (HTML entities allowed, e.g. &rsquo;)
  seo_title   <title> tag, ideally under 60 characters, ends with "| Landon Farley" if it fits
  desc        meta description, 140-160 characters
  tag         category label, e.g. "Buyers", "Sellers", "Market Update", "Community", "Buyers &amp; Sellers"
  card        1-2 sentence teaser for the blog card
  minutes     read time in minutes (int)
  date        "YYYY-MM-DD"
  body        article HTML (<p>, <h2>, <ul>, <ol>, internal links), no <h1>
  image       required: path to a real photo in images/ that matches the article (2:1, 1400x700 ideal).
              Title graphics are not allowed; the script refuses a spec with "graphic".
  image_alt   required: alt text describing what the photo shows
  faq         optional [{"q": "...", "a": "..."}] -> adds an FAQ section + FAQPage schema
  sources     optional [{"name": "...", "url": "..."}] -> adds a Sources line at the end

It writes <slug>.html, adds the card to the top of the blog (the newest post is featured
automatically), refreshes the homepage "From the blog" cards with the 3 newest posts,
and adds the URL to sitemap.xml. It refuses to overwrite an existing post.
"""
import html, json, os, re, sys
from datetime import date as _date

SITE = 'https://discoversiouxfallshomes.com'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEMPLATE = 'off-market-homes-sioux-falls.html'


def rd(p): return open(os.path.join(ROOT, p), encoding='utf-8').read()
def wr(p, s): open(os.path.join(ROOT, p), 'w', encoding='utf-8').write(s)
def plain(s): return html.unescape(re.sub(r'<[^>]+>', '', s))
def sub1(p, r, s):
    out, n = re.subn(p, r, s, count=1, flags=re.S)
    if n != 1: raise SystemExit(f'template changed, could not find: {p[:60]}')
    return out


def card_html(slug, img, alt, tag, title, text):
    return (f'<a class="post-card reveal" href="/{slug}">\n'
            f'      <img class="ph" src="{img}" alt="{alt}" width="800" height="500" loading="lazy">\n'
            f'      <div class="body"><span class="tag">{tag}</span><h3>{title}</h3><p>{text}</p><span class="more">Read Article</span></div>\n'
            f'    </a>')


def blog_cards():
    """Existing cards on the blog page, newest first: list of (slug, html)."""
    b = rd('blog.html')
    i = b.index('blog-grid">') + len('blog-grid">')
    j = b.index('\n    </div>\n', i)  # end of the grid (a "View More" button may follow it)
    cards = re.findall(r'<a class="post-card reveal" href="/([^"]+)">.*?</a>', b[i:j], re.S)
    blocks = re.findall(r'(<a class="post-card reveal" href="/[^"]+">.*?</a>)', b[i:j], re.S)
    return list(zip(cards, blocks))


def make_graphic(path, eyebrow, headline, sub):
    from PIL import Image, ImageDraw, ImageFont
    F = os.path.join(ROOT, '_tools', 'fonts')
    S = 2; W, H = 1400 * S, 700 * S
    NAVY = (10, 31, 68); GOLD = (194, 161, 94); GOLD_D = (142, 111, 46); SOFT = (74, 91, 120); MUTED = (140, 150, 168)
    f = lambda n, s: ImageFont.truetype(os.path.join(F, n), s * S)
    img = Image.new('RGB', (W, H), (246, 248, 252)); d = ImageDraw.Draw(img)
    for m, c in [(24, (220, 205, 170)), (34, (232, 222, 196))]:
        d.rectangle([m * S, m * S, W - m * S, H - m * S], outline=c, width=2 * S)
    d.text((W / 2, 250 * S), '   '.join(' '.join(w) for w in eyebrow.upper().split(' ')), font=f('inter-latin-500-normal.woff', 18), fill=GOLD_D, anchor='mm')
    size = 80
    while True:
        tf = f('lora-latin-400-normal.woff', size)
        tw = d.textlength(headline.upper(), font=tf) + len(headline) * 4 * S
        if tw < W - 240 * S or size < 40: break
        size -= 2
    x = W / 2 - tw / 2
    for ch in headline.upper():
        d.text((x, 330 * S), ch, font=tf, fill=NAVY, anchor='lm'); x += d.textlength(ch, font=tf) + 4 * S
    y = 400 * S
    d.line([(W / 2 - 250 * S, y), (W / 2 - 22 * S, y)], fill=GOLD, width=2 * S)
    d.line([(W / 2 + 22 * S, y), (W / 2 + 250 * S, y)], fill=GOLD, width=2 * S)
    dm = 9 * S
    d.polygon([(W / 2, y - dm), (W / 2 + dm, y), (W / 2, y + dm), (W / 2 - dm, y)], outline=GOLD, width=2 * S)
    d.text((W / 2, 452 * S), sub, font=f('lora-latin-400-italic.woff', 32), fill=SOFT, anchor='mm')
    d.text((W / 2, 610 * S), 'L A N D O N   F A R L E Y   R E A L   E S T A T E   ·   S I O U X   F A L L S ,   S D',
           font=f('inter-latin-400-normal.woff', 13), fill=MUTED, anchor='mm')
    img.resize((1400, 700), Image.LANCZOS).save(os.path.join(ROOT, path), quality=86)


def main(spec_path):
    P = json.load(open(spec_path, encoding='utf-8'))
    slug = P['slug']
    if not re.fullmatch(r'[a-z0-9]+(-[a-z0-9]+)*', slug): raise SystemExit('bad slug')
    if os.path.exists(os.path.join(ROOT, f'{slug}.html')): raise SystemExit(f'{slug}.html already exists')
    # Landon wants a real photo that matches the article on every post, never a drafted title graphic.
    if 'graphic' in P or not P.get('image') or not P.get('image_alt'):
        raise SystemExit('Every post needs a real photo: set "image" (a photo in images/) and "image_alt". '
                         'Title graphics ("graphic") are not allowed.')
    if not os.path.exists(os.path.join(ROOT, P['image'].split('?')[0])): raise SystemExit('image not found: ' + P['image'])
    d = _date.fromisoformat(P['date']); pretty = d.strftime('%B %-d, %Y')
    url = f'{SITE}/{slug}'

    h = rd(TEMPLATE)
    h = sub1(r'<title>.*?</title>', f"<title>{P['seo_title']}</title>", h)
    for a in ['name="description"', 'property="og:description"', 'name="twitter:description"']:
        h = sub1(rf'(<meta {a} content=")[^"]*', r'\g<1>' + P['desc'], h)
    for a in ['property="og:title"', 'name="twitter:title"']:
        h = sub1(rf'(<meta {a} content=")[^"]*', r'\g<1>' + P['seo_title'], h)
    h = sub1(r'(<link rel="canonical" href=")[^"]*', r'\g<1>' + url, h)
    h = sub1(r'(<meta property="og:url" content=")[^"]*', r'\g<1>' + url, h)
    for a in ['property="og:image"', 'name="twitter:image"']:
        h = sub1(rf'(<meta {a} content=")[^"]*', rf"\g<1>{SITE}/{P['image']}", h)

    def fix_ld(m):
        data = json.loads(m.group(1))
        if data.get('@type') == 'BlogPosting':
            data.update(headline=plain(P['title']), description=plain(P['desc']), image=f"{SITE}/{P['image']}",
                        datePublished=P['date'], dateModified=P['date'])
            if 'mainEntityOfPage' in data: data['mainEntityOfPage'] = {"@type": "WebPage", "@id": url}
            if 'url' in data: data['url'] = url
        if data.get('@type') == 'BreadcrumbList':
            data['itemListElement'][2].update(name=plain(P['title']), item=url)
        return '<script type="application/ld+json">' + json.dumps(data, ensure_ascii=False) + '</script>'
    h = re.sub(r'<script type="application/ld\+json">(.*?)</script>', fix_ld, h, flags=re.S)
    if P.get('faq'):
        faq = {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
            {"@type": "Question", "name": plain(x['q']), "acceptedAnswer": {"@type": "Answer", "text": plain(x['a'])}} for x in P['faq']]}
        h = h.replace('</head>', '<script type="application/ld+json">' + json.dumps(faq, ensure_ascii=False) + '</script>\n</head>', 1)

    h = sub1(r'<span class="eyebrow">[^<]*</span>\n  <h1>.*?</h1>', f'<span class="eyebrow">{P["tag"]}</span>\n  <h1>{P["title"]}</h1>', h)
    h = sub1(r'<time datetime="[^"]*">[^<]*</time> &middot; \d+ min read', f'<time datetime="{P["date"]}">{pretty}</time> &middot; {P["minutes"]} min read', h)
    h = sub1(r'<div class="article-img"><img src="[^"]*" alt="[^"]*"', f'<div class="article-img"><img src="{P["image"]}" alt="{P["image_alt"]}"', h)
    body = P['body']
    if P.get('faq'):
        body += '\n\n<h2>Frequently asked questions</h2>\n' + '\n'.join(f'<h3>{x["q"]}</h3>\n<p>{x["a"]}</p>' for x in P['faq'])
    if P.get('sources'):
        body += '\n\n<p class="sources" style="text-align:left">Sources: ' + '; '.join(
            f'<a href="{s["url"]}" target="_blank" rel="noopener">{s["name"]}</a>' for s in P['sources']) + '.</p>'
    i = h.index('<div class="article">') + len('<div class="article">'); j = h.index('</div>\n<div class="author">')
    h = h[:i] + '\n' + body + '\n' + h[j:]

    existing = blog_cards()
    rel = ''.join(blk for s, blk in existing[:3])
    i = h.index('<div class="grid g3">', h.index('Keep reading')) + len('<div class="grid g3">'); j = h.index('</div>\n  </div>\n</section>', i)
    h = h[:i] + rel + h[j:]
    h = h.replace(' aria-current="page"', '')
    wr(f'{slug}.html', h)

    new_card = card_html(slug, P['image'], P['image_alt'], P['tag'], P['title'], P['card'])
    b = rd('blog.html')
    i = b.index('blog-grid">') + len('blog-grid">')
    b = b[:i] + '\n      ' + new_card + b[i:]
    wr('blog.html', b)

    # homepage "From the blog": 3 newest
    newest = [new_card] + [blk for s, blk in existing[:2]]
    x = rd('index.html')
    k = x.index('From the blog'); i = x.index('<div class="grid g3">', k) + len('<div class="grid g3">'); j = x.index('\n    </div>', i)
    x = x[:i] + '\n      ' + '\n      '.join(newest) + x[j:]
    wr('index.html', x)

    sm = rd('sitemap.xml')
    if f'/{slug}</loc>' not in sm:
        sm = sm.replace('</urlset>', f'  <url><loc>{url}</loc><lastmod>{P["date"]}</lastmod></url>\n</urlset>')
        sm = re.sub(r'(<loc>https://discoversiouxfallshomes.com/blog</loc><lastmod>)[^<]*', rf'\g<1>{P["date"]}', sm)
        wr('sitemap.xml', sm)
    # keep the summary for AI search tools current
    if os.path.exists(os.path.join(ROOT, 'llms.txt')):
        lt = rd('llms.txt')
        line = f'- [{plain(P["title"])}]({url})\n'
        if url + ')' not in lt:
            lt = lt.replace('## Guides\n\n', '## Guides\n\n' + line, 1)
            wr('llms.txt', lt)
    print(f'published {slug}.html -> {url}')


if __name__ == '__main__':
    main(sys.argv[1])
