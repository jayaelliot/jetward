import { ImportFormatError, iataFromIcao, icaoFromIata } from "@jetward/core";
import { useEffect, useId, useState } from "preact/hooks";
import { ApiError } from "../../data/api.ts";
import {
  type ImportPreview,
  importFileSizeError,
  previewImport,
  skipReasonText,
} from "../../data/import-preview.ts";
import {
  commitImport,
  fetchFlightExport,
  type ImportBatch,
  type ImportCommitResult,
  listImportBatches,
  saveFile,
  undoImportBatch,
} from "../../data/imports.ts";
import { getState, selectFlights, selectOnline, useStore } from "../../data/store.ts";
import { refreshFromCache, syncNow } from "../../data/sync.ts";
import { airportsFull, allAirports, loadAirports } from "../../ref/airports.ts";
import { Button } from "../../ui/Button.tsx";
import { Group } from "../../ui/Field.tsx";
import "./DataSection.css";

const MAX_RECENT_BATCHES = 20;

export function DataSection() {
  const flights = useStore(selectFlights);
  const online = useStore(selectOnline);
  const id = useId();
  const [fileName, setFileName] = useState("");
  const [fileText, setFileText] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [fileError, setFileError] = useState("");
  const [reading, setReading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitError, setCommitError] = useState("");
  const [commitMessage, setCommitMessage] = useState("");
  const [commitResult, setCommitResult] = useState<ImportCommitResult | null>(null);
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const [historyMessage, setHistoryMessage] = useState("");
  const [undoing, setUndoing] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [exportMessage, setExportMessage] = useState("");

  async function refreshBatches() {
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const result = await listImportBatches();
      setBatches(Array.isArray(result.batches) ? result.batches.slice(0, MAX_RECENT_BATCHES) : []);
    } catch (error) {
      setHistoryError(apiMessage(error, "load import history"));
    } finally {
      setHistoryLoading(false);
    }
  }

  useEffect(() => {
    void refreshBatches();
  }, []);

  async function chooseFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;

    setFileName(file.name);
    setFileText(null);
    setPreview(null);
    setFileError("");
    setCommitError("");
    setCommitMessage("");
    setCommitResult(null);

    const sizeError = importFileSizeError(file.size);
    if (sizeError) {
      setFileError(sizeError);
      return;
    }

    setReading(true);
    try {
      // Check the size above before asking the browser to read the file.
      const text = await file.text();
      await loadAirports();
      if (!airportsFull()) {
        throw new Error("The airport list is not ready. Connect and choose the file again.");
      }
      const airportByCode = new Map(allAirports().map((airport) => [airport.iata, airport]));
      const nextPreview = previewImport(
        text,
        {
          iataFromIcao,
          icaoFromIata,
          airport: (iata) => {
            const airport = airportByCode.get(iata.toUpperCase());
            return airport
              ? { iata: airport.iata, tz: airport.tz, lat: airport.lat, lon: airport.lon }
              : null;
          },
        },
        flights,
        Date.now() / 1000,
      );
      setFileText(text);
      setPreview(nextPreview);
      setCommitMessage(
        `Preview ready. ${nextPreview.committable} flight${nextPreview.committable === 1 ? "" : "s"} can be imported.`,
      );
    } catch (error) {
      setFileError(
        error instanceof ImportFormatError
          ? error.message
          : error instanceof Error
            ? error.message
            : "This file could not be read. Choose a valid CSV file and try again.",
      );
    } finally {
      setReading(false);
    }
  }

  async function importFile() {
    if (!fileText || !preview || preview.committable === 0 || committing) return;
    setCommitting(true);
    setCommitError("");
    setCommitMessage("");
    setCommitResult(null);
    try {
      // The source is what the shared parser detected; the Worker rejects any other value.
      const result = await commitImport(fileText, preview.source);
      setCommitResult(result);
      // The server's answer replaces the preview, so the same file can't be sent twice by accident.
      setFileText(null);
      setPreview(null);
      let refreshed = true;
      try {
        await syncNow();
        await refreshFromCache();
        refreshed = !getState().error;
      } catch {
        refreshed = false;
      }
      const imported =
        result.imported === 0
          ? "No flights were added."
          : `${result.imported} flight${result.imported === 1 ? "" : "s"} added.`;
      const skipped = result.skipped.length
        ? ` ${result.skipped.length} duplicate${result.skipped.length === 1 ? "" : "s"} skipped.`
        : "";
      setCommitMessage(
        `${imported}${skipped}${refreshed ? "" : " Your flight list may need a refresh."}`,
      );
      await refreshBatches();
    } catch (error) {
      setCommitError(apiMessage(error, "import this file"));
    } finally {
      setCommitting(false);
    }
  }

  async function undoBatch(batch: ImportBatch) {
    if (undoing) return;
    setUndoing(batch.id);
    setHistoryError("");
    setHistoryMessage("");
    try {
      const result = await undoImportBatch(batch.id);
      let refreshed = true;
      try {
        await syncNow();
        await refreshFromCache();
        refreshed = !getState().error;
      } catch {
        refreshed = false;
      }
      setHistoryMessage(
        `Import undone. ${result.removed} flight${result.removed === 1 ? "" : "s"} removed from your log.${refreshed ? "" : " Your flight list may need a refresh."}`,
      );
      await refreshBatches();
    } catch (error) {
      setHistoryError(apiMessage(error, "undo this import"));
    } finally {
      setUndoing(null);
    }
  }

  async function exportFlights() {
    if (exporting) return;
    setExporting(true);
    setExportError("");
    setExportMessage("");
    try {
      const file = await fetchFlightExport();
      saveFile(file);
      setExportMessage(`${file.fileName} is ready.`);
    } catch (error) {
      setExportError(apiMessage(error, "export your flights"));
    } finally {
      setExporting(false);
    }
  }

  const fileErrorId = `${id}-file-error`;
  const canImport = Boolean(fileText && preview?.committable);
  const commitDisabled = !canImport || committing || reading;

  return (
    <div class="d-section">
      <Group
        level={2}
        title="Import flights"
        footer="The preview runs on this device. When you import, Jetward sends the original CSV to check it again."
      >
        <div class="d-import">
          <div class="d-file">
            <label for={`${id}-file`} class="t-subhead">
              Choose a CSV file
            </label>
            <input
              id={`${id}-file`}
              type="file"
              accept=".csv,text/csv"
              aria-invalid={fileError ? "true" : undefined}
              aria-describedby={fileError ? fileErrorId : undefined}
              disabled={reading || committing}
              onChange={chooseFile}
            />
            {fileName ? <p class="d-file__name">{fileName}</p> : null}
          </div>

          {reading ? (
            <p class="d-state" role="status" aria-live="polite">
              Reading and checking the file on this device…
            </p>
          ) : null}
          {fileError ? (
            <p id={fileErrorId} class="d-state d-state--error" role="alert">
              {fileError}
            </p>
          ) : null}

          {preview ? (
            <section class="d-preview" aria-labelledby={`${id}-preview-title`}>
              <h3 id={`${id}-preview-title`} class="t-subhead">
                Preview
              </h3>
              <p class="d-detected t-foot">
                {preview.source === "flighty" ? "Flighty export" : "Jetward CSV"}
              </p>
              <p class="d-counts t-foot">
                <span>Past: {preview.counts.past}</span>
                <span>Upcoming: {preview.counts.upcoming}</span>
                <span>Duplicates: {preview.counts.duplicate}</span>
                <span>Warnings: {preview.counts.warnings}</span>
                <span>Errors: {preview.counts.errors}</span>
              </p>
              {preview.rows.length ? (
                // biome-ignore lint/a11y/noRedundantRoles: Safari drops list semantics once list-style is none (base.css)
                <ol class="d-preview__list" role="list">
                  {preview.rows.map((row) => {
                    const rowId = `${id}-row-${row.line}`;
                    const detailId = `${rowId}-detail`;
                    const warningId = `${rowId}-warning`;
                    return (
                      <li
                        id={rowId}
                        key={row.line}
                        class={`d-preview__row d-preview__row--${row.status}`}
                        aria-describedby={
                          [row.message ? detailId : null, row.warnings.length ? warningId : null]
                            .filter(Boolean)
                            .join(" ") || undefined
                        }
                      >
                        <div class="d-preview__main">
                          <span class="d-preview__label">{statusLabel(row.status)}</span>
                          <span class="d-preview__flight">{row.label}</span>
                          <span class="d-preview__line">Row {row.line}</span>
                        </div>
                        {row.message ? (
                          <p id={detailId} class="d-preview__detail">
                            {row.message}
                          </p>
                        ) : null}
                        {row.warnings.length ? (
                          <p id={warningId} class="d-preview__warning">
                            Warning: {row.warnings.join("; ")}
                          </p>
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p class="d-preview__empty t-body t-ink2">No flight rows were found.</p>
              )}
            </section>
          ) : null}

          {commitError ? (
            <p class="d-state d-state--error" role="alert" aria-live="assertive">
              {commitError}
            </p>
          ) : null}
          {commitMessage ? (
            <p class="d-state" role="status" aria-live="polite" aria-atomic="true">
              {commitMessage}
            </p>
          ) : null}
          {commitResult ? <ServerResults result={commitResult} /> : null}

          {preview && preview.committable === 0 ? (
            <p id={`${id}-nothing-to-import`} class="d-state d-state--muted">
              There are no new valid flights to import.
            </p>
          ) : null}
          {!online ? (
            <p id={`${id}-offline`} class="d-state d-state--muted">
              Importing needs a connection.
            </p>
          ) : null}
          <Button
            block
            loading={committing ? "Importing…" : false}
            disabled={
              !online && canImport && !reading && !committing
                ? "focusable"
                : preview?.committable === 0 && !committing
                  ? "focusable"
                  : commitDisabled
            }
            aria-describedby={
              !online && canImport
                ? `${id}-offline`
                : preview?.committable === 0
                  ? `${id}-nothing-to-import`
                  : undefined
            }
            onClick={() => void importFile()}
          >
            Import flights
          </Button>
        </div>
      </Group>

      <Group
        level={2}
        title="Recent imports"
        action={
          historyError ? (
            <Button variant="plain" small onClick={() => void refreshBatches()}>
              Retry
            </Button>
          ) : undefined
        }
        footer="Undo takes that import's flights out of your log. A flight someone else also has stays in theirs."
      >
        {!online ? (
          <p id={`${id}-history-offline`} class="d-history__note t-body t-ink2">
            Undoing an import needs a connection.
          </p>
        ) : null}
        {historyLoading ? (
          <p class="d-history__note t-body t-ink2" role="status" aria-live="polite">
            Loading import history…
          </p>
        ) : null}
        {historyError ? (
          <p class="d-history__note d-state--error" role="alert">
            {historyError}
          </p>
        ) : null}
        {historyMessage ? (
          <p class="d-history__note d-state" role="status" aria-live="polite" aria-atomic="true">
            {historyMessage}
          </p>
        ) : null}
        {!historyLoading && !historyError && batches.length === 0 ? (
          <p class="d-history__note t-body t-ink2">No imports yet.</p>
        ) : null}
        {batches.length ? (
          // biome-ignore lint/a11y/noRedundantRoles: Safari drops list semantics once list-style is none (base.css)
          <ol class="d-batches" role="list">
            {batches.map((batch) => (
              <li class="d-batch" key={batch.id}>
                <div class="d-batch__text">
                  <span class="d-batch__title">
                    {batch.source === "flighty" ? "Flighty" : "CSV import"}
                  </span>
                  <span class="d-batch__meta">
                    {batch.rowCount} flight{batch.rowCount === 1 ? "" : "s"} ·{" "}
                    {formatDate(batch.createdAt)}
                  </span>
                  <span
                    class={`d-batch__status ${batch.undoneAt ? "d-batch__status--undone" : "d-batch__status--active"}`}
                  >
                    {batch.undoneAt ? "Undone" : "Active"}
                  </span>
                </div>
                {!batch.undoneAt ? (
                  <Button
                    variant="destructive"
                    small
                    loading={undoing === batch.id ? "Undoing…" : false}
                    disabled={
                      undoing && undoing !== batch.id ? true : !online ? "focusable" : false
                    }
                    aria-describedby={!online ? `${id}-history-offline` : undefined}
                    aria-label={`Undo ${batch.source === "flighty" ? "Flighty" : "CSV"} import from ${formatDate(batch.createdAt)}`}
                    onClick={() => void undoBatch(batch)}
                  >
                    Undo
                  </Button>
                ) : null}
              </li>
            ))}
          </ol>
        ) : null}
      </Group>

      <Group
        level={2}
        title="Export flights"
        footer="A CSV of every flight you travel on, with your seat, booking code and notes. Flights you only follow are left out. You can import the file again here."
      >
        <div class="d-import">
          {exportError ? (
            <p class="d-state d-state--error" role="alert">
              {exportError}
            </p>
          ) : null}
          {exportMessage ? (
            <p class="d-state" role="status" aria-live="polite" aria-atomic="true">
              {exportMessage}
            </p>
          ) : null}
          {!online ? (
            <p id={`${id}-export-offline`} class="d-state d-state--muted">
              Exporting needs a connection.
            </p>
          ) : null}
          <Button
            block
            variant="secondary"
            loading={exporting ? "Preparing CSV…" : false}
            disabled={!online && !exporting ? "focusable" : false}
            aria-describedby={!online ? `${id}-export-offline` : undefined}
            onClick={() => void exportFlights()}
          >
            Download CSV
          </Button>
        </div>
      </Group>
    </div>
  );
}

function ServerResults({ result }: { result: ImportCommitResult }) {
  const rows = [
    ...result.errors.map((row) => ({ ...row, kind: "Error" })),
    ...result.warnings.map((row) => ({ ...row, kind: "Warning" })),
    ...result.skipped.map((row) => ({
      ...row,
      message: skipReasonText(row.reason),
      kind: "Skipped",
    })),
  ];
  if (rows.length === 0) return null;
  return (
    // biome-ignore lint/a11y/noRedundantRoles: Safari drops list semantics once list-style is none (base.css)
    <ul class="d-server-results" role="list" aria-label="Server import checks">
      {rows.map((row, index) => (
        <li key={`${row.line}-${row.kind}-${index}`}>
          <span class="d-server-results__kind">
            {row.kind} · row {row.line}
          </span>
          <span>
            {row.label}: {row.message}
          </span>
        </li>
      ))}
    </ul>
  );
}

function statusLabel(status: ImportPreview["rows"][number]["status"]): string {
  switch (status) {
    case "past":
      return "Past flight";
    case "upcoming":
      return "Upcoming flight";
    case "duplicate":
      return "Not imported";
    case "error":
      return "Error";
  }
}

function formatDate(value: number): string {
  const date = new Date(value * 1000);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function apiMessage(error: unknown, action: string): string {
  if (error instanceof ApiError) {
    if (error.offline) return `A connection is needed to ${action}. Try again when you're online.`;
    if (error.status === 401) return "Your session has ended. Sign in again, then try once more.";
    if (error.status === 409 && action === "import this file") {
      return "The import changed while you were reviewing it. Choose the file again to see a fresh preview.";
    }
    if (error.status === 413) {
      return "This file is over the 1 MiB or 500-row limit. Choose a smaller CSV file.";
    }
    if (error.status === 422) {
      return "The server found no valid flights to import. Fix the rows marked in the preview or choose another file.";
    }
    if (error.code === "bad_csv") {
      return "The server couldn't read this CSV. Choose a supported Flighty or Jetward CSV.";
    }
  }
  return `Couldn't ${action}. Try again.`;
}
