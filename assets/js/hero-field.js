(() => {
  const host = document.getElementById('hero-field');
  let canvas = document.getElementById('hero-canvas');
  const toggle = document.getElementById('motion-toggle');
  const label = document.getElementById('motion-label');
  if (!host || !canvas || !toggle || !label || !window.matchMedia ||
      !window.IntersectionObserver || !window.ResizeObserver) return;

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(pointer: fine)');
  const connection = navigator.connection;
  let stop = null, mounted = false, paused = false, failed = false;

  function enhance() {
    const events = new AbortController();
    const options = { signal: events.signal };
    let alive = true, loading = false, visible = false, frame = 0, last = 0;
    let renderer, scene, camera, group, context, points, lines, texture;
    let angle = 0, pointerX = 0, pointerY = 0;
    const geometries = [], materials = [];
    const blocked = () => reduced.matches || connection?.saveData;
    const active = () => alive && visible && !document.hidden && !paused && !blocked();

    function updateLabel() {
      const key = `home.motion.${paused ? 'resume' : 'pause'}`;
      label.setAttribute('data-i18n', key);
      const text = window.__i18n?.t(key);
      if (text && text !== key) label.textContent = text;
      toggle.setAttribute('aria-pressed', String(paused));
    }

    function cleanup() {
      if (!alive) return;
      alive = false;
      cancelAnimationFrame(frame);
      events.abort();
      intersection.disconnect();
      resize.disconnect();
      theme.disconnect();
      host.classList.remove('is-live');
      toggle.hidden = true;
      geometries.forEach(geometry => geometry.dispose());
      materials.forEach(material => material.dispose());
      texture?.dispose();
      renderer?.dispose();
      if (context) {
        if (!context.isContextLost()) context.getExtension('WEBGL_lose_context')?.loseContext();
        // 释放上下文后换用干净画布，供偏好恢复或 bfcache 返回时重建。
        const replacement = canvas.cloneNode(false);
        replacement.removeAttribute('data-engine');
        canvas.replaceWith(replacement);
        canvas = replacement;
      }
    }

    function fail() {
      failed = true;
      cleanup();
    }

    function render() {
      if (!renderer || !alive || !visible || document.hidden) return;
      try { renderer.render(scene, camera); } catch (_) { fail(); }
    }

    function tick(time) {
      frame = 0;
      if (!active()) return;
      const elapsed = time - last;
      if (elapsed >= 1000 / 30) {
        angle += Math.min(elapsed, 70) * 0.000055;
        group.rotation.y = angle + pointerX * 0.045;
        group.rotation.x += (pointerY * 0.035 - group.rotation.x) * 0.04;
        last = time - (elapsed % (1000 / 30));
        render();
      }
      if (active()) frame = requestAnimationFrame(tick);
    }

    function sync() {
      cancelAnimationFrame(frame);
      frame = 0;
      last = performance.now();
      if (renderer && active()) frame = requestAnimationFrame(tick);
      else if (!renderer && alive && visible && !document.hidden && !blocked()) initialize();
    }

    function resizeScene() {
      if (!renderer || !alive) return;
      const width = Math.max(host.clientWidth, 1), height = Math.max(host.clientHeight, 1);
      const aspect = width / height, extent = 1.55;
      camera.left = -extent * Math.max(1, aspect);
      camera.right = -camera.left;
      camera.top = extent * Math.max(1, 1 / aspect);
      camera.bottom = -camera.top;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(width, height, false);
      render();
    }

    async function initialize() {
      if (loading) return;
      loading = true;
      try {
        const THREE = await import('/assets/vendor/three/three.module.min.js');
        if (!alive || blocked()) return;
        if (!visible || document.hidden) { loading = false; return; }
        // 先探测 WebGL2，避免 Three.js 在无可用上下文时输出 console.error。
        context = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' });
        if (!context) { fail(); return; }
        renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
        renderer.setClearColor(0x000000, 0);
        scene = new THREE.Scene();
        camera = new THREE.OrthographicCamera(-2, 2, 1.55, -1.55, 0.1, 20);
        camera.position.z = 5;
        group = new THREE.Group();
        scene.add(group);
        const positions = [], colors = [], connections = [];
        for (let i = 0; i < 250; i++) {
          const y = 1 - 2 * (i + 0.5) / 250;
          const radius = Math.sqrt(1 - y * y), phi = i * Math.PI * (3 - Math.sqrt(5));
          positions.push(Math.cos(phi) * radius, y, Math.sin(phi) * radius);
          colors.push(1, 1, 1);
        }
        for (let i = 0; i < 250; i += 7) {
          let nearest = -1, distance = 0.38 ** 2;
          for (let j = i + 1; j < 250; j++) {
            const d = [0, 1, 2].reduce((sum, axis) => sum + (positions[i * 3 + axis] - positions[j * 3 + axis]) ** 2, 0);
            if (d < distance) { distance = d; nearest = j; }
          }
          if (nearest >= 0) connections.push(...positions.slice(i * 3, i * 3 + 3), ...positions.slice(nearest * 3, nearest * 3 + 3));
        }
        function geometry(vertices) {
          const result = new THREE.BufferGeometry();
          result.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
          geometries.push(result);
          return result;
        }
        const dot = document.createElement('canvas');
        dot.width = dot.height = 32;
        const brush = dot.getContext('2d');
        brush.fillStyle = '#fff';
        brush.beginPath();
        brush.arc(16, 16, 14, 0, Math.PI * 2);
        brush.fill();
        texture = new THREE.CanvasTexture(dot);
        points = new THREE.PointsMaterial({ size: 2.7, sizeAttenuation: false, vertexColors: true, map: texture, transparent: true, opacity: 0.85, depthWrite: false });
        lines = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.22, depthWrite: false });
        materials.push(points, lines);
        const cloud = geometry(positions);
        cloud.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        group.add(new THREE.Points(cloud, points), new THREE.LineSegments(geometry(connections), lines));
        for (let orbit = 0; orbit < 2; orbit++) {
          const vertices = [];
          for (let i = 0; i < 96; i++) {
            const t = i / 96 * Math.PI * 2;
            vertices.push(Math.cos(t) * 1.22, Math.sin(t) * 1.22, 0);
          }
          const ring = new THREE.LineLoop(geometry(vertices), lines);
          ring.rotation.set(1.05 + orbit * 0.55, orbit * 0.7, 0.25);
          group.add(ring);
        }
        function recolor() {
          const dark = document.documentElement.dataset.theme !== 'light';
          lines.color.set(dark ? '#8d9eae' : '#60758a');
          const neutral = new THREE.Color(dark ? '#8198ad' : '#71869a');
          const accent = new THREE.Color('#0a72ef');
          for (let i = 0; i < 250; i++) {
            const color = i % 5 === 0 ? accent : neutral;
            cloud.attributes.color.setXYZ(i, color.r, color.g, color.b);
          }
          cloud.attributes.color.needsUpdate = true;
          render();
        }
        themeCallback = recolor;
        recolor();
        resizeScene();
        if (!alive) return;
        host.classList.add('is-live');
        toggle.hidden = false;
        updateLabel();
        sync();
      } catch (_) { if (alive) fail(); }
    }

    let themeCallback = () => {};
    const theme = new MutationObserver(() => themeCallback());
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const resize = new ResizeObserver(resizeScene);
    resize.observe(host);
    const intersection = new IntersectionObserver(entries => {
      visible = entries[0].isIntersecting;
      sync();
    });
    intersection.observe(host);
    document.addEventListener('visibilitychange', sync, options);
    window.addEventListener('i18n:changed', updateLabel, options);
    canvas.addEventListener('webglcontextlost', fail, options);
    toggle.addEventListener('click', () => { paused = !paused; updateLabel(); sync(); }, options);
    host.addEventListener('pointermove', event => {
      if (!fine.matches || paused || !visible || event.pointerType === 'touch') return;
      const bounds = host.getBoundingClientRect();
      pointerX = (event.clientX - bounds.left) / bounds.width - 0.5;
      pointerY = (event.clientY - bounds.top) / bounds.height - 0.5;
    }, { ...options, passive: true });
    host.addEventListener('pointerleave', () => { pointerX = pointerY = 0; }, options);
    return cleanup;
  }

  function reconcile() {
    if (reduced.matches || connection?.saveData) { stop?.(); stop = null; }
    else if (!stop && !failed) stop = enhance();
  }
  function mount() {
    if (mounted) return;
    mounted = true;
    reduced.addEventListener('change', reconcile);
    connection?.addEventListener('change', reconcile);
    reconcile();
  }
  window.addEventListener('pagehide', event => {
    mounted = false;
    reduced.removeEventListener('change', reconcile);
    connection?.removeEventListener('change', reconcile);
    stop?.();
    stop = null;
    if (!event.persisted) window.removeEventListener('pageshow', mount);
  });
  window.addEventListener('pageshow', mount);
  mount();
})();
