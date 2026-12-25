// Visitor's call window (/call/<line>), look A (DESIGN.md "Call window").
// Plays the menu in the browser (looking like a phone call: the face, the name, the call's time),
// then for a "ring" choice opens the call socket and a direct WebRTC call to
// the owner's phone app. Ported from the Python proof of concept's widget.js.
(function () {
  var root = document.querySelector("[data-call]");
  if (!root) return;
  var line = JSON.parse(document.getElementById("line").textContent);
  var $ = function (sel) { return root.querySelector(sel); };
  var $$ = function (sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); };

  var phase = "idle"; // idle, menu, ringing, connecting, talking, voicemail, recording, sending, ended
  var seq = 0;        // bumps on every new call or hang-up, so old callbacks stop
  var ws, pc, mic, callId, choice, stopRing, timerIv, countIv, ac, recorder, vmToken, stopMeter, unsent, meet, link, callIv, closeT;
  var MAX_MESSAGE_MS = 120000;
  var waveBars = $$("[data-wave] i"), liveBars = $$("[data-live] i"), recBars = $$("[data-rec-wave] i");

  // Showing a screen needs a computer (and a Premium line: Basic has no button).
  var shareBtn = $("[data-share-btn]");
  if (shareBtn && window.MinivoipMeet && MinivoipMeet.canShare) shareBtn.hidden = false;

  // "Back to the website" returns to the page that sent the visitor here.
  if (document.referrer) {
    $$("[data-back]").forEach(function (a) { a.href = document.referrer; a.hidden = false; });
  }

  // Inside the Call button's window on a website (w.js, ?card): the card
  // look, dark, sized to what it shows. Back closes the window, it becomes
  // a slim bar while ringing and talking, it takes the whole page while the
  // stage is on, and it knows when a call is on (then Esc or a click beside
  // it doesn't close it). The messages say nothing private, so any page
  // that put us in a frame may have them: w.js checks they come from us.
  var embedded = window.parent !== window, stageWas = false, busyWas = false;
  var card = embedded && /[?&]card\b/.test(location.search), small = true;
  var BUSY = ["ringing", "connecting", "talking", "voicemail", "recording", "sending"];
  function tellPage(m) {
    if (!embedded) return;
    m.minivoip = true;
    window.parent.postMessage(m, card ? "*" : location.origin);
  }
  if (card) document.documentElement.dataset.look = "card";
  if (embedded) {
    $$("[data-back]").forEach(function (a) {
      // The window has its own × in that corner, so no back arrow there.
      a.hidden = a.classList.contains("cw-icon-btn");
      if (card && !a.hidden) a.textContent = "Close";
      a.addEventListener("click", function (e) { e.preventDefault(); tellPage({ type: "close" }); });
    });
  }

  // Here or away: whether the owner can talk now (web/status.go), checked
  // again every 30 s until the caller calls.
  function presence() {
    if ((phase !== "idle" && phase !== "menu") || document.hidden) return;
    fetch("/api/status/" + encodeURIComponent(line.line), { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (p) { if (p) root.dataset.here = String(!!p.here); })
      .catch(function () {});
  }
  setInterval(presence, 30000);
  document.addEventListener("visibilitychange", presence);

  // show switches to the view for call state p. Keyboard and screen reader
  // users land on the new view's title.
  function show(p) {
    phase = p;
    root.dataset.state = p;
    var busy = BUSY.indexOf(p) !== -1;
    if (busy !== busyWas) { busyWas = busy; tellPage({ type: "busy", on: busy }); }
    if (p === "ringing") small = true;
    var view;
    $$("[data-show]").forEach(function (el) {
      el.hidden = el.dataset.show.split(" ").indexOf(p) === -1;
      if (!el.hidden) view = el;
    });
    var f = view && view.querySelector("[data-focus]");
    if (f && !view.contains(document.activeElement)) f.focus({ preventScroll: true });
    shape();
  }

  // shape tells the website's window what to look like: "card" (the menu, a
  // message, the end; the page behind is blurred), "bar" (ringing and
  // talking, the page behind usable) or "big" (a camera, a screen or the
  // whiteboard), and how tall the card's content is.
  var shapeWas = "", heightWas = 0;
  function shape() {
    if (!card) return;
    var calling = /^(ringing|connecting|talking)$/.test(phase);
    // The end is a bar too for a moment, except a message that didn't go up.
    var over = phase === "ended" && $("[data-end-kind]").dataset.endKind !== "unsent";
    var s = stageWas ? "big" : (calling && small) || over ? "bar" : "card";
    var html = document.documentElement;
    html.dataset.shape = s;
    $("[data-corner]").hidden = s !== "card";
    $('[data-action="collapse"]').hidden = !calling;
    $('[data-action="close"]').hidden = BUSY.indexOf(phase) !== -1;
    var h = Math.ceil(root.getBoundingClientRect().height);
    if (s === shapeWas && Math.abs(h - heightWas) < 2) return;
    shapeWas = s;
    heightWas = h;
    tellPage({ type: "shape", shape: s, height: h });
  }
  if (card && window.ResizeObserver) new ResizeObserver(function () { shape(); }).observe(root);
  function status(t) { $("[data-status]").textContent = t; }
  function menuStatus(t) { $("[data-menu-status]").textContent = t; }
  function clock(s) { return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }

  // ----------------------------------------------------------- the words

  // writeOut writes out what the voice says, once and still, like a caption
  // (for a phone on silent, a muted laptop, someone hard of hearing), and
  // follows the voice word by word so the choice being named lights up. The
  // words themselves never light up (Ken, 2026-12-25).
  function writeOut(el, text, onWord) {
    el.textContent = "";
    var total = 0;
    var spans = text.split(/\s+/).filter(Boolean).map(function (w) {
      var s = document.createElement("span");
      s.textContent = w + " ";
      el.appendChild(s);
      total += w.length;
      return s;
    });
    var n = 0;
    var ends = spans.map(function (s) { n += s.textContent.length - 1; return n / (total || 1); });
    return function (p) {
      var now = p >= 1 ? -1 : ends.findIndex(function (e) { return p < e; });
      if (onWord) onWord(now === -1 ? spans.length : now, spans);
    };
  }

  // While the menu says "press 1 to …", choice 1 lights up.
  function lightChoice(now, spans) {
    var key = "";
    for (var i = Math.min(now, spans.length - 1); i > 0 && now < spans.length; i--) {
      var w = spans[i].textContent.replace(/[^0-9*#]/g, "");
      if (w && /^press$/i.test(spans[i - 1].textContent.trim())) { key = w; break; }
    }
    $$(".cw-choice").forEach(function (b) { b.classList.toggle("is-now", b.dataset.key === key); });
  }

  function lightWave(p) {
    waveBars.forEach(function (b, i) { b.classList.toggle("on", i < p * waveBars.length); });
  }

  // meter moves bars with a stream's loudness. Returns a stop function.
  function meter(stream, bars) {
    try {
      var src = audio().createMediaStreamSource(stream), an = ac.createAnalyser(), raf;
      an.fftSize = 512;
      src.connect(an);
      var data = new Uint8Array(an.fftSize);
      (function tick() {
        an.getByteTimeDomainData(data);
        var sum = 0;
        for (var i = 0; i < data.length; i++) { var v = (data[i] - 128) / 128; sum += v * v; }
        var level = Math.min(1, Math.sqrt(sum / data.length) * 5), t = Date.now() / 170;
        bars.forEach(function (b, i) {
          b.style.transform = "scaleY(" + (0.3 + 0.7 * level * (0.55 + 0.45 * Math.sin(t + i * 0.9))).toFixed(3) + ")";
        });
        raf = requestAnimationFrame(tick);
      })();
      return function () {
        cancelAnimationFrame(raf);
        try { src.disconnect(); } catch (e) {}
        bars.forEach(function (b) { b.style.transform = ""; });
      };
    } catch (e) {
      return function () {};
    }
  }

  // ----------------------------------------------------------- sound

  function audio() {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === "suspended") ac.resume();
    return ac;
  }

  // say plays the owner's recording when there is one, else speaks the text
  // with the browser's voice. onp gets the progress (0 to 1) as it goes.
  // Resolves when done, or after a time limit if the browser never says it
  // finished.
  var playing = null, voiceId = 0;
  function say(text, recording, onp, lang) {
    var id = ++voiceId;
    function tick(q) { if (id === voiceId && onp) onp(Math.min(1, q)); }
    if (recording) {
      return new Promise(function (done) {
        var finished = false, iv;
        function finish() { if (!finished) { finished = true; clearInterval(iv); if (playing === a) playing = null; tick(1); done(); } }
        var a = new Audio(recording);
        playing = a;
        iv = setInterval(function () { if (a.duration) tick(a.currentTime / a.duration); }, 100);
        a.onended = finish;
        a.onerror = function () {
          if (finished) return;
          finished = true;
          clearInterval(iv);
          playing = null;
          say(text, "", onp, lang).then(done);
        };
        a.onloadedmetadata = function () {
          if (isFinite(a.duration)) setTimeout(finish, a.duration * 1000 + 1500);
        };
        setTimeout(finish, 65000);
        a.play().catch(a.onerror);
      });
    }
    return new Promise(function (done) {
      var finished = false, began = Date.now(), est = 400 + text.length * 62, at = -1, iv;
      function finish() { if (!finished) { finished = true; clearInterval(iv); tick(1); done(); } }
      setTimeout(finish, 1500 + text.length * 75);
      iv = setInterval(function () { tick(at >= 0 ? at : Math.min(0.97, (Date.now() - began) / est)); }, 100);
      if (!window.speechSynthesis) return;
      speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = lang || "en-US";
      u.onstart = function () { began = Date.now(); };
      u.onboundary = function (e) { if (typeof e.charIndex === "number") at = e.charIndex / text.length; };
      u.onend = finish;
      u.onerror = finish;
      speechSynthesis.speak(u);
    });
  }
  function hush() {
    voiceId++;
    if (window.speechSynthesis) speechSynthesis.cancel();
    if (playing) { playing.onended = null; playing.onerror = null; playing.pause(); playing = null; }
  }

  // play says parts one after the other, with one progress across them all.
  function play(s, parts, onp) {
    var total = parts.reduce(function (n, x) { return n + x.text.length; }, 0) || 1, before = 0;
    return parts.reduce(function (chain, part) {
      return chain.then(function () {
        if (s !== seq) return;
        var from = before / total, share = part.text.length / total;
        before += part.text.length;
        return say(part.text, part.audio, function (q) { onp(from + share * q); }, part.lang).then(function () {
          if (part.done && s === seq) part.done();
        });
      });
    }, Promise.resolve());
  }

  function tone(freqs, ms, level) {
    var a = audio(), t = a.currentTime, g = a.createGain();
    g.gain.value = level;
    g.connect(a.destination);
    freqs.forEach(function (f) {
      var o = a.createOscillator();
      o.frequency.value = f;
      o.connect(g);
      o.start(t);
      o.stop(t + ms / 1000);
    });
  }

  // North American ringback: 440 + 480 Hz, 2 s on, 4 s off.
  function ringback() {
    var stopped = false;
    function burst() { if (!stopped) tone([440, 480], 2000, 0.08); }
    burst();
    var iv = setInterval(burst, 6000);
    return function () { stopped = true; clearInterval(iv); };
  }

  // The call's time, from the first second, like a phone (the menu and the voicemail show it).
  function callClock() {
    var start = Date.now(), els = $$("[data-call-time]");
    function tick() {
      var t = clock(Math.floor((Date.now() - start) / 1000));
      els.forEach(function (el) { el.textContent = t; });
    }
    clearInterval(callIv);
    tick();
    callIv = setInterval(tick, 500);
  }

  function startTimer() {
    var start = Date.now(), els = $$("[data-timer]");
    function tick() {
      var t = clock(Math.floor((Date.now() - start) / 1000));
      els.forEach(function (el) { el.textContent = t; });
    }
    clearInterval(timerIv);
    tick();
    timerIv = setInterval(tick, 500);
  }

  // ----------------------------------------------------------- the menu

  function start() {
    var s = ++seq;
    audio();
    choice = null;
    $$(".cw-choice").forEach(function (b) { b.classList.remove("is-now", "is-chosen"); });
    $("[data-mic-help]").hidden = true;
    $("[data-open-link]").hidden = true;
    clearTimeout(closeT);
    callClock();
    show("menu");
    menuStatus("Choose an option");
    status("Playing " + line.business + "'s menu. You can pick a choice at any time.");
    var text = [line.greeting, line.menu].filter(Boolean).join(" ");
    var parts = line.greetingAudio ? [{ text: text, audio: line.greetingAudio }]
      : [{ text: line.greeting }, { text: line.menu }].filter(function (x) { return x.text; });
    var lit = writeOut($("[data-words]"), text, lightChoice);
    play(s, parts, function (p) { if (s === seq) { lit(p); lightWave(p); } });
  }

  function press(key) {
    if (phase !== "menu") return;
    var o = line.options.filter(function (x) { return x.key === key; })[0];
    if (!o) return;
    var s = ++seq;
    choice = o;
    tone([697, 1209], 150, 0.1);
    hush();
    $("[data-mic-help]").hidden = true;
    $$(".cw-choice").forEach(function (b) {
      b.classList.remove("is-now");
      b.classList.toggle("is-chosen", b.dataset.key === key);
    });
    menuStatus(o.label);
    if (o.action === "ring") return ring(s, o);
    if (o.action === "voicemail") return askVoicemail(s, o);
    // "link": the page opens at once, from this very press, and the call goes
    // on. A browser that blocks it gets an "Open the page" button instead.
    if (o.action === "link") {
      var a = $("[data-open-link]"), w = window.open(o.url, "_blank");
      if (w) w.opener = null;
      a.href = o.url;
      a.hidden = !!w;
    }
    // "play" and "link": say the owner's words.
    status(o.label + ". " + (o.say || ""));
    var lit = writeOut($("[data-words]"), o.say || "");
    say(o.say || "", o.sayAudio, function (p) { if (s === seq) { lit(p); lightWave(p); } }).then(function () {
      if (s !== seq) return;
      $$(".cw-choice").forEach(function (b) { b.classList.remove("is-chosen"); });
      menuStatus("Anything else?");
    });
  }

  function getMic() {
    return navigator.mediaDevices && navigator.mediaDevices.getUserMedia
      ? navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      : Promise.reject(new Error("no microphone"));
  }

  function micBlocked() {
    hush();
    menuStatus("Microphone blocked");
    $$(".cw-choice").forEach(function (b) { b.classList.remove("is-chosen"); });
    $("[data-mic-help]").hidden = false;
    status("Your browser blocked the microphone, so " + line.owner + " can't hear you.");
  }

  // ----------------------------------------------------------- the call

  function ring(s, o) {
    menuStatus("Please hold…");
    var hold = o.say || "Please hold.";
    var parts = [{ text: hold, audio: o.sayAudio }];
    var lit = writeOut($("[data-words]"), parts.map(function (x) { return x.text; }).join(" "));
    var spoken = play(s, parts, function (p) { if (s === seq) { lit(p); lightWave(p); } });
    // Asked from the key press itself: some browsers only show the microphone prompt during a tap.
    getMic().then(function (stream) {
      if (s !== seq) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      mic = stream;
      audio(); // iPhone pauses the audio context when the microphone starts
      return spoken.then(function () { if (s === seq) dial(s, o); });
    }, function () {
      if (s === seq) micBlocked();
    });
  }

  function dial(s, o) {
    $("[data-bar-choice]").textContent = o.label;
    show("ringing");
    $("[data-ring-title]").textContent = "Ringing " + line.owner + "…";
    $("[data-ring-choice]").textContent = "You chose: " + o.label;
    $("[data-ring-box]").hidden = false;
    status("Ringing " + line.owner + "…");
    stopRing = ringback();
    countdown(line.ringSeconds || 30);
    var proto = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(proto + "//" + location.host + "/ws?role=visitor&line=" + encodeURIComponent(line.line));
    ws.onopen = function () { send({ type: "call", option: o.label, told: !!line.notice }); };
    ws.onmessage = function (e) {
      var m = JSON.parse(e.data);
      if (s !== seq) return;
      if (m.type === "ringing") callId = m.id;
      else if (m.type === "accepted") connect(s, m.ice);
      else if (m.type === "answer" && pc) pc.setRemoteDescription({ type: "answer", sdp: m.sdp });
      else if (m.type === "ice" && pc && m.candidate) pc.addIceCandidate(m.candidate).catch(function () {});
      else if (m.type === "no-answer" || m.type === "voicemail") voicemail(s, m.token);
      else if (m.type === "limited") limited();
      else if (m.type === "busy") end("ended", line.owner + " is on another call", "Please try again in a few minutes.");
      else if (m.type === "hangup") end("ended", "Call ended", "Thanks for calling " + line.business + ".");
    };
    ws.onclose = function () {
      if (s === seq && (phase === "ringing" || phase === "connecting" || phase === "talking")) {
        end("ended", "The call dropped", "The connection was lost. You can call again.");
      }
    };
  }

  // countdown shows how long until the visitor can leave a message.
  function countdown(n) {
    var left = n, el = $("[data-ring-count]");
    clearInterval(countIv);
    el.textContent = clock(left);
    countIv = setInterval(function () { left = Math.max(0, left - 1); el.textContent = clock(left); }, 1000);
  }

  // "Leave a message now": stop ringing and ask for a voicemail pass on the
  // same socket.
  function leaveNow() {
    if (phase !== "ringing" || !ws || !choice) return;
    if (stopRing) { stopRing(); stopRing = null; }
    clearInterval(countIv);
    $("[data-ring-title]").textContent = "One moment…";
    send({ type: "hangup" });
    callId = null;
    send({ type: "voicemail", option: choice.label });
  }

  // A "take a voicemail" choice: get the microphone and a voicemail pass.
  function askVoicemail(s, o) {
    getMic().then(function (stream) {
      if (s !== seq) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      mic = stream;
      audio();
      var proto = location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(proto + "//" + location.host + "/ws?role=visitor&line=" + encodeURIComponent(line.line));
      ws.onopen = function () { send({ type: "voicemail", option: o.label }); };
      ws.onmessage = function (e) {
        var m = JSON.parse(e.data);
        if (s === seq && m.type === "voicemail") voicemail(s, m.token);
        else if (s === seq && m.type === "limited") limited();
      };
    }, function () {
      if (s === seq) micBlocked();
    });
  }

  // limited: this caller (or everyone) left enough messages for now; the
  // server's limits, web/limits.go.
  function limited() {
    end("ended", "Please try again later", "We can't take another message right now.");
  }

  // voicemail plays the owner's voicemail greeting, beeps, then records up to
  // two minutes.
  function voicemail(s, token) {
    var prompt = line.voicemail;
    if (stopRing) { stopRing(); stopRing = null; }
    clearInterval(countIv);
    if (ws) { ws.onclose = null; ws.close(); ws = null; }
    if (!mic || !window.MediaRecorder) return end("ended", line.owner + " can't answer right now", "Please call again later.");
    vmToken = token;
    show("voicemail");
    recState("Recording starts after the tone", clock(MAX_MESSAGE_MS / 1000));
    $("[data-rec-bar]").style.width = "0";
    recBars.forEach(function (b) { b.classList.remove("on"); });
    buttons(false);
    status(prompt);
    var lit = writeOut($("[data-vm-words]"), prompt);
    play(s, [{ text: prompt, audio: line.voicemailAudio }], function (p) { if (s === seq) lit(p); }).then(function () {
      if (s === seq) record(s);
    });
  }

  function record(s) {
    tone([1000], 400, 0.12);
    var type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"].filter(function (t) {
      return MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t);
    })[0];
    try { recorder = new MediaRecorder(mic, type ? { mimeType: type } : undefined); }
    catch (e) { return end("ended", "Couldn't record a message", "This browser can't record. Please call again from another browser."); }
    var rec = recorder, chunks = [], began = Date.now();
    rec.ondataavailable = function (e) { if (e.data.size) chunks.push(e.data); };
    rec.onstop = function () {
      if (recorder !== rec) return; // started over, or hung up
      recorder = null;
      clearInterval(timerIv);
      if (stopMeter) { stopMeter(); stopMeter = null; }
      var blob = new Blob(chunks, { type: (rec.mimeType || type || "audio/webm").split(";")[0] });
      upload(s, vmToken, blob, Date.now() - began);
    };
    rec.start(1000);
    show("recording");
    buttons(true);
    status("Recording. Say your name and phone number, then hang up to send your message.");
    recBars.forEach(function (b) { b.classList.add("on"); });
    stopMeter = meter(mic, recBars);
    clearInterval(timerIv);
    function tick() {
      var ms = Date.now() - began;
      recState("Recording", clock(Math.floor(ms / 1000)) + " of 2:00");
      $("[data-rec-bar]").style.width = Math.min(100, ms / MAX_MESSAGE_MS * 100) + "%";
      if (ms >= MAX_MESSAGE_MS && rec.state === "recording") rec.stop();
    }
    tick();
    timerIv = setInterval(tick, 500);
  }

  function recState(what, time) {
    $("[data-rec-state]").textContent = what;
    $("[data-rec-time]").textContent = time;
  }
  // While the message goes up, Hang up waits.
  function buttons(on) {
    $("[data-vm-hangup]").disabled = phase === "sending";
  }

  function upload(s, token, blob, ms) {
    show("sending");
    buttons(false);
    recState("Sending your message…", "");
    status("Sending your message…");
    var form = new FormData();
    form.append("duration_ms", String(ms));
    form.append("told", line.notice ? "1" : "0");
    form.append("audio", blob, "message" + (/mp4/.test(blob.type) ? ".m4a" : /ogg/.test(blob.type) ? ".ogg" : ".webm"));
    fetch("/api/voicemail", { method: "POST", headers: { "X-Voicemail-Pass": token }, body: form }).then(function (r) {
      if (r.status === 429) { if (s === seq) limited(); return; }
      if (!r.ok) throw new Error(r.status);
      if (s === seq) end("sent", "Message sent to " + line.owner, "Thanks for calling " + line.business + ".");
    }).catch(function () {
      if (s !== seq) return;
      unsent = { token: token, blob: blob, ms: ms };
      end("unsent", "Your message wasn't sent", "Check your connection, then try again.");
    });
  }

  function send(m) {
    if (callId && !m.id) m.id = callId;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
  }

  // iceConfig is what the server sent when the owner answered: STUN and a relay
  // login. ?relay=1 forces the relay (for testing).
  function iceConfig(ice) {
    return (ice ? Promise.resolve(ice) : fetch("/api/ice").then(function (r) { return r.json(); }).catch(function () { return { iceServers: [] }; }))
      .then(function (c) {
        if (/[?&]relay=1/.test(location.search)) c.iceTransportPolicy = "relay";
        return c;
      });
  }

  function connect(s, ice) {
    show("connecting");
    if (stopRing) { stopRing(); stopRing = null; }
    clearInterval(countIv);
    $("[data-ring-title]").textContent = "Connecting…";
    $("[data-ring-box]").hidden = true;
    status("Connecting…");
    iceConfig(ice).then(function (cfg) { if (s === seq) offer(s, cfg); });
  }

  function offer(s, cfg) {
    var remote;
    pc = new RTCPeerConnection(cfg);
    // The voice, plus cameras, screens and the whiteboard (meet.js).
    meet = MinivoipMeet.Session({ stage: $("[data-stage]"), me: { name: "Caller", initials: "" }, mic: mic, video: !!line.premium, onChange: meetChanged });
    link = meet.link("owner", pc, { name: line.owner, initials: line.ownerInitials, logo: line.logo, onAudio: function (stream) {
      var el = $("[data-remote]");
      remote = stream;
      el.srcObject = remote;
      el.play().catch(function () {});
    } });
    pc.onicecandidate = function (e) {
      if (e.candidate) send({ type: "ice", candidate: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = function () {
      if (s !== seq || !pc) return;
      if (pc.connectionState === "connected" && phase !== "talking") {
        show("talking");
        status("On the line with " + line.owner);
        startTimer();
        if (remote) stopMeter = meter(remote, liveBars);
      } else if (pc.connectionState === "failed") {
        send({ type: "hangup" });
        end("ended", "Couldn't connect the call", "Please call again. If it keeps happening, try another network.");
      }
    };
    link.offer().then(function (sdp) { send({ type: "offer", sdp: sdp }); });
  }

  // meetChanged follows the stage: it opens wide while a camera, a screen or
  // the whiteboard is on, and the buttons say what's on.
  // A picture goes edge to edge (data-fill); the whiteboard keeps its room.
  function meetChanged(m) {
    var on = m.active(), top = m.main(), fill = on && !(top && top.key === "board");
    root.dataset.stageOn = on ? "on" : "";
    if (fill !== (root.dataset.fill === "on")) { root.dataset.fill = fill ? "on" : ""; wake(); }
    if (on !== stageWas) {
      stageWas = on;
      tellPage({ type: "stage", on: on });
      if (!on) leaveFull();
      shape();
    }
    pressed("camera", !!m.cam);
    pressed("screen", !!m.scr);
    pressed("board", m.boardOpen);
  }

  // Over a picture, the buttons, names and small pictures fade out after a few
  // seconds without the mouse, like on a video; moving it, a tap or a key
  // brings them back.
  var IDLE_MS = 3000, idleT, at = "", wokeAt = 0;
  var hovers = window.matchMedia("(hover: hover)").matches;
  function wake() {
    root.classList.remove("is-idle");
    clearTimeout(idleT);
    if (root.dataset.fill === "on") idleT = setTimeout(rest, IDLE_MS);
  }
  function rest() {
    // Not under someone's mouse or keyboard.
    var held = ".cw-round-row.is-meet:focus-within :focus-visible, .mv-strip :focus-visible" + (hovers ? ", .cw-round-row.is-meet:hover, .mv-strip:hover" : "");
    if (root.querySelector(held)) return wake();
    root.classList.add("is-idle");
  }
  document.addEventListener("pointermove", function (e) {
    // Browsers also send a move when the page changes under a still mouse.
    var now = e.clientX + "," + e.clientY;
    if (now !== at) { at = now; wake(); }
  });
  document.addEventListener("pointerdown", function () {
    if (root.classList.contains("is-idle")) wokeAt = Date.now();
    wake();
  });
  document.addEventListener("keydown", wake);
  document.addEventListener("focusin", wake);
  // The tap that brings the buttons back never presses the one under it.
  root.addEventListener("click", function (e) {
    if (Date.now() - wokeAt < 500) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  // Full screen: the browser's own bars go too (not on an iPhone, which can't).
  var fullBtn = $('[data-action="full"]');
  if (fullBtn && document.fullscreenEnabled) fullBtn.hidden = false;
  function full() {
    if (document.fullscreenElement) leaveFull();
    else document.documentElement.requestFullscreen().catch(function () { meetNote("Your browser didn't allow full screen."); });
  }
  function leaveFull() {
    if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
  }
  document.addEventListener("fullscreenchange", function () { pressed("full", !!document.fullscreenElement); });

  function pressed(action, on) {
    var b = $('[data-action="' + action + '"]');
    if (b) b.setAttribute("aria-pressed", String(on));
  }
  function meetNote(t) {
    var n = $("[data-meet-note]");
    n.textContent = t || "";
    n.hidden = !t;
  }
  function camera() {
    if (!meet) return;
    meetNote("");
    meet.camera().catch(function (e) { meetNote(MinivoipMeet.cameraError(e, "Your browser blocked the camera. Allow it next to the web address, then try again.")); });
  }
  function screen() {
    if (!meet) return;
    meetNote("");
    meet.screen().catch(function (e) {
      if (e && e.name !== "NotAllowedError") meetNote("Your screen couldn't be shown. Try again.");
    });
  }

  // Mute is on the call screen and on the bar: both say the same.
  function muted(on) {
    $$('[data-action="mute"]').forEach(function (b) {
      b.setAttribute("aria-pressed", String(on));
      if (b.classList.contains("cw-round")) b.lastElementChild.textContent = on ? "Muted" : "Mute";
      else b.setAttribute("aria-label", on ? "Unmute" : "Mute");
    });
  }
  function mute() {
    var on = $('[data-action="mute"]').getAttribute("aria-pressed") !== "true";
    muted(on);
    if (meet) meet.mute(on);
    else if (mic) mic.getTracks().forEach(function (t) { t.enabled = !on; });
  }

  // Hang up, like a phone: while recording a message, it sends the message.
  function hangup() {
    if (phase === "sending") return;
    if (phase === "recording" && recorder && recorder.state === "recording") { recorder.stop(); return; }
    send({ type: "hangup" });
    end("ended", "Call ended", "Thanks for calling " + line.business + ".");
  }

  // end stops everything and shows the last screen: kind is "ended", "sent",
  // "link" (url is the page to open) or "unsent" (the message can be resent).
  function end(kind, title, text, url) {
    seq++;
    if (recorder && recorder.state === "recording") { var rec = recorder; recorder = null; rec.stop(); }
    recorder = null;
    hush();
    if (stopRing) { stopRing(); stopRing = null; }
    if (stopMeter) { stopMeter(); stopMeter = null; }
    clearInterval(timerIv);
    clearInterval(countIv);
    clearInterval(callIv);
    if (ws) { ws.onclose = null; ws.close(); ws = null; }
    if (meet) { meet.end(); meet = null; link = null; }
    meetNote("");
    if (pc) { pc.close(); pc = null; }
    if (mic) { mic.getTracks().forEach(function (t) { t.stop(); }); mic = null; }
    callId = null;
    if (kind !== "unsent") unsent = null;
    muted(false);
    $("[data-end-kind]").dataset.endKind = kind;
    $("[data-end-title]").textContent = title;
    $("[data-end-text]").textContent = text || "";
    $("[data-bar-end]").textContent = (kind === "sent" ? "✓ " : "") + title;
    $("[data-bar-end-text]").textContent = kind === "sent" ? "" : text || "";
    var a = $("[data-end-link]");
    a.hidden = !url;
    if (url) a.href = url;
    $('[data-action="retry-send"]').hidden = kind !== "unsent";
    status(title + ". " + (text || ""));
    show("ended");
    // On a website, the end shows in the bar for 2 seconds and goes, like a
    // phone's call screen; a message that didn't go up stays to be resent.
    clearTimeout(closeT);
    if (card && kind !== "unsent") {
      var at = seq;
      closeT = setTimeout(function () { if (seq === at && phase === "ended") tellPage({ type: "close" }); }, 2000);
    }
  }

  function retrySend() {
    if (!unsent) return;
    var u = unsent;
    unsent = null;
    upload(++seq, u.token, u.blob, u.ms);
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
    var b = e.target.closest("button");
    if (!b || b.disabled) return;
    if (b.dataset.key) return press(b.dataset.key);
    switch (b.dataset.action) {
      case "call": start(); break;
      case "mute": mute(); break;
      case "camera": camera(); break;
      case "screen": screen(); break;
      case "board": if (meet) meet.board(); break;
      case "full": full(); break;
      case "hangup": hangup(); break;
      case "leave-message": leaveNow(); break;
      case "retry-mic": if (choice) press(choice.key); break;
      case "retry-send": retrySend(); break;
      case "expand": small = false; shape(); break;
      case "collapse": small = true; shape(); break;
      case "close": hush(); tellPage({ type: "close" }); break;
    }
  });
  document.addEventListener("keydown", function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[0-9*#]$/.test(e.key)) press(e.key);
    // With a picture or the whiteboard up, Escape is for leaving full screen, never the call.
    // On a website, Escape before a call closes the card.
    else if (e.key === "Escape" && card && BUSY.indexOf(phase) === -1) { hush(); tellPage({ type: "close" }); }
    else if (e.key === "Escape" && !stageWas && /^(menu|ringing|connecting|talking)$/.test(phase)) hangup();
  });

  // On a website, the visitor's click on its Call button is enough: the menu
  // starts by itself. A browser that won't play sound yet (an iPhone) keeps
  // the start screen, so its Call us button starts it.
  if (card) {
    var a = audio(), went = false;
    var go = function () { if (!went && phase === "idle" && a.state === "running") { went = true; start(); } };
    a.addEventListener("statechange", go);
    go();
    if (!went) shape();
  }
})();
