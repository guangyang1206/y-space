(() => {
  'use strict';
  const D = window.RouterFlowData;
  let lang = document.documentElement.lang.startsWith('en') ? 'en' : 'zh';
  let scenario = 'fallback';
  let time = 0;
  const root = document.getElementById('scene');
  root.innerHTML = `<div class="brand">YSPACE <span>ENGINEERING NOTES / 01</span></div>
    <div id="badge"></div><h1 id="title"></h1><p id="subtitle"></p><div id="scope"></div>
    <div class="canvas"></div>
    <svg class="links" viewBox="0 0 1280 720" aria-hidden="true">
      <defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1 1L9 5L1 9" fill="none" stroke="var(--line)" stroke-width="1.6"/></marker></defs>
      <path class="wire" id="w1" d="M264 306H306" marker-end="url(#arrow)"/>
      <path class="wire" id="w2" d="M546 306H590" marker-end="url(#arrow)"/>
      <path class="wire" id="w3" d="M840 306H892" marker-end="url(#arrow)"/>
      <path class="wire" id="w4" d="M1045 368V422" marker-end="url(#arrow)"/>
      <path class="wire" id="w5" d="M871 447H865Q858 447 858 456V477H840" marker-end="url(#arrow)"/>
      <path class="wire" id="w6" d="M590 480H546" marker-end="url(#arrow)"/>
      <path class="wire optional" id="w7" d="M930 368V397H304V424" marker-end="url(#arrow)"/>
      <path class="ink" id="ink"/><circle id="dot" r="6" cx="264" cy="306"/>
    </svg>
    <div class="node" id="request"><span class="num">01 / INPUT</span><div class="label"></div><div class="meta"></div></div>
    <div class="node" id="filter"><span class="num">02 / FILTER</span><div class="label"></div><div class="meta"></div></div>
    <div class="node" id="rank"><span class="num">03 / RANK</span><div class="label"></div><div class="meta"></div></div>
    <div class="node" id="primary"><span class="num">04 / ATTEMPT 1</span><div class="label"></div><div class="meta"></div></div>
    <div class="node" id="fallback"><span class="num">05 / ATTEMPT 2</span><div class="label"></div><div class="meta"></div></div>
    <div class="node" id="result"><span class="num">06 / RETURN</span><div class="label"></div><div class="meta"></div></div>
    <div id="gate"><div id="gate-label"></div><p id="stop"></p></div>
    <div class="pathlabel" id="direct"></div><div id="reason"></div><div id="trace"></div>
    <div class="chapter"><div class="count" id="count"></div><div class="caption"><h2 id="step-title"></h2><p id="step-desc"></p></div></div>
    <div id="foot"></div><div class="progress"><div id="progress"></div></div>`;
  const ids = ['request', 'filter', 'rank', 'primary', 'fallback', 'result'];
  const el = id => document.getElementById(id);
  const paths = Array.from({ length: 7 }, (_, i) => el(`w${i + 1}`));
  const lengths = paths.map(p => p.getTotalLength());
  function copy() {
    const d = D[lang];
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.title = lang === 'zh' ? '模型路由流程演示' : 'Model routing flow';
    for (const key of ['title', 'subtitle', 'badge', 'scope', 'direct', 'stop']) el(key).textContent = d[key];
    el('gate-label').textContent = d.retry;
    el('foot').textContent = d.note;
    ids.forEach((id, i) => { el(id).querySelector('.label').textContent = d.nodes[i]; el(id).querySelector('.meta').textContent = d.subs[i]; });
  }
  function stepInfo(t) {
    const i = Math.min(7, Math.floor(Math.max(0, t) / D.stepDuration));
    return { i, text: scenario === 'success' && i >= 4 ? D[lang].successSteps[i] : D[lang].steps[i] };
  }
  function draw(t) {
    time = Math.max(0, Math.min(D.duration, t));
    const { i, text } = stepInfo(time);
    const p = (time % D.stepDuration) / D.stepDuration;
    ids.forEach(id => el(id).className = 'node');
    const active = i < 4 ? ids[i] : scenario === 'success' ? 'result' : i === 4 ? 'primary' : i === 5 ? 'fallback' : 'result';
    el(active).classList.add('active');
    ids.slice(0, Math.min(i, 4)).forEach(id => el(id).classList.add('done'));
    if (i >= 4 && scenario === 'fallback') el('primary').classList.add('error');
    if (i >= 6 && scenario === 'fallback') el('fallback').classList.add('done');
    el('primary').querySelector('.meta').textContent = i >= 4 ? scenario === 'fallback' ? 'AR_PROVIDER_TIMEOUT' : 'demo/primary · success' : D[lang].subs[3];
    el('reason').textContent = i >= 1 ? 'demo/no-tools → skipped' : '';
    el('gate-label').classList.toggle('active', scenario === 'fallback' && (i === 4 || i === 5));
    el('fallback').style.opacity = scenario === 'success' && i >= 4 ? '.42' : '1';
    el('gate').style.opacity = scenario === 'success' && i >= 4 ? '.42' : '1';
    el('trace').textContent = i >= (scenario === 'success' ? 4 : 6) ? scenario === 'success' ? 'status: success  |  chosenModel: demo/primary\nattempts: 1 success' : 'status: fallback_success  |  chosenModel: demo/fallback\nattempts: failed → success (2 total)' : '';
    el('count').textContent = String(i + 1).padStart(2, '0');
    el('step-title').textContent = text[0];
    el('step-desc').textContent = text[1];
    const entrance = Math.min(1, p * 6);
    el('count').style.opacity = String(.5 + .5 * entrance);
    el('progress').style.transform = `scaleX(${time / D.duration})`;
    let pathIndex = i >= 1 && i <= 3 ? i - 1 : i === 4 ? scenario === 'success' ? 6 : 3 : i === 5 && scenario === 'fallback' ? 4 : i === 6 && scenario === 'fallback' ? 5 : -1;
    const ink = el('ink'), dot = el('dot');
    if (pathIndex < 0) { ink.style.opacity = '0'; dot.style.opacity = '0'; }
    else {
      const path = paths[pathIndex], length = lengths[pathIndex];
      const progress = Math.min(1, p * 2.5);
      ink.setAttribute('d', path.getAttribute('d'));
      ink.style.strokeDasharray = String(length);
      ink.style.strokeDashoffset = String(length * (1 - progress));
      ink.style.opacity = '1';
      const pos = path.getPointAtLength(length * progress);
      dot.setAttribute('cx', pos.x); dot.setAttribute('cy', pos.y); dot.style.opacity = progress >= 1 ? '0' : '1';
    }
    return { time, step: i, title: text[0], description: text[1], scenario, lang };
  }
  copy(); draw(0);
  window.RouterScene = {
    render: draw,
    configure(options = {}) {
      if (options.lang === 'zh' || options.lang === 'en') lang = options.lang;
      if (options.scenario === 'success' || options.scenario === 'fallback') scenario = options.scenario;
      if (options.theme === 'dark' || options.theme === 'light') document.body.dataset.theme = options.theme;
      copy(); return draw(options.time ?? time);
    },
    get state() { return { ...stepInfo(time), time, lang, scenario }; },
  };
  // The rendering clock belongs to HyperFrames, never to the composition.
  if (window.__hyperframes?.registerFrameSource) {
    window.__hyperframes.registerFrameSource({ element: root, ready: document.fonts.ready, render: t => draw(t) });
  } else {
    window.addEventListener('hf-seek', event => draw(event.detail.time));
  }
})();
