import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { satisfiesFloor } from '@nera-static/plugin-utils/guard'

const ROOT = path.resolve(import.meta.dirname, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'))

// What `nera new --starter` copies into a site (nera-cli/src/starter.js).
const STARTER_ENTRIES = ['pages', 'config', 'theme', 'assets', 'plugins', '.neraignore']

// The theme and the plugins a scaffolded site gets (ROADMAP-ai.md L5).
const DEPENDENCIES = [
    '@nera-static/plugin-canonical-links',
    '@nera-static/plugin-code-blocks',
    '@nera-static/plugin-feed',
    '@nera-static/plugin-images',
    '@nera-static/plugin-navigation',
    '@nera-static/plugin-page-pagination',
    '@nera-static/plugin-search',
    '@nera-static/plugin-sitemap',
    '@nera-static/plugin-social-media-links',
    '@nera-static/plugin-structured-data',
    '@nera-static/plugin-tags',
    '@nera-static/theme-blog',
]

describe('package.json starter contract', () => {
    it('names the starter with a label and a description', () => {
        expect(pkg.nera.starter.label).toBe('Blog')
        expect(pkg.nera.starter.description.trim()).not.toBe('')
        // The `nera new` picker shows the npm description, so both say the same.
        expect(pkg.description).toBe(pkg.nera.starter.description)
    })

    it('says the search script is the only JavaScript, and names the plugins it brings', () => {
        const { description } = pkg.nera.starter
        expect(description).not.toContain('No JavaScript')
        expect(description).toMatch(/JavaScript on the search page only\.$/)
        for (const feature of ['search, ', 'structured data', 'canonical links', 'a sitemap', 'an Atom feed']) {
            expect(description, feature).toContain(feature)
        }
    })

    it('is found by the starter search', () => {
        expect(pkg.keywords).toEqual(['nera', 'nera-starter', 'static-site-generator', 'starter', 'blog'])
    })

    it('depends on the blog theme and its eleven plugins, with caret ranges', () => {
        expect(Object.keys(pkg.dependencies).sort()).toEqual(DEPENDENCIES)
        for (const range of Object.values(pkg.dependencies)) expect(range).toMatch(/^\^\d+\.\d+\.\d+$/)
        expect(pkg.peerDependencies).toBeUndefined()
        expect(pkg.optionalDependencies).toBeUndefined()
    })

    it('uses theme-blog 3 and plugins that satisfy its peer ranges', () => {
        // A caret range stays in the major of its floor.
        const satisfies = (range, floor) => {
            const version = range.slice(1)
            return version.split('.')[0] === floor.split('.')[0] && satisfiesFloor(version, floor)
        }
        expect(satisfies(pkg.dependencies['@nera-static/theme-blog'], '3.0.0')).toBe(true)
        const theme = JSON.parse(fs.readFileSync(
            path.join(ROOT, 'node_modules', '@nera-static', 'theme-blog', 'package.json'), 'utf-8'))
        const peers = Object.entries(theme.peerDependencies)
        expect(peers.length).toBeGreaterThan(0)
        for (const [name, range] of peers) {
            expect(range, name).toMatch(/^\^\d+\.\d+\.\d+$/)
            expect(satisfies(pkg.dependencies[name], range.slice(1)), name).toBe(true)
        }
        // plugin-page-pagination 2.4.0 labels its <nav>.
        expect(satisfies(pkg.dependencies['@nera-static/plugin-page-pagination'], '2.4.0')).toBe(true)
    })

    it('has no lifecycle scripts besides prepare', () => {
        const lifecycle = [
            'preinstall', 'install', 'postinstall', 'prepublish',
            'preprepare', 'postprepare', 'prepublishOnly', 'prepack', 'postpack',
            'publish', 'postpublish',
        ]
        expect(Object.keys(pkg.scripts).filter((s) => lifecycle.includes(s))).toEqual([])
        expect(Object.keys(pkg.scripts).sort()).toEqual(['lint', 'prepare', 'test', 'test:watch'])
        expect(pkg.scripts.prepare).toBe('husky')
    })

    it('ships exactly the starter folders that exist, plus the changelog', () => {
        const existing = STARTER_ENTRIES.filter((e) => fs.existsSync(path.join(ROOT, e)))
        const shipped = pkg.files.filter((entry) => !entry.startsWith('!'))
        expect([...shipped].sort()).toEqual([...existing, 'CHANGELOG.md'].sort())
    })

    it('ends the README with First steps, the section nera new prints', () => {
        const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf-8')
        expect(readme.match(/^## .+$/gm).at(-1)).toBe('## First steps')
    })

    it('leaves out only the search index plugin-search writes into theme/assets/ on a local build', () => {
        // npm pack ignores .gitignore inside a `files` folder; this negation does not.
        expect(pkg.files.filter((entry) => entry.startsWith('!'))).toEqual(['!theme/assets/search-index*.json'])
    })

    it('uses the blog theme and ships none of the scaffold-default views', () => {
        const app = fs.readFileSync(path.join(ROOT, 'config', 'app.yaml'), 'utf-8')
        // The CLI's test for a themed starter (nera-cli/src/scaffold.js).
        expect(app).toMatch(/^theme:[ \t]*[^\s#]/m)
        expect(app).toMatch(/^theme: blog$/m)
        for (const file of ['theme/views/layouts/layout.pug', 'theme/views/pages/default.pug']) {
            expect(fs.existsSync(path.join(ROOT, file)), file).toBe(false)
        }
    })
})
