# Data licences

The code in this repository is MIT (see `LICENSE`). **The data files listed here are not MIT.** They are
databases or extracts of databases published by other people, and they keep the licence they came with. If you copy
or redistribute them, or a database you build from them, you have to keep these notices.

This file is not legal advice. Where a fact could not be checked it is marked UNVERIFIED.

## ODbL data (share-alike)

### `apps/web/public/ref/gates.json` — airport gate positions

- Source: OpenStreetMap, every `aeroway=gate` node, extracted with the Overpass API by `scripts/ref/build-gates.mjs`
  (`pnpm ref:gates`). Each entry is `[gate ref, latitude, longitude]`.
- Copyright OpenStreetMap contributors. Available under the Open Database License (ODbL) 1.0:
  https://opendatacommons.org/licenses/odbl/1-0/ . Credit and licence information:
  https://www.openstreetmap.org/copyright .
- This file is a Derivative Database of OpenStreetMap data, so it stays under the ODbL. If you publish a database
  derived from it, you must offer that database under the ODbL as well and keep the credit. Attribution
  guidelines: https://osmfoundation.org/wiki/Licence/Attribution_Guidelines .
- Whether the app that uses this file counts as a "Produced Work" or a "Collective Database" under the ODbL is a legal
  question that is UNVERIFIED here. The conservative reading is applied: this file is labelled ODbL and the credit is
  shown in the app (Settings, Data sources).

### `packages/core/src/data/airlines.json` — airline codes

- Source: OpenFlights `airlines.dat` (https://github.com/jpatokal/openflights, data page
  https://openflights.org/data.php), turned into JSON by `scripts/ref/build-airlines.mjs`, with hand corrections from
  `scripts/ref/airlines-overrides.json` (the corrections are offered under the ODbL as well).
- The OpenFlights database is made available under the Open Database License 1.0, its contents under the
  Database Contents License: https://opendatacommons.org/licenses/odbl/1-0/ and
  https://opendatacommons.org/licenses/dbcl/1-0/ .
- This file is a Derivative Database and stays under the ODbL; keep the credit "OpenFlights" with a link to
  https://openflights.org/data.php . OpenFlights notes that some airline rows were taken from Wikipedia (GFDL
  or similar): UNVERIFIED which rows.
- The data is not suitable for navigation.

## Other data files

### `apps/web/public/ref/airports.json`, `runways.json`, `navaids.json`

- Source: OurAirports, https://ourairports.com/data/ (stated to be public domain; the mirror at
  https://github.com/davidmegginson/ourairports-data is labelled Unlicense). The page itself could not be read on the
  last check (certificate error), so treat the public-domain statement as UNVERIFIED first-hand.
- `airports.json` also carries time zones from mwgg/Airports (MIT, Copyright (c) 2014 mwgg,
  https://github.com/mwgg/Airports), whose README says the zones were first taken from TimeZoneDB (CC BY 3.0,
  https://timezonedb.com/download) and later updated using TimeAPI. TimeAPI's terms for that part are UNVERIFIED.
- Built by `scripts/ref/build-airports.mjs` and `scripts/ref/build-runways.mjs`.

### `apps/web/public/map/land-110m.json`, `land-aq-110m.json`, `countries-110m.json`

- Source: Natural Earth, public domain: https://www.naturalearthdata.com/about/terms-of-use/ . "Made with Natural
  Earth." Built by `apps/web/scripts/map-build-land.mjs` and `scripts/ref/build-country-shapes.mjs`.

### `apps/web/public/map/positron-style.json`

- A copy of the OpenFreeMap "Positron" map style. Code BSD 3-Clause, design CC BY 4.0, derived from CARTO
  Basemaps (CC BY 3.0). The full notice is in `apps/web/public/map/POSITRON-LICENSE.md`. The map tiles are not
  included: they are loaded from OpenFreeMap at run time. See `ATTRIBUTIONS.md`.

## Data this repository does not ship

- **Visa and entry-rule data.** The app can show entry rules, but the dataset is not in this repository: its own
  upstream (Passport Index) has terms we could not read, so each deployment generates its own copy with
  `pnpm ref:visa` (`scripts/ref/fetch-visa-data.mjs`). The upstream dataset, honru09/visa-requirements-dataset
  (https://github.com/honru09/visa-requirements-dataset), states: verification layer CC BY 4.0 (credit
  visafreely.com), seed rows MIT. If you generate and use it, keep that credit; the Data sources screen already
  shows it. Entry rules change: the data is indicative only.
- **Map tiles and satellite imagery** (OpenFreeMap, EOX, NASA GIBS, terrain tiles) are loaded from their servers by
  the browser. See `ATTRIBUTIONS.md` for their terms; the EOX imagery is non-commercial only.
- **Live flight data** (AeroDataBox, adsb.lol, optionally OpenSky) is fetched with your own keys and is not stored in
  this repository. Do not commit captured responses: AeroDataBox's terms bar passing its contents on to third
  parties, and adsb.lol data is ODbL.
