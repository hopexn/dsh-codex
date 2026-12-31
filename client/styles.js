const css = `
.dscx {
  --base:var(--dsw-alias-bg-base,#fff);
  --card:var(--dsw-alias-bg-layer-1,#fff);
  --ink:var(--dsw-alias-label-primary,#232631);
  --sub:var(--dsw-alias-label-secondary,#4d5463);
  --muted:var(--dsw-alias-label-tertiary,#727887);
  --line:var(--dsw-alias-border-l2,#1c2a411a);
  --soft:color-mix(in srgb,var(--ink) 4%,transparent);
  --row-hover:var(--dsw-alias-interactive-bg-hover,var(--soft));
  --row-radius:var(--dsw-radius-md,8px);
  --violet:#8251ed; --accent:#3569dc; --green:#07856e; --amber:#b76a11; --red:#c63e4c;
  --blue-bg:color-mix(in srgb,var(--accent) 8%,transparent);
  --shadow:0 8px 30px -8px #1c2d5c16,0 2px 6px #13285b07;
  --mono:var(--ds-font-family-code,monospace);
  --content:min(740px,92%); --gutter:clamp(12px,2cqw,26px);
  flex:1; display:flex; flex-direction:column; position:relative; isolation:isolate;
  min-width:0; width:100%; height:100%; min-height:0; overflow:hidden; container:cx / size;
  background:var(--base); color:var(--ink); font:var(--dsw-font-xs-13,inherit); line-height:1.6;
  text-align:left
}
body[data-ds-dark-theme] .dscx {
  --violet:#bc99ff; --accent:#98adff; --green:#63cdb6; --amber:#f1b563; --red:#ff9096;
  --shadow:0 10px 32px #0002,0 2px 6px #0001
}
.dscx *:not(:where([data-cx-ui] *)) { box-sizing:border-box }
.dscx :is(button,input,textarea):not(:where([data-cx-ui] *)) { margin:0; padding:0; border:0; background:none; border-radius:0; color:inherit; font:inherit; min-width:0 }
.dscx button:not(:where([data-cx-ui] *)) { display:inline-flex; align-items:center; justify-content:center; gap:7px; cursor:pointer; border-radius:9px; text-align:left; line-height:1.45; white-space:nowrap }
.dscx button:disabled:not(:where([data-cx-ui] *)) { cursor:default }
.dscx :is(button,summary):focus-visible:not(:where([data-cx-ui] *)) { outline:2px solid var(--accent); outline-offset:2px }
.dscx button:enabled:hover:not(:where([data-cx-ui] *)), .dscx button[aria-expanded=true]:not(:where([data-cx-ui] *)), .dscx summary:hover:not(:where([data-cx-ui] *)) { background:var(--soft); color:var(--ink) }
.dscx :is(input,textarea):focus:not(:where([data-cx-ui] *)) { outline:none }
.dscx :is(input,textarea)::placeholder { color:var(--muted); opacity:.88 }
.dscx svg:not(:where([data-cx-ui] *)) { flex:none; display:block }
.dscx .cx-crop { white-space:nowrap; text-overflow:ellipsis; overflow:hidden; min-width:0 }
.dscx .cx-flex { display:flex; align-items:center; min-width:0; gap:8px }
/* Keep related actions together. Long translations can grow the row. */
.dscx .cx-button-row { display:flex; min-width:0; max-width:100%; gap:8px }
.dscx div.cx-button-row button { flex-shrink:1; min-width:0; white-space:normal; overflow-wrap:anywhere; text-align:center }
.dscx .cx-button-row [data-cx-ui] button { height:auto; min-height:28px; padding-block:4px }
/* Web drawers reserve a separate row for the sidebar opener on global panels.
   Share it only while this panel supplies a bar, just like the conversation. */
html:not([data-platform]) [data-sidebar-drawer] [data-global-panel]:has(.dscx .cx-bar) { padding-top:0 }
.dscx .cx-bar { container:cxbar / inline-size; flex:none; padding:0 var(--gutter); height:58px; gap:6px; color:var(--sub); border-bottom:1px solid var(--line) }
html:not([data-platform]) [data-sidebar-drawer] [data-global-panel] .dscx .cx-bar { height:52px; padding-inline-start:var(--dsh-frame-leading-clearance,48px) }
[data-platform="darwin"] .dscx .cx-bar { padding-inline-start:max(var(--gutter),var(--dsh-frame-leading-clearance,0px)) }
.dscx .cx-brand { font-weight:620; color:var(--ink); font-size:1.22em; letter-spacing:-.3px; gap:8px; flex-shrink:0 }
.dscx .cx-slash { font-weight:300; color:var(--line); font-size:1.55em; margin-left:9px; user-select:none }
.dscx .cx-bar button { padding:8px; gap:6px }
.dscx .cx-project { font-weight:500; max-width:min(38%,360px); color:var(--sub) }
.dscx .cx-actions { margin-left:auto; flex-shrink:0; gap:3px }
.dscx .cx-actions .cx-top span:not(.cx-dot) { display:none }
.dscx .cx-native { display:flex; align-items:center; gap:2px; padding-left:7px; margin-left:5px; border-left:1px solid var(--line) }
.dscx .cx-native:empty {display:none}
.dscx .cx-bar .cx-project { flex-shrink:1; overflow:hidden; margin-inline-start:6px }
/* Let the title shrink before taking space from the toolbar. */
@container cxbar (max-width:530px) {
  .dscx .cx-bar :is(.cx-brand,.cx-slash) {display:none}
  .dscx .cx-bar .cx-project {container:cxproject / inline-size; flex:1; max-width:200px; margin:0; gap:4px}
  .dscx .cx-bar .cx-actions {gap:0}
  .dscx .cx-bar .cx-actions button {width:clamp(24px,10cqw - 5px,32px); height:32px; padding:0}
  .dscx .cx-native {gap:0;padding-left:4px;margin-left:3px}
}
@container cxbar (max-width:280px) {
  .dscx .cx-native {padding-left:0;margin-left:0;border:0}
}
@container cxproject (max-width:96px) {
  .dscx .cx-project svg {display:none}
}
@container cxproject (max-width:42px) {
  .dscx .cx-project .cx-crop {display:none}
}
.dscx button.cx-new { background:var(--ink); border-radius:11px; padding:8px 13px; color:var(--base); margin-left:5px }
.dscx button.cx-new:enabled:hover {background:color-mix(in srgb,var(--ink) 84%,var(--base));color:var(--base)}
.dscx .cx-workspace {display:flex;flex:1;min-height:0;position:relative}
.dscx .cx-brief { margin-block:12px; overflow-wrap:anywhere }
.dscx .cx-brief summary { cursor:pointer; color:var(--sub); font-size:.94em }
.dscx .cx-verification {margin:18px 0 10px;color:var(--sub);font-size:.93em}
.dscx .cx-verification summary {cursor:pointer}
.dscx .cx-verification div {white-space:pre-wrap;overflow-wrap:anywhere;padding:10px 0}
.dscx .cx-handoff-start {display:inline-flex;align-items:center;gap:8px;margin:0 0 8px 8px;flex-wrap:wrap}
.dscx .cx-handoff {border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin:10px 0 16px;display:grid;gap:10px;min-width:0}
.dscx .cx-handoff .cx-flex {flex-wrap:wrap}
.dscx .cx-split-proposal {display:grid;gap:8px;line-height:1.6;overflow-wrap:anywhere;background:var(--soft);padding:12px;border-radius:10px}
.dscx .cx-handoff .cx-crop,.dscx .cx-handoff small,.dscx .cx-handoff-start small {color:var(--muted);font-size:.9em}
.dscx .cx-parallel {width:100%;box-sizing:border-box;overflow-wrap:anywhere}
.dscx .cx-parallel button {max-width:100%;white-space:normal;overflow-wrap:anywhere}
.dscx .cx-integrated { flex-wrap:wrap; gap:10px; color:var(--sub); font-variant-numeric:tabular-nums }
.dscx .cx-handoff .cx-host-input {min-width:min(140px,100%)}
.dscx .cx-handoff > *, .dscx .cx-file-record > * {min-width:0}
.dscx .cx-file-record {display:grid;gap:6px;margin-block:10px;overflow-wrap:anywhere}
.dscx .cx-file-record pre {white-space:pre-wrap;max-height:40cqh;overflow:auto;padding:10px;background:var(--soft);border-radius:8px;margin:0}
.dscx .cx-handoff summary {cursor:pointer;color:var(--sub)}
.dscx .cx-handoff details div {white-space:pre-wrap;overflow-wrap:anywhere;max-height:210px;overflow:auto;margin-top:8px}
.dscx button.cx-review {padding:8px 12px;color:var(--accent);background:var(--blue-bg);margin-bottom:8px}
.dscx .cx-tabs {display:flex;gap:4px;background:var(--soft);padding:3px;border-radius:10px;margin:3px 3px 6px}
.dscx .cx-tabs button {flex:1;padding:6px;border-radius:8px;color:var(--muted)}
.dscx .cx-tabs button[aria-pressed=true]{color:var(--ink);background:var(--card);box-shadow:0 1px 4px #0001}
.dscx .cx-timeline-panel { display:flex; flex-direction:column; width:40%; min-width:320px; background:var(--base); border-inline-start:1px solid var(--line) }
.dscx .cx-timeline-panel > header { align-self:flex-end; margin:4px }
.dscx .cx-timeline-panel > div { flex:1; min-height:0; overflow:auto }
@container cx (max-width:768px) {
  .dscx .cx-timeline-panel { position:absolute; inset:0; z-index:10; width:100%; min-width:0 }
}
.dscx .cx-main { display:flex; flex:1; flex-direction:column; min-height:0 }
.dscx .cx-start { overflow:auto }
.dscx .cx-start::before,.dscx .cx-start::after { content:''; flex:1 0 18px }
.dscx .cx-start::after { flex-grow:1.48 }
.dscx .cx-welcome { text-align:center; margin:0 auto 26px; width:var(--content); flex:none }
.dscx .cx-mark { width:58px; height:auto; margin:0 auto 16px; color:var(--accent) }
.dscx .cx-welcome h1 { margin:0; font-size:clamp(1.6em,3.4cqw,2.18em); font-weight:580; letter-spacing:-.04em; line-height:1.35 }
.dscx .cx-templates { max-width:680px; margin:auto; display:grid; gap:14px; min-width:0; overflow-wrap:anywhere }
.dscx .cx-templates :is(section,label) { display:grid; gap:7px; min-width:0 }
.dscx .cx-templates section { padding:14px; border:1px solid var(--line); border-radius:14px }
.dscx .cx-templates .cx-flex { gap:6px; flex-wrap:wrap }
.dscx .cx-templates .cx-button-row { gap:6px }
.dscx .cx-templates .cx-button-row > button:first-child,
.dscx .cx-templates .cx-button-row > [data-cx-ui]:first-child button { flex-shrink:0; max-width:40% }
.dscx .cx-templates button { max-width:100%; white-space:normal; overflow-wrap:anywhere }
.dscx .cx-templates :is(pre,textarea) { margin:0; font:inherit; white-space:pre-wrap; overflow:auto; max-height:32vh; border:1px solid var(--line); border-radius:10px; padding:10px; width:100%; color:var(--ink); background:var(--soft) }
.dscx .cx-templates :is(input,textarea) { min-width:0; width:100% }
.dscx .cx-templates small { color:var(--sub) }
.dscx .cx-templates textarea:focus-visible,.dscx :is(.cx-integration,.cx-templates,.cx-handoff) input:focus-visible:not(:where([data-cx-ui] *)) { outline:2px solid var(--accent); outline-offset:2px }
.dscx .cx-templates.cx-commits section { gap:5px; padding:12px 0 0; border:0; border-top:1px solid var(--line); border-radius:0 }
.dscx .cx-commits time { margin-inline-end:auto; color:var(--sub) }
.dscx .cx-commits code,.dscx .cx-integration code { font:1em/1.6 var(--mono) }
.dscx .cx-history-images { display:grid; gap:5px; max-width:100%; min-width:0; justify-items:start }
.dscx .cx-history-images .cx-flex { flex-wrap:wrap; gap:4px }
.dscx .cx-history-images button { min-width:0; max-width:100% }
.dscx .cx-history-images img { max-width:100%; height:auto; max-height:30cqh; object-fit:contain; border-radius:var(--row-radius) }
.dscx .cx-quick { flex:none; width:var(--content); justify-content:center; flex-wrap:wrap; gap:8px; margin:5px auto 0 }
.dscx .cx-quick button { color:var(--sub); border:1px solid var(--line); border-radius:18px; padding:7px 13px; font-size:.95em }
.dscx .cx-quick button:enabled:hover { color:var(--accent); background:var(--blue-bg) }
.dscx .cx-quick svg { color:var(--accent) }
.dscx .cx-quick button:nth-child(2) svg { color:var(--violet) }
.dscx .cx-quick button:nth-child(3) svg { color:var(--green) }
@container cx (max-width:480px) {
  .dscx .cx-quick { gap:5px }
  .dscx .cx-quick button { font-size:min(.95em,3.4cqw); padding:7px 8px; gap:4px }
}
.dscx .cx-context { gap:3px; padding:6px 12px 26px; margin-bottom:-21px; background:var(--soft); border-radius:20px 20px 0 0; color:var(--sub) }
.dscx .cx-context button,.dscx .cx-computer { padding:6px 8px; gap:7px; min-height:30px }
.dscx .cx-computer { flex:none; white-space:nowrap }
.dscx .cx-context button { max-width:55%; color:var(--ink) }
.dscx .cx-context button.cx-more { flex:none; padding:6px; border-radius:50%; color:var(--sub) }
.dscx .cx-next-tree { margin-left:auto; padding:0 7px; color:var(--accent); white-space:nowrap }
.dscx .cx-context-label,.dscx .cx-context-note { color:var(--muted); padding:6px 10px; margin:0; font-size:.95em }
.dscx .cx-tree-toggle { padding:9px 10px; gap:11px }
.dscx .cx-tree-toggle>span:first-of-type { flex:1 }
.dscx .cx-branch span.cx-crop { max-width:63%; color:var(--sub) }
.dscx .cx-git .cx-option { padding-block:8px }
.dscx .cx-git .cx-manage-tree,.dscx .cx-open-folder { border-top:1px solid var(--line); border-radius:0 0 9px 9px }
.dscx .cx-open-folder { position:sticky; bottom:-7px; background:var(--card); color:var(--accent) }
@container cx (max-width:500px) {
  .dscx .cx-computer { display:none }
  .dscx .cx-context { padding-inline:6px }
}
.dscx .cx-input { flex:none; width:var(--content); margin:0 auto 16px }
.dscx .cx-box,.dscx .cx-questions {
  --dsw-elevation-stroke-color:transparent;
  --dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);
  border-radius:var(--dsw-radius-panel,22px);
  box-shadow:var(--dsw-elevation-soft,var(--shadow));
  border:1px solid var(--line); background:var(--dsw-specific-input-major,var(--card))
}
.dscx .cx-box {
  container:cxbox / inline-size; padding:10px 12px;
  transition:box-shadow .15s,border-color .15s
}
.dscx .cx-box:focus-within { border-color:color-mix(in srgb,var(--accent) 44%,transparent) }
.dscx .cx-box textarea { font-size:var(--dsh-content-font-size,14px); width:100%; display:block; padding:0 4px; resize:none; line-height:calc(24px + var(--dsh-content-font-delta,0px)); min-height:2lh; max-height:max(2lh,25cqh) }
@media (pointer:coarse) { .dscx .cx-box textarea { font-size:max(16px,var(--dsh-content-font-size,14px)) } }
.dscx :is(.cx-box,.cx-controls button,.cx-overlay,.cx-settings button,.cx-track,.cx-track input),.dscx .cx-track::before { corner-shape:round }
.dscx .cx-source { overflow:auto; font:var(--dsw-font-markdown-code-block,1em/1.8 var(--mono)); padding:10px 0; background:var(--soft); border-radius:12px; tab-size:4 }
.dscx .cx-source > div { min-width:100%; width:max-content }
.dscx .cx-source button { display:inline-block; width:7ch; margin-right:1em; color:var(--muted); text-align:right; user-select:none }
.dscx .cx-source-active { background:var(--blue-bg) }
.dscx .cx-source .cx-source-active button { color:var(--accent) }
.dscx .cx-source-actions { color:var(--sub); flex-wrap:wrap; margin-bottom:8px }
.dscx .cx-source-actions button { padding:5px 8px }
.dscx .cx-source-actions .cx-action { color:var(--accent); background:var(--blue-bg); border:none }
.dscx .cx-composer-top { margin:-2px 2px 9px; flex-wrap:wrap; gap:5px 12px }
.dscx .cx-mode { gap:10px; flex:1; flex-wrap:wrap }
.dscx .cx-mode button.cx-plan { flex:none; gap:5px; padding:0 9px; min-height:26px; border-radius:14px; font-size:1em; font-weight:500; background:var(--blue-bg); color:var(--accent) }
.dscx .cx-mode button.cx-plan:enabled:hover { background:color-mix(in srgb,var(--accent) 14%,transparent); color:var(--accent) }
.dscx .cx-mode-hint { color:var(--muted); font-size:.93em; line-height:1.4 }
.dscx .cx-follow { gap:6px; color:var(--sub); flex-wrap:wrap }
.dscx .cx-follow button { padding:3px 8px; height:auto; background:var(--soft); color:var(--ink); border-radius:var(--row-radius); font-size:.95em }
.dscx .cx-follow button:enabled:hover { color:var(--accent); background:var(--blue-bg) }
.dscx .cx-follow button:disabled { opacity:.55 }
@container cxbox (max-width:490px) {
  .dscx .cx-mode { flex-basis:100%; gap:5px 8px }
  .dscx .cx-mode-hint { flex:1 1 9em }
  .dscx .cx-mode+.cx-follow:has(button:disabled) { display:none }
}
.dscx .cx-controls { margin-top:12px; gap:4px }
.dscx .cx-start .cx-box textarea { min-height:3lh }
.dscx .cx-controls .cx-model { background:var(--soft) }
.dscx .cx-controls button:first-child { border:1px solid var(--line) }
.dscx .cx-controls button.cx-access { border-radius:8px }
.dscx .cx-controls button { height:32px; flex:none; padding:0 9px; border-radius:20px; gap:6px }
.dscx .cx-controls .cx-round { width:32px; padding:0 }
.dscx .cx-controls .cx-access { padding:0 6px; color:var(--sub) }
.dscx .cx-controls .cx-narrow { display:none }
.dscx .cx-controls .cx-write { color:var(--amber) }
.dscx .cx-controls .cx-meter { margin-left:auto; color:var(--muted) }
.dscx .cx-controls .cx-model { min-width:0; overflow:hidden; flex:0 1 auto; padding:0 8px }
.dscx .cx-controls .cx-model:is(:hover,[aria-expanded=true]) { background:color-mix(in srgb,var(--ink) 9%,transparent) }
.dscx .cx-controls .cx-strength { max-width:100%; overflow:hidden; text-overflow:ellipsis }
.dscx .cx-strength { flex:none; color:var(--violet) }
.dscx .cx-controls .cx-submit { margin-left:6px; padding:0; width:32px; height:32px; background:#3569dc; color:white }
.dscx .cx-controls .cx-submit:enabled:hover { background:#2355b3; color:white }
.dscx .cx-controls .cx-submit:disabled { background:color-mix(in srgb,var(--ink) 22%,var(--card)); color:var(--base) }
.dscx .cx-controls .cx-stop, .dscx .cx-controls .cx-stop:enabled:hover { background:var(--ink); color:var(--base) }
@container cxbox (max-width:420px) {
  .dscx .cx-controls { gap:1px }
  .dscx .cx-controls .cx-narrow { display:inline }
  .dscx .cx-controls .cx-wide,.dscx .cx-controls .cx-access svg { display:none }
  .dscx .cx-controls .cx-model { padding:0 8px; gap:4px }
}
@container cxbox (max-width:290px) {
  .dscx .cx-controls .cx-access:not(.cx-full) span { display:none }
  .dscx .cx-controls .cx-access:not(.cx-full) svg { display:block }
  .dscx .cx-controls:has(.cx-full) .cx-strength { display:none }
  .dscx .cx-controls .cx-strength { flex:0 0 auto; max-width:54px; overflow:hidden; text-overflow:ellipsis }
}
.dscx .cx-recent { flex:none; width:var(--content); margin:clamp(20px,5cqh,48px) auto 0; padding:0 5px 12px }
.dscx .cx-recent-head { margin:0 6px 4px 10px; justify-content:space-between; color:var(--sub); font-weight:500 }
.dscx .cx-recent-head button { gap:3px; padding:4px 6px }
.dscx .cx-recent-row { display:grid; width:100%; grid-template-columns:16px minmax(0,1fr) minmax(0,auto) auto; gap:8px; align-items:center; padding:6px 10px; border-radius:var(--row-radius) }
.dscx button.cx-recent-row:enabled:hover { background:var(--row-hover) }
.dscx .cx-recent-row>svg,.dscx .cx-recent-row time { color:var(--muted) }
.dscx .cx-recent-row time { font-size:.93em; min-width:5.5em; text-align:right; font-variant-numeric:tabular-nums }
.dscx .cx-recent-title { display:flex; align-items:center; color:var(--ink); font-size:1.04em }
.dscx .cx-recent-project { color:var(--muted); font-size:.93em; max-width:18cqw; gap:5px }
.dscx .cx-recent-row .cx-full { color:var(--red) }
@container cx (max-width:500px) {
  .dscx .cx-recent-row { grid-template-columns:16px minmax(0,1fr) auto; gap:4px 8px; padding:8px }
  .dscx .cx-recent-project { grid-column:2/-1; grid-row:2; max-width:100%; font-size:.95em }
  .dscx .cx-recent-project svg { display:none }
  .dscx .cx-recent-row time { grid-column:3; grid-row:1; min-width:0 }
}
.dscx .cx-overlay { position:absolute; z-index:4; overflow:auto; padding:7px; border-radius:15px; background:var(--card); border:1px solid var(--line); box-shadow:0 10px 38px #121b3e1a,0 2px 6px #121b3e0a; scrollbar-width:thin; overscroll-behavior:contain }
.dscx .cx-overlay[data-menu-material] { background:transparent; border-radius:var(--dsw-radius-lg,15px) }
.dscx .cx-overlay strong { font-weight:540 }
.dscx :is(.cx-overlay,.cx-history-pane) small { display:block; color:var(--muted); font-size:inherit; margin-top:2px }
.dscx :is(.cx-overlay,.cx-history-pane) .cx-search { margin:0 4px 6px; padding:8px 5px; border-bottom:1px solid var(--line); color:var(--muted) }
.dscx .cx-host-input { flex:1; min-width:0 }
.dscx .cx-host-input>span { width:100%; box-sizing:border-box }
.dscx :is(.cx-overlay,.cx-history-pane) .cx-search:has(.cx-host-input) { padding:6px 0; border:0 }
.dscx :is(.cx-overlay,.cx-history-pane) .cx-search:has(.cx-host-input)>svg { display:none }
.dscx .cx-search input { flex:1; color:var(--ink) }
.dscx .cx-option { width:100%; padding:10px; justify-content:flex-start; gap:11px }
.dscx .cx-option>span:first-of-type { flex:1; min-width:0; display:block }
.dscx .cx-option > svg { color:var(--sub) }
.dscx .cx-option[aria-current=true] { color:var(--accent); background:var(--blue-bg) }
.dscx .cx-option[aria-current=true] > svg { color:var(--accent) }
.dscx .cx-option time { color:var(--muted) }
.dscx .cx-empty { padding:18px 10px; text-align:center; color:var(--muted) }
.dscx .cx-settings,.dscx .cx-stats { padding:13px 15px; border-radius:21px; border-color:color-mix(in srgb,var(--ink) 15%,transparent) }
.dscx .cx-settings-head { display:grid; grid-template-columns:28px minmax(0,1fr) 28px; align-items:start; text-align:center; line-height:1.4 }
.dscx .cx-settings-head>div { grid-column:2; min-width:0 }
.dscx .cx-settings-head .cx-strength { display:block; font-size:1.25em; font-weight:500 }
.dscx .cx-settings-head button { padding:4px; color:var(--muted); border-radius:50% }
.dscx .cx-settings-head button:disabled { opacity:.35 }
.dscx .cx-settings-head .cx-choose { max-width:100%; padding:1px 6px; gap:2px; border-radius:9px; color:var(--sub) }
.dscx .cx-settings-head .cx-choose svg { color:var(--muted) }
.dscx .cx-scale { margin-top:15px; gap:10px }
.dscx .cx-scale button { flex:none; height:35px; width:35px; border-radius:50%; color:var(--sub); border:1px solid var(--line) }
.dscx .cx-scale button[aria-pressed=true] { background:#7749e8; color:white; border-color:transparent }
.dscx .cx-track { position:relative; flex:1; height:30px; background:color-mix(in srgb,var(--ink) 8%,transparent); border-radius:20px }
.dscx .cx-track::before { content:''; position:absolute; inset:0; border-radius:inherit;
  background:radial-gradient(circle at 21% 69%,#fff7 1px,transparent 1.7px) 0 0/61px 100%,
    radial-gradient(circle at 83% 32%,#fffb 1px,transparent 1.6px) 0 0/93px 100%,
    radial-gradient(circle at 59% 22%,#fff9 .6px,transparent 1.3px) 0 0/38px 100%,
    radial-gradient(circle at 65% 85%,#fff8 .6px,transparent 1.2px) 0 0/49px 100%,
    linear-gradient(110deg,#1847cd,#6975fa 34%,#a286ff 65%,#7242ef);
  clip-path:inset(0 calc((100% - 30px) * (1 - var(--value)) + 15px) 0 0)
}
.dscx .cx-ticks { position:absolute; inset:0 15px; justify-content:space-between; gap:0 }
.dscx .cx-ticks i { width:3px; height:3px; background:var(--muted); opacity:.45; border-radius:50% }
.dscx .cx-ticks i[data-filled=true] { background:white; opacity:.8 }
.dscx .cx-track input { cursor:pointer; position:absolute; inset:-2px; width:calc(100% + 4px); height:34px; appearance:none; border-radius:22px; touch-action:pan-y }
.dscx .cx-track input:focus-visible { outline:2px solid color-mix(in srgb,var(--accent) 55%,transparent); outline-offset:3px }
.dscx .cx-track input::-webkit-slider-thumb { appearance:none; width:34px; height:34px; border-radius:50%; background:#fff; border:1px solid #0002; box-shadow:0 1px 4px #0002 }
.dscx .cx-track input::-moz-range-thumb { width:32px; height:32px; border-radius:50%; background:#fff; border:1px solid #0002; box-shadow:0 1px 4px #0002 }
.dscx .cx-settings small,.dscx .cx-stats small { margin-top:10px; line-height:1.5; overflow-wrap:anywhere }
.dscx .cx-settings small { text-align:center }
.dscx .cx-stats { padding:16px 18px; font-variant-numeric:tabular-nums; overflow-wrap:anywhere }
.dscx .cx-quota,.dscx .cx-goal { border:1px solid var(--line); border-radius:15px; padding:12px 16px; margin:14px 0; font-variant-numeric:tabular-nums; background:var(--card) }
.dscx .cx-quota .cx-flex,.dscx .cx-goal-numbers,.dscx .cx-turn .cx-flex,.dscx .cx-diagnostic-head {justify-content:space-between}
.dscx .cx-quota button,.dscx .cx-goal button {padding:3px 6px;color:var(--accent);flex:none}
.dscx .cx-goal button:disabled {opacity:.55}
.dscx .cx-goal strong,.dscx .cx-turn span {flex:none}
.dscx .cx-goal {margin:0 0 8px; padding:8px 12px}
.dscx .cx-goal button:first-of-type {margin-left:auto}
.dscx .cx-goal .cx-flex + .cx-flex {margin-top:5px}
.dscx .cx-goal input {padding:6px 9px;border:1px solid var(--line);border-radius:8px;flex:1}
.dscx .cx-quota>div+div {margin-top:10px}
.dscx .cx-quota-mini {border:0;border-top:1px solid var(--line);border-radius:0;padding:8px 0 0;margin:10px 0 0}
.dscx .cx-low,.dscx .cx-notice.cx-low {color:var(--amber)}
.dscx .cx-low .cx-progress div {background:var(--amber)}
.dscx .cx-low button+button {margin-left:0;padding-inline:3px}
.dscx :is(.cx-goal,.cx-quota) .cx-progress {margin:6px 0 4px}
.dscx .cx-goal-numbers,.dscx .cx-reset,.dscx .cx-turn small {color:var(--sub)}
.dscx .cx-diagnostic-head {margin:18px 0 10px}
.dscx .cx-diagnostic-head h2 {font-size:1.15em;margin:0}
.dscx .cx-turn {padding:14px 0;font-variant-numeric:tabular-nums}
.dscx .cx-turn+.cx-turn {border-top:1px solid var(--line)}
.dscx .cx-turn-stats {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin:12px 0 2px;gap:10px}
.dscx .cx-turn-stats strong {font-size:1.15em;overflow-wrap:anywhere}
.dscx .cx-turn small {display:block;font-size:inherit;margin:2px 0}
.dscx .cx-turn details {margin-top:9px;color:var(--sub)}
.dscx .cx-turn details div {padding:4px 8px}
.dscx .cx-turn summary {color:var(--accent);cursor:pointer}
.dscx .cx-usage-links {flex-wrap:wrap}
.dscx .cx-usage-field {min-width:0;max-width:100%;display:grid;gap:3px}
.dscx .cx-usage-menu,.dscx .cx-usage-trigger {min-width:0;width:100%;justify-content:space-between}
.dscx .cx-usage-panel .cx-host-input {margin-top:3px}
.dscx .cx-usage-panel label {display:block}
.dscx .cx-usage-dates {border-top:1px solid var(--line);padding-top:14px}
.dscx .cx-usage-daterow {margin-top:14px;font-weight:500}
.dscx .cx-usage-custom {margin-top:10px}
.dscx .cx-usage-custom>.cx-flex {justify-content:flex-start}
.dscx .cx-usage-calendar {width:min(100%,350px);margin-top:10px;padding:12px;border:1px solid var(--line);border-radius:14px;background:var(--card)}
.dscx .cx-calendar-grid {display:grid;grid-template-columns:repeat(7,minmax(0,1fr));row-gap:4px;text-align:center;margin-block:10px}
.dscx .cx-calendar-grid button {width:100%;min-width:0;padding:0;height:32px;justify-content:center}
.dscx .cx-calendar-grid .cx-between {background:var(--blue-bg)}
.dscx .cx-calendar-grid button[aria-current=date] {text-decoration:underline;text-underline-offset:3px}
.dscx .cx-calendar-grid button[aria-pressed=true]:not([data-cx-ui] *) {background:var(--blue-bg);color:var(--accent)}
.dscx .cx-snapshots ul {list-style:none;padding:0;margin:16px 0 0}
.dscx .cx-snapshots li {display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:baseline;gap:6px 20px;padding:14px 2px;border-top:1px solid var(--line);line-height:1.65}
.dscx .cx-snapshots li:last-child {padding-bottom:4px}
.dscx .cx-snapshots li b {font-weight:500}
@container cx (max-width:530px) {.dscx .cx-snapshots li {grid-template-columns:1fr auto}.dscx .cx-snapshots li span {grid-column:1/-1}}
.dscx .cx-usage-panel summary {cursor:pointer;font-weight:550;padding:6px 0}
.dscx .cx-usage-panel-card>*+* {margin-top:10px}
.dscx .cx-usage-panel-card .cx-usage-detail {border-top:1px solid var(--line);padding:6px 0}
.dscx .cx-usage-line {display:flex;gap:10px;justify-content:space-between;flex-wrap:wrap;color:var(--sub);padding:5px 0}
.dscx .cx-usage-switch {width:min(100%,240px)}
.dscx .cx-usage-panel,.dscx .cx-usage-body {display:grid;grid-template-columns:minmax(0,1fr);gap:16px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.dscx .cx-usage-panel .cx-flex {justify-content:space-between;flex-wrap:wrap}
.dscx .cx-usage-panel .cx-flex button:not(:where([role=tab],[data-cx-ui] *)) {border-radius:var(--row-radius);padding:6px 10px}
.dscx .cx-usage-panel-tabs {background:var(--soft);padding:3px;border-radius:var(--row-radius)}
.dscx .cx-usage-panel-tabs button[aria-pressed=true] {background:var(--card);box-shadow:var(--shadow);color:var(--accent)}
.dscx .cx-usage-panel :is(select,input):not([data-cx-ui] *) {display:block;max-width:100%;min-width:0;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:8px;font:inherit;padding:6px;margin-top:3px;width:100%}
.dscx .cx-usage-panel :is(label,small) {color:var(--sub);font-size:.93em;min-width:0}
.dscx .cx-usage-panel-tiles,.dscx .cx-usage-panel-filters {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(120px,100%),1fr));gap:10px}
.dscx .cx-usage-panel-tiles>div,.dscx .cx-usage-panel-card {padding:14px;border:1px solid var(--line);background:var(--card);border-radius:14px}
.dscx .cx-usage-panel-tiles strong {display:block;font-size:1.25em;margin-top:6px}
.dscx .cx-usage-trend {--usage-codex:#3182e5;--usage-dsh:#8864db;padding:14px 0;border-block:1px solid var(--line)}
body[data-ds-dark-theme] .dscx .cx-usage-trend {--usage-codex:#69b5ff;--usage-dsh:#b69aff}
.dscx .cx-usage-shares {display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:12px}
.dscx .cx-usage-shares [data-muted=true] {opacity:.55;text-decoration:line-through}
.dscx .cx-usage-shares span:has(>i) {display:inline-flex;align-items:center;gap:7px}
.dscx .cx-usage-shares i {width:10px;height:10px;border-radius:3px;background:var(--usage-codex)}
.dscx .cx-usage-shares>div+div i {background:var(--usage-dsh)}
.dscx .cx-usage-plot {position:relative;height:clamp(140px,23cqw,210px);margin:28px 6px 14px 4em;font-variant-numeric:tabular-nums}
.dscx .cx-usage-grid {position:absolute;inset-inline:0;border-top:1px dashed var(--line)}
.dscx .cx-usage-grid small {position:absolute;white-space:nowrap;width:max-content;right:calc(100% + 10px);transform:translateY(-50%)}
.dscx .cx-usage-plot svg,.dscx .cx-usage-hit {position:absolute;inset:0;width:100%;height:100%;display:flex;overflow:visible}
.dscx .cx-usage-hit button {flex:1;min-width:0;padding:0;border:0;border-radius:4px;outline-offset:-2px}
.dscx .cx-usage-hit button:is(:hover,:focus-visible) {background:color-mix(in srgb,var(--accent) 9%,transparent)}
.dscx .cx-usage-dates {display:flex;justify-content:space-between;margin-left:4em;gap:4px}
.dscx .cx-usage-panel-legend {color:var(--sub);margin-top:14px;font-variant-numeric:tabular-nums}
.dscx .cx-usage-panel-rank i {background:var(--accent);border-radius:3px;width:min(100%,64px)}
@container (max-width:380px) {.dscx .cx-usage-dates small:nth-child(2):not(:last-child) {display:none}}
@media (prefers-reduced-motion:no-preference) {.dscx .cx-usage-plot svg {animation:cx-chart-in .18s ease-out}}
@keyframes cx-chart-in {from {opacity:.4} to {opacity:1}}
.dscx .cx-usage-panel-rank {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px;margin-top:14px}
.dscx .cx-usage-panel-rank i {grid-column:1/-1;height:4px}
.dscx .cx-usage-links {padding-top:10px;margin-top:10px;border-top:1px solid var(--line);justify-content:space-between}
.dscx .cx-usage-links>button {color:var(--accent);padding:4px}
@container cx (max-width:530px) { .dscx .cx-turn-stats {grid-template-columns:repeat(2,minmax(0,1fr))} }
.dscx .cx-stats-head { justify-content:space-between; font-size:1.1em }
.dscx .cx-stats .cx-capacity { color:var(--sub); overflow-wrap:anywhere }
.dscx .cx-progress { height:5px; background:var(--soft); border-radius:5px; overflow:hidden; margin:11px 0 6px }
.dscx .cx-progress div { height:100%; border-radius:5px; background:var(--accent) }
.dscx .cx-counts { width:100%; border-collapse:collapse; margin-top:12px; border-top:1px solid var(--line); font-size:inherit }
.dscx .cx-counts :is(td,th) { padding:3px 0; text-align:right; font-weight:400 }
.dscx .cx-counts th { padding-top:10px; color:var(--muted) }
.dscx .cx-counts :is(td,th):first-child { text-align:left; color:var(--sub) }
.dscx .cx-counts tr:last-child td { font-weight:550 }
.dscx .cx-overlay.cx-models { display:flex; flex-direction:column; padding:6px; border-radius:20px }
.dscx .cx-models .cx-search { border:none; color:var(--muted); margin:0; gap:3px }
.dscx .cx-models .cx-search input { order:-1; padding-left:6px }
.dscx .cx-model-list .cx-option[aria-current=true] { background:none; color:var(--ink) }
.dscx .cx-model-list .cx-option[aria-current=true]>svg { color:var(--sub) }
.dscx .cx-model-list button.cx-option:enabled:hover { background:color-mix(in srgb,var(--ink) 6%,transparent) }
.dscx .cx-model-list .cx-option small { color:var(--muted); font-size:.9em }
.dscx .cx-controls .cx-full,.dscx .cx-access-menu .cx-risk { color:var(--red) }
.dscx .cx-access-menu p { padding:0 8px; white-space:normal }
.dscx .cx-access-menu .cx-option small { white-space:normal }
.dscx .cx-access-menu .cx-flex { justify-content:flex-end }
.dscx .cx-access-menu .cx-flex button { padding:7px 12px }

.dscx .cx-models .cx-search { padding:4px 5px 7px }
.dscx .cx-models .cx-search button { padding:6px }
.dscx .cx-models .cx-search button:disabled { opacity:.5 }
.dscx .cx-overlay.cx-add { border-radius:19px; padding:7px; font-size:max(1em,13px) }
.dscx .cx-add h4 { margin:0; padding:7px 12px 5px; font-size:.91em; font-weight:450; color:var(--muted) }
.dscx .cx-add button { width:100%; justify-content:flex-start; padding:7px 11px; gap:9px; border-radius:13px }
.dscx .cx-add button>svg { color:var(--sub) }
.dscx .cx-add button>span { flex-shrink:0; max-width:65% }
.dscx .cx-add button small { min-width:0; margin:0; color:var(--muted); font-size:.93em }
.dscx .cx-add button[aria-pressed=true] svg { color:var(--accent) }
.dscx .cx-add kbd { margin-left:auto; background:var(--soft); border-radius:10px; padding:1px 7px; font:inherit; font-size:.9em }
.dscx .cx-add p { margin:5px 12px; color:var(--muted); font-size:.91em }
.dscx .cx-model-list { overflow:auto; min-height:66px; scrollbar-width:thin; overscroll-behavior:contain }
.dscx .cx-model-list .cx-option { padding:7px 10px; font-size:max(1em,13px); border-radius:14px }
.dscx .cx-model-list .cx-empty { margin:4px 0; padding:8px 10px; overflow-wrap:anywhere }
.dscx .cx-model-list .cx-error { text-align:left; background:var(--soft); border-radius:8px }
.dscx .cx-custom { border-top:1px solid var(--line); padding:10px 8px 6px; margin-top:5px }
.dscx .cx-custom input { width:100%; padding:6px 8px; border-radius:7px; border:1px solid var(--line) }
.dscx .cx-custom input:focus { border-color:var(--accent) }
.dscx .cx-custom button { color:var(--accent); flex-shrink:0; padding:6px 8px }
.dscx .cx-notice { color:var(--sub); margin:0 0 10px; padding:7px 10px; border-radius:10px; background:var(--soft); overflow-wrap:anywhere }
.dscx .cx-notice > span { min-width:0; max-height:20cqh; overflow:auto }
.dscx .cx-notice button:not([data-cx-ui] *) { flex:none; padding:4px 8px; color:var(--accent); margin-left:auto }
.dscx .cx-reading { flex:1; min-height:0; position:relative; display:flex; flex-direction:column; container:reading / size; isolation:isolate }
.dscx .cx-log { flex:1; min-height:0; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin }
.dscx .cx-reading:has(.cx-turn-nav) .cx-thread { width:min(var(--content),calc(100% - 80px)) }
.dscx .cx-turn-nav { position:absolute; z-index:2; left:6px; top:50%; transform:translateY(-50%); width:30px; max-height:min(420px,calc(100% - 24px)); overflow-y:auto; scrollbar-width:none; overscroll-behavior:contain; padding:3px 0 }
.dscx .cx-turn-nav button { width:100%; height:12px; display:flex; justify-content:flex-start; padding-left:6px; outline-offset:-2px }
.dscx .cx-turn-nav button:enabled:hover { background:none }
.dscx .cx-turn-nav button::before { content:''; height:2px; width:12px; border-radius:2px; background:color-mix(in srgb,var(--muted) 55%,transparent) }
.dscx .cx-turn-nav button[aria-current]::before { width:20px; background:var(--ink) }
.dscx .cx-turn-nav button:is(:hover,:focus-visible)::before { width:20px; background:var(--accent) }
.dscx .cx-turn-nav button.cx-previous { height:20px; color:var(--sub) }
.dscx .cx-turn-nav button.cx-previous::before { display:none }
.dscx .cx-turn-preview { position:absolute; z-index:3; left:42px; transform:translateY(-50%); width:min(310px,calc(100% - 54px)); max-height:calc(100% - 12px); pointer-events:none; padding:10px 13px; border:1px solid var(--line); border-radius:13px; background:var(--card); box-shadow:var(--shadow); overflow:hidden; overflow-wrap:anywhere }
.dscx .cx-turn-preview strong { display:block; font-weight:550 }
.dscx .cx-turn-preview span { display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; margin-top:4px; color:var(--sub) }
@container reading (max-width:600px) {
  .dscx .cx-reading:has(.cx-turn-nav) .cx-thread { width:calc(100% - 46px); margin-left:32px }
  .dscx .cx-turn-nav { left:0; width:28px }
  .dscx .cx-turn-preview { left:30px; width:min(310px,calc(100% - 40px)) }
}
@media (pointer:coarse) { .dscx .cx-turn-nav button { height:25px } }
@media (prefers-reduced-motion:no-preference) {
  .dscx .cx-turn-nav button::before { transition:width .14s, background-color .14s }
}
.dscx .cx-log:has(.cx-window) { overflow-anchor:none }
.dscx .cx-find { padding:6px var(--gutter); gap:6px; color:var(--sub); flex:none; border-bottom:1px solid var(--line) }
.dscx .cx-find :is(input,.cx-host-input) { flex:1; min-width:0 }
.dscx .cx-find button { padding:6px }
.dscx ::highlight(cx-found) { background:#fcd34d78 }
.dscx ::highlight(cx-current) { background:#ffaf40;color:#1a1a1a }
.dscx .cx-thread { margin:auto; width:var(--content); padding:8px 0 24px; font-size:var(--dsh-content-font-size,14px); overflow-wrap:anywhere }
.dscx .cx-ask:not(.cx-host-bubble) { background:color-mix(in srgb,var(--ink) 5%,transparent); padding:10px 17px; border-radius:20px }
.dscx .cx-ask { position:relative; margin:28px 0 20px auto; max-width:80%; width:fit-content; white-space:pre-wrap }
@media (hover:hover) and (pointer:fine) {
  .dscx .cx-ask:has(.cx-question-actions) { margin-bottom:29px }
  .dscx .cx-thread .cx-ask .cx-question-actions {
    position:absolute; top:100%; right:4px; width:max-content; padding-top:3px; margin:0; opacity:0; pointer-events:none;
    border-radius:10px; background:var(--base); z-index:1
  }
  .dscx .cx-thread .cx-ask:is(:hover,:focus-within) .cx-question-actions { opacity:1; pointer-events:auto }
}
.dscx .cx-reply { line-height:calc(24px + var(--dsh-content-font-delta,0px)); margin:20px 0 12px; user-select:text }
.dscx .cx-reply>.cx-copy { display:flex; margin:-3px 0 0 -5px }
.dscx.cx-hide-usage .cx-usage {display:none}
.dscx .cx-copy { margin-left:auto; padding:5px; color:var(--muted) }
.dscx .cx-markdown { user-select:text }
.dscx .cx-reply-file { display:grid; grid-template-columns:minmax(0,1fr); justify-items:start; gap:8px; margin:12px 0; padding:11px 13px; border:1px solid var(--line); background:var(--dsw-alias-card-fill,var(--card)); border-radius:var(--dsw-radius-lg,12px); line-height:1.45 }
.dscx .cx-file-row { width:100%; justify-content:space-between; flex-wrap:wrap }
.dscx .cx-file-name { flex:1 1 180px; font-weight:500 }
.dscx .cx-reply-file small { display:block; color:var(--sub); font-weight:400; font-size:.9em; margin:0 }
.dscx .cx-reply-file [role=alert] { color:var(--red) }
.dscx .cx-file-path { flex:1 1 180px; min-width:0; user-select:text }
.dscx .cx-file-controls { flex-wrap:wrap; gap:6px }
.dscx .cx-reply-file button:not(:where([data-cx-ui] *)) { padding:5px 9px; border:1px solid var(--line) }
.dscx .cx-reply>p { margin:0 0 9px; white-space:pre-wrap }
.dscx .cx-reply h3:not(:where([data-cx-ui] *)) { font-size:1.18em; margin:14px 0 5px; font-weight:550 }
.dscx .cx-reply code:not(:where([data-cx-ui] *)) { background:var(--soft); padding:2px 5px; border-radius:5px; font:var(--dsw-font-markdown-code,1em/1.7 var(--mono)) }
.dscx .cx-code { border-radius:12px; background:var(--dsw-alias-markdown-code-block,var(--soft)); margin:10px 0; overflow:hidden }
.dscx .cx-code .cx-flex { padding:7px 12px 0; color:var(--muted) }
.dscx pre:not(:where([data-cx-ui] *)) { margin:0; user-select:text; font:var(--dsw-font-markdown-code-block,1em/1.7 var(--mono)); padding:12px 14px; overflow:auto; max-height:42cqh; white-space:pre }
.dscx summary::-webkit-details-marker { display:none }
.dscx .cx-tools {
  --rail:color-mix(in srgb,var(--ink) 14%,transparent);
  --quiet:color-mix(in srgb,var(--ink) 58%,var(--base));
  color:var(--quiet); margin:14px 0; font-size:var(--dsh-content-font-size-secondary,13px); line-height:1.6
}
.dscx .cx-tools-bar { display:flex; align-items:center; flex-wrap:wrap; gap:4px 18px }
.dscx .cx-tools-bar button { min-height:32px; padding:4px 0; font-weight:500; gap:6px }
.dscx .cx-tools button.cx-tools-toggle { justify-content:flex-start; flex-wrap:wrap; gap:2px 7px; background:none; color:inherit }
.dscx .cx-tools button.cx-tools-toggle:is(:hover,[aria-expanded=true]) { color:var(--ink); background:none }
.dscx .cx-tools-toggle svg { margin-left:-3px; transition:transform .16s ease }
.dscx .cx-tools-toggle[aria-expanded=true] svg { transform:rotate(90deg) }
.dscx .cx-tools-bar button.cx-review { margin:0; color:var(--sub); background:none; font-weight:400; font-size:.96em }
.dscx .cx-tools-bar button.cx-review:hover { color:var(--ink); text-decoration:underline; text-underline-offset:3px }
.dscx .cx-tools-bar button.cx-review svg:last-child { display:none }
.dscx .cx-tools+.cx-reply { margin-top:12px }
.dscx .cx-timeline { margin:4px 0 18px; padding:0; list-style:none }
.dscx .cx-timeline > li { position:relative; padding:0; margin:0; min-width:0 }
.dscx .cx-timeline > li:not(:last-child)::before { content:''; position:absolute; left:8px; top:calc(.8em + 19px); bottom:calc(-.8em + 3px); width:1px; background:var(--rail) }
.dscx .cx-step-line,.dscx .cx-command summary {
  display:flex; align-items:flex-start; min-width:0; gap:11px; padding:8px 0; color:var(--sub); font:inherit; list-style:none
}
.dscx :is(.cx-step-line,.cx-command summary)>svg { color:var(--quiet); margin-top:calc(.8em - 8px) }
.dscx .cx-step-label { font-weight:500; margin-right:9px }
.dscx .cx-step-text { white-space:pre-wrap; user-select:text; color:var(--quiet) }
.dscx .cx-step-meta { display:flex; flex:none; gap:8px; margin-left:auto; font-size:.92em; line-height:1.74; color:var(--quiet); font-variant-numeric:tabular-nums }
.dscx .cx-command summary { cursor:pointer }
.dscx button.cx-output-mode { padding:4px 8px; margin:2px 0 5px; color:var(--sub); font-size:.92em }
.dscx .cx-command summary:hover { background:none; color:var(--ink) }
.dscx .cx-command summary .cx-crop { font:var(--dsw-font-markdown-code,1em/1.68 var(--mono)) }
.dscx .cx-command summary svg:last-child { margin-left:-5px }
.dscx .cx-command:not([open]) .cx-raw-command,.dscx .cx-command[open] .cx-brief-command { display:none }
.dscx .cx-command[open] summary svg:last-child { transform:rotate(90deg) }
.dscx .cx-command[open] .cx-crop { white-space:pre-wrap; overflow-wrap:anywhere; user-select:text; color:var(--ink) }
.dscx .cx-shell { margin:1px 0 6px 27px; background:var(--soft); border-radius:12px; color:var(--sub); overflow:hidden }
.dscx .cx-shell .cx-flex { padding:5px 8px 0 14px; font-size:.92em; color:var(--quiet) }
.dscx .cx-shell pre { padding:5px 14px 13px; white-space:pre-wrap; overflow-wrap:anywhere; font:var(--dsw-font-markdown-code-block-small,1em/1.7 var(--mono)); max-height:34cqh }
.dscx .cx-progress-note .cx-reply { margin:0; min-width:0; line-height:1.6 }
.dscx .cx-progress-note .cx-reply p:last-of-type { margin:0 }
.dscx .cx-progress-note .cx-reply-actions { display:none }
.dscx .cx-step-live { color:var(--sub) }
@media (prefers-reduced-motion:no-preference) {
  .dscx .cx-step-live {
    background:linear-gradient(100deg,var(--quiet) 36%,var(--ink) 48%,var(--quiet) 60%) 100% 0/260% 100%;
    background-clip:text; color:transparent; animation:cx-working 2.4s linear infinite
  }
  @keyframes cx-working { to { background-position:0 0 } }
}
@media (prefers-reduced-motion:reduce) { .dscx .cx-tools-toggle svg { transition:none } }
@container cx (max-width:480px) {
  .dscx .cx-tools-bar { column-gap:12px }
  .dscx .cx-command[open] .cx-step-meta { display:none }
  .dscx .cx-command:not([open]) .cx-raw-command,.dscx .cx-command[open] .cx-brief-command { display:none }
.dscx .cx-command[open] summary svg:last-child { margin-left:auto }
}
.dscx .cx-result { color:var(--muted); margin-top:12px; font-size:.86em }
.dscx .cx-usage { margin-left:auto; color:var(--muted); font-variant-numeric:tabular-nums }
.dscx .cx-reply-actions { flex-wrap:wrap }
.dscx .cx-turn-usage { display:flex; align-items:center; flex-wrap:wrap; justify-content:flex-end; gap:2px 14px; color:var(--sub); font-size:.86em; max-width:100%; overflow-wrap:anywhere }
.dscx .cx-turn-usage:focus-visible { outline:2px solid var(--accent); outline-offset:2px; border-radius:4px }
@container cx (max-width:540px) {
  .dscx .cx-turn-usage { display:grid; grid-template-columns:auto auto; line-height:1.6 }
}
.dscx .cx-running { color:var(--accent) }
.dscx .cx-error { color:var(--red); white-space:pre-wrap }
.dscx .cx-success { color:var(--green) }
.dscx .cx-dot { display:inline-block; flex:none; width:7px; height:7px; border-radius:50%; background:currentColor }
.dscx .cx-jump { align-self:center; margin:-46px 0 12px; z-index:1; padding:8px; box-shadow:var(--shadow); background:var(--card); border-radius:50%; border:1px solid var(--line) }
.dscx .cx-jump:hover:enabled { background:var(--card); color:var(--accent) }
@container cx (max-height:580px) {
  .dscx .cx-mark { width:40px; margin-bottom:8px }
  .dscx .cx-recent-row { padding-block:7px }
  .dscx .cx-welcome { margin-bottom:18px }
  .dscx .cx-input { margin-bottom:8px }
}
@container cx (max-height:400px) {
  .dscx .cx-mark { display:none }
}
@container cx (max-width:610px) {
  .dscx .cx-bar { height:52px; gap:2px }
  .dscx .cx-brand { font-size:1.18em }
  .dscx .cx-brand svg { display:none }
  .dscx .cx-project { max-width:none }
  .dscx .cx-box { padding:10px 8px 6px; border-radius:20px }
  .dscx .cx-recent { padding-inline:0 }
  .dscx .cx-ask { max-width:93% }
}
.dscx .cx-page { display:flex; flex:1; flex-direction:column; min-height:0 }
.dscx .cx-page-scroll { flex:1; overflow:auto; min-height:0; scrollbar-width:thin }
.dscx .cx-page-body { width:min(570px,90%); margin:clamp(20px,6cqh,60px) auto 60px; overflow-wrap:anywhere }
.dscx .cx-page-body:has(.cx-usage-panel) {width:min(860px,92%);margin-top:clamp(16px,4cqh,40px)}
.dscx .cx-usage-panel>.cx-flex>.cx-usage-switch {margin-right:auto}
.dscx .cx-usage-panel>.cx-flex>button {color:var(--accent);background:var(--blue-bg)}
.dscx .cx-page-body:has(.cx-integration) { width:min(900px,92%) }
.dscx .cx-integration-controls { padding:10px 0; background:var(--base); display:grid; gap:7px; border-bottom:1px solid var(--line) }
.dscx .cx-page-scroll:has(:is(.cx-integration,.cx-templates)) { overscroll-behavior:contain }
.dscx :is(.cx-page,.cx-handoff,.cx-history-images) :is(button,.cx-file-choice) {touch-action:manipulation}
.dscx .cx-page :is(h1,h2,h3) { text-wrap:balance }
@container cx (min-width:600px) and (min-height:610px) {
  .dscx .cx-integration-controls { position:sticky; top:0; z-index:2 }
  .dscx .cx-page-scroll:has(.cx-integration-controls) { scroll-padding-block-start:11em }
}
.dscx .cx-integration .cx-flex { flex-wrap:wrap; gap:8px }
.dscx .cx-integration :is(.cx-host-input,input:not([type=checkbox])) { flex:1; min-width:min(130px,100%) }
.dscx .cx-integration .cx-lead { margin-bottom:12px; line-height:1.65 }
.dscx .cx-integration button { white-space:normal; overflow-wrap:anywhere; max-width:100% }
.dscx .cx-page .cx-integration small { color:var(--sub); line-height:1.6; margin:0; font-variant-numeric:tabular-nums }
.dscx .cx-review-counts { display:flex; gap:4px 16px; flex-wrap:wrap; margin:12px 0 20px }
.dscx .cx-cross h2,.dscx .cx-cross h3 { margin:0; font-weight:560; font-size:1.15em }
.dscx .cx-cross h3 { font-size:1.07em }
.dscx .cx-compare { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); margin:12px 0 24px; padding-block:16px; border-block:1px solid var(--line) }
.dscx .cx-compare section { overflow-wrap:anywhere; padding-inline-end:20px }
.dscx .cx-compare section+section { padding-inline:20px 0; border-inline-start:1px solid var(--line) }
.dscx .cx-compare p { white-space:pre-wrap; line-height:1.65; margin:7px 0 14px }
.dscx .cx-compare p:last-child { margin-bottom:0 }
.dscx .cx-compare section>div+div { margin-top:14px }
.dscx .cx-page .cx-compare small { color:var(--accent) }
.dscx .cx-cross small.cx-error { color:var(--red) }
.dscx .cx-merge-file { border-bottom:1px solid var(--line); min-width:0; content-visibility:auto; contain-intrinsic-block-size:auto 46px }
.dscx .cx-merge-file .cx-patch { border:0; background:transparent }
.dscx .cx-merge-file button.cx-patch-title { position:static; background:transparent; border-radius:var(--row-radius); padding:10px 8px }
.dscx .cx-choice-row { display:flex; align-items:center; gap:8px; justify-content:space-between; padding:2px 0 2px 8px }
.dscx .cx-choice-row button.cx-patch-title { width:auto; flex:none; min-height:38px }
.dscx .cx-choice-row .cx-file-choice { min-width:0; min-height:38px; display:flex; align-items:center; gap:9px; line-height:1.5; overflow-wrap:anywhere; cursor:pointer }
.dscx .cx-page .cx-merge-file small.cx-choice-note { padding:0 8px 8px }
.dscx .cx-merge-file:has(input:checked) { background:var(--blue-bg) }
.dscx .cx-execution-file { padding-block:8px }
.dscx .cx-execution-file>.cx-flex { justify-content:space-between }
.dscx .cx-execution-file button { font-family:var(--mono) }
.dscx .cx-merge-file .cx-patch-lines { max-height:48cqh }
@container cx (max-width:650px) {
  .dscx .cx-compare { grid-template-columns:minmax(0,1fr); gap:14px }
  .dscx .cx-compare section { padding:0 }
  .dscx .cx-compare section+section { border-inline:0; padding:14px 0 0; border-top:1px solid var(--line) }
  .dscx .cx-integration .cx-host-input { flex-basis:100% }
  .dscx .cx-choice-row button.cx-patch-title,.dscx .cx-choice-row .cx-file-choice { min-height:44px }
}
.dscx .cx-page-body > h1 { font-size:2em; letter-spacing:-.03em; line-height:1.35; font-weight:560; outline:0; margin:0 0 9px }
.dscx .cx-page-body:has(> .cx-instructions) { width:min(900px,92%); height:100%; display:flex; flex-direction:column; padding-block:clamp(16px,4cqh,40px); margin:0 auto }
.dscx .cx-instruction-title { flex-wrap:wrap; gap:10px; font-size:clamp(20px,3cqw,25px) }
.dscx .cx-instruction-title [role=status] { font-size:13px; line-height:1.5; letter-spacing:normal; font-weight:450; color:var(--sub); gap:5px }
.dscx .cx-instruction-title [data-state=dirty]::before { content:""; width:7px; height:7px; border-radius:50%; background:var(--amber) }
.dscx .cx-instruction-title [data-state=saved] { color:var(--green) }
.dscx .cx-instructions { display:flex; flex-direction:column; flex:1; min-height:260px; gap:12px }
.dscx .cx-instruction-path { color:var(--sub); user-select:text; margin-bottom:4px }
.dscx .cx-instruction-file { display:flex; flex-direction:column; flex:1; min-height:200px; border:1px solid var(--line); border-radius:16px; overflow:hidden; background:var(--card) }
.dscx .cx-instruction-file:has(textarea:focus) { border-color:color-mix(in srgb,var(--accent) 45%,var(--line)); box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 7%,transparent) }
.dscx .cx-instruction-tools { padding:9px 12px; border-bottom:1px solid var(--line); background:color-mix(in srgb,var(--ink) 2%,transparent); flex-wrap:wrap; justify-content:space-between }
.dscx .cx-instruction-actions { margin-left:auto; color:var(--sub); gap:4px }
.dscx .cx-instruction-actions .cx-copy { color:inherit; padding:8px }
.dscx .cx-instruction-keys { font-size:12px; margin-left:6px; opacity:.75 }
.dscx .cx-instruction-pane { flex:1; min-height:0; font-size:var(--dsh-content-font-size,14px); --inset:clamp(15px,3cqw,30px) }
.dscx .cx-instruction-pane textarea,.dscx .cx-instruction-preview { display:block; width:100%; height:100%; padding:var(--inset); overflow:auto; scrollbar-width:thin; overscroll-behavior:contain }
.dscx .cx-instruction-pane textarea { font:inherit; font-family:var(--mono); line-height:1.8; resize:none; tab-size:4; caret-color:var(--accent) }
.dscx .cx-instruction-pane textarea::selection { background:color-mix(in srgb,var(--accent) 20%,transparent) }
.dscx .cx-instruction-preview .cx-reply { margin:0; overflow-wrap:anywhere }
.dscx .cx-instruction-preview:focus-visible { outline:2px solid var(--accent); outline-offset:-2px }
.dscx .cx-instructions .cx-error { align-items:flex-start; color:var(--red); background:color-mix(in srgb,currentColor 7%,transparent); padding:10px 12px; border-radius:var(--row-radius) }
.dscx .cx-instructions .cx-error svg { margin-top:2px }
@container cx (max-width:550px) {
  .dscx .cx-instruction-keys { display:none }
  .dscx .cx-instruction-tools { padding:7px; gap:4px }
  .dscx .cx-instruction-actions { gap:0 }
  .dscx .cx-page-body:has(> .cx-instructions) { padding-block:16px }
}
.dscx .cx-page .cx-slash { margin:0 5px }
.dscx .cx-page .cx-close { margin-left:auto; flex:none; width:32px; height:32px; padding:0; border-radius:50% }
.dscx .cx-page .cx-return { font-weight:550; color:var(--ink); padding:7px }
.dscx .cx-lead { font-size:1.05em; color:var(--sub); line-height:1.8; margin:0 0 22px }
.dscx.cx-host-settings { height:auto; min-height:0; container-type:inline-size; overflow:auto; background:transparent }
.dscx .cx-host-settings-body { width:100%; max-width:780px; padding:8px 18px 18px }
.dscx .cx-cli-actions { flex-wrap:wrap }
.dscx .cx-cli-path { display:block; overflow-wrap:anywhere }
.dscx .cx-host-settings-body small { display:block; color:var(--muted); line-height:1.6 }
.dscx .cx-host-settings-body p { color:var(--muted) }
.dscx .cx-api-switch .cx-pref-line { text-align:left; overflow-wrap:anywhere; padding:10px 0 0; border-top:1px solid var(--line) }
.dscx .cx-api,.dscx .cx-api label { display:grid; grid-template-columns:minmax(0,1fr); gap:8px; overflow-wrap:anywhere }
.dscx .cx-api { padding:12px 0; gap:12px }
.dscx .cx-api input { min-width:0; width:100%; box-sizing:border-box }
.dscx .cx-api label>input { background:var(--soft); color:var(--ink); border:1px solid var(--line); border-radius:8px; padding:8px }
.dscx .cx-pref-group { margin:20px 0 }
.dscx .cx-pref-group h2 { margin:0 0 7px 2px; font-size:1.15em; font-weight:550 }
.dscx .cx-sheet { background:var(--card); border:1px solid var(--line); border-radius:16px; padding:0 17px }
.dscx .cx-pref-line { display:flex; align-items:center; gap:10px; flex-wrap:wrap; padding:13px 0; justify-content:space-between }
.dscx .cx-pref-line>div:first-child { min-width:0; flex:1 1 110px }
.dscx .cx-pref-line+ .cx-pref-line,.dscx .cx-server+.cx-server { border-top:1px solid var(--line) }
.dscx .cx-page small { font-size:1em; line-height:1.6; color:var(--muted); display:block; margin-top:3px; font-weight:400 }
.dscx .cx-page strong { font-weight:540 }
.dscx .cx-pref-line select { font:inherit; color:var(--ink); max-width:min(240px,100%); border:1px solid var(--line); background:var(--card); border-radius:8px; padding:6px 8px; text-overflow:ellipsis; cursor:pointer }
.dscx .cx-pref-line select:focus-visible,.dscx .cx-filter:focus-within { outline:2px solid var(--accent); outline-offset:1px }
.dscx .cx-action,.dscx button.cx-top { padding:7px 9px; color:var(--sub) }
.dscx button.cx-top { position:relative; padding:8px }
.dscx .cx-top .cx-dot { position:absolute; right:4px; top:3px; color:var(--accent) }
.dscx .cx-action { border:1px solid var(--line); background:var(--card) }
.dscx .cx-page .cx-primary { color:#fff; background:#3365c8; border-radius:11px; padding:10px 18px; font-size:1.08em; text-decoration:none; display:inline-flex; justify-content:center; align-items:center; gap:8px; max-width:100% }
.dscx .cx-page .cx-primary:hover { color:white; background:#2455b7 }
.dscx .cx-page button:disabled {opacity:.55}
.dscx button.cx-switch { width:34px; height:20px; border-radius:12px; padding:3px; justify-content:flex-start; background:color-mix(in srgb,var(--muted) 45%,transparent);corner-shape:round }
.dscx button.cx-switch i { border-radius:50%; width:14px; height:14px; background:white; box-shadow:0 1px 3px #0002; corner-shape:round }
.dscx .cx-switch[aria-checked=true] { justify-content:flex-end; background:#3769d2 }
.dscx .cx-account { box-shadow:var(--shadow); padding:0; overflow:hidden; border-radius:19px }
.dscx .cx-page-body:has(.cx-preferences) { width:min(820px,90%); margin-top:clamp(15px,5cqh,52px) }
.dscx .cx-page-body:has(.cx-preferences) h1 { margin-bottom:28px; font-weight:610; font-size:max(24px,1.8em) }
.dscx .cx-preferences { display:grid; grid-template-columns:minmax(150px,23%) minmax(0,1fr); gap:clamp(26px,5cqw,60px); line-height:1.55 }
.dscx .cx-preferences nav { display:flex; flex-direction:column; gap:4px; position:sticky; top:12px; align-self:start }
.dscx .cx-preferences nav button { white-space:normal; overflow-wrap:anywhere; justify-content:flex-start; gap:11px; padding:11px 14px; color:var(--sub); font-weight:480 }
.dscx .cx-preferences nav button[aria-pressed=true] { background:color-mix(in srgb,var(--ink) 7%,transparent); color:var(--ink); font-weight:580 }
.dscx .cx-preferences .cx-pref-group { margin:0 0 28px }
.dscx .cx-preferences .cx-pref-group h2 { font-size:1.27em; margin:6px 0 12px; font-weight:600 }
.dscx .cx-preferences .cx-sheet { border:0; border-radius:0; padding:0; background:none }
.dscx .cx-preferences .cx-pref-line { padding:15px 1px; gap:12px }
.dscx .cx-preferences :is(small,.cx-archive-hint) { font-size:max(.91em,12px); color:var(--sub); margin-inline:0 }
.dscx .cx-preferences .cx-pref-line select { background:var(--soft); border:0; padding:8px 12px; max-width:min(260px,100%); border-radius:9px; color-scheme:inherit }
.dscx .cx-preferences select option { background:var(--card); color:var(--ink) }
.dscx .cx-preferences .cx-switch[aria-checked=true]:enabled:hover { background:#275ccc }
.dscx .cx-preferences .cx-switch[aria-checked=false]:enabled:hover { background:color-mix(in srgb,var(--ink) 34%,transparent) }
.dscx .cx-prefs-footer { justify-content:space-between; color:var(--muted); flex-wrap:wrap; font-size:max(12px,.92em); margin-top:32px }
.dscx .cx-prefs-footer button { padding:7px 8px }
.dscx .cx-preferences .cx-search { padding:10px 13px; background:var(--soft); color:var(--muted); border-radius:11px; margin:20px 0 8px }
.dscx .cx-preferences .cx-search:focus-within { outline:2px solid var(--accent) }
@container cx (max-width:650px) {
  .dscx .cx-page-body:has(.cx-preferences) h1 { margin-bottom:14px; font-size:1.8em }
  .dscx .cx-preferences { display:block }
  .dscx .cx-preferences nav { flex-direction:row; overflow-x:auto; padding:3px 0; margin:0 0 20px; scrollbar-width:thin; top:0; background:var(--base); z-index:1 }
  .dscx .cx-preferences nav button { padding:9px 10px; flex:none; gap:6px }
}
@container cx (max-width:490px) {
  .dscx .cx-preferences nav svg { display:none }
  .dscx .cx-preferences nav { flex-wrap:wrap }
  .dscx .cx-preferences nav button { padding:8px 9px }
}
.dscx .cx-sheet.cx-stats { padding-block:14px }
.dscx .cx-logout { text-align:right; padding:13px 0 }
.dscx .cx-logout .cx-action { margin-left:8px }
.dscx .cx-logout .cx-danger {color:var(--red)}
.dscx .cx-logout p {margin:0 0 10px; text-align:left}
.dscx .cx-id { background:var(--soft); border-bottom:1px solid var(--line); padding:16px 20px; gap:12px }
.dscx .cx-avatar { display:grid; place-items:center; width:36px; height:36px; color:var(--accent); background:var(--blue-bg); border-radius:50%; corner-shape:round }
.dscx .cx-id>button { color:var(--sub); margin-left:auto; padding:8px }
.dscx .cx-skill-install { margin:12px 0 }
.dscx .cx-skill-install summary { cursor:pointer; padding:12px 0; font-weight:550 }
.dscx .cx-skill-install input[hidden] { display:none }
.dscx .cx-pref-line.cx-login-picker { justify-content:center }
.dscx .cx-device { padding:34px 24px; text-align:center }
.dscx .cx-device h2 { font-weight:550; margin:0 0 10px; font-size:1.5em }
.dscx .cx-device p { margin:0 auto 22px; color:var(--sub); line-height:1.8 }
.dscx .cx-device p.cx-error { margin-top:15px; color:var(--red) }
.dscx .cx-device .cx-action { display:flex; margin:8px auto 0; border:none; color:var(--muted) }
.dscx .cx-device small { margin:20px auto 0 }
.dscx .cx-code-ticket { display:inline-flex; max-width:100%; gap:12px; align-items:center; padding:12px 14px 12px 22px; border:1px dashed color-mix(in srgb,var(--accent) 45%,transparent); border-radius:13px; background:var(--blue-bg); user-select:text }
.dscx .cx-code-ticket code { font:550 clamp(15px,4.5cqw,25px)/1.4 var(--mono); letter-spacing:.12em; color:var(--accent); min-width:0 }
.dscx .cx-auth-progress { margin:12px auto 24px; color:var(--sub); font-variant-numeric:tabular-nums }
/* Only the list scrolls. DSH positions its material against the shell. */
.dscx .cx-overlay.cx-commands {
  display:flex; flex-direction:column; overflow:clip; padding:4px; background:var(--card);
  --dsw-elevation-stroke-color:var(--dsw-alias-border-l1,var(--line));
  --dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);
  --dsh-scrollbar-width:6px; --dsh-scrollbar-thumb-border:2px; --dsh-scrollbar-track-margin:12px
}
.dscx .cx-commands[data-menu-material] { border:0; box-shadow:var(--dsw-elevation-prominent,var(--shadow)) }
.dscx .cx-commands .cx-command-list { min-height:0; overflow-x:hidden; overflow-y:auto; overscroll-behavior:contain }
.dscx .cx-command-section { padding:5px 8px 2px; font-size:.85em; font-weight:500; line-height:16px; color:var(--muted) }
.dscx .cx-command-section:not(:first-child) { margin-top:3px }
.dscx .cx-command-list button {
  display:flex; width:100%; min-height:34px; padding:6px 8px; gap:6px; justify-content:flex-start;
  border-radius:var(--row-radius); line-height:1.54; color:var(--ink)
}
.dscx .cx-command-list button:enabled:hover { background:transparent }
.dscx .cx-command-list button[aria-selected=true],.dscx .cx-command-list button[aria-selected=true]:enabled:hover,
.dscx .cx-resources .cx-command-list button:enabled:hover { background:var(--row-hover) }
.dscx .cx-command-list svg { color:var(--dsw-alias-menu-icon,var(--ink)) }
.dscx .cx-command-label { flex:none; max-width:40% }
.dscx .cx-command-alias,.dscx .cx-command-desc { font-size:.923em; line-height:1.5; color:var(--muted) }
.dscx .cx-command-alias { flex:none; max-width:25% }
.dscx .cx-command-desc { flex:1; text-align:right }

.dscx .cx-filter { border:1px solid var(--line); padding:7px 12px; color:var(--sub); border-radius:11px; margin-bottom:12px }
.dscx .cx-filter input { flex:1; color:var(--ink) }
.dscx .cx-filter button { padding:4px }
.dscx .cx-resources { padding:6px }
.dscx .cx-resources .cx-option { white-space:normal; overflow-wrap:anywhere }
.dscx .cx-server { padding:11px }
.dscx .cx-server small { margin-left:auto }
.dscx .cx-server small.cx-success { color:var(--green) }
.dscx .cx-add button:focus-visible,.dscx .cx-model-list button.cx-option:focus-visible { background:var(--soft); outline-offset:-2px }
.dscx .cx-overlay.cx-files { display:flex; flex-direction:column; border-radius:17px; font-size:max(13px,1em) }
.dscx .cx-files .cx-search { flex:none }
.dscx .cx-files [role=listbox] { overflow:auto; overscroll-behavior:contain; scrollbar-width:thin }
.dscx .cx-files .cx-option { gap:9px; padding:8px 10px }
.dscx .cx-files .cx-option[aria-selected=true] { background:var(--soft) }
.dscx .cx-files .cx-option small { margin:0; font-size:.9em; max-width:55% }
.dscx .cx-files .cx-ref-head { flex:none; gap:6px; padding:3px 5px 6px; color:var(--sub); border-bottom:1px solid var(--line) }
.dscx .cx-ref-head button,.dscx .cx-ref-foot button { padding:6px 8px; flex:none }
.dscx .cx-ref-head select { background:var(--card); color:var(--ink); margin-left:auto; font:inherit; border:1px solid var(--line); border-radius:8px; padding:4px; max-width:54% }
.dscx .cx-ref-list { min-height:0; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin }
.dscx .cx-ref-body { background:var(--soft); color:var(--ink); padding:10px; border:none; border-radius:10px; resize:none; font:inherit; line-height:1.6; height:150px; min-height:44px; margin:8px 3px; user-select:text }
.dscx .cx-ref-foot { flex:none; justify-content:space-between; padding:2px 4px; gap:6px; color:var(--sub) }
.dscx .cx-ref-foot button { background:var(--blue-bg); color:var(--accent) }
.dscx .cx-ref-foot button:disabled { opacity:.55 }
.dscx .cx-info { color:var(--sub) }
@container cx (max-width:720px) {
  .dscx .cx-actions span:not(.cx-dot) {display:none}
  .dscx .cx-actions button.cx-new { margin-left:0 }
}
@container cx (max-width:435px) {
  .dscx .cx-bar { gap:1px; padding-inline:7px }
  .dscx .cx-pref-line select {max-width:100%}
  .dscx .cx-page-body { width:92% }
  .dscx .cx-device {padding:25px 12px}
  .dscx .cx-sheet:not(.cx-account) {padding-inline:12px}
}
`
