/* Light / dark mode switch (version 41).
   Loaded in the <head> of every page so the right theme is set before anything is drawn.
   The choice is kept in this browser (localStorage). First visit: follows the device setting. */
(function () {
  var KEY = 'portalTheme';
  var root = document.documentElement;

  function stored() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function save(t) { try { localStorage.setItem(KEY, t); } catch (e) { /* storage unavailable: the choice lasts until the page closes */ } }
  function current() {
    var s = stored();
    if (s === 'light' || s === 'dark') return s;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  function apply(t) {
    root.setAttribute('data-theme', t);
    var btn = document.querySelector('.theme-toggle');
    if (btn) {
      btn.setAttribute('aria-pressed', t === 'light' ? 'true' : 'false');
      btn.setAttribute('aria-label', t === 'light' ? 'Light mode is on. Switch to dark mode' : 'Dark mode is on. Switch to light mode');
      btn.title = t === 'light' ? 'Switch to dark mode' : 'Switch to light mode';
    }
  }

  apply(current());

  var SUN = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var MOON = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

  function make() {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'theme-toggle';
    b.innerHTML = '<span class="tt-sun">' + SUN + '</span><span class="tt-moon">' + MOON + '</span>';
    b.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      save(next);
      apply(next);
    });
    return b;
  }

  // The navigation is rebuilt by the page script after sign-in, so the switch is put back whenever it goes missing.
  function mount() {
    if (document.querySelector('.theme-toggle')) return;
    var nav = document.getElementById('nav');
    var b = make();
    if (nav) {
      var out = nav.querySelector('[data-action="logout"]');
      nav.insertBefore(b, out || null);
    } else {
      b.classList.add('theme-toggle--float');
      document.body.appendChild(b);
    }
    apply(current());
  }

  function start() {
    mount();
    var nav = document.getElementById('nav');
    if (nav && window.MutationObserver) {
      new MutationObserver(function () { if (!nav.querySelector('.theme-toggle')) mount(); }).observe(nav, { childList: true });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
