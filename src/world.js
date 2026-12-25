// Site model: a 240 m x 160 m property, origin at the south-west corner, metres.
// Everything site-specific lives here so the agent itself has no hard-coded layout.

export const SITE = {
  name: 'Northfield Works',
  width: 240,
  height: 160,
  // Order matters: the first zone containing a point wins.
  // risk (0..1) drives agent-directed patrol priority.
  zones: [
    { id: 'main_gate', name: 'main gate', rect: [96, 0, 144, 26], risk: 0.9, aliases: ['gate', 'entrance'] },
    { id: 'garage', name: 'garage', rect: [20, 60, 70, 100], risk: 0.6, aliases: [] },
    { id: 'loading_dock', name: 'loading dock', rect: [160, 95, 220, 135], risk: 0.5, aliases: ['loading bay'] },
    { id: 'parking', name: 'parking lot', rect: [160, 35, 225, 75], risk: 0.4, aliases: ['car park', 'parking'] },
    { id: 'fuel_store', name: 'fuel store', rect: [85, 110, 125, 142], risk: 1.0, restricted: true, aliases: ['fuel tank', 'fuel'] },
    { id: 'north_fence', name: 'north fence', rect: [0, 144, 240, 160], risk: 0.5, restricted: true, aliases: ['fence', 'perimeter'] },
    { id: 'yard', name: 'central yard', rect: [0, 0, 240, 160], risk: 0.2, aliases: ['yard'] },
  ],
  dock: [120, 80],
  nightStart: 22, // hours; between nightStart and nightEnd nobody is expected on site
  nightEnd: 5,
};

export const zoneById = (site, id) => site.zones.find((z) => z.id === id);

export function zoneAt(site, x, y) {
  return site.zones.find(({ rect: [x0, y0, x1, y1] }) => x >= x0 && x <= x1 && y >= y0 && y <= y1) ?? null;
}

export const zoneCentre = (z) => [(z.rect[0] + z.rect[2]) / 2, (z.rect[1] + z.rect[3]) / 2];

// Times are seconds since 00:00 of the operating day; the day runs past midnight.
export const hms = (h, m = 0, s = 0) => h * 3600 + m * 60 + s;

export function clock(t, withSeconds = false) {
  const s = Math.floor(((t % 86400) + 86400) % 86400);
  const p = (n) => String(n).padStart(2, '0');
  const base = `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}`;
  return withSeconds ? `${base}:${p(s % 60)}` : base;
}

export function isNight(site, t) {
  const h = (t % 86400) / 3600;
  return h >= site.nightStart || h < site.nightEnd;
}
