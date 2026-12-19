// ==UserScript==
// @name           CMI-essentials.uc.js
// @description    Restores the Add to Essentials quick button in #tabContextMenu for Zen 1.27b+
// @author         Starry-AXQG
// @version        v1.0
// @include        main
// @grant          none
// ==/UserScript==

// Zen 1.27b moved #context_zen-add-essential into #moveTabOptionsMenu ("Move Tab").
// When Better Context Menu is enabled and Zen's node is no longer a direct child of
// #tabContextMenu, insert a synced proxy menuitem wired to cmd_contextZenAddToEssentials
// so the top action bar keeps its Reload | Pin | Essentials | Bookmark layout without
// moving Zen's own node (which ZenFolders.mjs re-prepends into #moveTabOptionsMenu).
(function () {
  "use strict";

  try {
    window.CMIEssentials?.unload?.();
  } catch (e) {}

  const PROXY_ID = "cmi-zen-add-essential";
  const PREF_DISABLE_BCM = "cmi-Disable-Better-Context-Menu";

  let menu = null;
  let proxy = null;
  let unloaded = false;
  let initialized = false;
  const cleanups = [];

  function isBetterContextMenuEnabled() {
    try {
      return !Services.prefs.getBoolPref(PREF_DISABLE_BCM, false);
    } catch (e) {
      return true;
    }
  }

  function removeProxy() {
    if (proxy) {
      try {
        proxy.remove();
      } catch (e) {}
      proxy = null;
    }
  }

  function ensureProxy() {
    if (!menu) return null;
    const existing = document.getElementById(PROXY_ID);
    if (existing && existing.parentElement === menu) {
      proxy = existing;
      return proxy;
    }
    const el = document.createXULElement("menuitem");
    el.id = PROXY_ID;
    el.setAttribute("command", "cmd_contextZenAddToEssentials");
    el.setAttribute("data-l10n-id", "tab-context-zen-move-to-essentials");
    el.hidden = true;

    const anchor =
      menu.querySelector(":scope > #context_zen-remove-essential") ||
      menu.querySelector(":scope > #context_pinTab") ||
      menu.querySelector(":scope > #context_bookmarkTab");
    if (anchor) {
      anchor.before(el);
    } else {
      menu.prepend(el);
    }
    proxy = el;
    return el;
  }

  function sync() {
    if (unloaded || !menu) return;
    const orig = document.getElementById("context_zen-add-essential");
    const cmd = document.getElementById("cmd_contextZenAddToEssentials");

    // Older Zen versions keep #context_zen-add-essential directly in #tabContextMenu.
    if (!orig || !cmd || orig.parentElement === menu || !isBetterContextMenuEnabled()) {
      removeProxy();
      return;
    }

    const el = ensureProxy();
    if (!el) return;

    const contextTab = window.TabContextMenu?.contextTab || null;
    const isEssential = Boolean(contextTab?.hasAttribute?.("zen-essential"));
    const shouldHide = isEssential || orig.hidden;
    el.hidden = shouldHide;
    el.toggleAttribute("disabled", cmd.hasAttribute("disabled"));
  }

  function onPopupShowing(event) {
    if (unloaded || event.target !== menu) return;
    sync();
    // Re-sync in a microtask in case Zen's own popupshowing listener runs after ours.
    queueMicrotask(sync);
  }

  function init() {
    if (unloaded || initialized) return;
    menu = document.getElementById("tabContextMenu");
    if (!menu) return;
    initialized = true;

    menu.addEventListener("popupshowing", onPopupShowing);
    cleanups.push(() => {
      try {
        menu?.removeEventListener("popupshowing", onPopupShowing);
      } catch (e) {}
    });
  }

  function unload() {
    if (unloaded) return;
    unloaded = true;
    while (cleanups.length) {
      try {
        cleanups.pop()();
      } catch (e) {}
    }
    removeProxy();
    if (window.CMIEssentials === api) {
      try {
        delete window.CMIEssentials;
      } catch (e) {}
    }
  }

  const api = { unload, sync };
  window.CMIEssentials = api;

  if (document.getElementById("tabContextMenu") || document.readyState === "complete") {
    init();
  } else {
    const onReady = () => {
      if (document.getElementById("tabContextMenu") || document.readyState === "complete") {
        window.removeEventListener("DOMContentLoaded", onReady);
        window.removeEventListener("load", onReady);
        init();
      }
    };
    window.addEventListener("DOMContentLoaded", onReady);
    window.addEventListener("load", onReady);
    cleanups.push(() => {
      try {
        window.removeEventListener("DOMContentLoaded", onReady);
        window.removeEventListener("load", onReady);
      } catch (e) {}
    });
  }

  try {
    window.addUnloadListener?.(unload);
  } catch (e) {}
  window.addEventListener("unload", unload, { once: true });
})();
