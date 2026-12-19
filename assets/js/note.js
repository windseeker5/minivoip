// A note's page: its two tabs, ticking what's done, searching the transcript, and the
// Share window (email, private link, PDF, copy).
(function () {
  var page = document.querySelector("[data-note]");
  if (!page) return;
  var base = "/dashboard/notes/" + page.dataset.note;
  var words = JSON.parse(page.dataset.words);
  var $ = function (sel, root) { return (root || page).querySelector(sel); };
  var $$ = function (sel, root) { return Array.from((root || page).querySelectorAll(sel)); };

  function post(path, fields) {
    return fetch(base + path, { method: "POST", body: new URLSearchParams(fields) }).then(function (r) {
      if (!r.ok || r.redirected) throw new Error(path + ": " + r.status);
      return r;
    });
  }

  if (page.hasAttribute("data-note-busy")) setTimeout(function () { location.reload(); }, 15000);

  // The menu behind the dots hangs from its button.
  var menu = $("[data-menu]"), dots = $("[data-menu-button]");
  menu.addEventListener("beforetoggle", function () {
    var at = dots.getBoundingClientRect();
    menu.style.top = at.bottom + 6 + "px";
    menu.style.right = Math.max(8, document.documentElement.clientWidth - at.right) + "px";
  });
  addEventListener("scroll", function () { if (menu.matches(":popover-open")) menu.hidePopover(); }, { passive: true });

  // Back to the list as it was left, with its search.
  if (document.referrer.indexOf(location.origin + "/dashboard/calls?") === 0 && !/[?&]deleted=/.test(document.referrer)) $("[data-back]").href = document.referrer;

  // Tabs
  var tabs = $$("[data-tab]");
  function open(name, focus, how) {
    tabs.forEach(function (t) {
      var on = t.dataset.tab === name;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
      if (on && how !== "back") history[how === "jump" ? "pushState" : "replaceState"](null, "", t.getAttribute("href"));
    });
    $$("[data-panel]").forEach(function (p) { p.hidden = p.dataset.panel !== name; });
  }
  tabs.forEach(function (t, i) {
    t.addEventListener("click", function (e) { e.preventDefault(); open(t.dataset.tab); });
    t.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); open(tabs[(i + 1) % tabs.length].dataset.tab, true); }
      if (e.key === " ") { e.preventDefault(); open(t.dataset.tab); }
    });
  });

  // A topic jumps to where it starts in the transcript.
  function jump(place) {
    var part = document.getElementById("talk-" + place);
    if (!part) return;
    part.open = true;
    part.scrollIntoView({ block: "start", behavior: "instant" });
    $("summary", part).focus({ preventScroll: true });
  }
  $$("[data-topic]").forEach(function (a) {
    a.addEventListener("click", function (e) { e.preventDefault(); open("transcript", false, "jump"); jump(a.dataset.topic); });
  });
  // The browser's Back returns from a topic to the summary.
  addEventListener("popstate", function () {
    if (tabs.length) open(/[?&]view=transcript/.test(location.search) ? "transcript" : "summary", false, "back");
  });
  var asked = /^#talk-(\d+)$/.exec(location.hash);
  if (asked) jump(asked[1]);

  // Next actions
  var todo = $("[data-note-actions]");
  function count() {
    var all = $$("[data-todo]", todo).length, done = $$("[data-todo] input:checked", todo).length;
    $("[data-done]", todo).textContent = done === all ? "All done" : done + " of " + all + " done";
  }
  if (todo) {
    todo.addEventListener("change", function (e) {
      var row = e.target.closest("[data-todo]"), box = e.target;
      count();
      $$(".dh-unsaved", row).forEach(function (s) { s.remove(); });
      box.disabled = true;
      post("/actions", { action: row.dataset.todo, text: row.dataset.text, done: box.checked ? "1" : "" }).catch(function () {
        box.checked = !box.checked;
        count();
        var sorry = Object.assign(document.createElement("span"), { className: "dh-unsaved", lang: "en", textContent: "Not saved. Try again." });
        sorry.setAttribute("role", "alert");
        $("label > span", row).append(sorry);
      }).finally(function () {
        box.disabled = false;
        // Back to the box, unless the owner has gone on to something else.
        if (document.activeElement === document.body) box.focus({ preventScroll: true });
      });
    });
    var more = $("[data-more]", todo);
    if (more) more.addEventListener("click", function () {
      var rest = $$("[data-todo][hidden]", todo);
      rest.forEach(function (r) { r.hidden = false; });
      more.remove();
      $("input", rest[0]).focus();
    });
  }

  // Search in the transcript, in any case, with or without accents. Letters are
  // folded one by one, so a place in the folded text is the same place in the text.
  var find = $("[data-find]"), found = $("[data-found]"), steps = $("[data-steps]"), here = -1, startOpen = null;
  function fold(s) {
    return Array.from(s).map(function (c) {
      var plain = c.normalize("NFD")[0].toLowerCase();
      return plain.length === c.length ? plain : c;
    }).join("");
  }
  function marks() { return $$("[data-note-transcript] mark"); }
  function search() {
    var q = fold(find.value.trim()), n = 0;
    var parts = $$("details[data-talk]");
    if (!startOpen) startOpen = parts.map(function (d) { return d.open; });
    $$("[data-note-said]").forEach(function (p) {
      var text = p.textContent;
      if (p.firstElementChild) p.textContent = text;
      if (q.length < 2) return;
      var folded = fold(text), at = folded.indexOf(q);
      if (at < 0) return;
      var out = document.createDocumentFragment(), from = 0;
      for (; at >= 0; at = folded.indexOf(q, from)) {
        out.append(text.slice(from, at));
        var m = document.createElement("mark");
        m.textContent = text.slice(at, at + q.length);
        out.append(m);
        from = at + q.length;
        n++;
      }
      out.append(text.slice(from));
      p.replaceChildren(out);
    });
    parts.forEach(function (d, i) { d.open = q.length < 2 ? startOpen[i] : !!d.querySelector("mark"); });
    here = -1;
    found.textContent = q.length < 2 ? "" : n === 0 ? "Nothing found" : n + " found";
    steps.hidden = q.length < 2 || n === 0;
  }
  function step(by) {
    var list = marks();
    if (!list.length) return;
    if (here >= 0 && list[here]) list[here].classList.remove("is-here");
    here = here < 0 ? (by > 0 ? 0 : list.length - 1) : (here + by + list.length) % list.length;
    list[here].closest("details") && (list[here].closest("details").open = true);
    list[here].classList.add("is-here");
    list[here].scrollIntoView({ block: "center", behavior: "instant" });
    found.textContent = here + 1 + " of " + list.length;
  }
  if (find) {
    var typing;
    find.addEventListener("input", function () { clearTimeout(typing); typing = setTimeout(search, 120); });
    find.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { find.value = ""; search(); return; }
      if (e.key !== "Enter") return;
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    });
    $$("[data-step]").forEach(function (b) { b.addEventListener("click", function () { step(Number(b.dataset.step)); }); });
    if (find.value) { search(); step(1); } // from a search in Calls
  }

  // Sharing
  var sheet = document.getElementById("dlg-share");
  if (!sheet) return;
  var form = $("[data-share]", sheet), status = $("[data-share-said]", sheet), shared = $("[data-shared]", sheet);
  var email = $('[data-way="email"]', sheet), emailHint = $("[data-hint]", email);

  function chosen() {
    var p = {};
    new FormData(form).forEach(function (v, k) { p[k] = v; });
    return p;
  }

  // blocks is the chosen parts as headings (h), paragraphs (p) and lines of a list
  // (li), in the note's language.
  function blocks(p) {
    var out = [["h", $("[data-title]").textContent.trim()], ["p", words.meta]];
    if (p.summary) {
      out.push(["p", $("[data-note-summary]").textContent.trim()]);
      var rows = $$("[data-note-decisions] dl > div");
      if (rows.length) out.push(["h", words.decided]);
      rows.forEach(function (r) {
        var about = $("dt", r).textContent.trim();
        out.push(["li", (about ? about + words.colon : "") + $("dd", r).textContent.trim()]);
      });
    }
    if (p.actions && todo) {
      out.push(["h", words.actions]);
      $$("[data-todo]", todo).forEach(function (r) {
        var extra = [r.dataset.due, $("input", r).checked ? words.done : ""].filter(Boolean).join(", ");
        out.push(["li", r.dataset.text + (extra ? " (" + extra + ")" : "")]);
      });
    }
    if (p.transcript) {
      out.push(["h", words.transcript]);
      $$(".dh-said").forEach(function (r) { out.push(["p", r.dataset.name + words.colon + $("[data-note-said]", r).textContent]); });
    }
    return out;
  }
  function plain(list) {
    return list.map(function (b, i) {
      if (b[0] === "li") return "- " + b[1];
      return (i ? "\n" : "") + b[1];
    }).join("\n");
  }
  function rich(list) {
    var box = document.createElement("div"), ul = null;
    list.forEach(function (b, i) {
      if (b[0] === "li") {
        if (!ul) box.append(ul = document.createElement("ul"));
        ul.append(Object.assign(document.createElement("li"), { textContent: b[1] }));
        return;
      }
      ul = null;
      box.append(Object.assign(document.createElement(b[0] === "p" ? "p" : i ? "h2" : "h1"), { textContent: b[1] }));
    });
    return box.innerHTML;
  }

  // Mail programs cut a long address: past this the email has the summary and a
  // private link to the rest.
  var mailRoom = 1800;
  function mail(body) {
    return "mailto:?subject=" + encodeURIComponent($("[data-title]").textContent.trim()) + "&body=" + encodeURIComponent(body.replace(/\n/g, "\r\n"));
  }
  function tooLong(p) { return mail(plain(blocks(p).slice(1))).length > mailRoom; }

  function say(text) { status.hidden = !text; status.textContent = text; }

  function refresh() {
    var p = chosen(), none = !Object.keys(p).length;
    $$("[data-way]", sheet).forEach(function (b) { b.disabled = none; });
    say(none ? "Choose what to share first." : "");
    emailHint.textContent = !none && tooLong(p) ? "Opens your email, with the summary and a private link to the rest" : "Opens your email, already written";
  }
  form.addEventListener("change", refresh);
  form.addEventListener("submit", function (e) { e.preventDefault(); });
  document.querySelectorAll('[data-open="dlg-share"]').forEach(function (b) { b.addEventListener("click", refresh); });

  function link(p) {
    return post("/share", p).then(function (r) { return r.json(); }).then(function (a) {
      shared.hidden = false;
      var code = $("[data-share-link]", shared);
      code.hidden = false;
      code.textContent = a.url;
      $("[data-shared-until]", shared).textContent = "Works until " + a.until + ", for anyone who has it.";
      return a.url;
    });
  }

  // copy takes a promise too: Safari only lets a click write to the clipboard, so the
  // promise goes in right away and its text follows.
  function copy(types) {
    if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
      var item = {};
      Object.keys(types).forEach(function (t) {
        item[t] = Promise.resolve(types[t]).then(function (s) { return new Blob([s], { type: t }); });
      });
      return navigator.clipboard.write([new ClipboardItem(item)]);
    }
    return Promise.resolve(types["text/plain"]).then(function (s) { return navigator.clipboard.writeText(s); });
  }

  var ways = {
    email: function (p) {
      if (!tooLong(p)) { location.href = mail(plain(blocks(p).slice(1))); return say("Your email is ready. Choose who gets it."); }
      say("Getting the link…");
      link(p).then(function (url) {
        var top = [["p", words.meta]].concat(p.summary ? [["p", $("[data-note-summary]").textContent.trim().slice(0, 700)]] : [], [["p", words.whole + "\n" + url]]);
        location.href = mail(plain(top));
        say("Your email is ready. The rest is behind a private link.");
      }, sorry);
    },
    link: function (p) {
      say("Getting the link…");
      var made = link(p);
      copy({ "text/plain": made }).then(function () { say("Link copied. Paste it where you want."); }, function () {
        made.then(function () { say("Here is the link. Copy it from below."); }, sorry);
      });
    },
    pdf: function (p) {
      p.print = "1";
      window.open(base + "/paper?" + new URLSearchParams(p), "_blank");
      say("In the window that opened, choose “Save as PDF”.");
    },
    copy: function (p) {
      var list = blocks(p);
      copy({ "text/plain": plain(list), "text/html": rich(list) }).then(function () { say("Copied. Paste it in an email or in Word."); }, sorry);
    },
  };
  function sorry() { say("That didn't work. Try again."); }
  $$("[data-way]", sheet).forEach(function (b) { b.addEventListener("click", function () { ways[b.dataset.way](chosen()); }); });

  $("[data-share-stop]", shared).addEventListener("click", function () {
    post("/share/stop", {}).then(function () { shared.hidden = true; say("Turned off. The links you sent don't work any more."); }, sorry);
  });
})();
