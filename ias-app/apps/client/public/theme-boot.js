/* Applies the saved theme and language before the app loads, so there is no flash. */
(function () {
  try {
    var theme = window.localStorage.getItem('ias.theme');
    var root = document.documentElement;
    if (theme === 'sol') {
      root.setAttribute('data-theme', 'sol');
      root.style.colorScheme = 'light';
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', '#f3f6fa');
    }
    var lang = window.localStorage.getItem('ias.language');
    if (lang === 'es' || lang === 'en') root.setAttribute('lang', lang);
  } catch (e) {
    /* storage unavailable: keep the defaults */
  }
})();
