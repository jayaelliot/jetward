import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/data/api.ts";
import { commitImport, exportFileName, fetchFlightExport, saveFile } from "../src/data/imports.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("import client", () => {
  it("posts the exact previewed CSV text with the detected source", async () => {
    const csv = '﻿Date,Airline\r\n"a, ""quoted""\nline",=1+1\r\n';
    const fetchMock = vi.fn(async () =>
      Response.json(
        { batchId: "b1", source: "flighty", imported: 1, errors: [], warnings: [], skipped: [] },
        { status: 201 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    await commitImport(csv, "flighty");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/imports?source=flighty");
    expect(init).toMatchObject({
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "text/csv" },
    });
    expect(init.body).toBe(csv);
  });

  it("maps a server conflict to an ApiError with its stable code", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ error: "conflict" }, { status: 409 }));
    await expect(commitImport("x", "csv")).rejects.toMatchObject({ status: 409, code: "conflict" });
  });
});

describe("flight export", () => {
  it("fetches the CSV same-origin and keeps the server's safe file name", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response("Jetward CSV Version,Date\r\n1,2026-01-10", {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": 'attachment; filename="jetward-flights-2026-11-14.csv"',
          },
        }),
    );
    const file = await fetchFlightExport(fetchMock as unknown as typeof fetch);
    expect(fetchMock).toHaveBeenCalledWith("/api/imports/export.csv", {
      credentials: "same-origin",
    });
    expect(file.fileName).toBe("jetward-flights-2026-11-14.csv");
    expect(file.blob.type).toBe("text/csv;charset=utf-8");
    expect(await file.blob.text()).toBe("Jetward CSV Version,Date\r\n1,2026-01-10");
  });

  it("rejects a non-CSV success, a signed-out reply and a network failure", async () => {
    const html = async () => new Response("<html>", { headers: { "Content-Type": "text/html" } });
    await expect(fetchFlightExport(html as unknown as typeof fetch)).rejects.toMatchObject({
      code: "bad_response",
    });
    const signedOut = async () => Response.json({ error: "unauthorized" }, { status: 401 });
    await expect(fetchFlightExport(signedOut as unknown as typeof fetch)).rejects.toMatchObject({
      status: 401,
      code: "unauthorized",
    });
    const offline = async () => {
      throw new TypeError("Failed to fetch");
    };
    const error = await fetchFlightExport(offline as unknown as typeof fetch).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).offline).toBe(true);
  });

  it("only accepts plain .csv file names from Content-Disposition", () => {
    expect(exportFileName('attachment; filename="jetward-flights-2026-11-14.csv"')).toBe(
      "jetward-flights-2026-11-14.csv",
    );
    expect(exportFileName('attachment; filename="../../evil.sh"')).toBe("jetward-flights.csv");
    expect(exportFileName(null)).toBe("jetward-flights.csv");
  });

  it("clicks a temporary download link and revokes the object URL afterwards", () => {
    const link = {
      href: "",
      download: "",
      rel: "",
      hidden: false,
      click: vi.fn(),
      remove: vi.fn(),
    };
    const append = vi.fn();
    const pending: (() => void)[] = [];
    const url = { createObjectURL: vi.fn(() => "blob:test"), revokeObjectURL: vi.fn() };
    const blob = new Blob(["x"], { type: "text/csv" });
    saveFile(
      { blob, fileName: "flights.csv" },
      {
        document: { createElement: () => link, body: { append } } as unknown as Document,
        url: url as unknown as typeof URL,
        later: (run) => pending.push(run),
      },
    );
    expect(url.createObjectURL).toHaveBeenCalledWith(blob);
    expect(link).toMatchObject({ href: "blob:test", download: "flights.csv", hidden: true });
    expect(append).toHaveBeenCalledWith(link);
    expect(link.click).toHaveBeenCalledTimes(1);
    expect(link.remove).toHaveBeenCalledTimes(1);
    expect(url.revokeObjectURL).not.toHaveBeenCalled();
    for (const run of pending) run();
    expect(url.revokeObjectURL).toHaveBeenCalledWith("blob:test");
  });
});
