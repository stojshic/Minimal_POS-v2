/* themes/theme_switcher.js
 * Shared theme system for all MinimalPOS mockups.
 * Include as last <script> in <body>. Injects dev panel into the page automatically.
 */
(function () {

  // ── Theme data ──────────────────────────────────────────────────────────────
  const THEMES = [
    { id:"olive-garden-feast", name:"Olive Garden Feast",
      swatches:["#4d5e1a","#6b7c22","#f4f0d2","#c07c30","#9c5818"],
      vars:{"--topbar-bg":"#4d5e1a","--sidebar-bg":"#3a4812","--main-bg":"#f4f0d2","--card-bg":"#fefcf0","--cart-header-bg":"#ede9c4","--cart-item-bg":"#ede9c4","--cart-item-hover":"#e2dcb4","--bg-subtle":"#e6e2be","--color-primary":"#6b7c22","--color-primary-dk":"#4d5e1a","--color-accent":"#9c5818","--color-highlight":"#c07c30","--color-on-dark":"#f4f0d2","--color-text-main":"#3a3010","--color-text-muted":"#7a7040","--color-text-faint":"#a89c68","--color-border":"#d4cc9a","--color-border-lt":"#e6e2be","--border-focus":"#6b7c22","--btn-cash-bg":"#6b7c22","--btn-cash-hover":"#556018","--btn-card-bg":"#9c5818","--btn-card-hover":"#7a4010","--nav-inactive":"#6a7830","--nav-hover-bg":"rgba(244,240,210,0.08)","--nav-hover-col":"#a0b058","--shadow-sm":"0 1px 4px rgba(77,94,26,0.12)","--shadow-hover":"0 6px 18px rgba(107,124,34,0.24)","--shadow-top":"0 2px 10px rgba(77,94,26,0.45)"} },

    { id:"fiery-ocean", name:"Fiery Ocean",
      swatches:["#781018","#c01828","#f4f0d2","#0a3048","#587898"],
      vars:{"--topbar-bg":"#0a3048","--sidebar-bg":"#071e30","--main-bg":"#f4f0d2","--card-bg":"#fefcf0","--cart-header-bg":"#ede9c4","--cart-item-bg":"#ede9c4","--cart-item-hover":"#e2dcb4","--bg-subtle":"#e6e2be","--color-primary":"#c01828","--color-primary-dk":"#781018","--color-accent":"#0a3048","--color-highlight":"#587898","--color-on-dark":"#f4f0d2","--color-text-main":"#1a1008","--color-text-muted":"#6a5840","--color-text-faint":"#9a8868","--color-border":"#d4c8a0","--color-border-lt":"#e6e0c0","--border-focus":"#c01828","--btn-cash-bg":"#c01828","--btn-cash-hover":"#900f1c","--btn-card-bg":"#587898","--btn-card-hover":"#3a5878","--nav-inactive":"#2a5878","--nav-hover-bg":"rgba(244,240,210,0.08)","--nav-hover-col":"#88a8c8","--shadow-sm":"0 1px 4px rgba(10,48,72,0.12)","--shadow-hover":"0 6px 18px rgba(192,24,40,0.20)","--shadow-top":"0 2px 10px rgba(10,48,72,0.50)"} },

    { id:"ocean-sunset", name:"Ocean Sunset",
      swatches:["#0c1c10","#0c8878","#4cb898","#e8a818","#c04820"],
      vars:{"--topbar-bg":"#0c1c10","--sidebar-bg":"#070f08","--main-bg":"#f0faf8","--card-bg":"#ffffff","--cart-header-bg":"#e0f5f0","--cart-item-bg":"#e0f5f0","--cart-item-hover":"#c8ece4","--bg-subtle":"#d0ede6","--color-primary":"#0c8878","--color-primary-dk":"#0c1c10","--color-accent":"#c04820","--color-highlight":"#e8a818","--color-on-dark":"#e8f8f4","--color-text-main":"#0c2018","--color-text-muted":"#4a7868","--color-text-faint":"#80a898","--color-border":"#b0dcd4","--color-border-lt":"#d0ede6","--border-focus":"#0c8878","--btn-cash-bg":"#0c8878","--btn-cash-hover":"#086858","--btn-card-bg":"#c04820","--btn-card-hover":"#983810","--nav-inactive":"#1a5848","--nav-hover-bg":"rgba(232,248,244,0.08)","--nav-hover-col":"#4cb898","--shadow-sm":"0 1px 4px rgba(12,28,16,0.12)","--shadow-hover":"0 6px 18px rgba(12,136,120,0.22)","--shadow-top":"0 2px 10px rgba(12,28,16,0.50)"} },

    { id:"refreshing-summer-fun", name:"Refreshing Summer Fun",
      swatches:["#88b4d8","#28a8c8","#0a3848","#e8a820","#e87820"],
      vars:{"--topbar-bg":"#0a3848","--sidebar-bg":"#062430","--main-bg":"#eef7fc","--card-bg":"#ffffff","--cart-header-bg":"#ddf0f8","--cart-item-bg":"#ddf0f8","--cart-item-hover":"#c8e8f4","--bg-subtle":"#cce6f2","--color-primary":"#28a8c8","--color-primary-dk":"#0a3848","--color-accent":"#e87820","--color-highlight":"#e8a820","--color-on-dark":"#eef7fc","--color-text-main":"#0a2030","--color-text-muted":"#486878","--color-text-faint":"#7898a8","--color-border":"#b0d8ec","--color-border-lt":"#d0ecf8","--border-focus":"#28a8c8","--btn-cash-bg":"#28a8c8","--btn-cash-hover":"#1888a8","--btn-card-bg":"#e87820","--btn-card-hover":"#c85f10","--nav-inactive":"#2a6888","--nav-hover-bg":"rgba(238,247,252,0.08)","--nav-hover-col":"#88b4d8","--shadow-sm":"0 1px 4px rgba(10,56,72,0.12)","--shadow-hover":"0 6px 18px rgba(40,168,200,0.22)","--shadow-top":"0 2px 10px rgba(10,56,72,0.50)"} },

    { id:"golden-summer-fields", name:"Golden Summer Fields",
      swatches:["#8a9868","#aec088","#f4f0d2","#d4b068","#b88038"],
      vars:{"--topbar-bg":"#6a5020","--sidebar-bg":"#503c10","--main-bg":"#f4f0d2","--card-bg":"#fefcf0","--cart-header-bg":"#ede8c0","--cart-item-bg":"#ede8c0","--cart-item-hover":"#e0d8a8","--bg-subtle":"#e6e0b8","--color-primary":"#8a9868","--color-primary-dk":"#6a5020","--color-accent":"#b88038","--color-highlight":"#d4b068","--color-on-dark":"#f4f0d2","--color-text-main":"#3c3010","--color-text-muted":"#7a7040","--color-text-faint":"#a89c68","--color-border":"#d4c890","--color-border-lt":"#e6e0b8","--border-focus":"#8a9868","--btn-cash-bg":"#8a9868","--btn-cash-hover":"#6e7c50","--btn-card-bg":"#b88038","--btn-card-hover":"#906020","--nav-inactive":"#806838","--nav-hover-bg":"rgba(244,240,210,0.08)","--nav-hover-col":"#aec088","--shadow-sm":"0 1px 4px rgba(106,80,32,0.12)","--shadow-hover":"0 6px 18px rgba(138,152,104,0.22)","--shadow-top":"0 2px 10px rgba(106,80,32,0.45)"} },

    { id:"soft-sand", name:"Soft Sand",
      swatches:["#f0ece8","#d8d0c8","#c8b8a8","#bca898","#b09080"],
      vars:{"--topbar-bg":"#6a5448","--sidebar-bg":"#503c30","--main-bg":"#f0ece8","--card-bg":"#faf8f5","--cart-header-bg":"#e8e0d8","--cart-item-bg":"#e8e0d8","--cart-item-hover":"#ddd4c8","--bg-subtle":"#e2d8d0","--color-primary":"#b09080","--color-primary-dk":"#6a5448","--color-accent":"#8a6858","--color-highlight":"#c8b8a8","--color-on-dark":"#f0ece8","--color-text-main":"#3c2c20","--color-text-muted":"#7a6858","--color-text-faint":"#a89888","--color-border":"#d0c4b8","--color-border-lt":"#e2d8d0","--border-focus":"#b09080","--btn-cash-bg":"#8a6858","--btn-cash-hover":"#6a5040","--btn-card-bg":"#b09080","--btn-card-hover":"#907060","--nav-inactive":"#806858","--nav-hover-bg":"rgba(240,236,232,0.08)","--nav-hover-col":"#c8b8a8","--shadow-sm":"0 1px 4px rgba(106,84,72,0.12)","--shadow-hover":"0 6px 18px rgba(176,144,128,0.22)","--shadow-top":"0 2px 10px rgba(106,84,72,0.45)"} },

    { id:"ocean-blue-serenity", name:"Ocean Blue Serenity",
      swatches:["#0c1858","#1838a8","#1ab8d8","#78d8e8","#c8eef8"],
      vars:{"--topbar-bg":"#0c1858","--sidebar-bg":"#080f3c","--main-bg":"#eef8fc","--card-bg":"#ffffff","--cart-header-bg":"#daf0f8","--cart-item-bg":"#daf0f8","--cart-item-hover":"#c0e8f4","--bg-subtle":"#cce8f4","--color-primary":"#1ab8d8","--color-primary-dk":"#0c1858","--color-accent":"#1838a8","--color-highlight":"#78d8e8","--color-on-dark":"#c8eef8","--color-text-main":"#0c1838","--color-text-muted":"#4068a0","--color-text-faint":"#7098c0","--color-border":"#a8d8f0","--color-border-lt":"#cce8f8","--border-focus":"#1ab8d8","--btn-cash-bg":"#1ab8d8","--btn-cash-hover":"#0898b8","--btn-card-bg":"#1838a8","--btn-card-hover":"#102888","--nav-inactive":"#203878","--nav-hover-bg":"rgba(200,238,248,0.08)","--nav-hover-col":"#78d8e8","--shadow-sm":"0 1px 4px rgba(12,24,88,0.14)","--shadow-hover":"0 6px 18px rgba(26,184,216,0.24)","--shadow-top":"0 2px 10px rgba(12,24,88,0.50)"} },

    { id:"earthy-forest-hues", name:"Earthy Forest Hues",
      swatches:["#d8d0bc","#9ab078","#587848","#385028","#203018"],
      vars:{"--topbar-bg":"#203018","--sidebar-bg":"#141e0e","--main-bg":"#f0ece0","--card-bg":"#faf8f0","--cart-header-bg":"#e4dec8","--cart-item-bg":"#e4dec8","--cart-item-hover":"#d8d0b4","--bg-subtle":"#dcd4bc","--color-primary":"#587848","--color-primary-dk":"#203018","--color-accent":"#385028","--color-highlight":"#9ab078","--color-on-dark":"#d8d0bc","--color-text-main":"#1c2810","--color-text-muted":"#587040","--color-text-faint":"#8a9c68","--color-border":"#c4bc98","--color-border-lt":"#dcd4bc","--border-focus":"#587848","--btn-cash-bg":"#587848","--btn-cash-hover":"#405a30","--btn-card-bg":"#385028","--btn-card-hover":"#283818","--nav-inactive":"#3a5828","--nav-hover-bg":"rgba(216,208,188,0.08)","--nav-hover-col":"#9ab078","--shadow-sm":"0 1px 4px rgba(32,48,24,0.12)","--shadow-hover":"0 6px 18px rgba(88,120,72,0.22)","--shadow-top":"0 2px 10px rgba(32,48,24,0.50)"} },

    { id:"pastel-dreamland", name:"Pastel Dreamland Adventure",
      swatches:["#c8a0d8","#e890b8","#e868a8","#f8c8d8","#a8c8f0"],
      vars:{"--topbar-bg":"#4a2060","--sidebar-bg":"#320a48","--main-bg":"#fdf0f8","--card-bg":"#ffffff","--cart-header-bg":"#fce0f0","--cart-item-bg":"#fce0f0","--cart-item-hover":"#f8c8e4","--bg-subtle":"#f8d0e8","--color-primary":"#e868a8","--color-primary-dk":"#4a2060","--color-accent":"#c8a0d8","--color-highlight":"#a8c8f0","--color-on-dark":"#fdf0f8","--color-text-main":"#38083c","--color-text-muted":"#905880","--color-text-faint":"#b890a8","--color-border":"#f0b8d8","--color-border-lt":"#fcd8ec","--border-focus":"#e868a8","--btn-cash-bg":"#e868a8","--btn-cash-hover":"#c84888","--btn-card-bg":"#c8a0d8","--btn-card-hover":"#a878c0","--nav-inactive":"#804088","--nav-hover-bg":"rgba(253,240,248,0.08)","--nav-hover-col":"#e890b8","--shadow-sm":"0 1px 4px rgba(74,32,96,0.12)","--shadow-hover":"0 6px 18px rgba(232,104,168,0.24)","--shadow-top":"0 2px 10px rgba(74,32,96,0.45)"} },

    { id:"rustic-earthy-tones", name:"Rustic Earthy Tones",
      swatches:["#8a5830","#e8c8b0","#5a6830","#404830"],
      vars:{"--topbar-bg":"#404830","--sidebar-bg":"#2c3020","--main-bg":"#f5ede0","--card-bg":"#fdf7f0","--cart-header-bg":"#ecddc8","--cart-item-bg":"#ecddc8","--cart-item-hover":"#e0ceb4","--bg-subtle":"#e6d4b8","--color-primary":"#5a6830","--color-primary-dk":"#404830","--color-accent":"#8a5830","--color-highlight":"#c49060","--color-on-dark":"#f5ede0","--color-text-main":"#2c2010","--color-text-muted":"#7a6040","--color-text-faint":"#a88c68","--color-border":"#d4b888","--color-border-lt":"#e6d4b8","--border-focus":"#5a6830","--btn-cash-bg":"#5a6830","--btn-cash-hover":"#424e20","--btn-card-bg":"#8a5830","--btn-card-hover":"#6a4020","--nav-inactive":"#5a6040","--nav-hover-bg":"rgba(245,237,224,0.08)","--nav-hover-col":"#9aac68","--shadow-sm":"0 1px 4px rgba(64,72,48,0.12)","--shadow-hover":"0 6px 18px rgba(90,104,48,0.22)","--shadow-top":"0 2px 10px rgba(64,72,48,0.45)"} },

    { id:"ocean-breeze", name:"Ocean Breeze",
      swatches:["#080e30","#102858","#08a8d0","#78d0e8","#b8e8f8"],
      vars:{"--topbar-bg":"#080e30","--sidebar-bg":"#040820","--main-bg":"#edf8fc","--card-bg":"#ffffff","--cart-header-bg":"#d8f0f8","--cart-item-bg":"#d8f0f8","--cart-item-hover":"#bce8f4","--bg-subtle":"#cce8f4","--color-primary":"#08a8d0","--color-primary-dk":"#080e30","--color-accent":"#102858","--color-highlight":"#78d0e8","--color-on-dark":"#b8e8f8","--color-text-main":"#080e28","--color-text-muted":"#306888","--color-text-faint":"#6098b0","--color-border":"#a0d8f0","--color-border-lt":"#cce8f8","--border-focus":"#08a8d0","--btn-cash-bg":"#08a8d0","--btn-cash-hover":"#0688a8","--btn-card-bg":"#102858","--btn-card-hover":"#081840","--nav-inactive":"#183868","--nav-hover-bg":"rgba(184,232,248,0.08)","--nav-hover-col":"#78d0e8","--shadow-sm":"0 1px 4px rgba(8,14,48,0.14)","--shadow-hover":"0 6px 18px rgba(8,168,208,0.26)","--shadow-top":"0 2px 10px rgba(8,14,48,0.55)"} },

    { id:"autumn-harvest", name:"Autumn Harvest",
      swatches:["#700818","#b89040","#502808","#985020","#f0e8b0"],
      vars:{"--topbar-bg":"#502808","--sidebar-bg":"#381800","--main-bg":"#fdf5d8","--card-bg":"#fffdf0","--cart-header-bg":"#f0e8b0","--cart-item-bg":"#f0e8b0","--cart-item-hover":"#e4d898","--bg-subtle":"#e8dea0","--color-primary":"#985020","--color-primary-dk":"#502808","--color-accent":"#700818","--color-highlight":"#b89040","--color-on-dark":"#f0e8b0","--color-text-main":"#2c1400","--color-text-muted":"#7a5030","--color-text-faint":"#a87850","--color-border":"#d8c870","--color-border-lt":"#e8dea0","--border-focus":"#985020","--btn-cash-bg":"#985020","--btn-cash-hover":"#783808","--btn-card-bg":"#700818","--btn-card-hover":"#500008","--nav-inactive":"#7a4028","--nav-hover-bg":"rgba(240,232,176,0.08)","--nav-hover-col":"#b89040","--shadow-sm":"0 1px 4px rgba(80,40,8,0.14)","--shadow-hover":"0 6px 18px rgba(152,80,32,0.24)","--shadow-top":"0 2px 10px rgba(80,40,8,0.50)"} },

    { id:"sunny-beach-day", name:"Sunny Beach Day",
      swatches:["#186858","#28a880","#d8b030","#e87060","#c03828"],
      vars:{"--topbar-bg":"#186858","--sidebar-bg":"#0e4838","--main-bg":"#f0faf5","--card-bg":"#ffffff","--cart-header-bg":"#daf5ea","--cart-item-bg":"#daf5ea","--cart-item-hover":"#c0ecd8","--bg-subtle":"#cce8d8","--color-primary":"#28a880","--color-primary-dk":"#186858","--color-accent":"#e87060","--color-highlight":"#d8b030","--color-on-dark":"#f0faf5","--color-text-main":"#0c2c20","--color-text-muted":"#3a7858","--color-text-faint":"#6aa888","--color-border":"#a0d8c0","--color-border-lt":"#cce8d8","--border-focus":"#28a880","--btn-cash-bg":"#28a880","--btn-cash-hover":"#1a8860","--btn-card-bg":"#e87060","--btn-card-hover":"#c85040","--nav-inactive":"#207858","--nav-hover-bg":"rgba(240,250,245,0.08)","--nav-hover-col":"#6ad8a8","--shadow-sm":"0 1px 4px rgba(24,104,88,0.12)","--shadow-hover":"0 6px 18px rgba(40,168,128,0.22)","--shadow-top":"0 2px 10px rgba(24,104,88,0.48)"} },

    { id:"earthy-tones", name:"Earthy Tones",
      swatches:["#e0b0a8","#ecdcc8","#d0c8b8","#a8a880","#506060"],
      vars:{"--topbar-bg":"#506060","--sidebar-bg":"#384848","--main-bg":"#f5ede8","--card-bg":"#fdf8f5","--cart-header-bg":"#ecdcc8","--cart-item-bg":"#ecdcc8","--cart-item-hover":"#e0ccb4","--bg-subtle":"#e6d4bc","--color-primary":"#a8a880","--color-primary-dk":"#506060","--color-accent":"#e0b0a8","--color-highlight":"#d0c8b8","--color-on-dark":"#f5ede8","--color-text-main":"#2c2820","--color-text-muted":"#706858","--color-text-faint":"#a09080","--color-border":"#d0c4a8","--color-border-lt":"#e6d4bc","--border-focus":"#a8a880","--btn-cash-bg":"#a8a880","--btn-cash-hover":"#888860","--btn-card-bg":"#506060","--btn-card-hover":"#384848","--nav-inactive":"#607070","--nav-hover-bg":"rgba(245,237,232,0.08)","--nav-hover-col":"#a8a880","--shadow-sm":"0 1px 4px rgba(80,96,96,0.12)","--shadow-hover":"0 6px 18px rgba(168,168,128,0.22)","--shadow-top":"0 2px 10px rgba(80,96,96,0.45)"} },

    { id:"soft-pink-delight", name:"Soft Pink Delight",
      swatches:["#f8c8d8","#f498b8","#e04898","#f8f0f4","#c01870"],
      vars:{"--topbar-bg":"#880848","--sidebar-bg":"#600030","--main-bg":"#fef0f6","--card-bg":"#ffffff","--cart-header-bg":"#fce0ee","--cart-item-bg":"#fce0ee","--cart-item-hover":"#f8c8e2","--bg-subtle":"#fad0e8","--color-primary":"#e04898","--color-primary-dk":"#880848","--color-accent":"#c01870","--color-highlight":"#f498b8","--color-on-dark":"#fef0f6","--color-text-main":"#380828","--color-text-muted":"#9a4878","--color-text-faint":"#c888a8","--color-border":"#f0b0d0","--color-border-lt":"#fad0e8","--border-focus":"#e04898","--btn-cash-bg":"#e04898","--btn-cash-hover":"#c02878","--btn-card-bg":"#c01870","--btn-card-hover":"#980050","--nav-inactive":"#a02858","--nav-hover-bg":"rgba(254,240,246,0.08)","--nav-hover-col":"#f498b8","--shadow-sm":"0 1px 4px rgba(136,8,72,0.12)","--shadow-hover":"0 6px 18px rgba(224,72,152,0.24)","--shadow-top":"0 2px 10px rgba(136,8,72,0.48)"} },
  ];

  // ── Dev panel CSS ───────────────────────────────────────────────────────────
  const CSS = `
    #dev-tool {
      position: fixed; bottom: 20px; right: 20px; z-index: 9999;
      display: flex; flex-direction: column; align-items: flex-end; gap: 8px;
      font-family: -apple-system, 'Segoe UI', monospace;
    }
    .dev-panel {
      background: #18181b; border: 1px solid #3f3f46; border-radius: 16px;
      padding: 16px; width: 360px; max-height: 480px;
      box-shadow: 0 24px 48px rgba(0,0,0,0.55);
      display: none; flex-direction: column; gap: 10px; overflow: hidden;
    }
    .dev-panel.open { display: flex; }
    .dev-panel-header {
      display: flex; align-items: center; justify-content: space-between; flex-shrink: 0;
    }
    .dev-panel-left { display: flex; align-items: center; gap: 8px; }
    .dev-panel-title { font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #71717a; }
    .dev-badge { font-size: 10px; background: #7c3aed; color: #ede9fe; padding: 2px 7px; border-radius: 4px; font-weight: 600; }
    .dev-close { background: none; border: none; color: #52525b; font-size: 16px; cursor: pointer; line-height: 1; }
    .dev-close:hover { color: #a1a1aa; }
    .theme-grid {
      display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; overflow-y: auto;
    }
    .theme-grid::-webkit-scrollbar { width: 4px; }
    .theme-grid::-webkit-scrollbar-thumb { background: #3f3f46; border-radius: 2px; }
    .theme-card {
      display: flex; flex-direction: column; gap: 6px;
      padding: 9px 8px; border-radius: 10px; cursor: pointer;
      border: 1.5px solid #27272a; background: #1c1c1e;
      transition: all 0.15s; position: relative;
    }
    .theme-card:hover { border-color: #7c3aed; background: #27272a; }
    .theme-card.active { border-color: #7c3aed; background: #2e1065; }
    .theme-swatches { display: flex; gap: 2px; }
    .theme-swatches span { flex: 1; height: 20px; border-radius: 4px; display: block; border: 1px solid rgba(255,255,255,0.08); }
    .theme-name { font-size: 10px; font-weight: 600; color: #e4e4e7; line-height: 1.2; }
    .theme-check { position: absolute; top: 5px; right: 6px; color: #a78bfa; font-weight: 700; font-size: 11px; display: none; }
    .theme-card.active .theme-check { display: block; }
    .dev-toggle-btn {
      background: #18181b; border: 1px solid #3f3f46; color: #a1a1aa; border-radius: 10px;
      padding: 8px 14px; font-size: 12px; font-weight: 600; cursor: pointer;
      display: flex; align-items: center; gap: 6px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.4); font-family: inherit; transition: all 0.15s;
    }
    .dev-toggle-btn:hover { border-color: #7c3aed; color: #c4b5fd; }
    .dev-dot { width: 7px; height: 7px; border-radius: 50%; background: #7c3aed; box-shadow: 0 0 6px #7c3aed; }
  `;

  // ── Build & inject dev panel ────────────────────────────────────────────────
  function createDevTool() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    const wrapper = document.createElement('div');
    wrapper.id = 'dev-tool';
    wrapper.innerHTML = `
      <div class="dev-panel" id="dev-panel">
        <div class="dev-panel-header">
          <div class="dev-panel-left">
            <span class="dev-panel-title">Teme</span>
            <span class="dev-badge">DEV PREVIEW</span>
          </div>
          <button class="dev-close" onclick="toggleDev()">✕</button>
        </div>
        <div class="theme-grid" id="theme-grid"></div>
      </div>
      <button class="dev-toggle-btn" onclick="toggleDev()">
        <span class="dev-dot"></span> Promeni temu
      </button>`;
    document.body.appendChild(wrapper);

    const grid = document.getElementById('theme-grid');
    THEMES.forEach(function(t) {
      const card = document.createElement('div');
      card.className = 'theme-card';
      card.id = 'tc-' + t.id;
      card.onclick = function() { setTheme(t.id); };
      card.innerHTML =
        '<div class="theme-swatches">' +
        t.swatches.map(function(c) { return '<span style="background:' + c + '"></span>'; }).join('') +
        '</div>' +
        '<div class="theme-name">' + t.name + '</div>' +
        '<div class="theme-check">✓</div>';
      grid.appendChild(card);
    });
  }

  // ── Public API ──────────────────────────────────────────────────────────────
  window.setTheme = function setTheme(id) {
    const theme = THEMES.find(function(t) { return t.id === id; });
    if (!theme) return;
    const root = document.documentElement;
    Object.keys(theme.vars).forEach(function(k) { root.style.setProperty(k, theme.vars[k]); });
    localStorage.setItem('pos-theme', id);
    document.querySelectorAll('.theme-card').forEach(function(c) { c.classList.remove('active'); });
    const card = document.getElementById('tc-' + id);
    if (card) card.classList.add('active');
  };

  window.toggleDev = function toggleDev() {
    document.getElementById('dev-panel').classList.toggle('open');
  };

  // ── Init ────────────────────────────────────────────────────────────────────
  function init() {
    createDevTool();
    window.setTheme(localStorage.getItem('pos-theme') || 'olive-garden-feast');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
