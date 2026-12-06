import { type Source, sourceGroups } from "../lib/data-sources.ts";
import { useEntryData } from "../ref/entry-data.ts";
import { Page } from "../shell/Page.tsx";
import { Group } from "../ui/Field.tsx";
import { IconExternalLink } from "../ui/icons.tsx";
import "./DataSources.css";

/**
 * Data sources, pushed from Settings. The credits are required by
 * the sources' terms; the list and its wording live in lib/data-sources.ts with the reasons.
 */
export function DataSources() {
  const entry = useEntryData();
  const groups = sourceGroups(entry.matrix?.dataDate);
  return (
    <Page title="Data sources" back={{ label: "Back", fallback: "/settings" }}>
      <p class="ds-intro t-body">
        Jetward is built on these free sources. Thanks to the people who run them.
      </p>
      {groups.map((g) => (
        <Group level={2} key={g.title} title={g.title}>
          {g.sources.map((s) => (
            <div key={s.name} class="ui-row ds-row">
              <a
                class="ds-row__name t-headline"
                href={s.url}
                rel="noopener noreferrer"
                target="_blank"
              >
                {s.name}
                <IconExternalLink size={14} />
                <span class="vh"> (opens in a new tab)</span>
              </a>
              <span class="ds-row__used t-subhead">{s.used}</span>
              <Note source={s} />
            </div>
          ))}
        </Group>
      ))}
    </Page>
  );
}

/** The attribution line: the note, then its licence or upstream link, then any trailing text. */
function Note({ source: s }: { source: Source }) {
  const link = s.license ?? s.link;
  return (
    <span class="ds-row__note t-foot">
      {s.note}
      {link ? (
        <>
          {" "}
          <a href={link.url} rel="noopener noreferrer" target="_blank" class="ds-row__lic">
            {link.label}
            <IconExternalLink size={12} />
            <span class="vh"> (opens in a new tab)</span>
          </a>
        </>
      ) : null}
      {s.after ?? ""}
    </span>
  );
}
