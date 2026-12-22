/*
 * hob.js: mark fixes, ideas and screenshots on any web page, stored by hob.py for Claude to review.
 *
 *   <script src="http://127.0.0.1:4747/hob.js" defer></script>
 *
 * Optional attributes on the script tag:
 *   data-endpoint="http://127.0.0.1:4747"   where hob.py runs (default: where this file was loaded from)
 *   data-app="My App"                       a name stored with each entry (default: the page's host)
 *   data-position="left"                    put the pencil button bottom left instead of bottom right
 *   data-bottom="80px"                      lift the button and panel above a bottom bar (any CSS length; default 18px)
 *   data-header="X-My-App: 1"               one header sent with every request, for a server that wants its own
 *   data-selbar="off"                       leave highlighted text to the page's own bar, which calls hob.highlight()
 *   data-ignore="#chat, dialog"             places where a triple-click stays the page's (selecting a paragraph)
 *   data-button="off"                       no flame button, for an app with its own way in; it calls hob.open()
 *   data-dock="side"                        where the button starts: float (default), side (a tab on the screen's edge)
 *                                           or header (inside the page's header); the panel's Button row changes it
 *   data-dock-in="#toolbar"                 the element the header button goes into (default: the first <header>)
 *
 * From the page: window.hob.open(), .screenshot(), .highlight({ text, section, note }) (the Fix/Idea box), .dock(where)
 * and .count (open items; a "hob:count" event on document carries it in detail.open whenever it changes).
 *
 * Triple-click (or triple-tap) frames a screenshot: move it, resize it by a corner, mark it up, comment, and save it
 * as Good, Not good or Fix/Idea. Highlight text for a Fix/Idea button. The pencil button opens the inbox (add an idea
 * or a fix, drafts, this app's open items) and the log (what Claude closed for this app, and the project's commits).
 *
 * The page draws its own screenshot (a copy of the page in an SVG image, cropped by a canvas), so no screen-sharing
 * prompt. What it can't copy, like an image from another site, may come out blank; if the browser refuses to draw it
 * at all, the entry keeps the text under the frame and no picture. Everything of hob's own lives in one shadow root
 * on <html>, so the app's styles don't reach it and it never shows up in its own screenshots.
 */
(() => {
  "use strict";
  if (window.__hob || window.__fixbox) return;       // __fixbox: the same widget under its old name
  window.__hob = true;

  const script = document.currentScript;
  const ENDPOINT = (script?.dataset.endpoint || (script?.src ? new URL(script.src).origin : location.origin)).replace(/\/$/, "");
  const APP = script?.dataset.app || location.host || "app";
  const LEFT = script?.dataset.position === "left";
  const BOTTOM = (script?.dataset.bottom || "18px").replace(/[;{}<>]/g, "");   // a CSS length, e.g. var(--bar, 18px)
  const BUTTON = script?.dataset.button !== "off";    // off: the page opens the inbox itself, with hob.open()
  const ABOVE = BUTTON ? "60px" : "0px";              // the panel sits above the button, or where it would be
  const HEADER = (script?.dataset.header || "").match(/^\s*([A-Za-z0-9-]+)\s*:\s*([^\r\n]*?)\s*$/);
  const EXTRA = HEADER ? { [HEADER[1]]: HEADER[2] } : {};
  const SELBAR = script?.dataset.selbar !== "off";
  const DOCKS = ["float", "side", "header"];
  const DOCK_KEY = "hob-dock";
  const DOCK_DEFAULT = DOCKS.includes(script?.dataset.dock) ? script.dataset.dock : "float";
  const DOCK_IN = (() => {                            // like IGNORE: a selector the browser can't read is dropped
    const chosen = (script?.dataset.dockIn || "").trim();
    try {
      return chosen && (document.createDocumentFragment().querySelector(chosen), chosen);
    } catch (error) {
      return "";
    }
  })();
  const IGNORE = (() => {                             // a CSS selector list; one the browser can't read is dropped
    const chosen = (script?.dataset.ignore || "").trim();
    try {
      return chosen && (document.createDocumentFragment().querySelector(chosen), chosen);
    } catch (error) {
      return "";
    }
  })();
  const DRAFTS_KEY = "hob-drafts";
  const PANEL_POS_KEY = "hob-panel-pos";              // where the panel was dragged to, per browser
  const touchFirst = () => Boolean(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  const OLD_DRAFTS_KEY = "fixbox-drafts";             // drafts kept before the rename are read once and moved
  const MIN_W = 60;
  const MIN_H = 40;
  const TAP_GAP = 450;
  const TAP_SLOP = 30;
  const MAX_PIXELS = 4e6;
  const INK = "rgba(224, 112, 88, 0.85)";
  const INK_WIDTH = 14;
  const SKIP = "script, #hob-root";

  // ----------------------------------------------------------------------------------------------- markup ---
  const host = document.createElement("div");
  host.id = "hob-root";
  host.style.cssText = "all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;";
  const root = host.attachShadow({ mode: "open" });
  // Always dark. Zinc neutrals, one red-orange accent (the marker's colour), a light button for Idea against the ember Fix.
  const CSS = `
    :host {
      color-scheme: dark;
      --bg: #09090b; --surface: #141417; --raised: #1c1c21; --hover: #26262c;
      --line: rgba(255, 255, 255, 0.07); --line-2: rgba(255, 255, 255, 0.12);
      --text: #ececef; --muted: #a1a1aa; --faint: #8b8b95;
      --ember: #e07058; --ember-hi: #ec8a74; --ember-ink: #1c0904; --ember-soft: rgba(224, 112, 88, 0.16);
      --sky: #7dd3fc; --sky-soft: rgba(56, 189, 248, 0.12);
      --green: #6ee7b7; --green-soft: rgba(52, 211, 153, 0.12);
      --red: #fca5a5;
      --violet: #a78bfa; --violet-hi: #c4b5fd; --violet-ink: #13072e; --violet-soft: rgba(139, 92, 246, 0.16);
      --shadow: 0 1px 0 rgba(255, 255, 255, 0.04) inset, 0 24px 48px -12px rgba(0, 0, 0, 0.7), 0 0 0 1px var(--line-2);
      --ease: cubic-bezier(0.2, 0.8, 0.2, 1);
    }
    * { box-sizing: border-box; font: 13px/1.5 Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      letter-spacing: -0.005em; -webkit-font-smoothing: antialiased; }
    [hidden] { display: none !important; }
    .live { pointer-events: auto; }
    svg { display: block; }
    button { cursor: pointer; border: 1px solid var(--line-2); background: var(--raised); color: var(--text); border-radius: 8px;
      padding: 6px 12px; min-height: 32px; font-weight: 500; transition: background-color 150ms, border-color 150ms, color 150ms, box-shadow 150ms; }
    button:hover { background: var(--hover); border-color: rgba(255, 255, 255, 0.18); }
    button:focus-visible, textarea:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--ember); }
    button:disabled { opacity: 0.5; cursor: default; }
    button.primary { background: #f4f4f5; border-color: #f4f4f5; color: #18181b; }
    button.primary:hover { background: #ffffff; }
    button.fix { background: var(--ember); border-color: var(--ember); color: var(--ember-ink); }
    button.fix:hover { background: var(--ember-hi); border-color: var(--ember-hi); }
    button.ghost { background: transparent; border-color: transparent; color: var(--muted); }
    button.ghost:hover { background: var(--hover); color: var(--text); }
    button[aria-pressed="true"] { background: var(--ember-soft); border-color: var(--ember); color: var(--ember-hi); }
    /* Markup: a red-orange tint with a pen while off, solid red-orange while drawing, so it stays apart from Fix/Idea. */
    button.markup { display: inline-flex; align-items: center; justify-content: center; gap: 6px; color: var(--ember-hi);
      background: rgba(224, 112, 88, 0.16); border-color: rgba(224, 112, 88, 0.55); }
    button.markup:hover { background: rgba(224, 112, 88, 0.26); border-color: var(--ember); }
    button.markup[aria-pressed="true"] { background: var(--ember); border-color: var(--ember); color: var(--ember-ink);
      box-shadow: 0 0 0 3px rgba(224, 112, 88, 0.3); }
    /* Screenshot: violet, a colour used nowhere else in Hob, so it reads apart from Idea, Fix and Markup. */
    button.snap { display: inline-flex; align-items: center; justify-content: center; gap: 8px; width: 100%; color: var(--violet-hi);
      background: var(--violet-soft); border-color: rgba(139, 92, 246, 0.55); }
    button.snap:hover { background: var(--violet); border-color: var(--violet); color: var(--violet-ink); }
    button.snap:focus-visible { box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--violet); }
    textarea { width: 100%; min-height: 4.5em; border: 1px solid var(--line-2); border-radius: 10px; padding: 10px 12px;
      resize: vertical; background: var(--bg); color: var(--text); transition: border-color 150ms; }
    textarea::placeholder { color: var(--faint); }
    /* iPhone Safari zooms the page into any text box under 16px; on a touch screen the boxes are 16px, so it doesn't
       (the owner's fix of 2026-12-20: "dont auto zoom when engaging the text box"). */
    @media (pointer: coarse) { textarea { font-size: 16px; } }
    textarea:hover { border-color: rgba(255, 255, 255, 0.18); }
    ::-webkit-scrollbar { width: 10px; height: 10px; }
    ::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.1); border-radius: 10px; border: 3px solid transparent; background-clip: padding-box; }

    .mark { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 6px; color: var(--ember-ink);
      background: linear-gradient(160deg, var(--ember-hi), var(--ember)); box-shadow: 0 0 12px rgba(224, 112, 88, 0.35); }
    .fab { position: fixed; bottom: ${BOTTOM}; ${LEFT ? "left" : "right"}: 18px; width: 48px; height: 48px; border-radius: 14px;
      display: grid; place-items: center; min-height: 0; padding: 0; color: var(--ember); border: 1px solid var(--line-2);
      background: linear-gradient(180deg, #1f1f24, #111114);
      box-shadow: 0 1px 0 rgba(255, 255, 255, 0.06) inset, 0 10px 28px -6px rgba(0, 0, 0, 0.7);
      transition: transform 150ms var(--ease), box-shadow 150ms, color 150ms; }
    .fab:hover { color: var(--ember-hi); transform: translateY(-1px);
      box-shadow: 0 1px 0 rgba(255, 255, 255, 0.06) inset, 0 12px 30px -6px rgba(0, 0, 0, 0.7), 0 0 0 4px rgba(224, 112, 88, 0.12); }
    .fab[aria-expanded="true"] { color: var(--ember-hi); border-color: rgba(224, 112, 88, 0.5); }
    /* Side: a tab tucked against the screen's edge, which slides out on hover or focus. */
    .fab.side { ${LEFT ? "left" : "right"}: 0; width: 30px; height: 46px; border-${LEFT ? "left" : "right"}: 0;
      border-radius: ${LEFT ? "0 12px 12px 0" : "12px 0 0 12px"}; transition: width 150ms var(--ease), color 150ms, box-shadow 150ms; }
    .fab.side svg { width: 18px; height: 18px; }
    .fab.side:hover, .fab.side:focus-visible, .fab.side[aria-expanded="true"] { width: 44px; transform: none; }
    .fab.side .badge { right: auto; left: auto; ${LEFT ? "right: -8px" : "left: -8px"}; top: -8px; }
    /* Header: an ordinary button in the page's header, the size of a toolbar icon. */
    .fab.header { position: relative; bottom: auto; left: auto; right: auto; width: 34px; height: 34px; border-radius: 10px; }
    .fab.header svg { width: 18px; height: 18px; }
    .fab.header .badge { top: -5px; right: -5px; min-width: 18px; height: 18px; line-height: 18px; font-size: 10px; padding: 0 4px; }
    .badge { position: absolute; top: -6px; right: -6px; min-width: 20px; height: 20px; border-radius: 10px;
      background: var(--ember); color: var(--ember-ink); font-size: 11px; font-weight: 700; line-height: 20px; text-align: center;
      padding: 0 5px; box-shadow: 0 0 0 2px var(--bg); font-variant-numeric: tabular-nums; }

    .panel { position: fixed; bottom: calc(${BOTTOM} + ${ABOVE}); ${LEFT ? "left" : "right"}: 18px; width: min(392px, calc(100vw - 24px));
      max-height: min(660px, calc(100vh - ${BOTTOM} - ${ABOVE} - 22px)); display: flex; flex-direction: column; background: var(--surface);
      color: var(--text); border-radius: 16px; box-shadow: var(--shadow); overflow: hidden; transform-origin: bottom ${LEFT ? "left" : "right"};
      animation: rise 180ms var(--ease); }
    @keyframes rise { from { opacity: 0; transform: translateY(8px) scale(0.98); } }
    .head { display: flex; align-items: center; gap: 10px; padding: 12px 12px 12px 14px; border-bottom: 1px solid var(--line);
      cursor: grab; touch-action: none; user-select: none; -webkit-user-select: none; }
    .head.dragging { cursor: grabbing; }
    .panel:focus, .modal:focus, .shotpanel:focus { outline: none; }
    .brand { flex: 1; display: flex; align-items: center; gap: 8px; }
    .brand strong { font-size: 15px; font-weight: 650; letter-spacing: -0.02em; }
    .tabs { display: flex; gap: 2px; padding: 3px; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; }
    .tabs button { border: 0; background: transparent; color: var(--muted); border-radius: 7px; padding: 3px 12px; min-height: 26px; }
    .tabs button:hover { color: var(--text); background: transparent; }
    .tabs button[aria-selected="true"] { background: var(--hover); color: var(--text); box-shadow: 0 1px 0 rgba(255, 255, 255, 0.05) inset; }
    .x { border: 0; background: none; color: var(--muted); font-size: 18px; line-height: 1; padding: 0; width: 30px; min-height: 30px; border-radius: 8px; }
    .x:hover { color: var(--text); background: var(--hover); }
    .foot { display: flex; align-items: center; gap: 8px; padding: 8px 12px 8px 14px; border-top: 1px solid var(--line); }
    .foot .sub { flex: 1; }
    .foot .tabs button { padding: 2px 10px; min-height: 24px; font-size: 12px; }
    .foot .tabs button:disabled { opacity: 0.4; }
    .foot .tabs button[aria-pressed="true"] { background: var(--hover); color: var(--text); border: 0;
      box-shadow: 0 1px 0 rgba(255, 255, 255, 0.05) inset; }
    .body { overflow: auto; padding: 14px; display: grid; gap: 12px; grid-auto-rows: max-content; min-height: 0; }
    .row { display: flex; flex-wrap: wrap; gap: 6px; }
    .sub { color: var(--faint); font-size: 12px; margin: 0; }
    .label { color: var(--faint); font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; margin: 4px 0 0; }
    .err { color: var(--red); font-size: 12px; margin: 0; min-height: 1em; }
    .err:empty { display: none; }
    .list { display: grid; gap: 8px; }
    .card { border: 1px solid var(--line); background: var(--raised); border-radius: 12px; padding: 10px 12px; display: grid; gap: 6px;
      transition: border-color 150ms; }
    .card:hover { border-color: var(--line-2); }
    .card .top { display: flex; flex-wrap: wrap; gap: 4px; }
    .card .meta { color: var(--faint); font-size: 12px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
    .card .tag { display: inline-flex; align-items: center; font-size: 11px; font-weight: 600; padding: 1px 7px; border-radius: 999px;
      background: rgba(255, 255, 255, 0.06); color: var(--muted); }
    .card .tag.idea { background: var(--sky-soft); color: var(--sky); }
    .card .tag.fix, .card .tag.bad { background: var(--ember-soft); color: var(--ember-hi); }
    .card .tag.good, .card .tag.done { background: var(--green-soft); color: var(--green); }
    .card .quote { color: var(--muted); font-style: italic; overflow-wrap: anywhere; border-left: 2px solid var(--line-2); padding-left: 8px; }
    .card img { max-width: 100%; border-radius: 8px; border: 1px solid var(--line); }
    .card .review { color: var(--text); background: var(--green-soft); border-radius: 8px; padding: 6px 8px; }
    .draft { display: flex; gap: 8px; align-items: center; padding: 6px 6px 6px 10px; border: 1px dashed var(--line-2); border-radius: 10px; }
    .draft span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
    .draft button { min-height: 26px; padding: 2px 10px; }

    .selbar { position: fixed; display: flex; align-items: center; gap: 4px; padding: 4px; background: var(--surface);
      border-radius: 10px; box-shadow: var(--shadow); animation: rise 140ms var(--ease); }
    .selbar button { min-height: 28px; padding: 3px 10px; }
    .selbar .close { border: 0; background: none; color: var(--muted); padding: 0 8px; }
    .selbar .close:hover { color: var(--text); background: var(--hover); }
    .modal { position: fixed; inset: 0; background: rgba(5, 5, 7, 0.6); backdrop-filter: blur(3px); display: grid; place-items: center; padding: 16px; }
    .dialog { width: min(440px, 100%); background: var(--surface); color: var(--text); border-radius: 16px; padding: 18px; display: grid;
      gap: 12px; box-shadow: var(--shadow); animation: rise 180ms var(--ease); }
    .dialog .title { display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 650; letter-spacing: -0.015em; }
    .dialog .quote { color: var(--muted); font-style: italic; max-height: 8em; overflow: auto; overflow-wrap: anywhere;
      border-left: 2px solid var(--ember); padding: 2px 0 2px 10px; }
    .dialog .row { justify-content: flex-end; }

    .dim { position: fixed; inset: 0; background: rgba(5, 5, 7, 0.55); }
    .frame { position: fixed; outline: 2px solid var(--ember); outline-offset: 0; cursor: move; touch-action: none;
      box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5), 0 0 24px rgba(224, 112, 88, 0.25); }
    .frame.inking { cursor: crosshair; }
    .frame canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
    .frame .size { position: absolute; left: -2px; top: -26px; font-size: 11px; font-weight: 600; color: var(--ember-ink);
      background: var(--ember); padding: 2px 8px; border-radius: 6px; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .grip { position: absolute; width: 16px; height: 16px; background: #f4f4f5; border: 3px solid var(--ember); border-radius: 50%;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.5); }
    .grip::after { content: ""; position: absolute; inset: -10px; }   /* a bigger target than the dot */
    .grip[data-edge="nw"] { left: -8px; top: -8px; cursor: nwse-resize; }
    .grip[data-edge="ne"] { right: -8px; top: -8px; cursor: nesw-resize; }
    .grip[data-edge="sw"] { left: -8px; bottom: -8px; cursor: nesw-resize; }
    .grip[data-edge="se"] { right: -8px; bottom: -8px; cursor: nwse-resize; }
    .shotpanel { position: fixed; width: min(380px, calc(100vw - 8px)); background: var(--surface); color: var(--text);
      border-radius: 14px; padding: 10px; display: grid; gap: 8px; box-shadow: var(--shadow); }
    .shotpanel .row { flex-wrap: nowrap; }
    .shotpanel .row button { flex: 1; padding: 6px 8px; }
    .shotpanel .row button.icon { flex: 0 0 auto; width: 36px; padding: 0; }
    .shotpanel .row .good:hover { color: var(--green); border-color: rgba(52, 211, 153, 0.45); }
    .shotpanel .row .bad:hover { color: var(--red); border-color: rgba(248, 113, 113, 0.45); }
    @media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
  `;
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];         // not blocked by a page's style-src policy
  } catch (error) {
    const style = document.createElement("style");
    style.textContent = CSS;
    root.append(style);
  }

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };
  const button = (label, cls, onClick, title) => {
    const node = el("button", cls, label);
    node.type = "button";
    if (title) {
      node.title = title;
      node.setAttribute("aria-label", title);
    }
    if (onClick) node.addEventListener("click", onClick);
    return node;
  };

  // Hob's mark: a flame, as on a hob.
  const SVG = "http://www.w3.org/2000/svg";
  function flame(px) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", px);
    svg.setAttribute("height", px);
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("fill", "currentColor");
    path.setAttribute("d", "M12.6 2.2c.5 3-1 4.6-2.6 6.4C8.4 10.3 7 12 7 14.6A5 5 0 0 0 12 19.8a5 5 0 0 0 5-5.2c0-2.3-1.1-3.9-2"
      + ".2-5.1.1 1.6-.5 2.8-1.6 3.3.3-3.4-.1-7.2-.6-10.6zM12 21.6c-.9 0-1.6-.6-1.6-1.4 0-.9.9-1.5 1.6-2.6.7 1.1 1.6 1.7 1.6 2.6 0"
      + " .8-.7 1.4-1.6 1.4z");
    svg.append(path);
    return svg;
  }
  function pen(px) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", px);
    svg.setAttribute("height", px);
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "2");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    path.setAttribute("d", "M15.2 4.8l4 4M4 20l1.2-4.8L16.4 4a2 2 0 0 1 2.8 0l.8.8a2 2 0 0 1 0 2.8L8.8 18.8z");
    svg.append(path);
    return svg;
  }
  function camera(px) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", px);
    svg.setAttribute("height", px);
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "2");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    path.setAttribute("d", "M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z");
    svg.append(path);
    return svg;
  }
  function brandMark(px) {
    const box = el("span", "mark");
    box.append(flame(px));
    return box;
  }

  async function api(path, body) {
    const response = await fetch(ENDPOINT + path, body ? { method: "POST", headers: { ...EXTRA, "Content-Type": "application/json" },
      body: JSON.stringify(body) } : { headers: EXTRA });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `hob server said ${response.status}`);
    return data;
  }
  const save = (entry) => api("/api/items", { app: APP, page: location.pathname + location.search, ...entry });

  function sectionOf(node) {
    const place = node?.closest?.("[data-section], section[id], main[id], article[id], [id], dialog");
    return place?.dataset?.section || place?.id || "";
  }

  // ------------------------------------------------------------------------------------------ inbox panel ---
  const fab = button("", "fab live", () => togglePanel(), "Hob: ideas, fixes and log");
  fab.append(flame(24));
  fab.setAttribute("aria-expanded", "false");
  const badge = el("span", "badge");
  badge.hidden = true;
  fab.append(badge);
  const panel = el("section", "panel live");
  panel.hidden = true;
  panel.tabIndex = -1;
  panel.setAttribute("aria-label", "Hob: ideas, fixes and log");
  const head = el("div", "head");
  const tabs = el("div", "tabs row");
  const inboxTab = button("Inbox", null, () => showTab("inbox"));
  const logTab = button("Log", null, () => showTab("log"));
  tabs.append(inboxTab, logTab);
  const brand = el("div", "brand");
  brand.append(brandMark(14), el("strong", null, "Hob"));
  head.append(brand, tabs, button("×", "x", () => togglePanel(false), "Close"));
  const inbox = el("div", "body");
  const logBody = el("div", "body");
  const dockTabs = el("div", "tabs row");
  dockTabs.setAttribute("role", "group");
  dockTabs.setAttribute("aria-label", "Where the Hob button sits");
  const dockBtns = Object.fromEntries([["float", "Floating"], ["side", "Side"], ["header", "Header"]].map(([where, label]) => {
    const node = button(label, null, () => setDock(where, true));
    node.dataset.dock = where;
    return [where, node];
  }));
  dockTabs.append(...Object.values(dockBtns));
  const foot = el("div", "foot");
  foot.append(el("span", "sub", "Button"), dockTabs);
  foot.hidden = !BUTTON;
  panel.append(head, inbox, logBody, foot);

  const ideaText = el("textarea");
  ideaText.rows = 3;
  ideaText.maxLength = 4000;
  ideaText.placeholder = "An idea or a fix for this app";
  const ideaErr = el("p", "err");
  const draftsBox = el("div");
  draftsBox.className = "list";
  const openList = el("div", "list");
  const snapBtn = button("Screenshot", "snap", () => openShot(), "Frame a screenshot of the page");
  snapBtn.prepend(camera(16));
  inbox.append(snapBtn, ideaText,
    (() => {
      const row = el("div", "row");
      row.append(button("Add Idea", "primary", () => addNote("idea")), button("Add Fix", "fix", () => addNote("fix")),
        button("Save Draft", "ghost", saveDraft));
      return row;
    })(),
    ideaErr, draftsBox,
    el("p", "sub", "Triple-click the page to frame a screenshot, or highlight text for Fix/Idea. Claude reviews what's open on a schedule."),
    openList);

  function togglePanel(open = panel.hidden) {
    panel.hidden = !open;
    fab.setAttribute("aria-expanded", String(open));
    if (open) {
      placePanel();
      showTab("inbox");
      // On a phone the on-screen keyboard would cover the panel the moment it opens, so the box waits for a tap;
      // with a mouse it's ready to type in.
      if (touchFirst()) panel.focus({ preventScroll: true });
      else ideaText.focus({ preventScroll: true });
    }
  }

  // ------------------------------------------------------------------------------------- button's place ---
  // Floating and Side live in hob's own root. Header puts the same button into a second small shadow root inside the
  // page's header, with the same styles, so the page's CSS still can't reach it. The badge rides along in all three.
  const dockHost = document.createElement("span");
  dockHost.id = "hob-dock";
  dockHost.style.cssText = "all: initial; display: inline-flex; align-items: center; margin-inline-start: auto;";
  const dockRoot = dockHost.attachShadow({ mode: "open" });
  if (root.adoptedStyleSheets.length) dockRoot.adoptedStyleSheets = root.adoptedStyleSheets;
  else dockRoot.append(root.querySelector("style").cloneNode(true));
  let dock = "float";

  const headerSlot = () => (DOCK_IN ? document.querySelector(DOCK_IN) : document.querySelector("header, [role=banner]"));
  function storedDock() {
    try {
      const where = localStorage.getItem(DOCK_KEY);
      return DOCKS.includes(where) ? where : DOCK_DEFAULT;
    } catch (error) {
      return DOCK_DEFAULT;
    }
  }

  function setDock(where, remember) {
    if (!BUTTON) return;
    if (!DOCKS.includes(where)) where = "float";
    if (remember) {
      try {
        localStorage.setItem(DOCK_KEY, where);
      } catch (error) { /* private mode: it lasts for this page */ }
    }
    const slot = where === "header" && headerSlot();
    dock = where === "header" && !slot ? "float" : where;   // no header on this page: float until there is one
    fab.classList.remove(...DOCKS);
    fab.classList.add(dock);
    if (dock === "header") {
      if (dockHost.parentNode !== slot) slot.append(dockHost);
      if (fab.parentNode !== dockRoot) dockRoot.append(fab);
    } else {
      if (fab.parentNode !== root) root.insertBefore(fab, panel);
      dockHost.remove();
    }
    const hasHeader = Boolean(headerSlot());
    dockBtns.header.disabled = !hasHeader;
    dockBtns.header.title = hasHeader ? "" : "This page has no header to put the button in";
    for (const [name, node] of Object.entries(dockBtns)) node.setAttribute("aria-pressed", String(name === dock));
    if (!panel.hidden) placePanel();
  }

  // Floating and Side open the panel above the button (the stylesheet's place); Header opens it just under the button.
  function placePanel() {
    const s = panel.style;
    const saved = savedPos();
    if (saved) {
      movePanel(saved);
      return;
    }
    if (dock !== "header") {
      s.top = s.left = s.right = s.bottom = s.maxHeight = s.transformOrigin = "";
      return;
    }
    const r = fab.getBoundingClientRect();
    const W = document.documentElement.clientWidth;
    const top = Math.max(8, Math.min(r.bottom + 8, window.innerHeight - 240));
    const w = panel.offsetWidth || Math.min(392, W - 24);
    Object.assign(s, { top: `${top}px`, bottom: "auto", right: "auto", maxHeight: `calc(100vh - ${top + 12}px)`,
      left: `${Math.max(12, Math.min(r.right - w, W - w - 12))}px`, transformOrigin: "top right" });
  }

  // The panel moves by its header: drag it anywhere on screen and it stays there in this browser, kept inside the
  // window; a double-click or double-tap on the header (not on its buttons) puts it back in its usual place. A plain
  // click or tap saves nothing, so the panel keeps following its usual corner.
  function savedPos() {
    try {
      const pos = JSON.parse(localStorage.getItem(PANEL_POS_KEY) || "null");
      return pos && Number.isFinite(pos.x) && Number.isFinite(pos.y) ? pos : null;
    } catch (error) {
      return null;
    }
  }

  function storePos(pos) {
    try {
      if (pos) localStorage.setItem(PANEL_POS_KEY, JSON.stringify(pos));
      else localStorage.removeItem(PANEL_POS_KEY);
    } catch (error) { /* private mode: it lasts for this page */ }
  }

  function movePanel(pos) {
    const W = document.documentElement.clientWidth;
    const w = panel.offsetWidth || Math.min(392, W - 24);
    const left = Math.max(8, Math.min(pos.x, W - w - 8));
    const top = Math.max(8, Math.min(pos.y, window.innerHeight - 64));    // the header always stays reachable
    Object.assign(panel.style, { left: `${left}px`, top: `${top}px`, right: "auto", bottom: "auto",
      maxHeight: `min(660px, calc(100vh - ${top + 12}px))`, transformOrigin: "top left" });
    return { x: left, y: top };
  }

  let drag = null;
  let lastTap = 0;
  const MOVE_FROM = 4;              // pixels before a press on the header counts as a drag
  head.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.target.closest("button")) return;
    panel.getAnimations().forEach((a) => a.finish());     // measure where it really is, not mid rise
    const r = panel.getBoundingClientRect();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, dx: event.clientX - r.left, dy: event.clientY - r.top, moved: false };
    head.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  head.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    if (event.pointerType === "mouse" && event.buttons === 0) return endDrag(event);    // released somewhere we missed
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < MOVE_FROM) return;
    drag.moved = true;
    head.classList.add("dragging");
    movePanel({ x: event.clientX - drag.dx, y: event.clientY - drag.dy });
  });
  function endDrag(event) {
    if (!drag || event.pointerId !== drag.id) return;
    const moved = drag.moved;
    drag = null;
    head.classList.remove("dragging");
    if (moved) {
      lastTap = 0;
      const r = panel.getBoundingClientRect();
      storePos({ x: Math.round(r.left), y: Math.round(r.top) });
    } else if (event.type === "pointerup") {
      const now = performance.now();
      if (now - lastTap < 400) {                           // a double-click or double-tap: back to the usual place
        lastTap = 0;
        storePos(null);
        placePanel();
      } else {
        lastTap = now;
      }
    }
  }
  head.addEventListener("pointerup", endDrag);
  head.addEventListener("pointercancel", endDrag);
  head.addEventListener("lostpointercapture", endDrag);

  function showTab(name) {
    inbox.hidden = name !== "inbox";
    logBody.hidden = name !== "log";
    inboxTab.setAttribute("aria-selected", String(name === "inbox"));
    logTab.setAttribute("aria-selected", String(name === "log"));
    (name === "inbox" ? loadOpen : loadLog)();
  }

  async function addNote(kind) {
    const note = ideaText.value.trim();
    if (!note) {
      ideaErr.textContent = "Write something first.";
      return;
    }
    try {
      await save({ kind, mark: kind, note, section: "" });
      ideaText.value = "";
      ideaErr.textContent = "";
      loadOpen();
      // Saved: the panel folds away (the badge counts it), and a phone's keyboard goes with it.
      ideaText.blur();
      togglePanel(false);
      if (!touchFirst()) fab.focus({ preventScroll: true });
    } catch (error) {
      ideaErr.textContent = error.message;
    }
  }

  const drafts = () => {
    try {
      const old = localStorage.getItem(OLD_DRAFTS_KEY);
      if (old && !localStorage.getItem(DRAFTS_KEY)) localStorage.setItem(DRAFTS_KEY, old);
      if (old) localStorage.removeItem(OLD_DRAFTS_KEY);
      const rows = JSON.parse(localStorage.getItem(DRAFTS_KEY) || "[]");
      return Array.isArray(rows) ? rows.filter((d) => d && typeof d.note === "string") : [];
    } catch (error) {
      return [];
    }
  };
  function saveDraft() {
    const note = ideaText.value.trim();
    if (!note) return;
    try {
      localStorage.setItem(DRAFTS_KEY, JSON.stringify([{ note, at: Date.now() }, ...drafts()].slice(0, 30)));
    } catch (error) {
      ideaErr.textContent = "This browser won't keep drafts.";
      return;
    }
    ideaText.value = "";
    drawDrafts();
  }
  function drawDrafts() {
    const rows = drafts();
    draftsBox.replaceChildren(...(rows.length ? [el("p", "label", "Drafts · this browser only")] : []), ...rows.map((d, i) => {
      const row = el("div", "draft");
      row.append(el("span", null, d.note), button("Edit", null, () => {
        ideaText.value = d.note;
        const left = drafts();
        left.splice(i, 1);
        localStorage.setItem(DRAFTS_KEY, JSON.stringify(left));
        drawDrafts();
        ideaText.focus();
      }));
      return row;
    }));
  }

  const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
  const LABEL = { idea: "Idea", fix: "Fix", good: "Good", bad: "Not good" };
  const KIND = { idea: "Idea box", fix: "Idea box", highlight: "Highlight", shot: "Screenshot" };

  function itemCard(item) {
    const card = el("article", "card");
    const top = el("div", "top");
    top.append(el("span", `tag ${item.mark}`, LABEL[item.mark] || item.mark), el("span", "tag", KIND[item.kind] || item.kind));
    if (item.status !== "open") top.append(el("span", `tag ${item.status}`, item.status === "done" ? "Done" : "Skipped"));
    card.append(top, el("div", "meta", `#${item.id} · ${when(item.made)}${item.page ? ` · ${item.page}` : ""}${item.section ? ` · ${item.section}` : ""}`));
    if (item.note) card.append(el("div", null, item.note));
    if (item.text && item.kind === "highlight") card.append(el("div", "quote", `“${item.text.slice(0, 300)}”`));
    if (item.has_image) {
      const img = el("img");
      img.loading = "lazy";
      img.alt = `Screenshot #${item.id}`;
      img.src = `${ENDPOINT}/api/shots/${item.id}.png`;
      card.append(img);
    }
    if (item.review) card.append(el("div", "review", `${when(item.reviewed)}: ${item.review}`));
    return card;
  }

  async function loadOpen() {
    drawDrafts();
    try {
      const { items } = await api("/api/items?app=" + encodeURIComponent(APP));
      badge.hidden = !items.length;
      badge.textContent = items.length;
      if (window.hob.count !== items.length) {
        window.hob.count = items.length;
        document.dispatchEvent(new CustomEvent("hob:count", { detail: { open: items.length } }));
      }
      openList.replaceChildren(...(items.length ? [el("p", "label", `${items.length} open · newest first`), ...items.map(itemCard)]
        : [el("p", "sub", "Nothing open.")]));
    } catch (error) {
      // A TypeError is the network; anything else is the server's own answer, said as it is.
      openList.replaceChildren(el("p", "err", error instanceof TypeError
        ? `Can't reach hob at ${ENDPOINT}: is "python hob.py serve" running? (${error.message})` : error.message));
    }
  }

  async function loadLog() {
    logBody.replaceChildren(el("p", "sub", "Loading…"));
    try {
      const { log } = await api("/api/log?app=" + encodeURIComponent(APP));
      logBody.replaceChildren(el("p", "sub", `What Claude closed for ${APP}, and the project's commits, newest first.`),
        ...(log.length ? log.slice(0, 200).map((entry) => {
          if (entry.type === "item") return itemCard(entry);
          const card = el("article", "card");
          const top = el("div", "top");
          top.append(el("span", "tag", "Commit"));
          card.append(top, el("div", "meta", `${entry.hash} · ${when(entry.date)}`), el("div", null, entry.subject));
          return card;
        }) : [el("p", "sub", "Nothing yet.")]));
    } catch (error) {
      logBody.replaceChildren(el("p", "err", error.message));
    }
  }

  // ------------------------------------------------------------------------------------ highlight to fix ---
  const selbar = el("div", "selbar live");
  selbar.hidden = true;
  selbar.append(button("Fix/Idea", "fix", openHighlight), button("×", "close", () => {
    window.getSelection()?.removeAllRanges();
    selbar.hidden = true;
  }, "Dismiss"));
  selbar.addEventListener("mousedown", (event) => event.preventDefault());

  function pageSelection() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const text = selection.toString().trim().slice(0, 4000);
    const range = selection.getRangeAt(0);
    const start = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement;
    if (!text || !start || start.closest("input, textarea, [contenteditable], #hob-root")) return null;
    return { text, section: sectionOf(start), rect: range.getBoundingClientRect() };
  }

  function placeSelbar() {
    const chosen = pageSelection();
    if (!chosen || box) {
      selbar.hidden = true;
      return;
    }
    selbar.hidden = false;
    const width = selbar.offsetWidth;
    const left = Math.max(8, Math.min(chosen.rect.left, window.innerWidth - width - 8));
    const above = chosen.rect.top - selbar.offsetHeight - 6;
    selbar.style.left = `${left}px`;
    selbar.style.top = `${above > 4 ? above : chosen.rect.bottom + 6}px`;
  }

  const modal = el("div", "modal live");
  modal.hidden = true;
  modal.tabIndex = -1;
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-label", "Fix or idea for the highlighted text");
  const dialog = el("div", "dialog");
  const quote = el("div", "quote");
  const hiNote = el("textarea");
  hiNote.rows = 3;
  hiNote.placeholder = "What should change, or the idea";
  const hiErr = el("p", "err");
  let highlight = null;
  const dialogTitle = el("div", "title");
  dialogTitle.append(brandMark(14), el("span", null, "Fix or idea on this text"));
  dialog.append(dialogTitle, quote, hiNote, hiErr, (() => {
    const row = el("div", "row");
    row.append(button("Save Fix", "fix", () => saveHighlight("fix")), button("Save Idea", "primary", () => saveHighlight("idea")),
      button("Cancel", "ghost", () => { modal.hidden = true; }));
    return row;
  })());
  modal.append(dialog);
  modal.addEventListener("click", (event) => { if (event.target === modal) modal.hidden = true; });

  function openHighlight() {
    const chosen = pageSelection();
    if (chosen) showHighlight(chosen);
  }

  // Also what a page's own bar calls (data-selbar="off"), with the text it chose and, from a draft, a note.
  function showHighlight(chosen, note = "") {
    const text = String(chosen?.text || "").trim().slice(0, 4000);
    if (!text) return;
    mount();
    highlight = { text, section: String(chosen.section || "").slice(0, 200) };
    window.getSelection()?.removeAllRanges();
    selbar.hidden = true;
    quote.textContent = `“${text.length > 300 ? `${text.slice(0, 300)}…` : text}”`;
    hiNote.value = String(note || "");
    hiErr.textContent = "";
    modal.hidden = false;
    if (touchFirst()) modal.focus({ preventScroll: true });
    else hiNote.focus();
  }

  async function saveHighlight(mark) {
    if (!highlight) return;
    try {
      await save({ kind: "highlight", mark, text: highlight.text, note: hiNote.value, section: highlight.section });
      modal.hidden = true;
      loadOpen();
    } catch (error) {
      hiErr.textContent = error.message;
    }
  }

  // ---------------------------------------------------------------------------------- screenshot window ---
  const dim = el("div", "dim");
  const frame = el("div", "frame live");
  const ink = el("canvas");
  const size = el("span", "size");
  frame.append(ink, size, ...["nw", "ne", "sw", "se"].map((edge) => {
    const grip = el("span", "grip");
    grip.dataset.edge = edge;
    return grip;
  }));
  const shotPanel = el("div", "shotpanel live");
  shotPanel.tabIndex = -1;
  const shotNote = el("textarea");
  shotNote.rows = 2;
  shotNote.placeholder = "Comment (optional)";
  const shotStatus = el("p", "sub");
  const markBtn = button("Markup", "markup", () => setInking(!inking), "Draw on the screenshot");
  markBtn.prepend(pen(14));
  markBtn.setAttribute("aria-pressed", "false");
  const marks = el("div", "row");
  marks.append(button("✓", "icon good", () => saveShot("good"), "Good"), button("✗", "icon bad", () => saveShot("bad"), "Not good"),
    button("Fix/Idea", "fix", () => saveShot("fix")), markBtn, button("×", "icon ghost", closeShot, "Close"));
  shotPanel.append(shotNote, marks, shotStatus);
  for (const node of [dim, frame, shotPanel]) node.hidden = true;

  root.append(...(BUTTON ? [fab] : []), panel, selbar, modal, dim, frame, shotPanel);

  let box = null;
  let strokes = [];
  let inking = false;
  let busy = false;
  let openedAt = 0;
  // Where the frame sits on the page itself, and the scroll it was framed at. The frame is fixed on screen, so when the
  // page scrolls under it (a phone's keyboard opening or closing scrolls it) it follows the page, and a save scrolls
  // back first: the picture is always what was framed.
  let pinned = null;

  function pin() {
    pinned = { x: box.x + window.scrollX, y: box.y + window.scrollY, sx: window.scrollX, sy: window.scrollY };
  }

  function follow() {
    if (!box || !pinned) return;
    box = { ...box, x: pinned.x - window.scrollX, y: pinned.y - window.scrollY };
    place();
  }

  // A modal dialog sits in the top layer, above anything fixed, so hob moves into it while one is open.
  function mount() {
    const open = [...document.querySelectorAll("dialog[open]")].filter((d) => d.matches(":modal"));
    const into = open[open.length - 1] || document.documentElement;
    if (host.parentNode !== into) into.append(host);
  }

  const ignorable = (event) => {
    const target = event.target;
    return target === host || !(target instanceof Element)
      || target.closest("input, textarea, select, button, a, label, [contenteditable], #hob-root, #hob-dock")
      || (IGNORE && target.closest(IGNORE));
  };

  function clamp(rect) {
    const W = document.documentElement.clientWidth;
    const H = window.innerHeight;
    const w = Math.max(MIN_W, Math.min(rect.w, W - 8));
    const h = Math.max(MIN_H, Math.min(rect.h, H - 8));
    return { x: Math.max(4, Math.min(rect.x, W - w - 4)), y: Math.max(4, Math.min(rect.y, H - h - 4)), w, h };
  }

  function place() {
    Object.assign(frame.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
    const { x, y, w, h } = box;
    dim.style.clipPath = `path(evenodd, "M0 0H${window.innerWidth}V${window.innerHeight}H0Z M${x} ${y}h${w}v${h}h${-w}Z")`;
    size.textContent = `${Math.round(w)} × ${Math.round(h)}`;
    paintInk();
    const W = document.documentElement.clientWidth;
    // The comment box stays in the part of the screen that shows, above a phone's keyboard.
    const vv = window.visualViewport;
    const above = vv ? vv.offsetTop : 0;
    const H = vv ? vv.offsetTop + vv.height : window.innerHeight;
    let top = y + h + 8;
    if (top + shotPanel.offsetHeight > H - 4) top = y - shotPanel.offsetHeight - 8;
    if (top < above + 4) top = H - shotPanel.offsetHeight - 8;
    shotPanel.style.left = `${Math.max(4, Math.min(x, W - shotPanel.offsetWidth - 4))}px`;
    shotPanel.style.top = `${Math.max(above + 4, top)}px`;
  }

  function openShot(x, y) {
    if (busy) return;
    mount();
    window.getSelection()?.removeAllRanges();
    selbar.hidden = true;
    panel.hidden = true;
    const W = document.documentElement.clientWidth;
    const w = Math.min(420, W - 32);
    const h = Math.min(260, window.innerHeight * 0.4);
    box = clamp({ x: (x ?? W / 2) - w / 2, y: (y ?? window.innerHeight / 3) - h / 2, w, h });
    shotNote.value = "";
    shotStatus.textContent = "";
    strokes = [];
    setInking(false);
    lock(false);
    openedAt = performance.now();
    for (const node of [dim, frame, shotPanel]) node.hidden = false;
    pin();
    place();
    // On a phone the keyboard would scroll the page the moment the frame opens, so the comment waits for a tap.
    if (touchFirst()) shotPanel.focus({ preventScroll: true });
    else shotNote.focus({ preventScroll: true });
  }

  function closeShot() {
    for (const node of [dim, frame, shotPanel]) node.hidden = true;
    box = null;
    pinned = null;
  }

  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  // Before a save: the keyboard goes, and if the framed part has scrolled out of sight the page goes back to where it
  // was framed, so the frame is over exactly what was framed and on screen to be read.
  async function backToFramed() {
    shotNote.blur();
    // A tap on a save button already started the keyboard closing; wait (at most 0.6 s) until it's down.
    const keyboardUp = () => window.visualViewport && window.visualViewport.height < window.innerHeight - 80;
    for (let i = 0; i < 12 && touchFirst() && keyboardUp(); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    await nextFrame();
    follow();
    const W = document.documentElement.clientWidth;
    if (pinned && (box.x < 0 || box.y < 0 || box.x + box.w > W || box.y + box.h > window.innerHeight)) {
      window.scrollTo(pinned.sx, pinned.sy);
      await nextFrame();
      follow();
    }
  }

  function lock(locked) {
    shotPanel.querySelectorAll("button, textarea").forEach((node) => {
      if (node.title !== "Close") node.disabled = locked;
    });
  }

  function setInking(on) {
    inking = on;
    markBtn.setAttribute("aria-pressed", String(on));
    frame.classList.toggle("inking", on);
  }

  function strokeAll(ctx) {
    ctx.save();
    ctx.strokeStyle = INK;
    ctx.lineWidth = INK_WIDTH;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const line of strokes) {
      ctx.beginPath();
      line.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      if (line.length === 1) ctx.lineTo(line[0][0] + 0.1, line[0][1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  function paintInk() {
    if (!box) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(box.w * dpr);
    const h = Math.round(box.h * dpr);
    if (ink.width !== w || ink.height !== h) {
      ink.width = w;
      ink.height = h;
    }
    const ctx = ink.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, box.w, box.h);
    strokeAll(ctx);
  }

  // Desktop: the third click of a triple-click, before the browser selects a paragraph.
  document.addEventListener("mousedown", (event) => {
    if (event.detail !== 3 || event.button !== 0 || ignorable(event)) return;
    event.preventDefault();
    openShot(event.clientX, event.clientY);
  }, true);
  // Touch: three taps close together.
  let taps = [];
  document.addEventListener("pointerup", (event) => {
    if (event.pointerType !== "touch" || ignorable(event)) return;
    const t = performance.now();
    taps = taps.filter((p) => t - p.at < TAP_GAP * 2 && Math.hypot(p.x - event.clientX, p.y - event.clientY) < TAP_SLOP);
    taps.push({ at: t, x: event.clientX, y: event.clientY });
    if (taps.length >= 3 && t - taps[taps.length - 3].at < TAP_GAP * 2) {
      taps = [];
      openShot(event.clientX, event.clientY);
    }
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (box && !busy) closeShot();
    else if (!modal.hidden) modal.hidden = true;
    else if (!panel.hidden) togglePanel(false);
  });
  // A click outside the frame closes it, unless a comment or markup would be lost.
  document.addEventListener("click", (event) => {
    if (!box || busy || shotNote.value.trim() || strokes.length || performance.now() - openedAt < 600) return;
    if (event.target === host || event.target === dockHost) return;
    closeShot();
  });
  window.addEventListener("resize", () => {
    if (!panel.hidden) placePanel();
    if (!box) return;
    // Only the width is kept inside the window: a phone's keyboard shrinking the window must not push the frame off
    // what it frames.
    box = { ...box, w: Math.max(MIN_W, Math.min(box.w, document.documentElement.clientWidth - 8)) };
    follow();
  });
  window.addEventListener("scroll", () => {
    if (box && !busy) follow();
  }, { passive: true });
  if (window.visualViewport) {
    const keepPanel = () => {
      if (box) place();
    };
    window.visualViewport.addEventListener("resize", keepPanel);
    window.visualViewport.addEventListener("scroll", keepPanel);
  }
  if (SELBAR) {
    document.addEventListener("selectionchange", placeSelbar);
    window.addEventListener("scroll", placeSelbar, { passive: true });
  }

  frame.addEventListener("pointerdown", (event) => {
    if (!box || busy) return;
    event.preventDefault();
    const edge = event.target.dataset?.edge || "move";
    try {
      frame.setPointerCapture(event.pointerId);
    } catch (error) {
      // A pointer the browser no longer tracks.
    }
    if (inking && edge === "move") {
      const at = (e) => [e.clientX - box.x, e.clientY - box.y];
      const line = [at(event)];
      strokes.push(line);
      paintInk();
      const draw = (e) => {
        line.push(at(e));
        paintInk();
      };
      const stop = () => {
        frame.removeEventListener("pointermove", draw);
        frame.removeEventListener("pointerup", stop);
        frame.removeEventListener("pointercancel", stop);
      };
      frame.addEventListener("pointermove", draw);
      frame.addEventListener("pointerup", stop);
      frame.addEventListener("pointercancel", stop);
      return;
    }
    const start = { x: event.clientX, y: event.clientY, box: { ...box } };
    const move = (e) => {
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      const b = { ...start.box };
      if (edge === "move") {
        b.x += dx;
        b.y += dy;
      } else {
        if (edge.includes("e")) b.w = start.box.w + dx;
        if (edge.includes("s")) b.h = start.box.h + dy;
        if (edge.includes("w")) {
          b.w = Math.max(MIN_W, start.box.w - dx);
          b.x = start.box.x + start.box.w - b.w;
        }
        if (edge.includes("n")) {
          b.h = Math.max(MIN_H, start.box.h - dy);
          b.y = start.box.y + start.box.h - b.h;
        }
      }
      box = clamp(b);
      pin();
      place();
    };
    const up = () => {
      frame.removeEventListener("pointermove", move);
      frame.removeEventListener("pointerup", up);
      frame.removeEventListener("pointercancel", up);
    };
    frame.addEventListener("pointermove", move);
    frame.addEventListener("pointerup", up);
    frame.addEventListener("pointercancel", up);
  });
  shotNote.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      saveShot("fix");
    }
  });

  // ------------------------------------------------------------------------------------------- drawing ---
  // Inside the SVG, :root is the svg element and the page's body is a div, so html and body rules are pointed there.
  // Media and support conditions are settled against the live page.
  const swap = (selector) => selector
    .replace(/(^|[\s,>+~(])html(?![\w-])/g, "$1:root")
    .replace(/(^|[\s,>+~(])body(?![\w-])/g, "$1.x-body");

  // A copy drawn as an image has no notch or home bar, so env(safe-area-inset-*) would be 0 there and everything
  // that adds it (a page's top padding, a pinned bar's offset) would move. Measure the real insets once per picture.
  function safeAreas() {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;"
      + "padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)";
    document.documentElement.append(probe);
    const cs = getComputedStyle(probe);
    const px = { top: cs.paddingTop, right: cs.paddingRight, bottom: cs.paddingBottom, left: cs.paddingLeft };
    probe.remove();
    return px;
  }
  const SAFE_AREA = /env\(\s*safe-area-inset-(top|right|bottom|left)\s*(?:,[^()]*(?:\([^()]*\)[^()]*)*)?\)/g;
  const fixSafeAreas = (css, px) => css.replace(SAFE_AREA, (_, side) => px[side] || "0px");

  function pageCss() {
    const out = [];
    const walk = (rules) => {
      for (const rule of rules) {
        if (rule instanceof CSSStyleRule) out.push(swap(rule.selectorText) + rule.cssText.slice(rule.selectorText.length));
        else if (rule instanceof CSSMediaRule) {
          if (window.matchMedia(rule.conditionText).matches) walk(rule.cssRules);
        } else if (window.CSSSupportsRule && rule instanceof CSSSupportsRule) {
          if (CSS.supports(rule.conditionText)) walk(rule.cssRules);
        } else out.push(rule.cssText);
      }
    };
    for (const sheet of [...document.styleSheets, ...(document.adoptedStyleSheets || [])]) {
      try {
        walk(sheet.cssRules);
      } catch (error) {
        // A stylesheet from another site can't be read; its look is lost in the picture.
      }
    }
    // the copy is drawn once, so fade-ins and transitions would be caught at their start (often invisible)
    out.push("*,*::before,*::after{animation:none!important;transition:none!important}");
    return fixSafeAreas(out.join("\n"), safeAreas()).replaceAll("]]>", "]] >");
  }

  const asDataUrl = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

  async function copyPage() {
    const sx = window.scrollX;
    const sy = window.scrollY;
    const originals = [...document.body.querySelectorAll("*")];
    const body = document.body.cloneNode(true);
    const copies = [...body.querySelectorAll("*")];
    const waits = [];
    const stuck = originals.filter((node) => getComputedStyle(node).position === "sticky");
    const unstuck = new Map(stuck.map((node) => {
      const nowRect = node.getBoundingClientRect();
      const old = node.style.position;
      node.style.position = "static";
      const rest = node.getBoundingClientRect();
      node.style.position = old;
      return [node, { dx: nowRect.left - rest.left, dy: nowRect.top - rest.top }];
    }));
    originals.forEach((src, i) => {
      const dst = copies[i];
      if (src.matches(SKIP)) {
        dst.dataset.hobGone = "1";
        return;
      }
      const style = getComputedStyle(src);
      if (style.position === "fixed") {
        const r = src.getBoundingClientRect();
        Object.assign(dst.style, { position: "absolute", top: `${r.top + sy}px`, left: `${r.left + sx}px`,
          width: `${r.width}px`, height: `${r.height}px`, right: "auto", bottom: "auto", margin: "0",
          transform: "none", translate: "none" });
      } else if (unstuck.has(src)) {
        const { dx, dy } = unstuck.get(src);
        Object.assign(dst.style, { position: "relative", top: `${dy}px`, left: `${dx}px`, bottom: "auto", right: "auto" });
      }
      if ((src.scrollTop || src.scrollLeft) && src !== document.scrollingElement) {
        dst.style.overflow = "hidden";
        for (const child of dst.children) child.style.translate = `${-src.scrollLeft}px ${-src.scrollTop}px`;
      }
      if (src instanceof HTMLInputElement) {
        if (src.type === "checkbox" || src.type === "radio") dst.toggleAttribute("checked", src.checked);
        else dst.setAttribute("value", src.value);
      } else if (src instanceof HTMLTextAreaElement) {
        dst.textContent = src.value;
      } else if (src instanceof HTMLSelectElement) {
        [...dst.options].forEach((option, n) => option.toggleAttribute("selected", src.options[n]?.selected));
      } else if (src instanceof HTMLCanvasElement) {
        try {
          const img = document.createElement("img");
          img.src = src.toDataURL();
          // keep the canvas's class, id and any position set above: a fixed backdrop would otherwise sit in the
          // flow and push the whole page down
          if (src.id) img.id = src.id;
          if (src.className) img.className = src.className;
          img.style.cssText = `${dst.style.cssText};width:${src.offsetWidth}px;height:${src.offsetHeight}px`;
          dst.replaceWith(img);
        } catch (error) {
          // A canvas drawn from another site stays blank.
        }
      } else if (src instanceof HTMLImageElement && src.currentSrc && !src.currentSrc.startsWith("data:")) {
        waits.push(fetch(src.currentSrc).then((r) => r.blob()).then(asDataUrl)
          .then((url) => dst.setAttribute("src", url)).catch(() => dst.removeAttribute("src")));
      }
    });
    await Promise.all(waits);
    body.querySelectorAll("[data-hob-gone]").forEach((node) => node.remove());
    const wrap = document.createElement("div");
    wrap.className = `x-body ${document.body.className}`.trim();
    wrap.style.cssText = "position:relative;margin:0;min-height:100%";
    wrap.append(...body.childNodes);
    return wrap;
  }

  function theme() {
    const chosen = document.documentElement.dataset.theme;
    if (chosen) return chosen;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  async function drawRegion(rect) {
    const sx = window.scrollX;
    const sy = window.scrollY;
    const W = document.documentElement.clientWidth;
    const H = Math.ceil(rect.y + rect.h + sy) + 2;
    const wrap = await copyPage();
    const page = new XMLSerializer().serializeToString(wrap);
    const html = document.documentElement;
    // `style` too: apps often keep their colors and fonts as CSS variables on <html>
    const attrs = [...html.attributes].filter((a) => /^(class|lang|dir|style|data-[\w-]+)$/.test(a.name))
      .map((a) => ` ${a.name}="${a.value.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`).join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"${attrs}>`
      + `<style><![CDATA[${pageCss()}]]></style>`
      + `<foreignObject x="0" y="0" width="${W}" height="${H}">${page}</foreignObject></svg>`;
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await img.decode();
    const scale = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (rect.w * rect.h)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(rect.w * scale);
    canvas.height = Math.round(rect.h * scale);
    const ctx = canvas.getContext("2d");
    const bg = getComputedStyle(document.body).backgroundColor;
    ctx.fillStyle = bg && bg !== "rgba(0, 0, 0, 0)" ? bg : getComputedStyle(html).backgroundColor || "#fff";
    if (ctx.fillStyle === "rgba(0, 0, 0, 0)") ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.drawImage(img, -(rect.x + sx), -(rect.y + sy), W, H);
    strokeAll(ctx);
    return canvas.toDataURL("image/png");
  }

  // The words under the frame, so a review has them even without a picture. Only text that shows counts.
  function textUnder(rect) {
    const parts = [];
    let total = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (node.nodeValue.trim() && !node.parentElement?.closest(SKIP)
        ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    const range = document.createRange();
    const shows = (node, r) => {
      const left = Math.max(r.left, rect.x);
      const right = Math.min(r.right, rect.x + rect.w);
      const top = Math.max(r.top, rect.y);
      const bottom = Math.min(r.bottom, rect.y + rect.h);
      if (right <= left || bottom <= top) return false;
      const spot = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      const parent = node.parentElement;
      return !!spot && (spot === parent || parent.contains(spot) || spot.contains(parent));
    };
    while (walker.nextNode() && total < 4000) {
      const node = walker.currentNode;
      range.selectNodeContents(node);
      if ([...range.getClientRects()].some((r) => r.width && r.height && shows(node, r))) {
        const text = node.nodeValue.replace(/\s+/g, " ").trim();
        parts.push(text);
        total += text.length + 1;
      }
    }
    return parts.join(" ").slice(0, 4000);
  }

  async function saveShot(mark) {
    if (!box || busy) return;
    busy = true;
    lock(true);
    shotStatus.textContent = "Saving…";
    await backToFramed();
    const rect = { ...box };
    host.style.display = "none";                  // out of the way of the page's own hit-testing while reading it
    const spot = document.elementFromPoint(rect.x + rect.w / 2, rect.y + rect.h / 2);
    const section = sectionOf(spot);
    const text = textUnder(rect);
    host.style.display = "";
    let image = null;
    let drawn = "drawn";
    try {
      image = await drawRegion(rect);
    } catch (error) {
      drawn = `not drawn: ${error.name || "error"}`;
    }
    const entry = { kind: "shot", mark, note: shotNote.value, text, section, image,
      context: { viewport: [window.innerWidth, window.innerHeight], region: Object.values(rect).map(Math.round),
        scroll: [Math.round(window.scrollX), Math.round(window.scrollY)], theme: theme(), dpr: window.devicePixelRatio || 1,
        picture: drawn, markup: strokes.length, url: location.href.slice(0, 500), agent: navigator.userAgent.slice(0, 160) } };
    try {
      await save(entry).catch((error) => {
        if (!entry.image) throw error;           // a picture too big: keep the words and the comment
        entry.image = null;
        entry.context.picture = `dropped: ${error.message}`;
        drawn = "dropped";
        return save(entry);
      });
      loadOpen();
      if (drawn === "drawn") closeShot();
      else {
        shotStatus.textContent = "Saved without a picture (this browser couldn't draw the page). Text and comment kept.";
        setTimeout(closeShot, 4000);
      }
    } catch (error) {
      shotStatus.textContent = error.message;
      lock(false);
    } finally {
      busy = false;
    }
  }

  // ------------------------------------------------------------------------------------------- start up ---
  window.hob = { open: () => togglePanel(true), screenshot: () => openShot(), endpoint: ENDPOINT, count: null,
    highlight: ({ text, section, note } = {}) => showHighlight({ text, section }, note), dock: (where) => setDock(where, true) };
  window.fixbox = window.hob;                         // the old name, for buttons wired before the rename
  const start = () => {
    mount();
    setDock(storedDock(), false);
    loadOpen();
    new MutationObserver(mount).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["open"] });
    // An app that draws its header late, or redraws it, gets the button back (or Header back in the panel's row).
    new MutationObserver(() => {
      const want = storedDock();
      if (BUTTON && want === "header" && (dock !== "header" || !dockHost.isConnected)) setDock(want, false);
    }).observe(document.body, { childList: true, subtree: true });
  };
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();
