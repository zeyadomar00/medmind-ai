/* MedMind AI — website live-chat widget (no dependencies, no cookies, no tracking).
 * Embed on the clinic's own website (its origin must be listed in MEDMIND_WEBCHAT_ORIGINS):
 *   <script src="https://app.<clinic-domain>/api/v1/webchat/widget.js" data-lang="ar" defer></script>
 * Optional attributes: data-lang="ar|en", data-color="#0d9488", data-title="…".
 * Messages go to the clinic's Unified Inbox. Visitors only see their own messages and replies staff sent.
 */
(function () {
  "use strict";
  var script = document.currentScript;
  if (!script || window.__medmindChat) return;
  window.__medmindChat = true;

  var base = new URL(script.src).origin + "/api/v1/webchat/";
  var lang = script.getAttribute("data-lang") === "en" ? "en" : "ar";
  var color = /^#[0-9a-fA-F]{3,8}$/.test(script.getAttribute("data-color") || "") ? script.getAttribute("data-color") : "#0d9488";
  var T = {
    ar: { title: "تواصل معنا", hint: "اكتب رسالتك وفريق العيادة هيرد عليك هنا.", name: "اسمك (اختياري)", ph: "اكتب رسالتك…", send: "إرسال", err: "حصلت مشكلة، حاول تاني.", open: "محادثة مع العيادة", close: "إغلاق" },
    en: { title: "Chat with us", hint: "Send a message and the clinic team will reply here.", name: "Your name (optional)", ph: "Type a message…", send: "Send", err: "Something went wrong. Please try again.", open: "Chat with the clinic", close: "Close" },
  }[lang];
  var title = script.getAttribute("data-title") || T.title;
  var KEY = "medmind.chat." + base;
  var token = null;
  try { token = window.localStorage.getItem(KEY); } catch (e) { token = null; }
  var timer = null;

  function el(tag, css, text) {
    var n = document.createElement(tag);
    if (css) n.style.cssText = css;
    if (text != null) n.textContent = text; // text only: never HTML
    return n;
  }
  function api(path, body) {
    var opts = body ? { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: JSON.stringify(body) } : {};
    return fetch(base + path, opts).then(function (r) {
      return r.json().then(function (j) { if (!r.ok) { var e = new Error(j.code || "error"); e.status = r.status; throw e; } return j; });
    });
  }

  var side = lang === "ar" ? "left" : "right";
  var root = el("div", "position:fixed;bottom:20px;" + side + ":20px;z-index:2147483000;font-family:system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif;");
  root.setAttribute("dir", lang === "ar" ? "rtl" : "ltr");
  var btn = el("button", "width:56px;height:56px;border-radius:50%;border:0;cursor:pointer;color:#fff;font-size:24px;box-shadow:0 4px 14px rgba(0,0,0,.25);background:" + color, "💬");
  btn.type = "button";
  btn.setAttribute("aria-label", T.open);
  var panel = el("div", "display:none;flex-direction:column;width:320px;max-width:calc(100vw - 40px);height:440px;max-height:calc(100vh - 100px);background:#fff;color:#111;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.25);overflow:hidden;margin-bottom:10px;");
  var head = el("div", "display:flex;align-items:center;justify-content:space-between;padding:12px 14px;color:#fff;font-weight:600;background:" + color, null);
  head.appendChild(el("span", "", title));
  var x = el("button", "background:none;border:0;color:#fff;font-size:20px;cursor:pointer;line-height:1", "×");
  x.type = "button";
  x.setAttribute("aria-label", T.close);
  head.appendChild(x);
  var list = el("div", "flex:1;overflow-y:auto;padding:12px;background:#f6f7f8;font-size:14px;");
  list.setAttribute("aria-live", "polite");
  var hint = el("p", "margin:0 0 8px;color:#555;font-size:13px", T.hint);
  var form = el("form", "display:flex;flex-direction:column;gap:6px;padding:10px;border-top:1px solid #e5e7eb;");
  var nameIn = el("input", "padding:8px;border:1px solid #d1d5db;border-radius:8px;font-size:14px");
  nameIn.placeholder = T.name;
  nameIn.maxLength = 120;
  var row = el("div", "display:flex;gap:6px");
  var textIn = el("input", "flex:1;padding:8px;border:1px solid #d1d5db;border-radius:8px;font-size:14px");
  textIn.placeholder = T.ph;
  textIn.maxLength = 2000;
  textIn.required = true;
  var send = el("button", "padding:8px 12px;border:0;border-radius:8px;color:#fff;cursor:pointer;background:" + color, T.send);
  send.type = "submit";
  row.appendChild(textIn);
  row.appendChild(send);
  if (!token) form.appendChild(nameIn);
  form.appendChild(row);
  panel.appendChild(head);
  panel.appendChild(list);
  panel.appendChild(form);
  root.appendChild(panel);
  root.appendChild(btn);

  function render(messages) {
    list.textContent = "";
    list.appendChild(hint);
    messages.forEach(function (m) {
      var mine = m.from === "me";
      var bubble = el("div", "max-width:80%;margin:6px 0;padding:8px 10px;border-radius:12px;white-space:pre-wrap;word-wrap:break-word;" +
        (mine ? "margin-inline-start:auto;color:#fff;background:" + color : "margin-inline-end:auto;background:#fff;border:1px solid #e5e7eb"), m.text);
      list.appendChild(bubble);
    });
    list.scrollTop = list.scrollHeight;
  }
  function load() {
    if (!token) { render([]); return Promise.resolve(); }
    return api("messages/?token=" + encodeURIComponent(token)).then(function (j) { render(j.messages || []); }).catch(function (e) {
      if (e.status === 403 || e.status === 404) { token = null; try { window.localStorage.removeItem(KEY); } catch (_) { /* private mode */ } render([]); }
    });
  }
  function toggle(open) {
    panel.style.display = open ? "flex" : "none";
    btn.style.display = open ? "none" : "inline-block";
    if (timer) { clearInterval(timer); timer = null; }
    if (open) { load(); timer = setInterval(load, 5000); textIn.focus(); }
  }
  btn.addEventListener("click", function () { toggle(true); });
  x.addEventListener("click", function () { toggle(false); });
  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var text = textIn.value.trim();
    if (!text) return;
    send.disabled = true;
    var ready = token ? Promise.resolve() : api("start/", { name: nameIn.value.trim(), lang: lang }).then(function (j) {
      token = j.token;
      try { window.localStorage.setItem(KEY, token); } catch (e) { /* private mode: chat lasts this page only */ }
      if (nameIn.parentNode) nameIn.parentNode.removeChild(nameIn);
    });
    ready.then(function () { return api("messages/", { token: token, text: text }); })
      .then(function () { textIn.value = ""; return load(); })
      .catch(function () { list.appendChild(el("p", "color:#b91c1c;font-size:13px", T.err)); })
      .then(function () { send.disabled = false; });
  });
  (document.body || document.documentElement).appendChild(root);
})();
