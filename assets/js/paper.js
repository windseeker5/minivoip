// The clean page of a note: its button opens the browser's print window, where "Save
// as PDF" is; so does the page itself when it came from "Save PDF" (?print=1).
(function () {
  document.querySelectorAll("[data-print]").forEach(function (b) { b.addEventListener("click", function () { window.print(); }); });
  if (!/[?&]print=1/.test(location.search)) return;
  addEventListener("load", function () {
    // Once the typeface is there; coming back to the page later doesn't print again.
    document.fonts.ready.then(function () {
      history.replaceState(null, "", location.href.replace(/[?&]print=1/, ""));
      window.print();
    });
  });
})();
