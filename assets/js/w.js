// The Call button a business pastes into its website, just before </body>:
//
//   <script src="https://voip.example/w.js" data-line="joesbnb" async></script>
//
// It puts a button in the bottom-right corner that says whether the owner is
// here ("Talk to us now", their logo with a green dot) or away ("Leave us a
// message", grey), from /api/status/<line> (web/status.go), checked again
// every minute. A click opens the call right there, over the website: the
// page blurs behind a dark card from our site (the call page in a frame, ?card)
// and the menu starts at once; while ringing and talking the card becomes a
// slim bar at the bottom and the website is usable again; it takes the whole
// page while a camera, a screen or the whiteboard is on. The call page says
// which shape it wants (call.js, "shape"). A website that forbids the
// microphone in frames gets the call page in a window of its own instead.
// Any link of the site with data-minivoip-call opens it too (our landing
// page's "Call us now"), and the corner button steps aside while one of
// those is on screen; data-corner="off" on the script keeps it out of the
// corner for good, for a site with its own link. Everything sits in a shadow root, so the website's
// styles and ours never mix. Look: DESIGN.md "Call button".
(function () {
  var me = document.currentScript;
  if (!me || !me.dataset.line || window.minivoipButton) return;
  window.minivoipButton = true;
  var base = new URL(me.src, location.href).origin, lineName = me.dataset.line;
  var PHONE = "(max-width: 639px)", HIDE_KEY = "minivoip-bubble-hidden";
  var p = null, busy = false, opener = null, overflow = "", frame = null;

  var host = document.createElement("div");
  host.setAttribute("data-minivoip", lineName);
  var root = host.attachShadow({ mode: "open" });
  root.innerHTML =
    "<style>" +
    ":host{all:initial}" +
    ".mv{position:fixed;z-index:2147483000;right:24px;bottom:24px;display:flex;flex-direction:column;align-items:flex-end;gap:10px;" +
    "font:500 15px/1.3 'Funnel Sans',system-ui,-apple-system,'Segoe UI',sans-serif;color:#0c0c0d;-webkit-font-smoothing:antialiased}" +
    ".mv[hidden],[hidden]{display:none!important}" +
    ".bubble{display:flex;align-items:center;gap:8px;margin:0;padding:8px 8px 8px 14px;border-radius:12px;background:#fff;font-size:14px;max-width:280px;" +
    "box-shadow:0 10px 30px -14px rgba(0,0,0,.35),0 0 0 1px rgba(12,12,13,.06)}" +
    ".x{display:grid;place-items:center;flex:none;width:24px;height:24px;padding:0;border:0;border-radius:50%;background:none;color:#66666c;cursor:pointer;font:inherit}" +
    ".x:hover{background:#f4f4f5}.x svg{width:15px;height:15px}" +
    ".btn{display:flex;align-items:center;gap:12px;height:60px;padding:0 22px 0 8px;border:0;border-radius:999px;background:#0c0c0d;color:#fff;" +
    "font-family:inherit;font-size:17px;font-weight:600;line-height:1;cursor:pointer;box-shadow:0 0 0 1px rgba(255,255,255,.18),0 18px 40px -16px rgba(0,0,0,.55);transition:transform .2s cubic-bezier(.16,1,.3,1),opacity .2s ease-out,visibility .2s}" +
    ".btn:hover{transform:translateY(-1px)}.btn:active{transform:scale(.98)}" +
    ".bubble{transition:opacity .2s ease-out,visibility .2s}.aside>.btn,.aside>.bubble{opacity:0;visibility:hidden}" +
    // Stepped aside, the empty corner box lets clicks through to the page (the call window is outside it).
    ".aside{pointer-events:none}" +
    ".btn:focus-visible,.x:focus-visible{outline:2px solid #0c0c0d;outline-offset:3px}" +
    ".face{position:relative;display:grid;place-items:center;flex:none;width:44px;height:44px;border-radius:50%;background:#fff;color:#0c0c0d;font-size:15px;font-weight:600}" +
    ".face img{width:100%;height:100%;object-fit:cover;border-radius:50%}" +
    ".dot{position:absolute;right:-1px;bottom:-1px;width:13px;height:13px;box-sizing:border-box;border-radius:50%;background:#1f9d55;border:2.5px solid #0c0c0d;animation:pulse 1.8s ease-out infinite}" +
    "@keyframes pulse{0%{box-shadow:0 0 0 0 rgba(31,157,85,.55)}70%{box-shadow:0 0 0 9px rgba(31,157,85,0)}100%{box-shadow:0 0 0 0 rgba(31,157,85,0)}}" +
    ".btn svg{width:20px;height:20px;flex:none}" +
    ".away .dot{background:#c9c9ce;animation:none}" +
    ".away .bubble{color:#4a4a50}" +
    ".here .if-away,.away .if-here{display:none}" +
    // The call: a dark card from our site at the bottom of the page, over a
    // dimmed, blurred page; a slim bar while ringing and talking; the whole
    // page for a camera, a screen or the whiteboard.
    ".veil{position:fixed;inset:0;z-index:2147483001;background:rgba(12,12,13,.42);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);animation:fade .25s ease-out}" +
    ".call{position:fixed;z-index:2147483002;left:50%;bottom:24px;box-sizing:border-box;width:440px;max-width:calc(100vw - 24px);height:480px;max-height:calc(100vh - 48px);max-height:calc(100dvh - 48px);" +
    "transform:translateX(-50%);border-radius:24px;overflow:hidden;background:#0c0c0d;box-shadow:0 0 0 1px rgba(255,255,255,.12),0 40px 90px -30px rgba(0,0,0,.75);" +
    "animation:pop .35s cubic-bezier(.16,1,.3,1);transition:width .35s cubic-bezier(.16,1,.3,1),height .35s cubic-bezier(.16,1,.3,1),border-radius .35s,bottom .35s}" +
    ".call.bar{width:420px;border-radius:40px}" +
    ".call.big{bottom:0;width:100vw;max-width:none;height:100vh;height:100dvh;max-height:none;border-radius:0}" +
    ".call iframe{display:block;width:100%;height:100%;border:0;background:#0c0c0d;color-scheme:dark}" +
    "@keyframes pop{from{opacity:0;transform:translate(-50%,18px) scale(.97)}}@keyframes fade{from{opacity:0}}" +
    ".open>.btn{opacity:0;visibility:hidden}" +
    ".open .bubble{display:none}" +
    "@media " + PHONE + "{.mv{right:16px;bottom:16px}.bubble{display:none}.btn{height:54px;font-size:16px}" +
    ".call{bottom:calc(12px + env(safe-area-inset-bottom));max-height:calc(100dvh - 24px)}.call.big{bottom:0}}" +
    "@media (prefers-reduced-motion:reduce){.dot,.call,.veil{animation:none}.btn,.call{transition:none}}" +
    "</style>" +
    '<div class="veil" hidden></div><div class="call" role="dialog" aria-modal="true" hidden></div>' +
    '<div class="mv here" hidden>' +
    '<p class="bubble" role="status"><span class="if-here" data-here-text></span><span class="if-away">We\'re away. Our menu answers, or leave a message.</span>' +
    '<button type="button" class="x" aria-label="Hide this note">' + icon("M6 6l12 12M18 6 6 18") + "</button></p>" +
    '<button type="button" class="btn"><span class="face" aria-hidden="true"><i class="dot"></i></span>' +
    '<span class="if-here">' + icon("M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2") + "</span>" +
    '<span class="if-away">' + icon("M4 5h16v11H8l-4 4zM8 10h8M8 13h5") + "</span>" +
    '<span class="if-here">Talk to us now</span><span class="if-away">Leave us a message</span></button>' +
    "</div>";

  function icon(d) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + d + '"></path></svg>';
  }

  var box = root.querySelector(".mv"), btn = root.querySelector(".btn"), face = root.querySelector(".face");
  var call = root.querySelector(".call"), veil = root.querySelector(".veil"), bubble = root.querySelector(".bubble");

  // show draws the button from the line's status.
  function show(s) {
    p = s;
    box.classList.toggle("here", !!s.here);
    box.classList.toggle("away", !s.here);
    box.dataset.here = String(!!s.here);
    root.querySelector("[data-here-text]").textContent = s.owner + " is here. Talk to us now.";
    btn.setAttribute("aria-label", (s.here ? "Talk to " : "Leave a message for ") + s.business);
    call.setAttribute("aria-label", "Call " + s.business);
    var dot = face.querySelector(".dot"), want = s.logo ? base + s.logo : "";
    var img = face.querySelector("img");
    if (want && (!img || img.getAttribute("src") !== want)) {
      face.textContent = "";
      img = document.createElement("img");
      img.alt = "";
      img.src = want;
      face.append(img, dot);
    } else if (!want) {
      face.textContent = s.initials;
      face.append(dot);
    }
    var hidden = false;
    try { hidden = sessionStorage.getItem(HIDE_KEY) === "1"; } catch (e) {}
    bubble.hidden = hidden;
    box.hidden = false;
  }

  function check() {
    if (document.hidden) return;
    fetch(base + "/api/status/" + encodeURIComponent(lineName), { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) { if (s) show(s); })
      .catch(function () {});
  }

  // A website may forbid the microphone in frames (its Permissions-Policy):
  // then the call page opens in a window of its own, as before 2026-12-25.
  function micAllowed() {
    // A site on plain http can't hand the microphone to a frame: browsers
    // want every page above it secure. The separate window still works.
    if (window.isSecureContext === false) return false;
    try {
      var fp = document.permissionsPolicy || document.featurePolicy;
      return !fp || fp.allowedFeatures().indexOf("microphone") !== -1;
    } catch (e) { return true; }
  }

  function open(from) {
    if (!p || frame) return;
    var url = base + p.call;
    if (!micAllowed()) {
      if (window.matchMedia(PHONE).matches) { location.href = url; return; }
      var w = 480, h = Math.min(760, screen.availHeight - 60);
      var at = ",left=" + Math.round(screen.availWidth / 2 - w / 2) + ",top=" + Math.round(screen.availHeight / 2 - h / 2);
      window.open(url, "_blank", "popup,noopener,noreferrer,width=" + w + ",height=" + h + at);
      return;
    }
    frame = document.createElement("iframe");
    frame.title = "Call " + p.business;
    frame.allow = "microphone; camera; display-capture; autoplay; fullscreen";
    frame.src = url + "?card";
    call.textContent = "";
    call.append(frame);
    opener = from || btn;
    overflow = document.documentElement.style.overflow;
    shape("card", 0);
    call.hidden = false;
    frame.focus();
    box.classList.add("open");
    btn.setAttribute("aria-expanded", "true");
  }

  // shape: "card" (the page behind blurred and still), "bar" (the page
  // usable) or "big"; height is the card's content, from the call page.
  function shape(s, height) {
    call.classList.toggle("bar", s === "bar");
    call.classList.toggle("big", s === "big");
    call.style.height = s !== "big" && height ? height + "px" : "";
    var veiled = s !== "bar";
    veil.hidden = !veiled;
    call.setAttribute("aria-modal", String(veiled));
    document.documentElement.style.overflow = veiled ? "hidden" : overflow;
  }

  // close ends whatever was going on in the card and puts the page back.
  function close() {
    if (!frame) return;
    frame.remove();
    frame = null;
    busy = false;
    call.hidden = true;
    veil.hidden = true;
    call.className = "call";
    call.style.height = "";
    document.documentElement.style.overflow = overflow;
    box.classList.remove("open");
    btn.setAttribute("aria-expanded", "false");
    if (opener && opener.focus) opener.focus();
  }
  // Esc or a click on the blurred page closes it, but never during a call:
  // only the card's own buttons end a call.
  veil.addEventListener("click", function () { if (!busy) close(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && frame && !busy) close(); });

  btn.addEventListener("click", function () { open(btn); });
  // The site's own links to the call (data-minivoip-call) open the window
  // too; until the status is in, they stay plain links.
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("[data-minivoip-call]");
    if (!a || !p || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    open(a);
  });
  root.querySelector(".x").addEventListener("click", function () {
    bubble.hidden = true;
    try { sessionStorage.setItem(HIDE_KEY, "1"); } catch (e) {}
  });
  // The call page in the card says when to close, which shape to take, and
  // when a call is on. Only our own frame is listened to.
  window.addEventListener("message", function (e) {
    if (!frame || e.source !== frame.contentWindow || e.origin !== base || !e.data || !e.data.minivoip) return;
    if (e.data.type === "close") close();
    else if (e.data.type === "shape") shape(e.data.shape, Number(e.data.height) || 0);
    else if (e.data.type === "busy") busy = !!e.data.on;
  });

  // The site's own call links on screen: the corner button steps aside.
  function watchLinks() {
    if (me.dataset.corner === "off") { box.classList.add("aside"); return; }
    var links = document.querySelectorAll("[data-minivoip-call]"), seen = [];
    if (!links.length || !window.IntersectionObserver) return;
    var io = new IntersectionObserver(function (list) {
      list.forEach(function (e) {
        var i = seen.indexOf(e.target);
        if (e.isIntersecting && i === -1) seen.push(e.target);
        if (!e.isIntersecting && i !== -1) seen.splice(i, 1);
      });
      box.classList.toggle("aside", seen.length > 0);
    });
    links.forEach(function (a) { io.observe(a); });
  }

  function start() {
    document.body.appendChild(host);
    watchLinks();
    check();
    setInterval(check, 60000);
    document.addEventListener("visibilitychange", check);
  }
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();
