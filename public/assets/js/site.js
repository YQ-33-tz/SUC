(function () {
  'use strict';

  var ACCOUNTS_KEY = 'suc-accounts-v1';
  var SESSION_KEY = 'suc-session-v1';
  var API_BASE = ((document.body && document.body.getAttribute('data-api-base')) || 'api').replace(/\/$/, '');
  var authState = { mode: 'local', user: null, accountCount: 0 };

  function readAccounts() {
    try {
      var raw = window.localStorage.getItem(ACCOUNTS_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(function (account) {
        return account && typeof account.username === 'string' && account.username;
      });
    } catch (error) {
      return [];
    }
  }

  function writeAccounts(accounts) {
    try {
      window.localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
      return true;
    } catch (error) {
      return false;
    }
  }

  function readSession() {
    try {
      return window.localStorage.getItem(SESSION_KEY) || '';
    } catch (error) {
      return '';
    }
  }

  function writeSession(username) {
    try {
      if (username) window.localStorage.setItem(SESSION_KEY, username);
      else window.localStorage.removeItem(SESSION_KEY);
    } catch (error) {
      // Ignore unavailable storage; the UI still works for the current page.
    }
  }

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function toHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i += 1) {
      out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    }
    return out;
  }

  function makeSalt() {
    var bytes = new Uint8Array(16);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(bytes);
    } else {
      for (var i = 0; i < bytes.length; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    return toHex(bytes);
  }

  function fallbackHash(text) {
    var h1 = 0x811c9dc5;
    var h2 = 0x9e3779b9;
    for (var i = 0; i < text.length; i += 1) {
      var code = text.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 16777619);
      h2 ^= code + i;
      h2 = Math.imul(h2, 2246822519);
    }
    return (h1 >>> 0).toString(16) + (h2 >>> 0).toString(16) + text.length.toString(16);
  }

  function hashPassword(password, salt) {
    var input = salt + ':' + password;
    if (window.crypto && window.crypto.subtle && typeof window.TextEncoder === 'function') {
      return window.crypto.subtle
        .digest('SHA-256', new window.TextEncoder().encode(input))
        .then(function (buffer) {
          return toHex(new Uint8Array(buffer));
        })
        .catch(function () {
          return fallbackHash(input);
        });
    }
    return Promise.resolve(fallbackHash(input));
  }

  function apiRequest(endpoint, options) {
    var opts = options || {};
    var init = {
      method: opts.method || 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    };
    if (opts.body) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    return window
      .fetch(API_BASE + '/' + endpoint, init)
      .then(function (response) {
        return response
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            if (!response.ok) {
              var error = new Error((data && data.error) || '请求失败，请稍后再试。');
              error.isApiError = true;
              throw error;
            }
            return data;
          });
      })
      .catch(function (error) {
        if (error && error.isApiError) throw error;
        throw new Error('无法连接数据库服务，请稍后再试。');
      });
  }

  function detectDatabase() {
    if (typeof window.fetch !== 'function') {
      loadLocalAuth();
      return;
    }
    window
      .fetch(API_BASE + '/me', {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      })
      .then(function (response) {
        if (!response.ok) throw new Error('API unavailable');
        if ((response.headers.get('content-type') || '').indexOf('application/json') === -1) {
          throw new Error('API unavailable');
        }
        return response.json();
      })
      .then(function (data) {
        if (!data || typeof data.authenticated !== 'boolean') throw new Error('API unavailable');
        authState.mode = 'api';
        authState.user = data.user || null;
        authState.accountCount =
          data.stats && typeof data.stats.accounts === 'number' ? data.stats.accounts : 0;
        renderAuth();
      })
      .catch(function () {
        loadLocalAuth();
      });
  }

  var toastTimer = null;
  function showToast(message) {
    var toast = document.getElementById('site-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      toast.hidden = true;
    }, 3200);
  }

  function setError(element, message) {
    if (!element) return;
    if (message) {
      element.textContent = message;
      element.hidden = false;
    } else {
      element.textContent = '';
      element.hidden = true;
    }
  }

  function renderAuth() {
    var area = document.querySelector('[data-auth-area]');
    if (!area) return;
    var username = '';
    if (authState.mode === 'api') {
      username = authState.user && authState.user.username ? authState.user.username : '';
    } else {
      username = readSession();
      if (username) {
        var accounts = readAccounts();
        if (!accounts.some(function (account) {
          return account.username.toLowerCase() === username.toLowerCase();
        })) {
          username = '';
          writeSession('');
        }
      }
    }

    area.textContent = '';
    if (username) {
      var user = document.createElement('span');
      user.className = 'auth-user';
      user.textContent = username;
      user.title = '账户：' + username;
      var logout = document.createElement('button');
      logout.type = 'button';
      logout.className = 'auth-link';
      logout.setAttribute('data-action', 'logout');
      logout.textContent = '退出';
      area.appendChild(user);
      area.appendChild(logout);
    } else {
      var login = document.createElement('button');
      login.type = 'button';
      login.className = 'auth-link';
      login.setAttribute('data-open-dialog', 'login-dialog');
      login.textContent = '登录';
      var register = document.createElement('button');
      register.type = 'button';
      register.className = 'auth-button';
      register.setAttribute('data-open-dialog', 'register-dialog');
      register.textContent = '注册';
      area.appendChild(login);
      area.appendChild(register);
    }

    var count = document.getElementById('account-count');
    if (count) {
      var total = authState.mode === 'api' ? authState.accountCount : readAccounts().length;
      count.textContent = pad2(total);
    }
  }

  function loadLocalAuth() {
    authState.mode = 'local';
    authState.user = null;
    authState.accountCount = readAccounts().length;
    renderAuth();
  }

  function closeDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else dialog.removeAttribute('open');
  }

  function openDialog(dialog) {
    if (!dialog) return;
    var openDialogs = document.querySelectorAll('dialog[open]');
    Array.prototype.forEach.call(openDialogs, function (item) {
      if (item !== dialog) closeDialog(item);
    });
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    var focusTarget = dialog.querySelector('input, button');
    if (focusTarget) {
      try {
        focusTarget.focus();
      } catch (error) {
        // Focus is best-effort only.
      }
    }
  }

  function initDialogs() {
    document.addEventListener('click', function (event) {
      var target = event.target;
      if (!target || typeof target.closest !== 'function') return;

      var opener = target.closest('[data-open-dialog]');
      if (opener) {
        event.preventDefault();
        openDialog(document.getElementById(opener.getAttribute('data-open-dialog')));
        return;
      }

      var closer = target.closest('[data-dialog-close]');
      if (closer) {
        closeDialog(closer.closest('dialog'));
        return;
      }

      var logoutButton = target.closest('[data-action="logout"]');
      if (logoutButton) {
        if (authState.mode === 'api') {
          apiRequest('logout', { method: 'POST' })
            .then(function (data) {
              authState.user = null;
              if (data.stats && typeof data.stats.accounts === 'number') {
                authState.accountCount = data.stats.accounts;
              }
              renderAuth();
              showToast('已退出账户');
            })
            .catch(function (error) {
              showToast(error.message || '退出失败，请稍后再试。');
            });
        } else {
          writeSession('');
          renderAuth();
          showToast('已退出本地账户');
        }
        return;
      }

      var backdropDialog = target.closest('dialog.site-dialog');
      if (backdropDialog && target === backdropDialog) closeDialog(backdropDialog);
    });

    ['register-form', 'login-form'].forEach(function (id) {
      var form = document.getElementById(id);
      if (!form) return;
      form.addEventListener('input', function () {
        setError(form.querySelector('.form-error'), '');
      });
    });
  }

  function validEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  function usernameError(username) {
    if (username.length < 2 || username.length > 24) return '用户名需为 2–24 个字符。';
    if (!/^[A-Za-z0-9_\-\u4e00-\u9fa5]+$/.test(username)) {
      return '用户名只能包含中文、英文字母、数字、下划线和连字符。';
    }
    return '';
  }

  function initRegisterForm() {
    var form = document.getElementById('register-form');
    if (!form) return;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var error = document.getElementById('register-error');
      var submit = form.querySelector('button[type="submit"]');
      var username = form.elements.username.value.trim();
      var email = form.elements.email.value.trim();
      var password = form.elements.password.value;
      var confirm = form.elements.confirm.value;
      var agree = form.elements.agree.checked;

      var message = '';
      if (!username) message = '请输入用户名。';
      else message = usernameError(username);
      if (!message && !validEmail(email)) message = '请输入有效的邮箱地址。';
      if (!message && password.length < 8) message = '密码至少需要 8 位。';
      else if (!message && password.length > 64) message = '密码不能超过 64 位。';
      else if (!message && (!/[A-Za-z]/.test(password) || !/\d/.test(password))) {
        message = '密码需同时包含字母与数字。';
      }
      if (!message && password !== confirm) message = '两次输入的密码不一致。';
      if (!message && !agree) message = '请先勾选并确认「内容皆为虚构」的声明。';
      if (!message && authState.mode === 'local') {
        var lower = username.toLowerCase();
        if (readAccounts().some(function (account) {
          return account.username.toLowerCase() === lower;
        })) {
          message = '该用户名已被本地注册，请换一个。';
        }
      }
      if (message) {
        setError(error, message);
        return;
      }

      setError(error, '');
      if (submit) submit.disabled = true;

      if (authState.mode === 'api') {
        apiRequest('register', {
          method: 'POST',
          body: { username: username, email: email, password: password },
        })
          .then(function (data) {
            authState.user = data.user || { username: username, email: email };
            if (data.stats && typeof data.stats.accounts === 'number') {
              authState.accountCount = data.stats.accounts;
            }
            form.reset();
            if (submit) submit.disabled = false;
            renderAuth();
            closeDialog(document.getElementById('register-dialog'));
            showToast('注册成功，欢迎 ' + username + '。');
          })
          .catch(function (caught) {
            setError(error, caught.message || '注册失败，请稍后再试。');
            if (submit) submit.disabled = false;
          });
        return;
      }

      var salt = makeSalt();
      hashPassword(password, salt).then(function (hash) {
        var accounts = readAccounts();
        if (accounts.some(function (account) {
          return account.username.toLowerCase() === username.toLowerCase();
        })) {
          setError(error, '该用户名已被本地注册，请换一个。');
          if (submit) submit.disabled = false;
          return;
        }
        accounts.push({
          username: username,
          email: email,
          salt: salt,
          hash: hash,
          createdAt: new Date().toISOString(),
        });
        if (!writeAccounts(accounts)) {
          setError(error, '当前浏览器无法保存本地账户（本地存储不可用）。');
          if (submit) submit.disabled = false;
          return;
        }
        writeSession(username);
        authState.mode = 'local';
        authState.user = { username: username, email: email };
        authState.accountCount = accounts.length;
        form.reset();
        if (submit) submit.disabled = false;
        renderAuth();
        closeDialog(document.getElementById('register-dialog'));
        showToast('注册成功，欢迎 ' + username + '。');
      });
    });
  }

  function initLoginForm() {
    var form = document.getElementById('login-form');
    if (!form) return;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var error = document.getElementById('login-error');
      var submit = form.querySelector('button[type="submit"]');
      var username = form.elements.username.value.trim();
      var password = form.elements.password.value;
      if (!username || !password) {
        setError(error, '请输入用户名和密码。');
        return;
      }

      setError(error, '');
      if (submit) submit.disabled = true;

      if (authState.mode === 'api') {
        apiRequest('login', {
          method: 'POST',
          body: { username: username, password: password },
        })
          .then(function (data) {
            authState.user = data.user || { username: username };
            if (data.stats && typeof data.stats.accounts === 'number') {
              authState.accountCount = data.stats.accounts;
            }
            form.reset();
            if (submit) submit.disabled = false;
            renderAuth();
            closeDialog(document.getElementById('login-dialog'));
            showToast('欢迎回来，' + (data.user ? data.user.username : username) + '。');
          })
          .catch(function (caught) {
            setError(error, caught.message || '登录失败，请稍后再试。');
            if (submit) submit.disabled = false;
          });
        return;
      }

      var accounts = readAccounts();
      var lower = username.toLowerCase();
      var account = accounts.filter(function (item) {
        return item.username.toLowerCase() === lower;
      })[0];
      if (!account) {
        setError(error, '用户名或密码不正确。');
        if (submit) submit.disabled = false;
        return;
      }

      hashPassword(password, account.salt).then(function (hash) {
        if (hash !== account.hash) {
          setError(error, '用户名或密码不正确。');
          if (submit) submit.disabled = false;
          return;
        }
        writeSession(account.username);
        authState.mode = 'local';
        authState.user = { username: account.username, email: account.email };
        form.reset();
        if (submit) submit.disabled = false;
        renderAuth();
        closeDialog(document.getElementById('login-dialog'));
        showToast('欢迎回来，' + account.username + '。');
      });
    });
  }

  function initNotice() {
    var notice = document.getElementById('fiction-notice');
    if (!notice) return;
    openDialog(notice);
  }

  function initArchives() {
    if (document.body.dataset.page !== 'archives') return;

    var search = document.getElementById('archive-search');
    var ledger = document.getElementById('archive-ledger');
    var resultCount = document.getElementById('result-count');
    var emptyState = document.getElementById('archive-empty');
    var clearButton = document.getElementById('clear-filters');
    var filterButtons = Array.prototype.slice.call(document.querySelectorAll('.filter[data-filter]'));
    var items = Array.prototype.slice.call(document.querySelectorAll('#archive-ledger .ledger-item'));

    if (!search || !ledger || !resultCount || !emptyState || !clearButton) return;

    var activeCategory = 'all';

    function normalize(value) {
      var text = String(value || '');
      if (text.normalize) text = text.normalize('NFKC');
      try {
        text = text.toLocaleLowerCase('zh-CN');
      } catch (error) {
        text = text.toLowerCase();
      }
      return text.replace(/\s+/g, ' ').trim();
    }

    function syncPressed() {
      filterButtons.forEach(function (button) {
        button.setAttribute('aria-pressed', button.dataset.filter === activeCategory ? 'true' : 'false');
      });
    }

    function applyFilters() {
      var terms = normalize(search.value).split(' ').filter(Boolean);
      var visible = 0;

      items.forEach(function (item) {
        var categoryMatches =
          activeCategory === 'all' || item.dataset.category === activeCategory;
        var haystack = item.dataset.search || '';
        var searchMatches = terms.every(function (term) {
          return haystack.indexOf(term) !== -1;
        });
        var show = categoryMatches && searchMatches;
        item.hidden = !show;
        if (show) visible += 1;
      });

      resultCount.textContent = String(visible);
      ledger.hidden = visible === 0;
      emptyState.hidden = visible !== 0;
      clearButton.hidden = !(search.value.trim() || activeCategory !== 'all');
    }

    filterButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        activeCategory = button.dataset.filter || 'all';
        syncPressed();
        applyFilters();
      });
    });

    search.addEventListener('input', applyFilters);

    clearButton.addEventListener('click', function () {
      search.value = '';
      activeCategory = 'all';
      syncPressed();
      applyFilters();
      search.focus();
    });

    // Optional deep links: archives/index.html?q=江夜&category=人物档案
    try {
      var params = new URLSearchParams(window.location.search);
      var query = params.get('q');
      var category = params.get('category');
      if (query) search.value = query;
      if (category && filterButtons.some(function (button) { return button.dataset.filter === category; })) {
        activeCategory = category;
      }
    } catch (error) {
      // Older browsers: ignore deep-link parameters.
    }

    syncPressed();
    applyFilters();
  }

  initDialogs();
  initRegisterForm();
  initLoginForm();
  initArchives();
  initNotice();
  loadLocalAuth();
  detectDatabase();
})();
