import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as yaml from 'js-yaml';

import {
  ArchiveError,
  loadArchives,
  loadSiteConfig,
  parseArchive,
} from '../scripts/lib/content.mjs';
import { renderMarkdown } from '../scripts/lib/render.mjs';
import { buildCmsConfig, buildSite, DEFAULT_ROOT } from '../scripts/build.mjs';

const PROJECT = DEFAULT_ROOT;
const PUBLIC_DIR = path.join(PROJECT, 'public');

async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

test('site config points at the SUC project with expected metadata', async () => {
  const config = await loadSiteConfig(PROJECT);
  assert.equal(config.repo, 'YQ-33-tz/SUC');
  assert.equal(config.siteUrl, 'https://yq-33-tz.github.io/SUC/');
  assert.equal(config.basePath, '/SUC/');
  assert.ok(config.categories.includes('人物档案'));
  assert.ok(config.statuses.includes('已归档'));
});

test('content directory is the single source of truth for all archive pages', async () => {
  const config = await loadSiteConfig(PROJECT);
  const archives = await loadArchives(PROJECT, config);
  const files = (await readdir(path.join(PROJECT, 'content'))).filter((name) => name.endsWith('.md'));

  assert.equal(archives.length, files.length);
  assert.ok(archives.length >= 12, '示例档案数量应足够撑起一个可浏览的档案库');
  assert.equal(new Set(archives.map((archive) => archive.code)).size, archives.length);
  assert.equal(new Set(archives.map((archive) => archive.slug)).size, archives.length);
  assert.equal(archives[0].slug, 'suc-001-huapi');
  assert.ok(!archives.some((archive) => archive.code === 'SUC-000'), '不应保留 SUC-000 总览档案');
  assert.equal(archives.filter((archive) => archive.category === '项目档案').length, 8);
  for (const slug of [
    'suc-001-huapi',
    'suc-002-xiaocui',
    'suc-003-baiqiulian',
    'suc-004-lishi',
    'suc-005-shanxiao',
    'suc-006-yechaguo',
    'suc-007-shibian',
    'suc-008-yigui',
  ]) {
    assert.ok(archives.some((archive) => archive.slug === slug), `缺少聊斋项目档案 ${slug}`);
  }

  const jiangye = archives.find((archive) => archive.code === 'GOC-1079-5');
  assert.ok(jiangye);
  assert.equal(jiangye.image, 'uploads/jiangye.webp');
  assert.equal(jiangye.classification, 'S 级权限');
  assert.match(jiangye.body, /## 职权体系/);
  assert.ok(archives.filter((archive) => archive.featured).length >= 6);
});

test('frontmatter validation rejects missing, unknown and unsafe metadata', async () => {
  const config = await loadSiteConfig(PROJECT);
  const base = {
    code: 'TEST-001',
    title: '写入测试',
    category: '站务档案',
    status: '已归档',
  };
  const text = (data, body = '正文') =>
    `---\n${yaml.dump(data, { lineWidth: -1 }).trimEnd()}\n---\n\n${body}\n`;

  const parsed = parseArchive('test-001.md', text(base), config);
  assert.equal(parsed.slug, 'test-001');
  assert.equal(parsed.order, 999);
  assert.equal(parsed.featured, false);

  assert.throws(
    () => parseArchive('test-001.md', text({ ...base, unknown_field: 'x' }), config),
    (error) => error instanceof ArchiveError && /未支持字段 unknown_field/.test(error.message),
  );
  assert.throws(
    () => parseArchive('test-001.md', text({ ...base, category: '不存在的分类' }), config),
    (error) => error instanceof ArchiveError && /不在 site.config.json/.test(error.message),
  );
  assert.throws(
    () => parseArchive('test-001.md', text({ ...base, title: '' }), config),
    (error) => error instanceof ArchiveError && /缺少必填字段 title/.test(error.message),
  );
  assert.throws(
    () => parseArchive('test-001.md', text({ ...base, updated: '2026/12/28' }), config),
    (error) => error instanceof ArchiveError && /YYYY-MM-DD/.test(error.message),
  );
  assert.throws(
    () => parseArchive('Test 001.md', text(base), config),
    (error) => error instanceof ArchiveError && /文件名只能使用/.test(error.message),
  );
  assert.throws(
    () => parseArchive('test-001.md', '# 没有 frontmatter', config),
    (error) => error instanceof ArchiveError && /缺少 YAML frontmatter/.test(error.message),
  );
});

test('Markdown renderer escapes raw HTML, blocks javascript links and wraps tables', () => {
  const html = renderMarkdown(
    [
      '# 标题',
      '',
      '<script>alert("xss")</script>',
      '',
      '[危险链接](javascript:alert(1))',
      '',
      '| 项目 | 内容 |',
      '| --- | --- |',
      '| 编号 | GOC-001 |',
      '',
      '| A | B | C |',
      '| --- | --- | --- |',
      '| 1 | 2 | 3 |',
    ].join('\n'),
  );

  assert.ok(!html.html.includes('<script>alert'));
  assert.ok(html.html.includes('&lt;script&gt;'));
  assert.ok(!html.html.includes('href="javascript:'));
  assert.ok(html.html.includes('table-block table-block--wide'));
  assert.ok(html.html.includes('data-cols="2"'));
  assert.ok(html.html.includes('data-cols="3"'));
  assert.ok(html.html.includes('class="table-hint"'));
  assert.equal(html.headings.length, 1);
  assert.equal(html.headings[0].id, '标题');
});

test('Markdown heading IDs stay unique', () => {
  const { headings } = renderMarkdown('## 同名\n\n## 同名\n\n### 同名\n');
  assert.deepEqual(
    headings.map((heading) => heading.id),
    ['同名', '同名-2', '同名-3'],
  );
});

test('full static build produces linked, image-complete pages and a valid CMS config', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'suc-archive-test-'));
  const outDir = path.join(tmp, 'dist');
  try {
    const config = await loadSiteConfig(PROJECT);
    const archives = await loadArchives(PROJECT, config);
    const report = await buildSite({ rootDir: PROJECT, outDir, quiet: true });

    assert.equal(report.archives, archives.length);
    assert.ok(await exists(path.join(outDir, 'index.html')));
    assert.ok(await exists(path.join(outDir, 'archives', 'index.html')));
    assert.ok(await exists(path.join(outDir, 'about.html')));
    assert.ok(await exists(path.join(outDir, 'admin', 'index.html')));
    assert.ok(await exists(path.join(outDir, 'admin', 'vendor', 'sveltia-cms.js')));
    assert.ok(await exists(path.join(outDir, 'admin', 'config.yml')));
    assert.ok(await exists(path.join(outDir, '.nojekyll')));
    assert.ok(await exists(path.join(outDir, 'uploads', 'jiangye.webp')));
    assert.ok(await exists(path.join(outDir, 'uploads', 'wendigo.webp')));

    const home = await readFile(path.join(outDir, 'index.html'), 'utf8');
    assert.ok(home.includes('SUC'));
    assert.ok(home.includes('class="hero-word" aria-hidden="true">SUC</span>'));
    assert.ok(home.includes('Secure（控制），Utilize（利用），Crush（镇压）'));
    assert.ok(home.includes('为让人民不会生活在恐惧与未知当中，我们控制，我们利用，我们镇压一切危害现实世界的生物，灵体，实体'));
    assert.ok(!home.includes('>SPN<'), '首页不应残留旧字标 SPN');
    assert.ok(home.includes('id="fiction-notice"'), '首页应包含开站虚构声明弹窗');
    assert.ok(home.includes('本网站是给那些诡异爱好者的故事论坛，所有内容皆为虚构，请勿当真！！！'));
    assert.ok(home.includes('data-auth-area'), '页头应包含注册/登录入口');
    assert.ok(home.includes('id="register-dialog"'));
    assert.ok(home.includes('id="register-form"'));
    assert.ok(home.includes('收存不该被遗忘的记录。'));
    assert.ok(home.includes('档案条目'));
    assert.ok(!/sign in with|使用 GitHub 登录|登录后查看|管理员登录/i.test(home));
    for (const archive of archives.filter((item) => item.featured).slice(0, 6)) {
      assert.ok(home.includes(archive.code), `首页应展示 ${archive.code}`);
    }

    const index = await readFile(path.join(outDir, 'archives', 'index.html'), 'utf8');
    assert.ok(index.includes('id="archive-search"'));
    assert.ok(index.includes('data-filter="全部"') === false);
    assert.ok(index.includes('data-filter="all"'));
    for (const archive of archives) {
      assert.ok(index.includes(archive.code), `索引应包含 ${archive.code}`);
      assert.ok(index.includes(archive.title));
      assert.ok(index.includes(archive.status));
      assert.ok(await exists(path.join(outDir, 'archives', `${archive.slug}.html`)));
    }

    const article = await readFile(
      path.join(outDir, 'archives', 'goc-1079-5-jiangye.html'),
      'utf8',
    );
    assert.ok(article.includes('第一职权 · 幻影'));
    assert.ok(article.includes('祭我'));
    assert.ok(article.includes('href="../archives/goc-12-7-yeyoushen.html"'));
    assert.ok(article.includes('src="../uploads/jiangye.webp"'));
    assert.ok(article.includes('档案等级'));
    assert.ok(article.includes('S 级权限'));
    assert.ok(article.includes('class="toc"'));
    assert.ok(!article.includes('href="goc-12-7-yeyoushen.md"'));

    const alertPage = await readFile(
      path.join(outDir, 'archives', 'ex-14-4-yangsuihan.html'),
      'utf8',
    );
    assert.ok(alertPage.includes('class="alert-mark"'));
    assert.ok(alertPage.includes('src="../uploads/wendigo.webp"'));

    const css = await readFile(path.join(outDir, 'assets', 'css', 'site.css'), 'utf8');
    assert.ok(!/gradient\s*\(/i.test(css), '视觉规范要求不使用渐变');
    assert.ok(css.includes('#0c0c0c'));
    assert.ok(css.includes('#f4f4f4'));
    assert.ok(css.includes('#c80005'));
    assert.ok(css.includes('@media (max-width: 680px)'));

    // Every relative href/src in visitor-facing HTML must resolve inside dist/.
    const htmlFiles = (await readdir(outDir, { recursive: true }))
      .filter((name) => name.endsWith('.html') && !name.startsWith('admin'))
      .map((name) => path.join(outDir, name));
    for (const file of htmlFiles) {
      const markup = await readFile(file, 'utf8');
      for (const match of markup.matchAll(/(?:href|src)="([^"]+)"/g)) {
        const link = match[1];
        if (
          link.startsWith('#') ||
          /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(link) ||
          link.startsWith('{{')
        ) {
          continue;
        }
        const clean = decodeURIComponent(link.split(/[?#]/, 1)[0]);
        let target = path.resolve(path.dirname(file), clean);
        try {
          if ((await stat(target)).isDirectory()) target = path.join(target, 'index.html');
        } catch {
          // The assertion below reports the missing path.
        }
        assert.ok(
          await exists(target),
          `${path.relative(outDir, file)} → 本地链接不存在：${link}`,
        );
      }
    }

    const adminConfig = yaml.load(
      await readFile(path.join(outDir, 'admin', 'config.yml'), 'utf8'),
    );
    assert.equal(adminConfig.backend.name, 'github');
    assert.equal(adminConfig.backend.repo, config.repo);
    assert.equal(adminConfig.backend.branch, config.branch);
    assert.deepEqual(adminConfig.backend.auth_methods, ['token']);
    assert.equal(adminConfig.backend.base_url, undefined);
    assert.equal(adminConfig.site_url, config.siteUrl);
    assert.equal(adminConfig.media_folder, 'public/uploads');
    assert.equal(adminConfig.public_folder, '/SUC/uploads');
    const collection = adminConfig.collections[0];
    assert.equal(collection.folder, 'content');
    assert.equal(collection.extension, 'md');
    assert.equal(collection.identifier_field, 'code');
    assert.equal(collection.preview_path, 'SUC/archives/{{slug}}.html');
    const fieldNames = collection.fields.map((field) => field.name);
    for (const required of [
      'code',
      'title',
      'category',
      'status',
      'classification',
      'image',
      'body',
    ]) {
      assert.ok(fieldNames.includes(required), `CMS 字段缺少 ${required}`);
    }
    assert.equal(collection.fields.find((field) => field.name === 'body').widget, 'markdown');
    assert.equal(collection.create, true);
    assert.equal(collection.delete, true);

    const sitemap = await readFile(path.join(outDir, 'sitemap.xml'), 'utf8');
    const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
    assert.equal(sitemapUrls.length, archives.length + 3);
    assert.ok(sitemapUrls.every((url) => url.startsWith(config.siteUrl)));
    assert.ok(sitemapUrls.some((url) => url.endsWith('archives/goc-1079-5-jiangye.html')));
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('CMS config switches to OAuth only when a base URL is configured', async () => {
  const config = await loadSiteConfig(PROJECT);
  const oauthConfig = {
    ...config,
    authMethods: ['oauth', 'token'],
    authBaseUrl: 'https://suc-auth.example.workers.dev',
  };
  const parsed = yaml.load(buildCmsConfig(oauthConfig));
  assert.deepEqual(parsed.backend.auth_methods, ['oauth', 'token']);
  assert.equal(parsed.backend.base_url, 'https://suc-auth.example.workers.dev');
});
