(() => {
  'use strict';
  const D = window.RouterFlowData;
  const $ = id => document.getElementById(id);
  const query = new URLSearchParams(location.search);
  let lang = query.get('lang') === 'en' ? 'en' : 'zh';
  let theme = query.get('theme') === 'dark' ? 'dark' : 'light';
  let scenario = 'fallback', time = 0, playing = false, raf = 0, lastTime = 0, lastStep = -1;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const copy = {
    zh: { heading:'模型路由，不止一次选择。', intro:'从请求约束到候选排序，再到超时回退。用一条可追踪的路径，解释一次调用。', badge:'SDK 验证 · 离线模拟', scenario:'场景', timeline:'36 秒是演示时长，不是请求延迟。默认不自动播放，可逐步查看。', boundaryTitle:'这段演示说明什么', boundary:'模拟模型名称与输入，实际执行项目 SDK 的路由逻辑；不调用线上模型，不展示虚构的成本、延迟或评测分数。本片未配置缓存，采用非流式调用，最多允许一次回退。', quality:'档位匹配参与排序，不是每次回答后的自动质量评分。', failure:'不可重试错误会停止；流式模式禁用自动回退。', exhausted:'没有合适候选或尝试耗尽，会返回空内容与失败追踪，不假装成功。', assetsTitle:'演示素材与核验依据', assets:'已提供双语交互预览与静态关键帧。视频合成源已通过校验，但本机渲染浏览器启动失败，MP4 尚未导出。', posterZh:'中文关键帧 · PNG', posterEn:'English frame · PNG', traceFile:'SDK 场景验证', sourceLabel:'实现依据：', tests:'筛选与回退测试', baseline:'核验基线：32ef6ed · 2026-12-10', staticTitle:'展开完整文字流程', footer:'内容优先，视觉辅助。独立演示稿，尚未接入 YSpace 正式网站。', play:'播放演示', pause:'暂停', next:'下一步', dark:'深色', light:'浅色', fallback:'超时 → 回退成功', success:'首选直接成功', reduced:'已启用减少动态：不连续播放，请用步骤按钮查看。', frame:'模型路由流程图', scrub:'演示时间轴', steps:'演示步骤' },
    en: { heading:'Model routing is more than one choice.', intro:'From request constraints to ranked candidates and timeout recovery. Follow one explainable call path.', badge:'SDK-VERIFIED · OFFLINE SIMULATION', scenario:'Scenario', timeline:'36 seconds is the film duration, not request latency. No autoplay; step through at your pace.', boundaryTitle:'What this demo does—and does not—show', boundary:'Fictional models and inputs, with routing logic executed against the project SDK. No live model calls or fabricated cost, latency or benchmark figures. Cache is unconfigured; calls are non-streaming, with one fallback allowed.', quality:'Tier matching affects ranking. It is not automatic per-answer quality scoring.', failure:'Non-retryable errors stop the loop. Streaming disables automatic fallback.', exhausted:'No eligible candidate or exhausted attempts returns empty content and a failed trace—not a fabricated success.', assetsTitle:'Demo assets and verification', assets:'Bilingual interactive preview and keyframes are ready. Video compositions pass validation, but the local render browser failed to launch. MP4 export is not complete.', posterZh:'Chinese keyframe · PNG', posterEn:'English keyframe · PNG', traceFile:'SDK scenario checks', sourceLabel:'Source: ', tests:'Filter and fallback tests', baseline:'Verified against 32ef6ed · 2026-12-10', staticTitle:'Read the complete text flow', footer:'Content first, motion second. Standalone study; not integrated into the live YSpace website.', play:'Play demo', pause:'Pause', next:'Next step', dark:'Dark', light:'Light', fallback:'Timeout → fallback success', success:'First call succeeds', reduced:'Reduced motion is on. Use the step buttons instead of continuous playback.', frame:'Model routing flowchart', scrub:'Demo timeline', steps:'Demo steps' },
  };
  const codes = ['task: plan · tools: enabled · quality: balanced', 'demo/no-tools: skipped (missing tool-calling)', 'eligible: demo/primary → demo/fallback', 'attempt 1: demo/primary', 'AR_PROVIDER_TIMEOUT · retryable: true', 'stream: false · maxFallbacks: 1', 'status: fallback_success · attempts: failed → success', 'chosenModel + candidates + attempts'];
  function api() { try { return $('frame').contentWindow.RouterScene; } catch { return null; } }
  function scale() { $('frame').style.transform = `scale(${$('viewport').clientWidth / 1280})`; }
  function stepText(index) { return scenario === 'success' && index >= 4 ? D[lang].successSteps[index] : D[lang].steps[index]; }
  function draw() {
    const step = Math.min(7, Math.floor(time / D.stepDuration));
    api()?.configure({ lang, theme, scenario, time });
    $('scrub').value = time;
    $('time').textContent = `00:${String(Math.floor(time)).padStart(2,'0')} / 00:36`;
    if (step !== lastStep) {
      const [title, description] = stepText(step);
      $('active-number').textContent = String(step + 1).padStart(2,'0');
      $('active-title').textContent = title;
      $('active-desc').textContent = description;
      $('active-code').textContent = scenario === 'success' && step >= 4 ? 'status: success · chosenModel: demo/primary · attempts: 1 success' : codes[step];
      [...$('stepbar').children].forEach((b,i) => { if (i === step) b.setAttribute('aria-current','step'); else b.removeAttribute('aria-current'); });
      const nodeStep = step < 4 ? step : scenario === 'success' ? 5 : step === 4 ? 3 : step === 5 ? 4 : 5;
      [...$('mobile-flow').querySelectorAll('li')].forEach((node,i) => { if(i===nodeStep)node.setAttribute('aria-current','step');else node.removeAttribute('aria-current'); });
      lastStep = step;
    }
  }
  function label() { $('play').textContent = copy[lang][reduced.matches ? 'next' : playing ? 'pause' : 'play']; $('play').setAttribute('aria-pressed', String(playing)); }
  function pause() { playing=false; cancelAnimationFrame(raf); label(); }
  function seek(t) { pause(); time=Math.max(0,Math.min(D.duration,t)); draw(); }
  function tick(now) { if(!playing)return; time=Math.min(D.duration,time+(now-lastTime)/1000);lastTime=now;draw();if(time>=D.duration)pause();else raf=requestAnimationFrame(tick); }
  function writeLanguage(method) {
    const url = new URL(location.href);
    url.searchParams.set('lang',lang);
    try { history[method](history.state,'',url.href); }
    catch { location.assign(url.href); }
  }
  function restoreLocation() {
    const params = new URLSearchParams(location.search);
    lang = params.get('lang') === 'en' ? 'en' : 'zh';
    const explicitTheme = params.get('theme');
    if (explicitTheme === 'dark' || explicitTheme === 'light') theme = explicitTheme;
    localize();
  }
  function localize() {
    document.documentElement.lang=lang==='zh'?'zh-CN':'en';
    document.documentElement.dataset.theme=theme;
    document.title=lang==='zh'?'模型路由 · Flow study — YSpace':'Model routing · Flow study — YSpace';
    document.querySelector('meta[name="description"]').content=copy[lang].intro;
    document.querySelectorAll('[data-copy]').forEach(node => node.textContent=copy[lang][node.dataset.copy]);
    $('lang').textContent=lang==='zh'?'EN':'中文'; $('lang').setAttribute('aria-label',lang==='zh'?'Switch to English':'切换为中文');
    $('home').href=`../../?lang=${lang}`;
    $('home').setAttribute('aria-label',lang==='zh'?'返回 YSpace 首页':'Back to YSpace home');
    $('theme').textContent=copy[lang][theme==='light'?'dark':'light'];
    $('scenario').options[0].textContent=copy[lang].fallback;$('scenario').options[1].textContent=copy[lang].success;
    $('frame').title=copy[lang].frame;$('demo').setAttribute('aria-label',copy[lang].frame);$('scrub').setAttribute('aria-label',copy[lang].scrub);$('stepbar').setAttribute('aria-label',copy[lang].steps);
    if(reduced.matches)$('motion-note').textContent=copy[lang].reduced;
    $('stepbar').replaceChildren();$('static-flow').replaceChildren();
    D[lang].steps.forEach((_,i)=>{
      const text=stepText(i), button=document.createElement('button');button.type='button';button.textContent=String(i+1).padStart(2,'0');button.title=text[0];button.setAttribute('aria-label',`${i+1}. ${text[0]}`);button.onclick=()=>seek(i*D.stepDuration+.15);$('stepbar').append(button);
      const li=document.createElement('li'), strong=document.createElement('strong');strong.textContent=text[0];li.append(strong,document.createTextNode(text[1]));$('static-flow').append(li);
    });
    $('mobile-flow').replaceChildren();
    $('mobile-flow').setAttribute('aria-label',copy[lang].frame);
    const chain=document.createElement('ol');
    D[lang].nodes.forEach((text,i)=>{const li=document.createElement('li');li.dataset.number=String(i+1).padStart(2,'0');li.textContent=text;if(i===4)li.className='conditional';chain.append(li);});
    const hint=document.createElement('p');hint.className='hint';hint.textContent=lang==='zh'?'↓ 按箭头顺序阅读。首选成功可直接返回；只有可重试错误且尚有候选与次数，才经过虚线框的下一候选。':'↓ Read top to bottom. A successful first call returns directly. The dashed step runs only after a retryable error, with another candidate and fallback allowance.';
    $('mobile-flow').append(chain,hint);
    lastStep=-1;label();draw();
  }
  $('frame').addEventListener('load',()=>{scale();draw();});
  new ResizeObserver(scale).observe($('viewport'));
  $('play').addEventListener('click',()=>{if(reduced.matches){seek((Math.floor(time/D.stepDuration)+1)%8*D.stepDuration+.15);return;}if(playing){pause();return;}if(time>=D.duration)time=0;playing=true;lastTime=performance.now();label();raf=requestAnimationFrame(tick);});
  $('scrub').addEventListener('input',event=>seek(Number(event.target.value)));
  $('scenario').addEventListener('change',event=>{pause();scenario=event.target.value;time=0;localize();});
  $('lang').addEventListener('click',()=>{pause();lang=lang==='zh'?'en':'zh';localize();writeLanguage('pushState');});
  $('theme').addEventListener('click',()=>{theme=theme==='light'?'dark':'light';localize();});
  reduced.addEventListener('change',()=>{pause();localize();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();});
  window.addEventListener('pagehide',pause);
  window.addEventListener('popstate',restoreLocation);
  window.addEventListener('pageshow',event=>{if(event.persisted)restoreLocation();});
  window.RouterDemo={seek,get state(){return {lang,theme,scenario,time,playing,reduced:reduced.matches};}};
  localize();scale();
  if (query.get('lang') !== 'zh' && query.get('lang') !== 'en') writeLanguage('replaceState');
})();
