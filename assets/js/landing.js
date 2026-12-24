// Landing page: the light/dark toggle, the Copy button on the code to paste,
// the "Get Premium" email, and the voice wave behind the hero's steps. The
// headline and the steps themselves move with CSS only (globals.css).

document.querySelectorAll("[data-theme-toggle]").forEach(function (btn) {
  btn.addEventListener("click", function () {
    var dark = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("theme", dark ? "dark" : "light");
    } catch (e) {}
  });
});

// "Get Premium": send the email (POST /premium) and thank them in place.
document.querySelectorAll("[data-premium-form]").forEach(function (form) {
  var done = form.querySelector("[data-premium-done]");
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var say = function (text) {
      done.textContent = text;
      done.classList.remove("hidden");
    };
    fetch(form.action, { method: "POST", body: new FormData(form) })
      .then(function (res) {
        if (res.ok) {
          say("Thanks! I'll write to you soon to set up Premium.");
          form.replaceChildren(done);
          return;
        }
        return res.text().then(function (text) {
          say(text.trim() || "That didn't work. Please try again.");
        });
      })
      .catch(function () {
        say("That didn't work. Please check your connection and try again.");
      });
  });
});

document.querySelectorAll("[data-copy-code]").forEach(function (btn) {
  var code = btn.closest("div").parentNode.querySelector("[data-code]");
  btn.addEventListener("click", function () {
    var done = function () {
      btn.textContent = "Copied";
      setTimeout(function () {
        btn.textContent = "Copy";
      }, 1600);
    };
    navigator.clipboard.writeText(code.textContent).then(done, function () {
      // No clipboard: select the code so the visitor can copy it.
      var range = document.createRange();
      range.selectNodeContents(code);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
  });
});

// The voice wave behind the hero's steps: one faint grey signal behind the
// line (the line carries the colour). There is no sound before the visitor
// taps Call us, so it starts at Call us, when it is pressed, and runs on with
// the line to each next step (the times in globals.css), up to the notes.
// Then it keeps moving like a voice while it is on screen. With less motion it
// is drawn once, in full.
(function () {
  var canvas = document.querySelector("[data-hero-wave]");
  if (!canvas || !canvas.getContext) return;
  var steps = canvas.parentNode;
  var icons = steps.querySelectorAll(".lp-step-ic");
  var ctx = canvas.getContext("2d");
  var still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var down = matchMedia("(max-width: 767px)");

  // When each step lights up, and when Call us is pressed (s), as in
  // globals.css.
  var lit = [1.2, 2.2, 3.5, 4.8, 6.2, 7.5];
  var pressed = 2.65;
  function smooth(a, b, x) {
    var f = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return f * f * (3 - 2 * f);
  }
  // The same wave on every visit: a seeded random.
  var seed = 29;
  function rand() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }

  var w, h, nodes, bars, t0;
  function measure() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var box = canvas.getBoundingClientRect();
    w = box.width;
    h = box.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var vertical = down.matches;
    var gap = vertical ? 6 : 8;
    var icon = icons[0].getBoundingClientRect().width;
    nodes = [].map.call(icons, function (ic) {
      var r = ic.getBoundingClientRect();
      return vertical ? r.top + r.height / 2 - box.top : r.left + r.width / 2 - box.left;
    });
    // From Call us to the notes, behind the icons too, so it reads as one
    // signal; under an icon the bars stay within it.
    var from = nodes[1], to = nodes[nodes.length - 1];
    seed = 29;
    bars = [];
    for (var at = from; at <= to; at += gap) {
      var near = Math.min.apply(null, nodes.map(function (n) { return Math.abs(at - n); }));
      bars.push({
        at: at,
        size: Math.min(1, Math.max(0.2, 0.58 + 0.24 * Math.sin(at * 0.019 + 1.3) + 0.14 * Math.sin(at * 0.061) + (rand() - 0.5) * 0.5)),
        cap: (icon - 16) + (vertical ? w : h) * smooth(icon / 2, icon / 2 + 36, near),
        phase: rand() * 6.28,
      });
    }
  }

  // How far the voice has gone (px) at t seconds: nowhere before Call us is
  // pressed, then on to each step as it lights up.
  function reach(t) {
    var from = nodes[1], start = lit[2] - 0.55;
    for (var k = 2; k < nodes.length; k++) {
      var end = lit[k] + 0.15;
      if (t < start) return from;
      if (t < end) {
        var f = (t - start) / (end - start);
        return from + (nodes[k] - from) * (f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2);
      }
      from = nodes[k];
      start = k + 1 < nodes.length ? lit[k + 1] - 0.55 : end;
    }
    return from;
  }

  function draw(t) {
    var vertical = down.matches;
    var cross = vertical ? w : h;
    var thick = vertical ? 2.5 : 3.5;
    var head = still ? Infinity : reach(t);
    var end = nodes[nodes.length - 1];
    ctx.clearRect(0, 0, w, h);
    if (!still && t < pressed) return; // no sound before Call us is pressed
    ctx.fillStyle = getComputedStyle(canvas).getPropertyValue("--wave").trim() || "#ececef";
    for (var i = 0; i < bars.length; i++) {
      var b = bars[i];
      if (b.at > head) break;
      var live = still ? 0.8 : 0.62 + 0.38 * Math.sin(t * 2.6 - b.at * 0.035 + b.phase) * Math.sin(t * 1.3 + b.phase * 2);
      // The front edge rises like a voice arriving, until it reaches the end.
      var front = head < end ? 1 + 0.3 * Math.exp(-Math.pow((head - b.at) / 36, 2)) : 1;
      var size = Math.max(thick, Math.min(b.cap, b.size * live * front * cross * 0.7));
      ctx.beginPath();
      if (vertical) {
        ctx.roundRect ? ctx.roundRect((w - size) / 2, b.at - thick / 2, size, thick, thick / 2) : ctx.rect((w - size) / 2, b.at - thick / 2, size, thick);
      } else {
        ctx.roundRect ? ctx.roundRect(b.at - thick / 2, (h - size) / 2, thick, size, thick / 2) : ctx.rect(b.at - thick / 2, (h - size) / 2, thick, size);
      }
      ctx.fill();
    }
  }

  // Keep time with the steps' own animation, so the voice meets each step.
  var first = steps.querySelector(".lp-step");
  var anim = first.getAnimations ? first.getAnimations()[0] : null;
  t0 = anim && anim.startTime != null ? anim.startTime : performance.now();

  var shown = true, frame = 0;
  function tick(now) {
    frame = 0;
    draw((now - t0) / 1000);
    if (shown && !document.hidden) frame = requestAnimationFrame(tick);
  }
  function go() {
    if (still) return draw(0);
    if (!frame && shown && !document.hidden) frame = requestAnimationFrame(tick);
  }
  measure();
  draw(0);
  new ResizeObserver(function () {
    measure();
    draw((performance.now() - t0) / 1000);
  }).observe(steps);
  new IntersectionObserver(function (seen) {
    shown = seen[0].isIntersecting;
    go();
  }).observe(canvas);
  document.addEventListener("visibilitychange", go);
  go();
})();

// The call loop in the colour band: one call in six shots on the owner's
// computer and phone (pages/home.templ callLoop, globals.css .lp-loop). It
// plays while the band is on screen and lights the band's steps with it. It
// is set on shot 1 just before it comes into view, and picks up where it was
// if it comes back within 30 s. The Pause button stops it (WCAG 2.2.2). With
// less motion it stays on shot 6, the notes, as the page was sent.
(function () {
  var loop = document.querySelector("[data-call-loop]");
  if (!loop) return;
  var steps = document.querySelectorAll("[data-loop-steps] li");
  var bar = document.querySelector("[data-loop-bar]");
  var pause = document.querySelector("[data-loop-pause]");
  var label = document.querySelector("[data-loop-pause-label]");
  var still = matchMedia("(prefers-reduced-motion: reduce)");
  // Shot, how long it plays (ms), and the step it lights: a fast slideshow,
  // about 12 s. Shot 6 holds on the notes after the last tick; shot 0 is a
  // short blank between two loops.
  var shots = [
    [1, 1800, 1],
    [2, 1700, 2],
    [3, 1900, 3],
    [4, 2300, 4],
    [5, 900, 5],
    [6, 3200, 5],
    [0, 300, 5],
  ];
  var total = shots.reduce(function (n, s) { return n + s[1]; }, 0);
  var at = -1, timer = 0, began = 0, left = 0, shown = false, held = false, gone = 0;

  function light(step) {
    steps.forEach(function (li, i) {
      li.classList.toggle("is-done", i + 1 < step);
      li.classList.toggle("is-now", i + 1 === step);
    });
  }
  function start(k) {
    var before = 0;
    for (var i = 0; i < k; i++) before += shots[i][1];
    return before;
  }
  // fill moves the bar from where shot k is now to its end, in ms.
  function fill(k, ms) {
    if (!bar) return;
    var end = start(k) + shots[k][1];
    bar.style.transition = "none";
    bar.style.width = ((end - ms) / total) * 100 + "%";
    void bar.offsetWidth;
    bar.style.transition = "width " + ms + "ms linear";
    bar.style.width = (end / total) * 100 + "%";
  }
  function show(k) {
    loop.dataset.shot = shots[k][0];
    light(shots[k][2]);
  }
  function run(ms) {
    began = Date.now();
    left = ms;
    fill(at, ms);
    timer = setTimeout(next, ms);
  }
  function next() {
    at = (at + 1) % shots.length;
    show(at);
    run(shots[at][1]);
  }
  function stop() {
    if (!timer) return;
    clearTimeout(timer);
    timer = 0;
    left = Math.max(0, left - (Date.now() - began));
    if (bar) {
      bar.style.transition = "none";
      bar.style.width = ((start(at) + shots[at][1] - left) / total) * 100 + "%";
    }
  }
  // ready sets shot 1, still, before the band is seen, so it never cuts in
  // from the notes.
  function ready() {
    at = 0;
    show(0);
    left = shots[0][1];
    if (bar) {
      bar.style.transition = "none";
      bar.style.width = "0%";
    }
  }
  function rest() {
    stop();
    at = -1;
    delete loop.dataset.play;
    delete loop.dataset.paused;
    loop.dataset.shot = 6;
    light(steps.length);
    if (pause) pause.hidden = true;
    if (bar) {
      bar.style.transition = "none";
      bar.style.width = "100%";
    }
  }
  function go() {
    if (still.matches) return rest();
    if (pause) pause.hidden = false;
    var on = shown && !document.hidden && !held;
    if (on && !timer) {
      if (at < 0 || (gone && Date.now() - gone > 30000)) {
        // From the start: drop data-play first so every move starts over.
        delete loop.dataset.play;
        void loop.offsetWidth;
        ready();
      }
      gone = 0;
      loop.dataset.play = "";
      delete loop.dataset.paused;
      // A stopped shot goes on where it was: its moves were only paused.
      run(left > 0 ? left : shots[at][1]);
    } else if (!on && timer) {
      stop();
      loop.dataset.paused = "";
      if (!shown) gone = Date.now();
    }
  }
  if (pause) {
    pause.addEventListener("click", function () {
      held = !held;
      pause.setAttribute("aria-pressed", held ? "true" : "false");
      if (label) label.textContent = held ? "Play" : "Pause";
      go();
    });
  }
  // Just before the band comes into view, set it on shot 1.
  new IntersectionObserver(function (seen) {
    if (seen[0].isIntersecting && at < 0 && !still.matches) ready();
  }, { rootMargin: "0px 0px 300px 0px" }).observe(loop);
  new IntersectionObserver(function (seen) {
    shown = seen[0].isIntersecting;
    go();
  }, { threshold: 0.35 }).observe(loop);
  document.addEventListener("visibilitychange", go);
  still.addEventListener("change", go);
})();
