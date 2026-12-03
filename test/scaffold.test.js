import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cli = path.join(root, 'node_modules', '@nera-static', 'nera', 'bin', 'nera.js')
const searchPlugin = path.join(root, 'node_modules', '@nera-static', 'plugin-search')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8'))

const TIMEOUT = 180_000

// What `nera new --starter` copies into a site (nera-cli/src/starter.js).
const STARTER_ENTRIES = ['pages', 'config', 'theme', 'assets', 'plugins', '.neraignore']

const POSTS = ['posts/series-and-facts.html', 'posts/write-a-post.html', 'posts/tags.html', 'posts/feed.html']
const PAGES = ['index.html', 'archive.html', 'about.html', 'search.html', 'imprint.html', 'privacy.html', ...POSTS]

// The only script tag a page may carry besides JSON-LD: plugin-search's client, on the search page.
const SEARCH_SCRIPT = /<script src="\/js\/search\.js"><\/script>/g

// The canonical link plugin-canonical-links writes into every page.
const CANONICAL = /<link href="https:\/\/example\.com\/[^"]*" rel="canonical">/g

// The theme fixture's config/validate.yaml (nera-theme-blog test/site): every
// rule of `nera check` on, the opt-in ones included, promoted to error so a
// finding fails the check; its legal paths reduced to the English pages.
const STRICT_VALIDATE = `rules:
${[
    'a11y-html-lang', 'a11y-title', 'a11y-h1', 'a11y-heading-skip', 'a11y-img-alt',
    'a11y-form-label', 'a11y-link-name', 'a11y-main', 'a11y-skip-link', 'a11y-nav-name',
    'a11y-duplicate-id', 'a11y-viewport-zoom', 'a11y-link-lang', 'a11y-target-blank',
    'a11y-reduced-motion', 'privacy-third-party', 'privacy-consent-leak', 'privacy-insecure',
    'privacy-storage', 'legal-imprint-link', 'legal-privacy-link', 'legal-outdated-law',
    'seo-jsonld',
].map((rule) => `    ${rule}: error`).join('\n')}
legal:
    imprint:
        en: /imprint.html
    privacy:
        en: /privacy.html
`

let tmp

beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nera-starter-blog-'))
})

afterAll(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
})

const nera = (args, cwd) =>
    execFileSync(process.execPath, [cli, ...args], {
        cwd,
        encoding: 'utf-8',
        stdio: 'pipe',
    })

// Scaffold `name` from this repo with the devDependency CLI, offline: a
// local starter path is read in place and --no-install skips npm. The site
// then resolves the CLI, the theme and the plugins from this repo's
// node_modules (they are this package's dependencies).
function scaffold(name, extra = []) {
    nera(['new', name, '--starter', root, '--yes', '--no-install', ...extra], tmp)
    const site = path.join(tmp, name)
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(site, 'node_modules'), 'dir')
    return site
}

const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf-8')
const readYaml = (dir, file) => parse(read(dir, file))

// Every file below `dir`, as paths relative to it.
function walk(dir, base = dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name)
        return entry.isDirectory() ? walk(full, base) : [path.relative(base, full)]
    })
}

// Every file of the starter folders, as paths relative to the repo root.
const starterFiles = () => STARTER_ENTRIES
    .filter((e) => fs.existsSync(path.join(root, e)))
    .flatMap((e) => walk(path.join(root, e)).map((f) => path.join(e, f)))

// The JSON-LD graphs of a built page.
const jsonLd = (page) => [...page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(([, json]) => JSON.parse(json))

// Every built page with a BlogPosting node, as paths relative to `pub`.
const blogPostings = (pub) => walk(pub)
    .filter((f) => f.endsWith('.html'))
    .filter((f) => jsonLd(read(pub, f)).some((ld) => ld['@graph'].some((node) => node['@type'] === 'BlogPosting')))
    .sort()

// Build, check and validate: no finding, and no warning from core or a
// plugin anywhere in the build's text output.
function expectCleanBuild(site) {
    const out = nera(['build', '--check'], site)
    expect(out).toContain('No problems found')
    expect(out).not.toMatch(/\d+ error\(s\), \d+ warning\(s\)/)
    expect(out).not.toMatch(/warn|⚠/i)

    const json = JSON.parse(nera(['build', '--check', '--json'], site))
    expect(json).toEqual({ ok: true, results: [] })

    expect(nera(['validate'], site)).toContain('No problems found')
    expect(JSON.parse(nera(['validate', '--json'], site))).toEqual({ ok: true, results: [] })
}

describe('the starter files', () => {
    it('ship the canonical-links and structured-data views unedited, included by head-extra', () => {
        const plugins = path.join(root, 'node_modules', '@nera-static')
        for (const [plugin, files] of [
            ['plugin-canonical-links', ['index.pug', 'partials/canonical-link.pug', 'partials/alternate-links.pug']],
            ['plugin-structured-data', ['index.pug']],
        ]) {
            for (const file of files) {
                expect(read(root, `theme/views/vendor/${plugin}/${file}`), `${plugin}/${file}`)
                    .toBe(read(path.join(plugins, plugin), `views/${file}`))
            }
        }
        const head = read(root, 'theme/views/partials/head-extra.pug')
        expect(head).toContain('include /vendor/plugin-canonical-links/index')
        expect(head).toContain('include /vendor/plugin-structured-data/index')
    })

    it('run canonical links, structured data and search after plugin-tags, search last', () => {
        expect(readYaml(root, 'config/plugin-order.yaml')['plugin-order']).toEqual([
            { end: ['plugin-canonical-links', 'plugin-structured-data', 'plugin-search'] },
        ])
    })

    it('ship plugin-search\'s template and client unedited, loaded by scripts-extra, and no search index', () => {
        for (const [file, source] of [
            ['theme/views/vendor/plugin-search/search.pug', 'views/search.pug'],
            ['theme/assets/js/search.js', 'views/search.js'],
        ]) {
            expect(read(root, file), file).toBe(read(searchPlugin, source))
        }
        // The template's own script tag is off: scripts-extra.pug loads the client.
        expect(readYaml(root, 'config/search.yaml')).toEqual({ group_by_lang: true, show_title: false, include_script: false })
        expect(read(root, 'theme/views/partials/scripts-extra.pug'))
            .toMatch(/^if meta\.layout === 'pages\/search\.pug'\n {4}script\(src='\/js\/search\.js'\)\n$/m)
        expect(read(root, 'pages/search.md')).not.toMatch(/^lang:/m)
        expect(starterFiles().filter((f) => /search-index|\.nera-cache/.test(f))).toEqual([])
    })

    it('put "Search" last in the menu and carry the search texts under translations.en', () => {
        const { elements } = readYaml(root, 'config/navigation.yaml')
        expect(elements.map((e) => e.name)).toEqual(['Home', 'Archive', 'About', 'Search'])
        expect(elements.at(-1).href).toBe('/search.html')
        expect(readYaml(root, 'config/app.yaml').translations.en).toMatchObject({
            search_label: 'Search', search_placeholder: 'Search …', search_no_results: 'No results',
        })
    })

    it('name the author, not the site, as the structured-data entity', () => {
        const { entity, articles } = readYaml(root, 'config/structured-data.yaml')
        // `nera new --name` renames the site; the author stays theme.yaml's.
        expect(entity).toMatchObject({ type: 'Person', name: readYaml(root, 'config/theme.yaml').author.name })
        expect(articles.key).toBe('is_post')
    })
})

describe('nera new --starter <this repo>', () => {
    let site

    beforeAll(() => {
        site = scaffold('site')
    }, TIMEOUT)

    it('scaffolds a site that builds, checks and validates clean', () => {
        expectCleanBuild(site)
    }, TIMEOUT)

    it('stays clean with every check rule on and promoted to error', () => {
        const strict = scaffold('site-strict')
        fs.writeFileSync(path.join(strict, 'config', 'validate.yaml'), STRICT_VALIDATE)
        expectCleanBuild(strict)
    }, TIMEOUT)

    it('renders every page, tag page, the feed, the sitemap and the code-blocks stylesheet', () => {
        const pub = path.join(site, 'public')
        for (const file of [
            ...PAGES, 'feed.xml', 'sitemap.xml', 'robots.txt', '_nera/code-blocks.css',
            'js/search.js', 'search-index.json',
            'tags/writing.html', 'tags/nera.html',
        ]) {
            expect(fs.existsSync(path.join(pub, file)), file).toBe(true)
        }
    })

    it('writes an Atom feed with one absolute entry per post', () => {
        const feed = read(site, 'public/feed.xml')
        expect(feed).toContain('<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">')
        expect(feed.match(/<entry>/g)).toHaveLength(POSTS.length)
        for (const post of POSTS) {
            expect(feed).toContain(`<link rel="alternate" type="text/html" href="https://example.com/${post}"/>`)
        }
        const sitemap = read(site, 'public/sitemap.xml')
        expect(sitemap).toContain('<loc>https://example.com/index.html</loc>')
        // The post's `updated`, not its `date` (plugin-sitemap >= 1.1.0).
        expect(sitemap).toMatch(
            /<loc>https:\/\/example\.com\/posts\/tags\.html<\/loc>\s*<lastmod>2026-01-12<\/lastmod>/,
        )
        expect(read(site, 'public/robots.txt')).toContain('Sitemap: https://example.com/sitemap.xml')
    })

    it('fills the seams: feed link, navigation, tags, prev/next, picture, social links', () => {
        const home = read(site, 'public/index.html')
        expect(home).toMatch(/<link rel="alternate" type="application\/atom\+xml" href="\/feed\.xml"/)
        expect(home).toContain('<ul class="nav nav--list">')
        expect(home).toContain('class="tag-cloud')
        expect(home).toContain('href="/archive.html"')
        expect(home).toMatch(/href="\/search\.html"[^>]*>Search<\/a><\/li>\s*<\/ul>/)

        // The middle post by date has both neighbours.
        const post = read(site, 'public/posts/tags.html')
        expect(post).toContain('<nav class="page-pagination" aria-label="Pagination">')
        expect(post).toContain('page-pagination__link--previous" href="/posts/feed.html"')
        expect(post).toContain('page-pagination__link--next" href="/posts/write-a-post.html"')
        expect(post).toContain('<a class="tag-links__item" href="/tags/writing.html">writing</a>')
        expect(post).toMatch(/<div class="post__media">\s*<picture>/)
        expect(post).toContain('alt="Shapes in rust, grey and sand on a light background"')
        expect(post).toContain('<nav class="social-media-links" aria-label="Social media">')
        expect(post).not.toContain('target="_blank"')

        const code = read(site, 'public/posts/write-a-post.html')
        expect(code).toContain('<b>pages/posts/hello.md</b>')
        expect(code).not.toContain('nera-code__copy')

        const tag = read(site, 'public/tags/writing.html')
        expect(tag).toContain('<h1 class="tag-overview__title">writing</h1>')
        expect(tag).toContain('<meta name="description" content="All posts with this tag.">')
        // A calendar date read in UTC (plugin-tags >= 3.4.0), whatever the build's time zone.
        expect(tag).toContain('<time class="tag-overview__item-date" datetime="2026-09-21">September 21, 2026</time>')

        const archive = read(site, 'public/archive.html')
        expect(archive.match(/class="post-archive__year"/g)).toHaveLength(2)
        expect(archive).toContain('<span class="post-archive__count">2 posts</span>')
    })

    it('fills the shared blog contract: latest post, series, highlight, author, facts', () => {
        const home = read(site, 'public/index.html')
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

        const post = read(site, 'public/posts/series-and-facts.html')
        expect(post).toContain('<p class="post__series">Series: Start here · Part 2</p>')
        expect(post).toContain('<span class="post__author post-author__name">Ada Example</span>')
        const facts = [...post.matchAll(/<dd class="post-facts__value">([^<]*)<\/dd>/g)].map(([, value]) => value)
        expect(facts).toEqual(['3 keys', '2 keys', 'at most 4 figures', '5 minutes'])
        expect(post).toContain('<nav class="post-series" aria-label="Series">')
        expect(post).toContain('<li class="post-series__item"><span>01</span><a href="/posts/write-a-post.html">Write your first post</a></li>')
        expect(post).toContain('<li class="post-series__item post-series__item--current"><span>02</span><a href="/posts/series-and-facts.html" aria-current="page">')
        expect(post).toContain('page-pagination__link--previous" href="/posts/write-a-post.html"')

        const first = read(site, 'public/posts/write-a-post.html')
        expect(first).toContain('<p class="post__series">Series: Start here · Part 1</p>')
        expect(first).toContain('page-pagination__link--next" href="/posts/series-and-facts.html"')
        expect(first).not.toContain('post-facts')
    })

    it('renders the search page: one h1, the labelled input, its index, the client once', () => {
        const pub = path.join(site, 'public')
        const search = read(pub, 'search.html')
        expect(search.match(/<h1[\s>]/g)).toHaveLength(1)
        expect(search).toContain('<h1 class="page__title">Search</h1>')
        expect(search).toContain('placeholder="Search …" aria-label="Search" data-search-input data-search-index="/search-index.json"')
        expect(search).toContain('data-search-empty="No results"')
        expect(search.match(SEARCH_SCRIPT)).toHaveLength(1)
        // At the end of <body>, after <main>.
        expect(search.indexOf('</main>')).toBeLessThan(search.search(SEARCH_SCRIPT))

        // The index holds every page the sitemap lists, the tag pages included.
        const hrefs = JSON.parse(read(pub, 'search-index.json')).map((entry) => entry.href)
        const locs = [...read(pub, 'sitemap.xml').matchAll(/<loc>https:\/\/example\.com(\/[^<]*)<\/loc>/g)].map(([, loc]) => loc)
        expect(locs).toContain('/tags/writing.html')
        for (const loc of locs) expect(hrefs, loc).toContain(loc)
        expect(fs.existsSync(path.join(pub, 'search-index.de.json'))).toBe(false)
    })

    it('loads JavaScript on the search page only and makes no third-party request', () => {
        const pub = path.join(site, 'public')
        const html = walk(pub).filter((f) => f.endsWith('.html'))
        expect(html.length).toBeGreaterThanOrEqual(PAGES.length)
        for (const file of html) {
            const page = read(pub, file)
            // JSON-LD is data, not a script the browser runs; the search client is the one exception.
            const scripts = file === 'search.html' ? page.replace(SEARCH_SCRIPT, '') : page
            expect(scripts, file).not.toMatch(/<script(?![^>]*type="application\/ld\+json")/i)
            // The canonical link names the page's own address, not a request.
            expect(page.replace(CANONICAL, ''), file).not.toMatch(/<(?:link|img|source|iframe|video|audio|script)\b[^>]*\s(?:href|src|srcset)="(?:https?:)?\/\//i)
        }
        for (const file of walk(pub).filter((f) => f.endsWith('.css'))) {
            expect(read(pub, file), file).not.toMatch(/url\(\s*['"]?(?:https?:)?\/\/|@import/i)
        }
        expect(read(pub, 'js/search.js')).not.toMatch(/https?:\/\//)
    })

    it('gives every page one JSON-LD graph, and a BlogPosting to the posts only', () => {
        const pub = path.join(site, 'public')
        const html = walk(pub).filter((f) => f.endsWith('.html'))
        expect(html.length).toBeGreaterThan(PAGES.length)
        for (const file of html) {
            const graphs = jsonLd(read(pub, file))
            expect(graphs, file).toHaveLength(1)
            const [{ '@context': context, '@graph': graph }] = graphs
            expect(context, file).toBe('https://schema.org')
            expect(graph[0], file).toMatchObject({
                '@id': 'https://example.com/#entity', '@type': 'Person', name: 'Ada Example',
                url: 'https://example.com/about.html',
            })
            expect(graph[1], file).toMatchObject({ '@type': 'WebSite', name: 'My Nera Blog', inLanguage: 'en' })
        }
        expect(blogPostings(pub)).toEqual([...POSTS].sort())

        const [{ '@graph': graph }] = jsonLd(read(pub, 'posts/tags.html'))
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
        const html = walk(pub).filter((f) => f.endsWith('.html'))
        expect(html).toContain('tags/writing.html')
        for (const file of html) {
            expect(read(pub, file).match(CANONICAL), file).toEqual([`<link href="https://example.com/${file}" rel="canonical">`])
        }
    })

    it('links only to pages and files that exist', () => {
        const pub = path.join(site, 'public')
        for (const file of walk(pub).filter((f) => f.endsWith('.html'))) {
            for (const [, url] of read(pub, file).matchAll(/\s(?:href|src)="(\/[^"#?]*)/g)) {
                expect(fs.existsSync(path.join(pub, url)), `${file} → ${url}`).toBe(true)
            }
        }
    })

    it('copies only the starter folders into the site, byte for byte', () => {
        for (const file of [
            'README.md', 'CHANGELOG.md', 'LICENSE', 'eslint.config.js',
            'package-lock.json', 'test', '.github', '.husky', 'plans',
        ]) {
            expect(fs.existsSync(path.join(site, file)), file).toBe(false)
        }
        const entries = STARTER_ENTRIES.filter((e) => fs.existsSync(path.join(root, e)))
        const files = entries.flatMap((e) => walk(path.join(root, e)).map((f) => path.join(e, f)))
        expect(files.length).toBeGreaterThan(30)
        for (const file of files) {
            expect(fs.readFileSync(path.join(site, file)).equals(fs.readFileSync(path.join(root, file))), file)
                .toBe(true)
        }
    })

    it('hands config/cms.yaml to the site for Nera Pro and leaves it out of public/', () => {
        expect(read(site, 'config/cms.yaml')).toBe(read(root, 'config/cms.yaml'))
        const pub = path.join(site, 'public')
        expect(walk(pub).filter((f) => path.basename(f) === 'cms.yaml')).toEqual([])
        // Nera ignores the file: no page, feed or stylesheet carries its content.
        for (const file of walk(pub).filter((f) => /\.(?:html|xml|txt|css)$/.test(f))) {
            expect(read(pub, file), file).not.toContain('page_types')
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
    let site

    beforeAll(() => {
        site = scaffold('site-de', ['--name', 'Brot & Zeit', '--lang', 'de'])
    }, TIMEOUT)

    it('sets name and lang and copies the English texts into a de entry', () => {
        const app = read(site, 'config/app.yaml')
        expect(app).toMatch(/^name: "Brot & Zeit"$/m)
        expect(app).toMatch(/^lang: de$/m)
        expect(app).toMatch(/^theme: blog$/m)
        expect(app).toMatch(/^ {4}de:\n(?: {8}.+\n)*? {8}Skip to content: Skip to content$/m)
        expect(app).toMatch(/^ {4}de:\n(?: {8}.+\n)*? {8}Pagination: Pagination$/m)
        expect(app).toMatch(/^ {4}de:\n(?: {8}.+\n)*? {8}search_no_results: No results$/m)
    })

    it('still builds, checks and validates clean', () => {
        expectCleanBuild(site)
        const html = read(site, 'public/index.html')
        expect(html).toContain('<html lang="de">')
        expect(html).toContain('<title>Welcome – Brot &amp; Zeit</title>')
        expect(fs.existsSync(path.join(site, 'public', 'feed.xml'))).toBe(true)
        // is_post carries no language, so the posts keep their BlogPosting.
        expect(blogPostings(path.join(site, 'public'))).toEqual([...POSTS].sort())
        expect(read(site, 'public/tags/writing.html').match(CANONICAL))
            .toEqual(['<link href="https://example.com/tags/writing.html" rel="canonical">'])
        // `en` stays beside the copied `de`, but no English page exists: no
        // one-item switch (theme-blog >= 1.0.3).
        expect(html).not.toContain('lang-switch')
        // One index, for the site's language: the search page loads it.
        expect(read(site, 'public/search.html')).toContain('data-search-index="/search-index.json"')
    }, TIMEOUT)

    it('takes the search page\'s texts from the de entry', () => {
        const app = read(site, 'config/app.yaml')
        // The copied de entry reads like en's, so cut the file at `de:` rather than search for it.
        const [before, de] = app.split(/^ {4}de:$/m)
        const german = de
            .replace(/^( {8}search_label:).*$/m, '$1 Suche')
            .replace(/^( {8}search_placeholder:).*$/m, '$1 Suchen …')
            .replace(/^( {8}search_no_results:).*$/m, '$1 Keine Treffer')
        expect(german).not.toBe(de)
        fs.writeFileSync(path.join(site, 'config', 'app.yaml'), `${before}    de:${german}`)
        expect(readYaml(site, 'config/app.yaml').translations.en.search_label).toBe('Search')

        expectCleanBuild(site)
        const search = read(site, 'public/search.html')
        expect(search).toContain('<html lang="de">')
        expect(search).toContain('placeholder="Suchen …" aria-label="Suche"')
        expect(search).toContain('data-search-empty="Keine Treffer"')
    }, TIMEOUT)

    it('renders German, without a language switch, with the README\'s German texts alone', () => {
        const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf-8')
        const de = readme.match(/```yaml\n( {4}de:\n[\s\S]*?)```/)[1]
        const app = read(site, 'config/app.yaml')
        // As the README says: replace the copied `de:` entry, keep `en:`.
        fs.writeFileSync(path.join(site, 'config', 'app.yaml'), `${app.split(/^ {4}de:$/m)[0]}${de}`)
        expect(read(site, 'config/app.yaml')).toMatch(/^ {4}en:$/m)
        // And, as it says, the social links' label.
        const label = readme.match(/```yaml\n(aria_label: .+)\n```/)[1]
        const links = read(site, 'config/social-media-links.yaml')
        expect(links).toMatch(/^aria_label: .+$/m)
        fs.writeFileSync(path.join(site, 'config', 'social-media-links.yaml'), links.replace(/^aria_label: .+$/m, label))

        expectCleanBuild(site)
        const home = read(site, 'public/index.html')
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
        expect(read(site, 'public/archive.html')).toContain('<span class="post-archive__count">2 Beiträge</span>')
        const post = read(site, 'public/posts/series-and-facts.html')
        expect(post).toContain('<p class="post__series">Serie: Start here · Teil 2</p>')
        expect(post).toContain('<nav class="post-series" aria-label="Serie">')
        expect(read(site, 'public/posts/tags.html')).toContain('aria-label="Blätternavigation"')
        const search = read(site, 'public/search.html')
        expect(search).toContain('placeholder="Suchen …" aria-label="Suche"')
        expect(search).toContain('data-search-empty="Keine Treffer"')
    }, TIMEOUT)
})
