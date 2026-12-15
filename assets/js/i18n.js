/**
 * i18n.js — Lightweight runtime i18n for the personal portal
 *
 * Usage in HTML:
 *   <span data-i18n="home.hero.tagline"></span>              -> replaces textContent
 *   <meta data-i18n="home.meta.description"
 *         data-i18n-attr="content">                          -> replaces an attribute
 *   <title data-i18n="home.meta.title"></title>
 *
 * Language resolution order:
 *   1. ?lang=xx in URL (shareable source of truth, also persisted safely)
 *   2. localStorage('lang')
 *   3. navigator.language (maps zh-* -> zh, others -> en)
 *   4. 'en' (fallback)
 */
(function () {
  const SUPPORTED = ['en', 'zh'];
  const DEFAULT_LANG = 'en';
  const STORAGE_KEY = 'lang';
  // Only pages that implement this language contract; never rewrite downloads,
  // the Chinese article site, one-language lessons, or authoring utilities.
  const LOCALIZED_PATHS = new Set([
    '/', '/about/', '/resume/', '/projects/', '/blog/', '/legal/',
    '/projects/ai-explainer/', '/projects/personal-portal/',
    '/blog/access-control-models/', '/blog/launching-a-personal-portal/',
    '/demos/model-router/',
  ]);
  let requestId = 0;
  let requestedLang = null;

  function readSavedLang() {
    try { return window.localStorage.getItem(STORAGE_KEY); } catch (_) { return null; }
  }

  function saveLang(lang) {
    try { window.localStorage.setItem(STORAGE_KEY, lang); } catch (_) {}
  }

  function detectLang() {
    // 1. URL param
    try {
      const url = new URL(window.location.href);
      const q = url.searchParams.get('lang');
      if (SUPPORTED.includes(q)) return q;
    } catch (_) {}

    // 2. localStorage
    const saved = readSavedLang();
    if (saved && SUPPORTED.includes(saved)) return saved;

    // 3. navigator
    const nav = (navigator.language || '').toLowerCase();
    if (nav.startsWith('zh')) return 'zh';

    // 4. fallback
    return DEFAULT_LANG;
  }

  // Resolve path to the i18n folder relative to this script,
  // so pages at any depth (/, /about/, /projects/ai-explainer/) all work.
  function resolveI18nBase() {
    const scripts = document.getElementsByTagName('script');
    for (let i = 0; i < scripts.length; i++) {
      const src = scripts[i].getAttribute('src') || '';
      if (src.indexOf('i18n.js') !== -1) {
        // strip "i18n.js" + query, keep directory; then go up to assets/i18n/
        const dir = src.replace(/[?#].*$/, '').replace(/i18n\.js$/, '');
        return dir.replace(/js\/?$/, 'i18n/');
      }
    }
    return '/assets/i18n/';
  }

  const I18N_BASE = resolveI18nBase();
  const cache = {};

  function fetchDict(lang) {
    if (cache[lang]) return Promise.resolve(cache[lang]);
    return fetch(I18N_BASE + lang + '.json', { cache: 'no-cache' })
      .then((r) => {
        if (!r.ok) throw new Error('Failed to load ' + lang);
        return r.json();
      })
      .then((json) => {
        cache[lang] = json;
        return json;
      });
  }

  function get(dict, path) {
    return path.split('.').reduce((acc, key) => {
      if (acc && typeof acc === 'object' && key in acc) return acc[key];
      return undefined;
    }, dict);
  }

  function applyDict(dict) {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      const val = get(dict, key);
      if (val === undefined) return; // keep original text as fallback
      const attr = el.getAttribute('data-i18n-attr');
      if (attr) {
        el.setAttribute(attr, val);
      } else if (el.tagName === 'TITLE') {
        document.title = val;
      } else {
        // Support trusted inline markup used by the local i18n dictionaries.
        if (typeof val === 'string' && /<\/?(?:a|br|code|em|strong)\b/i.test(val)) {
          el.innerHTML = val;
        } else {
          el.textContent = val;
        }
      }
    });
  }

  function updateHtmlLang(lang) {
    document.documentElement.setAttribute('lang', lang === 'zh' ? 'zh-CN' : 'en');
    document.documentElement.setAttribute('data-lang', lang);
  }

  function updateSwitcherState(lang) {
    // Mark the currently active option inside each .lang-switcher
    document.querySelectorAll('.lang-switcher').forEach((sw) => {
      sw.querySelectorAll('.lang-switcher__item').forEach((item) => {
        const itemLang = item.getAttribute('data-lang');
        item.setAttribute('aria-selected', String(itemLang === lang));
        if (itemLang === lang) {
          item.setAttribute('aria-current', 'true');
        } else {
          item.removeAttribute('aria-current');
        }
      });
    });
  }

  function bindSwitchers() {
    document.querySelectorAll('.lang-switcher').forEach((sw) => {
      if (sw.__bound) return;
      sw.__bound = true;

      const trigger = sw.querySelector('.lang-switcher__trigger');
      const menu = sw.querySelector('.lang-switcher__menu');
      if (!trigger || !menu) return;

      trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = sw.classList.toggle('is-open');
        trigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      });

      menu.querySelectorAll('.lang-switcher__item').forEach((item) => {
        item.addEventListener('click', (e) => {
          e.stopPropagation();
          const lang = item.getAttribute('data-lang');
          if (lang) setLang(lang);
          sw.classList.remove('is-open');
          trigger.setAttribute('aria-expanded', 'false');
        });
      });
    });

    // Close on outside click / Esc (bind once)
    if (!window.__i18nSwitcherGlobalBound) {
      window.__i18nSwitcherGlobalBound = true;
      document.addEventListener('click', () => {
        document.querySelectorAll('.lang-switcher.is-open').forEach((sw) => {
          sw.classList.remove('is-open');
          const t = sw.querySelector('.lang-switcher__trigger');
          if (t) t.setAttribute('aria-expanded', 'false');
        });
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          document.querySelectorAll('.lang-switcher.is-open').forEach((sw) => {
            sw.classList.remove('is-open');
            const t = sw.querySelector('.lang-switcher__trigger');
            if (t) t.setAttribute('aria-expanded', 'false');
          });
        }
      });
    }
  }

  function pagePath(path) {
    const withoutIndex = path.replace(/\/index\.html$/i, '/');
    return withoutIndex.endsWith('/') ? withoutIndex : withoutIndex + '/';
  }

  function syncNavigation(lang) {
    document.querySelectorAll('a[href]').forEach((link) => {
      const href = link.getAttribute('href');
      if (!href || href.trim().startsWith('#') || link.hasAttribute('download') ||
          link.hasAttribute('data-lang-fixed')) return;
      try {
        const url = new URL(href, window.location.href);
        if (!['http:', 'https:'].includes(url.protocol) || url.origin !== window.location.origin ||
            !LOCALIZED_PATHS.has(pagePath(url.pathname))) return;
        url.searchParams.set('lang', lang);
        link.setAttribute('href', url.pathname + url.search + url.hash);
      } catch (_) { /* Leave malformed links unchanged. */ }
    });
  }

  function syncUrl(lang, mode) {
    const url = new URL(window.location.href);
    url.searchParams.set('lang', lang);
    if (url.href === window.location.href) return true;
    try {
      const method = mode === 'push' ? 'pushState' : 'replaceState';
      window.history[method](window.history.state, '', url.pathname + url.search + url.hash);
      return true;
    } catch (error) {
      // A real navigation is preferable to showing a language the URL cannot share.
      console.warn('[i18n] history unavailable; navigating:', error);
      try { window.location.assign(url.href); } catch (navigationError) {
        console.warn('[i18n] navigation unavailable:', navigationError);
      }
      return false;
    }
  }

  // Re-apply an already committed language to late header/footer fragments.
  // Never start a language request here: doing so can cancel a newer user choice.
  function refresh() {
    bindSwitchers();
    const lang = window.__i18n.current;
    if (!lang) return;
    applyDict(cache[lang]);
    updateSwitcherState(lang);
    syncNavigation(lang);
  }

  function clearLoadError() {
    const banner = document.getElementById('i18n-load-error');
    if (banner) banner.hidden = true;
  }

  function showLoadError(lang) {
    let banner = document.getElementById('i18n-load-error');
    if (!banner) {
      banner = document.createElement('div');
      banner.setAttribute('id', 'i18n-load-error');
      banner.setAttribute('class', 'i18n-load-error');
      banner.setAttribute('role', 'alert');
      document.body.appendChild(banner);
    }
    banner.hidden = false;
    banner.textContent = '';
    const zh = document.createElement('span');
    zh.setAttribute('lang', 'zh-CN');
    zh.textContent = '语言暂时未能加载，页面尚未切换。';
    const en = document.createElement('span');
    en.setAttribute('lang', 'en');
    en.textContent = 'Language could not be loaded; the page has not switched.';
    const retry = document.createElement('button');
    retry.setAttribute('type', 'button');
    retry.textContent = '重试 / Retry';
    retry.addEventListener('click', () => {
      retry.disabled = true;
      setLang(lang, { history: window.__i18n.current ? 'push' : 'replace' });
    });
    banner.appendChild(zh);
    banner.appendChild(en);
    banner.appendChild(retry);
  }

  function setLang(lang, options = {}) {
    if (!SUPPORTED.includes(lang)) lang = DEFAULT_LANG;
    const id = ++requestId;
    requestedLang = lang;
    return fetchDict(lang).then((dict) => {
      if (id !== requestId) return false;
      if (!syncUrl(lang, options.history || 'push')) return false;
      applyDict(dict);
      updateHtmlLang(lang);
      updateSwitcherState(lang);
      syncNavigation(lang);
      saveLang(lang);
      document.documentElement.removeAttribute('data-i18n-error');
      clearLoadError();
      const description = document.querySelector('meta[name="description"]');
      ['og:title', 'twitter:title'].forEach((name) => {
        const meta = document.querySelector('meta[property="' + name + '"], meta[name="' + name + '"]');
        if (meta) meta.content = document.title;
      });
      ['og:description', 'twitter:description'].forEach((name) => {
        const meta = document.querySelector('meta[property="' + name + '"], meta[name="' + name + '"]');
        if (meta && description) meta.content = description.content;
      });
      const locale = document.querySelector('meta[property="og:locale"]');
      const alternate = document.querySelector('meta[property="og:locale:alternate"]');
      if (locale) locale.content = lang === 'zh' ? 'zh_CN' : 'en_US';
      if (alternate) alternate.content = lang === 'zh' ? 'en_US' : 'zh_CN';
      const ogUrl = document.querySelector('meta[property="og:url"]');
      if (ogUrl) ogUrl.content = 'https://yeranyang.com' + pagePath(window.location.pathname) + '?lang=' + lang;
      window.__i18n.current = lang;
      window.dispatchEvent(new CustomEvent('i18n:changed', { detail: { lang, dict } }));
      return true;
    }).catch((err) => {
      if (id !== requestId) return false;
      requestedLang = window.__i18n.current;
      // A failed popstate request must not leave the new URL over the old text.
      if (window.__i18n.current) syncUrl(window.__i18n.current, 'replace');
      document.documentElement.setAttribute('data-i18n-error', 'load');
      showLoadError(lang);
      console.warn('[i18n] load failed:', err);
      window.dispatchEvent(new CustomEvent('i18n:error', { detail: { lang } }));
      return false;
    });
  }

  function toggleLang() {
    const next = ((requestedLang || window.__i18n.current) === 'zh') ? 'en' : 'zh';
    return setLang(next);
  }

  // Expose a tiny global API, including a stable boot promise even while parsing.
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  window.__i18n = {
    current: null,
    ready: ready,
    supported: SUPPORTED.slice(),
    setLang: setLang,
    toggleLang: toggleLang,
    refresh: refresh,
    // Re-bind click handlers on <.lang-switcher> nodes. Safe to call many
    // times: each node is flagged with __bound to avoid double-binding.
    // Call this after injecting header/footer partials at runtime.
    bindSwitchers: function () {
      bindSwitchers();
      if (window.__i18n.current) updateSwitcherState(window.__i18n.current);
    },
    t: function (key) {
      const dict = cache[window.__i18n.current];
      const v = dict ? get(dict, key) : undefined;
      return v === undefined ? key : v;
    },
  };
  // Convenience global for inline onclick handlers
  window.toggleLang = toggleLang;

  // Boot normalizes the URL without adding a history entry. Do not label the
  // document as translated before its dictionary has successfully loaded.
  function boot() {
    bindSwitchers();
    setLang(detectLang(), { history: 'replace' }).then(resolveReady);
  }

  window.addEventListener('popstate', () => {
    setLang(detectLang(), { history: 'replace' });
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) setLang(detectLang(), { history: 'replace' });
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
