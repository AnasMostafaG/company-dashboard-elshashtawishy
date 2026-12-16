/* Switch the root data-theme between light/dark and persist the choice so the
   templates can restore it before first paint on the next page load. */
// Bind only when a page has a toggle; the root attribute drives CSS and chart
// modules observe it to redraw with the matching palette.
(function () {
  var btn = document.getElementById("themeToggle");
  if (!btn) return;
  btn.addEventListener("click", function () {
    var next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("theme", next); } catch (e) {}
  });
})();
