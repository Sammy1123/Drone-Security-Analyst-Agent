// Camera geometry. This is where telemetry and video are fused: a pixel only
// becomes a place once the drone's position, altitude, heading and gimbal
// pitch are applied to it.

export const CAMERA = { width: 1280, height: 720, hfov: 82 };
const RAD = Math.PI / 180;

function basis(tel, cam) {
  const f = cam.width / 2 / Math.tan((cam.hfov / 2) * RAD); // focal length, px
  const pitch = tel.gimbalPitch * RAD; // -90 is straight down
  const yaw = tel.heading * RAD; // 0 = north, clockwise
  const fwd = [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)];
  const right = [Math.cos(yaw), -Math.sin(yaw), 0];
  const down = [Math.sin(yaw) * Math.sin(pitch), Math.cos(yaw) * Math.sin(pitch), -Math.cos(pitch)];
  return { f, fwd, right, down };
}

// Pixel -> ground point [x, y] in site metres, or null above the horizon.
export function pixelToGround(u, v, tel, cam = CAMERA) {
  const { f, fwd, right, down } = basis(tel, cam);
  const a = (u - cam.width / 2) / f;
  const b = (v - cam.height / 2) / f;
  const ray = [0, 1, 2].map((i) => fwd[i] + a * right[i] + b * down[i]);
  if (ray[2] >= -1e-6) return null;
  const k = tel.alt / -ray[2];
  return [tel.x + k * ray[0], tel.y + k * ray[1]];
}

// Ground point -> pixel [u, v], or null when it is outside the image.
// `margin` shrinks the image, so callers can ask "comfortably in view?".
export function groundToPixel(x, y, tel, cam = CAMERA, margin = 0) {
  const { f, fwd, right, down } = basis(tel, cam);
  const d = [x - tel.x, y - tel.y, -tel.alt];
  const dot = (p) => d[0] * p[0] + d[1] * p[1] + d[2] * p[2];
  const depth = dot(fwd);
  if (depth <= 0) return null;
  const u = cam.width / 2 + (f * dot(right)) / depth;
  const v = cam.height / 2 + (f * dot(down)) / depth;
  const inside = u >= margin && u <= cam.width - margin && v >= margin && v <= cam.height - margin;
  return inside ? [u, v] : null;
}

export function footprint(tel, cam = CAMERA) {
  return [[0, 0], [cam.width, 0], [cam.width, cam.height], [0, cam.height]].map(([u, v]) => pixelToGround(u, v, tel, cam));
}

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
