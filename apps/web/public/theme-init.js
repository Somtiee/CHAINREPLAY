/* Applies the saved CHAINREPLAY theme before first paint (external file so the CSP stays script-src 'self'). */
(function () {
  try {
    var t = window.localStorage.getItem("chainreplay.theme");
    document.documentElement.dataset.theme = t === "light" || t === "dark" ? t : "dark";
  } catch (e) {
    document.documentElement.dataset.theme = "dark";
  }
})();
