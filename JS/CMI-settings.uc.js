// ==UserScript==
// @name           CMI-settings.uc.js
// @description    An affiliated module of CMI, opens the HTML settings panel
// @author         Starry-AXQG
// @version        v1.1
// @include        main
// @grant          none
// ==/UserScript==

// 🧩 Opens CMI/settings/preferences.html
// The HTML panel reads README.md and writes prefs; it can export/import them.
(function () {
  "use strict";

  // If Sine reloads mod scripts in the same window, clean up the previous instance first.
  try {
    window.CMISettings?.unload?.();
  } catch (e) {}

  const MOD_ID = "context-menu-icons";

  // This file is loaded through chrome://sine/content/context-menu-icons/JS/...
  // so the panel lives in CMI/settings/preferences.html.
  let SCRIPT_URL = "";
  try {
    SCRIPT_URL = Components.stack.filename.split(" -> ").pop().replace(/[?#].*$/, "");
  } catch (e) {
    SCRIPT_URL = `chrome://sine/content/${MOD_ID}/JS/CMI-settings.uc.js`;
  }
  const SETTINGS_URL = new URL("../CMI/settings/preferences.html", SCRIPT_URL).href;

  const hookedWindows = new Set();
  const cleanups = [];
  let unloaded = false;
  let initialized = false;

  function log(...args) {
    try {
      console.debug("[cmi-settings]", ...args);
    } catch (e) {}
  }

  /* ------------------------------------------------------------------ *
   * Opening the panel
   * ------------------------------------------------------------------ */

  function isMainBrowserWindow(win) {
    try {
      return !!(
        win &&
        !win.closed &&
        win.gBrowser?.tabs &&
        typeof win.gBrowser.addTrustedTab === "function" &&
        !win.document?.documentElement?.hasAttribute("zen-little-window")
      );
    } catch (e) {
      return false;
    }
  }

  function pickBrowserWindow(preferredWin) {
    if (isMainBrowserWindow(preferredWin)) return preferredWin;
    if (isMainBrowserWindow(window)) return window;
    try {
      const recent = Services.wm.getMostRecentWindow("navigator:browser");
      if (isMainBrowserWindow(recent)) return recent;
      for (const win of Services.wm.getEnumerator("navigator:browser")) {
        if (isMainBrowserWindow(win)) return win;
      }
    } catch (e) {}
    if (window && !window.closed && typeof window.gBrowser?.addTrustedTab === "function") {
      return window;
    }
    return null;
  }

  function openSettings(preferredWin) {
    try {
      const targetWin = pickBrowserWindow(preferredWin);
      if (!targetWin) return;

      const base = SETTINGS_URL.split("#")[0];
      const tabs = Array.from(targetWin.gBrowser.tabs || []);
      const existing = tabs.find(
        (tab) => tab.linkedBrowser?.currentURI?.spec?.split("#")[0] === base
      );
      if (existing) {
        targetWin.gBrowser.selectedTab = existing;
      } else {
        targetWin.gBrowser.selectedTab = targetWin.gBrowser.addTrustedTab(SETTINGS_URL);
      }
      try {
        targetWin.focus();
      } catch (e) {}
    } catch (err) {
      console.error("[cmi-settings] failed to open panel", err);
    }
  }

  /* ------------------------------------------------------------------ *
   * Hijack the Sine config button so it opens the HTML panel instead of
   * the plain preferences.json dialog.
   * ------------------------------------------------------------------ */

  function onClickCapture(event) {
    if (unloaded) return;
    try {
      const button = event.target?.closest?.(".sineItemConfigureButton");
      if (!button) return;
      const card = button.closest(".sineItem");
      if (!card || card.getAttribute("mod-id") !== MOD_ID) return;
      event.preventDefault();
      event.stopImmediatePropagation();

      let ownerChromeWin = null;
      try {
        ownerChromeWin = event.view?.browsingContext?.topChromeWindow || null;
      } catch (e) {}
      openSettings(ownerChromeWin);
    } catch (err) {
      log("configure hook failed", err);
    }
  }

  function isSettingsWindow(win) {
    if (!win || win.closed) return false;
    try {
      const href = String(win.location?.href || "");
      return (
        /^about:(preferences|settings)(?:[?#]|$)/i.test(href) ||
        href.includes("/preferences/preferences.xhtml") ||
        href.includes("/zen-settings-window.xhtml")
      );
    } catch (e) {
      return false;
    }
  }

  function hookSettingsWindow(win) {
    if (unloaded || !isSettingsWindow(win) || hookedWindows.has(win)) return;
    hookedWindows.add(win);
    win.addEventListener("click", onClickCapture, true);
    win.addEventListener(
      "unload",
      () => {
        hookedWindows.delete(win);
      },
      { once: true }
    );
  }

  function hookBrowser(browser) {
    if (unloaded || !browser) return;
    try {
      hookSettingsWindow(browser.contentWindow);
    } catch (e) {}
  }

  function installWatchers() {
    // 1. Capture DOMContentLoaded & pageshow (covers initial load, reload,
    //    remoteness flip, and BFCache back/forward restoration for in-process pages).
    const onSubDocumentReady = (event) => {
      try {
        const doc = event.target;
        const win = doc?.defaultView;
        if (win && win !== window) {
          hookSettingsWindow(win);
        }
      } catch (e) {}
    };
    window.addEventListener("DOMContentLoaded", onSubDocumentReady, true);
    window.addEventListener("pageshow", onSubDocumentReady, true);
    cleanups.push(() => {
      try {
        window.removeEventListener("DOMContentLoaded", onSubDocumentReady, true);
        window.removeEventListener("pageshow", onSubDocumentReady, true);
      } catch (e) {}
    });

    // 2. TabsProgressListener without locking out subsequent state changes on the same <browser>.
    if (window.gBrowser?.addTabsProgressListener) {
      const listener = {
        onLocationChange(browser) {
          hookBrowser(browser);
        },
        onStateChange(browser, webProgress, request, stateFlags) {
          try {
            if (stateFlags & Ci.nsIWebProgressListener.STATE_STOP) {
              hookBrowser(browser);
            }
          } catch (e) {}
        },
      };
      window.gBrowser.addTabsProgressListener(listener);
      cleanups.push(() => {
        try {
          window.gBrowser.removeTabsProgressListener(listener);
        } catch (e) {}
      });

      for (const browser of window.gBrowser.browsers || []) {
        hookBrowser(browser);
      }
    }

    // 3. Observe newly created chrome/in-process globals (covers standalone settings windows/subdialogs).
    try {
      const observer = {
        observe(subject, topic) {
          if (unloaded || topic !== "chrome-document-global-created" || !subject) return;
          try {
            subject.addEventListener(
              "DOMContentLoaded",
              () => hookSettingsWindow(subject),
              { once: true }
            );
            subject.addEventListener(
              "load",
              () => hookSettingsWindow(subject),
              { once: true }
            );
          } catch (e) {}
        },
      };
      Services.obs.addObserver(observer, "chrome-document-global-created");
      cleanups.push(() => {
        try {
          Services.obs.removeObserver(observer, "chrome-document-global-created");
        } catch (e) {}
      });

      for (const win of Services.wm.getEnumerator(null)) {
        hookSettingsWindow(win);
      }
    } catch (err) {
      log("window observer failed", err);
    }
  }

  /* ------------------------------------------------------------------ *
   * Lifecycle
   * ------------------------------------------------------------------ */

  function unload() {
    unloaded = true;
    while (cleanups.length) {
      try {
        cleanups.pop()();
      } catch (e) {}
    }
    for (const win of hookedWindows) {
      try {
        win.removeEventListener("click", onClickCapture, true);
      } catch (e) {}
    }
    hookedWindows.clear();
    if (window.CMISettings === api) {
      try {
        delete window.CMISettings;
      } catch (e) {}
    }
  }

  const api = {
    settingsURL: SETTINGS_URL,
    openSettings: () => openSettings(window),
    unload,
  };
  window.CMISettings = api;

  function init() {
    if (unloaded || initialized) return;
    initialized = true;
    installWatchers();
    log("ready:", SETTINGS_URL);
  }

  if (window.gBrowser?.addTabsProgressListener || document.readyState === "complete") {
    init();
  } else {
    const onReady = () => {
      if (window.gBrowser?.addTabsProgressListener || document.readyState === "complete") {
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
