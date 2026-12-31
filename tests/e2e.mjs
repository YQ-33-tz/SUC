import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

// 可选的真实浏览器冒烟测试：验证“双击预览”产物在桌面与手机宽度下的关键页面，
// 以及本地 /admin 的 Sveltia 壳是否能加载。不会写入 GitHub，不需要访问令牌。
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.E2E_PORT || 4183);
const BASE = `http://127.0.0.1:${PORT}`;

function findBrowser() {
  if (process.env.E2E_BROWSER_PATH) return process.env.E2E_BROWSER_PATH;
  const candidates = [];
  if (process.platform === 'win32') {
    const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
    for (const root of roots) {
      candidates.push(path.join(root, 'Microsoft/Edge/Application/msedge.exe'));
      candidates.push(path.join(root, 'Google/Chrome/Application/chrome.exe'));
      candidates.push(path.join(root, 'Chromium/Application/chrome.exe'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    candidates.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
    candidates.push('/Applications/Chromium.app/Contents/MacOS/Chromium');
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge');
  }
  return candidates.find((candidate) => existsSync(candidate));
}

const executablePath = findBrowser();
if (!executablePath || !existsSync(executablePath)) {
  console.warn('未找到 Edge / Chrome / Chromium，跳过 E2E。可设置 E2E_BROWSER_PATH 指定浏览器可执行文件。');
  process.exit(0);
}
if (!existsSync(path.join(DIST, 'index.html'))) {
  throw new Error('未找到 dist/index.html。请先运行 pnpm build。');
}

const server = spawn(process.execPath, ['scripts/serve.mjs', '--port', String(PORT)], {
  cwd: ROOT,
  stdio: 'ignore',
});
let browser;

async function waitForServer() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`${BASE}/`);
      if (response.ok) return;
    } catch {
      // The transient local server may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('E2E 本地预览服务器启动超时');
}

async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    viewport: window.innerWidth,
    page: document.documentElement.scrollWidth,
  }));
  assert.ok(metrics.page <= metrics.viewport + 1, `${label} 出现横向溢出：${JSON.stringify(metrics)}`);
}

async function smokeDesktop(context) {
  const page = await context.newPage();
  const home = await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  assert.equal(home.status(), 200);
  assert.match(await page.title(), /SUC/);
  const homepage = await page.locator('body').innerText();
  assert.ok(homepage.includes('收存不该被遗忘的记录。'));
  assert.ok(homepage.includes('SUC'));
  assert.ok(homepage.includes('Secure（控制），Utilize（利用），Crush（镇压）'));
  assert.ok(homepage.includes('档案条目'));
  assert.ok(!/GitHub 登录|登录后查看|sign in with/i.test(homepage), '访客首页不应出现登录提示');

  const config = JSON.parse(await readFile(path.join(ROOT, 'site.config.json'), 'utf8'));
  const files = (await readdir(path.join(ROOT, 'content'))).filter((name) => name.endsWith('.md'));
  const index = await page.goto(`${BASE}/archives/`, { waitUntil: 'networkidle' });
  assert.equal(index.status(), 200);
  assert.ok(await page.locator('#archive-search').isVisible());
  const listing = await page.locator('body').innerText();
  for (const file of files) {
    const code = (await readFile(path.join(ROOT, 'content', file), 'utf8')).match(/^code:\s*["']?([^\n"']+)/m)?.[1];
    assert.ok(code && listing.includes(code), `档案索引缺少 ${file} 的编号`);
  }
  assert.ok(files.includes('suc-adm-001.md'), '缺少由 /admin 创建的验收档案');

  const article = await page.goto(`${BASE}/archives/goc-1079-5-jiangye.html`, { waitUntil: 'networkidle' });
  assert.equal(article.status(), 200);
  const body = await page.locator('body').innerText();
  assert.ok(body.includes('湛蓝告死者 · 江夜'));
  assert.ok(body.includes('职权体系'));
  assert.ok(body.includes('S 级权限'));
  const image = page.locator('main img, .article-hero img, .archive-hero img').first();
  if (await image.count()) {
    await image.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => [...document.images].some((el) => el.complete && el.naturalWidth > 0));
  }
  const articleTitle = await page.title();
  assert.ok(articleTitle.includes('湛蓝告死者') && articleTitle.includes(config.name), `档案页标题异常：${articleTitle}`);
  const about = await page.goto(`${BASE}/about.html`, { waitUntil: 'networkidle' });
  assert.equal(about.status(), 200);
  assert.ok((await page.locator('body').innerText()).includes('阅览说明'));
  await page.close();
}

async function smokeMobile(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  for (const [route, label] of [
    ['/', '移动端首页'],
    ['/archives/', '移动端档案索引'],
    ['/archives/goc-1079-5-jiangye.html', '移动端档案页'],
    ['/about.html', '移动端说明页'],
  ]) {
    const response = await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
    assert.equal(response.status(), 200, route);
    await assertNoHorizontalOverflow(page, label);
  }
  await context.close();
}

async function smokeAdmin(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' });
  const page = await context.newPage();
  await page.goto(`${BASE}/admin/`, { waitUntil: 'domcontentloaded' });
  await page.locator('.app-shell').waitFor({ timeout: 30000 });
  const tokenLogin = page.getByRole('button', { name: '使用访问令牌登录' });
  await tokenLogin.waitFor({ state: 'visible', timeout: 30000 });
  assert.ok(await tokenLogin.isVisible());
  assert.match(await page.locator('body').innerText(), /Sveltia CMS/);
  await context.close();
}

try {
  await waitForServer();
  browser = await chromium.launch({ executablePath, headless: true });
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' });
  await smokeDesktop(desktop);
  await desktop.close();
  await smokeMobile(browser);
  await smokeAdmin(browser);
  console.log('E2E 通过：访客首页/索引/示例档案/说明页、移动端无横向溢出、/admin Sveltia 壳加载正常。');
} finally {
  if (browser) await browser.close();
  server.kill();
}
