// Perception: caption text -> structured detections.
// Works on simulator output, on real VLM captions, and on whatever a person
// types into the test bench.

const NOUNS = [
  ['truck', /\b(?:fire (?:truck|engine)|(?:pickup )?trucks?|pickups?|lorr(?:y|ies)|f-?150)\b/],
  ['van', /\b(?:vans?|minivans?)\b/],
  ['car', /\b(?:cars?|sedans?|suvs?|hatchbacks?|taxis?)\b/],
  ['bus', /\bbus(?:es)?\b/],
  ['motorcycle', /\b(?:motorcycles?|motorbikes?|scooters?)\b/],
  ['bicycle', /\b(?:bicycles?|bikes?|cyclists?)\b/],
  ['person', /\b(?:persons?|people|m[ae]n|wom[ae]n|guys?|intruders?|workers?|guards?|child(?:ren)?|figures?|someone|somebody|pedestrians?|trespassers?|individuals?)\b/],
  ['smoke', /\b(?:smoke|fire|flames?|burning|blaze)\b/],
  ['animal', /\b(?:dogs?|cats?|deer|animals?|cows?)\b/],
];
export const VEHICLES = new Set(['truck', 'van', 'car', 'bus', 'motorcycle']);
const ANY_NOUN = new RegExp(NOUNS.map(([, re]) => re.source).join('|'));
const COLOUR = /\b(blue|white|red|grey|gray|black|green|yellow|silver|orange|brown)\b/;
const MAKE = /\b(ford(?: f-?150)?|f-?150|toyota|tesla|honda|bmw|audi|chevrolet|chevy|mercedes|nissan|tata|mahindra)\b/;
const COUNTS = { two: 2, three: 3, four: 4, five: 5, several: 3, 2: 2, 3: 3, 4: 4, 5: 5 };
const BEHAVIOUR = [
  ['armed', /\b(?:gun|rifle|knife|weapon|crowbar|bolt cutters?|machete)\b/],
  ['intrusion', /\b(?:climb\w*|break\w*|forc(?:e|es|ing)|cut(?:s|ting)?|smash\w*|jump\w*|scal(?:e|es|ing)|tamper\w*|pry\w*)\b/],
  ['down', /\b(?:lying|collapsed?|unconscious|fallen|motionless|injured|not moving)\b/],
];

function findNoun(text) {
  let best = null;
  for (const [cls, re] of NOUNS) {
    const m = re.exec(text);
    if (m && (!best || m.index < best.index)) best = { cls, index: m.index, end: m.index + m[0].length };
  }
  return best;
}

// Split a sentence into one clause per object, but keep "with a ladder and a bag" together.
function clauses(text) {
  const out = [];
  for (const sentence of text.split(/[;\n]|\.\s/)) {
    let buf = '';
    for (const part of sentence.split(/(,\s*(?:and )?| and | near (?:a|an|the) | next to (?:a|an|the) | beside (?:a|an|the) )/)) {
      if (buf && ANY_NOUN.test(part) && ANY_NOUN.test(buf)) {
        out.push(buf);
        buf = '';
      }
      buf += part;
    }
    out.push(buf);
  }
  return out.map((c) => c.trim()).filter(Boolean);
}

function clothing(text) {
  if (/hi-?\s?vis|high-?vis|reflective vest/.test(text)) return 'hi-vis vest';
  const m = /\b(?:in|wearing) (?:an? )?((?:\w+ )?(?:hoodie|jacket|coat|shirt|mask|uniform|cap))\b/.exec(text);
  return m?.[1] ?? null;
}

const normaliseMake = (m) => (m ? (/150/.test(m) ? 'Ford F150' : m[0].toUpperCase() + m.slice(1)) : null);

export function zoneFromText(site, text) {
  const s = text.toLowerCase();
  let best = null;
  for (const z of site.zones) {
    for (const name of [z.name, ...z.aliases]) {
      if (new RegExp(`\\b${name}\\b`).test(s) && (!best || name.length > best.len)) best = { z, len: name.length };
    }
  }
  return best?.z ?? null;
}

export function perceive(caption, site) {
  const detections = [];
  for (const raw of clauses(caption.toLowerCase())) {
    if (/\b(?:no|without|zero)\b (?:\w+ ){0,2}(?:people|person|vehicles?|one|activity|smoke|fire)|\bnobody\b/.test(raw)) continue;
    const noun = findNoun(raw);
    if (!noun) continue;
    const pixel = /\[(\d+),\s*(\d+)\]/.exec(raw);
    const isVehicle = VEHICLES.has(noun.cls);
    const colour = isVehicle ? COLOUR.exec(raw)?.[1].replace('gray', 'grey') ?? null : null;
    const make = isVehicle ? normaliseMake(MAKE.exec(raw)?.[1]) : null;
    const wear = noun.cls === 'person' ? clothing(raw) : null;
    const count = COUNTS[/\b(two|three|four|five|several|[2-5])(?: [\w-]+){0,2} *$/.exec(raw.slice(0, noun.index))?.[1]] ?? 1;
    const behaviour = BEHAVIOUR.find(([, re]) => re.test(raw) && noun.cls === 'person')?.[0] ?? null;
    const action = raw.slice(noun.end).replace(/\[.*?\]/, '').replace(/^(?: (?:pickup|truck|van|car))+\b/, '').replace(/^ (?:in|wearing) (?:an? )?(?:hi-vis vest|\w+ (?:hoodie|jacket|coat|shirt))/, '').trim();
    for (let i = 0; i < count; i++) {
      detections.push({
        cls: noun.cls, colour, make, clothing: wear, action, behaviour,
        pixel: pixel ? [+pixel[1], +pixel[2]] : null,
        zoneHint: zoneFromText(site, raw)?.id ?? null, index: i,
      });
    }
  }
  return detections;
}

export function labelOf({ cls, colour, make, clothing: wear }) {
  if (cls === 'person') return wear ? `person in ${wear}` : 'person';
  return [colour, make, make === 'Ford F150' ? null : cls].filter(Boolean).join(' ');
}
