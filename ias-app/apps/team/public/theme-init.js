/* Applies the saved theme (and language) before the first paint so there is no flash. */
(function () {
  try {
    var theme = localStorage.getItem('ias.theme');
    if (theme === 'sol' || theme === 'dark') {
      document.documentElement.setAttribute('data-theme', theme);
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta && theme === 'sol') meta.setAttribute('content', '#f3f6fa');
    }
    var lang = localStorage.getItem('ias.language');
    if (lang === 'es' || lang === 'en') document.documentElement.setAttribute('lang', lang);
  } catch (e) {
    /* storage blocked: keep the defaults */
  }
})();
