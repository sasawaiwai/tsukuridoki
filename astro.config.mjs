// @ts-check
import { readFileSync, writeFileSync } from 'node:fs';
import { defineConfig } from 'astro/config';

const SITE_URL = 'https://tsukuridoki.sasadokoro.online';

/** 目的別検索：公開の条件を満たしたページだけを載せる（data/search/gate.json の判定。入口は、載せるページが1つでもあるときだけ） */
const searchPages = JSON.parse(readFileSync(new URL('./data/search/gate.json', import.meta.url), 'utf8')).pages.filter((p) => p.sitemap).map((p) => p.path.slice(1));
const inSearchSitemap = (path) => !path.startsWith('dojin/search/') || searchPages.includes(path) || (path === 'dojin/search/' && searchPages.length > 0);

/**
 * sitemap.xml をビルド完了時に書き出す（仕様書46章）。パッケージを増やさないため自作。
 * /dev/ 以下（確認用ページ）・/dojin/tab/ 以下（トップのタブ用の部品）と 404 は含めない
 */
function sitemap() {
  return {
    name: 'tsukuridoki-sitemap',
    hooks: {
      /** @param {{ pages: { pathname: string }[], dir: URL }} options */
      'astro:build:done': ({ pages, dir }) => {
        const urls = pages
          .map((p) => p.pathname)
          .filter((path) => !path.startsWith('dev/') && !path.startsWith('dojin/tab/') && !path.startsWith('404') && inSearchSitemap(path))
          .sort()
          .map((path) => `  <url><loc>${SITE_URL}/${path}</loc></url>`);
        const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
        writeFileSync(new URL('sitemap.xml', dir), xml);
      },
    },
  };
}

export default defineConfig({
  site: SITE_URL,
  trailingSlash: 'always',
  build: { format: 'directory' },
  integrations: [sitemap()],
});
