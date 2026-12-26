// Owner's app (/app), on the phone and the computer. Stays connected to the
// call socket, rings on "incoming" and answers with a direct WebRTC call
// (ported from the Python proof of concept's owner.js). Also runs the tabs,
// the Available switch, the call and voicemail lists, and installing. Push
// notifications (sw.js) wake it when closed. Inside the Android app
// (android/), window.MinivoipAndroid is the app, which rings natively.
(function () {
  var root = document.querySelector("[data-phone]");
  if (!root) return;
  var $ = function (sel) { return root.querySelector(sel); };

  var ws, pc, mic, ac, ringStop, timerIv, ringIv, meet, link, remote, recorder;
  var ringingId = null, liveId = null, wsDelay = 1000, offlineTimer = null;
  var wide = matchMedia("(min-width: 900px)");
  var android = window.MinivoipAndroid || null;
  // The Android app's ring screen answers by opening /app?answer=<call id>:
  // answer that call as soon as the socket offers it. Only inside the app: in
  // a browser such a link could come from anyone, and would turn on the
  // microphone without a tap.
  // The app from 0.4 hands it over once, through takeAnswer; 0.3 only has the
  // address.
  var askedAnswer = new URLSearchParams(location.search).get("answer");
  var answerId = !android ? null : android.takeAnswer ? android.takeAnswer() || null : askedAnswer;
  if (askedAnswer) history.replaceState(null, "", location.pathname + location.hash);

  // Answering from the lock screen: only the call shows, never the tabs, and the
  // lock screen comes back as soon as there's no call. If the call is gone
  // before it arrives (the caller hung up), the timer does it.
  var overLock = !!answerId;
  if (overLock) {
    root.classList.add("is-answering");
    setTimeout(function () { if (answerId) { answerId = null; leftLockScreen(); } }, 8000);
  }
  function leftLockScreen() {
    root.classList.remove("is-answering");
    overLock = false;
    if (android && android.callEnded) android.callEnded();
  }

  function show(p) {
    var call = $("[data-call-screen]");
    call.classList.toggle("is-ringing", p === "incoming");
    call.classList.toggle("is-talking", p === "talking");
    root.querySelectorAll("[data-show]").forEach(function (el) {
      el.hidden = el.dataset.show.split(" ").indexOf(p) === -1;
    });
  }

  function online(on) {
    root.dataset.online = String(on);
    $("[data-conn]").textContent = on ? "online" : "offline, reconnecting…";
    // The band on top of the calls turns grey and says so. A short drop (a
    // page reload, a network switch) shouldn't flash it.
    clearTimeout(offlineTimer);
    if (on) delete root.dataset.offline;
    else offlineTimer = setTimeout(function () { root.dataset.offline = "true"; }, 2500);
  }

  // ----------------------------------------------------------- socket

  function connectWs() {
    if (ws && ws.readyState < 2) return;
    var proto = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(proto + "//" + location.host + "/ws?role=owner&line=" + encodeURIComponent(root.dataset.line));
    ws.onopen = function () {
      wsDelay = 1000;
      online(true);
      send({ type: "hello" });
    };
    ws.onclose = function () {
      online(false);
      if (ringingId) { stopRinging(); ringingId = null; show("ready"); }
      if (liveId) endCall();
      // Logged out from here or another device (or the password changed): back
      // to the login screen, instead of trying for ever.
      fetch("/app/calls", { redirect: "manual" }).then(function (r) {
        if (r.type === "opaqueredirect") location.href = "/login?next=/app";
      }).catch(function () {});
      setTimeout(connectWs, wsDelay);
      wsDelay = Math.min(wsDelay * 2, 15000);
    };
    ws.onmessage = function (e) {
      var m = JSON.parse(e.data);
      if (m.type === "incoming") incoming(m);
      else if (m.type === "missed" || m.type === "taken") {
        if (ringingId === m.id) { stopRinging(); ringingId = null; show("ready"); leftLockScreen(); }
        refreshCalls();
      } else if (m.type === "offer") answer(m);
      else if (m.type === "ice" && pc && m.candidate) pc.addIceCandidate(m.candidate).catch(function () {});
      else if (m.type === "hangup" && m.id === liveId) endCall();
      else if (m.type === "voicemail") refreshCalls();
      else if (m.type === "room") roomWaiting(m.names || []);
    };
  }

  function send(m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }

  // ----------------------------------------------------------- lists

  // Reload the call list from the server, unless a message in it is playing.
  function refreshCalls() {
    fetch("/app/calls").then(function (r) { return r.ok ? r.text() : null; }).then(function (html) {
      if (html && !$("[data-calls-box] .ap-play.is-playing")) putCalls(html);
    });
  }
  function putCalls(html) {
    $("[data-calls-box]").innerHTML = html;
    newCount();
    filter();
  }

  // The counts on the Calls tab and the Messages chip: messages not played yet.
  function newCount() {
    var n = root.querySelectorAll("[data-calls-box] [data-new]").length;
    root.querySelectorAll("[data-vm-count], [data-vm-chip]").forEach(function (c) {
      c.textContent = n;
      c.hidden = !n;
    });
  }

  // The chips above the calls: All, Messages or Missed. A day with nothing
  // to show hides its heading.
  var FILTER_EMPTY = { voicemail: "No messages. When nobody answers, callers can leave one.", missed: "No missed calls." };
  function filter(kind) {
    var box = $("[data-calls-box]");
    kind = kind || box.dataset.showKind || "all";
    box.dataset.showKind = kind;
    root.querySelectorAll("[data-filter]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.filter === kind)); });
    var any = false;
    box.querySelectorAll(".ap-group").forEach(function (g) {
      var seen = 0;
      g.querySelectorAll(".ap-row").forEach(function (r) {
        var show = kind === "all" || r.dataset.kind === kind;
        r.hidden = !show;
        if (show) seen++;
      });
      g.hidden = !seen;
      var day = g.previousElementSibling;
      if (day && day.classList.contains("ap-day")) day.hidden = !seen;
      if (seen) any = true;
    });
    var list = box.querySelector(".ap-list"), none = $("[data-filter-empty]");
    if (list) list.hidden = !any;
    none.hidden = any || !list;
    none.textContent = FILTER_EMPTY[kind] || "";
  }

  // Play buttons: one message at a time; the audio element sits next to its
  // button. voicemail.js marks a message played when it starts.
  var playing = null;
  function playPause(btn, audio) {
    if (playing && playing.audio !== audio) { playing.audio.pause(); }
    if (audio.paused) {
      audio.play().catch(function () {});
      playing = { btn: btn, audio: audio };
    } else {
      audio.pause();
    }
  }
  root.addEventListener("play", function (e) { mark(e.target, true); }, true);
  root.addEventListener("pause", function (e) { mark(e.target, false); }, true);
  root.addEventListener("ended", function (e) { mark(e.target, false); }, true);
  function mark(audio, on) {
    if (audio.tagName !== "AUDIO") return;
    var btn = audio === vmAudio ? $("[data-vm-play]") : audio.previousElementSibling;
    if (btn && btn.classList.contains("ap-play")) btn.classList.toggle("is-playing", on);
    // Played: the message isn't new any more, in both lists.
    var row = audio.closest("[data-voicemail]");
    if (on && row) {
      root.querySelectorAll('[data-voicemail="' + row.dataset.voicemail + '"] [data-new]').forEach(function (b) { b.remove(); });
      newCount();
      if (row === vmRow) $("[data-vm-title]").textContent = vmTitle(row);
    }
  }

  // On a computer, a message opens on the right with a bigger player and its
  // voice drawn as a wave, played part in the logo's colours.
  // On a phone the same details slide up in a sheet; Back closes it.
  var vmAudio = null, vmRow = null;
  function vmTitle(row) {
    return (row.querySelector("[data-new]") ? "New message" : "Message") + " · " + row.dataset.len;
  }
  function openDetail(row, part) {
    root.querySelectorAll(".ap-row.is-open").forEach(function (r) { r.classList.remove("is-open"); });
    row.classList.add("is-open");
    if (vmAudio) vmAudio.pause();
    vmRow = vmAudio = null;
    ["[data-detail-idle]", "[data-detail-vm]", "[data-detail-call]"].forEach(function (p) { $(p).hidden = p !== part; });
    if (!wide.matches && !root.classList.contains("has-detail")) {
      history.pushState({ detail: true }, "");
      root.classList.add("has-detail");
      $("[data-detail-close]:not(.ap-scrim)").focus({ preventScroll: true });
    }
  }
  function closeDetail(fromBack) {
    if (vmAudio) vmAudio.pause();
    root.querySelectorAll(".ap-row.is-open").forEach(function (r) { r.classList.remove("is-open"); });
    ["[data-detail-vm]", "[data-detail-call]"].forEach(function (p) { $(p).hidden = true; });
    $("[data-detail-idle]").hidden = false;
    vmRow = vmAudio = null;
    if (!root.classList.contains("has-detail")) return;
    root.classList.remove("has-detail");
    if (!fromBack && history.state && history.state.detail) history.back();
  }
  window.addEventListener("popstate", function () { closeDetail(true); });
  function openCall(btn) {
    openDetail(btn.closest(".ap-row"), "[data-detail-call]");
    $("[data-call-when]").textContent = btn.dataset.when;
    $("[data-call-what]").textContent = btn.dataset.title + (btn.dataset.len ? " · " + btn.dataset.len : "");
    var opt = $("[data-call-option]");
    opt.textContent = "";
    if (btn.dataset.option) {
      opt.append("The caller chose ");
      var mk = document.createElement("mark");
      mk.textContent = btn.dataset.option;
      opt.append(mk);
    } else {
      opt.textContent = "From your website";
    }
  }
  function openVoicemail(row) {
    openDetail(row, "[data-detail-vm]");
    vmRow = row;
    vmAudio = row.querySelector("audio");
    $("[data-vm-when]").textContent = row.dataset.when;
    $("[data-vm-title]").textContent = vmTitle(row);
    $("[data-vm-len]").textContent = row.dataset.len;
    var opt = $("[data-vm-option]");
    opt.textContent = "";
    if (row.dataset.option) {
      opt.append("The caller chose ");
      var mk = document.createElement("mark");
      mk.textContent = row.dataset.option;
      opt.append(mk);
    } else {
      opt.textContent = "Left from your website";
    }
    $("[data-vm-delete]").action = "/voicemail/" + row.dataset.voicemail + "/delete";
    drawWave(row.dataset.voicemail, vmAudio.getAttribute("src"));
    vmTime();
  }
  function vmTime() {
    if (!vmAudio) return;
    var d = vmAudio.duration, t = vmAudio.currentTime || 0, f = d > 0 && isFinite(d) ? t / d : 0;
    $("[data-vm-bar]").style.width = (100 * f) + "%";
    $("[data-vm-time]").textContent = mmss(t);
    var bars = $("[data-vm-wave]").children;
    for (var i = 0; i < bars.length; i++) bars[i].classList.toggle("is-played", (i + 0.5) / bars.length <= f);
  }
  root.addEventListener("timeupdate", function (e) { if (e.target === vmAudio) vmTime(); }, true);
  root.addEventListener("ended", function (e) { if (e.target === vmAudio) { vmAudio.currentTime = 0; vmTime(); } }, true);

  // The wave is the message's real loudness, read once per message; flat bars
  // until it's read (or if this browser can't read it).
  var SPECTRUM = ["#f3840f", "#ef5b2a", "#e0336b", "#9b2f9a", "#5b34a8", "#143495"];
  function drawWave(id, url) {
    var box = $("[data-vm-wave]"), n = Math.max(12, Math.floor(box.clientWidth / 6));
    function bars(h) {
      box.textContent = "";
      for (var i = 0; i < n; i++) {
        var b = document.createElement("i");
        b.style.height = Math.round(Math.max(0.12, h[i]) * 100) + "%";
        b.style.setProperty("--c", SPECTRUM[Math.round(i / (n - 1) * (SPECTRUM.length - 1))]);
        box.append(b);
      }
      vmTime();
    }
    bars(new Array(n).fill(0.3));
    window.minivoipPeaks(url, n).then(function (h) { if (vmRow && vmRow.dataset.voicemail === id) bars(h); }, function () {});
  }

  function mmss(s) {
    s = Math.floor(s);
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }

  // ----------------------------------------------------------- tabs

  // The tabs are the panels on the page (no Room on Basic). Old links
  // (#messages, #voicemail) open the calls showing the messages.
  var tabs = [].map.call(root.querySelectorAll("[data-panel]"), function (p) { return p.dataset.panel; });
  function openTab(name) {
    if (name === "voicemail" || name === "messages") { name = "calls"; filter("voicemail"); }
    if (tabs.indexOf(name) === -1) name = "calls";
    if (root.classList.contains("has-detail")) closeDetail();
    root.dataset.view = name;
    root.querySelectorAll('[role="tab"][data-tab]').forEach(function (b) { b.setAttribute("aria-selected", String(b.dataset.tab === name)); });
    root.querySelectorAll('[data-tab="me"]').forEach(function (b) { b.setAttribute("aria-current", String(name === "me")); });
    root.querySelectorAll("[data-panel]").forEach(function (p) { p.hidden = p.dataset.panel !== name; });
    if (history.replaceState) history.replaceState(history.state, "", name === "calls" ? location.pathname + location.search : "#" + name);
    if (!wide.matches) window.scrollTo(0, 0);
  }
  openTab(location.hash.slice(1));

  // ----------------------------------------------------------- available

  // The band on top of the calls: three buttons on a computer, Change and a
  // menu on a phone. The server sends the whole band back after a change.
  function availOpen(on) {
    var menu = $("[data-avail-menu]");
    menu.hidden = !on;
    $("[data-avail-btn]").setAttribute("aria-expanded", String(on));
    if (on) {
      var mode = $("[data-avail-state]").dataset.mode;
      menu.querySelectorAll("[data-mode]").forEach(function (b) { b.setAttribute("aria-current", String(b.dataset.mode === mode)); });
    }
  }
  function setAvailable(mode) {
    availOpen(false);
    var body = new URLSearchParams({ mode: mode });
    fetch("/app/available", { method: "POST", body: body }).then(function (r) { return r.ok ? r.text() : null; }).then(function (html) {
      if (html) $("[data-avail-state]").outerHTML = html;
      pauseTimer();
    });
  }
  // A pause ends by itself on the server; show it here too.
  var pauseT = null;
  function pauseTimer() {
    clearTimeout(pauseT);
    var el = $("[data-avail-state]"), end = Date.parse(el.dataset.until || "");
    if (!end) return;
    pauseT = setTimeout(function () {
      el.dataset.mode = "on";
      el.dataset.until = "";
      el.querySelectorAll("[data-avail-seg] [data-mode]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.mode === "on")); });
    }, Math.max(0, end - Date.now()) + 1000);
  }
  pauseTimer();
  document.addEventListener("click", function (e) {
    if (!$("[data-avail-menu]").hidden && !e.target.closest(".ap-avail")) availOpen(false);
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !$("[data-avail-menu]").hidden) { availOpen(false); $("[data-avail-btn]").focus(); }
  });

  // ----------------------------------------------------------- ringing

  function ringtone() {
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      ac.resume();
    } catch (e) { return function () {}; }
    var stopped = false;
    function burst() {
      if (stopped) return;
      var t = ac.currentTime, g = ac.createGain();
      g.gain.value = 0.15;
      g.connect(ac.destination);
      [0, 0.5].forEach(function (off) {
        [880, 1100].forEach(function (f, i) {
          var o = ac.createOscillator();
          o.type = "triangle";
          o.frequency.value = f;
          o.connect(g);
          o.start(t + off + i * 0.12);
          o.stop(t + off + i * 0.12 + 0.12);
        });
      });
      if (navigator.vibrate) navigator.vibrate([400, 200, 400]);
    }
    burst();
    var iv = setInterval(burst, 2500);
    return function () { stopped = true; clearInterval(iv); if (navigator.vibrate) navigator.vibrate(0); };
  }

  // Chrome only lets a page make sound after a tap on it, so the ringtone is
  // unlocked on every tap; otherwise a call on an untouched app rings silently.
  function unlockAudio() {
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state !== "running") ac.resume();
    } catch (e) {}
  }
  ["pointerdown", "keydown"].forEach(function (ev) { document.addEventListener(ev, unlockAudio, true); });

  function stopRinging() {
    clearInterval(ringIv);
    stopFlash();
    if (ringStop) { ringStop(); ringStop = null; }
  }

  // The call screen says what the caller chose: "They chose [Book a room]".
  function callText(title, option, sub) {
    $("[data-call-title]").textContent = title;
    var p = $("[data-call-sub]");
    p.textContent = "";
    if (option) {
      p.append("They chose ");
      var mk = document.createElement("mark");
      mk.textContent = option;
      p.append(mk);
    } else p.textContent = sub;
  }

  var callOption = "";
  function incoming(m) {
    if (liveId) return;
    ringingId = m.id;
    callOption = m.option || "";
    show("incoming");
    $("[data-status]").textContent = "Incoming call from your website";
    $("[data-timer]").textContent = "";
    callText("Someone wants to talk to you", m.option, "A visitor on your website is calling.");
    var start = Date.now(), ring = +root.dataset.ring || 30;
    function tick() {
      var s = Math.floor((Date.now() - start) / 1000), left = Math.max(0, ring - s);
      $("[data-countdown]").textContent = left > 0 ? "Goes to voicemail in " + mmss(left) : "Going to voicemail…";
      $("[data-countdown-bar]").style.width = (100 * left / ring) + "%";
    }
    stopRinging();
    tick();
    ringIv = setInterval(tick, 500);
    if (answerId === m.id) { answerId = null; return accept(); }
    ringStop = ringtone();
    $('[data-action="accept"]').focus();
    if (!document.hasFocus()) callMeOver(m);
  }

  // The app is open but behind other windows (a computer at work): show an
  // alert that brings it to the front, and flash the tab title. The alert
  // has the push's tag, so it replaces the push instead of adding a second.
  var title = document.title, flashIv = null;
  function callMeOver(m) {
    try { window.focus(); } catch (e) {}
    var on = false;
    clearInterval(flashIv);
    flashIv = setInterval(function () {
      on = !on;
      document.title = on ? "📞 Incoming call" : title;
    }, 900);
    if (!reg || !window.Notification || Notification.permission !== "granted") return;
    // The service worker shows it (sw.js "message"), with the round logo.
    var business = root.dataset.business;
    if (reg.active) reg.active.postMessage({ show: {
      title: "Incoming call" + (business ? ": " + business : ""),
      body: "Someone on your website wants to talk to you. Click to answer.",
      tag: "call-" + m.id,
      renotify: true,
      requireInteraction: true,
      icon: root.dataset.meLogo,
      url: "/app",
    } });
  }
  function stopFlash() {
    clearInterval(flashIv);
    flashIv = null;
    document.title = title;
  }

  // ----------------------------------------------------------- answering

  function accept() {
    if (!ringingId) return;
    var id = ringingId;
    stopRinging();
    clearNotifications();
    $("[data-status]").textContent = "Allow the microphone…";
    var ice = fetch("/api/ice").then(function (r) { return r.json(); }).catch(function () { return { iceServers: [] }; });
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      .then(function (stream) {
        mic = stream;
        $("[data-status]").textContent = "Connecting…";
        return ice;
      }).then(function (cfg) {
        if (ringingId !== id) { endCall(); return; }
        // ?relay=1 forces the relay (for testing).
        if (/[?&]relay=1/.test(location.search)) cfg.iceTransportPolicy = "relay";
        ringingId = null;
        liveId = id;
        show("connecting");
        pc = new RTCPeerConnection(cfg);
        // The voice, plus cameras, screens and the whiteboard (meet.js).
        meet = MinivoipMeet.Session({ video: root.dataset.premium === "true", askVideo: true, stage: $("[data-stage]"), me: { name: root.dataset.meName, initials: root.dataset.meInitials, logo: root.dataset.meLogo }, mic: mic, onChange: meetChanged });
        link = meet.link(id, pc, { name: "Caller", fixedName: true, onAudio: function (stream) {
          var el = $("[data-remote]");
          remote = stream;
          el.srcObject = stream;
          el.play().catch(function () {});
        } });
        pc.onicecandidate = function (e) {
          if (e.candidate) send({ type: "ice", id: liveId, candidate: e.candidate.toJSON() });
        };
        pc.onconnectionstatechange = function () {
          if (!pc) return;
          if (pc.connectionState === "connected") talking();
          else if (pc.connectionState === "failed") { send({ type: "hangup", id: liveId }); endCall(); }
        };
        send({ type: "accept", id: id });
      }).catch(function () {
        $("[data-status]").textContent = "Microphone blocked: allow it to answer.";
        leftLockScreen();
      });
  }

  function answer(m) {
    if (!pc || !link || m.id !== liveId) return;
    link.answer(m.sdp).then(function (sdp) { send({ type: "answer", id: liveId, sdp: sdp }); });
  }

  // meetChanged follows the stage: the call screen makes room for it while a
  // camera, a screen or the whiteboard is on, and the buttons say what's on.
  function meetChanged(m) {
    $("[data-call-screen]").dataset.stageOn = m.active() ? "on" : "";
    pressed("camera", !!m.cam);
    pressed("screen", !!m.scr);
    pressed("board", m.boardOpen);
  }
  function pressed(action, on) {
    var b = $('[data-action="' + action + '"]');
    if (b) b.setAttribute("aria-pressed", String(on));
  }
  function meetNote(t) {
    var n = $("[data-meet-note]");
    n.textContent = t || "";
    n.hidden = !t;
  }

  function talking() {
    show("talking");
    $("[data-status]").textContent = "On the line";
    callText("Talking with a website caller", callOption, "A visitor on your website.");
    var start = Date.now();
    clearInterval(timerIv);
    $("[data-timer]").textContent = "0:00";
    timerIv = setInterval(function () {
      $("[data-timer]").textContent = mmss((Date.now() - start) / 1000);
    }, 500);
    // The Android app keeps the microphone open if the screen locks now.
    if (android && android.callStarted) android.callStarted();
    takeNotes();
  }

  // Notes on: the call is recorded here, the owner on one channel and the caller
  // on the other. Whatever goes wrong with it, the call goes on (recorder.js).
  function recNote(state) {
    if (window.MinivoipRecorder) MinivoipRecorder.show($("[data-rec-note]"), state, "call");
  }
  function takeNotes() {
    if (root.dataset.notes !== "true" || recorder || !remote || !window.MinivoipRecorder) return;
    recorder = MinivoipRecorder.start({ url: "/app/calls/" + encodeURIComponent(liveId) + "/recording", voices: { owner: mic, caller: remote }, mine: "owner", onState: recNote });
  }

  // A page reloading mid-call has ended it: the Android app lets the microphone go.
  window.addEventListener("pagehide", function () {
    if (android && android.callStopped) android.callStopped();
  });

  function endCall() {
    if (android && android.callStopped) android.callStopped();
    if (recorder) { recorder.stop(); recorder = null; }
    remote = null;
    recNote("");
    clearInterval(timerIv);
    $("[data-timer]").textContent = "";
    $('[data-action="mute"]').setAttribute("aria-pressed", "false");
    if (meet) { meet.end(); meet = null; link = null; }
    meetNote("");
    if (pc) { pc.close(); pc = null; }
    if (mic) { mic.getTracks().forEach(function (t) { t.stop(); }); mic = null; }
    liveId = null;
    leftLockScreen();
    show("ready");
    refreshCalls();
  }

  // For tests and support: how the live call is connected and how much
  // voice came in.
  window.minivoipCallStats = function () {
    if (!pc) return Promise.resolve(null);
    return pc.getStats().then(function (st) {
      var out = { route: null, bytesIn: 0, videoIn: 0 };
      st.forEach(function (x) {
        if (x.type === "candidate-pair" && x.nominated && x.state === "succeeded") {
          var l = st.get(x.localCandidateId), r = st.get(x.remoteCandidateId);
          out.route = (l && l.candidateType) + ">" + (r && r.candidateType);
        }
        if (x.type === "inbound-rtp" && x.kind === "audio") out.bytesIn = x.bytesReceived;
        if (x.type === "inbound-rtp" && x.kind === "video") out.videoIn += x.bytesReceived;
      });
      return out;
    });
  };

  root.addEventListener("click", function (e) {
    var t = e.target;
    var tabBtn = t.closest("[data-tab]");
    if (tabBtn) return openTab(tabBtn.dataset.tab);
    if (t.closest("[data-avail-btn]")) return availOpen($("[data-avail-menu]").hidden);
    var mode = t.closest("[data-avail-menu] [data-mode], [data-avail-seg] [data-mode]");
    if (mode) return setAvailable(mode.dataset.mode);
    var wave = t.closest("[data-vm-wave]");
    if (wave && vmAudio && vmAudio.duration > 0 && isFinite(vmAudio.duration)) {
      var r = wave.getBoundingClientRect();
      vmAudio.currentTime = vmAudio.duration * Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      return vmTime();
    }
    var play = t.closest("[data-play]");
    if (play) return playPause(play, play.nextElementSibling);
    if (t.closest("[data-vm-play]")) return vmAudio && playPause($("[data-vm-play]"), vmAudio);
    var open = t.closest("[data-open]");
    if (open) {
      var row = open.closest("[data-voicemail]");
      return row ? openVoicemail(row) : openCall(open);
    }
    if (t.closest("[data-detail-close]")) return closeDetail();
    var chip = t.closest("[data-filter]");
    if (chip) { closeDetail(); return filter(chip.dataset.filter); }
    if (t.closest("[data-undo]")) return undo();
    var pick = t.closest("[data-logo-pick]");
    if (pick) return document.getElementById(pick.dataset.logoPick).click();
    if (t.closest("[data-copy]")) return copyLink(t.closest("[data-copy]"));
    if (t.closest("[data-copy-room]")) return copyRoom(t.closest("[data-copy-room]"));
    if (t.closest("[data-install-btn]")) return install();
    var b = t.closest("[data-action]");
    if (!b) return;
    if (b.dataset.action === "accept") accept();
    else if (b.dataset.action === "decline") {
      if (ringingId) send({ type: "decline", id: ringingId });
      stopRinging();
      clearNotifications();
      ringingId = null;
      show("ready");
    } else if (b.dataset.action === "hangup") {
      send({ type: "hangup", id: liveId });
      endCall();
    } else if (b.dataset.action === "mute") {
      var on = b.getAttribute("aria-pressed") !== "true";
      b.setAttribute("aria-pressed", String(on));
      if (meet) meet.mute(on);
      else if (mic) mic.getTracks().forEach(function (t) { t.enabled = !on; });
    } else if (b.dataset.action === "camera" && meet) {
      meetNote("");
      meet.camera().catch(function (e) { meetNote(MinivoipMeet.cameraError(e, "The camera is blocked. Allow it for this app, then try again.")); });
    } else if (b.dataset.action === "screen" && meet) {
      meetNote("");
      meet.screen().catch(function (e) { if (e && e.name !== "NotAllowedError") meetNote("Your screen couldn't be shown. Try again."); });
    } else if (b.dataset.action === "board" && meet) {
      meet.board();
    }
  });
  // Showing a screen needs a computer (and a Premium line: Basic has no button).
  var shareBtn = $("[data-share-btn]");
  if (shareBtn && window.MinivoipMeet && MinivoipMeet.canShare) shareBtn.hidden = false;

  // ----------------------------------------------------------- push
  // Push notifications wake the phone when this page is closed or asleep.
  var box = document.querySelector("[data-push]");
  var reg = null;

  function keyBytes(b64) {
    var s = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4));
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  // state: on, off, none (this browser can't) or busy. The band on top of
  // the calls says it too: amber when this device won't ring with the app closed.
  function pushUI(state, text) {
    if (state !== "busy") root.dataset.pushed = String(state === "on");
    box.querySelector("[data-push-state]").textContent = text;
    box.querySelector("[data-push-on]").hidden = state !== "off";
    box.querySelector("[data-push-test]").hidden = state !== "on";
    box.querySelector("[data-push-off]").hidden = state !== "on";
  }
  function post(url, body) {
    return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  }
  function subscribe() {
    return reg.pushManager.getSubscription().then(function (sub) {
      return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(root.dataset.vapid) });
    }).then(function (sub) {
      return post("/app/push/subscribe", sub.toJSON()).then(function (r) { if (!r.ok) throw new Error("save"); });
    });
  }
  function pushState() {
    var ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    var standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !window.Notification) {
      box.querySelector("[data-push-ios]").hidden = !(ios && !standalone);
      return pushUI("none", ios && !standalone ? "Notifications need the app on your home screen." : "This browser can't get notifications. Keep this page open to receive calls.");
    }
    if (Notification.permission === "denied") return pushUI("none", "Notifications are blocked for this site. Allow them in your browser settings.");
    if (Notification.permission === "granted") {
      // Keep the server's copy fresh: subscriptions can change.
      return subscribe().then(function () { pushUI("on", "On. This phone rings even when the app is closed."); },
        function () { pushUI("off", "Notifications are allowed, but turning them on failed. Try again."); });
    }
    pushUI("off", "Off. Calls only ring while this page is open.");
  }

  // The Android app rings through Firebase, not web push. MinivoipAndroid
  // .start() asks the phone for its permissions and Firebase token, then
  // calls minivoipAndroid(token, ready); ready means calls can fill the
  // lock screen.
  var androidToken = "";
  window.minivoipAndroid = function (token, ready) {
    androidToken = token;
    if (!token) return pushUI("none", "Ringing isn't set up on this server yet.");
    post("/app/push/subscribe", { endpoint: "fcm:" + token }).then(function (r) {
      if (!r.ok) throw new Error("save");
      if (ready) pushUI("on", "On. This phone rings like a phone call, even when it's locked.");
      else pushUI("off", "Almost: allow minivoip to send notifications and show calls on the lock screen.");
    }).catch(function () { pushUI("off", "Turning on failed. Try again."); });
  };

  if (box && android) {
    pushUI("busy", "Checking this phone…");
    android.start();
  } else if (box && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").then(function (r) {
      reg = r;
      return navigator.serviceWorker.ready;
    }).then(pushState, function () { pushUI("none", "Couldn't set up notifications on this browser."); });
  } else if (box) {
    pushState();
  }

  if (box) box.addEventListener("click", function (e) {
    var b = e.target.closest("button");
    if (!b) return;
    if (b.hasAttribute("data-push-on") && android) {
      android.settings();
    } else if (b.hasAttribute("data-push-off") && android) {
      post("/app/push/unsubscribe", { endpoint: "fcm:" + androidToken }).then(function () { pushUI("off", "Off on this phone."); });
    } else if (b.hasAttribute("data-push-on")) {
      Notification.requestPermission().then(function (p) {
        if (p !== "granted") return pushState();
        pushUI("busy", "Turning on…");
        subscribe().then(pushState, function () { pushUI("off", "Turning on failed. Try again."); });
      });
    } else if (b.hasAttribute("data-push-test")) {
      b.disabled = true;
      post("/app/push/test").then(function (r) { return r.json(); }).then(function (j) {
        pushUI("on", j.sent > 0 ? "Test sent to " + j.sent + " device(s). It should appear in a few seconds." : "The test couldn't be delivered. Turn notifications off and on again.");
      }).finally(function () { b.disabled = false; });
    } else if (b.hasAttribute("data-push-off")) {
      reg.pushManager.getSubscription().then(function (sub) {
        if (!sub) return;
        return post("/app/push/unsubscribe", { endpoint: sub.endpoint }).then(function () { return sub.unsubscribe(); });
      }).then(function () { pushUI("off", "Off on this phone."); });
    }
  });

  // Logging out: this phone stops getting the business's notifications.
  var logoutForm = document.querySelector('form[action="/logout"]');
  if (logoutForm) logoutForm.addEventListener("submit", function (e) {
    e.preventDefault();
    var forget = android
      ? Promise.resolve(androidToken ? "fcm:" + androidToken : "")
      : reg ? reg.pushManager.getSubscription().then(function (sub) { return sub ? sub.endpoint : ""; }) : Promise.resolve("");
    var done = function () { logoutForm.submit(); };
    var giveUp = new Promise(function (ok) { setTimeout(ok, 2000); });
    Promise.race([giveUp, forget.then(function (endpoint) {
      return endpoint ? post("/app/push/unsubscribe", { endpoint: endpoint }) : null;
    })]).then(done, done);
  });

  // ----------------------------------------------------------- meeting room

  // roomWaiting shows who waits in the meeting room (calls/room.go), with a
  // Join link; pages/app.templ waitingText says the same.
  function roomWaiting(names) {
    var alert = $("[data-room-alert]"), t = "";
    if (!alert) return; // Basic: no meeting room
    if (names.length === 1) t = names[0] + " is waiting in your meeting room";
    else if (names.length === 2) t = names[0] + " and " + names[1] + " are waiting in your meeting room";
    else if (names.length > 2) t = names[0] + " and " + (names.length - 1) + " others are waiting in your meeting room";
    $("[data-room-who]").textContent = t;
    alert.hidden = !names.length;
  }

  function copyRoom(btn) {
    var done = function () {
      btn.textContent = "Copied";
      setTimeout(function () { btn.textContent = "Copy"; }, 1600);
    };
    if (navigator.clipboard) navigator.clipboard.writeText($("[data-room-url]").textContent.trim()).then(done, function () {});
  }

  // ----------------------------------------------------------- call link

  function copyLink(btn) {
    var text = "https://" + $("[data-call-url]").textContent.trim();
    var done = function () {
      btn.textContent = "Copied";
      setTimeout(function () { btn.textContent = "Copy"; }, 1600);
    };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, function () {});
  }

  // ----------------------------------------------------------- install
  // Chrome (Android and computers) offers its own install prompt; iPhone
  // needs Share → Add to Home Screen.

  var installEvt = null;
  function installState() {
    var text = $("[data-install-text]"), btn = $("[data-install-btn]");
    var standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    var ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    // On Android, the app (android/) rings like a phone call; the web app can't.
    var androidWeb = !android && /Android/.test(navigator.userAgent);
    $("[data-android-get]").hidden = !androidWeb;
    btn.hidden = !installEvt || androidWeb;
    if (android) $("[data-install-title]").textContent = "This app";
    var update = $("[data-android-update]"), latest = root.dataset.androidLatest || "";
    var mine = android && android.version ? android.version() : "";
    update.hidden = !android || !latest || !newer(latest, mine);
    // In the Android app the card only shows for an update; the version is
    // at the foot of the account.
    $("[data-install-box]").hidden = android && update.hidden;
    $("[data-install-guide-line]").hidden = !!android;
    if (android) $("[data-app-version]").textContent = " · minivoip for Android " + (mine || "0.2 or older");
    if (android && !update.hidden) {
      text.textContent = "You have minivoip for Android " + (mine || "0.2 or older") + ". Version " + latest + " is ready on Google Play.";
      update.textContent = "Update to " + latest;
    } else if (android) text.textContent = "Installed: minivoip for Android " + (mine || "0.2 or older") + (latest && mine ? ", the latest version." : ".");
    else if (androidWeb) text.textContent = "Get the minivoip Android app: it rings like a phone call, even when your phone is locked.";
    else if (standalone) text.textContent = "Installed. You're using the minivoip app.";
    else if (installEvt) text.textContent = "Install the app to open it from your home screen or dock, in its own window.";
    else if (ios) text.textContent = "In Safari, tap Share, then “Add to Home Screen”.";
    else text.textContent = "In Chrome, open the browser menu and pick “Install minivoip” (or “Add to Home screen”).";
  }
  // newer says whether version a ("0.10") is after b ("0.9"); "" is oldest.
  function newer(a, b) {
    var x = a.split("."), y = b ? b.split(".") : [];
    for (var i = 0; i < Math.max(x.length, y.length); i++) {
      var d = (+x[i] || 0) - (+y[i] || 0);
      if (d) return d > 0;
    }
    return false;
  }
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    installEvt = e;
    installState();
  });
  window.addEventListener("appinstalled", function () { installEvt = null; installState(); });
  function install() {
    if (!installEvt) return;
    installEvt.prompt();
    installEvt.userChoice.finally(function () { installEvt = null; installState(); });
  }
  installState();

  // ----------------------------------------------------------- delete, Undo

  // Delete in a message's details: it goes at once, with Undo for a few
  // seconds (the server keeps deleted messages; Undo puts it back).
  var toastT = null, undoId = null;
  function toast(text, id) {
    clearTimeout(toastT);
    undoId = id || null;
    $("[data-toast-text]").textContent = text;
    $("[data-undo]").hidden = !undoId;
    $("[data-toast]").hidden = false;
    toastT = setTimeout(function () { $("[data-toast]").hidden = true; undoId = null; }, 6000);
  }
  function postForm(url, data) {
    return fetch(url, { method: "POST", body: data }).then(function (r) {
      if (!r.ok) throw new Error("save");
      return r;
    });
  }
  function backToCalls(id, url) {
    var f = new FormData();
    f.append("back", "/app/calls");
    return postForm(url, f).then(function (r) { return r.text(); }).then(putCalls);
  }
  var delForm = $("[data-vm-delete]");
  delForm.addEventListener("submit", function (e) {
    e.preventDefault();
    var id = vmRow && vmRow.dataset.voicemail;
    if (!id) return;
    closeDetail();
    var row = $('[data-calls-box] [data-voicemail="' + id + '"]');
    if (row) row.hidden = true;
    backToCalls(id, "/voicemail/" + id + "/delete").then(function () { toast("Message deleted", id); }, function () {
      if (row) row.hidden = false;
      toast("The message couldn't be deleted. Try again.");
    });
  });
  function undo() {
    var id = undoId;
    if (!id) return;
    $("[data-toast]").hidden = true;
    undoId = null;
    backToCalls(id, "/voicemail/" + id + "/restore").then(function () { toast("Message back"); }, function () { toast("Undo failed. Try again."); });
  }

  // ----------------------------------------------------------- account

  // The business name, your name and the language, saved without leaving.
  var account = $("[data-app-account]");
  account.addEventListener("submit", function (e) {
    e.preventDefault();
    var note = $("[data-account-note]"), btn = account.querySelector('[type="submit"]');
    btn.disabled = true;
    note.textContent = "Saving…";
    fetch(account.action, { method: "POST", body: new FormData(account) }).then(function (r) {
      if (r.ok) return "";
      return r.status === 422 ? r.text() : "Saving failed. Try again.";
    }, function () { return "Saving failed. Check the connection and try again."; }).then(function (why) {
      btn.disabled = false;
      note.textContent = why ? why.trim() : "Saved.";
      if (why) return;
      var name = account.elements.business.value.trim();
      root.dataset.business = name;
      root.querySelectorAll("[data-business-name]").forEach(function (b) { b.textContent = name; });
    });
  });

  account.addEventListener("input", function () {
    $("[data-owner-hint]").textContent = account.elements.owner.value.trim() || account.elements.business.value.trim();
  });

  // A new logo: logo.js frames it in the crop window, then submits this
  // form; it goes up here and every round picture in the app changes.
  var logoForm = $("[data-app-logo]");
  logoForm.addEventListener("submit", function (e) {
    e.preventDefault();
    var err = $("[data-logo-error]"), note = $("[data-logo-note]");
    err.hidden = true;
    note.textContent = "Saving your logo…";
    fetch(logoForm.action, { method: "POST", body: new FormData(logoForm) }).then(function (r) {
      var json = /json/.test(r.headers.get("Content-Type") || "");
      if (r.ok && json) return r.json();
      return (r.status === 422 ? r.text() : Promise.resolve("That picture couldn't be saved. Try another one.")).then(function (t) { throw new Error(t); });
    }).then(function (j) {
      root.dataset.meLogo = j.logo;
      root.querySelectorAll(".ap-avatar, .ap-face-badge").forEach(function (b) {
        b.classList.add("has-logo");
        b.textContent = "";
        var img = document.createElement("img");
        img.src = j.logo;
        img.alt = "";
        b.append(img);
      });
      note.textContent = "Saved. Callers see your new logo.";
    }, function (x) {
      note.textContent = "Tap the picture to change it. Callers see it when they call.";
      err.textContent = x.message && x.message !== "Failed to fetch" ? x.message.trim() : "Saving failed. Check the connection and try again.";
      err.hidden = false;
    }).finally(function () { logoForm.querySelector("[data-logo-input]").value = ""; });
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && root.classList.contains("has-detail")) closeDetail();
  });

  // Answering here: clear the ringing notifications.
  function clearNotifications() {
    if (android) android.clearRing();
    if (reg && reg.getNotifications) reg.getNotifications().then(function (l) { l.forEach(function (n) { n.close(); }); });
  }

  newCount();
  filter();
  connectWs();
})();
