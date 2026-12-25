// Test bench input: one frame per line, in the brief's own format, for example
//   23:58 main gate: person in dark hoodie standing
//   Time 00:01, location: gate, battery 18%: person standing
import { zoneCentre, zoneById } from './world.js';
import { zoneFromText } from './perceive.js';

export function parseScript(text, site, dayStart = 5 * 3600) {
  const frames = [], errors = [];
  let lastT = null;
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const time = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(line);
    if (!time || +time[1] > 23 || +time[2] > 59) return errors.push(`Line ${i + 1}: start with a time, such as 23:58.`);
    let t = +time[1] * 3600 + +time[2] * 60 + +(time[3] ?? 0);
    if (t < dayStart || (lastT != null && t < lastT - 43200)) t += 86400;
    if (lastT != null && t < lastT) return errors.push(`Line ${i + 1}: time goes backwards.`);
    lastT = t;
    const rest = line.slice(time.index + time[0].length);
    const split = /^([^:]*):\s*(?=\S)/.exec(rest.replace(/location:\s*/i, 'location '));
    const head = split?.[1] ?? '';
    const caption = split ? rest.replace(/location:\s*/i, 'location ').slice(split[0].length) : rest.trim();
    const zone = zoneFromText(site, head) ?? zoneFromText(site, caption) ?? zoneById(site, 'yard');
    const [x, y] = zoneCentre(zone);
    frames.push({
      id: frames.length + 1, t, caption,
      telemetry: { x, y, alt: +(/(?:altitude|alt) (\d+)/i.exec(rest)?.[1] ?? 38), heading: 0, gimbalPitch: -90, battery: +(/battery (\d+)/i.exec(rest)?.[1] ?? 80), sortie: 1 },
    });
  });
  return { frames, errors };
}
