import type { UserSettings } from "@jetward/core";
import { selectFlights, useStore } from "../../data/store.ts";
import { Group } from "../../ui/Field.tsx";
import { SelectRow } from "./SelectRow.tsx";

/**
 * Passport home: automatic is the airport with the most departures; pinning one
 * keeps past stamps where they are when that changes. Offers the airports you have left from.
 */
export function HomeAirportSection({
  settings,
  change,
}: {
  settings: UserSettings;
  change: (patch: Partial<UserSettings>) => Promise<void>;
}) {
  const flights = useStore(selectFlights);
  const origins = new Map<string, number>();
  for (const f of flights) {
    if (f.role !== "traveller" || f.state.status === "cancelled") continue;
    const code = f.origin.iata.toUpperCase();
    origins.set(code, (origins.get(code) ?? 0) + 1);
  }
  const codes = [...origins.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  if (settings.homeAirport && !codes.includes(settings.homeAirport))
    codes.push(settings.homeAirport);
  if (codes.length === 0) return null;
  return (
    <Group
      level={2}
      title="Passport booklet"
      footer="Your home country gets no stamp. Automatic picks the airport you leave from most."
    >
      <SelectRow
        label="Home airport"
        value={settings.homeAirport ?? ""}
        options={[{ value: "", label: "Automatic" }, ...codes.map((c) => ({ value: c, label: c }))]}
        onChange={(v) => void change({ homeAirport: v || null })}
      />
    </Group>
  );
}
