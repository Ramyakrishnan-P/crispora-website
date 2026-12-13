/* =========================================================
   CRISPORA — interactions
   GSAP + ScrollTrigger + Lenis, vanilla JS
   ========================================================= */
(() => {
  'use strict';

  const $  = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => Array.from(c.querySelectorAll(s));
  const clamp  = (v, a, b) => Math.min(b, Math.max(a, v));
  const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer  = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const isMobile     = () => innerWidth <= 820;

  const loader = $('#loader');
  const hideLoaderNow = () => loader.classList.add('is-done');

  // If the CDN libraries failed to load, show the page without animation rather than a blank screen.
  if (!window.gsap || !window.ScrollTrigger) {
    console.warn('CRISPORA: GSAP failed to load — running without animation.');
    hideLoaderNow();
    document.documentElement.classList.remove('js');
    return;
  }
  gsap.registerPlugin(ScrollTrigger);
  ScrollTrigger.config({ ignoreMobileResize: true });

  /* ------------------------------------------------------
     VIDEO SOURCES
     First the scrub-optimised copy (same frames, short GOP, so
     reverse scrolling is instant), then the original upload.
  ------------------------------------------------------ */
  const VIDEO_SRCS = [
    'assets/videos/banana-chips-v3-scrub.mp4',
    'assets/videos/banana-chips-v3.mp4'
  ];

  const scrub = $('#scrubVideo');
  const hero  = $('#heroVideo');
  let duration = 0;

  /* ------------------------------------------------------
     LOADER — real byte progress of the video preload
  ------------------------------------------------------ */
  const pctEl = $('#loaderPct'), barEl = $('#loaderBar');
  let shown = 0, real = 0;
  const loaderTick = () => {
    shown += (real - shown) * 0.12;
    if (real - shown < 0.3) shown = real;
    pctEl.textContent = Math.round(shown);
    barEl.style.width = shown + '%';
    if (shown < 100) requestAnimationFrame(loaderTick);
  };
  requestAnimationFrame(loaderTick);

  async function fetchVideoBlob() {
    for (const src of VIDEO_SRCS) {
      try {
        const res = await fetch(src);
        if (!res.ok) continue;
        const total = +res.headers.get('content-length') || 0;
        if (!res.body || !res.body.getReader) {
          const blob = await res.blob();
          real = 92;
          return { url: URL.createObjectURL(blob), src };
        }
        const reader = res.body.getReader();
        const chunks = [];
        let got = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          got += value.length;
          real = Math.max(real, Math.min(92, total ? (got / total) * 92 : Math.min(90, got / 16e4)));
        }
        return { url: URL.createObjectURL(new Blob(chunks, { type: 'video/mp4' })), src };
      } catch (e) { /* try next source */ }
    }
    return null;
  }

  function loadVideo(v, src) {
    return new Promise(resolve => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      v.addEventListener('loadeddata', finish, { once: true });
      v.addEventListener('error', () => {
        // blob URL refused by the browser/host? fall back to the plain file path once
        if (src.startsWith('blob:') && !v.dataset.retry) {
          v.dataset.retry = '1';
          v.src = VIDEO_SRCS[0];
          v.load();
        } else finish();
      });
      setTimeout(finish, 15000);
      v.muted = true;
      v.defaultMuted = true;
      v.removeAttribute('controls');
      v.src = src;
      v.load();
    });
  }

  /* ------------------------------------------------------
     BACKGROUND SAMPLING — keeps the page colour identical to
     the video's own cream so no rectangle is ever visible.
  ------------------------------------------------------ */
  const sCanvas = document.createElement('canvas');
  sCanvas.width = 64; sCanvas.height = 36;
  const sCtx = sCanvas.getContext('2d', { willReadFrequently: true });
  const SAMPLE_PTS = [[1, 18], [62, 18], [1, 33], [62, 33], [1, 3], [62, 3], [1, 26], [62, 26]];
  let lastSampleT = -1;
  function sampleBackground(force) {
    if (!force && Math.abs(scrub.currentTime - lastSampleT) < 0.08) return;
    lastSampleT = scrub.currentTime;
    try {
      sCtx.drawImage(scrub, 0, 0, 64, 36);
      const rs = [], gs = [], bs = [];
      for (const [x, y] of SAMPLE_PTS) {
        const d = sCtx.getImageData(x, y, 1, 1).data;
        rs.push(d[0]); gs.push(d[1]); bs.push(d[2]);
      }
      const med = a => a.sort((p, q) => p - q)[a.length >> 1];
      const r = med(rs), g = med(gs), b = med(bs);
      if (r > 200 && g > 190 && b > 170) {   // sanity: ignore black / mid-seek frames
        document.documentElement.style.setProperty('--vbg', `rgb(${r},${g},${b})`);
      }
    } catch (e) { /* tainted canvas or not ready — keep last colour */ }
  }

  /* ------------------------------------------------------
     SMOOTH SCROLL (Lenis) ↔ ScrollTrigger
  ------------------------------------------------------ */
  let lenis = null;
  if (!reduceMotion && window.Lenis) {
    lenis = new Lenis({ lerp: 0.1, smoothWheel: true });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add(t => lenis.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
  }
  const scrollToTarget = (target, opts = {}) => {
    if (lenis) lenis.scrollTo(target, { duration: 1.5, easing: t => 1 - Math.pow(1 - t, 4), ...opts });
    else if (typeof target === 'number') scrollTo({ top: target });
    else (target.scrollIntoView ? target.scrollIntoView() : null);
  };
  const stopScroll  = () => { lenis ? lenis.stop() : (document.body.style.overflow = 'hidden'); };
  const startScroll = () => { lenis ? lenis.start() : (document.body.style.overflow = ''); };

  /* ------------------------------------------------------
     SCROLL-CONTROLLED VIDEO + STORY SCENES
  ------------------------------------------------------ */
  const scenes = $$('.scene').map((el, i) => ({
    el, i,
    start: +el.dataset.start,
    end: +el.dataset.end,
    dir: el.classList.contains('scene--left') ? -1 : 1,
    last: i === 5,
    o: -1
  }));
  const SCENE_NAMES = ['Fresh', 'Peeled', 'Sliced', 'Spiced', 'Fried', 'Ready'];
  const hudNum = $('#hudNum'), hudBar = $('#hudBar'), hudLabel = $('#hudLabel');
  let progress = 0, hudIdx = -1;

  function renderScenes(p) {
    const mobile = isMobile();
    for (const s of scenes) {
      let o = 0, x = 0, y = 0;
      if (p >= s.start && (p < s.end || (s.last && p <= 1))) {
        const u = (p - s.start) / (s.end - s.start);
        const inn = smooth(u / 0.28);
        const out = s.last ? 0 : smooth((u - 0.78) / 0.22);
        o = inn * (1 - out);
        x = s.dir * ((1 - inn) * 80 + out * 60);
        y = (1 - inn) * 36 - out * 28;
      }
      const key = o.toFixed(3) + (mobile ? 'm' : 'd') + x.toFixed(1) + y.toFixed(1);
      if (key !== s.key) {
        s.key = key;
        s.el.style.setProperty('--o', o.toFixed(3));
        s.el.style.setProperty('--x', x.toFixed(1) + 'px');
        s.el.style.setProperty('--y', y.toFixed(1) + 'px');
        s.el.classList.toggle('is-on', o > 0.6);
      }
    }
    let idx = scenes.findIndex(s => p >= s.start && p < s.end);
    if (idx < 0) idx = p >= 1 ? 5 : 0;
    if (idx !== hudIdx) {
      hudIdx = idx;
      hudNum.textContent = String(idx + 1).padStart(2, '0');
      hudLabel.textContent = SCENE_NAMES[idx];
    }
    hudBar.style.transform = `scaleX(${p})`;
  }

  function initScrub() {
    duration = scrub.duration && isFinite(scrub.duration) ? scrub.duration : 25;
    scrub.pause();
    scrub.addEventListener('play', () => scrub.pause());     // never autoplay

    ScrollTrigger.create({
      trigger: '#story',
      start: 'top top',
      end: () => '+=' + Math.round(innerHeight * 6),          // ≈ 600vh of scroll distance
      pin: true,
      pinSpacing: true,
      anticipatePin: 1,
      invalidateOnRefresh: true,
      onUpdate: self => { progress = self.progress; renderScenes(progress); },
      onRefresh: self => { progress = self.progress; renderScenes(progress); }
    });

    // rAF loop: eases currentTime toward the scroll target and stops dead when scrolling stops.
    const maxT = () => Math.max(0, duration - 0.05);          // avoid the final black frame
    let current = 0, lastSet = -1;
    const frame = 1 / 24;
    function tick() {
      const target = progress * maxT();
      current = reduceMotion ? target : current + (target - current) * 0.2;
      if (Math.abs(target - current) < frame * 0.25) current = target;
      if (Math.abs(current - lastSet) >= frame * 0.5 && !scrub.seeking) {
        scrub.currentTime = current;
        lastSet = current;
      }
      if (!document.hidden) sampleBackground(false);
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
    renderScenes(0);
  }

  /* ------------------------------------------------------
     HERO intro + parallax
  ------------------------------------------------------ */
  function heroIntro() {
    const tl = gsap.timeline({ defaults: { ease: 'power4.out' } });
    gsap.set('[data-hero]', { opacity: 0, y: 30 });
    gsap.set('.hero__title .line>span', { yPercent: 110 });
    gsap.set('#heroVisual', { opacity: 0, scale: 0.92 });
    if (reduceMotion) { gsap.set('[data-hero],#heroVisual', { opacity: 1, y: 0, scale: 1 }); gsap.set('.hero__title .line>span', { yPercent: 0 }); return; }
    tl.to('#heroVisual', { opacity: 1, scale: 1, duration: 1.8 }, 0)
      .to('[data-hero].eyebrow', { opacity: 1, y: 0, duration: 1 }, 0.2)
      .to('.hero__title .line>span', { yPercent: 0, duration: 1.3, stagger: 0.14 }, 0.3)
      .to('.hero__sub,.hero__cta', { opacity: 1, y: 0, duration: 1, stagger: 0.12 }, 0.9);
    gsap.from('.header__inner', { y: -40, opacity: 0, duration: 1, ease: 'power3.out', delay: 0.3, clearProps: 'all' });

    if (finePointer && !isMobile()) {
      const vx = gsap.quickTo('#heroVisual', 'x', { duration: 1.2, ease: 'power3.out' });
      const vy = gsap.quickTo('#heroVisual', 'y', { duration: 1.2, ease: 'power3.out' });
      $('#home').addEventListener('pointermove', e => {
        vx((e.clientX / innerWidth - 0.5) * -26);
        vy((e.clientY / innerHeight - 0.5) * -18);
      });
    }
    gsap.to('.hero__copy', {
      yPercent: -14, opacity: 0.2, ease: 'none',
      scrollTrigger: { trigger: '#home', start: 'top top', end: 'bottom top', scrub: true }
    });
    gsap.to('.scroll-ind', {
      opacity: 0, ease: 'none',
      scrollTrigger: { trigger: '#home', start: '10% top', end: '35% top', scrub: true }
    });
  }

  /* ------------------------------------------------------
     SECTION REVEALS, ICONS, ABOUT
  ------------------------------------------------------ */
  function initReveals() {
    $$('[data-reveal]').forEach(el => {
      if (reduceMotion) return;
      gsap.to(el, {
        opacity: 1, y: 0, duration: 1.1, ease: 'power3.out',
        scrollTrigger: { trigger: el, start: 'top 88%', once: true }
      });
    });

    // icon line-draw
    $$('.why__item').forEach((item, i) => {
      const paths = $$('.icon path, .icon circle', item);
      if (reduceMotion) return;
      gsap.fromTo(paths, { strokeDashoffset: 1 }, {
        strokeDashoffset: 0, duration: 1.6, ease: 'power2.inOut', stagger: 0.15, delay: i * 0.08,
        scrollTrigger: { trigger: item, start: 'top 85%', once: true }
      });
      // gentle perpetual wobble
      gsap.to($('.icon', item), { y: -6, rotation: 3, duration: 2.4 + i * 0.3, yoyo: true, repeat: -1, ease: 'sine.inOut' });
    });

    // About: clip-path image reveal + parallax, headline lines
    if (!reduceMotion) {
      gsap.fromTo('.about__frame', { clipPath: 'inset(18% 18% 18% 18% round 240px 240px 32px 32px)' }, {
        clipPath: 'inset(0% 0% 0% 0% round 240px 240px 32px 32px)', ease: 'power3.out', duration: 1.6,
        scrollTrigger: { trigger: '#aboutMedia', start: 'top 80%', once: true }
      });
      gsap.fromTo('#aboutImg', { yPercent: -8 }, {
        yPercent: 8, ease: 'none',
        scrollTrigger: { trigger: '#aboutMedia', start: 'top bottom', end: 'bottom top', scrub: true }
      });
      gsap.from('.about__title .line>span', {
        yPercent: 110, duration: 1.2, stagger: 0.15, ease: 'power4.out',
        scrollTrigger: { trigger: '#aboutTitle', start: 'top 85%', once: true }
      });
      gsap.to('.about__badge', {
        yPercent: -30, ease: 'none',
        scrollTrigger: { trigger: '#aboutMedia', start: 'top bottom', end: 'bottom top', scrub: true }
      });
    }
  }

  /* ------------------------------------------------------
     3D PRODUCT CARDS — tilt, float, shadow
  ------------------------------------------------------ */
  function initCards() {
    $$('.card').forEach((card, i) => {
      const pack = $('.pack', card);
      const sheen = $('.pack__sheen', card);
      const shadow = $('.pack__shadow', card);
      const floater = $('.float', card);

      if (!reduceMotion) {
        const tl = gsap.timeline({ repeat: -1, yoyo: true, defaults: { ease: 'sine.inOut', duration: 2.6 + i * 0.25 } });
        tl.to(floater, { y: -14 }, 0).to(shadow, { scaleX: 0.82, opacity: 0.6 }, 0);
        tl.progress(i * 0.2);
      }
      gsap.set(pack, { rotationY: -14, rotationX: 6, transformPerspective: 900 });
      if (reduceMotion) return;

      const rx = gsap.quickTo(pack, 'rotationX', { duration: 0.6, ease: 'power3.out' });
      const ry = gsap.quickTo(pack, 'rotationY', { duration: 0.6, ease: 'power3.out' });

      if (finePointer) {
        card.addEventListener('pointermove', e => {
          const r = card.getBoundingClientRect();
          const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
          ry((px - 0.5) * 44);
          rx(-(py - 0.5) * 34);
          sheen.style.setProperty('--mx', (px * 100).toFixed(1) + '%');
          sheen.style.setProperty('--my', (py * 100).toFixed(1) + '%');
        });
        card.addEventListener('pointerleave', () => {
          ry(-14); rx(6);
          sheen.style.setProperty('--mx', '40%'); sheen.style.setProperty('--my', '22%');
        });
      } else {
        // touch devices: slow idle sway instead of hover tilt
        gsap.to(pack, { rotationY: 16, duration: 3 + i * 0.3, yoyo: true, repeat: -1, ease: 'sine.inOut' });
      }
    });
  }

  /* ------------------------------------------------------
     MAGNETIC BUTTONS + CUSTOM CURSOR
  ------------------------------------------------------ */
  function initMagnetic() {
    if (!finePointer || reduceMotion) return;
    $$('.magnetic').forEach(btn => {
      const mx = gsap.quickTo(btn, 'x', { duration: 0.5, ease: 'power3.out' });
      const my = gsap.quickTo(btn, 'y', { duration: 0.5, ease: 'power3.out' });
      btn.addEventListener('pointermove', e => {
        const r = btn.getBoundingClientRect();
        mx((e.clientX - (r.left + r.width / 2)) * 0.32);
        my((e.clientY - (r.top + r.height / 2)) * 0.45);
      });
      btn.addEventListener('pointerleave', () => { mx(0); my(0); });
    });
  }

  function initCursor() {
    if (!finePointer) return;
    document.body.classList.add('has-cursor');
    const dot = $('#cursorDot'), ring = $('#cursorRing');
    let x = innerWidth / 2, y = innerHeight / 2, rx = x, ry = y;
    addEventListener('pointermove', e => { x = e.clientX; y = e.clientY; dot.style.transform = `translate(${x}px,${y}px)`; }, { passive: true });
    (function loop() {
      rx += (x - rx) * 0.18; ry += (y - ry) * 0.18;
      ring.style.transform = `translate(${rx}px,${ry}px)`;
      requestAnimationFrame(loop);
    })();
    const hoverSel = 'a, button, input, textarea, .card';
    document.addEventListener('pointerover', e => { if (e.target.closest(hoverSel)) ring.classList.add('is-hover'); });
    document.addEventListener('pointerout',  e => { if (e.target.closest(hoverSel)) ring.classList.remove('is-hover'); });
  }

  /* ------------------------------------------------------
     FLOATING SPICE PARTICLES
  ------------------------------------------------------ */
  function initParticles() {
    if (reduceMotion) return;
    const cv = $('#particles'), ctx = cv.getContext('2d');
    let W, H, dpr, parts = [];
    const COLORS = ['#E86424', '#c24a12', '#FFD43B', '#e8a33a', '#174A2D', '#8a3a10'];
    const resize = () => {
      dpr = Math.min(devicePixelRatio || 1, 2);
      W = cv.width = innerWidth * dpr; H = cv.height = innerHeight * dpr;
      const n = innerWidth < 700 ? 22 : 46;
      parts = Array.from({ length: n }, () => ({
        x: Math.random() * W, y: Math.random() * H,
        r: (0.8 + Math.random() * 2.6) * dpr,
        vx: (Math.random() - 0.5) * 0.25 * dpr, vy: (-0.1 - Math.random() * 0.35) * dpr,
        d: 0.3 + Math.random() * 1.2, ph: Math.random() * 6.28,
        rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.02,
        c: COLORS[(Math.random() * COLORS.length) | 0], a: 0.35 + Math.random() * 0.45
      }));
    };
    resize();
    addEventListener('resize', resize);
    let lastY = scrollY, t = 0;
    (function draw() {
      if (!document.hidden) {
        t += 0.01;
        const sy = scrollY, dy = (sy - lastY) * dpr; lastY = sy;
        ctx.clearRect(0, 0, W, H);
        for (const p of parts) {
          p.x += p.vx + Math.sin(t * 2 + p.ph) * 0.25 * dpr;
          p.y += p.vy - dy * 0.12 * p.d;
          p.rot += p.vr;
          if (p.y < -10) { p.y = H + 10; p.x = Math.random() * W; }
          if (p.y > H + 10) p.y = -10;
          if (p.x < -10) p.x = W + 10; if (p.x > W + 10) p.x = -10;
          ctx.save();
          ctx.translate(p.x, p.y); ctx.rotate(p.rot);
          ctx.globalAlpha = p.a; ctx.fillStyle = p.c;
          ctx.beginPath(); ctx.ellipse(0, 0, p.r * 1.5, p.r, 0, 0, 6.283); ctx.fill();
          ctx.restore();
        }
      }
      requestAnimationFrame(draw);
    })();
  }

  /* ------------------------------------------------------
     HEADER, NAV, ANCHORS, MOBILE MENU
  ------------------------------------------------------ */
  function initNav() {
    const header = $('#header'), burger = $('#burger'), nav = $('#nav');
    const onScroll = () => header.classList.toggle('scrolled', scrollY > 40);
    addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    const closeMenu = () => {
      if (!nav.classList.contains('open')) return;
      nav.classList.remove('open'); burger.classList.remove('open');
      burger.setAttribute('aria-expanded', 'false'); startScroll();
    };
    burger.addEventListener('click', () => {
      const open = !nav.classList.contains('open');
      nav.classList.toggle('open', open); burger.classList.toggle('open', open);
      burger.setAttribute('aria-expanded', String(open));
      open ? stopScroll() : startScroll();
    });

    // smooth in-page anchors
    document.addEventListener('click', e => {
      const a = e.target.closest('a[href^="#"]');
      if (!a) return;
      const id = a.getAttribute('href');
      if (id.length < 2) return;
      const el = id === '#home' ? null : $(id);
      if (id !== '#home' && !el) return;
      e.preventDefault();
      closeMenu();
      if (a.id === 'cartShop') closeCart();
      setTimeout(() => {
        if (id === '#home') scrollToTarget(0);
        else if (id === '#products') scrollToTarget(el, { offset: -40 });
        else if (id === '#flavours') scrollToTarget(el, { offset: -(innerHeight * 0.16) });
        else if (id === '#story') scrollToTarget(el);
        else scrollToTarget(el, { offset: -20 });
      }, 30);
    });

    // active link
    const links = $$('.nav__link');
    const setActive = key => links.forEach(l => l.classList.toggle('is-active', l.dataset.nav === key));
    const inMid = el => { const r = el.getBoundingClientRect(); return r.top <= innerHeight * 0.5 && r.bottom >= innerHeight * 0.5; };
    let ticking = false;
    const update = () => {
      ticking = false;
      let key = 'home';
      if (inMid($('#flavours'))) key = 'flavours';
      else if (inMid($('#products'))) key = 'products';
      else if (inMid($('#about'))) key = 'about';
      else if (inMid($('#contact')) || inMid($('.footer'))) key = 'contact';
      else if (inMid($('#home')) || inMid($('#story'))) key = 'home';
      else key = null;
      setActive(key);
    };
    addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
    update();
  }

  /* ------------------------------------------------------
     TOASTS
  ------------------------------------------------------ */
  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 420); }, 2800);
  }

  /* ------------------------------------------------------
     SHOPPING CART (localStorage)
  ------------------------------------------------------ */
  const CART_KEY = 'crispora_cart_v1';
  const THEMES = {
    classic: ['#FFD43B', '#f0b200'], masala: ['#ef7a35', '#c9480f'],
    pepper: ['#343434', '#141414'], peri: ['#d8402a', '#a51d12']
  };
  const inr = n => '₹' + Number(n).toLocaleString('en-IN');
  const cartEl = $('#cart'), overlay = $('#overlay');
  let cart = [];

  const loadCart = () => {
    try {
      const raw = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
      cart = Array.isArray(raw) ? raw.filter(i => i && i.id && i.qty > 0) : [];
    } catch (e) { cart = []; }
  };
  const saveCart = () => { try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (e) { /* storage blocked */ } };

  function renderCart() {
    const list = $('#cartList');
    list.innerHTML = '';
    let count = 0, total = 0;
    for (const it of cart) {
      count += it.qty; total += it.qty * it.price;
      const [c1, c2] = THEMES[it.id] || ['#FFD43B', '#f0b200'];
      const li = document.createElement('li');
      li.className = 'cart__item';
      li.dataset.id = it.id;
      li.innerHTML = `
        <span class="cart__thumb" style="--c1:${c1};--c2:${c2}"></span>
        <div>
          <div class="cart__name"></div>
          <div class="cart__unit">${inr(it.price)} each</div>
          <div class="qty"><button type="button" data-act="dec" aria-label="Decrease quantity">−</button><span>${it.qty}</span><button type="button" data-act="inc" aria-label="Increase quantity">+</button></div>
        </div>
        <div class="cart__line">${inr(it.qty * it.price)}<button type="button" class="cart__rm" data-act="rm">Remove</button></div>`;
      $('.cart__name', li).textContent = it.name;
      list.appendChild(li);
    }
    $('#cartTotal').textContent = inr(total);
    cartEl.classList.toggle('is-empty', cart.length === 0);
    const badge = $('#bagCount');
    badge.textContent = count > 99 ? '99+' : count;
    badge.classList.toggle('has', count > 0);
  }

  function addToCart(id, name, price) {
    const ex = cart.find(i => i.id === id);
    if (ex) ex.qty += 1; else cart.push({ id, name, price, qty: 1 });
    saveCart(); renderCart();
    if (!reduceMotion) gsap.fromTo('#bagBtn', { scale: 1.3 }, { scale: 1, duration: 0.7, ease: 'elastic.out(1,.4)' });
    toast(`${name} added to your bag`);
  }

  let lastFocus = null;
  function openCart() {
    lastFocus = document.activeElement;
    overlay.hidden = false;
    requestAnimationFrame(() => overlay.classList.add('show'));
    cartEl.classList.add('open'); cartEl.setAttribute('aria-hidden', 'false');
    stopScroll();
    setTimeout(() => $('#cartClose').focus(), 300);
  }
  function closeCart() {
    if (!cartEl.classList.contains('open')) return;
    overlay.classList.remove('show');
    cartEl.classList.remove('open'); cartEl.setAttribute('aria-hidden', 'true');
    setTimeout(() => { overlay.hidden = true; }, 400);
    startScroll();
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function initCart() {
    loadCart(); renderCart();
    $$('.card').forEach(card => {
      $('.add', card).addEventListener('click', e => {
        addToCart(card.dataset.id, card.dataset.name, +card.dataset.price);
        const b = e.currentTarget, old = b.textContent;
        b.textContent = 'Added ✓'; setTimeout(() => (b.textContent = old), 1300);
      });
    });
    $('#bagBtn').addEventListener('click', openCart);
    $('#cartClose').addEventListener('click', closeCart);
    overlay.addEventListener('click', closeCart);
    addEventListener('keydown', e => { if (e.key === 'Escape') closeCart(); });

    $('#cartList').addEventListener('click', e => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const id = btn.closest('.cart__item').dataset.id;
      const it = cart.find(i => i.id === id);
      if (!it) return;
      if (btn.dataset.act === 'inc') it.qty += 1;
      if (btn.dataset.act === 'dec') it.qty -= 1;
      if (btn.dataset.act === 'rm') it.qty = 0;
      cart = cart.filter(i => i.qty > 0);
      saveCart(); renderCart();
    });
    $('#cartClear').addEventListener('click', () => { cart = []; saveCart(); renderCart(); });
    $('#checkout').addEventListener('click', () => {
      if (!cart.length) return;
      const total = cart.reduce((s, i) => s + i.qty * i.price, 0);
      cart = []; saveCart(); renderCart(); closeCart();
      toast(`Order placed — ${inr(total)}. Thank you! (demo checkout)`);
    });
    addEventListener('storage', e => { if (e.key === CART_KEY) { loadCart(); renderCart(); } });
  }

  /* ------------------------------------------------------
     FORMS
  ------------------------------------------------------ */
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  function pushLocal(key, item) {
    try { const a = JSON.parse(localStorage.getItem(key) || '[]'); a.push(item); localStorage.setItem(key, JSON.stringify(a)); } catch (e) { /* ignore */ }
  }
  function initForms() {
    const form = $('#contactForm');
    const setErr = (input, msg) => {
      const f = input.closest('.field');
      f.classList.toggle('invalid', !!msg);
      $('.err', f).textContent = msg || '';
    };
    form.addEventListener('submit', e => {
      e.preventDefault();
      const name = form.name.value.trim(), email = form.email.value.trim(), message = form.message.value.trim();
      let ok = true;
      setErr(form.name, name.length < 2 ? 'Please enter your name.' : ''); if (name.length < 2) ok = false;
      setErr(form.email, !EMAIL_RE.test(email) ? 'Please enter a valid email.' : ''); if (!EMAIL_RE.test(email)) ok = false;
      setErr(form.message, message.length < 5 ? 'Please write a short message.' : ''); if (message.length < 5) ok = false;
      if (!ok) return;
      pushLocal('crispora_messages', { name, email, message, at: new Date().toISOString() });
      form.reset();
      toast(`Thanks, ${name.split(' ')[0]}! We'll be in touch soon.`);
    });
    $$('input,textarea', form).forEach(i => i.addEventListener('input', () => setErr(i, '')));

    const news = $('#newsForm'), nerr = $('#newsErr');
    news.addEventListener('submit', e => {
      e.preventDefault();
      const email = news.email.value.trim();
      if (!EMAIL_RE.test(email)) { nerr.textContent = 'Please enter a valid email.'; return; }
      nerr.textContent = '';
      pushLocal('crispora_newsletter', { email, at: new Date().toISOString() });
      news.reset();
      toast('You\'re in the crunch club! 🍌');
    });
    news.email.addEventListener('input', () => (nerr.textContent = ''));
    $('#year').textContent = new Date().getFullYear();
  }

  /* ------------------------------------------------------
     BOOT
  ------------------------------------------------------ */
  initNav(); initCart(); initForms();
  if (history.scrollRestoration) history.scrollRestoration = 'manual';

  (async function boot() {
    stopScroll();
    const fontsReady = (document.fonts && document.fonts.ready) ? Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3500))]) : Promise.resolve();

    const got = await fetchVideoBlob();
    const src = got ? got.url : VIDEO_SRCS[0];
    await Promise.all([loadVideo(scrub, src), loadVideo(hero, src), fontsReady]);
    hero.pause(); try { hero.currentTime = 0; } catch (e) { /* ignore */ }
    real = 100;
    await new Promise(r => setTimeout(r, 450));

    // Use the actual video duration only once metadata is available
    if (scrub.readyState < 1) await new Promise(r => scrub.addEventListener('loadedmetadata', r, { once: true }));
    scrollTo(0, 0);
    initScrub();
    sampleBackground(true);

    initReveals(); initCards(); initMagnetic(); initCursor(); initParticles();
    ScrollTrigger.refresh();

    hideLoaderNow();
    startScroll();
    heroIntro();

    let rz;
    addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { ScrollTrigger.refresh(); renderScenes(progress); }, 200); });
    addEventListener('load', () => ScrollTrigger.refresh());
  })();
})();
