// ==UserScript==
// @name           CMI-fold_menu.uc.js
// @description    An affiliated module of CMI, used for folding the context menu
// @author         Starry-AXQG
// @version        v2.1
// @include        main
// @grant          none
// ==/UserScript==

// 🧩 contentAreaContextMenu
(function () {
  "use strict";

  const TARGET_MENU_ID = "contentAreaContextMenu";
  let MOVE_IDS = [];
  const MORE_MENU_ID = "cmi-show-more-menu";
  const MORE_POPUP_ID = "cmi-show-more-menupopup";

  const PREF_NAME = "cmi-fold-item-IDs";
  const PREF_ENABLE_NAME = "cmi-fold_menu_item-enable";
  const PREF_LABEL_NAME = "cmi-fold-menu-label";
  const CSS_VAR_IDS = "--cmi-fold-item-ids";
  const CSS_VAR_LABEL = "--cmi-fold-menu-label";

  const originalPositions = new Map();
  const cloneSuffix = "-sine-clone";
  let targetMenupopup = null;
  let skipMoveThisOpen = false;
  let restoredForThisOpen = false;
  let CURRENT_MENU_LABEL = null;

  function createXUL(tag) { return (document.createXULElement ? document.createXULElement(tag) : document.createElement(tag)); }
  function log(...args) { try { console.debug("[more-menu]", ...args); } catch (e) {} }

  function isFeatureEnabled() {
    try { if (typeof Components !== 'undefined' && Components.utils) { try { Components.utils.import && Components.utils.import('resource://gre/modules/Services.jsm'); } catch (e) {} } } catch (e) {}
    try { if (typeof Services !== 'undefined' && Services.prefs) { try { return !!Services.prefs.getBoolPref(PREF_ENABLE_NAME, false); } catch (e) { return false; } } } catch (e) {}
    return false;
  }

  function normalizeIdString(s) {
    if (!s) return "";
    s = String(s);
    s = s.replace(/^\s*['\"]|['\"]\s*$/g, "");
    s = s.replace(/[\u200B-\u200D\uFEFF\u00A0\t\n\r\f]/g, "");
    return s.trim();
  }
  const ID_VALID_RE = /^[A-Za-z0-9_.:\-]+$/;
  function isValidIdCandidate(s) { if (!s) return false; s = normalizeIdString(s); if (s.length < 2) return false; return ID_VALID_RE.test(s); }

  function extractIdFromElement(el) {
    if (!el) return null;
    try {
      if (el.id) { const id0 = normalizeIdString(el.id); if (isValidIdCandidate(id0)) return id0; }
      const attrsToTry = ['anonid', 'command', 'data-id', 'data-item-id', 'data-command'];
      for (const a of attrsToTry) {
        const v = el.getAttribute && el.getAttribute(a);
        if (v) { const vv = normalizeIdString(v); if (isValidIdCandidate(vv)) return vv; }
      }
      let p = el.parentNode;
      while (p) {
        if (p.id) { const pid = normalizeIdString(p.id); if (isValidIdCandidate(pid)) return pid; }
        p = p.parentNode;
      }
      const labelish = el.getAttribute && (el.getAttribute('anonid') || el.getAttribute('label') || el.getAttribute('value'));
      if (labelish) { const lab = normalizeIdString(labelish); if (isValidIdCandidate(lab)) return lab; }
    } catch (e) { console.warn('[more-menu] extractIdFromElement error', e); }
    return null;
  }

  function parsePrefStringToArray(raw) {
    if (!raw) return [];
    raw = normalizeIdString(raw);
    if (!raw) return [];
    const parts = raw.split(/[,\s]+/).map(s => normalizeIdString(s)).filter(Boolean);
    const cleaned = parts.map(s => s.replace(/^#/, '')).filter(Boolean);
    const seen = new Set();
    const out = [];
    for (const p of cleaned) { if (!seen.has(p)) { seen.add(p); out.push(p); } }
    return out;
  }
  function arrayToPrefString(arr) { if (!Array.isArray(arr)) return ''; return arr.map(s => normalizeIdString(s).replace(/^#/, '')).filter(Boolean).join(', '); }

  function readPrefArray() {
    try { if (typeof Services !== 'undefined' && Services.prefs) { try { const raw = Services.prefs.getCharPref(PREF_NAME); return parsePrefStringToArray(raw); } catch (e) { return []; } } } catch (e) {}
    return [];
  }
  function writePrefArray(arr) {
    try { if (typeof Services !== 'undefined' && Services.prefs) { const v = arrayToPrefString(arr); Services.prefs.setCharPref(PREF_NAME, v); log('wrote pref', PREF_NAME, v); return true; } } catch (e) { console.error('[more-menu] writePrefArray failed', e); }
    return false;
  }

  // Toggle-aware append: if id exists, remove it; otherwise add it.
  function appendIdToPrefAndMemory(id) {
    try {
      const clean = normalizeIdString(id).replace(/^#/, '');
      if (!isValidIdCandidate(clean)) { console.warn('[more-menu] rejected invalid id candidate:', id, '->', clean); return false; }

      let arr = readPrefArray();
      if (!arr.length && Array.isArray(MOVE_IDS) && MOVE_IDS.length) arr = MOVE_IDS.slice();

      const existingIndex = arr.indexOf(clean);
      if (existingIndex !== -1) {
        // remove (toggle off)
        arr.splice(existingIndex, 1);
        const ok = writePrefArray(arr);
        if (ok) {
          const memIdx = MOVE_IDS.indexOf(clean);
          if (memIdx !== -1) MOVE_IDS.splice(memIdx, 1);
          try {
            restoreItemById(clean);
            const more = document.getElementById(MORE_MENU_ID);
            if (more && more.parentNode) {
              const popup = more.querySelector('menupopup');
              if (popup) {
                const children = Array.from(popup.children).filter(n => n && n.id && !n.id.endsWith(cloneSuffix));
                if (children.length === 0) { try { more.style.display = 'none'; } catch (e) {} }
              }
            }
          } catch (e) { console.warn('[more-menu] restore after removal failed', e); }
          console.info('[more-menu] removed id from pref:', clean, 'new value:', arrayToPrefString(arr));
          return true;
        } else { console.error('[more-menu] failed to write pref while removing', clean); return false; }
      }

      // add (toggle on)
      if (arr.includes(clean)) { log('[more-menu] id already present (after re-check):', clean); return true; }
      arr.push(clean);
      const ok = writePrefArray(arr);
      if (ok) {
        if (!MOVE_IDS.includes(clean)) MOVE_IDS.push(clean);
        console.info('[more-menu] added id to pref:', clean, 'new value:', arrayToPrefString(arr));
        return true;
      }
    } catch (e) { console.error('[more-menu] appendIdToPrefAndMemory error', e); }
    return false;
  }

  const DEFAULT_LABELS = {
    'zh-CN': '显示更多选项',
    'zh-TW': '顯示更多選項',
    'ja': 'その他のオプションを表示',
    'es': 'Mostrar más opciones',
    'de': 'Weitere Optionen',
    'fr': 'Afficher plus d’options',
    'en': 'Show More Options'
  };

  function loadMenuLabelFromCSS() {
    try { const cs = getComputedStyle(document.documentElement); if (!cs) return null; let raw = cs.getPropertyValue(CSS_VAR_LABEL); if (!raw) return null; raw = raw.trim(); if (!raw) return null; if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'" ) && raw.endsWith("'" ))) raw = raw.slice(1, -1).trim(); return raw || null; } catch (e) { console.warn('[more-menu] loadMenuLabelFromCSS failed', e); return null; }
  }

  function loadMenuLabelFromPref() {
    try { if (typeof Components !== 'undefined' && Components.utils) { try { Components.utils.import && Components.utils.import('resource://gre/modules/Services.jsm'); } catch (e) {} } } catch (e) {}
    try { if (typeof Services !== 'undefined' && Services.prefs) { try { const raw = Services.prefs.getCharPref(PREF_LABEL_NAME, '').trim(); if (raw) return raw; } catch (e) {} } } catch (e) {}
    return null;
  }

  function defaultLabelByLocale() { try { const lang = (navigator.language || 'en').toLowerCase(); for (const k of Object.keys(DEFAULT_LABELS)) { if (lang.startsWith(k.toLowerCase())) return DEFAULT_LABELS[k]; } } catch (e) {} return DEFAULT_LABELS['en']; }
  function loadMenuLabel() { let label = loadMenuLabelFromCSS(); if (label) return label; label = loadMenuLabelFromPref(); if (label) return label; return defaultLabelByLocale(); }

  function observeLabelPrefChanges() {
    try { if (typeof Services === 'undefined') { Components.utils.import && Components.utils.import('resource://gre/modules/Services.jsm'); } } catch (e) {}
    try {
      if (typeof Services !== 'undefined' && Services.prefs && Services.prefs.addObserver) {
        const observer = { observe(subject, topic, data) { try { const newLabel = loadMenuLabelFromPref() || loadMenuLabelFromCSS() || defaultLabelByLocale(); if (newLabel && newLabel !== CURRENT_MENU_LABEL) { CURRENT_MENU_LABEL = newLabel; const more = document.getElementById(MORE_MENU_ID); if (more) { try { more.setAttribute('label', CURRENT_MENU_LABEL); } catch (e) {} } } } catch (e) { console.warn('[more-menu] pref observer error', e); } } };
        Services.prefs.addObserver(PREF_LABEL_NAME, observer, false);
        window.addEventListener('unload', () => { try { Services.prefs.removeObserver(PREF_LABEL_NAME, observer); } catch (e) {} }, { once: true });
      }
    } catch (e) { console.warn('[more-menu] could not attach pref observer for label', e); }
  }

  function parseIdList(raw) { if (!raw) return []; raw = normalizeIdString(raw); if (!raw) return []; const parts = raw.split(/[,\s]+/).map(s => s.trim()).filter(Boolean); return parts.map(s => s.replace(/^#/, '')); }
  function loadMoveIdsFromCSSVar() { try { const cs = getComputedStyle(document.documentElement); if (!cs) return; let raw = cs.getPropertyValue(CSS_VAR_IDS); if (!raw) return; const ids = parseIdList(raw); if (ids.length) { MOVE_IDS = ids; log('loaded MOVE_IDS from CSS var:', MOVE_IDS); } } catch (e) { console.warn('[more-menu] failed to read CSS var', CSS_VAR_IDS, e); } }
  function loadMoveIdsFromPref() { try { if (typeof Components !== 'undefined' && Components.utils) { try { Components.utils.import && Components.utils.import('resource://gre/modules/Services.jsm'); } catch (e) {} } } catch (e) {} try { if (typeof Services !== 'undefined' && Services.prefs) { const arr = readPrefArray(); if (arr.length) { MOVE_IDS = arr; log('loaded MOVE_IDS from pref:', MOVE_IDS); } } } catch (e) { console.warn('[more-menu] failed to read pref', PREF_NAME, e); } }

  function recordOriginal(el) { if (!el || !el.id) return; if (originalPositions.has(el.id)) return; try { originalPositions.set(el.id, { parent: el.parentNode, nextSibling: el.nextSibling }); log('recorded original for', el.id); } catch (e) {} }

  function ensureMoreMenu(menupopup) {
    let existing = document.getElementById(MORE_MENU_ID);
    if (existing && menupopup.contains(existing)) return existing;
    if (existing && existing.parentNode && existing.parentNode !== menupopup) { try { existing.parentNode.removeChild(existing); } catch (e) {} existing = null; }
    if (existing) return existing;
    try { const menu = createXUL('menu'); menu.id = MORE_MENU_ID; menu.setAttribute('label', CURRENT_MENU_LABEL || loadMenuLabel()); menu.setAttribute('anonid', 'cmi-show-more-menu'); const popup = createXUL('menupopup'); popup.id = MORE_POPUP_ID; menu.appendChild(popup); menupopup.appendChild(menu); log('created more menu'); return menu; } catch (e) { console.error('[more-menu] create failed:', e); return null; }
  }

  function moveItemById(id, menupopup, allowClone = true) { const moreMenu = ensureMoreMenu(menupopup); if (!moreMenu) return false; const morePopup = moreMenu.querySelector('menupopup'); if (!morePopup) return false; const el = document.getElementById(id); if (!el) return false; if (morePopup.contains(el)) return true; recordOriginal(el); try { morePopup.appendChild(el); el.classList && el.classList.add('sine-moved'); log('moved', id); return true; } catch (e) { if (!allowClone) return false; try { const clone = el.cloneNode(true); if (clone.id) clone.id = clone.id + cloneSuffix; morePopup.appendChild(clone); try { el.style.display = ''; el.classList && el.classList.add('sine-hidden-original'); } catch (ex) {} log('cloned and hid original', id); return true; } catch (ex) { console.error('[more-menu] clone failed for', id, ex); return false; } } }

  function moveItems(menupopup) { const moreMenu = document.getElementById(MORE_MENU_ID) || ensureMoreMenu(menupopup); if (moreMenu) { try { moreMenu.style.display = ''; } catch (e) {} } MOVE_IDS.forEach(id => moveItemById(id, menupopup, true)); }

  function restoreItemById(id) { const info = originalPositions.get(id); if (!info) return false; let el = document.getElementById(id); try { const clone = document.getElementById(id + cloneSuffix); if (clone && clone.parentNode) { clone.parentNode.removeChild(clone); } if (!el) { return false; } if (el.parentNode === info.parent) return true; try { info.parent.insertBefore(el, info.nextSibling); try { el.style.display = ''; el.classList && el.classList.remove('sine-hidden-original'); } catch (e) {} el.classList && el.classList.remove('sine-moved'); log('restored', id); return true; } catch (e) { console.error('[more-menu] restore failed for', id, e); return false; } } catch (e) { console.error(e); return false; } }

  function restoreItems() { MOVE_IDS.forEach(id => restoreItemById(id)); if (skipMoveThisOpen) { try { const more = document.getElementById(MORE_MENU_ID); if (more && more.parentNode) { more.style.display = 'none'; } } catch (e) { console.warn(e); } } }

  function initOnce() {
    const target = document.getElementById(TARGET_MENU_ID);
    if (!target) { log('target menu not found yet (will retry on later events)'); return; }
    const menupopup = (target.nodeName && target.nodeName.toLowerCase() === 'menupopup') ? target : (target.querySelector && (target.querySelector('menupopup') || target));
    if (!menupopup) { log('no menupopup available'); return; }
    targetMenupopup = menupopup;
    try { CURRENT_MENU_LABEL = loadMenuLabel(); } catch (e) {}
    try { loadMoveIdsFromCSSVar(); } catch (e) {}
    try { loadMoveIdsFromPref(); } catch (e) {}
    setTimeout(() => { try { loadMoveIdsFromCSSVar(); } catch (e) {} }, 300);
    observeLabelPrefChanges();
    try { moveItems(menupopup); } catch (e) { console.error(e); }
    const observer = new MutationObserver(muts => {
      for (const m of muts) {
        if (m.type === 'childList' && (m.addedNodes && m.addedNodes.length)) {
          if (restoredForThisOpen) continue;
          moveItems(menupopup);
        }
      }
    });
    try { observer.observe(menupopup, { childList: true, subtree: true }); log('mutation observer attached'); } catch (e) { console.warn('[more-menu] failed to attach observer, will rely on one-shot move', e); }
    try {
      menupopup.addEventListener('popupshowing', () => { if (skipMoveThisOpen) { restoreItems(); restoredForThisOpen = true; } });
      menupopup.addEventListener('popuphidden', () => { if (restoredForThisOpen) { setTimeout(() => { try { moveItems(menupopup); } catch (e) { console.error(e); } try { const more = document.getElementById(MORE_MENU_ID); if (more && more.parentNode) { more.style.display = ''; } } catch (e) {} restoredForThisOpen = false; skipMoveThisOpen = false; }, 50); } });
    } catch (e) { console.warn('[more-menu] popup event hookup failed', e); }
    attachQuickAddHandlers(menupopup);
    log('more-menu initialized');
  }

  let lastHoveredMenuItem = null; let contextOpen = false;
  function onMenuPointerOver(e) { const t = e.target; if (!t) return; const nodeName = (t.nodeName || '').toLowerCase(); if (nodeName === 'menuitem' || nodeName === 'menu' || (t.getAttribute && t.getAttribute('role') === 'menuitem')) { lastHoveredMenuItem = t; } }
  function isMagicCombo(e) { try { return e.ctrlKey && e.shiftKey && e.key && e.key.toLowerCase() === 'a' && e.getModifierState && e.getModifierState('CapsLock'); } catch (e) { return false; } }
  function onKeyDown(e) { try { if (!contextOpen) return; if (!isMagicCombo(e)) return; e.preventDefault(); e.stopPropagation(); const el = lastHoveredMenuItem; const id = extractIdFromElement(el); if (!id) { console.warn('[more-menu] hovered item has no valid id; cannot add'); return; } const ok = appendIdToPrefAndMemory(id); if (ok) console.log('[more-menu] success: toggled', id); else console.log('[more-menu] failed to toggle', id); } catch (ex) { console.error('[more-menu] onKeyDown error', ex); } }
  function attachQuickAddHandlers(menupopup) { if (!menupopup) return; menupopup.addEventListener('pointerover', onMenuPointerOver, true); menupopup.addEventListener('pointerenter', onMenuPointerOver, true); menupopup.addEventListener('popupshowing', () => { contextOpen = true; lastHoveredMenuItem = null; }); menupopup.addEventListener('popuphidden', () => { contextOpen = false; lastHoveredMenuItem = null; }); document.addEventListener('keydown', onKeyDown, true); window.addEventListener('unload', () => { try { menupopup.removeEventListener('pointerover', onMenuPointerOver, true); } catch(e){} try { menupopup.removeEventListener('pointerenter', onMenuPointerOver, true); } catch(e){} try { document.removeEventListener('keydown', onKeyDown, true); } catch(e){} }, { once: true }); }

  if (!isFeatureEnabled()) { log('[more-menu] disabled by pref', PREF_ENABLE_NAME); return; }
  if (document.readyState === 'complete' || document.readyState === 'interactive') { setTimeout(initOnce, 200); } else { window.addEventListener('load', () => setTimeout(initOnce, 200), { once: true }); }
  try { document.addEventListener('contextmenu', function (e) { try { skipMoveThisOpen = !!e.shiftKey; if (skipMoveThisOpen && targetMenupopup) { restoreItems(); restoredForThisOpen = true; log('Shift held: restoring original menu for this open'); } } catch (err) { console.error(err); } }, true); } catch (e) { console.warn('[more-menu] failed to attach contextmenu listener', e); }
  window.addEventListener('unload', () => {}, { once: true });

})();


// 🧩 tabContextMenu 
// Enable: cmi-fold_tab_menu_item-enable
// pref: cmi-fold-tab-item-IDs
(function () {
  "use strict";

  const TARGET_MENU_ID_TAB = "tabContextMenu";
  let MOVE_IDS_TAB = [];
  const MORE_MENU_ID_TAB = "cmi-show-more-menu-tab";
  const MORE_POPUP_ID_TAB = "cmi-show-more-menupopup-tab";

  const PREF_NAME_TAB = "cmi-fold-tab-item-IDs";
  const PREF_ENABLE_NAME_TAB = "cmi-fold_tab_menu_item-enable";
  const PREF_LABEL_NAME_TAB = "cmi-fold-tab-menu-label";
  const CSS_VAR_IDS_TAB = "--cmi-fold-tab-item-ids";
  const CSS_VAR_LABEL_TAB = "--cmi-fold-tab-menu-label";

  const originalPositions_TAB = new Map();
  const cloneSuffix_TAB = "-sine-clone-tab";
  let targetMenupopup_TAB = null;
  let skipMoveThisOpen_TAB = false;
  let restoredForThisOpen_TAB = false;
  let CURRENT_MENU_LABEL_TAB = null;

  function createXUL_TAB(tag) { return (document.createXULElement ? document.createXULElement(tag) : document.createElement(tag)); }
  function log_TAB(...args) { try { console.debug("[more-menu-tab]", ...args); } catch (e) {} }

  function isFeatureEnabled_TAB() {
    try { if (typeof Components !== 'undefined' && Components.utils) { try { Components.utils.import && Components.utils.import('resource://gre/modules/Services.jsm'); } catch (e) {} } } catch (e) {}
    try { if (typeof Services !== 'undefined' && Services.prefs) { try { return !!Services.prefs.getBoolPref(PREF_ENABLE_NAME_TAB, false); } catch (e) { return false; } } } catch (e) {}
    return false;
  }

  function normalizeIdString_TAB(s) {
    if (!s) return "";
    s = String(s);
    s = s.replace(/^\s*['\"]|['\"]\s*$/g, "");
    s = s.replace(/[\u200B-\u200D\uFEFF\u00A0\t\n\r\f]/g, "");
    return s.trim();
  }
  const ID_VALID_RE_TAB = /^[A-Za-z0-9_.:\-]+$/;
  function isValidIdCandidate_TAB(s) { if (!s) return false; s = normalizeIdString_TAB(s); if (s.length < 2) return false; return ID_VALID_RE_TAB.test(s); }

  function extractIdFromElement_TAB(el) {
    if (!el) return null;
    try {
      if (el.id) { const id0 = normalizeIdString_TAB(el.id); if (isValidIdCandidate_TAB(id0)) return id0; }
      const attrsToTry = ['anonid', 'command', 'data-id', 'data-item-id', 'data-command'];
      for (const a of attrsToTry) {
        const v = el.getAttribute && el.getAttribute(a);
        if (v) { const vv = normalizeIdString_TAB(v); if (isValidIdCandidate_TAB(vv)) return vv; }
      }
      let p = el.parentNode;
      while (p) {
        if (p.id) { const pid = normalizeIdString_TAB(p.id); if (isValidIdCandidate_TAB(pid)) return pid; }
        p = p.parentNode;
      }
      const labelish = el.getAttribute && (el.getAttribute('anonid') || el.getAttribute('label') || el.getAttribute('value'));
      if (labelish) { const lab = normalizeIdString_TAB(labelish); if (isValidIdCandidate_TAB(lab)) return lab; }
    } catch (e) { console.warn('[more-menu-tab] extractIdFromElement error', e); }
    return null;
  }

  function parsePrefStringToArray_TAB(raw) {
    if (!raw) return [];
    raw = normalizeIdString_TAB(raw);
    if (!raw) return [];
    const parts = raw.split(/[,\s]+/).map(s => normalizeIdString_TAB(s)).filter(Boolean);
    const cleaned = parts.map(s => s.replace(/^#/, '')).filter(Boolean);
    const seen = new Set();
    const out = [];
    for (const p of cleaned) { if (!seen.has(p)) { seen.add(p); out.push(p); } }
    return out;
  }
  function arrayToPrefString_TAB(arr) { if (!Array.isArray(arr)) return ''; return arr.map(s => normalizeIdString_TAB(s).replace(/^#/, '')).filter(Boolean).join(', '); }

  function readPrefArray_TAB() {
    try { if (typeof Services !== 'undefined' && Services.prefs) { try { const raw = Services.prefs.getCharPref(PREF_NAME_TAB); return parsePrefStringToArray_TAB(raw); } catch (e) { return []; } } } catch (e) {}
    return [];
  }
  function writePrefArray_TAB(arr) {
    try { if (typeof Services !== 'undefined' && Services.prefs) { const v = arrayToPrefString_TAB(arr); Services.prefs.setCharPref(PREF_NAME_TAB, v); log_TAB('wrote pref', PREF_NAME_TAB, v); return true; } } catch (e) { console.error('[more-menu-tab] writePrefArray failed', e); }
    return false;
  }

  function appendIdToPrefAndMemory_TAB(id) {
    try {
      const clean = normalizeIdString_TAB(id).replace(/^#/, '');
      if (!isValidIdCandidate_TAB(clean)) { console.warn('[more-menu-tab] rejected invalid id candidate:', id, '->', clean); return false; }

      let arr = readPrefArray_TAB();
      if (!arr.length && Array.isArray(MOVE_IDS_TAB) && MOVE_IDS_TAB.length) arr = MOVE_IDS_TAB.slice();

      const existingIndex = arr.indexOf(clean);
      if (existingIndex !== -1) {
        arr.splice(existingIndex, 1);
        const ok = writePrefArray_TAB(arr);
        if (ok) {
          const memIdx = MOVE_IDS_TAB.indexOf(clean);
          if (memIdx !== -1) MOVE_IDS_TAB.splice(memIdx, 1);
          try {
            restoreItemById_TAB(clean);
            const more = document.getElementById(MORE_MENU_ID_TAB);
            if (more && more.parentNode) {
              const popup = more.querySelector('menupopup');
              if (popup) {
                const children = Array.from(popup.children).filter(n => n && n.id && !n.id.endsWith(cloneSuffix_TAB));
                if (children.length === 0) { try { more.style.display = 'none'; } catch (e) {} }
              }
            }
          } catch (e) { console.warn('[more-menu-tab] restore after removal failed', e); }
          console.info('[more-menu-tab] removed id from pref:', clean, 'new value:', arrayToPrefString_TAB(arr));
          return true;
        } else { console.error('[more-menu-tab] failed to write pref while removing', clean); return false; }
      }

      if (arr.includes(clean)) { log_TAB('[more-menu-tab] id already present (after re-check):', clean); return true; }
      arr.push(clean);
      const ok = writePrefArray_TAB(arr);
      if (ok) {
        if (!MOVE_IDS_TAB.includes(clean)) MOVE_IDS_TAB.push(clean);
        console.info('[more-menu-tab] added id to pref:', clean, 'new value:', arrayToPrefString_TAB(arr));
        return true;
      }
    } catch (e) { console.error('[more-menu-tab] appendIdToPrefAndMemory error', e); }
    return false;
  }

  const DEFAULT_LABELS_TAB = {
    'zh-CN': '显示更多选项',
    'zh-TW': '顯示更多選項',
    'ja': 'その他のオプションを表示',
    'es': 'Mostrar más opciones',
    'de': 'Weitere Optionen',
    'fr': 'Afficher plus d’options',
    'en': 'Show More Options'
  };

  function loadMenuLabelFromCSS_TAB() {
    try { const cs = getComputedStyle(document.documentElement); if (!cs) return null; let raw = cs.getPropertyValue(CSS_VAR_LABEL_TAB); if (!raw) return null; raw = raw.trim(); if (!raw) return null; if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'" ) && raw.endsWith("'" ))) raw = raw.slice(1, -1).trim(); return raw || null; } catch (e) { console.warn('[more-menu-tab] loadMenuLabelFromCSS failed', e); return null; }
  }

  function loadMenuLabelFromPref_TAB() {
    try { if (typeof Components !== 'undefined' && Components.utils) { try { Components.utils.import && Components.utils.import('resource://gre/modules/Services.jsm'); } catch (e) {} } } catch (e) {}
    try { if (typeof Services !== 'undefined' && Services.prefs) { try { const raw = Services.prefs.getCharPref(PREF_LABEL_NAME_TAB, '').trim(); if (raw) return raw; } catch (e) {} } } catch (e) {}
    return null;
  }

  function defaultLabelByLocale_TAB() { try { const lang = (navigator.language || 'en').toLowerCase(); for (const k of Object.keys(DEFAULT_LABELS_TAB)) { if (lang.startsWith(k.toLowerCase())) return DEFAULT_LABELS_TAB[k]; } } catch (e) {} return DEFAULT_LABELS_TAB['en']; }
  function loadMenuLabel_TAB() { let label = loadMenuLabelFromCSS_TAB(); if (label) return label; label = loadMenuLabelFromPref_TAB(); if (label) return label; return defaultLabelByLocale_TAB(); }

  function observeLabelPrefChanges_TAB() {
    try { if (typeof Services === 'undefined') { Components.utils.import && Components.utils.import('resource://gre/modules/Services.jsm'); } } catch (e) {}
    try {
      if (typeof Services !== 'undefined' && Services.prefs && Services.prefs.addObserver) {
        const observer = { observe(subject, topic, data) { try { const newLabel = loadMenuLabelFromPref_TAB() || loadMenuLabelFromCSS_TAB() || defaultLabelByLocale_TAB(); if (newLabel && newLabel !== CURRENT_MENU_LABEL_TAB) { CURRENT_MENU_LABEL_TAB = newLabel; const more = document.getElementById(MORE_MENU_ID_TAB); if (more) { try { more.setAttribute('label', CURRENT_MENU_LABEL_TAB); } catch (e) {} } } } catch (e) { console.warn('[more-menu-tab] pref observer error', e); } } };
        Services.prefs.addObserver(PREF_LABEL_NAME_TAB, observer, false);
        window.addEventListener('unload', () => { try { Services.prefs.removeObserver(PREF_LABEL_NAME_TAB, observer); } catch (e) {} }, { once: true });
      }
    } catch (e) { console.warn('[more-menu-tab] could not attach pref observer for label', e); }
  }

  function parseIdList_TAB(raw) { if (!raw) return []; raw = normalizeIdString_TAB(raw); if (!raw) return []; const parts = raw.split(/[,\s]+/).map(s => s.trim()).filter(Boolean); return parts.map(s => s.replace(/^#/, '')); }
  function loadMoveIdsFromCSSVar_TAB() { try { const cs = getComputedStyle(document.documentElement); if (!cs) return; let raw = cs.getPropertyValue(CSS_VAR_IDS_TAB); if (!raw) return; const ids = parseIdList_TAB(raw); if (ids.length) { MOVE_IDS_TAB = ids; log_TAB('loaded MOVE_IDS from CSS var:', MOVE_IDS_TAB); } } catch (e) { console.warn('[more-menu-tab] failed to read CSS var', CSS_VAR_IDS_TAB, e); } }
  function loadMoveIdsFromPref_TAB() { try { if (typeof Components !== 'undefined' && Components.utils) { try { Components.utils.import && Components.utils.import('resource://gre/modules/Services.jsm'); } catch (e) {} } } catch (e) {} try { if (typeof Services !== 'undefined' && Services.prefs) { const arr = readPrefArray_TAB(); if (arr.length) { MOVE_IDS_TAB = arr; log_TAB('loaded MOVE_IDS from pref:', MOVE_IDS_TAB); } } } catch (e) { console.warn('[more-menu-tab] failed to read pref', PREF_NAME_TAB, e); } }

  function recordOriginal_TAB(el) { if (!el || !el.id) return; if (originalPositions_TAB.has(el.id)) return; try { originalPositions_TAB.set(el.id, { parent: el.parentNode, nextSibling: el.nextSibling }); log_TAB('recorded original for', el.id); } catch (e) {} }

  function ensureMoreMenu_TAB(menupopup) {
    let existing = document.getElementById(MORE_MENU_ID_TAB);
    if (existing && menupopup.contains(existing)) return existing;
    if (existing && existing.parentNode && existing.parentNode !== menupopup) { try { existing.parentNode.removeChild(existing); } catch (e) {} existing = null; }
    if (existing) return existing;
    try { const menu = createXUL_TAB('menu'); menu.id = MORE_MENU_ID_TAB; menu.setAttribute('label', CURRENT_MENU_LABEL_TAB || loadMenuLabel_TAB()); menu.setAttribute('anonid', 'cmi-show-more-menu-tab'); const popup = createXUL_TAB('menupopup'); popup.id = MORE_POPUP_ID_TAB; menu.appendChild(popup); menupopup.appendChild(menu); log_TAB('created more menu (tab)'); return menu; } catch (e) { console.error('[more-menu-tab] create failed:', e); return null; }
  }

  function moveItemById_TAB(id, menupopup, allowClone = true) { const moreMenu = ensureMoreMenu_TAB(menupopup); if (!moreMenu) return false; const morePopup = moreMenu.querySelector('menupopup'); if (!morePopup) return false; const el = document.getElementById(id); if (!el) return false; if (morePopup.contains(el)) return true; recordOriginal_TAB(el); try { morePopup.appendChild(el); el.classList && el.classList.add('sine-moved'); log_TAB('moved', id); return true; } catch (e) { if (!allowClone) return false; try { const clone = el.cloneNode(true); if (clone.id) clone.id = clone.id + cloneSuffix_TAB; morePopup.appendChild(clone); try { el.style.display = ''; el.classList && el.classList.add('sine-hidden-original'); } catch (ex) {} log_TAB('cloned and hid original', id); return true; } catch (ex) { console.error('[more-menu-tab] clone failed for', id, ex); return false; } } }

  function moveItems_TAB(menupopup) { const moreMenu = document.getElementById(MORE_MENU_ID_TAB) || ensureMoreMenu_TAB(menupopup); if (moreMenu) { try { moreMenu.style.display = ''; } catch (e) {} } MOVE_IDS_TAB.forEach(id => moveItemById_TAB(id, menupopup, true)); }

  function restoreItemById_TAB(id) { const info = originalPositions_TAB.get(id); if (!info) return false; let el = document.getElementById(id); try { const clone = document.getElementById(id + cloneSuffix_TAB); if (clone && clone.parentNode) { clone.parentNode.removeChild(clone); } if (!el) { return false; } if (el.parentNode === info.parent) return true; try { info.parent.insertBefore(el, info.nextSibling); try { el.style.display = ''; el.classList && el.classList.remove('sine-hidden-original'); } catch (e) {} el.classList && el.classList.remove('sine-moved'); log_TAB('restored', id); return true; } catch (e) { console.error('[more-menu-tab] restore failed for', id, e); return false; } } catch (e) { console.error(e); return false; } }

  function restoreItems_TAB() { MOVE_IDS_TAB.forEach(id => restoreItemById_TAB(id)); if (skipMoveThisOpen_TAB) { try { const more = document.getElementById(MORE_MENU_ID_TAB); if (more && more.parentNode) { more.style.display = 'none'; } } catch (e) { console.warn(e); } } }

  function initOnce_TAB() {
    const target = document.getElementById(TARGET_MENU_ID_TAB);
    if (!target) { log_TAB('target menu not found yet (will retry on later events)'); return; }
    const menupopup = (target.nodeName && target.nodeName.toLowerCase() === 'menupopup') ? target : (target.querySelector && (target.querySelector('menupopup') || target));
    if (!menupopup) { log_TAB('no menupopup available'); return; }
    targetMenupopup_TAB = menupopup;
    try { CURRENT_MENU_LABEL_TAB = loadMenuLabel_TAB(); } catch (e) {}
    try { loadMoveIdsFromCSSVar_TAB(); } catch (e) {}
    try { loadMoveIdsFromPref_TAB(); } catch (e) {}
    setTimeout(() => { try { loadMoveIdsFromCSSVar_TAB(); } catch (e) {} }, 300);
    observeLabelPrefChanges_TAB();
    try { moveItems_TAB(menupopup); } catch (e) { console.error(e); }
    const observer = new MutationObserver(muts => { for (const m of muts) { if (m.type === 'childList' && (m.addedNodes && m.addedNodes.length)) { if (restoredForThisOpen_TAB) continue; moveItems_TAB(menupopup); } } });
    try { observer.observe(menupopup, { childList: true, subtree: true }); log_TAB('mutation observer attached'); } catch (e) { console.warn('[more-menu-tab] failed to attach observer, will rely on one-shot move', e); }
    try {
      menupopup.addEventListener('popupshowing', () => { if (skipMoveThisOpen_TAB) { restoreItems_TAB(); restoredForThisOpen_TAB = true; } });
      menupopup.addEventListener('popuphidden', () => { if (restoredForThisOpen_TAB) { setTimeout(() => { try { moveItems_TAB(menupopup); } catch (e) { console.error(e); } try { const more = document.getElementById(MORE_MENU_ID_TAB); if (more && more.parentNode) { more.style.display = ''; } } catch (e) {} restoredForThisOpen_TAB = false; skipMoveThisOpen_TAB = false; }, 50); } });
    } catch (e) { console.warn('[more-menu-tab] popup event hookup failed', e); }
    attachQuickAddHandlers_TAB(menupopup);
    log_TAB('more-menu-tab initialized');
  }

  let lastHoveredMenuItem_TAB = null; let contextOpen_TAB = false;
  function onMenuPointerOver_TAB(e) { const t = e.target; if (!t) return; const nodeName = (t.nodeName || '').toLowerCase(); if (nodeName === 'menuitem' || nodeName === 'menu' || (t.getAttribute && t.getAttribute('role') === 'menuitem')) { lastHoveredMenuItem_TAB = t; } }
  function isMagicCombo_TAB(e) { try { return e.ctrlKey && e.shiftKey && e.key && e.key.toLowerCase() === 'a' && e.getModifierState && e.getModifierState('CapsLock'); } catch (e) { return false; } }
  function onKeyDown_TAB(e) { try { if (!contextOpen_TAB) return; if (!isMagicCombo_TAB(e)) return; e.preventDefault(); e.stopPropagation(); const el = lastHoveredMenuItem_TAB; const id = extractIdFromElement_TAB(el); if (!id) { console.warn('[more-menu-tab] hovered item has no valid id; cannot add'); return; } const ok = appendIdToPrefAndMemory_TAB(id); if (ok) console.log('[more-menu-tab] success: toggled', id); else console.log('[more-menu-tab] failed to toggle', id); } catch (ex) { console.error('[more-menu-tab] onKeyDown error', ex); } }
  function attachQuickAddHandlers_TAB(menupopup) { if (!menupopup) return; menupopup.addEventListener('pointerover', onMenuPointerOver_TAB, true); menupopup.addEventListener('pointerenter', onMenuPointerOver_TAB, true); menupopup.addEventListener('popupshowing', () => { contextOpen_TAB = true; lastHoveredMenuItem_TAB = null; }); menupopup.addEventListener('popuphidden', () => { contextOpen_TAB = false; lastHoveredMenuItem_TAB = null; }); document.addEventListener('keydown', onKeyDown_TAB, true); window.addEventListener('unload', () => { try { menupopup.removeEventListener('pointerover', onMenuPointerOver_TAB, true); } catch(e){} try { menupopup.removeEventListener('pointerenter', onMenuPointerOver_TAB, true); } catch(e){} try { document.removeEventListener('keydown', onKeyDown_TAB, true); } catch(e){} }, { once: true }); }

  if (!isFeatureEnabled_TAB()) { log_TAB('[more-menu-tab] disabled by pref', PREF_ENABLE_NAME_TAB); return; }
  if (document.readyState === 'complete' || document.readyState === 'interactive') { setTimeout(initOnce_TAB, 200); } else { window.addEventListener('load', () => setTimeout(initOnce_TAB, 200), { once: true }); }
  try { document.addEventListener('contextmenu', function (e) { try { skipMoveThisOpen_TAB = !!e.shiftKey; if (skipMoveThisOpen_TAB && targetMenupopup_TAB) { restoreItems_TAB(); restoredForThisOpen_TAB = true; log_TAB('Shift held: restoring original menu for this open'); } } catch (err) { console.error(err); } }, true); } catch (e) { console.warn('[more-menu-tab] failed to attach contextmenu listener', e); }
  window.addEventListener('unload', () => {}, { once: true });

})();


// 🧩 Listen to system color scheme changes with debounce and automatic cleanup
(() => {
  // Prevent multiple managers from being registered in SPA environments
  if (window.__zenThemeManagerRegistered) return;
  window.__zenThemeManagerRegistered = true;

  const MQ = '(prefers-color-scheme: dark)';
  let mediaQuery = null;
  let timeoutId = null;

  // Internal update
  function updateThemeImmediate() {
    if (!mediaQuery) mediaQuery = window.matchMedia(MQ);
    document.documentElement.setAttribute('zen-theme', mediaQuery.matches ? 'dark' : 'light');
  }

  // Debounced update used for media query events
  function debouncedUpdate() {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      updateThemeImmediate();
    }, 150);
  }

  // Install media query listener
  function installListener() {
    if (!mediaQuery) mediaQuery = window.matchMedia(MQ);
    // avoid double-binding by checking a flag
    if (mediaQuery.__zenBound) return;

    try {
      if (typeof mediaQuery.addEventListener === 'function') {
        mediaQuery.addEventListener('change', debouncedUpdate);
      } else if (typeof mediaQuery.addListener === 'function') {
        mediaQuery.addListener(debouncedUpdate);
      }
    } catch (e) {
      // ignore
    }

    mediaQuery.__zenBound = true;
  }

  // Remove media query listener
  function removeListener() {
    if (!mediaQuery || !mediaQuery.__zenBound) return;
    try {
      if (typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', debouncedUpdate);
      } else if (typeof mediaQuery.removeListener === 'function') {
        mediaQuery.removeListener(debouncedUpdate);
      }
    } catch (e) {
      // ignore
    }
    mediaQuery.__zenBound = false;
    clearTimeout(timeoutId);
  }

  // Cleanup that removes listeners but keeps manager registered
  function cleanup() {
    removeListener();
  }

  // Visibility handler: uninstall when hidden, reinstall + immediate check when visible
  function visibilityHandler() {
    try {
      if (document.visibilityState === 'hidden') {
        removeListener();
      } else if (document.visibilityState === 'visible') {
        // reinstall listener and force immediate sync to catch missed changes
        installListener();
        updateThemeImmediate();
      }
    } catch (e) {
      // ignore
    }
  }

  // Ensure listeners for visibility and unload are present once
  window.addEventListener('beforeunload', cleanup);
  document.addEventListener('visibilitychange', visibilityHandler);

  // Expose manual controls for SPA lifecycle
  window.__installZenTheme = function () {
    installListener();
    updateThemeImmediate();
  };
  window.__cleanupZenTheme = function () {
    cleanup();
  };

  // Initial behavior: if visible -> install; if hidden -> don't install (will install on visible)
  if (document.visibilityState === 'visible') {
    installListener();
    updateThemeImmediate();
  }
})();


// 🧩 Drop link event (Support touch)
(() => {
  const nav = document.getElementById('nav-bar');
  const toolbar = document.getElementById('PersonalToolbar');
  const body = document.body || document.documentElement;
  let hideTimer = null;
  const HIDE_DELAY = 80; // ms

  // State used to keep drag lifecycle and avoid repeated work
  let isDragging = false;
  let lastOver = false;

  // Touch/focus coordination
  let lastPointerDownTime = 0;
  let lastPointerDownInside = false;
  const FOCUS_IGNORE_MS = 60; // ignore focusin right after pointerdown to avoid race

  function showBookmarks(on) {
    clearTimeout(hideTimer);
    if (on) body.classList.add('show-bookmarks');
    else hideTimer = setTimeout(() => body.classList.remove('show-bookmarks'), HIDE_DELAY);
  }

  function pointIsOverNavOrToolbar(x, y) {
    try {
      const el = document.elementFromPoint(x, y);
      if (!el) return false;
      if (nav && (nav === el || nav.contains(el))) return true;
      if (toolbar && (toolbar === el || toolbar.contains(el))) return true;
    } catch (e) {
      // ignore errors from elementFromPoint
    }
    return false;
  }

  function onEnter() { showBookmarks(true); }
  function onLeave() { showBookmarks(false); }

  if (nav) {
    nav.addEventListener('pointerenter', onEnter);
    nav.addEventListener('pointerleave', onLeave);
  }
  if (toolbar) {
    toolbar.addEventListener('pointerenter', onEnter);
    toolbar.addEventListener('pointerleave', onLeave);
  }

  // Track the drag lifecycle so we can force-hide when a drag finishes
  document.addEventListener('dragstart', () => {
    isDragging = true;
    lastOver = false; // reset
  }, true);

  function endDragHide() {
    isDragging = false;
    lastOver = false;
    showBookmarks(false);
  }

  document.addEventListener('dragend', endDragHide, true);
  window.addEventListener('drop', endDragHide, true);

  // dragover: use elementFromPoint to check whether the pointer is over nav/toolbar
  window.addEventListener('dragover', (e) => {
    const x = e.clientX || 0;
    const y = e.clientY || 0;
    const over = pointIsOverNavOrToolbar(x, y);
    if (over !== lastOver) {
      showBookmarks(over);
      lastOver = over;
    }
  });

  window.addEventListener('dragleave', (e) => {
    if (isDragging && !e.relatedTarget) {
      lastOver = false;
      showBookmarks(false);
    }
  });

  // --- Touch / tap support ---
  function eventIsFromNavOrToolbar(e) {
    // DevTools can dispatch events whose client coordinates are relative to its
    // own document. Do not feed those coordinates into this browser document's
    // elementFromPoint(); determine the originating chrome element instead.
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
    return path.some((node) =>
      node === nav || node === toolbar ||
      (node instanceof Element && ((nav && nav.contains(node)) || (toolbar && toolbar.contains(node))))
    );
  }

  function eventIsFromThisDocument(e) {
    const target = typeof e.composedPath === 'function' ? e.composedPath()[0] : e.target;
    return target === document || target?.ownerDocument === document;
  }

  function onGlobalPointerDown(e) {
    // while dragging we let drag logic own the visibility
    if (isDragging) return;
    // Ignore interactions originating from DevTools or another embedded document.
    if (!eventIsFromThisDocument(e)) return;

    const over = eventIsFromNavOrToolbar(e);

    lastPointerDownTime = Date.now();
    lastPointerDownInside = !!over;

    // If tapped inside nav/toolbar -> show; else hide immediately
    if (over) showBookmarks(true);
    else showBookmarks(false);
  }

  // Use capture so we see the event before other handlers may stopPropagation
  window.addEventListener('pointerdown', onGlobalPointerDown, true);
  window.addEventListener('touchstart', onGlobalPointerDown, true);
  // also handle click as fallback (some environments only emit click)
  window.addEventListener('click', onGlobalPointerDown, true);

  // Accessibility: respond to focus changes (keyboard navigation)
  window.addEventListener('focusin', (e) => {
    // Ignore focusin if it happened immediately after a pointerdown to avoid race
    if (Date.now() - lastPointerDownTime < FOCUS_IGNORE_MS) return;
    try {
      const target = e.target;
      if (nav && (nav === target || nav.contains(target)) || toolbar && (toolbar === target || toolbar.contains(target))) {
        showBookmarks(true);
      }
    } catch (err) {}
  });

  window.addEventListener('focusout', (e) => {
    // If focus moved outside nav/toolbar, hide
    try {
      const related = e.relatedTarget;
      if (!related || !(nav.contains(related) || toolbar.contains(related))) {
        showBookmarks(false);
      }
    } catch (err) {
      showBookmarks(false);
    }
  });

  // Extra: if user taps outside and nothing else hides it (rare), force hide on a short timer
  // This is a safety net for pages that eat pointer events.
  window.addEventListener('pointerup', (e) => {
    if (isDragging) return;
    if (!eventIsFromThisDocument(e)) return;
    // If the last pointerdown was outside, ensure hide after a microtask
    if (!lastPointerDownInside) setTimeout(() => showBookmarks(false), 10);
  }, true);

  // Cleanup: Remove the class when the page is unloaded.
  window.addEventListener('unload', () => body.classList.remove('show-bookmarks'));
})();


// 🧩 Clone #context_zen-add-essential to #tabContextMenu for Better Context Menu (Zen 1.27b+ temporary fix)
(() => {
  "use strict";

  try {
    if (typeof window.__cmiBcmEssentialCloneCleanup === "function") {
      window.__cmiBcmEssentialCloneCleanup();
    }
  } catch (e) {}

  const PREF_DISABLE_BCM = "cmi-Disable-Better-Context-Menu";
  const TAB_MENU_ID = "tabContextMenu";
  const MOVE_SUBMENU_ID = "moveTabOptionsMenu";
  const MOVE_MENU_ID = "context_moveTabOptions";
  const ITEM_ID = "context_zen-add-essential";
  const CMD_ID = "cmd_contextZenAddToEssentials";
  const CLONE_ATTR = "data-cmi-bcm-clone";

  let attrObserver = null;
  let observedSource = null;
  let observedCmd = null;
  let tabMenuPopup = null;
  let initTimer = null;

  function log(...args) {
    try {
      console.debug("[cmi-bcm-essential]", ...args);
    } catch (e) {}
  }

  function ensureServices() {
    try {
      if (
        typeof Services === "undefined" &&
        typeof Components !== "undefined" &&
        Components.utils &&
        Components.utils.import
      ) {
        Components.utils.import("resource://gre/modules/Services.jsm");
      }
    } catch (e) {}
  }

  function isBetterContextMenuEnabled() {
    ensureServices();
    try {
      if (typeof Services !== "undefined" && Services.prefs) {
        return !Services.prefs.getBoolPref(PREF_DISABLE_BCM, false);
      }
    } catch (e) {}
    return true;
  }

  function getTabContextMenu() {
    return document.getElementById(TAB_MENU_ID);
  }

  function getNativeDirectItem(tabMenu) {
    if (!tabMenu) return null;
    for (const child of tabMenu.children) {
      if (child.id === ITEM_ID && !child.hasAttribute(CLONE_ATTR)) {
        return child;
      }
    }
    return null;
  }

  function getClonedDirectItem(tabMenu) {
    if (!tabMenu) return null;
    for (const child of tabMenu.children) {
      if (child.id === ITEM_ID && child.hasAttribute(CLONE_ATTR)) {
        return child;
      }
    }
    return null;
  }

  function getMoveMenuSourceItem(tabMenu) {
    const movePopup =
      document.getElementById(MOVE_SUBMENU_ID) ||
      (tabMenu && tabMenu.querySelector(`#${MOVE_SUBMENU_ID}`));
    if (!movePopup) return null;
    for (const child of movePopup.children) {
      if (child.id === ITEM_ID && !child.hasAttribute(CLONE_ATTR)) {
        return child;
      }
    }
    return movePopup.querySelector(`#${ITEM_ID}:not([${CLONE_ATTR}])`);
  }

  function disconnectAttrObserver() {
    if (attrObserver) {
      try {
        attrObserver.disconnect();
      } catch (e) {}
      attrObserver = null;
    }
    observedSource = null;
    observedCmd = null;
  }

  function syncCloneAttributes(source, clone) {
    if (!source || !clone) return;
    try {
      clone.hidden = source.hidden;

      const cmd = document.getElementById(CMD_ID);
      const isDisabled = cmd
        ? cmd.hasAttribute("disabled")
        : source.hasAttribute("disabled");
      clone.toggleAttribute("disabled", isDisabled);

      for (const attr of ["label", "accesskey", "badge", "data-l10n-id", "command"]) {
        if (source.hasAttribute(attr)) {
          const val = source.getAttribute(attr);
          if (clone.getAttribute(attr) !== val) {
            clone.setAttribute(attr, val);
          }
        } else if (clone.hasAttribute(attr)) {
          clone.removeAttribute(attr);
        }
      }
    } catch (e) {
      console.warn("[cmi-bcm-essential] syncCloneAttributes error", e);
    }
  }

  function ensureAttrObserver(source) {
    const cmd = document.getElementById(CMD_ID);
    if (attrObserver && observedSource === source && observedCmd === cmd) {
      return;
    }
    disconnectAttrObserver();
    if (!source) return;

    attrObserver = new MutationObserver(() => {
      const tabMenu = getTabContextMenu();
      const clone = getClonedDirectItem(tabMenu);
      if (clone) {
        syncCloneAttributes(source, clone);
      }
    });

    try {
      attrObserver.observe(source, {
        attributes: true,
        attributeFilter: ["hidden", "disabled", "label", "accesskey", "badge", "data-l10n-id", "command"],
      });
      observedSource = source;
      if (cmd) {
        attrObserver.observe(cmd, {
          attributes: true,
          attributeFilter: ["disabled"],
        });
        observedCmd = cmd;
      }
    } catch (e) {
      console.warn("[cmi-bcm-essential] failed to observe source attributes", e);
    }
  }

  function removeClone() {
    disconnectAttrObserver();
    const tabMenu = getTabContextMenu();
    const clone = getClonedDirectItem(tabMenu);
    if (clone && clone.parentNode) {
      try {
        clone.parentNode.removeChild(clone);
        log("removed cloned", ITEM_ID);
      } catch (e) {}
    }
  }

  function ensureClonedEssentialItem() {
    const tabMenu = getTabContextMenu();
    if (!tabMenu) return false;

    // Precondition 1: cmi-Disable-Better-Context-Menu is false (Better Context Menu enabled)
    if (!isBetterContextMenuEnabled()) {
      removeClone();
      return false;
    }

    // Precondition 2: #tabContextMenu does not already have a native direct #context_zen-add-essential
    if (getNativeDirectItem(tabMenu)) {
      removeClone();
      return false;
    }

    const source = getMoveMenuSourceItem(tabMenu);
    if (!source) return false;

    let clone = getClonedDirectItem(tabMenu);
    if (!clone) {
      // Shallow clone lets MozMenuItem render its own internal icon/text nodes cleanly without duplicating children
      clone = source.cloneNode(false);
      clone.setAttribute(CLONE_ATTR, "true");
      clone.removeAttribute("_moz-menuactive");

      // Insert after #context_moveTabOptions so document.getElementById("context_zen-add-essential")
      // keeps resolving to Zen's original node inside #moveTabOptionsMenu (preventing ZenFolders from moving the clone)
      const moveOptionsMenu =
        tabMenu.querySelector(`:scope > #${MOVE_MENU_ID}`) ||
        document.getElementById(MOVE_MENU_ID);
      if (moveOptionsMenu && moveOptionsMenu.parentNode === tabMenu) {
        moveOptionsMenu.after(clone);
      } else {
        tabMenu.appendChild(clone);
      }
      log("cloned", ITEM_ID, "into #tabContextMenu");
    }

    syncCloneAttributes(source, clone);
    ensureAttrObserver(source);
    return true;
  }

  function onPopupShowing(e) {
    if (e.target !== tabMenuPopup) return;
    ensureClonedEssentialItem();
  }

  function init() {
    const tabMenu = getTabContextMenu();
    if (!tabMenu) return false;

    if (tabMenuPopup !== tabMenu) {
      if (tabMenuPopup) {
        try {
          tabMenuPopup.removeEventListener("popupshowing", onPopupShowing);
        } catch (e) {}
      }
      tabMenuPopup = tabMenu;
      tabMenuPopup.addEventListener("popupshowing", onPopupShowing);
    }

    ensureClonedEssentialItem();
    return true;
  }

  const prefObserver = {
    observe(subject, topic, data) {
      if (data === PREF_DISABLE_BCM) {
        ensureClonedEssentialItem();
      }
    },
  };

  ensureServices();
  try {
    if (typeof Services !== "undefined" && Services.prefs && Services.prefs.addObserver) {
      Services.prefs.addObserver(PREF_DISABLE_BCM, prefObserver, false);
    }
  } catch (e) {}

  function cleanup() {
    clearTimeout(initTimer);
    try {
      if (typeof Services !== "undefined" && Services.prefs && Services.prefs.removeObserver) {
        Services.prefs.removeObserver(PREF_DISABLE_BCM, prefObserver);
      }
    } catch (e) {}
    if (tabMenuPopup) {
      try {
        tabMenuPopup.removeEventListener("popupshowing", onPopupShowing);
      } catch (e) {}
      tabMenuPopup = null;
    }
    removeClone();
  }

  window.__cmiBcmEssentialCloneCleanup = cleanup;
  window.addEventListener("unload", cleanup, { once: true });

  if (document.readyState === "complete" || document.readyState === "interactive") {
    init();
    initTimer = setTimeout(init, 300);
  } else {
    window.addEventListener(
      "load",
      () => {
        init();
        initTimer = setTimeout(init, 300);
      },
      { once: true }
    );
  }
})();

