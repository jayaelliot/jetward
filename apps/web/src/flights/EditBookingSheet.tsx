import { BOOKING_FIELDS, type BookingField, type FlightView } from "@jetward/core";
import { useEffect, useId, useState } from "preact/hooks";
import { editBooking } from "../data/outbox.ts";
import { selectFlights, selectOnline, useStore } from "../data/store.ts";
import { showToast } from "../lib/toast.ts";
import { Button } from "../ui/Button.tsx";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { TextField } from "../ui/Field.tsx";
import { ModalSheet } from "../ui/ModalSheet.tsx";
import { closeFlightModal, removeFlightNow, useFlightModals } from "./flight-actions.ts";
import "./EditBookingSheet.css";

type Vals = Record<BookingField, string>;

/** `list` (a datalist of suggestions) isn't in TextField's typed props; it reaches the input. */
const listAttr = (id: string) => ({ list: id }) as Record<string, string>;

function fromBooking(f: FlightView): Vals {
  return {
    seat: f.booking.seat ?? "",
    cabin: f.booking.cabin ?? "",
    reason: f.booking.reason ?? "",
    notes: f.booking.notes ?? "",
    pnr: f.booking.pnr ?? "",
  };
}

/**
 * Edit booking details. Private to the signed-in user.
 * Saves through the offline outbox, so it works without a connection. A follower keeps
 * only notes and the trip reason; seat, cabin and booking reference belong to a traveller.
 */
function EditBookingSheet({
  flight,
  open,
  online,
}: {
  flight: FlightView | null;
  open: boolean;
  online: boolean;
}) {
  const [vals, setVals] = useState<Vals>(() =>
    flight ? fromBooking(flight) : { seat: "", cabin: "", reason: "", notes: "", pnr: "" },
  );
  const notesId = useId();
  // Start from the saved values each time it opens.
  useEffect(() => {
    if (open && flight) setVals(fromBooking(flight));
  }, [open, flight?.id]);

  const changed = flight
    ? BOOKING_FIELDS.filter((k) => vals[k].trim() !== (flight.booking[k] ?? ""))
    : [];
  const traveller = flight?.role !== "follower";
  const set = (k: BookingField) => (v: string) => setVals((cur) => ({ ...cur, [k]: v }));

  function save() {
    if (!flight || changed.length === 0) {
      closeFlightModal();
      return;
    }
    const patch: Partial<Record<BookingField, string | null>> = {};
    for (const k of changed) patch[k] = vals[k].trim() || null;
    void editBooking(flight.id, patch);
    closeFlightModal();
    showToast(online ? "Saved." : "Saved on this device. It syncs when you're back online.");
  }

  return (
    <ModalSheet
      open={open}
      title={traveller ? "Booking details" : "Your notes"}
      onClose={closeFlightModal}
      dirty={changed.length > 0}
      discardTitle="Discard your changes?"
      footer={
        <Button variant="primary" block onClick={save} disabled={changed.length === 0}>
          Save
        </Button>
      }
    >
      <form
        class="eb-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <p class="eb-lock t-foot">
          Only you can see these. Friends who follow this flight never do.
        </p>
        {traveller ? (
          <div class="eb-pair">
            <TextField
              label="Seat"
              value={vals.seat}
              onValue={set("seat")}
              maxLength={20}
              autoCapitalize="characters"
              autoComplete="off"
              data-autofocus=""
            />
            <TextField
              label="Cabin"
              value={vals.cabin}
              onValue={set("cabin")}
              maxLength={40}
              {...listAttr("eb-cabins")}
            />
          </div>
        ) : null}
        <datalist id="eb-cabins">
          <option value="Economy" />
          <option value="Premium economy" />
          <option value="Business" />
          <option value="First" />
        </datalist>
        <div class={traveller ? "eb-pair" : "eb-one"}>
          {traveller ? (
            <TextField
              label="Booking ref"
              value={vals.pnr}
              onValue={set("pnr")}
              maxLength={12}
              autoCapitalize="characters"
              autoComplete="off"
              spellcheck={false}
            />
          ) : null}
          <TextField
            label="Trip"
            value={vals.reason}
            onValue={set("reason")}
            maxLength={40}
            {...listAttr("eb-reasons")}
            hint={traveller ? undefined : "Why you're following it, for your own list."}
          />
        </div>
        <datalist id="eb-reasons">
          <option value="Leisure" />
          <option value="Business" />
          <option value="Crew" />
          <option value="Other" />
        </datalist>
        <div class="ui-field">
          <label for={notesId} class="ui-field__label t-caps">
            Notes
          </label>
          <textarea
            id={notesId}
            class="ui-input eb-notes"
            rows={4}
            maxLength={2000}
            value={vals.notes}
            onInput={(e) => set("notes")(e.currentTarget.value)}
          />
        </div>
        {!online ? (
          <p class="eb-offline t-foot">You're offline. Changes save here and sync later.</p>
        ) : null}
      </form>
    </ModalSheet>
  );
}

/** The flight page's modals: Edit booking and "Remove KL 897?". Mount once in the frame. */
export function FlightModals() {
  const flights = useStore(selectFlights);
  const online = useStore(selectOnline);
  const m = useFlightModals();
  const editing = m.edit ? (flights.find((f) => f.id === m.edit) ?? null) : null;
  const removing = m.remove ? (flights.find((f) => f.id === m.remove) ?? null) : null;
  return (
    <>
      <EditBookingSheet flight={editing} open={editing != null} online={online} />
      <ConfirmDialog
        open={removing != null}
        title={removing ? `Remove ${removing.label}?` : "Remove this flight?"}
        message={
          removing?.manual
            ? "Flights added by hand are deleted for good."
            : "You can add it again later."
        }
        cancelLabel="Cancel"
        confirmLabel="Remove"
        onCancel={closeFlightModal}
        onConfirm={() => {
          if (removing) void removeFlightNow(removing);
        }}
      />
    </>
  );
}
