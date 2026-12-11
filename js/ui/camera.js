/**
 * Microphony — ui/camera.js
 * The viewport camera, as in 3-D modelling programs: it orbits a target point; z is up.
 * 뷰포트 카메라: 목표점 둘레를 도는 궤도 카메라. z가 위.
 *
 *   azimuth 0, elevation 0   front view: the eye is on the −y side looking along +y; x to the right, z up
 *   elevation 90             top view: looking down; x to the right, y up (the old monitor)
 *   azimuth 90               right view: the eye is on the +x side
 * Pure functions of a state { target: [x, y, z], distance, azimuth, elevation (degrees), ortho, fov (degrees) }.
 */

export function makeCamera() {
  return { target: [0, 0, 0], distance: 12, azimuth: -30, elevation: 30, ortho: false, fov: 40 };
}

export const VIEWS = {
  top: { azimuth: 0, elevation: 90 },
  front: { azimuth: 0, elevation: 0 },
  right: { azimuth: 90, elevation: 0 },
};

/** Eye position and the camera's right / up / forward unit vectors. / 눈의 위치와 오른쪽·위·앞 단위 벡터 */
export function cameraFrame(cam) {
  const az = (cam.azimuth * Math.PI) / 180, el = (cam.elevation * Math.PI) / 180;
  const ca = Math.cos(az), sa = Math.sin(az), ce = Math.cos(el), se = Math.sin(el);
  const f = [-ce * sa, ce * ca, -se];
  const r = [ca, sa, 0];
  const u = [-sa * se, ca * se, ce];
  const eye = [cam.target[0] - cam.distance * f[0], cam.target[1] - cam.distance * f[1], cam.target[2] - cam.distance * f[2]];
  return { eye, r, u, f };
}

/**
 * The floor directions of a view, as [x, y] unit vectors: `right` is the camera's right (always level), `forward`
 * is z × right — away from the eye, and up the screen in the top view. / 보기의 바닥면 방향: 오른쪽, 그리고 눈에서 멀어지는 쪽
 */
export function floorAxes(cam) {
  const az = (cam.azimuth * Math.PI) / 180, ca = Math.cos(az), sa = Math.sin(az);
  return { right: [ca, sa], forward: [-sa, ca] };
}

/**
 * A projector for a canvas of w × h CSS pixels.
 *   project(p, out) → out = [sx, sy, depth]; depth ≤ near means behind the eye (perspective only)
 *   ray(sx, sy) → { origin, dir }   the line of sight through a pixel
 *   pixelsPerMetre(depth)           scale at that depth
 */
export function makeProjector(cam, w, h) {
  const { eye, r, u, f } = cameraFrame(cam);
  const F = h / 2 / Math.tan((cam.fov * Math.PI) / 360);
  const orthoScale = F / cam.distance;
  const near = cam.ortho ? -Infinity : Math.max(1e-3, cam.distance * 1e-3);
  return {
    eye, r, u, f, near, ortho: cam.ortho,
    project(p, out) {
      const x = p[0] - eye[0], y = p[1] - eye[1], z = p[2] - eye[2];
      const xc = x * r[0] + y * r[1] + z * r[2], yc = x * u[0] + y * u[1] + z * u[2], zc = x * f[0] + y * f[1] + z * f[2];
      const s = cam.ortho ? orthoScale : F / zc;
      out[0] = w / 2 + s * xc; out[1] = h / 2 - s * yc; out[2] = zc;
      return out;
    },
    ray(sx, sy) {
      const a = sx - w / 2, b = -(sy - h / 2);
      if (cam.ortho) return { origin: [eye[0] + (a * r[0] + b * u[0]) / orthoScale, eye[1] + (a * r[1] + b * u[1]) / orthoScale, eye[2] + (a * r[2] + b * u[2]) / orthoScale], dir: f.slice() };
      const d = [f[0] + (a * r[0] + b * u[0]) / F, f[1] + (a * r[1] + b * u[1]) / F, f[2] + (a * r[2] + b * u[2]) / F];
      const n = Math.hypot(d[0], d[1], d[2]);
      return { origin: eye.slice(), dir: [d[0] / n, d[1] / n, d[2] / n] };
    },
    pixelsPerMetre(depth) { return cam.ortho ? orthoScale : F / Math.max(depth, 1e-9); },
  };
}

/** Where the line of sight meets the plane through `point` with normal `normal` (null if parallel or behind). / 시선과 평면의 교점 */
export function rayPlane(ray, point, normal) {
  const dn = ray.dir[0] * normal[0] + ray.dir[1] * normal[1] + ray.dir[2] * normal[2];
  if (Math.abs(dn) < 1e-9) return null;
  const t = ((point[0] - ray.origin[0]) * normal[0] + (point[1] - ray.origin[1]) * normal[1] + (point[2] - ray.origin[2]) * normal[2]) / dn;
  return [ray.origin[0] + t * ray.dir[0], ray.origin[1] + t * ray.dir[1], ray.origin[2] + t * ray.dir[2]];
}

/** Parameter along the axis line point + s·axis that is closest to the line of sight. / 축 위에서 시선에 가장 가까운 점 */
export function rayAxis(ray, point, axis) {
  const w0 = [point[0] - ray.origin[0], point[1] - ray.origin[1], point[2] - ray.origin[2]];
  const b = axis[0] * ray.dir[0] + axis[1] * ray.dir[1] + axis[2] * ray.dir[2];
  const d = axis[0] * w0[0] + axis[1] * w0[1] + axis[2] * w0[2];
  const e = ray.dir[0] * w0[0] + ray.dir[1] * w0[1] + ray.dir[2] * w0[2];
  const den = 1 - b * b;
  return den < 1e-9 ? 0 : (b * e - d) / den;
}

/** Set target and distance so that a sphere (centre, radius) fills the view. / 구가 화면에 꽉 차도록 */
export function frameSphere(cam, centre, radius, aspect = 1) {
  cam.target = centre.slice();
  const half = (cam.fov * Math.PI) / 360;
  cam.distance = (Math.max(radius, 0.05) / Math.sin(Math.atan(Math.tan(half) * Math.min(1, aspect)))) * 1.05;
}
