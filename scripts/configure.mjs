#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.join(ROOT, 'site.config.json');

function usage() {
  console.log(`用法：
  pnpm configure --repo <owner/repo> [--site-url <https://…/>] [--branch main]
                 [--auth token|oauth,token] [--auth-base-url <https://…>]

示例：
  pnpm configure --repo YQ-33-tz/SUC
  pnpm configure --repo YQ-33-tz/SUC --auth oauth,token --auth-base-url https://suc-auth.example.workers.dev

不传 --site-url 时，会按 GitHub Pages 的默认地址推导：
  owner/repo        → https://owner.github.io/repo/
  owner/owner.github.io → https://owner.github.io/`);
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      usage();
      process.exit(0);
    }
    if (!arg.startsWith('--')) throw new Error(`无法识别的参数：${arg}`);
    const key = arg.slice(2);
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) throw new Error(`参数 ${arg} 缺少值`);
    options[key] = value;
    i += 1;
  }
  return options;
}

function defaultSiteUrl(repo) {
  const [owner, name] = repo.split('/');
  if (name.toLowerCase() === `${owner.toLowerCase()}.github.io`) {
    return `https://${owner.toLowerCase()}.github.io/`;
  }
  return `https://${owner.toLowerCase()}.github.io/${name}/`;
}

let config;
try {
  const options = parseArgs(process.argv.slice(2));
  const raw = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));

  if (options.repo !== undefined) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(options.repo)) {
      throw new Error('--repo 必须为 owner/repo 形式');
    }
    raw.repo = options.repo;
  }

  if (options['site-url'] !== undefined) {
    const parsed = new URL(options['site-url']);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('--site-url 必须使用 http(s)');
    }
    raw.siteUrl = parsed.href.endsWith('/') ? parsed.href : `${parsed.href}/`;
  } else if (options.repo !== undefined) {
    raw.siteUrl = defaultSiteUrl(options.repo);
  }

  if (options.branch !== undefined) raw.branch = options.branch;

  if (options.auth !== undefined) {
    const methods = options.auth.split(',').map((item) => item.trim()).filter(Boolean);
    if (methods.length === 0 || methods.some((item) => !['token', 'oauth'].includes(item))) {
      throw new Error('--auth 只接受 token、oauth 或 oauth,token');
    }
    raw.authMethods = [...new Set(methods)];
  }

  if (options['auth-base-url'] !== undefined) raw.authBaseUrl = options['auth-base-url'];
  if (raw.authMethods.includes('oauth') && !raw.authBaseUrl) {
    throw new Error('启用 oauth 时必须提供 --auth-base-url（Sveltia CMS Authenticator 的地址）');
  }
  if (!raw.authMethods.includes('oauth')) raw.authBaseUrl = '';

  // Validate before writing so a typo cannot leave a broken config behind.
  const siteUrl = new URL(raw.siteUrl);
  if (!/^[\w.-]+\/[\w.-]+$/.test(raw.repo)) throw new Error('site.config.json 的 repo 无效');
  if (!siteUrl.pathname.endsWith('/')) siteUrl.pathname += '/';
  raw.siteUrl = siteUrl.href;

  config = raw;
} catch (error) {
  console.error(`配置失败：${error.message}`);
  usage();
  process.exit(1);
}

await writeFile(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
console.log('已更新 site.config.json：');
console.log(`  repo     : ${config.repo}`);
console.log(`  siteUrl  : ${config.siteUrl}`);
console.log(`  branch   : ${config.branch}`);
console.log(`  auth     : ${config.authMethods.join(', ')}`);
if (config.authBaseUrl) console.log(`  authBase : ${config.authBaseUrl}`);
console.log('\n下一步：pnpm build');
