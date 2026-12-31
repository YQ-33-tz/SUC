import { existsSync, statSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import * as yaml from 'js-yaml';

const FRONTMATTER = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)([\s\S]*)$/;
const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_FIELDS = new Set([
  'code',
  'title',
  'category',
  'status',
  'classification',
  'summary',
  'image',
  'image_alt',
  'alert',
  'source',
  'updated',
  'order',
  'featured',
]);

export class ArchiveError extends Error {
  constructor(file, message) {
    super(`${file}: ${message}`);
    this.name = 'ArchiveError';
    this.file = file;
  }
}

/**
 * Load and validate site.config.json. No secrets belong in this file.
 */
export async function loadSiteConfig(rootDir) {
  const configPath = path.join(rootDir, 'site.config.json');
  const raw = await readFile(configPath, 'utf8');
  let config;

  try {
    config = JSON.parse(raw);
  } catch (error) {
    throw new Error(`site.config.json 不是合法 JSON：${error.message}`);
  }

  const requiredStrings = ['name', 'wordmark', 'tagline', 'description', 'siteUrl', 'repo', 'branch'];
  for (const key of requiredStrings) {
    if (typeof config[key] !== 'string' || !config[key].trim()) {
      throw new Error(`site.config.json 缺少字符串字段 ${key}`);
    }
  }

  if (!/^[\w.-]+\/[\w.-]+$/.test(config.repo)) {
    throw new Error('site.config.json 的 repo 必须为 owner/repo 形式');
  }

  let siteUrl;
  try {
    siteUrl = new URL(config.siteUrl);
  } catch {
    throw new Error('site.config.json 的 siteUrl 不是合法 URL');
  }

  if (!['http:', 'https:'].includes(siteUrl.protocol)) {
    throw new Error('site.config.json 的 siteUrl 必须使用 http(s)');
  }

  if (!Array.isArray(config.categories) || config.categories.length === 0) {
    throw new Error('site.config.json 的 categories 必须是非空数组');
  }
  if (!Array.isArray(config.statuses) || config.statuses.length === 0) {
    throw new Error('site.config.json 的 statuses 必须是非空数组');
  }
  if (new Set(config.categories).size !== config.categories.length) {
    throw new Error('site.config.json 的 categories 不能重复');
  }
  if (new Set(config.statuses).size !== config.statuses.length) {
    throw new Error('site.config.json 的 statuses 不能重复');
  }

  const authMethods = config.authMethods ?? ['token'];
  if (
    !Array.isArray(authMethods) ||
    authMethods.length === 0 ||
    authMethods.some((method) => !['token', 'oauth'].includes(method))
  ) {
    throw new Error('site.config.json 的 authMethods 只能包含 token / oauth');
  }
  if (authMethods.includes('oauth') && !config.authBaseUrl) {
    throw new Error('启用 oauth 登录前，请在 site.config.json 填写 authBaseUrl');
  }

  const basePath = siteUrl.pathname.endsWith('/') ? siteUrl.pathname : `${siteUrl.pathname}/`;

  return {
    ...config,
    authMethods,
    siteUrl: siteUrl.href.endsWith('/') ? siteUrl.href : `${siteUrl.href}/`,
    basePath,
    basePathNoLeading: basePath.replace(/^\/+/, ''),
    siteOrigin: siteUrl.origin,
  };
}

function optionalString(data, key, file, fallback = '') {
  const value = data[key];
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string') {
    throw new ArchiveError(file, `字段 ${key} 必须是字符串`);
  }
  return value.trim();
}

function validateDate(value, file) {
  if (!value) return '';
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
    throw new ArchiveError(file, '字段 updated 必须是 YYYY-MM-DD 格式的字符串（请加引号）');
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new ArchiveError(file, `字段 updated 不是有效日期：${value}`);
  }
  return value;
}

/**
 * Parse one Markdown file with YAML frontmatter and validate its metadata.
 */
export function parseArchive(filePath, raw, config) {
  const file = path.basename(filePath);
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const match = normalized.match(FRONTMATTER);

  if (!match) {
    throw new ArchiveError(file, '缺少 YAML frontmatter（文件必须以 --- 开头，并有结束 ---）');
  }

  let data;
  try {
    data = yaml.load(match[1], { schema: yaml.JSON_SCHEMA });
  } catch (error) {
    throw new ArchiveError(file, `frontmatter YAML 解析失败：${error.message}`);
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ArchiveError(file, 'frontmatter 必须是键值映射');
  }

  for (const key of Object.keys(data)) {
    if (!ALLOWED_FIELDS.has(key)) {
      throw new ArchiveError(file, `frontmatter 含未支持字段 ${key}`);
    }
  }

  for (const key of ['code', 'title', 'category', 'status']) {
    if (typeof data[key] !== 'string' || !data[key].trim()) {
      throw new ArchiveError(file, `缺少必填字段 ${key}`);
    }
    data[key] = data[key].trim();
  }

  if (!CODE_PATTERN.test(data.code)) {
    throw new ArchiveError(file, 'code 只能由英文字母、数字、点、下划线和连字符组成');
  }
  if (!config.categories.includes(data.category)) {
    throw new ArchiveError(
      file,
      `category “${data.category}” 不在 site.config.json 的 categories 中`,
    );
  }
  if (!config.statuses.includes(data.status)) {
    throw new ArchiveError(
      file,
      `status “${data.status}” 不在 site.config.json 的 statuses 中`,
    );
  }

  const slug = file.replace(/\.md$/i, '');
  if (!SLUG_PATTERN.test(slug)) {
    throw new ArchiveError(file, '文件名只能使用小写英文字母、数字与连字符，例如 goc-1079-5-jiangye.md');
  }

  let order = 999;
  if (data.order !== undefined && data.order !== null && data.order !== '') {
    if (typeof data.order !== 'number' || !Number.isFinite(data.order)) {
      throw new ArchiveError(file, '字段 order 必须是数字，例如 10');
    }
    order = data.order;
  }

  let featured = false;
  if (data.featured !== undefined && data.featured !== null) {
    if (typeof data.featured !== 'boolean') {
      throw new ArchiveError(file, '字段 featured 必须是 true 或 false');
    }
    featured = data.featured;
  }

  return {
    slug,
    file,
    sourcePath: `content/${file}`,
    code: data.code,
    title: data.title,
    category: data.category,
    status: data.status,
    classification: optionalString(data, 'classification', file),
    summary: optionalString(data, 'summary', file),
    image: optionalString(data, 'image', file),
    imageAlt: optionalString(data, 'image_alt', file),
    alert: optionalString(data, 'alert', file),
    source: optionalString(data, 'source', file),
    updated: validateDate(data.updated, file),
    order,
    featured,
    body: match[2].trim(),
  };
}

/**
 * Load every .md file directly under content/. Validate cross-file invariants.
 */
export async function loadArchives(rootDir, config) {
  const contentDir = path.join(rootDir, 'content');
  const entries = await readdir(contentDir, { withFileTypes: true });
  const markdownFiles = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'));

  const archives = [];
  for (const name of markdownFiles) {
    const filePath = path.join(contentDir, name);
    const raw = await readFile(filePath, 'utf8');
    archives.push(parseArchive(filePath, raw, config));
  }

  const codes = new Map();
  const slugs = new Set();
  for (const archive of archives) {
    const codeKey = archive.code.toLocaleLowerCase('en');
    if (codes.has(codeKey)) {
      throw new ArchiveError(
        archive.file,
        `编号 ${archive.code} 与 ${codes.get(codeKey)} 重复`,
      );
    }
    codes.set(codeKey, archive.file);
    if (slugs.has(archive.slug)) {
      throw new ArchiveError(archive.file, `文件名 ${archive.slug}.md 重复`);
    }
    slugs.add(archive.slug);
  }

  archives.sort(
    (a, b) => a.order - b.order || a.code.localeCompare(b.code, 'en', { numeric: true }),
  );
  return archives;
}

/**
 * Convert a frontmatter image value or Markdown image src into a deployable
 * site-root-relative path. CMS values may include the Pages base path.
 */
export async function resolveAsset(publicDir, value, config) {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  if (/^(https?:\/\/|data:image\/)/i.test(raw)) {
    return { external: true, sitePath: null, original: raw };
  }

  let candidate = raw.replaceAll('\\', '/').split(/[?#]/, 1)[0];
  if (candidate.startsWith(config.basePath)) {
    candidate = candidate.slice(config.basePath.length);
  }
  candidate = candidate.replace(/^\.?\//, '');
  const resolved = path.resolve(publicDir, candidate);
  const publicRoot = `${path.resolve(publicDir)}${path.sep}`;

  if (!resolved.startsWith(publicRoot)) {
    throw new Error(`资源路径越出 public/：${raw}`);
  }

  try {
    const info = await stat(resolved);
    if (!info.isFile()) throw new Error('not a file');
  } catch {
    throw new Error(`找不到资源 public/${candidate}（引用值：${raw}）`);
  }

  return {
    external: false,
    sitePath: candidate.split(path.sep).join('/'),
    original: raw,
  };
}

/**
 * Synchronous twin used inside Markdown-it's synchronous renderer.
 */
export function resolveAssetSync(publicDir, value, config) {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  if (/^(https?:\/\/|data:image\/)/i.test(raw)) {
    return { external: true, sitePath: null, original: raw };
  }

  let candidate = raw.replaceAll('\\', '/').split(/[?#]/, 1)[0];
  if (candidate.startsWith(config.basePath)) {
    candidate = candidate.slice(config.basePath.length);
  }
  candidate = candidate.replace(/^\.?\//, '');
  const resolved = path.resolve(publicDir, candidate);
  const publicRoot = `${path.resolve(publicDir)}${path.sep}`;

  if (!resolved.startsWith(publicRoot)) {
    throw new Error(`资源路径越出 public/：${raw}`);
  }
  if (!existsSync(resolved) || !statSync(resolved).isFile()) {
    throw new Error(`找不到资源 public/${candidate}（引用值：${raw}）`);
  }

  return {
    external: false,
    sitePath: candidate.split(path.sep).join('/'),
    original: raw,
  };
}

export function normalizeImageValue(value, config) {
  if (!value) return '';
  const raw = String(value).trim();
  if (/^(https?:\/\/|data:image\/)/i.test(raw)) return raw;
  let candidate = raw.replaceAll('\\', '/');
  if (candidate.startsWith(config.basePath)) {
    candidate = candidate.slice(config.basePath.length);
  }
  return candidate.replace(/^\/+/, '');
}
