---
layout: pages/home.pug
slug: home
title: Welcome
lead: A blog built with Nera. Every word on it is yours to change.
description: A blog built with Nera and the blog theme.
archive_href: /archive.html
---

## About this blog

This blog was scaffolded from the Nera blog starter. The newest posts are
listed below, the archive has all of them, and every tag has a page of its own.

## What to edit first

1. **Your address:** `origin` in `config/app.yaml` has to be your site's
   real address when you deploy. If it still says `https://example.com`,
   replace it. The feed and the sitemap are built from it. Nera Pro sets it
   for you when you publish.
2. **The name:** `name` in `config/app.yaml`, shown in the header, the
   page titles and the feed.
3. **The legal pages:** the [imprint](/imprint.html) and the
   [privacy policy](/privacy.html) are placeholders. Replace them with your
   own texts before you publish.
4. **The sample posts:** read them, then replace them with your own in
   `pages/posts/`. Also replace the social link in
   `config/social-media-links.yaml` and the [about](/about.html) page.

Run `nera dev` to preview the blog while you edit.
