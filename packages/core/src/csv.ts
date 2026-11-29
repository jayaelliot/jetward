/**
 * Minimal CSV reader (RFC 4180 style) for imports: a leading BOM, quoted fields with commas,
 * doubled quotes and line breaks inside quotes, and CRLF, LF or CR row ends. Rows that are
 * completely empty are skipped. Pure.
 */
export class CsvRowLimitError extends Error {
  constructor(readonly rowCount: number) {
    super("The CSV contains too many logical records.");
  }
}

export function parseCsv(input: string, maxRecords?: number): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let touched = false; // anything seen on this row (a quote, a char or a comma)

  const endRow = () => {
    row.push(field);
    field = "";
    if (touched && !(row.length === 1 && row[0] === "")) {
      rows.push(row);
      if (maxRecords != null && rows.length > maxRecords) {
        throw new CsvRowLimitError(rows.length);
      }
    }
    row = [];
    touched = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      touched = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
      touched = true;
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else {
      field += ch;
      touched = true;
    }
  }
  if (quoted) throw new Error("The file ends inside a quoted field (a quote is not closed).");
  if (touched) endRow();
  return rows;
}
