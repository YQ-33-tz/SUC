import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuthService, DatabaseError, openDatabase } from './lib/database.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const args = process.argv.slice(2);
const portArg = args.indexOf('--port');
const port = Number(portArg >= 0 ? args[portArg + 1] : process.env.PORT || 4173);

let dbConfig = { driver: 'sqlite', path: 'data/suc.sqlite', sessionDays: 30 };
try {
  const raw = await readFile(path.join(ROOT, 'database.config.json'), 'utf8');
  dbConfig = { ...dbConfig, ...JSON.parse(raw) };
} catch {
  // Fall back to the default SQLite configuration when no config file exists.
}
if (dbConfig.driver !== 'sqlite') {
  console.error(`不支持的数据库驱动：${dbConfig.driver}（当前仅支持 sqlite）`);
  process.exit(1);
}
const dbPath = process.env.SUC_DB_PATH
  ? path.resolve(process.env.SUC_DB_PATH)
  : path.resolve(ROOT, dbConfig.path || 'data/suc.sqlite');
const db = openDatabase(dbPath);
const auth = createAuthService(db, { sessionDays: dbConfig.sessionDays });
const SESSION_COOKIE = 'suc_session';

const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.yml', 'application/yaml; charset=utf-8'],
  ['.yaml', 'application/yaml; charset=utf-8'],
  ['.xml', 'application/xml; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.woff2', 'font/woff2'],
]);

function send(response, status, message, headers = {}) {
  response.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(message);
}

function sendJson(response, status, payload, headers = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(body);
}

function parseCookies(header = '') {
  const cookies = {};
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      cookies[key] = part.slice(index + 1).trim();
    }
  }
  return cookies;
}

function getSessionToken(request) {
  return parseCookies(request.headers.cookie)[SESSION_COOKIE] || '';
}

function isSecureRequest(request) {
  return Boolean(request.socket.encrypted) || request.headers['x-forwarded-proto'] === 'https';
}

function sessionCookie(request, token, maxAgeSeconds) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (isSecureRequest(request)) parts.push('Secure');
  return parts.join('; ');
}

function clearSessionCookie(request) {
  return sessionCookie(request, '', 0);
}

function readJsonBody(request, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('请求体过大。'), { status: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          reject(Object.assign(new Error('请求体格式错误。'), { status: 400 }));
          return;
        }
        resolve(data);
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON。'), { status: 400 }));
      }
    });
    request.on('error', reject);
  });
}

async function handleApi(request, response, pathname) {
  const method = request.method || 'GET';
  const stats = () => ({ accounts: auth.countUsers() });

  if (pathname === '/api/health' && method === 'GET') {
    sendJson(response, 200, { ok: true, database: dbConfig.driver });
    return;
  }

  if (pathname === '/api/me' && method === 'GET') {
    const user = auth.getUserBySessionToken(getSessionToken(request));
    sendJson(response, 200, { authenticated: Boolean(user), user, stats: stats() });
    return;
  }

  if (pathname === '/api/register' && method === 'POST') {
    const body = await readJsonBody(request);
    const user = auth.register(body);
    const session = auth.createSession(user.username);
    const maxAge = (new Date(session.expiresAt).getTime() - Date.now()) / 1000;
    sendJson(
      response,
      201,
      { user, stats: stats() },
      { 'Set-Cookie': sessionCookie(request, session.token, maxAge) },
    );
    return;
  }

  if (pathname === '/api/login' && method === 'POST') {
    const body = await readJsonBody(request);
    const user = auth.login(body);
    const session = auth.createSession(user.username);
    const maxAge = (new Date(session.expiresAt).getTime() - Date.now()) / 1000;
    sendJson(
      response,
      200,
      { user, stats: stats() },
      { 'Set-Cookie': sessionCookie(request, session.token, maxAge) },
    );
    return;
  }

  if (pathname === '/api/logout' && method === 'POST') {
    const token = getSessionToken(request);
    if (token) auth.deleteSession(token);
    sendJson(
      response,
      200,
      { ok: true, stats: stats() },
      { 'Set-Cookie': clearSessionCookie(request) },
    );
    return;
  }

  if (['/api/health', '/api/me', '/api/register', '/api/login', '/api/logout'].includes(pathname)) {
    sendJson(response, 405, { error: '不支持的请求方法。' }, { Allow: 'GET, POST' });
    return;
  }

  sendJson(response, 404, { error: '接口不存在。' });
}

const server = http.createServer(async (request, response) => {
  let pathname;
  let search = '';
  try {
    const parsed = new URL(request.url || '/', 'http://localhost');
    pathname = decodeURIComponent(parsed.pathname);
    search = parsed.search;
  } catch {
    send(response, 400, 'Bad Request');
    return;
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    try {
      await handleApi(request, response, pathname);
    } catch (error) {
      if (response.headersSent) return;
      if (error instanceof DatabaseError || (error && Number.isInteger(error.status))) {
        sendJson(response, error.status, { error: error.message });
      } else {
        console.error(error);
        sendJson(response, 500, { error: '服务器内部错误。' });
      }
    }
    return;
  }

  if (!['GET', 'HEAD'].includes(request.method || 'GET')) {
    send(response, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
    return;
  }

  let relativePath = pathname.replace(/^\/+/, '');
  if (!relativePath) relativePath = 'index.html';
  let target = path.resolve(DIST, relativePath);

  if (target !== DIST && !target.startsWith(`${DIST}${path.sep}`)) {
    send(response, 403, 'Forbidden');
    return;
  }

  // Canonicalise directory URLs like /admin -> /admin/ so relative CMS assets load.
  if (relativePath !== 'index.html' && !pathname.endsWith('/')) {
    try {
      const candidate = await stat(target);
      if (candidate.isDirectory()) {
        response.writeHead(302, {
          Location: `${pathname}/${search}`,
          'Cache-Control': 'no-store',
        });
        response.end();
        return;
      }
    } catch {
      // Not a directory; continue to file handling.
    }
  }

  try {
    let info = await stat(target);
    if (info.isDirectory()) {
      target = path.join(target, 'index.html');
      info = await stat(target);
    }
    if (!info.isFile()) throw new Error('not a file');

    response.writeHead(200, {
      'Content-Type': MIME.get(path.extname(target).toLowerCase()) || 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'no-store',
    });
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    createReadStream(target).pipe(response);
  } catch {
    // Mirror GitHub Pages' extensionless .html resolution.
    if (!path.extname(target)) {
      const htmlCandidate = `${target}.html`;
      if (htmlCandidate.startsWith(`${DIST}${path.sep}`)) {
        try {
          const info = await stat(htmlCandidate);
          if (info.isFile()) {
            response.writeHead(200, {
              'Content-Type': MIME.get('.html'),
              'Content-Length': info.size,
              'Cache-Control': 'no-store',
            });
            if (request.method === 'HEAD') response.end();
            else createReadStream(htmlCandidate).pipe(response);
            return;
          }
        } catch {
          // Fall through to 404.
        }
      }
    }
    send(response, 404, 'Not Found');
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`端口 ${port} 已被占用，可使用 pnpm dev --port 4180 指定其他端口。`);
  } else {
    console.error(error.message);
  }
  process.exitCode = 1;
});

server.listen(port, '127.0.0.1', () => {
  console.log(`SUC 本地预览：http://127.0.0.1:${port}/`);
  console.log(`管理面板入口（本地预览）：http://127.0.0.1:${port}/admin/`);
  console.log(`数据库：SQLite → ${path.relative(ROOT, dbPath) || dbPath}`);
  console.log('按 Ctrl+C 结束。');
});
