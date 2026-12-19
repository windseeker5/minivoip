// The Calls tab: searches as you type, plays a message right in its row, saves the
// notes switch, and looks again while a note is being written. Without it the search
// and the chips still work, as plain links.
(function () {
  var page = document.querySelector("[data-calls]");
  if (!page) return;
  var form = page.querySelector("[data-search]");
  var input = form.querySelector('input[name="q"]');
  var said = page.querySelector("[data-said]"); // for screen readers
  var asked = 0;

  // show puts the list an address gives in place of this one; only the last one
  // asked for counts.
  function show(url, keep) {
    var mine = ++asked;
    return fetch(url, { headers: { Accept: "text/html" } }).then(function (r) {
      if (!r.ok || r.redirected) throw new Error("calls: " + r.status);
      return r.text();
    }).then(function (html) {
      if (mine !== asked) return;
      var next = new DOMParser().parseFromString(html, "text/html").querySelector("[data-results]");
      if (!next) throw new Error("calls: no list");
      page.querySelector("[data-results]").replaceWith(next);
      if (!keep) {
        history.replaceState(null, "", url);
        var n = next.querySelectorAll("[data-row]").length;
        said.textContent = n === 0 ? "Nothing found" : n === 1 ? "1 call" : n + " calls";
      }
      watch();
    });
  }

  function address() {
    var q = new URLSearchParams(new FormData(form));
    if (!input.value.trim()) q.delete("q");
    return form.action.split("?")[0] + (String(q) ? "?" + q : "");
  }

  var typing;
  function search() {
    clearTimeout(typing);
    show(address()).catch(function () { form.submit(); });
  }
  input.addEventListener("input", function () {
    clearTimeout(typing);
    typing = setTimeout(search, 250);
  });
  form.addEventListener("submit", function (e) { e.preventDefault(); search(); });

  // A chip keeps the search as it is now, even if its last letters are still on
  // their way.
  page.addEventListener("click", function (e) {
    var chip = e.target.closest("[data-chip]");
    if (chip && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      var hidden = form.querySelector('input[name="show"]');
      if (!hidden) {
        hidden = document.createElement("input");
        hidden.type = "hidden";
        hidden.name = "show";
        form.appendChild(hidden);
      }
      hidden.value = chip.dataset.chip;
      hidden.disabled = !chip.dataset.chip;
      var name = chip.dataset.chip;
      show(address()).then(function () {
        var now = page.querySelector('[data-chip="' + name + '"]');
        if (now) now.focus({ preventScroll: true });
      }, function () { location.href = chip.href; });
      return;
    }
    var play = e.target.closest("[data-play]");
    if (play) toggle(play);
  });

  function toggle(button, quiet) {
    var player = document.getElementById(button.getAttribute("aria-controls"));
    var audio = player.querySelector("audio");
    player.hidden = !player.hidden;
    if (!button.dataset.play) button.dataset.play = button.getAttribute("aria-label");
    button.setAttribute("aria-expanded", String(!player.hidden));
    button.setAttribute("aria-label", player.hidden ? button.dataset.play : "Close the message");
    if (player.hidden) { audio.pause(); return; }
    page.querySelectorAll("audio").forEach(function (a) { if (a !== audio) a.pause(); });
    var started = audio.play();
    if (started) started.catch(function () { if (!quiet) audio.focus(); });
  }

  // From Home's "Listen": the message opens, and plays if the browser lets it.
  var wanted = /^#m-\d+$/.test(location.hash) && document.querySelector(location.hash + " [data-play]");
  if (wanted) toggle(wanted, true);

  var notes = page.querySelector("[data-notes-switch]");
  if (notes) notes.querySelector('input[type="checkbox"]').addEventListener("change", function () { notes.submit(); });

  // Undo goes away by itself, but never while someone is on it; coming back to this
  // page later doesn't offer it again.
  var toast = page.querySelector("[data-toast]");
  if (toast) {
    history.replaceState(null, "", location.pathname);
    setTimeout(function () { said.textContent = toast.querySelector("span").textContent + ". The Undo button is at the end of the page."; }, 300);
    (function fade() {
      setTimeout(function () { if (toast.matches(":hover, :focus-within")) fade(); else toast.remove(); }, 12000);
    })();
  }

  var waiting;
  function watch() {
    clearTimeout(waiting);
    if (!page.querySelector("[data-note-busy]")) return;
    waiting = setTimeout(function () {
      // Not over a message that's open, or a search being typed.
      if (page.querySelector("[data-player]:not([hidden])") || document.activeElement === input) return watch();
      show(location.href, true).catch(watch);
    }, 15000);
  }
  watch();
})();
