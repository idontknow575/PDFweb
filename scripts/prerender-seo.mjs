import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALL_ROUTE_IDS,
  SITE_ORIGIN,
  routeIdToCanonicalUrl,
  routeIdToPath,
} from '../src/config/site.ts';
import { SEO_COPY } from '../src/content/seo-copy.ts';
import { UI_COPY } from '../src/content/ui-copy.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const publicDir = path.join(rootDir, 'public');

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('找不到 dist/index.html，請先執行 vite build');
  process.exit(1);
}

const HOME_CATEGORY_GROUPS = [
  {
    id: 'pages',
    tools: ['merge', 'split', 'organize', 'rotate', 'crop', 'page-numbers', 'watermark'],
  },
  {
    id: 'convert',
    tools: ['images-to-pdf', 'pdf-to-jpg', 'sign', 'fill-form', 'scan'],
  },
  {
    id: 'life',
    tools: ['id-copy', 'packet', 'nup'],
  },
  {
    id: 'file',
    tools: ['protect', 'unlock', 'repair', 'compress'],
  },
  {
    id: 'advanced',
    tools: ['edit', 'redact', 'compare', 'to-markdown', 'ocr'],
  },
];

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonLd(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/-->/g, '--\\>');
}

function buildJsonLd(seo) {
  const canonicalUrl = routeIdToCanonicalUrl(seo.route, SITE_ORIGIN);
  const homeUrl = routeIdToCanonicalUrl('home', SITE_ORIGIN);
  const ogImageUrl = `${SITE_ORIGIN}/og-image.png`;

  const webAppNode = {
    '@type': 'WebApplication',
    '@id': `${homeUrl}#webapp`,
    name: UI_COPY.brand.name,
    url: canonicalUrl,
    description: seo.description,
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'Any',
    browserRequirements: 'Requires modern web browser with JavaScript and WebAssembly',
    inLanguage: 'zh-Hant-TW',
    isAccessibleForFree: true,
    image: ogImageUrl,
    author: {
      '@type': 'Person',
      name: 'Ykkm',
      url: 'https://vellumchor.com/',
    },
    creator: {
      '@type': 'Person',
      name: 'Ykkm',
      url: 'https://vellumchor.com/',
    },
    publisher: {
      '@type': 'Organization',
      name: "Ykkm's Blog",
      url: 'https://vellumchor.com/',
    },
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'TWD',
    },
  };

  const breadcrumbItems =
    seo.route === 'home'
      ? [
          {
            '@type': 'ListItem',
            position: 1,
            name: '首頁',
            item: homeUrl,
          },
        ]
      : [
          {
            '@type': 'ListItem',
            position: 1,
            name: '首頁',
            item: homeUrl,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: seo.name,
            item: canonicalUrl,
          },
        ];

  const breadcrumbNode = {
    '@type': 'BreadcrumbList',
    itemListElement: breadcrumbItems,
  };

  const graph = [webAppNode, breadcrumbNode];

  if (seo.faqs.length > 0) {
    graph.push({
      '@type': 'FAQPage',
      mainEntity: seo.faqs.map((faq) => ({
        '@type': 'Question',
        name: faq.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: faq.answer,
        },
      })),
    });
  }

  return {
    '@context': 'https://schema.org',
    '@graph': graph,
  };
}

function buildStaticFallbackHtml(seo) {
  const faqHtml =
    seo.faqs.length > 0
      ? `<section><h2>常見問題</h2>${seo.faqs
          .map(
            (faq) =>
              `<details><summary>${escapeHtml(faq.question)}</summary><p>${escapeHtml(faq.answer)}</p></details>`,
          )
          .join('')}</section>`
      : '';

  if (seo.route === 'home') {
    const categoriesHtml = HOME_CATEGORY_GROUPS.map((group) => {
      const cat = UI_COPY.home.categories[group.id];
      const listHtml = group.tools
        .map((toolId) => {
          const card = UI_COPY.home.toolCards[toolId];
          const href = routeIdToPath(toolId);
          return `<li><a href="${escapeHtml(href)}">${escapeHtml(card.name)}</a> — ${escapeHtml(card.description)}</li>`;
        })
        .join('');
      return `<section><h2>${escapeHtml(cat.name)}</h2><p>${escapeHtml(cat.subtitle)}</p><ul class="seo-static__list">${listHtml}</ul></section>`;
    }).join('');

    return [
      '<main class="seo-static">',
      `<header><h1>${escapeHtml(UI_COPY.home.title)}</h1><p>${escapeHtml(UI_COPY.home.lead)}</p><nav class="seo-static__nav"><a href="/privacy/">${escapeHtml(UI_COPY.home.privacyCta)}</a></nav></header>`,
      categoriesHtml,
      faqHtml,
      '</main>',
    ].join('');
  }

  const relatedHtml =
    seo.relatedTools.length > 0
      ? `<nav class="seo-static__nav" aria-label="相關工具"><h2>相關工具</h2><ul class="seo-static__list">${seo.relatedTools
          .map((id) => {
            const target = SEO_COPY[id];
            return `<li><a href="${escapeHtml(routeIdToPath(id))}">${escapeHtml(target.name)}</a></li>`;
          })
          .join('')}</ul></nav>`
      : '';

  return [
    '<main class="seo-static">',
    `<nav class="seo-static__nav" aria-label="導覽"><a href="/">Edit PDF 首頁</a> / <a href="/privacy/">隱私與驗證</a></nav>`,
    `<article><h1>${escapeHtml(seo.name)}</h1><p>${escapeHtml(seo.description)}</p></article>`,
    faqHtml,
    relatedHtml,
    '</main>',
  ].join('');
}

function renderPrerenderedHtml(template, route) {
  const seo = SEO_COPY[route];
  const canonicalUrl = routeIdToCanonicalUrl(route, SITE_ORIGIN);
  const ogImageUrl = `${SITE_ORIGIN}/og-image.png`;
  const jsonLdStr = safeJsonLd(buildJsonLd(seo));

  const seoHeadBlock = [
    `    <meta name="robots" content="index, follow" />`,
    `    <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`,
    `    <meta property="og:type" content="website" />`,
    `    <meta property="og:locale" content="zh_TW" />`,
    `    <meta property="og:site_name" content="${escapeHtml(UI_COPY.brand.name)}" />`,
    `    <meta property="og:title" content="${escapeHtml(seo.title)}" />`,
    `    <meta property="og:description" content="${escapeHtml(seo.description)}" />`,
    `    <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`,
    `    <meta property="og:image" content="${escapeHtml(ogImageUrl)}" />`,
    `    <meta property="og:image:width" content="1200" />`,
    `    <meta property="og:image:height" content="630" />`,
    `    <meta name="twitter:card" content="summary_large_image" />`,
    `    <meta name="twitter:title" content="${escapeHtml(seo.title)}" />`,
    `    <meta name="twitter:description" content="${escapeHtml(seo.description)}" />`,
    `    <meta name="twitter:image" content="${escapeHtml(ogImageUrl)}" />`,
    `    <script type="application/ld+json">${jsonLdStr}</script>`,
  ].join('\n');

  let html = template;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(seo.title)}</title>`);
  html = html.replace(
    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="description" content="${escapeHtml(seo.description)}" />`,
  );
  html = html.replace(/<\/head>/i, `${seoHeadBlock}\n  </head>`);
  html = html.replace(
    /<div id="app"><\/div>/i,
    `<div id="app">${buildStaticFallbackHtml(seo)}</div>`,
  );

  return html;
}

function walkFiles(dir, baseDir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, baseDir));
    } else if (entry.isFile()) {
      results.push(path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
  return results;
}

/**
 * 預渲染完成後同步更新 dist/offline-manifest.json 與 dist/sw.js 的建置版本雜湊，
 * 確保離線快取清單與最終產出完全一致（子路由 HTML 由 sw.js 導覽回退至 /index.html）
 */
function refreshOfflineManifestAndSw() {
  const excludedTop = new Set([
    '_headers',
    'sw.js',
    'offline-manifest.json',
    'sitemap.xml',
    'robots.txt',
  ]);
  const prerenderedSubIndexes = new Set(
    ALL_ROUTE_IDS.filter((r) => r !== 'home').map((r) => `${r}/index.html`),
  );

  const allRelPaths = walkFiles(distDir, distDir)
    .filter(
      (rel) =>
        !excludedTop.has(rel) &&
        !prerenderedSubIndexes.has(rel) &&
        !rel.endsWith('.map'),
    )
    .sort();

  const hash = crypto.createHash('sha256');
  let totalBytes = 0;
  const files = [];

  for (const rel of allRelPaths) {
    const content = fs.readFileSync(path.join(distDir, rel));
    const bytes = content.length;
    totalBytes += bytes;
    hash.update(rel);
    hash.update(content);
    files.push({ url: `./${rel}`, bytes });
  }

  const indexEntry = files.find((f) => f.url === './index.html');
  if (indexEntry) {
    files.unshift({ url: './', bytes: indexEntry.bytes });
  }

  const buildVersion = `zhimo-pdf-${hash.digest('hex').slice(0, 12)}`;
  const coreFiles = files.filter((f) => !f.url.includes('/ocr/'));
  const ocrFiles = files.filter((f) => f.url.includes('/ocr/'));

  const manifest = {
    version: buildVersion,
    generatedAt: new Date().toISOString(),
    totalBytes,
    fileCount: files.length,
    categories: {
      core: {
        fileCount: coreFiles.length,
        totalBytes: coreFiles.reduce((sum, f) => sum + f.bytes, 0),
      },
      ocr: {
        fileCount: ocrFiles.length,
        totalBytes: ocrFiles.reduce((sum, f) => sum + f.bytes, 0),
      },
    },
    files,
  };

  fs.writeFileSync(
    path.join(distDir, 'offline-manifest.json'),
    JSON.stringify(manifest, null, 2),
    'utf8',
  );

  const swTemplatePath = path.join(publicDir, 'sw.js');
  if (fs.existsSync(swTemplatePath)) {
    const swSource = fs.readFileSync(swTemplatePath, 'utf8');
    const injected = swSource.replace("'__ZHIMO_BUILD_VERSION__'", JSON.stringify(buildVersion));
    fs.writeFileSync(path.join(distDir, 'sw.js'), injected, 'utf8');
  }
}

function main() {
  const baseTemplate = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const today = new Date().toISOString().slice(0, 10);

  for (const route of ALL_ROUTE_IDS) {
    const html = renderPrerenderedHtml(baseTemplate, route);
    if (route === 'home') {
      fs.writeFileSync(path.join(distDir, 'index.html'), html, 'utf8');
    } else {
      const routeDir = path.join(distDir, route);
      fs.mkdirSync(routeDir, { recursive: true });
      fs.writeFileSync(path.join(routeDir, 'index.html'), html, 'utf8');
    }
  }

  const urlEntries = ALL_ROUTE_IDS.map((route) => {
    const loc = routeIdToCanonicalUrl(route, SITE_ORIGIN);
    const priority = route === 'home' ? '1.0' : route === 'privacy' ? '0.6' : '0.8';
    return [
      '  <url>',
      `    <loc>${escapeHtml(loc)}</loc>`,
      `    <lastmod>${today}</lastmod>`,
      `    <priority>${priority}</priority>`,
      '  </url>',
    ].join('\n');
  }).join('\n');

  const sitemapXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urlEntries,
    '</urlset>',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(distDir, 'sitemap.xml'), sitemapXml, 'utf8');

  const robotsTxt = [
    'User-agent: *',
    'Allow: /',
    '',
    `Sitemap: ${SITE_ORIGIN}/sitemap.xml`,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(distDir, 'robots.txt'), robotsTxt, 'utf8');

  refreshOfflineManifestAndSw();

  console.log(
    `SEO 靜態預渲染完成：已產出 ${ALL_ROUTE_IDS.length} 頁獨立 HTML、sitemap.xml 與 robots.txt（網域：${SITE_ORIGIN}）`,
  );
}

main();
