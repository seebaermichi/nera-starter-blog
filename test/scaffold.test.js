import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, inject, it } from 'vitest'
import {
    expectCleanBuild, jsonLd, listFiles, loadYaml, pages, readPublic, STRICT_VALIDATE,
} from '@nera-static/test-utils'

const ROOT = path.resolve(import.meta.dirname, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'))

// Scaffolded by test/global-setup.js.
const { site, siteStrict, siteDe } = inject('sites')

// What `nera new --starter` copies into a site (nera-cli/src/starter.js).
const STARTER_ENTRIES = ['pages', 'config', 'theme', 'assets', 'plugins', '.neraignore']

const POSTS = ['posts/series-and-facts.html', 'posts/write-a-post.html', 'posts/tags.html', 'posts/feed.html']
const PAGES = ['index.html', 'archive.html', 'about.html', 'search.html', 'imprint.html', 'privacy.html', ...POSTS]

// The only script tag a page may carry besides JSON-LD: plugin-search's client, on the search page.
const SEARCH_SCRIPT = /<script src="\/_nera\/search\.js"><\/script>/g

// The canonical link plugin-canonical-links writes into every page.
const CANONICAL = /<link href="https:\/\/example\.com\/[^"]*" rel="canonical">/g

const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf-8')
const publicDir = (dir) => path.join(dir, 'public')

// Every file of the starter folders, as paths relative to the repo root.
const starterFiles = () => STARTER_ENTRIES
    .filter((entry) => fs.existsSync(path.join(ROOT, entry)))
    .flatMap((entry) => listFiles(path.join(ROOT, entry)).map((file) => `${entry}/${file}`))

// Every built page with a BlogPosting node, as paths relative to public/.
const blogPostings = (dir) => pages(publicDir(dir))
    .filter(({ html }) => jsonLd(html).some((ld) => ld['@graph'].some((node) => node['@type'] === 'BlogPosting')))
    .map(({ file }) => file)

describe('the starter files', () => {
    it('ship every plugin\'s published views unedited, as the installed version publishes them', () => {
        const vendor = path.join(ROOT, 'theme', 'views', 'vendor')
        const plugins = fs.readdirSync(vendor).sort()
        // Every plugin dependency that publishes views.
        expect(plugins).toEqual(Object.keys(pkg.dependencies)
            .filter((name) => name.startsWith('@nera-static/plugin-'))
            .map((name) => name.replace('@nera-static/', ''))
            .filter((name) => fs.existsSync(path.join(ROOT, 'node_modules', '@nera-static', name, 'views'))))
        for (const plugin of plugins) {
            const views = path.join(ROOT, 'node_modules', '@nera-static', plugin, 'views')
            expect(listFiles(path.join(vendor, plugin)), plugin).toEqual(listFiles(views))
            for (const file of listFiles(views)) {
                expect(read(vendor, `${plugin}/${file}`), `${plugin}/${file}`).toBe(read(views, file))
            }
        }
    })

    it('include the canonical links and the structured data from head-extra', () => {
        const head = read(ROOT, 'theme/views/partials/head-extra.pug')
        expect(head).toContain('include /vendor/plugin-canonical-links/index')
        expect(head).toContain('include /vendor/plugin-structured-data/index')
    })

    it('run canonical links, structured data and search after plugin-tags, search last', () => {
        expect(loadYaml(path.join(ROOT, 'config/plugin-order.yaml'))['plugin-order']).toEqual([
            { end: ['plugin-canonical-links', 'plugin-structured-data', 'plugin-search'] },
        ])
    })

    it('load plugin-search\'s client from /_nera/ in scripts-extra, and ship no copy of it and no search index', () => {
        // plugin-search >= 3.0.0 copies its client to public/_nera/search.js on every build.
        expect(starterFiles().filter((file) => path.basename(file) === 'search.js')).toEqual([])
        // The template's own script tag is off: scripts-extra.pug loads the client.
        expect(loadYaml(path.join(ROOT, 'config/search.yaml')))
            .toEqual({ group_by_lang: true, show_title: false, include_script: false })
        expect(read(ROOT, 'theme/views/partials/scripts-extra.pug'))
            .toMatch(/^if meta\.layout === 'pages\/search\.pug'\n {4}script\(src='\/_nera\/search\.js'\)\n$/m)
        expect(read(ROOT, 'pages/search.md')).not.toMatch(/^lang:/m)
        expect(starterFiles().filter((f) => /search-index|\.nera-cache/.test(f))).toEqual([])
    })

    it('put "Search" last in the menu and carry the search texts under translations.en', () => {
        const { elements } = loadYaml(path.join(ROOT, 'config/navigation.yaml'))
        expect(elements.map((e) => e.name)).toEqual(['Home', 'Archive', 'About', 'Search'])
        expect(elements.at(-1).href).toBe('/search.html')
        expect(loadYaml(path.join(ROOT, 'config/app.yaml')).translations.en).toMatchObject({
            search_label: 'Search', search_placeholder: 'Search …', search_no_results: 'No results',
        })
    })

    it('name the author, not the site, as the structured-data entity', () => {
        const { entity, articles } = loadYaml(path.join(ROOT, 'config/structured-data.yaml'))
        // `nera new --name` renames the site; the author stays theme.yaml's.
        expect(entity).toMatchObject({ type: 'Person', name: loadYaml(path.join(ROOT, 'config/theme.yaml')).author.name })
        expect(articles.key).toBe('is_post')
    })
})

describe('nera new --starter <this repo>', () => {
    it('scaffolds a site that builds, checks and validates clean', async () => {
        await expectCleanBuild(site)
    })

    it('stays clean with every output rule at error', async () => {
        fs.writeFileSync(path.join(siteStrict, 'config', 'validate.yaml'), STRICT_VALIDATE)
        await expectCleanBuild(siteStrict)
    })

    it('renders every page, tag page, the feed, the sitemap and the code-blocks stylesheet', () => {
        const pub = path.join(site, 'public')
        for (const file of [
            ...PAGES, 'feed.xml', 'sitemap.xml', 'robots.txt', '_nera/code-blocks.css',
            '_nera/search.js', 'search-index.json',
            'tags/writing.html', 'tags/nera.html',
        ]) {
            expect(fs.existsSync(path.join(pub, file)), file).toBe(true)
        }
    })

    it('writes an Atom feed with one absolute entry per post', () => {
        const feed = readPublic(site, 'feed.xml')
        expect(feed).toContain('<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">')
        expect(feed.match(/<entry>/g)).toHaveLength(POSTS.length)
        for (const post of POSTS) {
            expect(feed).toContain(`<link rel="alternate" type="text/html" href="https://example.com/${post}"/>`)
        }
        const sitemap = readPublic(site, 'sitemap.xml')
        expect(sitemap).toContain('<loc>https://example.com/index.html</loc>')
        // The post's `updated`, not its `date` (plugin-sitemap >= 1.1.0).
        expect(sitemap).toMatch(
            /<loc>https:\/\/example\.com\/posts\/tags\.html<\/loc>\s*<lastmod>2026-01-12<\/lastmod>/,
        )
        expect(readPublic(site, 'robots.txt')).toContain('Sitemap: https://example.com/sitemap.xml')
    })

    it('fills the seams: feed link, navigation, tags, prev/next, picture, social links', () => {
        const home = readPublic(site, 'index.html')
        expect(home).toMatch(/<link rel="alternate" type="application\/atom\+xml" href="\/feed\.xml"/)
        expect(home).toContain('<ul class="nav nav--list">')
        expect(home).toContain('class="tag-cloud')
        expect(home).toContain('href="/archive.html"')
        expect(home).toMatch(/href="\/search\.html"[^>]*>Search<\/a><\/li>\s*<\/ul>/)

        // The middle post by date has both neighbours.
        const post = readPublic(site, 'posts/tags.html')
        expect(post).toContain('<nav class="page-pagination" aria-label="Pagination">')
        expect(post).toContain('page-pagination__link--previous" href="/posts/feed.html"')
        expect(post).toContain('page-pagination__link--next" href="/posts/write-a-post.html"')
        expect(post).toContain('<a class="tag-links__item" href="/tags/writing.html">writing</a>')
        expect(post).toMatch(/<div class="post__media">\s*<picture>/)
        expect(post).toContain('alt="Shapes in rust, grey and sand on a light background"')
        expect(post).toContain('<nav class="social-media-links" aria-label="Social media">')
        expect(post).not.toContain('target="_blank"')

        const code = readPublic(site, 'posts/write-a-post.html')
        expect(code).toContain('<b>pages/posts/hello.md</b>')
        expect(code).not.toContain('nera-code__copy')

        const tag = readPublic(site, 'tags/writing.html')
        expect(tag).toContain('<h1 class="tag-overview__title">writing</h1>')
        expect(tag).toContain('<meta name="description" content="All posts with this tag.">')
        // A calendar date read in UTC (plugin-tags >= 3.4.0), whatever the build's time zone.
        expect(tag).toContain('<time class="tag-overview__item-date" datetime="2026-09-21">September 21, 2026</time>')

        const archive = readPublic(site, 'archive.html')
        expect(archive.match(/class="post-archive__year"/g)).toHaveLength(2)
        expect(archive).toContain('<span class="post-archive__count">2 posts</span>')
    })

    it('fills the shared blog contract: latest post, series, highlight, author, facts', () => {
        const home = readPublic(site, 'index.html')
        expect(home).toContain('<h2 class="post-list__title">Latest post</h2>')
        expect(home).toMatch(new RegExp([
            '<section class="home-series">\\s*<div>\\s*<p>Series</p>\\s*<h2>Start here</h2>',
            '<a class="button" href="/posts/write-a-post\\.html">Read more</a>',
        ].join('')))
        expect(home).toMatch(new RegExp([
            '<li><a href="/posts/write-a-post\\.html">Write your first post</a></li>',
            '\\s*<li><a href="/posts/series-and-facts\\.html">',
        ].join('')))
        expect(home).toMatch(/<section class="home-highlight">\s*<h2>writing<\/h2>/)
        const highlight = home.split('<section class="home-highlight">')[1].split('</section>')[0]
        expect(highlight.match(/<li>/g)).toHaveLength(3)
        expect(home).toMatch(new RegExp([
            '<section class="home-about"><span class="home-about__mark" aria-hidden="true">AE</span>',
            '\\s*<div>\\s*<p>About the author</p>\\s*<h2>Ada Example</h2>',
        ].join('')))
        expect(home).toContain('<div class="home-about__links"><a class="button" href="/about.html">Read more</a></div>')
        // The body's headings must not repeat a block's (the series is "Start here").
        const headings = [...home.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map(([, text]) => text)
        expect(headings).toContain('About this blog')
        expect(new Set(headings).size).toBe(headings.length)

        const post = readPublic(site, 'posts/series-and-facts.html')
        expect(post).toContain('<p class="post__series">Series: Start here · Part 2</p>')
        expect(post).toContain('<span class="post__author post-author__name">Ada Example</span>')
        const facts = [...post.matchAll(/<dd class="post-facts__value">([^<]*)<\/dd>/g)].map(([, value]) => value)
        expect(facts).toEqual(['3 keys', '2 keys', 'at most 4 figures', '5 minutes'])
        expect(post).toContain('<nav class="post-series" aria-label="Series">')
        expect(post).toContain('<li class="post-series__item"><span>01</span><a href="/posts/write-a-post.html">Write your first post</a></li>')
        expect(post).toContain('<li class="post-series__item post-series__item--current"><span>02</span><a href="/posts/series-and-facts.html" aria-current="page">')
        expect(post).toContain('page-pagination__link--previous" href="/posts/write-a-post.html"')

        const first = readPublic(site, 'posts/write-a-post.html')
        expect(first).toContain('<p class="post__series">Series: Start here · Part 1</p>')
        expect(first).toContain('page-pagination__link--next" href="/posts/series-and-facts.html"')
        expect(first).not.toContain('post-facts')
    })

    it('renders the search page: one h1, the labelled input, its index, the client once', () => {
        const pub = path.join(site, 'public')
        const search = readPublic(site, 'search.html')
        expect(search.match(/<h1[\s>]/g)).toHaveLength(1)
        expect(search).toContain('<h1 class="page__title">Search</h1>')
        expect(search).toContain('placeholder="Search …" aria-label="Search" data-search-input data-search-index="/search-index.json"')
        expect(search).toContain('data-search-empty="No results"')
        expect(search.match(SEARCH_SCRIPT)).toHaveLength(1)
        // At the end of <body>, after <main>.
        expect(search.indexOf('</main>')).toBeLessThan(search.search(SEARCH_SCRIPT))

        // The index holds every page the sitemap lists, the tag pages included.
        const hrefs = JSON.parse(readPublic(site, 'search-index.json')).map((entry) => entry.href)
        const locs = [...readPublic(site, 'sitemap.xml').matchAll(/<loc>https:\/\/example\.com(\/[^<]*)<\/loc>/g)].map(([, loc]) => loc)
        expect(locs).toContain('/tags/writing.html')
        for (const loc of locs) expect(hrefs, loc).toContain(loc)
        expect(fs.existsSync(path.join(pub, 'search-index.de.json'))).toBe(false)
    })

    it('loads JavaScript on the search page only and makes no third-party request', () => {
        const pub = path.join(site, 'public')
        const html = listFiles(pub, ['.html'])
        expect(html.length).toBeGreaterThanOrEqual(PAGES.length)
        for (const file of html) {
            const page = readPublic(site, file)
            // JSON-LD is data, not a script the browser runs; the search client is the one exception.
            const scripts = file === 'search.html' ? page.replace(SEARCH_SCRIPT, '') : page
            expect(scripts, file).not.toMatch(/<script(?![^>]*type="application\/ld\+json")/i)
            // The canonical link names the page's own address, not a request.
            expect(page.replace(CANONICAL, ''), file).not.toMatch(/<(?:link|img|source|iframe|video|audio|script)\b[^>]*\s(?:href|src|srcset)="(?:https?:)?\/\//i)
        }
        for (const file of listFiles(pub, ['.css'])) {
            expect(readPublic(site, file), file).not.toMatch(/url\(\s*['"]?(?:https?:)?\/\/|@import/i)
        }
        expect(readPublic(site, '_nera/search.js')).not.toMatch(/https?:\/\//)
    })

    it('gives every page one JSON-LD graph, and a BlogPosting to the posts only', () => {
        const pub = path.join(site, 'public')
        const html = listFiles(pub, ['.html'])
        expect(html.length).toBeGreaterThan(PAGES.length)
        for (const file of html) {
            const graphs = jsonLd(readPublic(site, file))
            expect(graphs, file).toHaveLength(1)
            const [{ '@context': context, '@graph': graph }] = graphs
            expect(context, file).toBe('https://schema.org')
            expect(graph[0], file).toMatchObject({
                '@id': 'https://example.com/#entity', '@type': 'Person', name: 'Ada Example',
                url: 'https://example.com/about.html',
            })
            expect(graph[1], file).toMatchObject({ '@type': 'WebSite', name: 'My Nera Blog', inLanguage: 'en' })
        }
        expect(blogPostings(site)).toEqual([...POSTS].sort())

        const [{ '@graph': graph }] = jsonLd(readPublic(site, 'posts/tags.html'))
        expect(graph.find((node) => node['@type'] === 'BlogPosting')).toMatchObject({
            '@id': 'https://example.com/posts/tags.html#page',
            headline: 'Tags and tag pages',
            datePublished: '2025-11-04T00:00:00Z',
            dateModified: '2026-01-12T00:00:00Z',
            author: { '@id': 'https://example.com/#entity' },
        })
    })

    it('gives every page, tag pages included, one absolute canonical link to itself', () => {
        const pub = path.join(site, 'public')
        const html = listFiles(pub, ['.html'])
        expect(html).toContain('tags/writing.html')
        for (const file of html) {
            expect(readPublic(site, file).match(CANONICAL), file).toEqual([`<link href="https://example.com/${file}" rel="canonical">`])
        }
    })

    it('links only to pages and files that exist', () => {
        const pub = path.join(site, 'public')
        for (const file of listFiles(pub, ['.html'])) {
            for (const [, url] of readPublic(site, file).matchAll(/\s(?:href|src)="(\/[^"#?]*)/g)) {
                expect(fs.existsSync(path.join(pub, url)), `${file} → ${url}`).toBe(true)
            }
        }
    })

    it('copies only the starter folders into the site, byte for byte', () => {
        for (const file of [
            'README.md', 'CHANGELOG.md', 'LICENSE', 'eslint.config.js', 'vitest.config.js',
            'package-lock.json', 'test', '.github', '.husky', '.editorconfig', 'plans',
        ]) {
            expect(fs.existsSync(path.join(site, file)), file).toBe(false)
        }
        const files = starterFiles()
        expect(files.length).toBeGreaterThan(30)
        for (const file of files) {
            expect(fs.readFileSync(path.join(site, file)).equals(fs.readFileSync(path.join(ROOT, file))), file)
                .toBe(true)
        }
    })

    it('hands config/cms.yaml to the site for Nera Pro and leaves it out of public/', () => {
        expect(read(site, 'config/cms.yaml')).toBe(read(ROOT, 'config/cms.yaml'))
        const pub = path.join(site, 'public')
        expect(listFiles(pub).filter((f) => path.basename(f) === 'cms.yaml')).toEqual([])
        // Nera ignores the file: no page, feed or stylesheet carries its content.
        for (const file of listFiles(pub, ['.html', '.xml', '.txt', '.css'])) {
            expect(readPublic(site, file), file).not.toContain('page_types')
        }
    })

    it('leaves out the scaffold\'s nera:scaffold-default views', () => {
        for (const file of ['theme/views/layouts/layout.pug', 'theme/views/pages/default.pug']) {
            expect(fs.existsSync(path.join(site, file)), file).toBe(false)
        }
    })

    it('keeps the site\'s own CLI entry and adds the theme and the plugins', () => {
        const sitePkg = JSON.parse(read(site, 'package.json'))
        expect(sitePkg.name).toBe('site')
        expect(sitePkg.dependencies).toHaveProperty('@nera-static/nera')
        expect(sitePkg.dependencies).toEqual({
            '@nera-static/nera': sitePkg.dependencies['@nera-static/nera'],
            ...pkg.dependencies,
        })
    })
})

describe('nera new --starter <this repo> --name "Brot & Zeit" --lang de', () => {
    it('sets name and lang and copies the English texts into a de entry', () => {
        const app = read(siteDe, 'config/app.yaml')
        expect(app).toMatch(/^name: "Brot & Zeit"$/m)
        expect(app).toMatch(/^lang: de$/m)
        expect(app).toMatch(/^theme: blog$/m)
        expect(app).toMatch(/^ {4}de:\n(?: {8}.+\n)*? {8}Skip to content: Skip to content$/m)
        expect(app).toMatch(/^ {4}de:\n(?: {8}.+\n)*? {8}Pagination: Pagination$/m)
        expect(app).toMatch(/^ {4}de:\n(?: {8}.+\n)*? {8}search_no_results: No results$/m)
    })

    it('still builds, checks and validates clean', async () => {
        await expectCleanBuild(siteDe)
        const html = readPublic(siteDe, 'index.html')
        expect(html).toContain('<html lang="de">')
        expect(html).toContain('<title>Welcome – Brot &amp; Zeit</title>')
        expect(fs.existsSync(path.join(siteDe, 'public', 'feed.xml'))).toBe(true)
        // is_post carries no language, so the posts keep their BlogPosting.
        expect(blogPostings(siteDe)).toEqual([...POSTS].sort())
        expect(readPublic(siteDe, 'tags/writing.html').match(CANONICAL))
            .toEqual(['<link href="https://example.com/tags/writing.html" rel="canonical">'])
        // `en` stays beside the copied `de`, but no English page exists: no
        // one-item switch (theme-blog >= 1.0.3).
        expect(html).not.toContain('lang-switch')
        // One index, for the siteDe's language: the search page loads it.
        expect(readPublic(siteDe, 'search.html')).toContain('data-search-index="/search-index.json"')
    })

    it('takes the search page\'s texts from the de entry', async () => {
        const app = read(siteDe, 'config/app.yaml')
        // The copied de entry reads like en's, so cut the file at `de:` rather than search for it.
        const [before, de] = app.split(/^ {4}de:$/m)
        const german = de
            .replace(/^( {8}search_label:).*$/m, '$1 Suche')
            .replace(/^( {8}search_placeholder:).*$/m, '$1 Suchen …')
            .replace(/^( {8}search_no_results:).*$/m, '$1 Keine Treffer')
        expect(german).not.toBe(de)
        fs.writeFileSync(path.join(siteDe, 'config', 'app.yaml'), `${before}    de:${german}`)
        expect(loadYaml(path.join(siteDe, 'config/app.yaml')).translations.en.search_label).toBe('Search')

        await expectCleanBuild(siteDe)
        const search = readPublic(siteDe, 'search.html')
        expect(search).toContain('<html lang="de">')
        expect(search).toContain('placeholder="Suchen …" aria-label="Suche"')
        expect(search).toContain('data-search-empty="Keine Treffer"')
    })

    it('renders German, without a language switch, with the README\'s German texts alone', async () => {
        const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf-8')
        const de = readme.match(/```yaml\n( {4}de:\n[\s\S]*?)```/)[1]
        const app = read(siteDe, 'config/app.yaml')
        // As the README says: replace the copied `de:` entry, keep `en:`.
        fs.writeFileSync(path.join(siteDe, 'config', 'app.yaml'), `${app.split(/^ {4}de:$/m)[0]}${de}`)
        expect(read(siteDe, 'config/app.yaml')).toMatch(/^ {4}en:$/m)
        // And, as it says, the social links' label.
        const label = readme.match(/```yaml\n(aria_label: .+)\n```/)[1]
        const links = read(siteDe, 'config/social-media-links.yaml')
        expect(links).toMatch(/^aria_label: .+$/m)
        fs.writeFileSync(path.join(siteDe, 'config', 'social-media-links.yaml'), links.replace(/^aria_label: .+$/m, label))

        await expectCleanBuild(siteDe)
        const home = readPublic(siteDe, 'index.html')
        expect(home).not.toContain('lang-switch')
        expect(home).toContain('Zum Inhalt springen')
        expect(home).toContain('Neueste Beiträge')
        expect(home).toContain('<nav class="social-media-links" aria-label="Soziale Medien">')
        for (const text of ['Neuester Beitrag', '<p>Serie</p>', '<p>Über den Autor</p>']) {
            expect(home).toContain(text)
        }
        for (const text of ['Latest post', '>Series<', 'About the author']) {
            expect(home).not.toContain(text)
        }
        expect(readPublic(siteDe, 'archive.html')).toContain('<span class="post-archive__count">2 Beiträge</span>')
        const post = readPublic(siteDe, 'posts/series-and-facts.html')
        expect(post).toContain('<p class="post__series">Serie: Start here · Teil 2</p>')
        expect(post).toContain('<nav class="post-series" aria-label="Serie">')
        expect(readPublic(siteDe, 'posts/tags.html')).toContain('aria-label="Blätternavigation"')
        const search = readPublic(siteDe, 'search.html')
        expect(search).toContain('placeholder="Suchen …" aria-label="Suche"')
        expect(search).toContain('data-search-empty="Keine Treffer"')
    })
})
