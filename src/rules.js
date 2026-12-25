// Alert rules as data. Each rule sees one entity in context and returns null or
// { reason, recommend }. Thresholds sit in DEFAULT_PARAMS so the dashboard can edit them.
import { clock } from './world.js';
import { VEHICLES } from './perceive.js';

export const DEFAULT_PARAMS = { loiterSeconds: 120, repeatVisits: 3, nightStart: 22, nightEnd: 5, lowBattery: 20, maxAltitude: 120 };

const mins = (s) => (s >= 120 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`);
const isStaff = (e) => e.clothing === 'hi-vis vest';
const person = (e) => e.cls === 'person';

export const RULES = [
  {
    id: 'fire_smoke', name: 'Fire or smoke', severity: 'critical', immediate: true,
    describe: 'Any smoke or flames, on first sight.',
    test: ({ e, zone }) => e.cls === 'smoke' && {
      title: 'Smoke or fire', reason: `Smoke or flames detected at ${zone.name}${zone.restricted ? ', a restricted hazard area' : ''}.`,
      recommend: `Call the fire service and evacuate ${zone.name}. Keep the drone upwind with the camera on the source.`,
    },
  },
  {
    id: 'person_down', name: 'Person down', severity: 'critical', immediate: true,
    describe: 'A person lying, collapsed or motionless.',
    test: ({ e, det, zone }) => person(e) && det.behaviour === 'down' && {
      title: 'Person down', reason: `${cap(e.label)} appears collapsed or injured at ${zone.name}.`,
      recommend: `Send first aid to ${zone.name} now and hold the drone overhead to guide responders.`,
    },
  },
  {
    id: 'armed', name: 'Weapon or break-in tool', severity: 'critical', immediate: true,
    describe: 'A person carrying a weapon or forcing tool.',
    test: ({ e, det, zone }) => person(e) && det.behaviour === 'armed' && {
      title: 'Person with weapon or tool', reason: `${cap(e.label)} at ${zone.name} is carrying a weapon or break-in tool.`,
      recommend: 'Call the police. Do not send unarmed staff. Track from altitude.',
    },
  },
  {
    id: 'intrusion', name: 'Forced entry', severity: 'critical', immediate: true,
    describe: 'Climbing, cutting, breaking or tampering.',
    test: ({ e, det, zone }) => person(e) && det.behaviour === 'intrusion' && {
      title: 'Forced entry', reason: `${cap(e.label)} seen ${det.action || 'forcing entry'} at ${zone.name}.`,
      recommend: `Dispatch security to ${zone.name}, lock down nearby buildings and keep the drone on the person.`,
    },
  },
  {
    id: 'restricted_zone', name: 'Restricted zone', severity: 'high',
    describe: 'A person without hi-vis inside a restricted zone. Critical at night.',
    test: ({ e, zone, night }) => person(e) && zone.restricted && !isStaff(e) && {
      severity: night ? 'critical' : 'high', title: `Unauthorised person at ${zone.name}`,
      reason: `${cap(e.label)} is inside ${zone.name}, which is restricted${night ? ', and it is outside working hours' : ''}.`,
      recommend: `Dispatch security to ${zone.name} and issue a loudspeaker warning.`,
    },
  },
  {
    id: 'loitering', name: 'Loitering', severity: 'medium',
    describe: 'Same person in one zone past the time limit, even across gaps in view. High at night.',
    test: ({ e, zone, night, t, params }) => {
      const dwell = t - e.zoneSince;
      return person(e) && !isStaff(e) && dwell >= params.loiterSeconds && e.zoneSightings >= 3 && {
        severity: night ? 'high' : 'medium', title: `Person loitering at ${zone.name}`,
        reason: `${cap(e.label)} has stayed at ${zone.name} for ${mins(dwell)} (since ${clock(e.zoneSince)}, ${e.zoneSightings} sightings). No look at the spot in between found it empty.`,
        recommend: night ? 'Hold the drone overhead with the spotlight on, warn by loudspeaker and alert the on-call guard.' : 'Ask the gatehouse to check on this person.',
      };
    },
  },
  {
    id: 'after_hours_person', name: 'Person after hours', severity: 'high',
    describe: 'Any person on site during night hours.',
    test: ({ e, zone, night }) => person(e) && night && {
      severity: isStaff(e) ? 'medium' : 'high', title: `Person at ${zone.name} after hours`,
      reason: `${cap(e.label)} at ${zone.name} when nobody is expected on site.`,
      recommend: isStaff(e) ? 'Check the night work roster before escalating.' : 'Divert the drone to keep the person in view and notify the on-call guard.',
    },
  },
  {
    id: 'after_hours_vehicle', name: 'Vehicle after hours', severity: 'medium',
    describe: 'A vehicle arriving during night hours.',
    test: ({ e, zone, visit, isNight }) => VEHICLES.has(e.cls) && isNight(visit.start) && {
      title: `Vehicle at ${zone.name} after hours`, reason: `${cap(e.label)} arrived at ${zone.name} outside working hours.`,
      recommend: 'Capture the number plate and check it against the visitor list.',
    },
  },
  {
    id: 'repeat_visitor', name: 'Possible reconnaissance', severity: 'high',
    describe: 'A vehicle that keeps stopping at the gate and never comes in.',
    test: ({ e, zone, params }) => VEHICLES.has(e.cls) && zone.id === 'main_gate' && e.visits.length >= params.repeatVisits
      && e.visits.every((v) => v.zones.every((z) => z === 'main_gate')) && {
      title: 'Possible reconnaissance', reason: `${cap(e.label)} has stopped at the main gate ${e.visits.length} times today (${e.visits.map((v) => clock(v.start)).join(', ')}) and never entered.`,
      recommend: 'Record the number plate, brief the night guard and add an extra patrol around midnight.',
    },
  },
];

export const TELEMETRY_RULES = [
  {
    id: 'low_battery', name: 'Low drone battery', severity: 'medium', describe: 'Battery below the return threshold.',
    test: ({ tel, params }) => tel.battery != null && tel.battery <= params.lowBattery && {
      title: 'Low drone battery', reason: `Battery is at ${tel.battery}%.`, recommend: 'Return to dock now. Coverage stops until the next sortie.',
    },
  },
  {
    id: 'altitude', name: 'Altitude limit', severity: 'medium', describe: 'Drone above the permitted height.',
    test: ({ tel, params }) => tel.alt > params.maxAltitude && {
      title: 'Drone above altitude limit', reason: `Altitude is ${tel.alt} m against a limit of ${params.maxAltitude} m.`, recommend: 'Descend below the limit.',
    },
  },
];

export const cap = (s) => s[0].toUpperCase() + s.slice(1);
