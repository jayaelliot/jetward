import {
  bestTime,
  isAirborne,
  localDate,
  localTime,
  type PublicFlight,
  type PublicStatus,
  publicStatus,
  scheduledTime,
} from "@jetward/core";
import { TOKENS_CSS } from "./tokens.ts";

/*
 * The share page: one plain HTML string, no app bundle, no map, no cookies. The only
 * script refreshes <main> every 60 s while the tab is visible; its SHA-256 goes into the CSP, so
 * nothing else can ever run on this page. Times are airport-local; first name only.
 */

const DAY = 86_400;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** "Sun 22 Nov", the local date at the airport. */
function dayLabel(epoch: number, tz: string): string {
  const [y, m, d] = localDate(epoch, tz).split("-").map(Number);
  const dow = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay();
  return `${DAYS[dow]} ${d} ${MONTHS[(m ?? 1) - 1]}`;
}

/** "Amsterdam", or the code when we have no city. */
const placeOf = (a: { iata: string; city?: string }) => a.city ?? a.iata;

/* ---- Script and styles ------------------------------------------------------------------------ */

/**
 * Refresh: every 60 s while the tab is visible, and at once when it becomes visible,
 * fetch this URL again and swap <main>. Stops once the new <main> has `data-final` (or the link has
 * ended, 410). A failed fetch keeps the old content. `<time data-local>` shows the viewer's own
 * clock for "Updated".
 */
export const REFRESH_SCRIPT = `(function(){
var main=document.querySelector("main");
if(!main)return;
var timer=0,busy=false;
function local(){
var els=document.querySelectorAll("time[data-local]");
for(var i=0;i<els.length;i++){
var d=new Date(els[i].getAttribute("datetime"));
if(!isNaN(d))els[i].textContent=d.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit",hour12:false});
}
}
function stop(){clearInterval(timer);timer=0;document.removeEventListener("visibilitychange",onvis)}
function tick(){
if(busy||document.visibilityState!=="visible")return;
busy=true;
fetch(location.href,{cache:"no-store",credentials:"omit"}).then(function(r){
if(r.status!==200&&r.status!==410)throw 0;
return r.text().then(function(t){return[r.status,t]});
}).then(function(x){
var next=new DOMParser().parseFromString(x[1],"text/html").querySelector("main");
if(!next)return;
main.replaceWith(next);main=next;local();
if(x[0]===410||main.hasAttribute("data-final"))stop();
}).catch(function(){}).then(function(){busy=false});
}
function onvis(){if(document.visibilityState==="visible")tick()}
local();
if(main.hasAttribute("data-final"))return;
document.addEventListener("visibilitychange",onvis);
timer=setInterval(tick,60000);
})();`;

let scriptHash: string | undefined;
/** `'sha256-…'` of the refresh script, for the CSP (computed once). */
export async function refreshScriptSource(): Promise<string> {
  if (!scriptHash) {
    const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(REFRESH_SCRIPT));
    scriptHash = `'sha256-${btoa(String.fromCharCode(...new Uint8Array(d)))}'`;
  }
  return scriptHash;
}

export async function contentSecurityPolicy(): Promise<string> {
  return [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    `script-src ${await refreshScriptSource()}`,
    "connect-src 'self'",
    "img-src data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

const FONT = 'system-ui,-apple-system,"SF Pro Text","Helvetica Neue",sans-serif';

const STYLES = `${TOKENS_CSS}
*{box-sizing:border-box}
html{font-size:17px;-webkit-text-size-adjust:100%}
@media (pointer:coarse){@supports (font:-apple-system-body){html{font:-apple-system-body}}}
body{margin:0;background:var(--canvas);color:var(--ink);font-family:${FONT};font-size:calc(17*var(--px));line-height:1.3;-webkit-font-smoothing:antialiased}
main{max-width:480px;margin:0 auto;padding:calc(8px + env(safe-area-inset-top,0px)) max(20px,env(safe-area-inset-right,0px)) calc(32px + env(safe-area-inset-bottom,0px)) max(20px,env(safe-area-inset-left,0px))}
p{margin:0}
.ink2{color:var(--ink-2)}
.tab{font-variant-numeric:tabular-nums}
.who{display:flex;align-items:center;gap:10px;margin:8px 0 18px;font-size:calc(15*var(--px));line-height:1.35}
.disc{display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:50%;background:var(--fill);color:var(--ink-2);font-size:calc(13*var(--px));font-weight:600}
.head{font-size:calc(17*var(--px));font-weight:600;letter-spacing:-.01em}
.head .reg{font-weight:400;color:var(--ink-2)}
.route{display:grid;grid-template-columns:auto 1fr auto;align-items:end;gap:12px;margin-top:10px}
.iata{font-size:calc(48*min(var(--px),1.35px));font-weight:700;letter-spacing:-.035em;line-height:1}
.city{font-size:calc(13*var(--px));color:var(--ink-2);margin-top:4px}
.end{text-align:right}
.track{height:4px;border-radius:2px;background:var(--fill-2);position:relative;margin-bottom:22px}
.track.todo{background:repeating-linear-gradient(90deg,var(--fill-2) 0 6px,transparent 6px 10px)}
.track i{position:absolute;left:0;top:0;bottom:0;width:calc(12px + (100% - 24px)*var(--p));border-radius:2px;background:var(--accent)}
.track svg{position:absolute;top:-10px;left:calc(12px + (100% - 24px)*var(--p));width:24px;height:24px;margin-left:-12px;color:var(--accent);fill:currentColor;transform:rotate(90deg)}
.track.todo svg{color:var(--ink-2)}
.stat{margin:26px 0 20px;display:grid;gap:8px}
.pills{display:flex;gap:6px;flex-wrap:wrap}
.pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:calc(13*var(--px));line-height:1.2;font-weight:600;white-space:nowrap}
.pill i{width:7px;height:7px;border-radius:50%;background:currentColor}
.pill svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
.ok{color:var(--ok);background:var(--ok-bg)}
.warn{color:var(--warn);background:var(--warn-bg)}
.bad{color:var(--bad);background:var(--bad-bg)}
.neu{color:var(--ink-2);background:var(--fill)}
.count{font-size:calc(40*min(var(--px),1.35px));font-weight:700;letter-spacing:-.035em;color:var(--accent-text);font-variant-numeric:tabular-nums;line-height:1.05}
.count small{font-size:.5em;font-weight:600;color:var(--ink-2);letter-spacing:0}
.count .what{font-size:calc(20*var(--px));font-weight:600;color:var(--ink);letter-spacing:-.01em}
.card{background:var(--card);border-radius:16px;padding:4px 16px}
.row{display:grid;grid-template-columns:1fr auto auto;gap:4px 16px;padding:12px 0;align-items:baseline}
.row+.row{border-top:.5px solid var(--hairline)}
.row h2{margin:0;font-size:calc(17*var(--px));font-weight:600}
.tm{font-size:calc(20*var(--px));font-weight:600;font-variant-numeric:tabular-nums;text-align:right}
.tm sup{font-size:calc(11*var(--px));font-weight:600;color:var(--ink-2);vertical-align:super;line-height:0}
.tm.late{color:var(--warn)}
.tm.muted{color:var(--ink-2)}
.old{font-size:calc(15*var(--px));color:var(--ink-2);text-decoration:line-through;font-variant-numeric:tabular-nums;text-align:right}
.sub{grid-column:1/-1;font-size:calc(13*var(--px));color:var(--ink-2)}
.air{margin:16px 4px 0;display:grid;gap:2px}
.caps{font-size:calc(11*var(--px));line-height:1.2;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--ink-2)}
.air b{font-size:calc(20*var(--px));font-weight:600}
.foot{margin-top:24px;font-size:calc(13*var(--px));color:var(--ink-2);display:grid;gap:6px;text-align:center}
.foot a{color:var(--ink-2)}
.ended{min-height:70vh;display:grid;place-items:center;text-align:center}
.ended svg{width:44px;height:44px;color:var(--ink-3);fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.ended h1{margin:14px 0 0;font-size:calc(22*var(--px));line-height:1.25;font-weight:700;letter-spacing:-.016em;text-wrap:balance}
.ended p{margin:6px auto 0;max-width:280px;font-size:calc(15*var(--px));line-height:1.35;color:var(--ink-2)}
`;

/* ---- Pieces ----------------------------------------------------------------------------------- */

// Our own plane drawing, nose up in a 24-unit box (same as apps/web/src/ui/plane-path.ts).
const PLANE_PATH =
  "M12 1.8C12.85 1.8 13.35 2.7 13.35 3.9V9.2L21.4 13.6C21.75 13.8 21.9 14.1 21.9 14.45V15.1C21.9 15.4 21.6 15.6 21.3 15.5L13.35 13.2V18.3L16.1 20.1C16.3 20.25 16.4 20.45 16.4 20.7V21.2C16.4 21.45 16.15 21.6 15.9 21.55L12 20.6L8.1 21.55C7.85 21.6 7.6 21.45 7.6 21.2V20.7C7.6 20.45 7.7 20.25 7.9 20.1L10.65 18.3V13.2L2.7 15.5C2.4 15.6 2.1 15.4 2.1 15.1V14.45C2.1 14.1 2.25 13.8 2.6 13.6L10.65 9.2V3.9C10.65 2.7 11.15 1.8 12 1.8Z";

const ICON_CIRCLE_X =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>';
const ICON_LINK =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';

const pill = (tone: PublicStatus["tone"], text: string) =>
  `<span class="pill ${tone === "neutral" ? "neu" : tone}">${
    tone === "bad" ? ICON_CIRCLE_X : "<i></i>"
  }${esc(text)}</span>`;

/** The countdown in the stub's style: "52 min", "5 h 12 min". */
function countParts(seconds: number): string {
  const min = Math.max(0, Math.floor(seconds / 60));
  if (min < 1) return "<1 <small>min</small>";
  const h = Math.floor(min / 60);
  if (h === 0) return `${min} <small>min</small>`;
  return `${h} <small>h</small> ${String(min % 60).padStart(2, "0")} <small>min</small>`;
}

interface Row {
  title: string;
  /** The replaced time, struck through. */
  old: string | null;
  time: string | null;
  late: boolean;
  muted: boolean;
  /** Days after the departure date (a raised "+1"). */
  plus: number;
  sub: string[];
}

function rows(p: PublicFlight, st: PublicStatus, now: number): Row[] {
  const cancelled = st.phase === "cancelled";
  const t = p.times;
  const depBest = cancelled ? scheduledTime(t.gateDep) : bestTime(t.gateDep);
  const depSched = scheduledTime(t.gateDep);
  const arrTriple =
    t.gateArr.scheduled != null || t.gateArr.estimated != null || t.gateArr.actual != null
      ? t.gateArr
      : t.rwyArr;
  const arrBest = cancelled ? scheduledTime(arrTriple) : bestTime(arrTriple);
  const arrSched = scheduledTime(arrTriple);
  const lateOf = (best: number | null, sched: number | null) =>
    !cancelled && best != null && sched != null && best - sched >= 5 * 60;

  // More than a day out, the departure carries its date (the countdown is hidden then).
  const farOut =
    (st.phase === "future" || st.phase === "soon") && depBest != null && depBest - now > DAY;
  const depLate = lateOf(depBest, depSched);
  const arrLate = lateOf(arrBest, arrSched);
  const clock = (e: number, tz: string) => localTime(e, tz);

  const depSub = [placeOf(p.origin)];
  if (p.depTerminal) depSub.push(`Terminal ${p.depTerminal}`);
  if (p.depGate) depSub.push(`Gate ${p.depGate}`);
  else if (st.phase === "future" || st.phase === "soon") depSub.push("Gate not set yet");
  if (t.rwyDep.actual != null) depSub.push(`took off ${clock(t.rwyDep.actual, p.origin.tz)}`);

  const arrSub = [placeOf(p.dest)];
  if (p.arrTerminal) arrSub.push(`Terminal ${p.arrTerminal}`);
  if (p.arrGate) arrSub.push(`Gate ${p.arrGate}`);
  if (p.arrBelt) arrSub.push(`Belt ${p.arrBelt}`);
  if (st.phase === "diverted" && p.divertedTo) arrSub.push(`diverted to ${p.divertedTo}`);

  const plus =
    depBest != null && arrBest != null
      ? Math.max(
          0,
          Math.round(
            (Date.parse(`${localDate(arrBest, p.dest.tz)}T00:00:00Z`) -
              Date.parse(`${localDate(depBest, p.origin.tz)}T00:00:00Z`)) /
              (DAY * 1000),
          ),
        )
      : 0;

  return [
    {
      title: "Departure",
      old: depLate && depSched != null ? clock(depSched, p.origin.tz) : null,
      time:
        depBest == null
          ? null
          : farOut
            ? `${dayLabel(depBest, p.origin.tz)} · ${clock(depBest, p.origin.tz)}`
            : clock(depBest, p.origin.tz),
      late: depLate,
      muted: cancelled,
      plus: 0,
      sub: depSub,
    },
    {
      title: "Arrival",
      old: arrLate && arrSched != null ? clock(arrSched, p.dest.tz) : null,
      time: arrBest == null ? null : clock(arrBest, p.dest.tz),
      late: arrLate,
      muted: cancelled,
      plus,
      sub: arrSub,
    },
  ];
}

function rowHtml(r: Row): string {
  const time =
    r.time == null
      ? '<span class="tm muted">Not known yet</span>'
      : `<span class="tm${r.late ? " late" : r.muted ? " muted" : ""}">${esc(r.time)}${
          r.plus > 0 ? `<sup>+${r.plus}</sup>` : ""
        }</span>`;
  return `<div class="row"><h2>${r.title}</h2>${
    r.old ? `<span class="old">${esc(r.old)}</span>` : "<span></span>"
  }${time}<span class="sub">${r.sub.map(esc).join(" · ")}</span></div>`;
}

/** The text a link preview shows, by phase at fetch time. */
export function previewDescription(p: PublicFlight, st: PublicStatus): string {
  const t = p.times;
  switch (st.phase) {
    case "cancelled":
      return "Cancelled";
    case "diverted":
      return p.divertedTo ? `Diverted to ${p.divertedTo}` : "Diverted";
  }
  if (st.landedAt != null) {
    return `Landed ${localTime(st.landedAt, p.dest.tz)} in ${placeOf(p.dest)}`;
  }
  if (isAirborne(st.phase)) {
    const land = bestTime(t.gateArr) ?? bestTime(t.rwyArr);
    return land != null
      ? `In the air · lands ${localTime(land, p.dest.tz)} ${placeOf(p.dest)} time`
      : "In the air";
  }
  const dep = bestTime(t.gateDep);
  return dep != null
    ? `Departs ${localTime(dep, p.origin.tz)} ${dayLabel(dep, p.origin.tz)}, ${placeOf(p.origin)} time`
    : "Departure time not known yet";
}

function shell(title: string, head: string, main: string, withScript: boolean): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}</title>
${head}<link rel="icon" href="data:,">
<style>${STYLES}</style>
</head>
<body>
${main}
${withScript ? `<script>${REFRESH_SCRIPT}</script>\n` : ""}</body>
</html>`;
}

/** The flight page (screens 1 and 2). `now` is epoch seconds. */
export function renderSharePage(p: PublicFlight, now: number): string {
  const st = publicStatus(p, now);
  const start = p.firstName.trim() || "Someone";
  const initial = Array.from(start)[0]?.toUpperCase() ?? "?";
  const title = `${start} · ${p.flightNumber} ${p.origin.iata} → ${p.dest.iata}`;
  const description = previewDescription(p, st);

  // The plane stays inside the track: its centre runs from 12 px in to 12 px short of the end.
  const share = st.progress == null ? 0 : Math.round(st.progress * 1000) / 1000;
  const fill = Math.round(share * 100);
  const todo = st.progress == null;
  const trackLabel = todo
    ? "Not under way"
    : st.progress != null && st.progress >= 1
      ? "Flown in full"
      : `${fill} percent of the way`;
  const track = `<div class="track${todo ? " todo" : ""}" style="--p:${share}" role="img" aria-label="${trackLabel}">${
    todo ? "" : "<i></i>"
  }<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${PLANE_PATH}"/></svg></div>`;

  const pills = [pill(st.tone, st.word)];
  if (st.delayText) pills.push(pill("warn", st.delayText));

  let count = "";
  if (st.countdown) {
    count = `<div class="count">${countParts(st.countdown.seconds)} <span class="what">${
      st.countdown.to === "departure" ? "to departure" : "to landing"
    }</span></div>`;
  } else if (st.landedAt != null) {
    count = `<div class="count"><small>Landed</small> ${esc(localTime(st.landedAt, p.dest.tz))}</div>`;
  }

  const updated = new Date(now * 1000).toISOString();
  const main = `<main${st.final ? " data-final" : ""}>
<div class="who"><span class="disc" aria-hidden="true">${esc(initial)}</span><span><b>${esc(start)}</b> <span class="ink2">shared a flight</span></span></div>
<p class="head">${esc(p.flightNumber)}${p.airline ? ` <span class="reg">· ${esc(p.airline)}</span>` : ""}</p>
<div class="route">
<div><div class="iata">${esc(p.origin.iata)}</div>${p.origin.city ? `<div class="city">${esc(p.origin.city)}</div>` : ""}</div>
${track}
<div class="end"><div class="iata">${esc(p.dest.iata)}</div>${p.dest.city ? `<div class="city">${esc(p.dest.city)}</div>` : ""}</div>
</div>
<div class="stat"><div class="pills">${pills.join("")}</div>${count}</div>
<div class="card">${rows(p, st, now).map(rowHtml).join("")}</div>
${p.aircraftType ? `<div class="air"><span class="caps">Aircraft</span><b>${esc(p.aircraftType)}</b></div>` : ""}
<footer class="foot">
<span class="tab">Updated <time datetime="${updated}" data-local>${updated.slice(11, 16)} UTC</time> · Times are local to each airport</span>
<span>Flight data: AeroDataBox · Positions: adsb.lol (<a href="https://opendatacommons.org/licenses/odbl/1-0/" rel="noopener noreferrer">ODbL</a>)</span>
<span>Shared from Jetward, a private flight tracker</span>
</footer>
</main>`;
  const head = `<meta property="og:site_name" content="Jetward">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta name="description" content="${esc(description)}">
`;
  return shell(title, head, main, true);
}

/** The ended page (screen 3): no name, no flight data, no preview. Served with HTTP 410. */
export function renderEndedPage(): string {
  const main = `<main data-final class="ended"><div>${ICON_LINK}<h1>This link has ended</h1><p>The flight is over, or the person who shared it turned the link off.</p></div></main>`;
  return shell("Jetward", "", main, false);
}
