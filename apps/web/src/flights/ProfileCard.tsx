import { type FlightView, isAirborne, isFinished } from "@jetward/core";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { phaseOf } from "../lib/describe.ts";
import { clock, type TimeCtx } from "../lib/format.ts";
import { useSettings } from "../lib/me.ts";
import { altitudeText, speedText } from "../lib/units.ts";
import { setReplay } from "../map/stage.ts";
import { requestSheetDetent } from "../shell/HomeSheet.tsx";
import { Button } from "../ui/Button.tsx";
import { prefersReducedMotion } from "../ui/layer.ts";
import { PROFILE_H, PROFILE_W, profileModel, readoutAt } from "./profile-model.ts";
import "./ProfileCard.css";

/** A replay runs the whole recorded path in this long, whatever the flight's length. */
const PLAY_MS = 12_000;

/** Gap kept above the card when it is scrolled to the top of the sheet's body. */
const SCROLL_AIR = 8;

/**
 * Flight profile, under Times on a landed flight with a recorded path:
 * the numbers the path gives, and its altitude profile. Dragging along the profile (or the
 * slider it hides, by keyboard) replays the flight: the map puts the plane where it was then.
 * Play runs the whole path in 12 s. Leaving the page ends the replay.
 * Starting a replay asks the sheet to drop to its replay detent and brings this card to the top of
 * it, so the map shows the plane while the readout and chart stay in view; ending it gives the
 * sheet back.
 */
export function ProfileCard({ f, now, ctx }: { f: FlightView; now: number; ctx: TimeCtx }) {
  const settings = useSettings();
  const phase = phaseOf(f, now).phase;
  const done = isFinished(phase);
  // In the air: "Profile so far" over the merged live track, with no replay.
  const airborne = !done && isAirborne(phase);
  const m = useMemo(
    () =>
      done
        ? profileModel(f, settings)
        : airborne
          ? profileModel(f, settings, { live: true })
          : null,
    [
      done,
      airborne,
      f.track,
      f.origin,
      f.dest,
      settings.distance,
      settings.altitude,
      settings.speed,
    ],
  );
  const [at, setAt] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const raf = useRef<number | undefined>(undefined);
  const card = useRef<HTMLElement>(null);

  useEffect(() => {
    setReplay(at == null ? null : { id: f.id, at });
  }, [at, f.id]);
  useEffect(
    () => () => {
      if (raf.current) cancelAnimationFrame(raf.current);
      setReplay(null);
      requestSheetDetent(null);
    },
    [],
  );

  if (!m) return null;
  const model = m;

  /** Room for the map, then this card at the top of the sheet once the sheet has settled. */
  function makeRoom() {
    requestSheetDetent("replay", () => {
      // The card itself, not its title: the readout, chart and Pause all have to fit above the edge.
      const el = card.current?.querySelector<HTMLElement>(".pf") ?? card.current;
      const body = el?.closest<HTMLElement>(".sh-sheet__body");
      if (!el || !body) return;
      const top =
        el.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
      body.scrollTo({
        top: Math.max(0, top - SCROLL_AIR),
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
    });
  }

  function stop() {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = undefined;
    setPlaying(false);
  }

  function play() {
    if (playing) {
      stop();
      return;
    }
    makeRoom();
    const span = model.end - model.start;
    const from = at != null && at < model.end ? (at - model.start) / span : 0;
    const t0 = performance.now() - from * PLAY_MS;
    setPlaying(true);
    let lastUpdate = -100;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / PLAY_MS);
      const elapsed = t - t0;
      if (elapsed - lastUpdate >= 100 || k === 1) {
        setAt(model.start + k * span);
        lastUpdate = elapsed;
      }
      if (k < 1) raf.current = requestAnimationFrame(step);
      else {
        raf.current = undefined;
        setPlaying(false);
      }
    };
    raf.current = requestAnimationFrame(step);
  }

  const r = at != null ? readoutAt(model, at) : null;
  const tz = f.origin.tz;
  const readout = r
    ? [
        clock(r.at, tz, ctx).main,
        r.altFt != null ? altitudeText(r.altFt, settings) : null,
        r.kmh != null ? speedText(r.kmh, settings) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;

  return (
    <section ref={card} class="fd-section" aria-labelledby="fd-profile-h">
      <h2 id="fd-profile-h" class="fd-section__title t-title2">
        {airborne ? "Profile so far" : "Flight profile"}
      </h2>
      <div class="fd-card pf">
        <dl class="pf-stats">
          {model.stats.map((s) => (
            <div key={s.key} class="pf-stat">
              <dt class="t-caps">{s.label}</dt>
              <dd>
                <span class="pf-stat__value tnum">{s.value}</span>
                {s.note ? <span class="pf-stat__note t-foot">{s.note}</span> : null}
              </dd>
            </div>
          ))}
        </dl>

        <div class="pf-chart">
          {airborne ? null : (
            <p class="pf-readout t-foot tnum" aria-hidden="true">
              {readout ?? "Drag along the profile to replay the flight"}
            </p>
          )}
          <div class="pf-plot">
            <svg
              viewBox={`0 0 ${PROFILE_W} ${PROFILE_H}`}
              preserveAspectRatio="none"
              aria-hidden="true"
              focusable="false"
            >
              <path class="pf-area" d={model.area} />
              {model.runs.map((run) => (
                <polyline
                  key={`${run.kind}${run.points[0]?.[0]}`}
                  class={run.kind === "gap" ? "pf-line pf-line--gap" : "pf-line"}
                  points={run.points.map((p) => p.join(",")).join(" ")}
                />
              ))}
            </svg>
            {r ? (
              <span
                class="pf-cursor"
                style={{ left: `${r.x * 100}%`, "--y": `${r.y * 100}%` }}
                aria-hidden="true"
              />
            ) : null}
            {airborne ? null : (
              <input
                class="pf-scrub"
                type="range"
                min={model.start}
                max={model.end}
                step={1}
                value={at ?? model.start}
                aria-label="Replay the flight"
                aria-valuetext={readout ?? "Start of the recorded path"}
                onInput={(e) => {
                  stop();
                  if (at == null) makeRoom();
                  setAt(Number(e.currentTarget.value));
                }}
              />
            )}
          </div>
          <div class="pf-axis t-foot tnum" aria-hidden="true">
            <span>{clock(model.start, tz, ctx).main}</span>
            <span>{airborne ? "Latest" : clock(model.end, f.dest.tz, ctx).main}</span>
          </div>
        </div>

        {airborne ? null : (
          <div class="pf-actions">
            <Button variant="secondary" onClick={play}>
              {playing ? "Pause" : at != null && at < model.end ? "Resume" : "Replay flight"}
            </Button>
            {at != null && !playing ? (
              <Button
                variant="plain"
                onClick={() => {
                  stop();
                  setAt(null);
                  requestSheetDetent(null);
                }}
              >
                Show whole path
              </Button>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
