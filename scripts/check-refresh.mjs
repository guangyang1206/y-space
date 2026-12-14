import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(resolve(root, path), 'utf8');
const dictionaries = ['zh', 'en'].map(lang => JSON.parse(read(`assets/i18n/${lang}.json`)));
const get = (dict, path) => path.split('.').reduce((value, key) => value?.[key], dict);
const pages = ['index.html', 'projects/index.html', 'blog/index.html', 'about/index.html'];
const errors = [];
let translations = 0;
for (const file of pages) {
  const html = read(file);
  for (const [, key] of html.matchAll(/data-i18n="([^"]+)"/g)) {
    dictionaries.forEach((dict, i) => {
      if (typeof get(dict, key) !== 'string') errors.push(`${file}: missing ${['zh', 'en'][i]} ${key}`);
    });
    translations++;
  }
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  if (new Set(ids).size !== ids.length) errors.push(`${file}: duplicate IDs`);
  for (const [, href] of html.matchAll(/href="(\/[^"?#]*)(?:[?#][^"]*)?"/g)) {
    const path = href.endsWith('/') ? `${href}index.html` : href;
    if (!existsSync(resolve(root, `.${path}`))) errors.push(`${file}: missing internal link ${href}`);
  }
}
assert.equal(errors.length, 0, errors.join('\n'));
const blog = read('blog/index.html');
const links = [...blog.matchAll(/href="(https:\/\/yeranyang\.cn\/articles\/ai\/[^" ]+\/article-full\.html)"/g)].map(match => match[1]);
assert.equal(links.length, 5, 'Expected five curated external articles');
assert.equal(new Set(links).size, 5, 'Curated articles must be unique');
const dates = [...blog.matchAll(/datetime="(\d{4}-\d{2}-\d{2})"/g)].map(match => match[1]).slice(0, 5);
assert.deepEqual(dates, [...dates].sort().reverse(), 'Curated dates must be descending');
// Original-language metadata must not prevent localized display titles.
const postKeys = Object.keys(dictionaries[0].blog.posts);
for (const key of postKeys) {
  const zhTitle = get(dictionaries[0], `blog.posts.${key}.title`);
  const enTitle = get(dictionaries[1], `blog.posts.${key}.title`);
  assert.match(zhTitle, /\p{Script=Han}/u, `${key}: Chinese title missing`);
  assert.equal(typeof enTitle, 'string', `${key}: English title missing`);
  assert.ok(enTitle.trim(), `${key}: English title empty`);
  assert.notEqual(enTitle, zhTitle, `${key}: English title must be translated`);
  assert.doesNotMatch(enTitle, /\p{Script=Han}/u, `${key}: Chinese-only title in English dictionary`);
}
function checkPostHeading(attributes, fallback, file) {
  const key = attributes.match(/data-i18n="(blog\.posts\.[^.]+\.title)"/)?.[1];
  assert.ok(key, `${file}: article heading needs a shared translation key`);
  assert.doesNotMatch(attributes, /\blang\s*=/i, `${file}: translated heading must inherit page language`);
  assert.equal(fallback, get(dictionaries[0], key), `${file}: preserve original Chinese fallback`);
  return key;
}
const blogHeadings = [...blog.matchAll(/<h3\b([^>]*)>([^<]*)<\/h3>/g)];
assert.equal(blogHeadings.length, postKeys.length, 'Every Blog article needs a localized heading');
const blogTitleKeys = blogHeadings.map(([, attributes, fallback]) => checkPostHeading(attributes, fallback, 'blog/index.html'));
assert.deepEqual([...blogTitleKeys].sort(), postKeys.map(key => `blog.posts.${key}.title`).sort());
const homeHeadings = [...read('index.html').matchAll(/<a\b[^>]*class="writing-item"[^>]*>[\s\S]*?<h3\b([^>]*)>([^<]*)<\/h3>/g)];
assert.equal(homeHeadings.length, 3, 'Expected three homepage article links');
const homeTitleKeys = homeHeadings.map(([, attributes, fallback]) => checkPostHeading(attributes, fallback, 'index.html'));
assert.deepEqual(homeTitleKeys, ['php', 'workflow', 'deploy'].map(key => `blog.posts.${key}.title`));
assert.match(dictionaries[0].blog.language.chinese, /中文/);
assert.match(dictionaries[1].blog.language.chinese, /Chinese/);
const project = read('projects/index.html');
assert.match(project, /id="skills"/);
assert.match(project, /id="open-ground"/);
assert.doesNotMatch(project, /github\.com\/guangyang1206\/open-ground/);
for (const key of ['pause', 'resume']) dictionaries.forEach(dict => assert.ok(get(dict, `home.motion.${key}`)));
assert.equal(JSON.parse(read('package.json')).devDependencies.three, '0.180.0');
for (const file of ['three.module.min.js', 'three.core.min.js', 'LICENSE']) {
  assert.equal(read(`assets/vendor/three/${file}`), read(`node_modules/three/${file === 'LICENSE' ? '' : 'build/'}${file}`), `Three.js vendor file changed: ${file}`);
}
// Catch broken inherited translations on the remaining public pages as well.
function scan(dir) {
  for (const entry of readdirSync(resolve(root, dir), { withFileTypes: true })) {
    if (['node_modules', '.git', 'lessons', 'tools'].includes(entry.name)) continue;
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) scan(path);
    else if (extname(path) === '.html') {
      for (const [, key] of read(path).matchAll(/data-i18n="([^"]+)"/g)) {
        dictionaries.forEach((dict, i) => assert.equal(typeof get(dict, key), 'string', `${path}: missing ${['zh', 'en'][i]} ${key}`));
      }
    }
  }
}
scan('.');
console.log(`PASS: ${pages.length} updated pages, ${translations} bilingual bindings, local links and IDs, 5 curated articles, 7 bilingual Blog titles, 3 shared homepage titles, Chinese fallbacks/dates, original-language labels, honest project links, vendored Three.js integrity, inherited translations.`);
