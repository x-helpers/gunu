// Add-ons: what is installed, a new one from a file, and what a store has once there is one.
// Names and descriptions come from the packages: they are only ever put in as text.
(function () {
  "use strict";

  var MB = window.MB;
  var L = window.MBList;
  var el = L.el;
  var $ = function (id) { return document.getElementById(id); };
  var LARGEST = 8 * 1024 * 1024; // `package::MOST_PACKED`
  var PUZZLE = '<path d="M6.2 4.2a1.7 1.7 0 1 1 3.4 0h2.6a.8.8 0 0 1 .8.8v2.4a1.7 1.7 0 1 0 0 3.4v2.4a.8.8 0 0 1-.8.8H3.4a.8.8 0 0 1-.8-.8v-2.6a1.7 1.7 0 1 0 0-3.4V5a.8.8 0 0 1 .8-.8Z"/>';

  var state = null;
  var text = "";
  var problem = ""; // Found here, before the file reached the browser.
  var removing = null; // The id of the one that the person may remove.
  var store = null; // null: not asked, [] or "failed".
  var asked = 0;
  var said = null;
  var toastTimer = 0;

  function ask(what, data) {
    MB.send({ cmd: "addons", n: asked, ask: Object.assign({ what: what }, data) });
  }

  function open() {
    var id = decodeURIComponent(location.hash.slice(1));
    return state && state.addons.find(function (a) { return a.id === id; }) || null;
  }

  function iconOf(addon) {
    var box = el("span", "addon-icon");
    box.setAttribute("aria-hidden", "true");
    if (addon.icon) {
      var img = new Image();
      img.alt = "";
      img.src = addon.icon;
      box.appendChild(img);
    } else {
      var tpl = document.createElement("template");
      tpl.innerHTML = '<svg class="icon" viewBox="0 0 16 16">' + PUZZLE + "</svg>";
      box.appendChild(tpl.content);
    }
    return box;
  }

  function switchOf(on, label, change) {
    var box = el("input", "switch");
    box.type = "checkbox";
    box.checked = on;
    if (label) box.setAttribute("aria-label", label);
    box.addEventListener("change", function () { change(box.checked); });
    return box;
  }

  function enabledSwitch(addon) {
    return switchOf(addon.enabled, MB.t("addons.turnOn", { name: addon.name }), function (on) {
      ask("setEnabled", { id: addon.id, on: on });
    });
  }

  function list(texts) {
    var box = el("ul", "can");
    texts.forEach(function (what) { box.appendChild(el("li", "", what)); });
    return box;
  }

  function askRemove(addon) {
    removing = addon.id;
    renderQuestion();
  }

  function card(addon) {
    var box = el("article", "card addon-card" + (addon.enabled ? "" : " is-off"));
    box.dataset.id = addon.id;
    var words = el("div", "addon-text");
    var name = el("div", "addon-name");
    name.append(el("h2", "", addon.name), el("span", "", addon.version));
    name.firstChild.title = addon.name;
    words.append(name, el("p", "addon-about", addon.description));
    var actions = el("div", "addon-actions");
    actions.append(
      L.button("btn", MB.t("addons.details"), function () { location.hash = encodeURIComponent(addon.id); }),
      L.button("btn", MB.t("addons.remove"), function () { askRemove(addon); }),
      enabledSwitch(addon));
    box.append(iconOf(addon), words, actions);
    return box;
  }

  function part(title, node) {
    var box = el("div", "addon-part");
    box.append(el("h3", "", title), node);
    return box;
  }

  function details(addon) {
    var page = el("div", "addon-details");
    page.dataset.id = addon.id;
    page.appendChild(L.button("btn ghost", "‹ " + MB.t("addons.back"), function () { location.hash = ""; }));
    var box = el("div", "card" + (addon.enabled ? "" : " is-off"));
    var head = el("div", "addon-head");
    head.append(iconOf(addon), el("h2", "", addon.name), el("span", "muted", MB.t(addon.enabled ? "addons.on" : "addons.off")), enabledSwitch(addon));
    box.appendChild(head);
    if (addon.description) box.appendChild(part(MB.t("addons.about"), el("p", "", addon.description)));
    box.appendChild(part(MB.t("addons.permissions"), addon.may.length ? list(addon.may) : el("p", "", MB.t("addons.noPermissions"))));

    var pin = el("label", "addon-part");
    pin.append(el("h3", "", MB.t("addons.pin")), switchOf(addon.pinned, "", function (on) { ask("setPinned", { id: addon.id, on: on }); }));
    box.appendChild(pin);

    var facts = el("dl", "facts");
    [
      ["version", addon.version],
      ["author", addon.author],
      ["size", L.formatBytes(addon.size)],
      ["source", MB.t(addon.fromStore ? "addons.fromStore" : "addons.fromFile")],
    ].forEach(function (fact) {
      if (!fact[1]) return;
      var row = el("div");
      row.append(el("dt", "", MB.t("addons." + fact[0])), el("dd", "", fact[1]));
      facts.appendChild(row);
    });
    var part2 = el("div", "addon-part");
    part2.appendChild(facts);
    box.appendChild(part2);

    var actions = el("div", "addon-part btn-row");
    if (addon.options && addon.enabled) {
      actions.appendChild(L.button("btn", MB.t("addons.options"), MB.single(function () { ask("options", { id: addon.id }); })));
    }
    if (addon.homepage) {
      actions.appendChild(L.button("btn", MB.t("addons.homepage"), MB.single(function () { ask("homepage", { id: addon.id }); })));
    }
    actions.appendChild(L.button("btn danger", MB.t("addons.remove"), function () { askRemove(addon); }));
    box.appendChild(actions);
    page.appendChild(box);
    return page;
  }

  // ---------- Questions ----------

  function dialog(parts, yes, danger, onYes, onNo) {
    var back = el("div", "modal-backdrop");
    var box = el("div", "modal");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    var actions = el("div", "modal-actions");
    var no = L.button("btn", MB.t("addons.cancel"), onNo);
    var go = L.button("btn " + (danger ? "danger" : "primary"), yes, MB.single(onYes));
    actions.append(no, go);
    parts.forEach(function (node) { box.appendChild(node); });
    box.appendChild(actions);
    back.appendChild(box);
    back.addEventListener("keydown", function (e) {
      if (e.key === "Escape") onNo();
      if (e.key !== "Tab") return;
      e.preventDefault();
      (document.activeElement === no ? go : no).focus();
    });
    $("question").appendChild(back);
    // Enter, pressed for something else, must not give a permission.
    no.focus();
  }

  function head(addon, title) {
    var box = el("div", "ask-head");
    box.append(iconOf(addon), el("h2", "", title));
    return box;
  }

  function renderQuestion() {
    $("question").textContent = "";
    var q = state.question;
    if (q) {
      var update = q.old != null;
      var parts = [head(q, MB.t(update ? "addons.askUpdate" : "addons.askInstall", { name: q.name }))];
      if (update) {
        parts.push(el("p", "modal-desc", MB.t("addons.versionChange", { old: q.old, new: q.version })));
        if (q.older) parts.push(el("p", "modal-desc", MB.t("addons.older")));
      }
      var can = update ? q["new"] : q.may;
      if (can.length) {
        var box = el("div", "can-box");
        box.append(el("p", "", MB.t(update ? "addons.newCan" : "addons.can")), list(can));
        parts.push(box);
      } else if (!update) {
        parts.push(el("p", "modal-desc", MB.t("addons.noPermissions")));
      }
      parts.push(el("p", "modal-desc", MB.t("addons.trust")));
      var answer = function (yes) { return function () { ask("answer", { number: q.number, yes: yes }); }; };
      dialog(parts, MB.t(update ? "addons.update" : "addons.add"), false, answer(true), answer(false));
      return;
    }
    var gone = removing && state.addons.find(function (a) { return a.id === removing; });
    if (!gone) {
      removing = null;
      return;
    }
    var close = function () {
      removing = null;
      renderQuestion();
    };
    dialog([head(gone, MB.t("addons.askRemove", { name: gone.name })), el("p", "modal-desc", MB.t("addons.removeNote"))],
      MB.t("addons.remove"), true, function () {
        ask("remove", { id: gone.id });
        close();
      }, close);
  }

  // ---------- Page ----------

  function matches(addon) {
    return !text || (addon.name + " " + (addon.description || "")).toLowerCase().indexOf(text.toLowerCase()) >= 0;
  }

  function renderStore() {
    var box = $("store");
    box.textContent = "";
    box.hidden = !state.store || !!open() || store === null;
    if (box.hidden) return;
    box.appendChild(el("h2", "", MB.t("addons.store")));
    if (store === "failed" || !store.length) {
      box.appendChild(el("p", "muted", MB.t(store === "failed" ? "addons.storeFailed" : "addons.storeEmpty")));
      return;
    }
    var cards = el("div", "addon-cards");
    store.filter(matches).forEach(function (item) {
      var mine = state.addons.find(function (a) { return a.id === item.id; });
      var node = el("article", "card addon-card");
      var words = el("div", "addon-text");
      var name = el("div", "addon-name");
      name.append(el("h2", "", item.name), el("span", "", item.version));
      words.append(name, el("p", "addon-about", item.description));
      var same = mine && mine.version === item.version;
      var get = L.button("btn end", MB.t(same ? "addons.have" : mine ? "addons.update" : "addons.add"),
        MB.single(function () { ask("storeInstall", { id: item.id }); }));
      get.disabled = !!same || state.reading;
      var actions = el("div", "addon-actions");
      actions.append(el("span", "muted", item.author), get);
      node.append(iconOf({}), words, actions);
      cards.appendChild(node);
    });
    box.appendChild(cards);
  }

  function renderNotices() {
    var notice = $("notice");
    var note = state.isPrivate ? "addons.private" : state.reading ? "addons.reading" : state.restart ? "addons.restart" : "";
    notice.hidden = !note;
    notice.textContent = note ? MB.t(note) : "";

    var box = $("problem");
    var bad = problem ? { text: problem } : state.reading ? null : state.problem;
    box.hidden = !bad;
    box.textContent = "";
    if (!bad) return;
    var words = el("p", "", bad.text);
    if (bad.detail) words.appendChild(el("code", "", bad.detail));
    box.appendChild(words);
  }

  function render() {
    if (!state) return;
    var chosen = open();
    var active = document.activeElement;
    var at = active && active.closest && active.closest("[data-id]");
    var kept = at && { id: at.dataset.id, index: Array.prototype.indexOf.call(at.querySelectorAll("button, input"), active) };

    $("install").disabled = state.isPrivate || state.reading;
    $("query").disabled = !!chosen;
    renderNotices();
    var list = $("list");
    list.textContent = "";
    var shown = chosen ? [chosen] : state.addons.filter(matches);
    if (chosen) {
      list.appendChild(details(chosen));
    } else if (shown.length) {
      var cards = el("div", "addon-cards");
      shown.forEach(function (addon) { cards.appendChild(card(addon)); });
      list.appendChild(cards);
    }
    var none = $("none");
    none.hidden = state.addons.length > 0 || state.isPrivate;
    none.textContent = "";
    if (!none.hidden) {
      none.append(iconOf({}).firstChild, el("h2", "", MB.t("addons.empty")), el("p", "", MB.t("addons.emptyHint")));
    }
    $("empty").hidden = !state.addons.length || shown.length > 0;
    $("empty").textContent = MB.t("addons.noMatch");
    renderStore();
    renderQuestion();
    // Nothing is lost for the keyboard when the list is drawn again.
    if (kept && !$("question").firstChild) {
      var same = list.querySelector('[data-id="' + kept.id + '"]');
      var node = same && same.querySelectorAll("button, input")[kept.index];
      if (node) node.focus();
    }
  }

  function toast(message) {
    var node = $("toast");
    node.textContent = message;
    node.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { node.classList.remove("show"); }, 2400);
  }

  // ---------- Files ----------

  function read(file) {
    if (!file || !state || state.isPrivate || state.reading) return;
    problem = "";
    if (file.size > LARGEST) {
      problem = MB.t("addons.errors.tooLarge");
      return render();
    }
    var reader = new FileReader();
    reader.onload = function () {
      ask("read", { name: file.name, data: String(reader.result).replace(/^[^,]*,?/, "") });
    };
    reader.onerror = function () {
      problem = MB.t("addons.errors.notAPackage");
      render();
    };
    reader.readAsDataURL(file);
  }

  $("install").addEventListener("click", function () { $("file").click(); });
  $("file").addEventListener("change", function () {
    read(this.files[0]);
    this.value = "";
  });

  var over = 0;
  function hasFile(e) {
    return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, "Files") >= 0;
  }
  function cue(count) {
    over = Math.max(0, count);
    $("drop").hidden = !over;
  }
  document.addEventListener("dragenter", function (e) { if (hasFile(e)) cue(over + 1); });
  document.addEventListener("dragleave", function (e) { if (hasFile(e)) cue(over - 1); });
  document.addEventListener("dragover", function (e) { if (hasFile(e)) e.preventDefault(); });
  document.addEventListener("drop", function (e) {
    if (!hasFile(e)) return;
    e.preventDefault();
    cue(0);
    read(e.dataTransfer.files[0]);
  });

  // ---------- Start ----------

  window.addEventListener("hashchange", render);
  L.bindSearch($("query"), function (value) {
    text = value;
    render();
  });

  L.initPage("addons", render, function (msg) {
    if (msg.type === "store" && msg.n === asked) {
      store = msg.ok ? msg.items : "failed";
      if (state) renderStore();
    } else if (msg.type === "state") {
      state = msg;
      if (msg.reading) problem = "";
      if (msg.store && !asked) {
        asked = 1;
        ask("store");
      }
      render();
      // Once for each: the same state comes again with every change.
      var done = msg.done && msg.addons.find(function (a) { return a.id === msg.done; });
      var now = done ? done.id + " " + done.version : null;
      if (now && now !== said) toast(MB.t("addons.done", { name: done.name }));
      said = now;
    }
  });
  MB.send({ cmd: "getState" });
})();
