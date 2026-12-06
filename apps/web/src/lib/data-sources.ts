// The credits page, as data.
// The credits are required by the sources' terms:
// AeroDataBox (free plan) needs visible attribution, and the AeroDataBox line also goes on every flight page;
// adsb.lol is the ADS-B source (live map) and is ODbL 1.0, so its attribution names the database and
// links the licence; OpenFreeMap tiles need OpenFreeMap, OpenMapTiles and OpenStreetMap credit
// (the map credit link in the corner leads here); the offline outline map is Natural Earth; icons are
// Lucide (ISC).

import { dataDateText } from "@jetward/core";
import { ONLINE_ATTRIBUTION } from "../map/basemap-style.ts";

export interface Source {
  name: string;
  url: string;
  /** What we use it for, in a few words. */
  used: string;
  /** The attribution line the source's terms ask for. */
  note: string;
  /** Licence the data is published under, linked as the ODbL attribution requires. */
  license?: { label: string; url: string };
  /** Any other link the note ends with (the channel or upstream it names); shown like `license`. */
  link?: { label: string; url: string };
  /** Text after the linked part, e.g. the upstream's own licence. */
  after?: string;
}

export interface SourceGroup {
  title: string;
  sources: Source[];
}

const ODBL_URL = "https://opendatacommons.org/licenses/odbl/";
const ODBL = { label: "Open Database License (ODbL)", url: ODBL_URL };

export const SOURCE_GROUPS: SourceGroup[] = [
  {
    title: "Flight status",
    sources: [
      {
        name: "AeroDataBox",
        url: "https://aerodatabox.com/",
        used: "Flight status, times, gates and aircraft",
        note: "Flight data: AeroDataBox, via",
        link: { label: "RapidAPI", url: "https://rapidapi.com/" },
      },
    ],
  },
  {
    title: "Positions",
    sources: [
      {
        name: "adsb.lol",
        url: "https://www.adsb.lol/",
        used: "Aircraft positions for take-off and landing alerts and the live position on the map",
        note: "adsb.lol data is licensed under",
        license: { label: "ODbL 1.0", url: ODBL_URL },
        after: ".",
      },
    ],
  },
  {
    title: "Map",
    sources: [
      {
        name: "OpenFreeMap",
        url: "https://openfreemap.org/",
        used: "Map tiles",
        note: "Tiles by OpenFreeMap",
      },
      {
        name: "OpenMapTiles",
        url: "https://openmaptiles.org/",
        used: "The schema the map tiles follow",
        note: "Schema by OpenMapTiles",
      },
      {
        name: "Positron GL style",
        url: "https://github.com/openmaptiles/positron-gl-style",
        used: "The look of the base map (our own copy, recoloured)",
        note: "Style by OpenMapTiles and MapTiler (code under BSD 3-Clause, design under CC BY 4.0), derived from CARTO Basemaps by Stamen and Paul Norman (CC BY 3.0)",
        license: { label: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
        after: ".",
      },
      {
        name: "OpenStreetMap contributors",
        url: "https://www.openstreetmap.org/copyright",
        used: "Map data, and the airport gate positions",
        note: "Map data © OpenStreetMap contributors, available under the",
        license: ODBL,
        after: ".",
      },
      {
        name: "Terrain Tiles (Mapzen / AWS Open Data)",
        url: "https://registry.opendata.aws/terrain-tiles/",
        used: "The soft hillshade on the Map style",
        note: "Terrain data: 3DEP, GMTED2010 and SRTM courtesy of the U.S. Geological Survey; ETOPO1 from the U.S. National Oceanic and Atmospheric Administration. Tiles by Mapzen, hosted on AWS Open Data. Outside the US other national elevation sources apply: see the",
        link: {
          label: "Joerd attribution list",
          url: "https://github.com/tilezen/joerd/blob/master/docs/attribution.md",
        },
        after: ".",
      },
      {
        name: "EOX Sentinel-2 cloudless",
        url: "https://cloudless.eox.at",
        used: "Satellite imagery, close up (optional; for non-commercial use only)",
        note: "EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025), licensed under",
        license: {
          label: "CC BY-NC-SA 4.0",
          url: "https://creativecommons.org/licenses/by-nc-sa/4.0/",
        },
        after: ".",
      },
      {
        name: "NASA GIBS",
        url: "https://earthdata.nasa.gov/gibs",
        used: "Satellite imagery of the whole globe (Blue Marble)",
        note: "We acknowledge the use of imagery provided by services from NASA's Global Imagery Browse Services (GIBS).",
      },
      {
        name: "MapLibre GL JS",
        url: "https://maplibre.org/",
        used: "Draws the map",
        note: `The credit on the map reads: ${ONLINE_ATTRIBUTION}`,
      },
      {
        name: "Natural Earth",
        url: "https://www.naturalearthdata.com/",
        used: "The outline map and country shapes that work offline",
        note: "Free vector map data from Natural Earth, in the public domain",
      },
    ],
  },
  {
    title: "Reference data",
    sources: [
      {
        name: "OurAirports",
        url: "https://ourairports.com/data/",
        used: "Airport names, coordinates, runways and navaids",
        note: "Public domain",
      },
      {
        name: "mwgg/Airports",
        url: "https://github.com/mwgg/Airports",
        used: "Airport time zones",
        note: "MIT licence; time zones from",
        link: { label: "TimeZoneDB", url: "https://timezonedb.com/" },
        after: ", CC BY 3.0",
      },
      {
        name: "OpenFlights",
        url: "https://openflights.org/data.php",
        used: "Airline codes",
        note: "Airline codes, with hand corrections. Data under the",
        license: ODBL,
        after: ".",
      },
    ],
  },
  {
    title: "Entry rules",
    sources: [
      {
        name: "visafreely.com",
        url: "https://github.com/honru09/visa-requirements-dataset",
        used: "Which countries a passport lets you enter, and for how long (when the entry data is installed)",
        note: "Visa requirements: visafreely.com, via honru09/visa-requirements-dataset (seed data MIT licence). Indicative only: rules change, so check the official source before you travel. Verification layer licensed under",
        license: { label: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
        after: ".",
      },
    ],
  },
  {
    title: "Icons",
    sources: [
      {
        name: "Lucide",
        url: "https://lucide.dev/",
        used: "Interface icons",
        note: "Icons: Lucide (ISC)",
        license: { label: "Lucide licence", url: "https://lucide.dev/license" },
      },
    ],
  },
  {
    title: "Hosting",
    sources: [
      {
        name: "Cloudflare",
        url: "https://www.cloudflare.com/",
        used: "Hosting, database and scheduled jobs",
        note: "Runs on the Cloudflare Workers Free plan with D1 and Cron Triggers",
      },
    ],
  },
];

/** The visa-data credit: its note names the data date, which comes from the matrix's `dataDate`. */
const VISA_SOURCE_NAME = "visafreely.com";
const VISA_NOTE_DATE_AFTER = "(seed data MIT licence)";

/**
 * The groups with the visa credit dated from the bundled matrix's `dataDate` (the page loads
 * public/ref/visa-matrix.json); without a date (still loading, or the file failed) the note has none.
 */
export function sourceGroups(visaDataDate: string | null | undefined): SourceGroup[] {
  const when = visaDataDate ? dataDateText(visaDataDate) : null;
  if (!when) return SOURCE_GROUPS;
  return SOURCE_GROUPS.map((g) => ({
    ...g,
    sources: g.sources.map((s) =>
      s.name === VISA_SOURCE_NAME
        ? {
            ...s,
            note: s.note.replace(
              VISA_NOTE_DATE_AFTER,
              `${VISA_NOTE_DATE_AFTER}, data from ${when}`,
            ),
          }
        : s,
    ),
  }));
}
