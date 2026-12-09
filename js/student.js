/* ============================================================
   student.js — name screen, home, experiments + simulators,
                quizzes, progress, settings.
   Single person per device; all data stays in localStorage.
   ============================================================ */

(function () {
  'use strict';

  const {
    $, $$, h, fmt, clamp, wait, debounce, escapeHtml,
    store, bus, router, theme, toast, palette, icons, dialogs,
    attachSpecular, attachTilt, observeReveals, countUp, ready
  } = VL;

  /* ============================================================
     Profile + data accessors
     ============================================================ */
  function profile() { return store.get('profile'); }
  function initials(name) {
    return String(name || '').trim().split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase() || '·';
  }
  VL.requireProfile = (fn) => (params, meta) => {
    if (!profile()) { router.replace('/welcome'); return; }
    fn(params, meta);
  };

  function experiments() { return VL.EXPERIMENTS; }
  function experimentById(id) { return experiments().find(e => e.id === id); }
  function reports() {
    return (store.get('reports', []) || []).slice().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  }
  function quizResults() { return store.get('quizResults', {}) || {}; }
  function drafts() { return store.get('drafts', {}) || {}; }

  function statusFor(expId) {
    if (reports().some(r => r.experimentId === expId)) return 'done';
    const d = drafts()[expId];
    if (d && ((d.readings && d.readings.length) || (d.conclusion || '').trim())) return 'in-progress';
    return 'new';
  }
  const STATUS_LABEL = { 'new': 'Not started', 'in-progress': 'In progress', 'done': 'Completed' };
  function statusChip(status) {
    const cls = status === 'done' ? 'chip chip--green' : status === 'in-progress' ? 'chip chip--orange' : 'chip';
    return `<span class="${cls}">${STATUS_LABEL[status] || status}</span>`;
  }

  function dayKey(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function streakDays() {
    const days = store.get('days', {}) || {};
    let count = 0; const d = new Date();
    while (count < 400) {
      if (!days[dayKey(d)]) break;
      count++; d.setDate(d.getDate() - 1);
    }
    return count;
  }
  function markActiveToday() {
    if (!profile()) return;
    store.update(s => { s.days = s.days || {}; s.days[dayKey(new Date())] = true; });
  }

  // One shared audio context so the browser doesn't block repeated sounds.
  let globalAudioCtx = null;

  function playSound(type) {
    try {
      if (!globalAudioCtx) {
        globalAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (globalAudioCtx.state === 'suspended') globalAudioCtx.resume();

      const osc = globalAudioCtx.createOscillator();
      const gain = globalAudioCtx.createGain();
      osc.connect(gain);
      gain.connect(globalAudioCtx.destination);

      const now = globalAudioCtx.currentTime;

      if (type === 'correct') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, now); // C5
        osc.frequency.setValueAtTime(659.25, now + 0.1); // E5
        osc.frequency.setValueAtTime(783.99, now + 0.2); // G5
        gain.gain.setValueAtTime(0.15, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.5);
        osc.start(now);
        osc.stop(now + 0.5);
      } else if (type === 'wrong') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(220, now); // A3
        osc.frequency.exponentialRampToValueAtTime(110, now + 0.2); // A2
        gain.gain.setValueAtTime(0.15, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.3);
        osc.start(now);
        osc.stop(now + 0.3);
      }
    } catch (e) {
      console.warn('Audio not supported', e);
    }
  }

  /* ============================================================
     Dialog helper — bottom sheet on phones, centred on desktop.
     Registered with VL.dialogs so Back / Escape closes it.
     ============================================================ */
  function openDialog({ title, body, foot = '', labelledBy }) {
    const scrim = document.createElement('div'); scrim.className = 'modal-scrim open';
    const dialog = document.createElement('div');
    dialog.className = 'modal glass glass--refract open';
    dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true');
    const titleId = labelledBy || ('dlg-' + Math.random().toString(36).slice(2, 8));
    dialog.setAttribute('aria-labelledby', titleId);
    dialog.innerHTML = `
      <div class="modal__head">
        <div class="modal__title" id="${titleId}">${title}</div>
        <button class="icon-btn" type="button" data-close aria-label="Close">${icons.svg('x', { size: 16 })}</button>
      </div>
      <div class="modal__body">${body}</div>
      ${foot ? `<div class="modal__foot">${foot}</div>` : ''}`;
    document.body.appendChild(scrim); document.body.appendChild(dialog);
    let closed = false;
    const close = () => {
      if (closed) return; closed = true;
      dialogs.remove(close);
      dialog.remove(); scrim.remove();
    };
    dialogs.push(close);
    scrim.addEventListener('click', close);
    dialog.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));
    return { dialog, close };
  }
  // Close any open dialog when the page changes (e.g. browser back).
  bus.on('route', () => { while (dialogs.count) dialogs.closeTop(); });

  /* ============================================================
     Nav + shell
     ============================================================ */
  const NAV = [
    { href: '#/home',        label: 'Home',        icon: 'home' },
    { href: '#/experiments', label: 'Experiments', icon: 'flask' },
    { href: '#/quizzes',     label: 'Quizzes',     icon: 'clipboard' },
    { href: '#/progress',    label: 'Progress',    icon: 'chart' },
    { href: '#/settings',    label: 'Settings',    icon: 'settings' }
  ];
  function currentNavList() { return profile() ? NAV : []; }

  function renderShell() {
    const app = $('#app');
    if (!$('#view', app)) app.insertAdjacentHTML('beforeend', '<main id="view" tabindex="-1"></main>');
    const p = profile();
    $('#sidebar', app)?.remove(); $('#tabbar', app)?.remove(); $('#topbar', app)?.remove();
    if (!p) return;

    const items = currentNavList();
    const here = '#' + (location.hash.replace(/^#/, '') || '/home');
    const titleMap = {
      '#/home': 'Virtual Lab', '#/experiments': 'Experiments', '#/quizzes': 'Quizzes',
      '#/progress': 'Progress', '#/settings': 'Settings'
    };

    const side = document.createElement('aside');
    side.id = 'sidebar'; side.className = 'glass';
    side.setAttribute('aria-label', 'Primary navigation');
    side.innerHTML = `
      <div class="sidebar__brand">${icons.svg('flask')}<b>Virtual Lab</b></div>
      <div class="sidebar__group"><span class="sidebar__lens" aria-hidden="true"></span>
        ${items.map(it => `<a class="sidebar__item" href="${it.href}" data-href="${it.href}">${icons.svg(it.icon, { size: 20 })}<span>${it.label}</span></a>`).join('')}
      </div>
      <div class="sidebar__foot">
        <span class="avatar" aria-hidden="true">${escapeHtml(initials(p.name))}</span>
        <span class="sidebar__who"><b>${escapeHtml(p.name)}</b><span>Saved on this device</span></span>
        <button class="icon-btn" type="button" data-action="theme" aria-label="Change theme">${icons.svg(theme.resolved() === 'dark' ? 'moon' : 'sun', { size: 18 })}</button>
      </div>`;
    app.appendChild(side);

    const top = document.createElement('header');
    top.id = 'topbar';
    top.innerHTML = `
      <span class="brand">${icons.svg('flask', { size: 20 })}<span>${titleMap[here] || 'Virtual Lab'}</span></span>
      <span class="spacer"></span>
      <button class="icon-btn" type="button" data-action="theme" aria-label="Change theme">${icons.svg(theme.resolved() === 'dark' ? 'moon' : 'sun', { size: 18 })}</button>
      <button class="icon-btn" type="button" data-action="palette" aria-label="Search">${icons.svg('search', { size: 18 })}</button>`;
    app.prepend(top);

    const bar = document.createElement('nav');
    bar.id = 'tabbar'; bar.className = 'glass'; bar.setAttribute('aria-label', 'Primary');
    bar.innerHTML = `<span class="tabbar__lens" aria-hidden="true"></span>` + items.map(it =>
      `<a class="tabbar__item" href="${it.href}" data-href="${it.href}">${icons.svg(it.icon, { size: 22 })}<span>${it.label}</span></a>`
    ).join('');
    app.appendChild(bar);

    updateNavActive();
  }

  function updateNavActive() {
    const here = location.hash.replace(/^#/, '') || '/home';
    const list = currentNavList();
    let best = null;
    list.forEach(it => {
      const p = it.href.replace(/^#/, '');
      if (here === p || here.startsWith(p + '/')) {
        if (!best || p.length > best.href.replace(/^#/, '').length) best = it;
      }
    });
    const activeHref = best ? best.href.replace(/^#/, '') : '';

    const update = (container, isSidebar) => {
      if (!container) return;
      const lens = container.querySelector('.sidebar__lens, .tabbar__lens');
      let activeEl = null;
      $$('a[data-href]', container).forEach(a => {
        const p = a.getAttribute('data-href').replace(/^#/, '');
        const on = p === activeHref;
        if (on) { a.setAttribute('aria-current', 'page'); activeEl = a; } else a.removeAttribute('aria-current');
      });
      if (!lens || !activeEl) { if (lens) lens.style.opacity = '0'; return; }
      const cRect = container.getBoundingClientRect();
      const aRect = activeEl.getBoundingClientRect();
      lens.style.opacity = '1';
      if (isSidebar) {
        const parent = lens.parentElement.getBoundingClientRect();
        lens.style.transform = `translateY(${aRect.top - parent.top}px)`;
        lens.style.height = aRect.height + 'px';
      } else {
        lens.style.transform = `translateX(${aRect.left - cRect.left}px)`;
        lens.style.width = aRect.width + 'px';
      }
    };
    update($('#sidebar'), true); update($('#tabbar'), false);
  }

  function cycleVisibleTheme(e) {
    const resolved = theme.resolved();
    const next = resolved === 'light' ? 'dark' : 'light';
    theme.set(next, e);
    toast.info(`Theme: ${next}`, { duration: 1600, icon: next === 'dark' ? 'moon' : 'sun' });
    $$('[data-action="theme"]').forEach(btn => {
      btn.innerHTML = icons.svg(next === 'dark' ? 'moon' : 'sun', { size: 18 });
    });
  }

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]'); if (!el) return;
    const a = el.getAttribute('data-action');
    if (a === 'theme') cycleVisibleTheme(e);
    else if (a === 'palette') palette.show();
  });

  /* ============================================================
     View helpers
     ============================================================ */
  // The simulator on the current experiment page; stopped when the page changes
  // so its animation loop doesn't keep running in the background.
  let activeSim = null;
  function stopActiveSim() {
    if (activeSim) { try { activeSim.destroy(); } catch (err) { console.warn('[sim destroy]', err); } activeSim = null; }
  }

  function setView(node) {
    const v = $('#view'); if (!v) return;
    v.innerHTML = ''; v.appendChild(node); window.scrollTo(0, 0);
    observeReveals(v); attachSpecular(v);
    $$('.card, .panel, .home-continue', v).forEach(el => attachTilt(el, 4));
    $$('[data-count]', v).forEach(el => {
      const to = Number(el.getAttribute('data-count'));
      const decimals = Number(el.getAttribute('data-decimals') || 0);
      const suffix = el.getAttribute('data-suffix') || '';
      const prefix = el.getAttribute('data-prefix') || '';
      countUp(el, to, { decimals, suffix, prefix });
    });
  }
  function wrap(content) {
    const w = document.createElement('div');
    w.className = 'view-wrap';
    if (typeof content === 'string') w.innerHTML = content;
    else w.appendChild(content);
    return w;
  }

  /* ============================================================
     Welcome — one question: "What's your name?"
     No account, no e-mail, no password. The name stays on this device.
     ============================================================ */
  function welcomeView() {
    const root = document.createElement('div');
    root.className = 'signin';

    root.innerHTML = `
      <div class="signin__card glass glass--refract">
        <div class="signin__brand">
          <span class="signin__mark">${icons.svg('flask', { size: 28, sw: 1.75 })}</span>
          <h1>Virtual Lab</h1>
          <p>Practise science experiments on your phone.</p>
        </div>

        <form id="welcome-form" style="display:flex;flex-direction:column;gap:16px" novalidate>
          <div class="field">
            <label class="field__label" for="on-name" style="font-size:17px;line-height:22px;font-weight:600;color:var(--ink-1)">What's your name?</label>
            <input class="input" id="on-name" name="name" type="text" maxlength="40" autocomplete="given-name" autocapitalize="words" enterkeyhint="go" placeholder="e.g. Aarav">
            <span class="field__hint">We use it to greet you. It stays on this device.</span>
            <span class="field__error" id="on-name-err" hidden></span>
          </div>
          <button class="btn btn--primary btn--lg" type="submit" id="start-btn">
            <span>Start</span>${icons.svg('arrow-right', { size: 18 })}
          </button>
        </form>
      </div>`;

    const form = root.querySelector('#welcome-form');
    const nameEl = root.querySelector('#on-name');
    const nameErr = root.querySelector('#on-name-err');

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      nameErr.hidden = true;
      const name = VL.cleanName(nameEl.value);
      if (!name) {
        nameErr.textContent = 'Please type your name.';
        nameErr.hidden = false;
        nameEl.focus();
        return;
      }
      store.update(s => { s.profile = { name, createdAt: Date.now() }; });
      markActiveToday();
      bus.emit('profile');
      toast.success(`Welcome, ${name.split(' ')[0]}.`);
      // Lets the home page delay its entrance until the tick animation clears.
      try { sessionStorage.setItem('vl_just_started', '1'); } catch (_) {}
      router.replace('/home');
      setTimeout(() => playSuccess(), 300);
    });

    return root;
  }

  /* ============================================================
     Home
     ============================================================ */
  function relativeDay(ts) {
    if (!ts) return 'never';
    const d = Math.floor((Date.now() - ts) / 86400000);
    if (d <= 0) return 'today';
    if (d === 1) return 'yesterday';
    if (d < 7) return `${d} days ago`;
    return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  function homeView() {
    const p = profile();
    const streak = streakDays();

    let justStarted = false;
    try {
      justStarted = sessionStorage.getItem('vl_just_started') === '1';
      if (justStarted) sessionStorage.removeItem('vl_just_started');
    } catch (_) {}

    const facts = [
      "⚡ Did you know? A single lightning bolt contains about 1 billion joules of energy.",
      "💧 Did you know? Water is one of the few substances found naturally on Earth as a solid, a liquid and a gas.",
      "📄 Did you know? If you could fold a piece of paper 42 times, it would reach the moon.",
      "🪙 Did you know? The human body contains about 0.2 milligrams of gold.",
      "☀️ Did you know? Light from the Sun takes about 8 minutes and 20 seconds to reach Earth.",
      "🌌 Did you know? A teaspoon of neutron star material would weigh about 6 billion tons.",
      "🗼 Did you know? The Eiffel Tower is about 15 centimeters taller in the summer due to thermal expansion.",
      "🔬 Did you know? There are more atoms in a single glass of water than there are glasses of water in all the oceans."
    ];

    const root = document.createElement('div');
    root.innerHTML = `
      <div class="home-hero-center">
        
        <div class="hero-glass-panel" id="hero-panel" style="${justStarted ? 'opacity: 0; transform: translateY(20px);' : ''}">
          <h1 class="hero-title">
            <span class="hero-greeting">Welcome, 👋</span><br>
            <span class="hero-name">${escapeHtml(p.name)}.</span>
          </h1>
          <p class="hero-sub">Get ready with your lab coat. 🥼</p>
          
          <div class="hero-action">
            <a href="#/experiments" class="btn btn--primary btn--lg btn-hero pulse-hover">
              <span>Go to Experiments</span>
              ${icons.svg('arrow-right', { size: 20 })}
            </a>
          </div>

          <div style="margin-top: 32px; padding-top: 24px; border-top: 1px solid var(--line);">
            <p id="fun-fact" class="hero-fact-text">${facts[0]}</p>
            <button id="next-fact" class="btn btn--ghost btn--sm" style="color: var(--blue);">
              ${icons.svg('refresh', { size: 14 })}<span>Another fact</span>
            </button>
          </div>
          
          ${streak > 0 ? `
            <div class="hero-streak" style="margin-top: 24px;">
              <span class="chip chip--blue">${icons.svg('sparkle', { size: 14 })} ${streak}-day streak 🔥</span>
            </div>
          ` : ''}
        </div>
      </div>
    `;

    // Just started: wait for the tick + confetti, then fade the panel in.
    if (justStarted) {
      setTimeout(() => {
        const panel = root.querySelector('#hero-panel');
        if (panel) {
          // Add smooth transition
          panel.style.transition = 'opacity 0.8s cubic-bezier(0.2, 0.8, 0.2, 1), transform 0.8s cubic-bezier(0.2, 0.8, 0.2, 1)';
          // Trigger the fade in
          panel.style.opacity = '1';
          panel.style.transform = 'translateY(0)';
        }
      }, 1600); // 1600ms = waits for the tick mark and confetti to clear
    }

    // Fact generator logic
    const factEl = root.querySelector('#fun-fact');
    let factIndex = 0;
    root.querySelector('#next-fact').addEventListener('click', () => {
      factEl.style.opacity = '0';
      setTimeout(() => {
        factIndex = (factIndex + 1) % facts.length;
        factEl.textContent = facts[factIndex];
        factEl.style.opacity = '1';
      }, 300);
    });

    if (VL.attachTilt) VL.attachTilt(root.querySelector('.hero-glass-panel'), 5);

    return root;
  }
  /* ============================================================
     Experiment metadata for flip cards
     ============================================================ */
  const EXP_INFO = {
    e_pendulum: {
      scientist: 'Galileo Galilei', year: 'c. 1602',
      formula: 'T = 2π√(L/g)',
      learn: 'How period depends only on length (not mass), and how to estimate g from the slope.'
    },
    e_ohm: {
      scientist: 'Georg Simon Ohm', year: '1827',
      formula: 'V = IR',
      learn: 'Verify Ohm\'s law and derive an unknown resistance from the V–I slope.'
    },
    e_titration: {
      scientist: 'F. A. H. Descroizilles', year: '1806',
      formula: 'M₁V₁ = M₂V₂',
      learn: 'Find an unknown acid concentration by standardising with a base.'
    },
    e_projectile: {
      scientist: 'Galileo Galilei', year: '1638',
      formula: 'R = u² sin(2θ) / g',
      learn: 'How launch angle controls range, and why 45° is optimal.'
    },
    e_magnetic: {
      scientist: 'Hans Christian Ørsted', year: '1820',
      formula: 'B = μ₀I / (2πr)',
      learn: 'How magnetic field strength falls off with distance from a straight wire.'
    },
    e_lens: {
      scientist: 'Ibn al-Haytham', year: 'c. 1021',
      formula: '1/f = 1/v + 1/u',
      learn: 'Real vs. virtual images and how object distance controls magnification.'
    },
    e_ph: {
      scientist: 'S. P. L. Sørensen', year: '1909',
      formula: 'pH = −log₁₀[H⁺]',
      learn: 'Read the pH scale and recognise acids and bases from indicator colours.'
    },
        e_refraction: {
      scientist: 'Willebrord Snellius', year: '1621',
      formula: 'n₁ sin i = n₂ sin r',
      learn: 'How light bends when it enters a denser medium, and how to derive the refractive index from measured angles.'
    },
    e_flame: {
      scientist: 'Bunsen & Kirchhoff', year: '1860',
      formula: 'E = hc / λ',
      learn: 'How each metal has a signature flame colour, and how the wavelength identifies the element.'
    }
  };

  /* Lightweight mini-preview for each experiment. */
  function miniPreview(id) {
    const reduce = VL.prefersReducedMotion();
    switch (id) {
      case 'e_pendulum':
        return `
          <svg viewBox="0 0 100 100" class="mp">
            <g class="mp-pend-arm">
              <line x1="50" y1="10" x2="50" y2="72" stroke="var(--ink-3)" stroke-width="1.5"/>
              <circle cx="50" cy="72" r="8" fill="var(--blue)"/>
            </g>
            <circle cx="50" cy="10" r="2.2" fill="var(--ink-3)"/>
          </svg>`;
      case 'e_ohm':
        return `
          <svg viewBox="0 0 100 70" class="mp">
            <path d="M15 55 L15 15 L85 15 L85 55 Z" fill="none" stroke="var(--ink-4)" stroke-width="1.5" opacity="0.4"/>
            <path d="M15 55 L15 15 L85 15 L85 55 Z" fill="none" stroke="var(--blue)" stroke-width="2" stroke-dasharray="4 8" class="mp-flow"/>
            <circle cx="50" cy="15" r="6" fill="var(--surface-1)" stroke="var(--ink-3)" stroke-width="1.2"/>
            <rect x="78" y="30" width="14" height="14" rx="2" fill="var(--surface-1)" stroke="var(--ink-3)" stroke-width="1.2"/>
          </svg>`;
      case 'e_titration':
        return `
          <svg viewBox="0 0 100 100" class="mp">
            <rect x="42" y="8" width="16" height="48" rx="4" fill="none" stroke="var(--ink-3)" stroke-width="1.5"/>
            <rect x="44" y="26" width="12" height="28" rx="2" fill="var(--blue)" opacity="0.5"/>
            <line x1="50" y1="56" x2="50" y2="66" stroke="var(--ink-3)" stroke-width="1.5"/>
            <circle cx="50" cy="70" r="2.2" fill="var(--blue)" class="mp-drop"/>
            <path d="M32 72 L68 72 L74 92 L26 92 Z" fill="var(--blue)" opacity="0.22" stroke="var(--ink-3)" stroke-width="1.2"/>
          </svg>`;
      case 'e_projectile':
        return `
          <svg viewBox="0 0 100 70" class="mp">
            <line x1="10" y1="60" x2="90" y2="60" stroke="var(--ink-4)" stroke-width="1" opacity="0.5"/>
            <path d="M10 60 Q50 -10 90 60" fill="none" stroke="var(--blue)" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.55"/>
            <circle r="4" fill="var(--blue)">
              ${reduce ? '' : '<animateMotion dur="2.4s" repeatCount="indefinite" path="M10 60 Q50 -10 90 60"/>'}
            </circle>
          </svg>`;
      case 'e_magnetic':
        return `
          <svg viewBox="0 0 100 100" class="mp">
            <line x1="50" y1="8" x2="50" y2="92" stroke="var(--ink-3)" stroke-width="2"/>
            <circle cx="50" cy="50" r="14" fill="none" stroke="var(--blue)" stroke-width="1.2" stroke-dasharray="3 3" class="mp-ring mp-ring-1"/>
            <circle cx="50" cy="50" r="24" fill="none" stroke="var(--blue)" stroke-width="1.2" stroke-dasharray="3 3" class="mp-ring mp-ring-2"/>
            <circle cx="50" cy="50" r="34" fill="none" stroke="var(--blue)" stroke-width="1.2" stroke-dasharray="3 3" class="mp-ring mp-ring-3"/>
          </svg>`;
      case 'e_lens':
        return `
          <svg viewBox="0 0 100 80" class="mp">
            <line x1="10" y1="40" x2="90" y2="40" stroke="var(--ink-4)" stroke-width="0.8" opacity="0.5"/>
            <ellipse cx="50" cy="40" rx="5" ry="28" fill="var(--blue-soft)" stroke="var(--blue)" stroke-width="1.2"/>
            <circle cx="66" cy="40" r="2" fill="var(--ink-3)"/>
            <circle cx="34" cy="40" r="2" fill="var(--ink-3)"/>
            <path d="M20 22 L50 22 L66 40" stroke="var(--orange)" stroke-width="1.2" fill="none" class="mp-ray"/>
            <path d="M20 58 L50 58 L66 40" stroke="var(--purple)" stroke-width="1.2" fill="none" class="mp-ray"/>
          </svg>`;
      case 'e_ph':
        return `
          <svg viewBox="0 0 80 100" class="mp">
            <rect x="22" y="42" width="36" height="48" rx="3" fill="none" stroke="var(--ink-3)" stroke-width="1.5"/>
            <rect x="25" y="60" width="30" height="27" rx="2" class="mp-ph-fill"/>
          </svg>`;
              case 'e_refraction':
        return `
          <svg viewBox="0 0 100 80" class="mp">
            <rect x="0" y="40" width="100" height="40" fill="var(--blue-soft)" opacity="0.5"/>
            <line x1="0" y1="40" x2="100" y2="40" stroke="var(--ink-4)" stroke-width="1"/>
            <line x1="50" y1="6" x2="50" y2="74" stroke="var(--ink-4)" stroke-width="0.8" stroke-dasharray="2 2" opacity="0.5"/>
            <path d="M20 10 L50 40" stroke="var(--orange)" stroke-width="2" stroke-linecap="round" class="mp-ray"/>
            <path d="M50 40 L68 72" stroke="var(--blue)" stroke-width="2" stroke-linecap="round" class="mp-ray"/>
          </svg>`;
      case 'e_flame':
        return `
          <svg viewBox="0 0 100 100" class="mp">
            <rect x="35" y="82" width="30" height="12" rx="2" fill="var(--ink-4)"/>
            <rect x="44" y="74" width="12" height="8" rx="1" fill="var(--ink-3)"/>
            <path d="M50 15 Q35 45 40 65 Q42 75 50 78 Q58 75 60 65 Q65 45 50 15 Z" fill="#ffb400" opacity="0.85" class="mp-flame"/>
            <path d="M50 35 Q44 55 45 68 Q46 73 50 76 Q54 73 55 68 Q56 55 50 35 Z" fill="#fff" opacity="0.4"/>
          </svg>`;
      default:
        return `<svg viewBox="0 0 100 100" class="mp"><circle cx="50" cy="50" r="30" fill="none" stroke="var(--ink-3)" stroke-width="1.5" opacity="0.4"/></svg>`;

    }
  }

  /* Wire the hover-5s flip and touch-tap behaviour on a card. */
  function attachFlipCard(el, expId) {
    const timerFill = el.querySelector('.exp-card3d__timer-fill');
    const front = el.querySelector('[data-front]');
    const backBtn = el.querySelector('[data-back]');
    const isTouch = window.matchMedia('(hover: none)').matches;
    let t = null;

    const flip = (on) => el.classList.toggle('flipped', !!on);

    const clearTimer = () => {
      if (t) { clearTimeout(t); t = null; }
      el.classList.remove('hovering');
      if (timerFill) {
        timerFill.style.animation = 'none';
        void timerFill.offsetWidth; /* restart */
      }
    };

    el.addEventListener('mouseenter', () => {
      if (isTouch || el.classList.contains('flipped')) return;
      clearTimer();
      el.classList.add('hovering');
      if (timerFill) timerFill.style.animation = '';
      t = setTimeout(() => {
        flip(true);
        el.classList.remove('hovering');
        t = null;
      }, 1000);
    });

    el.addEventListener('mouseleave', clearTimer);

    front.addEventListener('click', () => {
      if (isTouch && !el.classList.contains('flipped')) { flip(true); return; }
      router.go('/experiments/' + expId);
    });

    if (backBtn) backBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      flip(false);
    });

    el.tabIndex = 0;
    el.setAttribute('role', 'link');
    el.setAttribute('aria-label', 'Open experiment');
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (el.classList.contains('flipped')) router.go('/experiments/' + expId);
        else flip(true);
      }
    });
  }

  /* ============================================================
     Experiments list — Phase 8 flip cards
     ============================================================ */
  function experimentsView() {
    const all = experiments();
    const state = { q: '', subject: 'All', difficulty: 'All', sort: 'easiest' };
    const subjects = ['All', ...Array.from(new Set(all.map(e => e.subject)))];
    const difficulties = ['All', 'Easy', 'Medium', 'Hard'];
    const diffDots = { Easy: 1, Medium: 2, Hard: 3 };

    const root = document.createElement('div');
    root.innerHTML = `
      <div class="section-head"><h2>Experiments</h2><span style="color:var(--ink-3);font-size:14px" id="exp-count">${all.length} experiments</span></div>
      <div class="list-tools">
        <div class="search-wrap">${icons.svg('search', { size: 18 })}<input class="input" id="exp-search" type="search" placeholder="Search by title or aim…" aria-label="Search experiments"></div>
        <div class="filters">
          ${subjects.map(sub => `<button class="tab" type="button" data-subject="${escapeHtml(sub)}"${sub === 'All' ? ' aria-selected="true"' : ''}>${escapeHtml(sub)}</button>`).join('')}
          <span class="spacer"></span>
          <select class="select" id="exp-diff" aria-label="Difficulty" style="max-width:170px">${difficulties.map(d => `<option value="${d}">${d === 'All' ? 'All difficulties' : d}</option>`).join('')}</select>
          <select class="select" id="exp-sort" aria-label="Sort by" style="max-width:170px"><option value="easiest">Easiest first</option><option value="shortest">Shortest first</option><option value="recent">Recently added</option></select>
        </div>
      </div>
      <div class="exp-grid3d" id="exp-grid" data-stagger></div>`;

    const grid = root.querySelector('#exp-grid');
    const count = root.querySelector('#exp-count');

    function filtered() {
      let list = all.slice();
      const q = state.q.trim().toLowerCase();
      if (q) list = list.filter(e => e.title.toLowerCase().includes(q) || e.aim.toLowerCase().includes(q));
      if (state.subject !== 'All') list = list.filter(e => e.subject === state.subject);
      if (state.difficulty !== 'All') list = list.filter(e => e.difficulty === state.difficulty);
      if (state.sort === 'easiest') list.sort((a, b) => (diffDots[a.difficulty] || 9) - (diffDots[b.difficulty] || 9) || a.duration - b.duration);
      else if (state.sort === 'shortest') list.sort((a, b) => a.duration - b.duration);
      else if (state.sort === 'recent') list.sort((a, b) => (b.order || 0) - (a.order || 0));
      return list;
    }

    function card(e) {
      const status = statusFor(e.id);
      const info = EXP_INFO[e.id] || {};
      const preview = miniPreview(e.id);

      const el = document.createElement('div');
      el.className = 'exp-card3d';
      el.dataset.expId = e.id;
      el.innerHTML = `
        <div class="exp-card3d__inner">
          <div class="exp-card3d__face exp-card3d__front" data-front>
            <div class="exp-card3d__preview">${preview}</div>
            <div class="exp-card3d__body">
              <div class="exp-card3d__title">${escapeHtml(e.title)}</div>
              <div class="exp-card3d__meta" style="flex-wrap:wrap; gap:6px">
                <span class="chip">${escapeHtml(e.subject)}</span>
                <span style="color:var(--ink-3);font-size:12px;margin-left:auto">${e.duration} min</span>
              </div>
              <div style="margin-top:4px; display:flex; justify-content:space-between; align-items:center;">
                <span style="font-size:12px; color:var(--ink-3); text-transform:capitalize">${escapeHtml(e.difficulty)}</span>
                ${statusChip(status)}
              </div>
            </div>
            <svg class="exp-card3d__timer" viewBox="0 0 26 26" aria-hidden="true">
              <circle cx="13" cy="13" r="11" fill="none" stroke="var(--fill-2)" stroke-width="2"/>
              <circle cx="13" cy="13" r="11" fill="none" stroke="var(--blue)" stroke-width="2"
                      stroke-dasharray="69.115" stroke-dashoffset="69.115" class="exp-card3d__timer-fill"/>
            </svg>
          </div>
          <div class="exp-card3d__face exp-card3d__back">
            <div class="exp-card3d__back-body">
              <div class="card__eyebrow">About this experiment</div>
              <h3>${escapeHtml(e.title)}</h3>
              <p class="exp-card3d__aim">${escapeHtml(e.aim)}</p>
              ${info.scientist ? `<p class="exp-card3d__sci"><b>${escapeHtml(info.scientist)}</b>${info.year ? ` · ${info.year}` : ''}</p>` : ''}
              ${info.formula ? `<div class="exp-card3d__formula">${escapeHtml(info.formula)}</div>` : ''}
              ${info.learn ? `<p class="exp-card3d__learn"><b>You'll learn:</b> ${escapeHtml(info.learn)}</p>` : ''}
            </div>
            <div class="exp-card3d__back-actions">
              <button class="btn btn--sm" type="button" data-back>Back</button>
              <a class="btn btn--primary btn--sm" href="#/experiments/${e.id}" data-start>Start experiment</a>
            </div>
          </div>
        </div>`;

      attachFlipCard(el, e.id);
      return el;
    }

    function paint() {
      const list = filtered();
      count.textContent = `${list.length} of ${all.length} experiments`;
      grid.innerHTML = '';
      if (!list.length) {
        grid.innerHTML = `<div class="panel" style="grid-column:1/-1"><div class="empty-note">No experiment matches those filters.<br><button class="btn btn--sm" style="margin-top:12px" type="button" data-clear>${icons.svg('refresh', { size: 14 })}<span>Clear filters</span></button></div></div>`;
        grid.querySelector('[data-clear]').addEventListener('click', () => {
          state.q = ''; state.subject = 'All'; state.difficulty = 'All'; state.sort = 'easiest';
          root.querySelector('#exp-search').value = '';
          root.querySelector('#exp-diff').value = 'All';
          root.querySelector('#exp-sort').value = 'easiest';
          $$('.tab', root).forEach(t => t.setAttribute('aria-selected', String(t.dataset.subject === 'All')));
          paint();
        });
        return;
      }
      list.forEach(e => grid.appendChild(card(e)));
      observeReveals(root);
    }

    root.querySelector('#exp-search').addEventListener('input', debounce((e) => { state.q = e.target.value; paint(); }, 120));
    $$('.tab', root).forEach(t => t.addEventListener('click', () => {
      state.subject = t.dataset.subject;
      $$('.tab', root).forEach(x => x.setAttribute('aria-selected', String(x === t)));
      paint();
    }));
    root.querySelector('#exp-diff').addEventListener('change', (e) => { state.difficulty = e.target.value; paint(); });
    root.querySelector('#exp-sort').addEventListener('change', (e) => { state.sort = e.target.value; paint(); });
    queueMicrotask(paint);
    return root;
  }

  /* ============================================================
     Experiment page
     ============================================================ */
  const STEPS = [
    { id: 'aim', label: 'Aim' }, { id: 'theory', label: 'Theory' },
    { id: 'sim', label: 'Simulate' }, { id: 'obs', label: 'Observe' },
    { id: 'graph', label: 'Graph' },
    { id: 'conclusion', label: 'Conclusion' }
  ];

  const EXP_CONFIG = {
    e_pendulum: {
      simulator: 'pendulum',
      columns: [
        { key: 'L', label: 'Length', unit: 'm', decimals: 2 },
        { key: 'T', label: 'Period', unit: 's', decimals: 3 },
        { key: 'T2', label: 'T²', unit: 's²', decimals: 3 }
      ],
      record: (sim) => ({ L: sim.L, T: sim.T, T2: Number((sim.T * sim.T).toFixed(4)) }),
      plot: { x: 'L', y: 'T2', xLabel: 'Length L (m)', yLabel: 'T² (s²)', throughOrigin: true }
    },
    e_ohm: {
      simulator: 'ohm',
      columns: [
        { key: 'V', label: 'Voltage', unit: 'V', decimals: 2 },
        { key: 'R', label: 'Resistance', unit: 'Ω', decimals: 2 },
        { key: 'I', label: 'Current', unit: 'A', decimals: 3 }
      ],
      record: (sim) => ({ V: sim.V, R: sim.R, I: sim.I }),
      plot: { x: 'I', y: 'V', xLabel: 'Current I (A)', yLabel: 'Voltage V (V)', throughOrigin: true }
    },
    e_titration: {
      simulator: 'titration',
      columns: [
        { key: 'trial', label: 'Trial', unit: '', decimals: 0 },
        { key: 'V', label: 'Volume of NaOH', unit: 'mL', decimals: 1 },
        { key: 'M', label: 'Molarity of HCl', unit: 'M', decimals: 4 }
      ],
      record: (sim, rows) => ({ trial: rows.length + 1, V: sim.V, M: sim.M == null ? null : sim.M }),
      plot: { x: 'trial', y: 'V', xLabel: 'Trial number', yLabel: 'Volume of NaOH (mL)', throughOrigin: false }
    },
    e_projectile: {
      simulator: 'projectile',
      columns: [
        { key: 'u', label: 'Launch speed', unit: 'm/s', decimals: 1 },
        { key: 'angle', label: 'Angle', unit: '°', decimals: 1 },
        { key: 'R', label: 'Range', unit: 'm', decimals: 2 }
      ],
      record: (sim) => ({ u: sim.u, angle: sim.angle, R: sim.R }),
      plot: { x: 'angle', y: 'R', xLabel: 'Launch angle θ (°)', yLabel: 'Range R (m)', throughOrigin: false }
    },
    e_magnetic: {
      simulator: 'magnetic',
      columns: [
        { key: 'I', label: 'Current', unit: 'A', decimals: 2 },
        { key: 'r', label: 'Distance', unit: 'cm', decimals: 1 },
        { key: 'B', label: 'Field B', unit: 'mT', decimals: 3 }
      ],
      record: (sim) => ({ I: sim.I, r: sim.r, B: sim.B }),
      plot: { x: 'r', y: 'B', xLabel: 'Distance r (cm)', yLabel: 'Field B (mT)', throughOrigin: false }
    },
    e_lens: {
      simulator: 'lens',
      columns: [
        { key: 'u', label: 'Object distance', unit: 'cm', decimals: 1 },
        { key: 'v', label: 'Image distance', unit: 'cm', decimals: 2 },
        { key: 'm', label: 'Magnification', unit: '', decimals: 2 }
      ],
      record: (sim) => ({ u: sim.u, v: sim.v, m: sim.m }),
      plot: { x: 'u', y: 'v', xLabel: 'Object distance u (cm)', yLabel: 'Image distance v (cm)', throughOrigin: false }
    },
    e_ph: {
      simulator: 'ph',
      columns: [
        { key: 'solution', label: 'Solution', unit: '', decimals: 0 },
        { key: 'pH', label: 'pH', unit: '', decimals: 1 }
      ],
      record: (sim, rows) => ({ index: rows.length + 1, solution: sim.solution, pH: sim.pH }),
      plot: { x: 'index', y: 'pH', xLabel: 'Reading #', yLabel: 'pH', throughOrigin: false }
    },
        e_refraction: {
      simulator: 'refraction',
      columns: [
        { key: 'i', label: 'Angle of incidence', unit: '°', decimals: 1 },
        { key: 'r', label: 'Angle of refraction', unit: '°', decimals: 2 },
        { key: 'sinI', label: 'sin i', unit: '', decimals: 4 },
        { key: 'sinR', label: 'sin r', unit: '', decimals: 4 }
      ],
      record: (sim) => ({ i: sim.i, r: sim.r, sinI: sim.sinI, sinR: sim.sinR }),
      plot: { x: 'sinR', y: 'sinI', xLabel: 'sin r', yLabel: 'sin i', throughOrigin: true }
    },
    e_flame: {
      simulator: 'flame',
      columns: [
        { key: 'metal', label: 'Metal', unit: '', decimals: 0 },
        { key: 'colour', label: 'Flame colour', unit: '', decimals: 0 },
        { key: 'wavelength', label: 'Wavelength', unit: 'nm', decimals: 0 }
      ],
      record: (sim, rows) => ({ index: rows.length + 1, metal: sim.metal, colour: sim.colour, wavelength: sim.wavelength }),
      plot: { x: 'index', y: 'wavelength', xLabel: 'Reading #', yLabel: 'Wavelength (nm)', throughOrigin: false }
    }
  };

  function draftFor(expId) { return drafts()[expId] || null; }
  function saveDraft(expId, patch) {
    return store.update(s => {
      s.drafts = s.drafts || {};
      s.drafts[expId] = Object.assign(
        { readings: [], conclusion: '', updatedAt: Date.now() },
        s.drafts[expId] || {}, patch, { updatedAt: Date.now() }
      );
    });
  }
  function clearDraft(expId) {
    store.update(s => { if (s.drafts) delete s.drafts[expId]; });
  }

  function quizzesView() {
    const results = quizResults();
    const allQuizzes = experiments().filter(e => e.quiz && e.quiz.length > 0);

    const root = document.createElement('div');
    
    root.innerHTML = `
      <div class="section-head">
        <h2>Quizzes</h2>
        <span style="color:var(--ink-3);font-size:14px">${allQuizzes.length} available</span>
      </div>
      <p style="color:var(--ink-3);font-size:15px;margin-bottom:20px">
        Test your knowledge. Quizzes are separate from experiment reports, so you can take them anytime.
      </p>

      <div class="exp-grid" data-stagger>
        ${allQuizzes.map((e, i) => {
          const res = results[e.id];
          const isDone = !!res;
          const score = isDone ? `${res.score}/${res.total}` : null;

          return `
            <div class="panel fade-up" style="display:flex;flex-direction:column;gap:12px;padding:20px;border-radius:20px;">
              <div class="exp-card__head">
                <div>
                  <div class="chip" style="margin-bottom:8px">${escapeHtml(e.subject)}</div>
                  <div class="exp-card__title">${escapeHtml(e.title)}</div>
                </div>
              </div>
              
              <div style="font-size:14px;color:var(--ink-3)">
                ${e.quiz.length} question${e.quiz.length === 1 ? '' : 's'}
              </div>

              <div style="margin-top:auto; padding-top:16px; display:flex; align-items:center; justify-content:space-between; border-top:1px solid var(--line);">
                ${isDone 
                  ? `<span class="chip chip--green">${icons.svg('check', { size: 12 })} Score: ${score}</span>`
                  : `<span class="chip chip--orange">Not taken yet</span>`
                }
                <a href="#/quiz/${e.id}" class="btn btn--primary btn--sm">
                  ${isDone ? 'Retake Quiz' : 'Start Quiz'} ${icons.svg('arrow-right', { size: 14 })}
                </a>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;

    // If there are no quizzes, show a nice empty state
    if (allQuizzes.length === 0) {
      root.innerHTML = `
        <div class="section-head"><h2>Quizzes</h2></div>
        <div class="panel">
          <div class="empty-note">No quizzes yet.</div>
        </div>
      `;
    }

    return root;
  }
    const APPARATUS_ICONS = {
    stand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 22h16M6 22V4h12v18M12 4v8"/></svg>',
    bob: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="16" r="6"/><path d="M12 2v8"/></svg>',
    thread: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 2s-4 4-4 10 4 10 4 10 4-4 4-10-4-10-4-10z"/></svg>',
    scale: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="10" width="20" height="4" rx="1"/><path d="M6 10v-2M10 10v-3M14 10v-3M18 10v-2"/></svg>',
    stopwatch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/></svg>',
    battery: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="7" width="16" height="10" rx="2"/><path d="M18 10h3v4h-3M6 10v4M10 10v4M14 10v4"/></svg>',
    circuit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 6h16v12H4z"/><circle cx="12" cy="12" r="2"/><path d="M12 6v4M12 14v4"/></svg>',
    meter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="9"/><path d="M12 12l4-4"/></svg>',
    wire: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 12c4 0 4-6 8-6s4 12 8 12 4-6 4-6"/></svg>',
    beaker: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M6 3v18h12V3M6 12h12M4 3h16M4 21h16"/></svg>',
    burette: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M8 2h8v16H8zM10 18v2h4v-2M10 8h4"/></svg>',
    flask: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 2h6M10 2v6L4 20a2 2 0 002 2h12a2 2 0 002-2L14 8V2"/><path d="M7 15h10"/></svg>',
    pipette: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 2v20M9 4h6v4H9zM10 18h4v4h-4z"/></svg>',
    lens: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><ellipse cx="12" cy="12" rx="4" ry="10"/></svg>',
    laser: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="9" width="12" height="6" rx="2"/><path d="M14 12h8M18 9l4 3-4 3"/></svg>',
    burner: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="8" y="20" width="8" height="4" rx="1"/><path d="M10 20V10h4v10M12 10V4M9 4h6"/><path d="M8 4c-2-2-4 0-4 2s2 4 4 2M16 4c2-2 4 0 4 2s-2 4-4 2"/></svg>',
    goggles: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 10a4 4 0 014-4h12a4 4 0 014 4v4a4 4 0 01-4 4H6a4 4 0 01-4-4v-4z"/><path d="M10 14h4"/></svg>',
    paper: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M6 2h9l5 5v15H6z"/><path d="M15 2v5h5M9 12h6M9 16h6M9 8h2"/></svg>',
    protractor: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 22a10 10 0 1110-10"/><path d="M12 16l6-6M12 12v10"/></svg>',
    misc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-2 2 2 2 0 01-2-2v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83 0 2 2 0 010-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 01-2-2 2 2 0 012-2h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 010-2.83 2 2 0 012.83 0l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 012-2 2 2 0 012 2v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 0 2 2 0 010 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 012 2 2 2 0 01-2 2h-.09a1.65 1.65 0 00-1.51 1z"/></svg>'
  };

  // Helper to find the right icon based on the text name
  function getAppIcon(name) {
    const n = name.toLowerCase();
    if (n.includes('stand')) return APPARATUS_ICONS.stand;
    if (n.includes('bob')) return APPARATUS_ICONS.bob;
    if (n.includes('thread') || n.includes('string')) return APPARATUS_ICONS.thread;
    if (n.includes('scale') || n.includes('tape') || n.includes('ruler')) return APPARATUS_ICONS.scale;
    if (n.includes('stopwatch')) return APPARATUS_ICONS.stopwatch;
    if (n.includes('battery') || n.includes('supply') || n.includes('eliminator')) return APPARATUS_ICONS.battery;
    if (n.includes('rheostat') || n.includes('resistor') || n.includes('circuit')) return APPARATUS_ICONS.circuit;
    if (n.includes('ammeter') || n.includes('voltmeter')) return APPARATUS_ICONS.meter;
    if (n.includes('wire')) return APPARATUS_ICONS.wire;
    if (n.includes('beaker') || n.includes('test tube')) return APPARATUS_ICONS.beaker;
    if (n.includes('burette')) return APPARATUS_ICONS.burette;
    if (n.includes('flask')) return APPARATUS_ICONS.flask;
    if (n.includes('pipette') || n.includes('dropper')) return APPARATUS_ICONS.pipette;
    if (n.includes('lens')) return APPARATUS_ICONS.lens;
    if (n.includes('laser')) return APPARATUS_ICONS.laser;
    if (n.includes('burner')) return APPARATUS_ICONS.burner;
    if (n.includes('goggles')) return APPARATUS_ICONS.goggles;
    if (n.includes('paper') || n.includes('chart')) return APPARATUS_ICONS.paper;
    if (n.includes('protractor')) return APPARATUS_ICONS.protractor;
    return APPARATUS_ICONS.misc;
  }
  function experimentPage(id) {
    const exp = experimentById(id);
    if (!exp) { router.replace('/experiments'); return null; }

    const cfg = EXP_CONFIG[id];
    const hasSimulator = cfg && typeof VL.simulators?.get === 'function' && VL.simulators.get(cfg.simulator);
    const safeCfg = cfg || {
      simulator: null,
      columns: [{ key: 'reading', label: 'Reading', unit: '', decimals: 2 }],
      record: () => null,
      plot: { x: 'x', y: 'y', xLabel: 'x', yLabel: 'y', throughOrigin: false }
    };

    const draft = draftFor(id) || { readings: [], conclusion: '' };
    const readingRows = Array.isArray(draft.readings) ? draft.readings.slice() : [];
    let conclusion = draft.conclusion || '';
    const savedBefore = reports().filter(r => r.experimentId === id);

    const root = document.createElement('div');
    const heroId = 'exp-hero-' + exp.id;

    root.innerHTML = `
      <div class="exp-hero glass" style="view-transition-name:${heroId}">
        <div class="exp-hero__left">
          <a class="back" href="#/experiments">${icons.svg('chevron-left', { size: 14 })}<span>All experiments</span></a>
          <h1>${escapeHtml(exp.title)}</h1>
          <div class="meta">
            <span class="chip chip--blue">${escapeHtml(exp.subject)}</span>
            <span class="chip">${exp.duration} min</span>
            <span class="chip">${escapeHtml(exp.difficulty)}</span>
            <span class="chip">${icons.svg('clock', { size: 12 })} autosaves</span>
            ${savedBefore.length ? `<span class="chip chip--green">${icons.svg('check', { size: 12 })} Completed</span>` : ''}
          </div>
        </div>
        <div style="text-align:right"><div class="card__eyebrow" style="margin-bottom:4px">Draft</div><div id="draft-state" style="font-size:13px;color:var(--ink-3)">Saved just now</div></div>
      </div>

      <nav class="stepper glass" aria-label="Experiment steps">
        ${STEPS.map((st, i) => `<a class="stepper__step" href="#sec-${st.id}" data-step="${st.id}"><span class="num">${i + 1}</span><span>${st.label}</span></a>`).join('')}
      </nav>

            <section class="exp-section panel" id="sec-aim">
        <h2>Aim</h2>
        <p>${escapeHtml(exp.aim)}</p>
        
        <div style="margin-top: 32px; padding-top: 24px; border-top: 1px solid var(--line);">
          <h3 style="font-size: 16px; font-weight: 600; margin-bottom: 16px;">Apparatus Required</h3>
          <div class="apparatus-grid">
            ${(exp.apparatus || []).map(item => `
              <div class="apparatus-card">
                <div class="apparatus-icon">${getAppIcon(item)}</div>
                <span class="apparatus-name">${escapeHtml(item)}</span>
              </div>
            `).join('')}
          </div>
        </div>
      </section>

      <section class="exp-section panel" id="sec-theory">
        <h2>Theory</h2>
        <p>${escapeHtml(exp.theory)}</p>
      </section>

      <section class="exp-section panel" id="sec-sim">
        <h2>Simulator</h2>
        <p style="color:var(--ink-3);font-size:15px">${hasSimulator
          ? 'Move the sliders. The readout updates live. When a run looks good, record it below.'
          : 'This experiment does not have an interactive simulator yet.'}</p>
        <div class="sim">
          <div class="sim__stage" id="sim-stage" role="img" aria-label="Simulator"></div>
          <div class="sim__controls" id="sim-controls"></div>
        </div>
      </section>

      <section class="exp-section panel" id="sec-obs">
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap">
          <h2 style="margin-bottom:0">Observations</h2>
          <button class="btn btn--primary btn--sm" type="button" id="record-reading" style="transition:all .2s"${hasSimulator ? '' : ' disabled aria-disabled="true"'}>${icons.svg('plus', { size: 14 })}<span>Record reading</span></button>
        </div>
        <div style="overflow:auto;margin-top:12px"><table class="obs-table" id="obs-table"><thead><tr>${safeCfg.columns.map(c => `<th>${escapeHtml(c.label)}${c.unit ? ` <span style="text-transform:none;letter-spacing:0">(${escapeHtml(c.unit)})</span>` : ''}</th>`).join('')}<th style="width:72px" aria-label="Actions"></th></tr></thead><tbody id="obs-body"></tbody></table></div>
        <div id="obs-empty"></div>
      </section>

      <section class="exp-section panel" id="sec-graph">
        <h2>Graph</h2>
        <div class="plot-wrap"><svg class="plot" id="plot" viewBox="0 0 480 320" role="img" aria-label="Auto-plotted graph"></svg></div>
        <div id="fit-line" style="font-size:13px;color:var(--ink-3);margin-top:6px"></div>
      </section>

            <!-- REPLACE THE OLD sec-quiz WITH THIS -->
      <section class="exp-section panel" id="sec-quiz-cta">
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px;">
          <div>
            <h2 style="margin:0;font-size:18px">Quick Check</h2>
            <p style="margin:4px 0 0;color:var(--ink-3);font-size:14px">Ready to test your knowledge on this experiment?</p>
          </div>
          <a href="#/quiz/${exp.id}" class="btn btn--primary">Take the Quiz ${icons.svg('arrow-right', { size: 16 })}</a>
        </div>
      </section>

      <section class="exp-section panel" id="sec-conclusion">
        <h2>Conclusion</h2>
        <p style="color:var(--ink-3);font-size:15px;margin-bottom:12px">Two or three sentences. What did you find, and does it match the theory?</p>
        <textarea class="textarea" id="conclusion" placeholder="e.g. T² vs L is a straight line through the origin, so T ∝ √L as predicted…"></textarea>
        <div class="submit-bar">
          <span class="submit-hint" id="submit-hint">Add readings and a conclusion to save your report.</span>
          <button class="btn" type="button" id="save-now">${icons.svg('check', { size: 16 })}<span>Save draft</span></button>
          <button class="btn btn--primary" type="button" id="save-report" disabled aria-disabled="true">${icons.svg('download', { size: 16 })}<span>Save report</span></button>
        </div>
      </section>`;

    const obsBody = root.querySelector('#obs-body');
    const obsEmpty = root.querySelector('#obs-empty');
    const plotEl = root.querySelector('#plot');
    const fitLineEl = root.querySelector('#fit-line');
    const conclEl = root.querySelector('#conclusion');
    const hint = root.querySelector('#submit-hint');
    conclEl.value = conclusion;

    let reportSaved = false;   // stops a late autosave from re-creating the draft
    let saveTimer = null;
    function markSaved() {
      const st = root.querySelector('#draft-state'); if (!st) return;
      st.textContent = 'Saved just now';
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { st.textContent = 'Draft saved'; }, 1600);
    }
    const autosave = debounce((patch) => { if (reportSaved) return; saveDraft(id, patch); markSaved(); }, 400);

    const sim = hasSimulator ? VL.simulators.get(cfg.simulator) : null;
    const stage = root.querySelector('#sim-stage');
    const controls = root.querySelector('#sim-controls');
    stopActiveSim();
    if (sim) { sim.mount(stage, controls, () => {}); activeSim = sim; }
    else {
      stage.innerHTML = `<div class="empty-note" style="padding:44px 20px;text-align:center"><b style="display:block;font-size:15px;color:var(--ink-2);margin-bottom:6px">Simulator coming soon</b><span style="font-size:13px">This experiment's interactive simulation is still being built.</span></div>`;
      controls.innerHTML = '';
    }

    function paintObs() {
      obsBody.innerHTML = '';
      if (!readingRows.length) obsEmpty.innerHTML = `<div class="empty-note">No readings yet.${hasSimulator ? ' Set the simulator, then press <b>Record reading</b>.' : ' Use the edit button in the table to enter readings manually.'}</div>`;
      else obsEmpty.innerHTML = '';

      readingRows.forEach((row, i) => {
        const tr = document.createElement('tr');
        tr.innerHTML = safeCfg.columns.map(c => {
          const v = row[c.key];
          const text = v == null ? '—' : (typeof v === 'number' ? v.toFixed(c.decimals) : String(v));
          return `<td class="tnum">${escapeHtml(text)}</td>`;
        }).join('') +
        `<td class="actions"><span class="row-actions"><button class="icon-btn" type="button" data-act="edit" data-i="${i}" aria-label="Edit">${icons.svg('edit', { size: 15 })}</button><button class="icon-btn" type="button" data-act="del" data-i="${i}" aria-label="Delete">${icons.svg('trash', { size: 15 })}</button></span></td>`;
        obsBody.appendChild(tr);
      });

      obsBody.querySelectorAll('[data-act]').forEach(b => {
        b.addEventListener('click', () => {
          const i = Number(b.dataset.i);
          if (b.dataset.act === 'del') {
            readingRows.splice(i, 1);
            saveDraft(id, { readings: readingRows });
            markSaved(); paintObs(); updateSubmitState();
          } else editReading(i);
        });
      });
      paintPlot(); updateSubmitState();
    }

    function editReading(i) {
      const row = Object.assign({}, readingRows[i] || {});
      const { dialog, close } = openDialog({
        title: `Edit reading ${i + 1}`,
        body: `<div style="display:flex;flex-direction:column;gap:16px">${safeCfg.columns.map(c => `<div class="field"><label class="field__label" for="ed-${c.key}">${escapeHtml(c.label)}${c.unit ? ` (${escapeHtml(c.unit)})` : ''}</label><input class="input" id="ed-${c.key}" type="text" value="${escapeHtml(String(row[c.key] ?? ''))}"></div>`).join('')}</div>`,
        foot: `<button class="btn" type="button" data-close>Cancel</button><button class="btn btn--primary" type="button" data-save>Save</button>`
      });
      dialog.querySelector('[data-save]').addEventListener('click', () => {
        safeCfg.columns.forEach(c => {
          const v = dialog.querySelector('#ed-' + c.key).value;
          if (v === '') { row[c.key] = null; return; }
          const num = Number(v);
          row[c.key] = Number.isFinite(num) && /^-?\d/.test(v) ? num : v;
        });
        readingRows[i] = row;
        saveDraft(id, { readings: readingRows });
        markSaved(); close(); paintObs();
      });
      dialog.querySelector('.input')?.focus();
    }

    root.querySelector('#record-reading').addEventListener('click', (e) => {
      if (!sim) return;
      const simState = sim.state() || {};
      const row = safeCfg.record(simState, readingRows);
      if (!row || Object.values(row).every(v => v == null)) { toast.warn('Nothing to record yet — adjust the simulator first.'); return; }
      readingRows.push(row);
      saveDraft(id, { readings: readingRows });
      markSaved(); paintObs();
      const btn = e.currentTarget;
      btn.style.transform = 'scale(0.95)';
      setTimeout(() => btn.style.transform = '', 150);
      if (navigator.vibrate) navigator.vibrate(40);
      toast.success(`Reading ${readingRows.length} added.`);
    });

    function niceNum(v) {
      const a = Math.abs(v);
      if (a >= 100) return v.toFixed(0);
      if (a >= 10) return v.toFixed(1);
      if (a >= 1) return v.toFixed(2);
      return v.toFixed(3);
    }
    function physicalSlopeNote(expId, slope) {
      if (expId === 'e_pendulum') { const g = 4 * Math.PI * Math.PI / slope; return `this gives g ≈ ${g.toFixed(2)} m/s²`; }
      if (expId === 'e_ohm') return `this gives R ≈ ${slope.toFixed(2)} Ω`;
      return '';
    }

    function paintPlot() {
      const { x, y, xLabel, yLabel, throughOrigin } = safeCfg.plot;
      const pts = readingRows.map(r => ({ x: Number(r[x]), y: Number(r[y]) })).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
      plotEl.innerHTML = '';
      const W = 480, H = 320, m = { t: 20, r: 20, b: 46, l: 60 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
      const NS = 'http://www.w3.org/2000/svg';
      const el = (t, attrs) => { const n = document.createElementNS(NS, t); for (const k in attrs) n.setAttribute(k, attrs[k]); return n; };

      plotEl.appendChild(el('line', { class: 'axis', x1: m.l, y1: m.t + ih, x2: m.l + iw, y2: m.t + ih }));
      plotEl.appendChild(el('line', { class: 'axis', x1: m.l, y1: m.t, x2: m.l, y2: m.t + ih }));
      const xl = el('text', { class: 'axis-label', x: m.l + iw / 2, y: H - 12, 'text-anchor': 'middle' }); xl.textContent = xLabel; plotEl.appendChild(xl);
      const yl = el('text', { class: 'axis-label', x: 14, y: m.t + ih / 2, 'text-anchor': 'middle', transform: `rotate(-90 14 ${m.t + ih / 2})` }); yl.textContent = yLabel; plotEl.appendChild(yl);

      if (!pts.length) {
        const empty = el('text', { class: 'tick-label', x: W / 2, y: H / 2, 'text-anchor': 'middle' });
        empty.textContent = 'No readings yet.';
        plotEl.appendChild(empty); fitLineEl.textContent = ''; return;
      }

      let xMin = Math.min(...pts.map(p => p.x)), xMax = Math.max(...pts.map(p => p.x));
      let yMin = Math.min(...pts.map(p => p.y)), yMax = Math.max(...pts.map(p => p.y));
      if (xMin === xMax) { xMin -= 1; xMax += 1; }
      if (yMin === yMax) { yMin -= 1; yMax += 1; }
      xMin = Math.max(0, xMin - (xMax - xMin) * 0.08); xMax += (xMax - xMin) * 0.08;
      yMin = Math.max(0, yMin - (yMax - yMin) * 0.10); yMax += (yMax - yMin) * 0.10;

      const X = (v) => m.l + ((v - xMin) / (xMax - xMin)) * iw;
      const Y = (v) => m.t + ih - ((v - yMin) / (yMax - yMin)) * ih;

      for (let i = 0; i <= 4; i++) {
        const v = xMin + (xMax - xMin) * (i / 4); const px = X(v);
        plotEl.appendChild(el('line', { class: 'grid', x1: px, y1: m.t, x2: px, y2: m.t + ih }));
        const t = el('text', { class: 'tick-label', x: px, y: m.t + ih + 16, 'text-anchor': 'middle' }); t.textContent = niceNum(v); plotEl.appendChild(t);
      }
      for (let i = 0; i <= 3; i++) {
        const v = yMin + (yMax - yMin) * (i / 3); const py = Y(v);
        plotEl.appendChild(el('line', { class: 'grid', x1: m.l, y1: py, x2: m.l + iw, y2: py }));
        const t = el('text', { class: 'tick-label', x: m.l - 8, y: py + 4, 'text-anchor': 'end' }); t.textContent = niceNum(v); plotEl.appendChild(t);
      }

      let slope, intercept;
      if (throughOrigin) {
        const num = pts.reduce((a, p) => a + p.x * p.y, 0), den = pts.reduce((a, p) => a + p.x * p.x, 0);
        slope = den ? num / den : 0; intercept = 0;
      } else {
        const n = pts.length;
        const sx = pts.reduce((a, p) => a + p.x, 0), sy = pts.reduce((a, p) => a + p.y, 0);
        const sxy = pts.reduce((a, p) => a + p.x * p.y, 0), sxx = pts.reduce((a, p) => a + p.x * p.x, 0);
        const d = n * sxx - sx * sx;
        slope = d ? (n * sxy - sx * sy) / d : 0;
        intercept = n ? (sy - slope * sx) / n : 0;
      }

      if (pts.length >= 2) {
        plotEl.appendChild(el('line', { class: 'fit',
          x1: X(xMin), y1: Y(slope * xMin + intercept),
          x2: X(xMax), y2: Y(slope * xMax + intercept) }));
      }
      pts.forEach(p => plotEl.appendChild(el('circle', { class: 'point', cx: X(p.x), cy: Y(p.y), r: 5.5 })));

      if (pts.length >= 2) {
        const physical = physicalSlopeNote(exp.id, slope);
        fitLineEl.innerHTML = `Best-fit: slope ≈ <b class="tnum">${slope.toFixed(3)}</b>${intercept && Math.abs(intercept) > 0.01 ? `, intercept ≈ ${intercept.toFixed(3)}` : ''}${physical ? ` — ${physical}` : ''}`;
      } else fitLineEl.textContent = 'Add one more reading to fit a line.';
    }

    conclEl.addEventListener('input', () => { conclusion = conclEl.value; autosave({ conclusion }); updateSubmitState(); });
    root.querySelector('#save-now').addEventListener('click', () => {
      saveDraft(id, { readings: readingRows, conclusion });
      markSaved(); toast.success('Draft saved.');
    });

    // A report needs at least 2 readings and a real conclusion — an empty
    // report can never be saved (checked here and again on click).
    function missingForReport() {
      const need = [];
      if (readingRows.length < 2) need.push('at least 2 readings');
      if (conclusion.trim().length < 20) need.push('a conclusion (20+ characters)');
      return need;
    }

    function updateSubmitState() {
      const need = missingForReport();
      const btn = root.querySelector('#save-report');
      const can = need.length === 0;
      btn.disabled = !can;
      btn.setAttribute('aria-disabled', String(!can));
      hint.textContent = can ? 'Ready to save. Your report stays on this device.' : `Still need: ${need.join(', ')}.`;
    }

    root.querySelector('#save-report').addEventListener('click', () => {
      if (reportSaved) return;
      const need = missingForReport();
      if (need.length) { toast.warn(`Still need: ${need.join(', ')}.`); updateSubmitState(); return; }
      const report = {
        id: 'rep_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        experimentId: exp.id, experimentTitle: exp.title,
        savedAt: Date.now(),
        readings: readingRows.map(r => Object.assign({}, r)),
        conclusion: conclusion.trim()
      };
      const before = (store.get('reports', []) || []).length;
      store.update(st => { st.reports = st.reports || []; st.reports.unshift(report); });
      if ((store.get('reports', []) || []).length !== before + 1) {
        toast.error('Could not save your report. Your phone may be out of storage.');
        return;
      }
      reportSaved = true;
      clearDraft(exp.id); markActiveToday();
      try { playSuccess(); } catch (err) { console.warn('[playSuccess]', err); }
      toast.success('Report saved. Nice work.');
      setTimeout(() => router.go('/progress'), 700);
    });

    queueMicrotask(() => {
      paintObs(); updateSubmitState();
      const stepLinks = $$('.stepper__step', root);
      const sections = $$('.exp-section', root);
      stepLinks.forEach(link => link.addEventListener('click', (e) => {
        e.preventDefault();
        const targetEl = document.getElementById(link.getAttribute('href').substring(1));
        if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }));
      const io = new IntersectionObserver((entries) => {
        entries.forEach(en => {
          if (!en.isIntersecting) return;
          const sid = en.target.id.replace(/^sec-/, '');
          stepLinks.forEach(a => a.dataset.step === sid ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current'));
          // On a narrow phone the bar scrolls sideways: keep the current step in view.
          const cur = stepLinks.find(a => a.dataset.step === sid), nav = cur && cur.parentElement;
          if (nav && nav.scrollWidth > nav.clientWidth) {
            nav.scrollTo({ left: cur.offsetLeft - (nav.clientWidth - cur.offsetWidth) / 2, behavior: VL.prefersReducedMotion() ? 'auto' : 'smooth' });
          }
        });
      }, { rootMargin: '-30% 0px -60% 0px', threshold: 0 });
      sections.forEach(sec => io.observe(sec));
    });

    return root;
  }

  /* ============================================================
     Success animation
     ============================================================ */
  function playSuccess() {
    if (VL.prefersReducedMotion()) return;
    const overlay = document.createElement('div'); overlay.className = 'done-overlay';
        overlay.innerHTML = `<div class="badge" style="background: var(--green) !important; color: #fff !important; box-shadow: 0 24px 60px rgba(52, 199, 89, .40), inset 0 1px 0 rgba(255, 255, 255, .35) !important;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path class="check-draw" style="--len:40" d="m4.5 12.5 5 5 10-11"/></svg></div>`;
    document.body.appendChild(overlay);
    requestAnimationFrame(() => overlay.classList.add('on'));
    const cv = document.createElement('canvas'); cv.id = 'confetti';
    cv.width = window.innerWidth; cv.height = window.innerHeight;
    cv.style.width = '100%'; cv.style.height = '100%'; document.body.appendChild(cv); cv.classList.add('on');
    const ctx = cv.getContext('2d');
    const colours = ['#007AFF', '#34C759', '#FF9500', '#FF3B30', '#AF52DE'];
    const parts = []; const cx = cv.width / 2, cy = cv.height / 2;
    for (let i = 0; i < 70; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.2;
      parts.push({ x: cx, y: cy, vx: Math.cos(a) * (3 + Math.random() * 5), vy: Math.sin(a) * (3 + Math.random() * 5), g: 0.22, life: 1, size: 4 + Math.random() * 4, rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3, colour: colours[(Math.random() * colours.length) | 0] });
    }
    const start = performance.now();
    function frame(now) {
      const t = (now - start) / 1000; ctx.clearRect(0, 0, cv.width, cv.height);
      parts.forEach(p => {
        p.vy += p.g; p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.life = Math.max(0, 1 - t / 1.1);
        ctx.save(); ctx.globalAlpha = p.life; ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.colour;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6); ctx.restore();
      });
      if (t < 1.15) requestAnimationFrame(frame);
      else { cv.remove(); overlay.classList.remove('on'); setTimeout(() => overlay.remove(), 260); }
    }
    requestAnimationFrame(frame);
  }
  function quizView(id) {
    const exp = experimentById(id);
    if (!exp || !exp.quiz || !exp.quiz.length) { router.replace('/quizzes'); return null; }

    const previous = quizResults()[id];
    const answers = {};   // every visit is a fresh attempt

    const root = document.createElement('div');
    root.innerHTML = `
      <div class="exp-hero glass" style="margin-bottom: 20px;">
        <div class="exp-hero__left">
          <a class="back" href="#/quizzes">${icons.svg('chevron-left', { size: 14 })}<span>All Quizzes</span></a>
          <h1>Quiz: ${escapeHtml(exp.title)}</h1>
          <div class="meta">
            <span class="chip chip--blue">${exp.quiz.length} Questions</span>
            ${previous ? `<span class="chip chip--green">Last score: ${previous.score}/${previous.total}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="panel" id="quiz-container"></div>
      <div class="submit-bar" style="margin-top: 20px; justify-content: flex-end;">
        <button class="btn btn--primary btn--lg" id="submit-quiz" disabled>Finish quiz</button>
      </div>
    `;

    const container = root.querySelector('#quiz-container');
    const submitBtn = root.querySelector('#submit-quiz');

    function paintQuiz() {
      container.innerHTML = '';
      exp.quiz.forEach((q, i) => {
        const chosen = answers[i];
        const locked = chosen != null;
        const wrap = document.createElement('div');
        wrap.className = 'quiz__q';
        wrap.innerHTML = `
          <div class="quiz__prompt"><span class="qnum">${i + 1}</span><span>${escapeHtml(q.q)}</span></div>
          <div class="quiz__opts">
            ${q.options.map((opt, oi) => {
              const isCorrect = oi === q.correct;
              const isChosen = chosen === oi;
              const cls = !locked ? '' : (isCorrect ? 'correct' : (isChosen ? 'wrong' : ''));
              return `<button class="quiz__opt ${cls}" type="button" data-q="${i}" data-o="${oi}" ${locked ? 'disabled' : ''}><span class="mark">${icons.svg('check', { size: 12, sw: 3 })}</span><span>${escapeHtml(opt)}</span></button>`;
            }).join('')}
          </div>`;
        container.appendChild(wrap);
      });

      container.querySelectorAll('.quiz__opt:not([disabled])').forEach(b => {
        b.addEventListener('click', () => {
          const qi = Number(b.dataset.q); const oi = Number(b.dataset.o);
          if (answers[qi] != null) return;
          answers[qi] = oi;
          paintQuiz();
          const right = oi === exp.quiz[qi].correct;
          if (right) playSound('correct');
          else {
            playSound('wrong');
            toast.warn(`Not quite. The right answer is: ${exp.quiz[qi].options[exp.quiz[qi].correct]}`);
          }
          checkSubmitState();
        });
      });
      checkSubmitState();
    }

    function checkSubmitState() {
      const allAnswered = exp.quiz.every((_, i) => answers[i] != null);
      submitBtn.disabled = !allAnswered;
    }

    submitBtn.addEventListener('click', () => {
      let right = 0;
      exp.quiz.forEach((q, i) => { if (answers[i] === q.correct) right++; });

      // Quiz scores are kept apart from reports: a quiz never counts as a saved report.
      store.update(st => {
        st.quizResults = st.quizResults || {};
        st.quizResults[id] = { score: right, total: exp.quiz.length, takenAt: Date.now() };
      });
      markActiveToday();

      submitBtn.disabled = true;
      playSuccess();
      toast.success(`Quiz finished! You scored ${right}/${exp.quiz.length}.`);
      setTimeout(() => router.go('/quizzes'), 1000);
    });

    paintQuiz();
    return root;
  }
  /* ============================================================
     Progress — a saved report marks an experiment as completed.
     ============================================================ */
  function progressView() {
    const all = experiments();
    const myReports = reports();
    const results = quizResults();
    const quizList = Object.values(results).filter(r => r && r.total > 0);
    const quizAvg = quizList.length ? Math.round(quizList.reduce((a, r) => a + (r.score / r.total) * 100, 0) / quizList.length) : 0;
    const perfect = quizList.some(r => r.score === r.total);
    const streak = streakDays();

    const totalExps = all.length;
    const completedExpIds = new Set(myReports.map(r => r.experimentId).filter(id => experimentById(id)));
    const draftMap = drafts();
    const startedDrafts = Object.keys(draftMap).filter(eid => !completedExpIds.has(eid) && statusFor(eid) === 'in-progress').length;
    const completed = completedExpIds.size;
    const remaining = Math.max(0, totalExps - completed);
    const pct = totalExps ? Math.round((completed / totalExps) * 100) : 0;
    const R = 52, C = 2 * Math.PI * R, dash = C * (pct / 100);
    const perExp = all.map(e => ({ exp: e, status: statusFor(e.id) }));

    const badges = [
      { key: 'first', icon: 'flask', name: 'First Experiment', hint: 'Save one report.', unlocked: myReports.length >= 1 },
      { key: 'streak', icon: 'sparkle', name: '3-Day Streak', hint: 'Open the lab three days in a row.', unlocked: streak >= 3 },
      { key: 'perfect', icon: 'award', name: 'Perfect Quiz', hint: 'Answer every question right.', unlocked: perfect },
      { key: 'five', icon: 'star', name: 'Five Reports', hint: 'Save five reports.', unlocked: myReports.length >= 5 }
    ];
    const dotFor = { 'done': 'graded', 'in-progress': 'progress', 'new': 'new' };

    const root = document.createElement('div');
    root.innerHTML = `
      <div class="section-head"><h2>My progress</h2></div>

      <div class="panel fade-up progress-completion" data-stagger style="margin-bottom:16px">
        <span class="card__eyebrow">Course completion</span>
        <div class="ring-wrap" style="margin-top:8px">
          <div class="ring">
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <circle class="track" cx="60" cy="60" r="${R}" fill="none" stroke-width="10"></circle>
              <circle class="arc" cx="60" cy="60" r="${R}" fill="none" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C - dash}"></circle>
            </svg>
            <div class="ring-label"><div><b>${pct}%</b><span>${completed} of ${totalExps} done</span></div></div>
          </div>
          <div style="min-width:0">
            <p style="font-size:15px;line-height:21px;color:var(--ink-2)"><b class="tnum">${completed}</b> experiment${completed === 1 ? '' : 's'} completed · <b class="tnum">${remaining}</b> remaining.</p>
            <div class="bar" style="margin-top:10px"><span class="bar__fill ${pct >= 75 ? 'bar__fill--green' : pct >= 40 ? '' : 'bar__fill--orange'}" style="transform:scaleX(${pct / 100});transform-origin:left"></span></div>
            ${startedDrafts ? `<p style="font-size:13px;color:var(--ink-3);margin-top:10px">${startedDrafts} experiment${startedDrafts === 1 ? '' : 's'} started but not saved yet.</p>` : ''}
          </div>
        </div>
      </div>

      <div class="stat-row" data-stagger>
        <div class="stat fade-up"><div class="label">Reports saved</div><span class="value tnum" data-count="${myReports.length}">0</span><div class="sub">${completed} experiment${completed === 1 ? '' : 's'} completed</div></div>
        <div class="stat fade-up"><div class="label">Quiz average</div>${quizList.length ? `<span class="value tnum" data-count="${quizAvg}" data-suffix="%">0</span>` : '<span class="value" aria-label="none yet">–</span>'}<div class="sub">${quizList.length ? `${quizList.length} quiz${quizList.length === 1 ? '' : 'zes'} taken` : 'No quizzes taken yet'}</div></div>
        <div class="stat fade-up"><div class="label">Current streak</div><span class="value tnum" data-count="${streak}">0</span><div class="sub">${streak ? 'day' + (streak === 1 ? '' : 's') + ' in a row' : 'start one today'}</div></div>
      </div>

      <div class="section-head"><h2>Badges</h2></div>
      <div class="badge-grid" data-stagger>
        ${badges.map(b => `<div class="badge fade-up ${b.unlocked ? '' : 'locked'}"><span class="medal">${icons.svg(b.icon, { size: 22 })}</span><b>${escapeHtml(b.name)}</b><span>${escapeHtml(b.hint)}</span></div>`).join('')}
      </div>

      <div class="section-head"><h2>Individual experiments</h2></div>
      <div class="panel" data-stagger>
        ${perExp.length ? perExp.map(({ exp, status }) => `<a class="sub-row fade-up" href="#/experiments/${exp.id}" style="color:inherit;text-decoration:none">
            <span class="status-dot status-dot--${dotFor[status]}" aria-hidden="true"></span>
            <div style="min-width:0"><div class="sub-title">${escapeHtml(exp.title)}</div><div class="sub-meta">${escapeHtml(exp.subject)} · ${exp.duration} min</div></div>
            ${statusChip(status)}
          </a>`).join('') : `<div class="empty-note">No experiments yet.</div>`}
      </div>

      <div class="section-head"><h2>Saved reports</h2></div>
      <div class="panel" data-stagger id="report-list">
        ${myReports.length ? myReports.map(r => `<div class="sub-row fade-up">
            <span class="status-dot status-dot--graded" aria-hidden="true"></span>
            <div style="min-width:0"><div class="sub-title">${escapeHtml(r.experimentTitle || (experimentById(r.experimentId) || {}).title || 'Experiment')}</div><div class="sub-meta">Saved ${relativeDay(r.savedAt)} · ${r.readings.length} reading${r.readings.length === 1 ? '' : 's'}</div></div>
            <button class="btn btn--sm" type="button" data-view-report="${escapeHtml(r.id)}">${icons.svg('eye', { size: 14 })}<span>View</span></button>
          </div>`).join('') : `<div class="empty-note">No reports yet. Finish an experiment and tap <b>Save report</b>.</div>`}
      </div>`;

    root.querySelectorAll('[data-view-report]').forEach(btn => {
      btn.addEventListener('click', () => {
        const rep = myReports.find(r => r.id === btn.getAttribute('data-view-report'));
        if (rep) openReport(rep);
      });
    });
    return root;
  }

  /* A read-only look at a saved report. */
  function openReport(rep) {
    const cfg = EXP_CONFIG[rep.experimentId];
    const columns = cfg ? cfg.columns : Object.keys(rep.readings[0] || {}).map(k => ({ key: k, label: k, unit: '', decimals: 2 }));
    const cell = (v, c) => v == null ? '—' : (typeof v === 'number' ? v.toFixed(c.decimals) : String(v));
    const title = rep.experimentTitle || (experimentById(rep.experimentId) || {}).title || 'Report';
    openDialog({
      title: escapeHtml(title),
      body: `
        <p style="font-size:13px;color:var(--ink-3);margin-bottom:12px">Saved ${escapeHtml(new Date(rep.savedAt).toLocaleString())}</p>
        <div style="overflow:auto"><table class="obs-table"><thead><tr>${columns.map(c => `<th>${escapeHtml(c.label)}${c.unit ? ` (${escapeHtml(c.unit)})` : ''}</th>`).join('')}</tr></thead>
        <tbody>${rep.readings.map(r => `<tr>${columns.map(c => `<td class="tnum">${escapeHtml(cell(r[c.key], c))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <h3 style="font-size:15px;font-weight:600;margin:18px 0 6px">Conclusion</h3>
        <p style="font-size:15px;line-height:22px;color:var(--ink-2);white-space:pre-wrap">${escapeHtml(rep.conclusion)}</p>`,
      foot: `<button class="btn btn--primary" type="button" data-close>Done</button>`
    });
  }

  /* ============================================================
     Settings
     ============================================================ */
  function refreshThemeIcons() {
    const icon = theme.resolved() === 'dark' ? 'moon' : 'sun';
    $$('[data-action="theme"]').forEach(btn => { btn.innerHTML = icons.svg(icon, { size: 18 }); });
  }

  function settingsView() {
    const p = profile();
    const modes = [
      { id: 'auto', label: 'Auto' },
      { id: 'light', label: 'Light' },
      { id: 'dark', label: 'Dark' }
    ];
    const root = document.createElement('div');
    root.className = 'settings';
    root.innerHTML = `
      <div class="section-head"><h2>Settings</h2></div>

      <section class="panel settings__group">
        <form id="name-form" class="field" novalidate>
          <label class="field__label" for="set-name">Your name</label>
          <div class="input-group">
            <input class="input" id="set-name" type="text" maxlength="40" autocomplete="given-name" autocapitalize="words" value="${escapeHtml(p.name)}">
            <button class="btn btn--primary" type="submit">Save</button>
          </div>
          <span class="field__error" id="set-name-err" hidden></span>
        </form>
      </section>

      <section class="panel settings__group">
        <div class="field__label" id="theme-label">Theme</div>
        <div class="segmented segmented--three" role="radiogroup" aria-labelledby="theme-label" style="width:100%;margin-top:8px">
          <span class="segmented__thumb" aria-hidden="true"></span>
          ${modes.map(m => `<button class="segmented__btn" type="button" role="radio" data-mode="${m.id}">${m.label}</button>`).join('')}
        </div>
        <p class="field__hint" style="margin-top:8px">Auto uses dark mode from 6 PM to 6 AM.</p>
      </section>

      <section class="panel settings__group settings__list">
        <a class="settings__row" id="privacy-link" href="${escapeHtml(VL.PRIVACY_URL)}" target="_blank" rel="noopener">
          <span>${icons.svg('info', { size: 18 })}<span>Privacy policy</span></span>
          ${icons.svg('chevron-right', { size: 16 })}
        </a>
        <div class="settings__row">
          <span>${icons.svg('flask', { size: 18 })}<span>App version</span></span>
          <span class="tnum" id="app-version" style="color:var(--ink-3)">${escapeHtml(VL.APP_VERSION)}</span>
        </div>
      </section>

      <section class="panel settings__group">
        <h3 class="settings__title">Delete all my data</h3>
        <p class="settings__text">Removes your name, saved reports, quiz scores, drafts and settings from this device. This can't be undone.</p>
        <button class="btn btn--danger" type="button" id="delete-all" style="margin-top:12px">${icons.svg('trash', { size: 16 })}<span>Delete all my data</span></button>
      </section>`;

    // Name
    const form = root.querySelector('#name-form');
    const nameEl = root.querySelector('#set-name');
    const nameErr = root.querySelector('#set-name-err');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      nameErr.hidden = true;
      const name = VL.cleanName(nameEl.value);
      if (!name) { nameErr.textContent = 'Please type your name.'; nameErr.hidden = false; return; }
      store.update(s => { s.profile = Object.assign({}, s.profile || {}, { name }); });
      nameEl.value = name;
      nameEl.blur();
      renderShell();
      toast.success('Name saved.');
    });

    // Theme
    const thumb = root.querySelector('.segmented__thumb');
    const paintModes = () => {
      const current = theme.mode;
      const idx = Math.max(0, modes.findIndex(m => m.id === current));
      root.querySelectorAll('.segmented__btn').forEach((b, i) => b.setAttribute('aria-checked', String(i === idx)));
      root.querySelectorAll('.segmented__btn').forEach((b, i) => b.setAttribute('aria-selected', String(i === idx)));
      thumb.style.transform = `translateX(calc(${idx} * (100% + 3px)))`;
    };
    root.querySelectorAll('.segmented__btn').forEach(b => b.addEventListener('click', (e) => {
      theme.set(b.dataset.mode, e);
      paintModes(); refreshThemeIcons();
    }));
    paintModes();

    // Delete everything (with an in-app confirmation, never a browser popup)
    root.querySelector('#delete-all').addEventListener('click', () => {
      const { dialog, close } = openDialog({
        title: 'Delete all your data?',
        body: `<p style="font-size:15px;line-height:22px;color:var(--ink-2)">Your name, ${reports().length} saved report${reports().length === 1 ? '' : 's'}, quiz scores and drafts will be removed from this device. You can't undo this.</p>`,
        foot: `<button class="btn" type="button" data-close>Cancel</button><button class="btn btn--danger btn--primary" type="button" id="confirm-delete">Delete everything</button>`
      });
      dialog.querySelector('#confirm-delete').addEventListener('click', () => {
        close();
        VL.deleteAllData();
      });
    });

    return root;
  }

  /* ============================================================
     404
     ============================================================ */
  function notFoundView() {
    const root = document.createElement('div'); root.className = 'nf';
    root.innerHTML = `<div class="nf__inner"><div class="nf__code">404</div><h1 style="font-size:24px;letter-spacing:-.018em;font-weight:600">That page isn't here</h1><p style="color:var(--ink-3);font-size:15px;line-height:22px">The link may be old.</p><div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:4px"><a class="btn btn--primary" href="#/home">${icons.svg('home', { size: 16 })}<span>Home</span></a><a class="btn" href="#/experiments">${icons.svg('flask', { size: 16 })}<span>Experiments</span></a></div></div>`;
    return root;
  }
  VL.notFound = () => {
    stopActiveSim();
    if (!profile()) { router.replace('/welcome'); return; }
    renderShell(); setView(wrap(notFoundView()));
  };

  /* ============================================================
     Palette (Ctrl+K on a computer, search icon on a phone)
     ============================================================ */
  function rebuildPalette() {
    const items = [];
    if (!profile()) { palette.setItems(items); return; }
    NAV.forEach(it => items.push({ label: it.label, hint: it.href.replace('#', ''), icon: it.icon, group: 'Page', run: () => router.go(it.href.replace('#', '')) }));
    experiments().forEach(e => items.push({ label: e.title, hint: `${e.subject} · ${e.duration} min`, icon: 'flask', group: 'Experiment', run: () => router.go('/experiments/' + e.id) }));
    items.push({ label: 'Theme: Light', icon: 'sun', group: 'Theme', run: () => { theme.set('light'); refreshThemeIcons(); } });
    items.push({ label: 'Theme: Dark', icon: 'moon', group: 'Theme', run: () => { theme.set('dark'); refreshThemeIcons(); } });
    items.push({ label: 'Theme: Auto (day/night)', icon: 'monitor', group: 'Theme', run: () => { theme.set('auto'); refreshThemeIcons(); } });
    palette.setItems(items);
  }

  /* ============================================================
     Routes + boot
     ============================================================ */
  // Every main screen: needs a name, stops any running simulator, draws the shell.
  const screen = (build) => VL.requireProfile((params) => {
    stopActiveSim();
    renderShell();
    const node = build(params);
    if (node) setView(wrap(node));
  });

  function registerRoutes() {
    router
      .register('/', () => { router.replace(profile() ? '/home' : '/welcome'); })
      .register('/welcome', () => {
        if (profile()) { router.replace('/home'); return; }
        stopActiveSim(); renderShell(); setView(welcomeView());
      })
      .register('/signin', () => { router.replace(profile() ? '/home' : '/welcome'); })   // old links
      .register('/home', screen(() => homeView()))
      .register('/experiments', screen(() => experimentsView()))
      .register('/experiments/:id', screen(({ id }) => experimentPage(id)))
      .register('/quizzes', screen(() => quizzesView()))
      .register('/quiz/:id', screen(({ id }) => quizView(id)))
      .register('/progress', screen(() => progressView()))
      .register('/settings', screen(() => settingsView()));
    bus.on('route', () => { updateNavActive(); rebuildPalette(); });
    bus.on('profile', () => { renderShell(); rebuildPalette(); });
    bus.on('theme', () => refreshThemeIcons());
    bus.on('external-change', () => router.handle());
    bus.on('data-deleted', () => {
      stopActiveSim();
      theme._apply(theme.resolved());
      renderShell(); rebuildPalette();
      router.replace('/welcome');
      toast.info('All your data was deleted from this device.');
    });
  }

  ready(() => {
    VL.mountBackground(); VL.injectRefractFilter();
    VL.migrate();
    theme.init();
    markActiveToday();
    registerRoutes(); renderShell(); rebuildPalette(); router.start();
    window.addEventListener('resize', debounce(updateNavActive, 120));
  });

  VL.app = {
    profile, experiments, experimentById, reports, quizResults, statusFor,
    streakDays, setView, wrap, renderShell, updateNavActive, rebuildPalette, openDialog, NAV
  };
})();