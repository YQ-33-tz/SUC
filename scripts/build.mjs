import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';
import * as yaml from 'js-yaml';
import {
  loadArchives,
  loadSiteConfig,
  resolveAsset,
  resolveAssetSync,
} from './lib/content.mjs';
import { renderMarkdown } from './lib/render.mjs';
import {
  aboutPage,
  archiveIndexPage,
  archivePage,
  escapeHtml,
  homePage,
  layout,
  notFoundPage,
} from './templates.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '..');

function assertSafeOutDir(rootDir, outDir) {
  const root = path.resolve(rootDir);
  const out = path.resolve(outDir);
  const tempRoot = path.resolve(os.tmpdir());
  const forbidden = new Set([path.parse(out).root, root, path.dirname(root), tempRoot]);
  const isProjectChild = out.startsWith(`${root}${path.sep}`);
  const isTempChild = out.startsWith(`${tempRoot}${path.sep}`);
  if (forbidden.has(out) || (!isProjectChild && !isTempChild)) {
    throw new Error(`拒绝清理不安全的输出目录：${out}（请使用项目内的 dist/ 或系统临时目录的子目录）`);
  }
  if (path.basename(out) === 'public' || path.basename(out) === 'content') {
    throw new Error('拒绝把 public/ 或 content/ 作为构建输出目录');
  }
}

/**
 * Build Sveltia CMS config from site.config.json. This is intentionally kept
 * out of source folders so repo/url/path settings cannot drift from the site.
 */
export function buildCmsConfig(config) {
  const publicFolder = `${config.basePath}uploads`.replace(/\/{2,}/g, '/');
  const previewPrefix = config.basePath.replace(/^\/+|\/+$/g, '');
  const backend = {
    name: 'github',
    repo: config.repo,
    branch: config.branch,
    auth_methods: config.authMethods,
  };
  if (config.authMethods.includes('oauth')) {
    backend.base_url = config.authBaseUrl;
  }

  const cms = {
    backend,
    site_url: config.siteUrl,
    media_folder: 'public/uploads',
    public_folder: publicFolder,
    collections: [
      {
        name: 'archives',
        label: '档案',
        label_singular: '档案',
        icon: 'description',
        folder: 'content',
        extension: 'md',
        format: 'frontmatter',
        create: true,
        delete: true,
        identifier_field: 'code',
        summary: '{{fields.code}} · {{fields.title}}',
        sortable_fields: ['order', 'code', 'title', 'category', 'status', 'updated'],
        preview_path: `${previewPrefix ? `${previewPrefix}/` : ''}archives/{{slug}}.html`,
        fields: [
          {
            name: 'code',
            label: '编号',
            widget: 'string',
            hint: '唯一编号，例如 GOC-1079-5。只用英文字母、数字、点、下划线和连字符，并会用作文件名。',
          },
          { name: 'title', label: '标题', widget: 'string' },
          {
            name: 'category',
            label: '分类',
            widget: 'select',
            options: config.categories,
          },
          {
            name: 'status',
            label: '状态',
            widget: 'select',
            options: config.statuses,
          },
          {
            name: 'classification',
            label: '档案等级（可选）',
            widget: 'string',
            required: false,
            hint: '例如 S 级。留空时，档案页不显示该元数据。',
          },
          {
            name: 'summary',
            label: '摘要（可选）',
            widget: 'text',
            required: false,
            hint: '显示在首页、档案索引与档案页标题下方，建议 1–2 句。',
          },
          {
            name: 'alert',
            label: '异常警示（可选）',
            widget: 'string',
            required: false,
            hint: '仅在确有危险或异常警示时填写，档案页会以警示红显示；留空不显示。',
          },
          {
            name: 'image',
            label: '配图（可选）',
            widget: 'image',
            required: false,
            hint: '上传后保存到 public/uploads/，并自动写入 frontmatter。',
          },
          {
            name: 'image_alt',
            label: '配图说明（可选）',
            widget: 'string',
            required: false,
            hint: '用于图片替代文本与图注。',
          },
          {
            name: 'source',
            label: '来源备注（可选）',
            widget: 'string',
            required: false,
            hint: '说明本页据哪份工作区文档或哪些版本整理。',
          },
          {
            name: 'updated',
            label: '修订日期（可选）',
            widget: 'string',
            required: false,
            pattern: ['^\\d{4}-\\d{2}-\\d{2}$', '请使用 YYYY-MM-DD 格式，例如 2026-12-28'],
            hint: '格式：YYYY-MM-DD。',
          },
          {
            name: 'order',
            label: '排序值',
            widget: 'number',
            value_type: 'int',
            default: 100,
            required: false,
            hint: '数值越小越靠前；相同值按编号排序。',
          },
          {
            name: 'featured',
            label: '在首页展示',
            widget: 'boolean',
            default: false,
            required: false,
            hint: '首页最多显示前六条勾选的档案。',
          },
          {
            name: 'body',
            label: '正文（Markdown）',
            widget: 'markdown',
          },
        ],
      },
    ],
  };

  return [
    '# 此文件由 scripts/build.mjs 根据 site.config.json 自动生成，请勿直接修改 dist/ 中的副本。',
    '# yaml-language-server: $schema=https://unpkg.com/@sveltia/cms/schema/sveltia-cms.json',
    yaml.dump(cms, { lineWidth: -1, noRefs: true, quotingType: "'", forceQuotes: false }).trimEnd(),
    '',
  ].join('\n');
}

function xmlEscape(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function archiveSearchRewriter(config) {
  return (href) => {
    if (!href || href.startsWith('#') || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) {
      return href;
    }
    let target = href;
    let suffix = '';
    const hashIndex = target.indexOf('#');
    if (hashIndex >= 0) {
      suffix = target.slice(hashIndex) + suffix;
      target = target.slice(0, hashIndex);
    }
    const queryIndex = target.indexOf('?');
    if (queryIndex >= 0) {
      suffix = target.slice(queryIndex) + suffix;
      target = target.slice(0, queryIndex);
    }
    if (target.startsWith(config.siteUrl)) {
      target = target.slice(config.siteUrl.length);
    } else if (target.startsWith(config.basePath)) {
      target = target.slice(config.basePath.length);
    } else {
      target = target.replace(/^\/+/, '');
    }
    target = target.replace(/^\.\//, '');
    if (target.endsWith('.md')) {
      target = `archives/${target.split('/').pop().replace(/\.md$/i, '.html')}`;
    }
    if (!target.startsWith('../')) target = `../${target}`;
    return target + suffix;
  };
}

function formattedFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/**
 * Full static build. Returns a small report used by CLI and tests.
 */
export async function buildSite({ rootDir = DEFAULT_ROOT, outDir, quiet = false } = {}) {
  const root = path.resolve(rootDir);
  const destination = path.resolve(outDir ?? path.join(root, 'dist'));
  assertSafeOutDir(root, destination);

  const config = await loadSiteConfig(root);
  const archives = await loadArchives(root, config);
  if (archives.length === 0) {
    throw new Error('content/ 中没有找到任何 .md 档案');
  }

  const publicDir = path.join(root, 'public');
  const contentDir = path.join(root, 'content');
  const destinationArchives = path.join(destination, 'archives');

  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });
  await cp(publicDir, destination, { recursive: true });
  await mkdir(destinationArchives, { recursive: true });

  // Generate pages from the same ordered collection used by navigation.
  for (let index = 0; index < archives.length; index += 1) {
    const archive = archives[index];
    const imageAsset = await resolveAsset(publicDir, archive.image, config);
    const imageUrl = imageAsset
      ? imageAsset.external
        ? imageAsset.original
        : `../${imageAsset.sitePath}`
      : '';

    const rewriteImage = (source) => {
      const asset = resolveAssetSync(publicDir, source, config);
      if (!asset) return source;
      return asset.external ? asset.original : `../${asset.sitePath}`;
    };

    const { html, headings } = renderMarkdown(archive.body, {
      rewriteImage,
      rewriteLink: archiveSearchRewriter(config),
    });

    const page = archivePage({
      config,
      archive,
      html,
      headings,
      imageUrl,
      prev: archives[index - 1] ?? null,
      next: archives[index + 1] ?? null,
    });
    await writeFile(path.join(destinationArchives, `${archive.slug}.html`), page, 'utf8');
  }

  await writeFile(
    path.join(destination, 'index.html'),
    homePage({ config, archives }),
    'utf8',
  );
  await writeFile(
    path.join(destinationArchives, 'index.html'),
    archiveIndexPage({ config, archives }),
    'utf8',
  );
  await writeFile(path.join(destination, 'about.html'), aboutPage({ config }), 'utf8');
  await writeFile(path.join(destination, '404.html'), notFoundPage({ config }), 'utf8');
  await writeFile(
    path.join(destination, 'admin', 'config.yml'),
    buildCmsConfig(config),
    'utf8',
  );

  // sitemap.xml
  const latestUpdated =
    archives
      .map((archive) => archive.updated)
      .filter(Boolean)
      .sort()
      .at(-1) || new Date().toISOString().slice(0, 10);
  const indexablePaths = [
    'index.html',
    'archives/index.html',
    ...archives.map((archive) => `archives/${archive.slug}.html`),
    'about.html',
  ];
  const sitemapEntries = indexablePaths
    .map((item) => {
      const archived = archives.find((archive) => item === `archives/${archive.slug}.html`);
      const loc = new URL(item, config.siteUrl).href;
      const lastmod = archived?.updated || latestUpdated;
      return `  <url><loc>${xmlEscape(loc)}</loc><lastmod>${lastmod}</lastmod></url>`;
    })
    .join('\n');
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapEntries}\n</urlset>\n`;
  await writeFile(path.join(destination, 'sitemap.xml'), sitemap, 'utf8');
  await writeFile(
    path.join(destination, 'robots.txt'),
    ['User-agent: *', 'Allow: /', 'Disallow: /admin/', '', `Sitemap: ${new URL('sitemap.xml', config.siteUrl).href}`, ''].join('\n'),
    'utf8',
  );

  // A few machine-readable diagnostics; these are not used by any visitor page.
  const report = {
    generatedAt: new Date().toISOString(),
    outDir: destination,
    archives: archives.length,
    categories: new Set(archives.map((archive) => archive.category)).size,
    pages: indexablePaths.length + 2,
    basePath: config.basePath,
    records: archives.map((archive) => ({
      code: archive.code,
      title: archive.title,
      category: archive.category,
      status: archive.status,
      file: `archives/${archive.slug}.html`,
      image: archive.image || null,
    })),
  };

  if (!quiet) {
    console.log(`SUC 静态站点构建完成：${archives.length} 条档案 → ${path.relative(root, destination) || '.'}`);
    console.log(`  base path : ${config.basePath}`);
    console.log(`  CMS       : /admin/ · ${config.authMethods.join(', ')} · ${config.repo}@${config.branch}`);
    console.log(`  sitemap   : ${indexablePaths.length} 个可索引 URL`);
    const vendorPath = path.join(root, 'public', 'admin', 'vendor', 'sveltia-cms.js');
    try {
      const vendor = await readFile(vendorPath);
      console.log(`  CMS vendor: Sveltia CMS bundle ${formattedFileSize(vendor.byteLength)}`);
    } catch {
      console.warn('  CMS vendor: 尚未放入 public/admin/vendor/sveltia-cms.js');
    }
  }

  return report;
}

function parseCliArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--out' && argv[index + 1]) {
      options.outDir = argv[index + 1];
      index += 1;
    } else if (argv[index] === '--quiet') {
      options.quiet = true;
    }
  }
  return options;
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  try {
    await buildSite(parseCliArgs(process.argv.slice(2)));
  } catch (error) {
    console.error(`\n构建失败：${error.message}`);
    process.exitCode = 1;
  }
}
