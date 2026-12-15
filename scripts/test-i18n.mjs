import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(resolve(root, path), 'utf8');
const sources = {
  i18n: read('assets/js/i18n.js'),
  site: read('assets/js/site.js'),
  head: read('assets/js/head-boot.js'),
};
const origin = 'https://yeranyang.com';
const publicPages = [
  'index.html', 'about/index.html', 'resume/index.html', 'projects/index.html',
  'projects/ai-explainer/index.html', 'projects/personal-portal/index.html',
  'blog/index.html', 'blog/access-control-models/index.html',
  'blog/launching-a-personal-portal/index.html', 'legal/index.html',
];
const publicPaths = publicPages.map(file => `/${file}`.replace(/index\.html$/, ''));
const dictionaries = Object.fromEntries(['en', 'zh'].map(lang => [lang, {
  test: {
    title: lang === 'zh' ? '中文标题' : 'English title',
    description: lang === 'zh' ? '中文描述' : 'English description',
    text: lang === 'zh' ? '中文正文' : 'English body',
    markup: lang === 'zh' ? '<strong>中文</strong>' : '<strong>English</strong>',
  },
  common: {
    brand: 'YSpace',
    lang: { current: lang === 'zh' ? '中文' : 'EN' },
    nav: Object.fromEntries(['home', 'about', 'resume', 'projects', 'blog'].map(key => [key, `${lang}:${key}`])),
    aria: { lang: `${lang}:lang`, theme: `${lang}:theme`, menu: `${lang}:menu` },
    footer: { copyright: `${lang}:copyright`, legal: `${lang}:legal`, github: 'GitHub', email: `${lang}:email` },
  },
}]));

// 只实现运行时用到的 DOM 子集；不模拟浏览器布局、网络或完整 HTML 解析器。
class Events {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, listener, options = {}) {
    const list = this.listeners.get(type) || [];
    if (!list.some(item => item.listener === listener)) list.push({ listener, once: !!options.once });
    this.listeners.set(type, list);
  }
  removeEventListener(type, listener) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter(item => item.listener !== listener));
  }
  dispatchEvent(event) {
    event.target ||= this;
    event.currentTarget = this;
    event.preventDefault ||= function () { this.defaultPrevented = true; };
    event.stopPropagation ||= function () { this.propagationStopped = true; };
    for (const item of [...(this.listeners.get(event.type) || [])]) {
      if (item.once) this.removeEventListener(event.type, item.listener);
      item.listener.call(this, event);
    }
    return !event.defaultPrevented;
  }
}

function simpleMatch(node, selector) {
  if (node.tagName.startsWith('#')) return false;
  let value = selector.replace(/:not\(([^)]+)\)/g, (_, excluded) => {
    if (simpleMatch(node, excluded)) return '__never__';
    return '';
  });
  const attributes = [...value.matchAll(/\[([^\]=\s]+)(?:\s*=\s*["']?([^\]"']*)["']?)?\]/g)];
  value = value.replace(/\[[^\]]+\]/g, '');
  const tag = value.match(/^[\w*-]+/)?.[0];
  if (tag && tag !== '*' && node.tagName !== tag.toUpperCase()) return false;
  for (const [, name, expected] of attributes) {
    if (!node.hasAttribute(name) || (expected !== undefined && node.getAttribute(name) !== expected)) return false;
  }
  for (const [, kind, name] of value.matchAll(/([.#])([\w-]+)/g)) {
    if (kind === '.' ? !node.classList.contains(name) : node.id !== name) return false;
  }
  return true;
}

function matches(node, selector) {
  return selector.split(',').some(part => {
    const pieces = part.trim().split(/\s+(?![^[]*\])/);
    if (!simpleMatch(node, pieces.pop())) return false;
    let parent = node.parentNode;
    while (pieces.length) {
      const piece = pieces.pop();
      while (parent && !simpleMatch(parent, piece)) parent = parent.parentNode;
      if (!parent) return false;
      parent = parent.parentNode;
    }
    return true;
  });
}

const decode = text => text.replace(/&(?:amp|quot|lt|gt|#39);/g, token => ({
  '&amp;': '&', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&#39;': "'",
})[token]);

class Element extends Events {
  constructor(tag, document) {
    super();
    this.tagName = tag.toUpperCase();
    this.ownerDocument = document;
    this.attributes = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this._text = '';
    this.style = {};
    this.dataset = new Proxy({}, {
      get: (_, key) => this.getAttribute(`data-${String(key).replace(/[A-Z]/g, char => `-${char.toLowerCase()}`)}`),
      set: (_, key, value) => { this.setAttribute(`data-${String(key).replace(/[A-Z]/g, char => `-${char.toLowerCase()}`)}`, value); return true; },
    });
    this.classList = {
      contains: value => (this.getAttribute('class') || '').split(/\s+/).includes(value),
      add: (...values) => this.setAttribute('class', [...new Set([...(this.getAttribute('class') || '').split(/\s+/).filter(Boolean), ...values])].join(' ')),
      remove: (...values) => this.setAttribute('class', (this.getAttribute('class') || '').split(/\s+/).filter(value => !values.includes(value)).join(' ')),
      toggle: (value, force) => {
        const enabled = force ?? !this.classList.contains(value);
        this.classList[enabled ? 'add' : 'remove'](value);
        return enabled;
      },
    };
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  get id() { return this.getAttribute('id') || ''; }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(value) { if (value) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(value) { if (value) this.setAttribute('disabled', ''); else this.removeAttribute('disabled'); }
  get children() { return this.childNodes.filter(node => !node.tagName.startsWith('#')); }
  get firstChild() { return this.childNodes[0] || null; }
  get parentElement() { return this.parentNode; }
  get content() { return this.getAttribute('content') || ''; }
  set content(value) { this.setAttribute('content', value); }
  get href() { return new URL(this.getAttribute('href') || '', this.ownerDocument.baseURI).href; }
  set href(value) { this.setAttribute('href', value); }
  get pathname() { return new URL(this.href).pathname; }
  get origin() { return new URL(this.href).origin; }
  get textContent() { return this._text + this.childNodes.map(node => node.textContent).join(''); }
  set textContent(value) { this._text = String(value); this.childNodes = []; }
  get innerHTML() { return this._html ?? this.textContent; }
  set innerHTML(value) {
    this._html = String(value);
    this._text = '';
    this.childNodes = [];
    const stack = [this];
    const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
    for (const token of String(value).match(/<!--[\s\S]*?-->|<[^>]+>|[^<]+/g) || []) {
      if (token.startsWith('<!--') || token.startsWith('<!')) continue;
      if (token.startsWith('</')) { if (stack.length > 1) stack.pop(); continue; }
      if (token.startsWith('<')) {
        const tag = token.match(/^<([\w:-]+)/)?.[1];
        if (!tag) continue;
        const child = new Element(tag, this.ownerDocument);
        const rest = token.slice(tag.length + 1).replace(/\/?\s*>$/, '');
        for (const [, key, double, single, bare] of rest.matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+)))?/g)) {
          child.setAttribute(key, decode(double ?? single ?? bare ?? ''));
        }
        stack.at(-1).appendChild(child);
        if (!voidTags.has(tag.toLowerCase()) && !token.endsWith('/>')) stack.push(child);
      } else {
        const child = new Element('#text', this.ownerDocument);
        child.textContent = decode(token);
        stack.at(-1).appendChild(child);
      }
    }
  }
  appendChild(node) {
    if (node.tagName === '#FRAGMENT') {
      for (const child of [...node.childNodes]) this.appendChild(child);
      return node;
    }
    if (node.parentNode) node.parentNode.childNodes.splice(node.parentNode.childNodes.indexOf(node), 1);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  replaceWith(node) {
    const parent = this.parentNode;
    assert.ok(parent, '替换节点必须有父节点');
    const index = parent.childNodes.indexOf(this);
    const nodes = node.tagName === '#FRAGMENT' ? [...node.childNodes] : [node];
    for (const child of nodes) { child.parentNode = parent; }
    parent.childNodes.splice(index, 1, ...nodes);
    this.parentNode = null;
    if (node.tagName === '#FRAGMENT') node.childNodes = [];
  }
  matches(selector) { return matches(this, selector); }
  closest(selector) { return this.matches(selector) ? this : this.parentNode?.closest(selector) || null; }
  querySelectorAll(selector) {
    const found = [];
    const visit = node => {
      for (const child of node.childNodes) {
        if (matches(child, selector)) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function harness(options = {}) {
  let address = new URL(options.url || `${origin}/about/?lang=en`);
  const assigned = [];
  const historyCalls = [];
  const storageCalls = [];
  const warnings = [];
  const requests = [];
  const timers = [];
  const changes = [];
  const store = new Map(Object.entries(options.storage || {}));
  const location = {
    get href() { return address.href; },
    get origin() { return address.origin; },
    get pathname() { return address.pathname; },
    get search() { return address.search; },
    get hash() { return address.hash; },
    get protocol() { return address.protocol; },
    assign(value) {
      assigned.push(new URL(value, address).href);
      if (options.assignThrows) throw new Error('location.assign 不可用');
    },
    toString() { return address.href; },
  };
  const document = new Events();
  document.readyState = options.readyState || 'complete';
  Object.defineProperty(document, 'baseURI', { get: () => address.href });
  document.createElement = tag => new Element(tag, document);
  document.createDocumentFragment = () => new Element('#fragment', document);
  document.documentElement = document.createElement('html');
  document.documentElement.setAttribute('lang', 'zh-CN');
  document.head = document.documentElement.appendChild(document.createElement('head'));
  document.body = document.documentElement.appendChild(document.createElement('body'));
  document.querySelectorAll = selector => document.documentElement.querySelectorAll(selector);
  document.querySelector = selector => document.querySelectorAll(selector)[0] || null;
  document.getElementsByTagName = tag => document.querySelectorAll(tag);
  document.getElementById = id => document.querySelector(`#${id}`);
  document.head.innerHTML = `
    <title data-i18n="test.title">静态标题</title>
    <meta name="description" content="静态描述" data-i18n="test.description" data-i18n-attr="content">
    <link rel="canonical" href="${origin}/about/">
    <meta property="og:title" content="静态标题"><meta property="og:description" content="静态描述">
    <meta name="twitter:title" content="静态标题"><meta name="twitter:description" content="静态描述">
    <meta property="og:url" content="${origin}/about/"><meta property="og:locale" content="en_US">
    <meta property="og:locale:alternate" content="zh_CN">
    <script src="/assets/js/i18n.js?v=20261215"></script>`;
  document.body.innerHTML = '<p id="body-text" data-i18n="test.text">静态正文</p><span data-i18n="test.markup"></span><span id="missing" data-i18n="missing.key">保留原文</span>';
  Object.defineProperty(document, 'title', {
    get: () => document.querySelector('title').textContent,
    set: value => { document.querySelector('title').textContent = value; },
  });
  const history = { state: options.state ?? { custom: { keep: '保留' }, scroll: 81 } };
  for (const mode of ['push', 'replace']) {
    history[`${mode}State`] = (state, unused, value) => {
      if (options.historyThrows === true || options.historyThrows === mode) throw new Error('history 不可用');
      const next = new URL(value, address);
      assert.equal(next.origin, address.origin, 'history 只能提交同源 URL');
      historyCalls.push({ mode, state, url: next.href });
      history.state = state;
      address = next;
    };
  }
  const storage = {
    getItem(key) {
      storageCalls.push({ mode: 'get', key });
      if (options.storageReadThrows) throw new Error('storage 读取受限');
      return store.get(key) ?? null;
    },
    setItem(key, value) {
      storageCalls.push({ mode: 'set', key, value });
      if (options.storageWriteThrows) throw new Error('storage 写入受限');
      store.set(key, String(value));
    },
  };
  const sandbox = Object.assign(new Events(), {
    document, location, history,
    navigator: { language: options.navigator ?? 'en-US' },
    URL, URLSearchParams,
    console: { warn: (...args) => warnings.push(args), log() {}, error: (...args) => warnings.push(args) },
    setTimeout(callback) { timers.push(callback); return timers.length; },
    clearTimeout() {},
    CustomEvent: class { constructor(type, init = {}) { this.type = type; Object.assign(this, init); } },
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    fetch(value) {
      const url = new URL(value, address);
      let fulfill;
      let reject;
      const promise = new Promise((yes, no) => { fulfill = yes; reject = no; });
      requests.push({
        url: url.href, lang: url.pathname.match(/\/(en|zh)\.json$/)?.[1], settled: false,
        resolve(body) { this.settled = true; fulfill({ ok: true, status: 200, json: async () => body, text: async () => body }); },
        fail() { this.settled = true; reject(new Error('模拟网络失败')); },
        httpFail() { this.settled = true; fulfill({ ok: false, status: 503, json: async () => ({}), text: async () => '' }); },
      });
      return promise;
    },
  });
  Object.defineProperty(sandbox, 'localStorage', {
    get() { if (options.storageGetterThrows) throw new Error('storage getter 受限'); return storage; },
  });
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.addEventListener('i18n:changed', event => changes.push({
    lang: event.detail.lang, title: document.title, url: location.href,
    html: document.documentElement.getAttribute('data-lang'),
  }));
  const context = vm.createContext(sandbox);
  const result = {
    window: sandbox, document, location, history, assigned, historyCalls, storageCalls, warnings, requests, timers, changes, store,
    get api() { return sandbox.__i18n; },
    run(name) { vm.runInContext(sources[name], context, { filename: `assets/js/${name === 'head' ? 'head-boot' : name}.js` }); },
    navigate(url) { address = new URL(url, address); },
    event(type, init = {}) { sandbox.dispatchEvent({ type, ...init }); },
    domReady() { document.readyState = 'interactive'; document.dispatchEvent({ type: 'DOMContentLoaded' }); },
    append(markup) {
      const box = document.createElement('div');
      box.innerHTML = markup;
      for (const child of [...box.childNodes]) document.body.appendChild(child);
    },
    pending(lang) { return requests.filter(request => !request.settled && request.lang === lang); },
    settle(lang, outcome = 'success') {
      const pending = result.pending(lang);
      assert.ok(pending.length, `应存在待完成的 ${lang} 字典请求`);
      for (const request of pending) {
        if (outcome === 'success') request.resolve(dictionaries[lang]);
        else if (outcome === 'http') request.httpFail();
        else request.fail();
      }
    },
    partials() {
      for (const request of requests.filter(item => !item.settled && item.url.includes('/assets/partials/'))) {
        request.resolve(read(new URL(request.url).pathname.slice(1)));
      }
    },
  };
  if (options.withPartials) result.append('<div data-include="/assets/partials/header.html"></div><div data-include="/assets/partials/footer.html"></div>');
  if (options.before) options.before(result);
  if (options.siteFirst) result.run('site');
  if (options.autoRun !== false) result.run('i18n');
  if (options.withSite && !options.siteFirst) result.run('site');
  return result;
}

const flush = async () => { await new Promise(resolve => setImmediate(resolve)); };
function readyPromise(h) {
  assert.ok(h.api?.ready && typeof h.api.ready.then === 'function', 'ready 必须是初始加载 Promise');
  return h.api.ready;
}
async function boot(h, lang = 'en') {
  const ready = readyPromise(h);
  h.settle(lang);
  assert.equal(await ready, true, '成功初始化必须返回 true');
  await flush();
  committed(h, lang);
  return h;
}
function committed(h, lang) {
  assert.equal(h.api.current, lang);
  assert.equal(h.document.documentElement.getAttribute('lang'), lang === 'zh' ? 'zh-CN' : 'en');
  assert.equal(h.document.documentElement.getAttribute('data-lang'), lang);
  assert.equal(h.document.title, dictionaries[lang].test.title);
  assert.equal(h.document.querySelector('#body-text').textContent, dictionaries[lang].test.text);
  assert.deepEqual(new URL(h.location.href).searchParams.getAll('lang'), [lang]);
}
function snapshot(h) {
  return {
    current: h.api.current, url: h.location.href, title: h.document.title,
    html: h.document.documentElement.getAttribute('lang'), dataLang: h.document.documentElement.getAttribute('data-lang'),
    og: h.document.querySelector('meta[property="og:url"]').content,
    storage: [...h.store], links: h.document.querySelectorAll('a[href]').map(link => link.getAttribute('href')),
    events: h.changes.length, history: h.historyCalls.length,
  };
}

const detectionCases = [
  ['URL 优先于 storage 和 navigator', '?lang=zh', { lang: 'en' }, 'en-US', 'zh'],
  ['无参数时采用 storage', '?utm=keep', { lang: 'zh' }, 'en-US', 'zh'],
  ['storage 无效时采用 navigator', '', { lang: 'fr' }, 'zh-HK', 'zh'],
  ['无设置时默认英文', '', {}, '', 'en'],
  ['未知 navigator 默认英文', '', {}, 'fr-FR', 'en'],
  ['重复 lang 取首个并规范化', '?lang=zh&lang=en&x=1', {}, 'en-US', 'zh'],
  ['无效 lang 回退 storage 并规范化', '?lang=invalid&x=1', { lang: 'zh' }, 'en-US', 'zh'],
  ['空 lang 回退 navigator 并规范化', '?lang=&lang=invalid&x=1', {}, 'zh-CN', 'zh'],
];
for (const [name, query, storage, navigator, expected] of detectionCases) {
  test(name, async () => {
    const h = harness({ url: `${origin}/about/${query}#section`, storage, navigator });
    await boot(h, expected);
    assert.equal(h.location.hash, '#section');
    assert.equal(new URL(h.location.href).searchParams.get('x'), new URL(`${origin}/${query}`).searchParams.get('x'));
    assert.equal(h.store.get('lang'), expected);
    assert.ok(h.historyCalls.every(call => call.mode === 'replace'), 'boot 不得产生 push 记录');
  });
}

test('DOMContentLoaded 前 ready 已暴露，字典成功前不提前提交语言', async () => {
  const h = harness({ url: `${origin}/?lang=en`, readyState: 'loading' });
  const ready = readyPromise(h);
  assert.equal(h.api.current, null);
  assert.equal(h.document.documentElement.getAttribute('lang'), 'zh-CN');
  assert.equal(h.store.has('lang'), false);
  h.domReady();
  h.settle('en');
  assert.equal(await ready, true);
  committed(h, 'en');
});

test('首次缺参通过 replace 生成可分享 URL，并保留 history state/query/hash', async () => {
  const state = { custom: { preserve: true }, scroll: 125 };
  const h = await boot(harness({ url: `${origin}/about/?q=hello%20world&tag=a&tag=b#details`, state }));
  assert.equal(h.historyCalls.length, 1);
  assert.equal(h.historyCalls[0].mode, 'replace');
  assert.deepEqual(h.history.state, state);
  assert.deepEqual(new URL(h.location.href).searchParams.getAll('tag'), ['a', 'b']);
  assert.equal(new URL(h.location.href).searchParams.get('q'), 'hello world');
  assert.equal(h.location.hash, '#details');
});

test('setLang 默认 push；仅加载成功后原子提交所有可见状态', async () => {
  const h = await boot(harness({ before: h => h.append('<a href="/projects/?q=1#skills">项目</a>') }));
  const before = snapshot(h);
  const pending = h.api.setLang('zh');
  assert.equal(typeof pending.then, 'function');
  assert.deepEqual(snapshot(h), before);
  h.settle('zh');
  assert.equal(await pending, true);
  committed(h, 'zh');
  assert.equal(h.historyCalls.at(-1).mode, 'push');
  assert.equal(h.store.get('lang'), 'zh');
  assert.equal(h.changes.at(-1).lang, 'zh');
  assert.equal(h.changes.at(-1).html, 'zh');
  assert.equal(new URL(h.changes.at(-1).url).searchParams.get('lang'), 'zh');
  assert.deepEqual(h.history.state, { custom: { keep: '保留' }, scroll: 81 });
});

test('显式 replace 不制造 push；同语言与缓存请求返回 boolean', async () => {
  const h = await boot(harness());
  const pending = h.api.setLang('zh', { history: 'replace' });
  h.settle('zh');
  assert.equal(await pending, true);
  assert.equal(h.historyCalls.at(-1).mode, 'replace');
  const count = h.requests.length;
  assert.equal(await h.api.setLang('en'), true);
  assert.equal(await h.api.setLang('en'), true);
  assert.equal(h.requests.length, count, '已经缓存的语言不重复拉字典');
  committed(h, 'en');
});

test('setLang 无效语言规范化为英文', async () => {
  const h = await boot(harness({ url: `${origin}/?lang=zh` }), 'zh');
  const pending = h.api.setLang('not-a-language');
  h.settle('en');
  assert.equal(await pending, true);
  committed(h, 'en');
});

for (const options of [
  { storageReadThrows: true }, { storageWriteThrows: true },
  { storageReadThrows: true, storageWriteThrows: true }, { storageGetterThrows: true },
]) {
  test(`storage 异常不阻断 URL 初始化及切换：${Object.keys(options).join('+')}`, async () => {
    const h = await boot(harness({ ...options, url: `${origin}/?lang=zh`, storage: { lang: 'en' }, navigator: 'en-US' }), 'zh');
    const pending = h.api.setLang('en');
    h.settle('en');
    assert.equal(await pending, true);
    committed(h, 'en');
  });
}

test('storage 无法读取且 URL 缺参时仍按 navigator 初始化', async () => {
  await boot(harness({ url: `${origin}/`, storageGetterThrows: true, navigator: 'zh-CN' }), 'zh');
});

test('三个快速请求乱序完成时只提交最后一次，旧成功不得回滚', async () => {
  const h = harness({ url: `${origin}/?lang=en` });
  const first = readyPromise(h);
  const second = h.api.setLang('zh');
  const third = h.api.setLang('en');
  h.settle('en');
  assert.equal(await first, false);
  assert.equal(await third, true);
  const successful = snapshot(h);
  h.settle('zh');
  assert.equal(await second, false);
  assert.deepEqual(snapshot(h), successful);
  committed(h, 'en');
  assert.equal(h.changes.length, 1);
});

test('最后一次 zh 请求成功后旧初始 en 失败不能回退', async () => {
  const h = harness({ url: `${origin}/?lang=en` });
  const initial = readyPromise(h);
  const latest = h.api.setLang('zh');
  h.settle('zh');
  assert.equal(await latest, true);
  const successful = snapshot(h);
  h.settle('en', 'failure');
  assert.equal(await initial, false);
  assert.deepEqual(snapshot(h), successful);
});

for (const outcome of ['success', 'failure']) {
  test(`缓存请求可取代在途请求，旧请求${outcome === 'success' ? '成功' : '失败'}均无副作用`, async () => {
    const h = await boot(harness());
    const old = h.api.setLang('zh');
    assert.equal(await h.api.setLang('en'), true);
    const successful = snapshot(h);
    h.settle('zh', outcome);
    assert.equal(await old, false);
    assert.deepEqual(snapshot(h), successful);
  });
}

test('toggleLang 以 pending requested 计算：连续三次切换最后为 zh', async () => {
  const h = await boot(harness());
  const first = h.api.toggleLang();
  const second = h.api.toggleLang();
  const third = h.window.toggleLang();
  h.settle('zh');
  assert.equal(await first, false);
  assert.equal(await second, false);
  assert.equal(await third, true);
  committed(h, 'zh');
});

for (const outcome of ['failure', 'http']) {
  test(`切换${outcome === 'http' ? 'HTTP 错误' : '网络失败'}保持已成功语言及 URL/metadata/storage`, async () => {
    const h = await boot(harness());
    const before = snapshot(h);
    const pending = h.api.setLang('zh');
    h.settle('zh', outcome);
    assert.equal(await pending, false);
    assert.deepEqual(snapshot(h), before);
  });
}

test('boot 失败不得假报 current、HTML 语言、storage 或成功事件', async () => {
  const h = harness({ url: `${origin}/?lang=en` });
  const initial = readyPromise(h);
  h.settle('en', 'failure');
  assert.equal(await initial, false);
  assert.equal(h.api.current, null);
  assert.equal(h.document.documentElement.getAttribute('lang'), 'zh-CN');
  assert.equal(h.document.title, '静态标题');
  assert.equal(h.store.has('lang'), false);
  assert.equal(h.changes.length, 0);
  assert.equal(h.historyCalls.length, 0);
});

for (const event of ['popstate', 'pageshow']) {
  test(`${event} 根据当前 URL 重选语言且只 replace`, async () => {
    const h = await boot(harness());
    const previousCalls = h.historyCalls.length;
    h.navigate(`${origin}/about/?lang=zh&filter=keep#anchor`);
    h.event(event, event === 'pageshow' ? { persisted: true } : { state: h.history.state });
    h.settle('zh');
    await flush();
    committed(h, 'zh');
    assert.ok(h.historyCalls.slice(previousCalls).every(call => call.mode === 'replace'));
    assert.equal(h.location.hash, '#anchor');
    assert.equal(new URL(h.location.href).searchParams.get('filter'), 'keep');
  });
}

test('pageshow 非 persisted 不重新加载', async () => {
  const h = await boot(harness());
  const before = snapshot(h);
  const count = h.requests.length;
  h.event('pageshow', { persisted: false });
  await flush();
  assert.deepEqual(snapshot(h), before);
  assert.equal(h.requests.length, count);
});

test('popstate 字典失败恢复成功 current 对应 URL，保留新 query/hash/state', async () => {
  const h = await boot(harness());
  const title = h.document.title;
  const state = h.history.state;
  h.navigate(`${origin}/about/?lang=zh&lang=invalid&q=next#next`);
  h.event('popstate', { state });
  h.settle('zh', 'failure');
  await flush();
  committed(h, 'en');
  assert.equal(h.document.title, title);
  assert.equal(new URL(h.location.href).searchParams.get('q'), 'next');
  assert.equal(h.location.hash, '#next');
  assert.equal(h.historyCalls.at(-1).mode, 'replace');
  assert.deepEqual(h.history.state, state);
});

test('popstate 可取消在途切换，旧成功不会覆盖回退选择', async () => {
  const h = await boot(harness());
  const old = h.api.setLang('zh');
  h.navigate(`${origin}/about/?lang=en&q=back#back`);
  h.event('popstate');
  await flush();
  const before = snapshot(h);
  h.settle('zh');
  assert.equal(await old, false);
  assert.deepEqual(snapshot(h), before);
});

for (const mode of ['push', 'replace']) {
  test(`history ${mode} 异常时 assign 同源 URL，不提交新 UI`, async () => {
    const h = harness({ historyThrows: mode, url: mode === 'replace' ? `${origin}/about/?q=1#x` : `${origin}/about/?lang=en&q=1#x` });
    let pending;
    let before;
    if (mode === 'push') {
      await boot(h);
      before = snapshot(h);
      pending = h.api.setLang('zh');
      h.settle('zh');
    } else {
      before = snapshot(h);
      pending = readyPromise(h);
      h.settle('en');
    }
    assert.equal(await pending, false);
    assert.deepEqual(snapshot(h), before);
    assert.equal(h.assigned.length, 1);
    const destination = new URL(h.assigned[0]);
    assert.equal(destination.origin, origin);
    assert.equal(destination.searchParams.get('lang'), mode === 'push' ? 'zh' : 'en');
    assert.equal(destination.searchParams.get('q'), '1');
    assert.equal(destination.hash, '#x');
  });
}

test('10 主页面及 demo 的路径变体均保留 query/hash 和当前语言', async () => {
  const paths = [...publicPaths, '/demos/model-router/'];
  const h = harness({ before: h => {
    for (const path of paths) {
      for (const variant of new Set([path, `${path}index.html`, path === '/' ? '/' : path.slice(0, -1)])) {
        h.append(`<a href="${variant}?tag=a&tag=b&lang=zh&lang=en#section" target="_blank">链接</a>`);
      }
    }
  } });
  await boot(h);
  for (const link of h.document.querySelectorAll('a[href]')) {
    const url = new URL(link.getAttribute('href'), h.location.href);
    assert.equal(url.origin, origin);
    assert.deepEqual(url.searchParams.getAll('lang'), ['en'], link.getAttribute('href'));
    assert.deepEqual(url.searchParams.getAll('tag'), ['a', 'b']);
    assert.equal(url.hash, '#section');
    assert.equal(link.getAttribute('target'), '_blank');
  }
  const pending = h.api.setLang('zh');
  h.settle('zh');
  assert.equal(await pending, true);
  for (const link of h.document.querySelectorAll('a[href]')) {
    assert.equal(new URL(link.getAttribute('href'), h.location.href).searchParams.get('lang'), 'zh');
  }
});

test('站内裸/相对/绝对/协议相对和新窗口链接均可复制当前语言', async () => {
  const h = await boot(harness({ before: h => {
    for (const href of ['/blog/', '../projects/?sort=new#skills', `${origin}/resume/`, '//yeranyang.com/legal/?lang=zh']) {
      h.append(`<a href="${href}" target="_blank" rel="noopener">链接</a>`);
    }
  } }));
  for (const link of h.document.querySelectorAll('a')) {
    const url = new URL(link.getAttribute('href'), h.location.href);
    assert.equal(url.origin, origin);
    assert.deepEqual(url.searchParams.getAll('lang'), ['en']);
  }
});

test('hash、外站、特殊协议、下载、资源、非白名单与 fixed 链接原样保留', async () => {
  const fixtures = [
    ['#skills', ''], ['https://yeranyang.cn/about/?lang=zh#x', ''],
    ['mailto:user@example.test', ''], ['tel:+8610000000000', ''],
    ['/about/?lang=zh', 'download'], ['/resume/', 'download="resume.html"'],
    ['/assets/i18n/en.json', ''], ['/assets/docs/resume.pdf', ''],
    ['/lessons/', ''], ['/lessons/index.html', ''], ['/tools/', ''], ['/tools/example/', ''],
    ['/unknown/', ''], ['/aboutness/', ''], ['/projects/private/', ''],
    ['/about/?lang=zh', 'data-lang-fixed'], ['javascript:void(0)', ''],
    ['data:text/plain,hello', ''], ['https://yeranyang.com.evil.test/about/', ''],
  ];
  const h = await boot(harness({ before: h => {
    fixtures.forEach(([href, attrs], index) => h.append(`<a id="excluded-${index}" href="${href}" ${attrs}>排除</a>`));
  } }));
  fixtures.forEach(([href], index) => assert.equal(h.document.querySelector(`#excluded-${index}`).getAttribute('href'), href));
});

test('真实 header/mobile/footer 加正文代表链接统一改写，外站保持原样', async () => {
  const h = await boot(harness({ before: h => {
    h.append(read('assets/partials/header.html'));
    h.append(read('assets/partials/footer.html'));
    h.append('<main><a href="/projects/#skills">正文</a><a href="https://yeranyang.cn/articles/example/" target="_blank">外链正文</a></main>');
  } }));
  for (const selector of ['.logo', '.nav-links a', '.mobile-nav a', '.footer-links a', 'main a']) {
    const links = h.document.querySelectorAll(selector);
    assert.ok(links.length, `${selector} 必须有实际测试节点`);
    for (const link of links) {
      const url = new URL(link.getAttribute('href'), h.location.href);
      if (url.origin === origin) assert.equal(url.searchParams.get('lang'), 'en', selector);
      else assert.equal(url.searchParams.has('lang'), false, selector);
    }
  }
});

for (const path of ['/about/index.html', '/about', '/']) {
  test(`metadata 使用固定域名及规范路径；canonical 不修改：${path}`, async () => {
    const h = await boot(harness({ url: `http://localhost:4173${path}?lang=zh&utm=x#hash` }), 'zh');
    const normalized = path === '/' ? '/' : '/about/';
    assert.equal(h.document.querySelector('meta[property="og:url"]').content, `${origin}${normalized}?lang=zh`);
    assert.equal(h.document.querySelector('link[rel="canonical"]').getAttribute('href'), `${origin}/about/`);
    for (const selector of ['meta[property="og:title"]', 'meta[name="twitter:title"]']) {
      assert.equal(h.document.querySelector(selector).content, dictionaries.zh.test.title);
    }
    for (const selector of ['meta[property="og:description"]', 'meta[name="twitter:description"]']) {
      assert.equal(h.document.querySelector(selector).content, dictionaries.zh.test.description);
    }
    assert.equal(h.document.querySelector('meta[property="og:locale"]').content, 'zh_CN');
    assert.equal(h.document.querySelector('meta[property="og:locale:alternate"]').content, 'en_US');
  });
}

test('refresh 补 late partial 翻译/导航/绑定，且不取消 pending 或重新 setLang', async () => {
  const h = await boot(harness());
  assert.equal(typeof h.api.refresh, 'function');
  const pending = h.api.setLang('zh');
  h.append(read('assets/partials/header.html'));
  h.append(read('assets/partials/footer.html'));
  const calls = h.historyCalls.length;
  const events = h.changes.length;
  const fetches = h.requests.length;
  const realSetLang = h.api.setLang;
  h.api.setLang = () => assert.fail('refresh 不能重新调用 setLang');
  h.api.refresh();
  h.api.refresh();
  h.api.setLang = realSetLang;
  assert.equal(h.document.querySelector('.lang-switcher__label').textContent, 'EN');
  assert.equal(h.historyCalls.length, calls);
  assert.equal(h.changes.length, events);
  assert.equal(h.requests.length, fetches);
  assert.equal(new URL(h.document.querySelector('.logo').href).searchParams.get('lang'), 'en');
  h.settle('zh');
  assert.equal(await pending, true);
  committed(h, 'zh');
  assert.equal(h.document.querySelector('.lang-switcher__label').textContent, '中文');
  assert.equal(h.document.querySelector('.lang-switcher__item[data-lang="zh"]').getAttribute('aria-current'), 'true');
  assert.equal(h.document.querySelector('.lang-switcher__item[data-lang="en"]').hasAttribute('aria-current'), false);
  const trigger = h.document.querySelector('.lang-switcher__trigger');
  trigger.dispatchEvent({ type: 'click' });
  assert.equal(trigger.getAttribute('aria-expanded'), 'true', '多次 refresh 不能重复注册导致开关反转两次');
  h.document.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
});

for (const order of ['partial-first', 'dictionary-first']) {
  test(`真实 site.js 动态 partial 初始化顺序：${order}`, async () => {
    const h = harness({ withSite: true, withPartials: true });
    const ready = readyPromise(h);
    if (order === 'partial-first') {
      h.partials();
      await flush();
      assert.ok(h.document.querySelector('.lang-switcher'));
      assert.equal(h.api.current, null);
      h.settle('en');
    } else {
      h.settle('en');
      assert.equal(await ready, true);
      h.partials();
    }
    assert.equal(await ready, true);
    await flush();
    committed(h, 'en');
    assert.equal(h.document.querySelector('.lang-switcher__label').textContent, 'EN');
    assert.equal(h.document.querySelector('.footer-copyright').textContent, 'en:copyright');
    for (const link of h.document.querySelectorAll('.nav-links a, .mobile-nav a')) {
      assert.equal(new URL(link.href).searchParams.get('lang'), 'en');
    }
    assert.equal(h.requests.filter(request => request.lang).length, 1);
    assert.equal(h.changes.length, 1, 'partial 完成不得重新 setLang');
  });
}

test('site.js 先执行时 retry 等待 i18n，只调用 refresh', async () => {
  const h = harness({ autoRun: false, siteFirst: true, before: h => h.append(read('assets/partials/header.html')) });
  await flush();
  assert.ok(h.timers.length);
  h.run('i18n');
  await boot(h);
  let refreshes = 0;
  const realRefresh = h.api.refresh;
  h.api.refresh = (...args) => { refreshes++; return realRefresh(...args); };
  h.api.setLang = () => assert.fail('retryBindSwitchers 禁止调用 setLang');
  const callbacks = h.timers.splice(0);
  callbacks.forEach(callback => callback());
  assert.ok(refreshes > 0, 'retry 必须刷新晚到的 partial');
  assert.equal(h.document.querySelector('.lang-switcher__label').textContent, 'EN');
});

test('site partial 晚到不能取消用户在途切换', async () => {
  const h = harness({ withSite: true, withPartials: true });
  await boot(h);
  const pending = h.api.setLang('zh');
  h.partials();
  await flush();
  h.settle('zh');
  assert.equal(await pending, true);
  committed(h, 'zh');
  assert.equal(h.document.querySelector('.lang-switcher__label').textContent, '中文');
});

for (const options of [
  { storage: { theme: 'light' } }, { storageReadThrows: true, storageWriteThrows: true }, { storageGetterThrows: true },
]) {
  test(`site.js theme 安全读取和切换：${Object.keys(options).join('+')}`, async () => {
    const h = harness({ ...options, autoRun: false, withSite: true, before: h => h.append('<button class="theme-toggle"></button>') });
    await flush();
    const first = options.storage?.theme === 'light' ? 'light' : 'dark';
    assert.equal(h.document.documentElement.getAttribute('data-theme'), first);
    assert.doesNotThrow(() => h.window.toggleTheme());
    assert.equal(h.document.documentElement.getAttribute('data-theme'), first === 'light' ? 'dark' : 'light');
    assert.match(h.document.querySelector('.theme-toggle').innerHTML, /<svg/);
    assert.doesNotThrow(() => h.window.toggleTheme());
    assert.equal(h.document.documentElement.getAttribute('data-theme'), first);
  });
}

test('缺失翻译保留原文，t 查询与可信 inline markup 正常', async () => {
  const h = await boot(harness());
  assert.equal(h.document.querySelector('#missing').textContent, '保留原文');
  assert.equal(h.api.t('test.text'), 'English body');
  assert.equal(h.api.t('missing.key'), 'missing.key');
  assert.equal(h.document.querySelector('[data-i18n="test.markup"]').innerHTML, '<strong>English</strong>');
});

for (const lang of ['en', 'zh']) {
  test(`首次 ${lang} 字典失败显示双语 alert，点击重试成功后隐藏并清除错误标记`, async () => {
    const h = harness({ url: `${origin}/about/?lang=${lang}` });
    const ready = readyPromise(h);
    h.settle(lang, 'failure');
    assert.equal(await ready, false);
    const banner = h.document.getElementById('i18n-load-error');
    assert.ok(banner, '首次失败必须有可见错误提示');
    assert.equal(banner.getAttribute('role'), 'alert');
    assert.equal(banner.hidden, false);
    assert.equal(h.document.documentElement.getAttribute('data-i18n-error'), 'load');
    const zh = banner.querySelector('span[lang="zh-CN"]');
    const en = banner.querySelector('span[lang="en"]');
    assert.ok(zh, '中文提示需声明 lang=zh-CN');
    assert.ok(en, '英文提示需声明 lang=en');
    assert.match(zh.textContent, /\p{Script=Han}/u);
    assert.match(en.textContent, /[A-Za-z]/);
    const retry = banner.querySelector('button');
    assert.ok(retry, '必须提供重试按钮');
    assert.equal(retry.getAttribute('type'), 'button');
    assert.match(retry.textContent, /重试/);
    assert.match(retry.textContent, /retry/i);
    assert.equal(retry.disabled, false);
    retry.dispatchEvent({ type: 'click' });
    assert.equal(h.pending(lang).length, 1, '点击重试应重新加载失败的字典');
    h.settle(lang);
    await flush();
    committed(h, lang);
    assert.equal(banner.hidden, true);
    assert.equal(h.document.documentElement.hasAttribute('data-i18n-error'), false);
    assert.equal(h.document.querySelectorAll('#i18n-load-error').length, 1);
    assert.equal(h.api.ready, ready, '重试不能替换初始 ready Promise');
    assert.equal(await ready, false, '初始失败结果不能在重试后改报成功');
  });
}

test('连续两次字典失败后仍可点击重试，不重复创建 banner', async () => {
  const h = harness();
  h.settle('en', 'failure');
  assert.equal(await readyPromise(h), false);
  const banner = h.document.getElementById('i18n-load-error');
  assert.ok(banner);
  banner.querySelector('button').dispatchEvent({ type: 'click' });
  h.settle('en', 'http');
  await flush();
  assert.equal(h.api.current, null);
  assert.equal(h.document.getElementById('i18n-load-error'), banner);
  assert.equal(h.document.querySelectorAll('#i18n-load-error').length, 1);
  assert.equal(banner.hidden, false);
  assert.equal(h.document.documentElement.getAttribute('data-i18n-error'), 'load');
  const retry = banner.querySelector('button');
  assert.ok(retry);
  assert.equal(retry.disabled, false, '上次失败不能导致重试按钮永久禁用');
  retry.dispatchEvent({ type: 'click' });
  assert.equal(h.pending('en').length, 1, '再次点击必须触发请求');
  h.settle('en');
  await flush();
  committed(h, 'en');
  assert.equal(h.requests.filter(request => request.lang === 'en').length, 3);
  assert.equal(h.document.getElementById('i18n-load-error'), banner);
  assert.equal(h.document.querySelectorAll('#i18n-load-error').length, 1);
  assert.equal(banner.hidden, true);
  assert.equal(h.document.documentElement.hasAttribute('data-i18n-error'), false);
});

for (const order of ['latest-pending', 'latest-committed']) {
  test(`旧请求失败不显示 banner 或触发 error 事件：${order}`, async () => {
    const h = harness();
    const old = readyPromise(h);
    const errors = [];
    h.window.addEventListener('i18n:error', event => errors.push(event.detail));
    const latest = h.api.setLang('zh');
    if (order === 'latest-committed') {
      h.settle('zh');
      assert.equal(await latest, true);
    }
    h.settle('en', 'failure');
    assert.equal(await old, false);
    await flush();
    assert.equal(h.document.getElementById('i18n-load-error'), null);
    assert.equal(h.document.documentElement.hasAttribute('data-i18n-error'), false);
    assert.deepEqual(errors, []);
    if (order === 'latest-pending') {
      h.settle('zh');
      assert.equal(await latest, true);
    }
    committed(h, 'zh');
    assert.equal(h.document.getElementById('i18n-load-error'), null);
  });
}

test('首次语言失败后用户点击另一语言选项，成功清除原 banner', async () => {
  const h = harness({ before: h => h.append(read('assets/partials/header.html')) });
  h.settle('en', 'failure');
  assert.equal(await readyPromise(h), false);
  const banner = h.document.getElementById('i18n-load-error');
  assert.ok(banner);
  assert.equal(banner.hidden, false);
  const option = h.document.querySelector('.lang-switcher__item[data-lang="zh"]');
  assert.ok(option);
  option.dispatchEvent({ type: 'click' });
  assert.equal(h.pending('zh').length, 1);
  h.settle('zh');
  await flush();
  committed(h, 'zh');
  assert.equal(h.document.getElementById('i18n-load-error'), banner);
  assert.equal(banner.hidden, true);
  assert.equal(h.document.documentElement.hasAttribute('data-i18n-error'), false);
  assert.equal(h.document.querySelectorAll('#i18n-load-error').length, 1);
});

test('URL 白名单不把 /aboutindex.html 错认成 /about/index.html', async () => {
  const excluded = '/aboutindex.html?lang=zh&keep=1#details';
  const h = await boot(harness({ before: h => h.append(
    `<a id="near-index" href="${excluded}">非白名单</a><a id="valid-index" href="/about/index.html?keep=1#details">公开页面</a>`,
  ) }));
  assert.equal(h.document.querySelector('#near-index').getAttribute('href'), excluded);
  const allowed = new URL(h.document.querySelector('#valid-index').href);
  assert.equal(allowed.searchParams.get('lang'), 'en');
  assert.equal(allowed.searchParams.get('keep'), '1');
  assert.equal(allowed.hash, '#details');
  const pending = h.api.setLang('zh');
  h.settle('zh');
  assert.equal(await pending, true);
  assert.equal(h.document.querySelector('#near-index').getAttribute('href'), excluded);
});

for (const mode of ['push', 'replace']) {
  test(`history ${mode} 与 assign 同时抛错时返回 false，且无未处理拒绝`, { timeout: 2000 }, async t => {
    const unhandled = [];
    const onUnhandled = reason => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    t.after(() => process.off('unhandledRejection', onUnhandled));
    const h = harness({
      historyThrows: true, assignThrows: true,
      url: mode === 'push' ? `${origin}/about/?lang=en&q=1#x` : `${origin}/about/?q=1#x`,
    });
    let pending;
    let before;
    if (mode === 'push') {
      await boot(h);
      before = snapshot(h);
      pending = h.api.setLang('zh');
      h.settle('zh');
    } else {
      before = snapshot(h);
      pending = readyPromise(h);
      h.settle('en');
    }
    assert.equal(await pending, false);
    await flush();
    assert.deepEqual(snapshot(h), before, '双重导航异常仍不得提交新 UI');
    assert.equal(h.assigned.length, 1, 'history 失败后仍需尝试 assign');
    const destination = new URL(h.assigned[0]);
    assert.equal(destination.origin, origin);
    assert.equal(destination.searchParams.get('lang'), mode === 'push' ? 'zh' : 'en');
    assert.equal(destination.searchParams.get('q'), '1');
    assert.equal(destination.hash, '#x');
    assert.deepEqual(unhandled, []);
    // 事件处理器不消费返回的 Promise，仍不能遗留异步拒绝。
    h.navigate(`${origin}/about/?lang=en&lang=zh&q=event#event`);
    const eventState = snapshot(h);
    h.event('popstate');
    await flush();
    assert.deepEqual(snapshot(h), eventState);
    assert.equal(h.assigned.length, 2);
    assert.deepEqual(unhandled, []);
  });
}

test('10 个公开页面 head-boot 缓存版本统一为 20261215', () => {
  assert.equal(publicPages.length, 10);
  for (const file of publicPages) {
    const scriptTags = [...read(file).matchAll(/<script\b[^>]*\bsrc=["']([^"']*head-boot\.js[^"']*)["'][^>]*>/g)];
    assert.equal(scriptTags.length, 1, `${file} 应只有一个 head-boot`);
    assert.equal(new URL(scriptTags[0][1], origin).searchParams.get('v'), '20261215', file);
  }
});

test('head-boot 注入的主 runtime/cache 版本与公开页面一致', () => {
  const h = harness({ autoRun: false });
  let output = '';
  h.document.write = html => { output += html; };
  h.run('head');
  for (const file of ['i18n.js', 'site.js']) {
    const src = [...output.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/g)]
      .map(match => new URL(decode(match[1]), origin)).find(url => url.pathname.endsWith(`/${file}`));
    assert.ok(src, `head-boot 必须加载 ${file}`);
    assert.equal(src.searchParams.get('v'), '20261215', file);
  }
  const css = output.match(/href=["']([^"']*global\.css[^"']*)["']/)?.[1];
  assert.ok(css);
  assert.equal(new URL(decode(css), origin).searchParams.get('v'), '20261215');
});

test('test:i18n 集成 package、CI 与生产 preflight', () => {
  const packageJson = JSON.parse(read('package.json'));
  assert.match(packageJson.scripts['test:i18n'] || '', /node\s+--test\s+scripts\/test-i18n\.mjs/);
  const workflow = read('.github/workflows/validate.yml').split('\n').filter(line => !line.trim().startsWith('#')).join('\n');
  assert.match(workflow, /npm\s+run\s+test:i18n\b/, 'CI 必须执行 i18n 回归测试');
  const preflight = read('scripts/release.py').match(/^def preflight\([^\n]*\):\n([\s\S]*?)(?=^def |$(?![\s\S]))/m)?.[1];
  assert.ok(preflight, '应找到实际生产 preflight 函数');
  const commands = preflight.split('\n').filter(line => !line.trim().startsWith('#')).join('\n');
  assert.match(commands, /command\(\[\s*['"]npm['"]\s*,\s*['"]run['"]\s*,\s*['"]test:i18n['"]\s*\]\)/, '生产 preflight 必须执行 i18n 回归测试');
});
