import { type FlightView, formatFlightNumber, parseFlightNumber } from "@jetward/core";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { ApiError, api } from "../data/api.ts";
import { addManual, removeFlight } from "../data/outbox.ts";
import { getState, selectOnline, setState, useStore } from "../data/store.ts";
import { putFlight, refreshFromCache, syncNow } from "../data/sync.ts";
import { type AddStep, addFlightDirty, emptyManual, type ManualDraft } from "../lib/add-flight.ts";
import { lookupError, splitMessage } from "../lib/errors.ts";
import { clockText } from "../lib/format.ts";
import { buildManual } from "../lib/manual.ts";
import { useTimeCtx } from "../lib/me.ts";
import { showToast } from "../lib/toast.ts";
import { Banner } from "../ui/Banner.tsx";
import { Button } from "../ui/Button.tsx";
import { DateField, FlightNumberField } from "../ui/Field.tsx";
import { IconCloudOff, IconTriangleAlert } from "../ui/icons.tsx";
import { ModalSheet } from "../ui/ModalSheet.tsx";
// Pins the stylesheet order: Pill sat here before Candidates (which uses it) moved out.
import "../ui/Pill.tsx";
import { Segmented } from "../ui/Segmented.tsx";
import { AirportSearch } from "./AirportPicker.tsx";
import { type Candidate, Candidates } from "./Candidates.tsx";
import { type AirportEnd, ManualFlightForm } from "./ManualFlightForm.tsx";
import { flightHref } from "./row-model.ts";
import "./AddFlightSheet.css";

interface LookupResponse {
  marketedAs: { carrier: string; number: string } | null;
  candidates: Candidate[];
}

type Role = "traveller" | "follower";

interface AddFlightSheetProps {
  open: boolean;
  onClose: () => void;
  /** Called after a tracked flight was added (not manual), so the app can offer push alerts. */
  onTrackedAdded: (wasFirst: boolean) => void;
}

const today = () => new Date().toLocaleDateString("en-CA"); // local YYYY-MM-DD

const ROLES = [
  { value: "traveller", label: "I'm on this flight" },
  { value: "follower", label: "I'm following it" },
] as const;

/**
 * Add flight: a large modal with three steps. Look a flight up by
 * number and date, pick the leg and say whether you are on it or following it, or enter it by
 * hand (which works offline through the outbox). Closing with unsaved input asks first.
 */
export function AddFlightSheet({ open, onClose, onTrackedAdded }: AddFlightSheetProps) {
  const ctx = useTimeCtx();
  const online = useStore(selectOnline);
  const formId = useId();
  const manualId = useId();
  const noteId = useId();
  const errId = `${noteId}-err`;
  const [step, setStep] = useState<AddStep>("form");
  const [query, setQuery] = useState("");
  const [date, setDate] = useState(today());
  const [error, setError] = useState<{ text: string; offerManual: boolean } | null>(null);
  const [lookup, setLookup] = useState<LookupResponse | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [role, setRole] = useState<Role>("traveller");
  const [manual, setManual] = useState<ManualDraft>(() => emptyManual(today()));
  const [end, setEnd] = useState<AirportEnd>("origin");
  const [numberBad, setNumberBad] = useState(false);

  const content = useRef<HTMLDivElement>(null);
  const shownStep = useRef<AddStep>("form");
  const errorBox = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);

  useEffect(() => {
    requestId.current++;
    if (!open) return;
    setStep("form");
    setError(null);
    setLookup(null);
    setPicked(null);
    setRole("traveller");
    setQuery("");
    setDate(today());
    setManual(emptyManual(today()));
    setEnd("origin");
    setNumberBad(false);
    shownStep.current = "form";
  }, [open]);

  // Move focus when the screen changes (not when only the busy state does), so it never drops
  // onto <body> as the old button disappears.
  useEffect(() => {
    const screen = (s: AddStep) => (s === "looking" ? "form" : s === "adding" ? "pick" : s);
    const prev = shownStep.current;
    shownStep.current = step;
    if (!open || screen(prev) === screen(step)) return;
    const raf = requestAnimationFrame(() => {
      const root = content.current;
      if (!root) return;
      const target =
        prev === "airport"
          ? root.querySelector<HTMLElement>(`[data-airport-field="${end}"]`)
          : root.querySelector<HTMLElement>("[data-autofocus]");
      (target ?? root).focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [step, open, end]);

  // A new message is announced (role="alert") and brought into view above the pinned button.
  useEffect(() => {
    if (error) errorBox.current?.scrollIntoView({ block: "nearest" });
  }, [error]);

  const close = () => {
    requestId.current++;
    onClose();
  };

  const setM = (patch: Partial<ManualDraft>) => setManual((cur) => ({ ...cur, ...patch }));
  const toManual = () => {
    setError(null);
    setStep("manual");
  };

  async function doLookup(e: Event) {
    const request = ++requestId.current;
    e.preventDefault();
    setError(null);
    setNumberBad(false);
    const parsed = parseFlightNumber(query);
    if (!parsed) {
      setNumberBad(true);
      setError(lookupError(new ApiError(400, "not_a_flight_number")));
      return;
    }
    if (!date) {
      setError({ text: "Pick the date of the flight.", offerManual: false });
      return;
    }
    if (!getState().online) {
      setError(lookupError(new ApiError(0, "offline")));
      return;
    }
    setStep("looking");
    try {
      const res = await api<LookupResponse>("/api/flights/lookup", {
        body: { query: formatFlightNumber(parsed), date },
      });
      if (request !== requestId.current) return;
      setLookup(res);
      const free = res.candidates.filter((c) => !c.warnings.includes("duplicate"));
      setPicked(
        res.candidates.length === 1 ? (res.candidates[0]?.id ?? null) : (free[0]?.id ?? null),
      );
      setRole("traveller");
      setStep("pick");
    } catch (err) {
      if (request !== requestId.current) return;
      if (err instanceof ApiError && err.status === 401) setState({ auth: "signed_out" });
      setError(lookupError(err));
      setStep("form");
    }
  }

  async function add() {
    const c = lookup?.candidates.find((x) => x.id === picked);
    const parsed = parseFlightNumber(query);
    if (!c) return;
    const request = ++requestId.current;
    setStep("adding");
    setError(null);
    try {
      const wasFirst = !getState().flights.some((f) => !f.manual);
      const res = await api<{ flight: FlightView }>("/api/flights", {
        body: {
          flightId: c.id,
          role,
          ...(parsed ? { marketing: { carrier: parsed.carrier, number: parsed.number } } : {}),
        },
      });
      if (request !== requestId.current) return;
      await putFlight(res.flight);
      await refreshFromCache();
      if (request !== requestId.current) return;
      void syncNow();
      const id = res.flight.id;
      showToast(`Added ${res.flight.label}, ${c.origin} to ${c.dest}`, {
        label: "Undo",
        run: () => void removeFlight(id),
      });
      close();
      onTrackedAdded(wasFirst);
    } catch (err) {
      if (request !== requestId.current) return;
      if (err instanceof ApiError && err.status === 401) setState({ auth: "signed_out" });
      setError(lookupError(err, "add"));
      setStep("pick");
    }
  }

  function submitManual(e: Event) {
    e.preventDefault();
    const r = buildManual(manual, Math.floor(Date.now() / 1000));
    if (!r.ok) {
      setError({ text: r.error, offerManual: false });
      return;
    }
    const preview = r.preview;
    void addManual(r.body, preview).then((tempId) => {
      showToast(`Added ${preview.origin.iata} to ${preview.dest.iata}`, {
        label: "Undo",
        run: () => void removeFlight(tempId),
      });
    });
    onClose();
  }

  const selected = lookup?.candidates.find((c) => c.id === picked) ?? null;
  const dup = selected?.warnings.includes("duplicate") ?? false;
  const past = selected?.warnings.includes("past_date") ?? false;
  const dirty = addFlightDirty(step, query, manual, today());

  const looking = step === "looking";
  const adding = step === "adding";
  const offlineNote = splitMessage(lookupError(new ApiError(0, "offline")).text);

  const errorBanner = error ? (
    <div ref={errorBox} id={errId}>
      <ErrorBanner
        text={error.text}
        onManual={error.offerManual && step === "form" ? toManual : undefined}
      />
    </div>
  ) : null;

  let title = "Add flight";
  let footer: preact.ComponentChildren = null;
  let body: preact.ComponentChildren = null;
  let onBack: (() => void) | undefined;

  if (step === "form" || looking) {
    footer = (
      <>
        <Button
          type="submit"
          form={formId}
          block
          loading={looking ? "Looking up…" : false}
          disabled={online ? false : "focusable"}
          aria-describedby={online ? undefined : noteId}
        >
          Look up flight
        </Button>
        <Button variant="plain" block onClick={toManual} disabled={looking}>
          No match? Add it by hand
        </Button>
      </>
    );
    body = (
      <form id={formId} class="af-form" onSubmit={doLookup} noValidate>
        <FlightNumberField
          label="Flight number"
          placeholder="KL 1521"
          value={query}
          onValue={(v) => {
            setQuery(v);
            setNumberBad(false);
          }}
          invalid={numberBad && error != null}
          describedBy={error ? errId : undefined}
        />
        <DateField
          label="Departure date"
          value={date}
          onValue={setDate}
          hint="The local date at the airport it leaves from."
        />
        {!online ? (
          <div id={noteId}>
            <Banner
              tone="neutral"
              icon={<IconCloudOff />}
              title={offlineNote.title}
              class="af-banner"
            >
              {offlineNote.body}
            </Banner>
          </div>
        ) : null}
        {errorBanner}
      </form>
    );
  } else if ((step === "pick" || adding) && lookup) {
    const n = lookup.candidates.length;
    footer = (
      <>
        <Button
          block
          loading={adding ? "Adding…" : false}
          disabled={!selected ? true : dup ? "focusable" : false}
          aria-describedby={dup ? `${noteId}-dup` : undefined}
          onClick={() => void add()}
        >
          Add flight
        </Button>
        <Button
          variant="plain"
          block
          disabled={adding}
          onClick={() => {
            setError(null);
            setStep("form");
          }}
        >
          Back
        </Button>
      </>
    );
    body = (
      <div class="af-pick">
        <div class="af-pick__head">
          <h3 class="t-title2" id={`${noteId}-h`}>
            {n === 1 ? "Is this the flight?" : "Which flight?"}
          </h3>
          {n > 1 ? (
            <p class="t-subhead af-muted">{n} legs run under that number on that day.</p>
          ) : null}
        </div>
        <Candidates
          items={lookup.candidates}
          picked={picked}
          onPick={setPicked}
          labelledBy={`${noteId}-h`}
          disabled={adding}
          renderTime={(c) => (c.dep != null ? clockText(c.dep, c.originTz, ctx) : null)}
        />
        {dup && selected ? (
          <p id={`${noteId}-dup`} class="af-warn t-foot" role="status">
            <IconTriangleAlert />
            <span>
              You already have this flight.{" "}
              <a href={flightHref(selected.id)} onClick={close}>
                Open it
              </a>
            </span>
          </p>
        ) : null}
        {past && !dup ? (
          <p class="af-warn t-foot" role="status">
            <IconTriangleAlert />
            <span>This date is in the past. You can still add it for your records.</span>
          </p>
        ) : null}
        <div class="af-role">
          <p id={`${noteId}-role`} class="ui-field__label t-caps">
            Your role
          </p>
          <Segmented
            label="Your role"
            labelledBy={`${noteId}-role`}
            value={role}
            options={ROLES}
            onChange={setRole}
            disabled={adding}
          />
        </div>
        {errorBanner}
      </div>
    );
  } else if (step === "manual") {
    title = "Add by hand";
    const manualPreview = buildManual(manual, Math.floor(Date.now() / 1000));
    onBack = () => {
      setError(null);
      setStep("form");
    };
    footer = (
      <Button type="submit" form={manualId} block>
        Add flight
      </Button>
    );
    body = (
      <ManualFlightForm
        formId={manualId}
        manual={manual}
        preview={manualPreview}
        setM={setM}
        onSubmit={submitManual}
        onOpenAirport={(which) => {
          setEnd(which);
          setStep("airport");
        }}
        errorBanner={errorBanner}
      />
    );
  } else {
    // step === "airport"
    const from = end === "origin";
    title = from ? "From" : "To";
    onBack = () => setStep("manual");
    body = (
      <AirportSearch
        key={end}
        label={title}
        onPick={(a) => {
          setM(from ? { origin: a } : { dest: a });
          setStep("manual");
        }}
      />
    );
  }

  return (
    <ModalSheet
      open={open}
      title={title}
      onClose={close}
      onBack={onBack}
      dirty={dirty}
      discardTitle="Discard this flight?"
      footer={footer}
    >
      <div ref={content} class="af-content" tabIndex={-1}>
        {body}
      </div>
    </ModalSheet>
  );
}

/** An error in a banner above the button, in the words of lib/errors.ts. */
function ErrorBanner({ text, onManual }: { text: string; onManual: (() => void) | undefined }) {
  const m = splitMessage(text);
  return (
    <Banner
      tone="bad"
      role="alert"
      title={m.title}
      class="af-banner"
      action={onManual ? { label: "Add it by hand", onClick: onManual } : undefined}
    >
      {m.body}
    </Banner>
  );
}
