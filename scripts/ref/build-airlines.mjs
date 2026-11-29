import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_URL =
  "https://raw.githubusercontent.com/jpatokal/openflights/master/data/airlines.dat";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUTPUT_PATH = join(ROOT, "packages/core/src/data/airlines.json");
const OVERRIDES_PATH = join(ROOT, "scripts/ref/airlines-overrides.json");

function parseCsvRow(line, lineNumber) {
  const fields = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (quoted) {
      if (character === '"') {
        if (line[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
    } else if (character === '"' && field.trim() === "") {
      field = "";
      quoted = true;
    } else if (character === ",") {
      fields.push(field.trim());
      field = "";
    } else {
      field += character;
    }
  }

  if (quoted) {
    throw new Error(`Unclosed quoted field on airlines.dat line ${lineNumber}`);
  }
  fields.push(field.trim());
  return fields;
}

function valueOrEmpty(value) {
  return value === "\\N" ? "" : value;
}

function parseAirlines(text) {
  const airlines = new Map();
  const lines = text.split(/\r?\n/);

  for (const [index, line] of lines.entries()) {
    if (line.trim() === "") continue;

    const fields = parseCsvRow(line, index + 1);
    if (fields.length < 8) {
      throw new Error(`Expected 8 fields on airlines.dat line ${index + 1}`);
    }

    const [name, iataCode, icaoCode, country, active] = [
      fields[1],
      fields[3],
      fields[4],
      fields[6],
      fields[7],
    ];
    const iata = valueOrEmpty(iataCode ?? "").toUpperCase();
    const icao = valueOrEmpty(icaoCode ?? "").toUpperCase();
    if (active !== "Y" || !/^[A-Z0-9]{2}$/.test(iata) || !/^[A-Z0-9]{3}$/.test(icao)) {
      continue;
    }

    airlines.set(icao, [icao, iata, valueOrEmpty(name ?? ""), valueOrEmpty(country ?? "")]);
  }

  return airlines;
}

function applyOverrides(airlines, overrides) {
  const seen = new Set();
  for (const override of overrides) {
    const { icao, iata, name, country } = override;
    if (
      !/^[A-Z0-9]{3}$/.test(icao) ||
      !/^[A-Z0-9]{2}$/.test(iata) ||
      !name ||
      !country ||
      seen.has(icao)
    ) {
      throw new Error(`Invalid or duplicate airline override for ${icao || "unknown ICAO"}`);
    }
    seen.add(icao);
    airlines.set(icao, [icao, iata, name, country]);
  }

  return [...airlines.values()].sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
}

async function main() {
  const temporaryDirectory = await mkdtemp(join(tmpdir(), "jetward-airlines-"));
  try {
    const response = await fetch(SOURCE_URL);
    if (!response.ok) {
      throw new Error(`Could not download airlines.dat: ${response.status} ${response.statusText}`);
    }

    const sourcePath = join(temporaryDirectory, "airlines.dat");
    await writeFile(sourcePath, new Uint8Array(await response.arrayBuffer()));
    const sourceText = await readFile(sourcePath, "utf8");
    const overrides = JSON.parse(await readFile(OVERRIDES_PATH, "utf8"));
    const airlines = applyOverrides(parseAirlines(sourceText), overrides);

    await mkdir(dirname(OUTPUT_PATH), { recursive: true });
    const json = `[
${airlines.map((airline) => `  ${JSON.stringify(airline)}`).join(",\n")}
]
`;
    await writeFile(OUTPUT_PATH, json);
    console.log(
      `Wrote ${airlines.length} airlines (${Buffer.byteLength(json)} bytes) to ${OUTPUT_PATH}`,
    );
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

await main();
