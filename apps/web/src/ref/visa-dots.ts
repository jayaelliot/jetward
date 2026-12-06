/*
 * Where can I go, tiny countries: the 31 countries the bundled 110 m file has no shape for
 * (its `noShape` list), each at one representative point, so the full-screen map can draw a
 * tappable dot for them. A static table on purpose: nothing is looked up at run time. Points are
 * the country's main island or its capital area; test/visa-layers.test.ts checks the ids against
 * the file's own `noShape` list. Sorted by id.
 */
export interface VisaDot {
  /** ISO alpha-2, the key of the entry matrix and of the country shapes. */
  id: string;
  lon: number;
  lat: number;
}

export const VISA_DOTS: readonly VisaDot[] = [
  { id: "AD", lon: 1.5218, lat: 42.5063 },
  { id: "AG", lon: -61.7927, lat: 17.1367 },
  { id: "BB", lon: -59.491, lat: 13.0747 },
  { id: "BH", lon: 50.6376, lat: 26.2673 },
  { id: "CV", lon: -22.8889, lat: 16.1365 },
  { id: "DM", lon: -61.3921, lat: 15.3367 },
  { id: "FM", lon: 162.958, lat: 5.357 },
  { id: "GD", lon: -61.7853, lat: 12.004 },
  { id: "HK", lon: 113.9149, lat: 22.3118 },
  { id: "KI", lon: -157.35, lat: 1.9863 },
  { id: "KM", lon: 43.2719, lat: -11.5337 },
  { id: "KN", lon: -62.5899, lat: 17.2057 },
  { id: "LC", lon: -60.9526, lat: 13.7332 },
  { id: "LI", lon: 9.5554, lat: 47.166 },
  { id: "MC", lon: 7.4246, lat: 43.7384 },
  { id: "MH", lon: 171.2717, lat: 7.0651 },
  { id: "MO", lon: 113.592, lat: 22.1496 },
  { id: "MT", lon: 14.4915, lat: 35.8459 },
  { id: "MU", lon: 57.6836, lat: -20.4302 },
  { id: "MV", lon: 73.1526, lat: -0.6905 },
  { id: "NR", lon: 166.9195, lat: -0.5479 },
  { id: "PW", lon: 134.5441, lat: 7.367 },
  { id: "SC", lon: 55.5218, lat: -4.6743 },
  { id: "SG", lon: 103.91, lat: 1.3604 },
  { id: "SM", lon: 12.4578, lat: 43.9424 },
  { id: "ST", lon: 6.7122, lat: 0.3782 },
  { id: "TO", lon: -175.1492, lat: -21.2414 },
  { id: "TV", lon: 179.197, lat: -8.5239 },
  { id: "VA", lon: 12.4534, lat: 41.9029 },
  { id: "VC", lon: -61.1488, lat: 13.1597 },
  { id: "WS", lon: -172.008, lat: -13.83 },
];
