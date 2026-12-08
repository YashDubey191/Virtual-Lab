/* ============================================================
   native.js — Android-only glue. Does nothing in a normal browser.

   • Back button: close an open dialog, else go back a page, and
     leave the app only from Home (or the first "name" screen).
   • System bars: the page draws edge-to-edge, so solid strips in the
     page colour sit behind the status bar and the navigation bar —
     nothing scrolls underneath them, in light or dark theme — and the
     bar icons switch between dark and light to stay readable.
   ============================================================ */
(function () {
  'use strict';

  const Cap = window.Capacitor;
  if (!Cap || typeof Cap.isNativePlatform !== 'function' || !Cap.isNativePlatform()) return;
  if (!window.VL || typeof Cap.registerPlugin !== 'function') return;

  const root = document.documentElement;
  root.classList.add('is-native');

  const App = Cap.registerPlugin('App');
  const SystemBars = (window.capacitorExports && window.capacitorExports.SystemBars) || null;

  /* ---------- system bars ---------- */
  function mountStrips() {
    if (document.querySelector('.sysbar')) return;
    ['top', 'bottom', 'left', 'right'].forEach(side => {
      const el = document.createElement('div');
      el.className = 'sysbar sysbar--' + side;
      el.setAttribute('aria-hidden', 'true');
      document.body.appendChild(el);
    });
  }

  let lastStyle = null;
  function syncBarStyle() {
    // "DARK" = dark bar background → light icons.
    const style = root.getAttribute('data-theme') === 'dark' ? 'DARK' : 'LIGHT';
    if (style === lastStyle || !SystemBars) return;
    lastStyle = style;
    SystemBars.setStyle({ style }).catch(err => console.warn('[SystemBars]', err));
  }

  /* ---------- back button ---------- */
  const EXIT_PATHS = new Set(['/home', '/welcome', '/']);

  function onBack(ev) {
    // 1. An open dialog (report, edit reading, delete confirm, search) closes first.
    if (VL.dialogs && VL.dialogs.closeTop()) return;

    // 2. A flipped experiment card turns back over.
    const flipped = document.querySelector('.exp-card3d.flipped');
    if (flipped) { flipped.classList.remove('flipped'); return; }

    // 3. On Home (or the name screen) the app closes.
    const path = VL.router.path();
    if (EXIT_PATHS.has(path)) { App.exitApp(); return; }

    // 4. Otherwise go back one page, or to Home if there is no history.
    if (ev && ev.canGoBack) window.history.back();
    else VL.router.replace('/home');
  }

  function start() {
    mountStrips();
    syncBarStyle();
    new MutationObserver(syncBarStyle).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    App.addListener('backButton', onBack);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
