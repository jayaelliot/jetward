import type { ImportSource } from "@jetward/core";
import { ApiError } from "./api.ts";

export interface ImportRowMessage {
  line: number;
  label: string;
  message: string;
}

export interface ImportSkippedRow {
  line: number;
  label: string;
  reason: string;
}

export interface ImportCommitResult {
  batchId: string | null;
  source: ImportSource;
  imported: number;
  errors: ImportRowMessage[];
  warnings: ImportRowMessage[];
  skipped: ImportSkippedRow[];
}

export interface ImportBatch {
  id: string;
  source: ImportSource;
  rowCount: number;
  /** Unix epoch seconds, as returned by the Worker. */
  createdAt: number;
  undoneAt: number | null;
}

export interface ImportBatchList {
  batches: ImportBatch[];
}

export interface UndoImportResult {
  batchId: string;
  undone: true;
  removed: number;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "offline");
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    const code =
      typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
        ? body.error
        : "error";
    // Keep the established API error shape, but never expose arbitrary response fields.
    throw new ApiError(response.status, code);
  }
  if (typeof body !== "object" || body === null) {
    throw new ApiError(response.status, "bad_response");
  }
  return body as T;
}

/** Commits the exact CSV text the browser previewed, without wrapping or rewriting it. */
export function commitImport(csv: string, source: ImportSource): Promise<ImportCommitResult> {
  return request<ImportCommitResult>(`/api/imports?source=${source}`, {
    method: "POST",
    headers: { "Content-Type": "text/csv" },
    body: csv,
  });
}

export function listImportBatches(): Promise<ImportBatchList> {
  return request<ImportBatchList>("/api/imports/batches");
}

export function undoImportBatch(id: string): Promise<UndoImportResult> {
  return request<UndoImportResult>(`/api/imports/batches/${encodeURIComponent(id)}/undo`, {
    method: "POST",
  });
}

export interface FlightExport {
  blob: Blob;
  fileName: string;
}

const EXPORT_FALLBACK_NAME = "jetward-flights.csv";

/** Reads a plain `filename="…"` from Content-Disposition; anything unexpected gets a safe default. */
export function exportFileName(disposition: string | null): string {
  const name = /filename="([^"]+)"/u.exec(disposition ?? "")?.[1] ?? "";
  return /^[\w.-]{1,80}\.csv$/u.test(name) ? name : EXPORT_FALLBACK_NAME;
}

/** Fetches the signed-in user's flights as a Jetward v1 CSV file. */
export async function fetchFlightExport(fetchImpl: typeof fetch = fetch): Promise<FlightExport> {
  let response: Response;
  try {
    response = await fetchImpl("/api/imports/export.csv", { credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "offline");
  }
  const type = response.headers.get("Content-Type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (!response.ok) {
    let code = "error";
    try {
      const body = (await response.json()) as { error?: unknown };
      if (typeof body.error === "string") code = body.error;
    } catch {
      // Not JSON: keep the generic code.
    }
    throw new ApiError(response.status, code);
  }
  if (type !== "text/csv") throw new ApiError(response.status, "bad_response");
  const text = await response.text();
  return {
    blob: new Blob([text], { type: "text/csv;charset=utf-8" }),
    fileName: exportFileName(response.headers.get("Content-Disposition")),
  };
}

interface SaveEnv {
  document: Pick<Document, "createElement" | "body">;
  url: Pick<typeof URL, "createObjectURL" | "revokeObjectURL">;
  later: (run: () => void) => void;
}

/** Hands the file to the browser's download (or the share sheet in the iPhone app). */
export function saveFile(
  file: FlightExport,
  env: SaveEnv = {
    document,
    url: URL,
    // Safari can still be reading the blob just after the click; free it a moment later.
    later: (run) => setTimeout(run, 1000),
  },
): void {
  const href = env.url.createObjectURL(file.blob);
  try {
    const link = env.document.createElement("a");
    link.href = href;
    link.download = file.fileName;
    link.rel = "noopener";
    link.hidden = true;
    env.document.body.append(link);
    link.click();
    link.remove();
  } finally {
    env.later(() => env.url.revokeObjectURL(href));
  }
}
