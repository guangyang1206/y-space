import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const previewPath = new URL('../demos/model-router/preview.js', import.meta.url);
const source = readFileSync(previewPath, 'utf8');
const html = readFileSync(new URL('../demos/model-router/index.html', import.meta.url), 'utf8');
const base = 'https://demo.test/site/demos/model-router/index.html';

// 只模拟脚本使用的 DOM 和事件接口，不代替真实浏览器布局与导航测试。
function boot(search = '', { state = { owner: 'demo', nested: { position: 7 } }, failHistory = [], reducedMotion = false } = {}) {
  let address = new URL(search, base);
  const assignments = [], writes = [], configurations = [], frames = new Map();
  let frameId = 0;

  class Events {
    listeners = new Map();
    addEventListener(type, handler) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(handler);
    }
    emit(type, detail = {}) {
      const event = { type, target: this, ...detail };
      for (const handler of this.listeners.get(type) || []) handler(event);
      this[`on${type}`]?.(event);
    }
  }
  class Element extends Events {
    constructor(tag, attributes = {}) {
      super();
      this.tagName = tag.toUpperCase();
      this.attributes = new Map();
      this.dataset = {};
      this.children = [];
      this.style = {};
      this.textContent = '';
      this.value = '';
      for (const [name, value] of Object.entries(attributes)) this.setAttribute(name, value);
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
      if (name.startsWith('data-')) this.dataset[name.slice(5)] = String(value);
    }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    removeAttribute(name) { this.attributes.delete(name); }
    get href() { return new URL(this.getAttribute('href'), address).href; }
    set href(value) { this.setAttribute('href', value); }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    querySelectorAll(tag) {
      return this.children.flatMap(child => [
        ...(child.tagName === tag.toUpperCase() ? [child] : []),
        ...child.querySelectorAll(tag),
      ]);
    }
  }

  const all = [...html.matchAll(/<([a-z][\w-]*)([^<>]*)>/gi)].map(([, tag, raw]) => {
    const attributes = Object.fromEntries([...raw.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)].map(([, key, value]) => [key, value ?? '']));
    return new Element(tag, attributes);
  });
  const ids = new Map(all.filter(node => node.getAttribute('id')).map(node => [node.getAttribute('id'), node]));
  const get = id => ids.get(id);
  const anchors = all.filter(node => node.tagName === 'A');
  const document = Object.assign(new Events(), {
    documentElement: all.find(node => node.tagName === 'HTML'),
    hidden: false,
    title: '',
    getElementById: get,
    querySelector(selector) {
      if (selector === 'meta[name="description"]') return all.find(node => node.tagName === 'META' && node.getAttribute('name') === 'description');
      if (selector === '.brand') return get('home');
      throw new Error(`未模拟的选择器：${selector}`);
    },
    querySelectorAll(selector) {
      if (selector === '[data-copy]') return all.filter(node => node.getAttribute('data-copy'));
      if (selector === 'a' || selector === 'a[href]') return anchors;
      throw new Error(`未模拟的选择器：${selector}`);
    },
    createElement: tag => new Element(tag),
    createTextNode(text) { const node = new Element('#text'); node.textContent = text; return node; },
  });
  get('viewport').clientWidth = 640;
  get('scenario').options = [new Element('option'), new Element('option')];
  get('frame').contentWindow = { RouterScene: { configure: config => configurations.push({ ...config }) } };
  const data = { duration: 36, stepDuration: 4.5 };
  for (const lang of ['zh', 'en']) {
    data[lang] = {
      steps: Array.from({ length: 8 }, (_, index) => [`${lang} 步骤 ${index}`, `${lang} 说明 ${index}`]),
      successSteps: Array.from({ length: 8 }, (_, index) => [`${lang} 成功 ${index}`, `${lang} 成功说明 ${index}`]),
      nodes: Array.from({ length: 6 }, (_, index) => `${lang} 节点 ${index}`),
    };
  }
  const window = Object.assign(new Events(), { RouterFlowData: data });
  const media = Object.assign(new Events(), { matches: reducedMotion });
  const location = {
    get href() { return address.href; },
    get search() { return address.search; },
    get origin() { return address.origin; },
    assign(value) {
      const target = new URL(value, address);
      assert.equal(target.origin, address.origin, '兜底导航必须同源');
      assignments.push(target.href);
    },
  };
  const entries = [{ url: address.href, state }];
  let cursor = 0;
  const history = {
    get state() { return entries[cursor].state; },
    get length() { return entries.length; },
    back() {
      if (cursor === 0) return;
      address = new URL(entries[--cursor].url);
      window.emit('popstate', { state: history.state });
    },
    forward() {
      if (cursor === entries.length - 1) return;
      address = new URL(entries[++cursor].url);
      window.emit('popstate', { state: history.state });
    },
  };
  for (const method of ['pushState', 'replaceState']) {
    history[method] = (nextState, title, href) => {
      writes.push({ method, state: nextState, title, href, renderedLang: document.documentElement.lang, home: get('home').href });
      if (failHistory.includes(method)) throw new Error('模拟 history 写入失败');
      const next = new URL(href, address);
      assert.equal(next.origin, address.origin);
      const entry = { url: next.href, state: nextState };
      if (method === 'pushState') entries.splice(++cursor, entries.length, entry);
      else entries[cursor] = entry;
      address = next;
    };
  }
  vm.runInNewContext(source, {
    window, document, location, history, URL, URLSearchParams,
    matchMedia: () => media,
    ResizeObserver: class { constructor(callback) { this.callback = callback; } observe() { this.callback(); } },
    performance: { now: () => 1000 },
    requestAnimationFrame(callback) { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame(id) { frames.delete(id); },
  }, { filename: previewPath.pathname });
  return {
    window, document, get, anchors, location, history, writes, assignments, configurations, frames, media,
    click: id => get(id).emit('click'),
    state: () => ({ ...window.RouterDemo.state }),
    url: () => new URL(location.href),
    setAddress(value) { address = new URL(value, address); },
    frame(now) {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach(callback => callback(now));
    },
  };
}

for (const [search, lang, replace] of [
  ['', 'zh', true],
  ['?lang=', 'zh', true],
  ['?lang=fr', 'zh', true],
  ['?lang=EN', 'zh', true],
  ['?lang=zh', 'zh', false],
  ['?lang=en', 'en', false],
]) {
  test(`启动读取语言 ${search || '无参数'}`, () => {
    const app = boot(search);
    assert.equal(app.state().lang, lang);
    assert.equal(app.url().searchParams.get('lang'), lang);
    assert.equal(app.document.documentElement.lang, lang === 'zh' ? 'zh-CN' : 'en');
    assert.equal(app.writes.length, Number(replace));
    if (replace) assert.equal(app.writes[0].method, 'replaceState');
    assert.equal(app.history.length, 1);
    assert.equal(app.state().playing, false);
    assert.equal(app.configurations.at(-1).lang, lang);
  });
}

test('启动 replace 保留主题、重复 query、hash 和 history.state', () => {
  const state = { marker: ['existing'], nested: { value: 3 } };
  const app = boot('?theme=dark&tag=a&tag=b&return=%2Fdocs%3Fx%3D1#details', { state });
  assert.equal(app.state().theme, 'dark');
  assert.deepEqual(app.url().searchParams.getAll('tag'), ['a', 'b']);
  assert.equal(app.url().searchParams.get('return'), '/docs?x=1');
  assert.equal(app.url().hash, '#details');
  assert.equal(app.url().pathname, '/site/demos/model-router/index.html');
  assert.equal(app.history.state, state);
  assert.equal(app.writes[0].state, state);
  assert.equal(app.writes[0].renderedLang, 'zh-CN');
});

test('语言切换在 localize 成功后 push，保留 URL 的其他字段和 state', () => {
  const state = { retained: true };
  const app = boot('?lang=zh&theme=dark&tag=a&tag=b&empty=&q=%E4%B8%AD%E6%96%87#flow', { state });
  app.click('lang');
  assert.equal(app.state().lang, 'en');
  assert.equal(app.document.title, 'Model routing · Flow study — YSpace');
  assert.equal(app.writes.length, 1);
  assert.equal(app.writes[0].method, 'pushState');
  assert.equal(app.writes[0].renderedLang, 'en');
  assert.equal(new URL(app.writes[0].home).searchParams.get('lang'), 'en');
  assert.equal(app.history.state, state);
  assert.equal(app.writes[0].state, state);
  assert.equal(app.url().searchParams.get('theme'), 'dark');
  assert.deepEqual(app.url().searchParams.getAll('tag'), ['a', 'b']);
  assert.equal(app.url().searchParams.get('empty'), '');
  assert.equal(app.url().searchParams.get('q'), '中文');
  assert.equal(app.url().hash, '#flow');
  assert.equal(app.url().pathname, '/site/demos/model-router/index.html');
  app.click('lang');
  assert.equal(app.url().searchParams.get('lang'), 'zh');
  assert.deepEqual(app.writes.map(write => write.method), ['pushState', 'pushState']);
  assert.equal(app.history.length, 3);
});

test('localize 失败时不写入语言 URL', () => {
  const app = boot('?lang=zh');
  app.get('stepbar').replaceChildren = () => { throw new Error('模拟 DOM 更新失败'); };
  assert.throws(() => app.click('lang'), /模拟 DOM 更新失败/);
  assert.equal(app.writes.length, 0);
  assert.equal(app.url().searchParams.get('lang'), 'zh');
  assert.equal(app.assignments.length, 0);
});

test('后退和前进从 URL 恢复，不新增或改写历史', () => {
  const app = boot('?theme=light&source=demo#flow');
  app.click('lang');
  app.click('lang');
  const writes = app.writes.length;
  app.history.back();
  assert.equal(app.state().lang, 'en');
  assert.equal(app.get('home').getAttribute('aria-label'), 'Back to YSpace home');
  app.history.back();
  assert.equal(app.state().lang, 'zh');
  app.history.forward();
  assert.equal(app.state().lang, 'en');
  assert.equal(app.url().searchParams.get('source'), 'demo');
  assert.equal(app.url().hash, '#flow');
  assert.equal(app.writes.length, writes);
  assert.equal(app.history.length, 3);
});

for (const event of ['popstate', 'pageshow']) {
  test(`${event} 读取当前 URL 的语言与显式主题，保留场景、时间和播放状态`, () => {
    const app = boot('?lang=zh&theme=light');
    app.get('scenario').emit('change', { target: { value: 'success' } });
    app.window.RouterDemo.seek(23);
    app.click('play');
    app.setAddress('?lang=en&theme=dark#restored');
    app.window.emit(event, { persisted: true, state: { lang: 'zh', theme: 'light' } });
    assert.deepEqual(app.state(), { lang: 'en', theme: 'dark', scenario: 'success', time: 23, playing: true, reduced: false });
    assert.equal(app.document.documentElement.dataset.theme, 'dark');
    assert.equal(app.get('theme').textContent, 'Light');
    assert.equal(app.get('active-title').textContent, 'en 成功 5');
    assert.equal(app.writes.length, 0);
    assert.equal(app.assignments.length, 0);
    app.setAddress('?lang=zh&theme=light');
    app.window.emit(event, { persisted: true });
    assert.equal(app.state().theme, 'light');
    assert.equal(app.state().lang, 'zh');
    assert.equal(app.writes.length, 0);
  });
}

test('非 BFCache pageshow 不触发恢复或历史写入', () => {
  const app = boot('?lang=zh&theme=light');
  app.setAddress('?lang=en&theme=dark');
  app.window.emit('pageshow', { persisted: false });
  assert.equal(app.state().lang, 'zh');
  assert.equal(app.state().theme, 'light');
  assert.equal(app.writes.length, 0);
});

for (const search of ['?lang=en', '?lang=en&theme=unknown']) {
  test(`恢复时未指定有效 theme 保留本地选择：${search}`, () => {
    const app = boot('?lang=zh');
    app.click('theme');
    assert.equal(app.state().theme, 'dark');
    app.setAddress(search);
    app.window.emit('popstate');
    assert.equal(app.state().theme, 'dark');
    assert.equal(app.state().lang, 'en');
    assert.equal(app.writes.length, 0);
  });
}

for (const search of ['?theme=dark', '?lang=invalid&theme=light']) {
  test(`恢复时无有效 lang 使用中文且绝不补写 URL：${search}`, () => {
    const app = boot('?lang=en');
    app.setAddress(search);
    app.window.emit('pageshow', { persisted: true });
    assert.equal(app.state().lang, 'zh');
    assert.equal(app.location.search, search);
    assert.equal(app.writes.length, 0);
  });
}

test('本地主题按钮保持原语义，切换语言不覆盖其选择或改写 theme query', () => {
  const app = boot('?lang=zh&theme=light');
  app.click('theme');
  assert.equal(app.state().theme, 'dark');
  assert.equal(app.writes.length, 0);
  app.click('lang');
  assert.equal(app.state().theme, 'dark');
  assert.equal(app.url().searchParams.get('theme'), 'light');
  assert.equal(app.get('theme').textContent, 'Light');
  app.history.back();
  assert.equal(app.state().theme, 'light');
  assert.equal(app.get('theme').textContent, '深色');
  assert.equal(app.writes.length, 1);
});

test('无 theme query 时，语言切换与历史恢复都保留本地主题选择', () => {
  const app = boot('?lang=zh');
  app.click('theme');
  app.click('lang');
  app.history.back();
  assert.equal(app.state().theme, 'dark');
  assert.equal(app.url().searchParams.has('theme'), false);
  assert.equal(app.writes.length, 1);
});

test('品牌使用可复制和新窗口打开的真实链接，href 与 aria 随语言同步', () => {
  const app = boot('?lang=zh');
  const home = app.get('home');
  assert.equal(home.tagName, 'A');
  assert.equal(home.getAttribute('class'), 'brand');
  assert.equal(home.getAttribute('href'), '../../?lang=zh');
  assert.equal(home.getAttribute('aria-label'), '返回 YSpace 首页');
  app.click('lang');
  assert.equal(home.getAttribute('href'), '../../?lang=en');
  assert.equal(new URL(home.href).pathname, '/site/');
  assert.equal(home.getAttribute('aria-label'), 'Back to YSpace home');
  assert.equal(home.listeners.get('click'), undefined);
  assert.equal(home.onclick, undefined);
  app.history.back();
  assert.equal(home.getAttribute('href'), '../../?lang=zh');
  assert.equal(home.getAttribute('aria-label'), '返回 YSpace 首页');
});

test('PNG、JSON 下载和外部 SDK 链接不追加 lang 或改写属性', () => {
  const app = boot('?lang=zh');
  const links = app.anchors.filter(link => link !== app.get('home'));
  const snapshot = links.map(link => [...link.attributes]);
  assert.equal(links.length, 5);
  assert.deepEqual(links.slice(0, 3).map(link => link.getAttribute('href')), ['poster-zh.png', 'poster-en.png', 'verified-traces.json']);
  assert.ok(links.slice(0, 3).every(link => link.getAttribute('download') === ''));
  assert.ok(links.slice(3).every(link => link.getAttribute('href').startsWith('https://github.com/')));
  app.click('lang');
  app.click('theme');
  app.history.back();
  app.window.emit('pageshow', { persisted: true });
  assert.deepEqual(links.map(link => [...link.attributes]), snapshot);
  assert.ok(links.every(link => !new URL(link.href).searchParams.has('lang')));
});

test('语言切换仍暂停播放，但保留时间、场景、主题和步骤操作', () => {
  const app = boot('?lang=zh&theme=dark');
  app.get('scenario').emit('change', { target: { value: 'success' } });
  app.window.RouterDemo.seek(21);
  app.click('play');
  app.frame(2000);
  assert.equal(app.state().time, 22);
  assert.equal(app.state().playing, true);
  app.click('lang');
  assert.deepEqual(app.state(), { lang: 'en', theme: 'dark', scenario: 'success', time: 22, playing: false, reduced: false });
  assert.equal(app.frames.size, 0);
  assert.equal(app.get('play').textContent, 'Play demo');
  assert.equal(app.get('stepbar').children.length, 8);
  app.get('stepbar').children[6].emit('click');
  assert.equal(app.state().time, 27.15);
  assert.equal(app.get('active-title').textContent, 'en 成功 6');
  assert.equal(app.writes.length, 1);
});

test('pagehide 暂停后 BFCache 恢复不自动播放或改写历史', () => {
  const app = boot('?lang=en');
  app.click('play');
  app.window.emit('pagehide');
  assert.equal(app.state().playing, false);
  app.setAddress('?lang=zh&theme=dark');
  app.window.emit('pageshow', { persisted: true });
  assert.equal(app.state().playing, false);
  assert.equal(app.state().lang, 'zh');
  assert.equal(app.state().theme, 'dark');
  assert.equal(app.writes.length, 0);
});

test('减少动态时仍使用下一步而不连续播放', () => {
  const app = boot('?lang=en', { reducedMotion: true });
  app.click('play');
  assert.equal(app.state().time, 4.65);
  assert.equal(app.state().playing, false);
  app.click('lang');
  assert.equal(app.get('play').textContent, '下一步');
  assert.equal(app.state().time, 4.65);
  assert.equal(app.frames.size, 0);
});

for (const method of ['replaceState', 'pushState']) {
  test(`${method} 失败时使用同源 location.assign，不伪造 URL 写入成功`, () => {
    const initial = method === 'replaceState' ? '?lang=invalid&theme=dark&next=https%3A%2F%2Fevil.test%2F#flow' : '?lang=zh&theme=dark&next=https%3A%2F%2Fevil.test%2F#flow';
    const app = boot(initial, { failHistory: [method] });
    if (method === 'pushState') app.click('lang');
    assert.equal(app.assignments.length, 1);
    const target = new URL(app.assignments[0]);
    assert.equal(target.origin, new URL(base).origin);
    assert.equal(target.pathname, new URL(base).pathname);
    assert.equal(target.searchParams.get('lang'), method === 'replaceState' ? 'zh' : 'en');
    assert.equal(target.searchParams.get('theme'), 'dark');
    assert.equal(target.searchParams.get('next'), 'https://evil.test/');
    assert.equal(target.hash, '#flow');
    assert.equal(app.location.search, initial.slice(0, initial.indexOf('#')));
    assert.equal(app.history.length, 1);
    assert.equal(app.writes.length, 1);
    assert.equal(app.writes[0].method, method);
  });
}

for (const state of [null, false, 0, 'existing']) {
  test(`history.state 原值保留：${JSON.stringify(state)}`, () => {
    const app = boot('', { state });
    app.click('lang');
    assert.equal(app.history.state, state);
    assert.ok(app.writes.every(write => write.state === state));
  });
}

test('HTML 只为 preview.js 设置指定缓存参数，frame 与数据脚本保持原路径', () => {
  assert.match(html, /<script src="preview\.js\?v=20261215" defer><\/script>/);
  assert.match(html, /<script src="flow-data\.js" defer><\/script>/);
  assert.match(html, /<iframe id="frame" src="scene-preview\.html"/);
  assert.match(html, /<a class="brand" id="home" href="\.\.\/\.\.\/\?lang=zh" aria-label="返回 YSpace 首页">YSPACE <small>FLOW STUDY \/ 01<\/small><\/a>/);
  assert.match(html, /\.brand\{color:var\(--fg\);text-decoration:none;font-size:19px;/);
});
