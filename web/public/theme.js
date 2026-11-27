// Applies the colour theme before the app renders (no flash of the light theme).
// "deskwise.theme": "system" (default) | "light" | "dark"
(function () {
  try {
    var t = localStorage.getItem('deskwise.theme') || 'system';
    var dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);
  } catch (e) {
    /* storage unavailable: system preference via media query is not applied, light theme */
  }
})();
