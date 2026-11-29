import { MAX_PASSPORTS, usablePassports, type VisaMatrix } from "@jetward/core";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { usePassports } from "../../data/passports.ts";
import { onSignOut } from "../../data/sign-out.ts";
import { navigate } from "../../lib/router.ts";
import { useEntryData } from "../../ref/entry-data.ts";
import { Page } from "../../shell/Page.tsx";
import { Banner } from "../../ui/Banner.tsx";
import { Button } from "../../ui/Button.tsx";
import { CountrySheet } from "../../ui/CountrySheet.tsx";
import { Disclaimer } from "../../ui/Disclaimer.tsx";
import { IconCloudOff, IconGlobe, IconPlus } from "../../ui/icons.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { AddPassportSheet } from "./AddPassportSheet.tsx";
import { Chips } from "./Chips.tsx";
import { useCountries } from "./countries.ts";
import { EntryList } from "./EntryList.tsx";
import { EntryMap } from "./EntryMap.tsx";
import { activeFilter, type EntryFilter } from "./entry-map.ts";
import { rememberWhereScroll, takeWhereScroll } from "./scroll-memo.ts";
import { whereModel } from "./where-model.ts";
import { heroSub, moreLine, summarySentence, withLine } from "./where-text.ts";
import "./Where.css";

type View = "map" | "list";
/** Kept for the session: it starts on Map. */
let lastView: View = "map";

export const getLastWhereView = (): View => lastView;
/** Tests only; the screen sets it directly. */
export const setLastWhereView = (v: View) => {
  lastView = v;
};
/** Sign-out or account switch: the next account starts on Map. */
export function resetWhereView() {
  lastView = "map";
}
onSignOut(resetWhereView);

const BACK = { label: "Passport", fallback: "/passport" } as const;

/**
 * Where can I go: the summary, the two disclaimer lines, a Map | List switch and
 * the chosen view, all from the bundled entry table, so it works offline. Empty, loading and error
 * states are its own.
 */
export function WhereCanIGo() {
  const { passports, ready, online } = usePassports();
  const data = useEntryData();
  const [adding, setAdding] = useState(false);

  const mine = data.matrix ? usablePassports(passports, data.matrix) : [];

  let body: ComponentChildren;
  if (!ready) {
    body = <Skeleton />;
  } else if (data.status === "absent") {
    body = <NotInstalled />;
  } else if (passports.length === 0 || (data.matrix && mine.length === 0)) {
    body = <Empty dataDate={data.matrix?.dataDate} onAdd={() => setAdding(true)} />;
  } else if (data.status === "error") {
    body = (
      <>
        <Banner
          tone="neutral"
          icon={<IconCloudOff />}
          title="The entry table isn't on this device yet"
          action={{ label: "Try again", onClick: data.retry }}
        >
          Open the app once with a connection, then try again.
        </Banner>
        <Disclaimer class="wg-after" />
      </>
    );
  } else if (!data.matrix) {
    body = <Skeleton />;
  } else {
    body = (
      <Loaded
        matrix={data.matrix}
        passports={mine}
        add={{
          // The raw list, not the usable one: a passport the table lacks still takes a slot.
          full: passports.length >= MAX_PASSPORTS,
          online,
          onAdd: () => setAdding(true),
        }}
      />
    );
  }

  return (
    <Page title="Where can I go" back={BACK}>
      <div class="wg-page">{body}</div>
      <AddPassportSheet open={adding} onClose={() => setAdding(false)} />
    </Page>
  );
}

/**
 * This server has no entry table: the public repository does not ship the dataset, so whoever runs
 * the server generates it once with `pnpm ref:visa` and deploys again. Nothing to retry here.
 */
function NotInstalled() {
  return (
    <>
      <Banner
        tone="neutral"
        icon={<IconGlobe />}
        title="Entry rules aren't installed on this server"
      >
        The person who runs this server can add them: run <code>pnpm ref:visa</code>, then build and
        deploy again. The rest of the app works without them.
      </Banner>
      <Disclaimer class="wg-after" />
    </>
  );
}

/** What the "Add a passport" button needs (Settings has the same limit and offline rule). */
interface AddState {
  full: boolean;
  online: boolean;
  onAdd: () => void;
}

function Loaded({
  matrix,
  passports,
  add,
}: {
  matrix: VisaMatrix;
  passports: string[];
  add: AddState;
}) {
  const noteId = useId();
  const [view, setViewState] = useState<View>(lastView);
  const [chosen, setFilter] = useState<EntryFilter>("all");
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const { shapes, failed } = useCountries();
  const root = useRef<HTMLDivElement>(null);
  // Coming back from the full-screen map: the scroll position it left from, once.
  const backTo = useRef<number | null>(takeWhereScroll());

  const model = useMemo(() => whereModel(passports, matrix), [passports, matrix]);
  const { summary, chips } = model;
  const filter = activeFilter(chips, chosen);

  useEffect(() => {
    const top = backTo.current;
    if (top == null) return;
    backTo.current = null;
    const scroller = root.current?.closest(".pg");
    requestAnimationFrame(() => requestAnimationFrame(() => scroller?.scrollTo({ top })));
  }, []);
  const sentence = summarySentence(summary, passports);
  const more = moreLine(summary.withVisaEasy);

  function setView(v: View) {
    lastView = v;
    setViewState(v);
  }
  function pick(code: string) {
    setPicked(code);
    setOpen(true);
  }
  const chipRow = <Chips chips={chips} filter={filter} onFilter={setFilter} />;
  function openMap() {
    rememberWhereScroll(root.current?.closest(".pg")?.scrollTop ?? 0);
    navigate("/passport/where/map");
  }

  return (
    <div ref={root} class="wg-contents">
      <section class="wg-sum" aria-label="Summary">
        <p class="wg-hero" aria-hidden="true">
          {summary.withoutVisa}
        </p>
        <p class="t-subhead" aria-hidden="true">
          {heroSub(summary.withoutVisa)}
        </p>
        {more ? (
          <p class="t-foot wg-sum__more" aria-hidden="true">
            {more}
          </p>
        ) : null}
        <div class="wg-with">
          <p class="t-foot wg-sum__more" aria-hidden="true">
            {withLine(passports)}
          </p>
          {add.full ? null : (
            <Button
              variant="plain"
              small
              icon={<IconPlus size={16} stroke={2.4} />}
              disabled={add.online ? false : "focusable"}
              aria-describedby={add.online ? undefined : noteId}
              onClick={add.onAdd}
            >
              Add a passport
            </Button>
          )}
          {add.online ? null : (
            <p id={noteId} class="t-foot wg-with__note">
              Changing passports needs a connection.
            </p>
          )}
        </div>
        <p class="vh">{sentence}</p>
      </section>
      <Disclaimer class="wg-after" dataDate={matrix.dataDate} />
      <Segmented<View>
        class="wg-seg"
        label="View"
        value={view}
        options={[
          { value: "map", label: "Map" },
          { value: "list", label: "List" },
        ]}
        onChange={setView}
      />
      {view === "map" ? (
        <>
          <EntryMap
            shapes={shapes}
            kinds={model.kinds}
            onOpen={openMap}
            label={`World map shaded by entry type. ${sentence}`}
          />
          <p class="vh">The list view has every country.</p>
          <ul class="t-foot wg-legend" aria-label="Map colours">
            {LEGEND.map(([kind, word]) => (
              <li key={word}>
                <span class={`wg-sw wg-sw--${kind}`} aria-hidden="true" />
                {word}
              </li>
            ))}
          </ul>
          <p class="t-foot wg-hint">
            Tap the map to zoom in and tap a country. Every country is also in the list.
          </p>
          {failed && !shapes ? (
            <p class="t-foot wg-hint">The country shapes didn't load. The list has everything.</p>
          ) : null}
          <p class="t-foot wg-credit">Map: Natural Earth</p>
        </>
      ) : (
        <EntryList map={model.map} via={model.via} filter={filter} chips={chipRow} onPick={pick} />
      )}
      <CountrySheet
        open={open}
        code={picked}
        passports={passports}
        matrix={matrix}
        onClose={() => setOpen(false)}
      />
    </div>
  );
}

/** The four map colours under the still picture; the swatch class is the tier's first kind. */
const LEGEND = [
  ["free", "Free to go"],
  ["voa", "Easy visa"],
  ["required", "Visa required"],
  ["none", "No entry"],
] as const;

/** No passport yet: replaces everything under the title. */
function Empty({ dataDate, onAdd }: { dataDate: string | undefined; onAdd: () => void }) {
  return (
    <div class="wg-empty">
      <span class="wg-empty__disc" aria-hidden="true">
        <IconGlobe size={28} stroke={1.75} />
      </span>
      <h2 class="t-title2">Add your passport</h2>
      <p class="t-subhead t-ink2">
        Choose the country that issued it to see where it lets you go without a visa.
      </p>
      <Button onClick={onAdd}>Add your passport</Button>
      <p class="t-foot t-ink2">Only the country is saved. Never shared with friends.</p>
      <Disclaimer class="wg-after" dataDate={dataDate} />
    </div>
  );
}

/** Loading: bars where the numbers will be, the map box, three rows. */
function Skeleton() {
  return (
    <div class="wg-skel" aria-busy="true">
      <p class="vh" role="status">
        Loading
      </p>
      <span class="wg-skel__hero" aria-hidden="true" />
      <span class="wg-skel__map" aria-hidden="true" />
      <div class="wg-skel__rows" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}
