// A 3D model of a generic 2022–2025 ground-effect Formula 1 car, built from
// simple shapes with three.js. It is an illustration, not any team's design.
// Units are metres. The car points along +x, y is up, z is across the car.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export const CAMERA_VIEWS = {
  orbit: { label: "3/4", position: [4.6, 2.1, 4.8] },
  side: { label: "Side", position: [0, 1.0, 7.6] },
  front: { label: "Front", position: [7.4, 1.1, 0] },
  rear: { label: "Rear", position: [-7.2, 1.6, 0.2] },
  top: { label: "Top", position: [0.01, 8.8, 0] },
  under: { label: "Underneath", position: [0.01, -6.5, 0.6] },
};

const TARGET = new THREE.Vector3(0, 0.4, 0);
const RED = new THREE.Color("#d10a00");
const BLACK = new THREE.Color("#16181c");

// ---------------------------------------------------------------- textures --
function canvasTexture(size, draw) {
  const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
  if (!canvas) return null;
  canvas.width = size;
  canvas.height = size;
  draw(canvas.getContext("2d"), size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function carbonTexture() {
  const texture = canvasTexture(64, (ctx, s) => {
    ctx.fillStyle = "#121417";
    ctx.fillRect(0, 0, s, s);
    const half = s / 2;
    for (const [x, y, horizontal] of [[0, 0, true], [half, half, true], [half, 0, false], [0, half, false]]) {
      const g = horizontal ? ctx.createLinearGradient(x, y, x, y + half) : ctx.createLinearGradient(x, y, x + half, y);
      g.addColorStop(0, "#1b1e22"); g.addColorStop(0.5, "#30343a"); g.addColorStop(1, "#1b1e22");
      ctx.fillStyle = g;
      ctx.fillRect(x + 1, y + 1, half - 2, half - 2);
    }
  });
  if (texture) { texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.repeat.set(18, 18); }
  return texture;
}

// Sidewall print: compound colour band and lettering, drawn for a RingGeometry.
function sidewallTexture(label, colour) {
  return canvasTexture(512, (ctx, s) => {
    const c = s / 2;
    ctx.clearRect(0, 0, s, s);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 12;
    ctx.beginPath(); ctx.arc(c, c, 196, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(c, c, 182, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,.88)";
    ctx.font = "bold 26px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const text = `${label} · 18 · ${label} · 18 · `;
    const chars = [...text];
    const step = (Math.PI * 2) / chars.length;
    chars.forEach((char, index) => {
      ctx.save();
      ctx.translate(c, c);
      ctx.rotate(index * step);
      ctx.translate(0, -226);
      ctx.fillText(char, 0, 0);
      ctx.restore();
    });
  });
}

function dotTexture() {
  return canvasTexture(64, (ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.35, "rgba(160,225,255,.8)"); g.addColorStop(1, "rgba(76,195,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });
}

function groundTexture() {
  return canvasTexture(512, (ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.6, "rgba(255,255,255,.6)"); g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });
}

// ---------------------------------------------------------------- geometry --
// Catmull-Rom interpolation so a few hand-placed sections become a smooth body.
function densify(sections, steps = 6) {
  const keys = ["x", "w", "h", "y", "n", "zc", "u"];
  const fallback = { n: 2.5, zc: 0, u: 0 };
  const out = [];
  for (let i = 0; i < sections.length - 1; i += 1) {
    const p0 = sections[Math.max(0, i - 1)];
    const p1 = sections[i];
    const p2 = sections[i + 1];
    const p3 = sections[Math.min(sections.length - 1, i + 2)];
    for (let k = 0; k < steps; k += 1) {
      const t = k / steps;
      const section = {};
      for (const key of keys) {
        const def = fallback[key] ?? 0;
        const a = p0[key] ?? def; const b = p1[key] ?? def; const c = p2[key] ?? def; const d = p3[key] ?? def;
        section[key] = 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
      }
      out.push(section);
    }
  }
  out.push({ ...fallback, ...sections[sections.length - 1] });
  return out;
}

// A body made of super-ellipse cross-sections along x, with optional vertex colours.
export function loft(sections, { around = 40, steps = 6, colour } = {}) {
  const rings = densify(sections, steps);
  const positions = [];
  const colours = [];
  for (const ring of rings) {
    for (let j = 0; j < around; j += 1) {
      const theta = (j / around) * Math.PI * 2;
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      const e = 2 / ring.n;
      let z = (ring.w / 2) * Math.sign(c) * Math.abs(c) ** e;
      const y = ring.y + (ring.h / 2) * Math.sign(s) * Math.abs(s) ** e;
      // Undercut: pull the lower outboard side in, like a modern sidepod.
      const outboard = ring.zc === 0 || Math.sign(c) === Math.sign(ring.zc);
      if (s < 0 && outboard && ring.u) z *= 1 - ring.u * Math.min(1, -s * 1.4);
      positions.push(ring.x, y, ring.zc + z);
      const col = colour ? colour(ring.x, c, s) : BLACK;
      colours.push(col.r, col.g, col.b);
    }
  }
  const index = [];
  for (let i = 0; i < rings.length - 1; i += 1) {
    for (let j = 0; j < around; j += 1) {
      const a = i * around + j;
      const b = i * around + ((j + 1) % around);
      const c = (i + 1) * around + j;
      const d = (i + 1) * around + ((j + 1) % around);
      index.push(a, c, b, b, c, d);
    }
  }
  // End caps.
  for (const [ringIndex, flip] of [[0, false], [rings.length - 1, true]]) {
    const ring = rings[ringIndex];
    const centre = positions.length / 3;
    positions.push(ring.x, ring.y, ring.zc);
    const col = colour ? colour(ring.x, 0, 0) : BLACK;
    colours.push(col.r, col.g, col.b);
    for (let j = 0; j < around; j += 1) {
      const a = ringIndex * around + j;
      const b = ringIndex * around + ((j + 1) % around);
      if (flip) index.push(centre, a, b); else index.push(centre, b, a);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

// Wing element: a cambered aerofoil whose leading edge faces forward (+x),
// extruded across the car.
function aerofoil(chord, thickness, span, rise = 0) {
  const shape = new THREE.Shape();
  const n = 14;
  const upper = [];
  const lower = [];
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    const x = -chord * t;
    const half = thickness * 2.9 * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4);
    const camber = -thickness * 0.8 * Math.sin(Math.PI * t);
    upper.push([x, camber + half]);
    lower.push([x, camber - half]);
  }
  shape.moveTo(...upper[0]);
  upper.slice(1).forEach((p) => shape.lineTo(...p));
  lower.reverse().forEach((p) => shape.lineTo(...p));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: span, bevelEnabled: false, curveSegments: 4, steps: rise ? 24 : 1 });
  geometry.translate(0, 0, -span / 2);
  if (rise) {
    const position = geometry.attributes.position;
    for (let i = 0; i < position.count; i += 1) {
      const t = Math.min(1, Math.abs(position.getZ(i)) / (span / 2));
      position.setY(i, position.getY(i) + rise * (1 - t) ** 1.6);
    }
    geometry.computeVertexNormals();
  }
  return geometry;
}

// Flat outline in the x–z plane, extruded upwards by `thickness`.
function plate(points, thickness) {
  const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, z)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, thickness, 0);
  return geometry;
}

// Side outline in the x–y plane, extruded across the car by `thickness`.
function sidePlate(points, thickness) {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
  geometry.translate(0, 0, -thickness / 2);
  return geometry;
}

const STRUT_MATERIAL = new THREE.MeshStandardMaterial({ color: "#2a2d33", roughness: 0.4, metalness: 0.6 });

function curvedPlate(draw, thickness) {
  const shape = new THREE.Shape();
  draw(shape);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 16 });
  geometry.translate(0, 0, -thickness / 2);
  return geometry;
}

function strut(from, to, radius = 0.014, material = STRUT_MATERIAL) {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const geometry = new THREE.CylinderGeometry(radius, radius, a.distanceTo(b), 8);
  geometry.translate(0, a.distanceTo(b) / 2, 0);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.copy(a);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return mesh;
}

const flipZ = ([x, y, z]) => [x, y, -z];

// ------------------------------------------------------------------- model --
export function buildCar(options = {}) {
  const compound = options.compound || { label: "MEDIUM", colour: "#e8c34f" };
  const carbonMap = carbonTexture();
  const materials = {
    paint: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.15, envMapIntensity: 0.75, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide }),
    red: new THREE.MeshPhysicalMaterial({ color: RED, roughness: 0.3, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 }),
    carbon: new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: carbonMap, roughness: 0.45, metalness: 0.2, clearcoat: 0.6, clearcoatRoughness: 0.2, side: THREE.DoubleSide }),
    rubber: new THREE.MeshStandardMaterial({ color: "#151517", roughness: 0.92, metalness: 0 }),
    metal: new THREE.MeshStandardMaterial({ color: "#b7bcc4", roughness: 0.25, metalness: 0.9 }),
    darkMetal: new THREE.MeshStandardMaterial({ color: "#3a3e45", roughness: 0.35, metalness: 0.8 }),
    black: new THREE.MeshStandardMaterial({ color: "#050506", roughness: 0.8 }),
    helmet: new THREE.MeshPhysicalMaterial({ color: "#f4f5f7", roughness: 0.2, clearcoat: 1 }),
    visor: new THREE.MeshPhysicalMaterial({ color: "#0b0d12", roughness: 0.05, metalness: 0.9, clearcoat: 1 }),
    light: new THREE.MeshBasicMaterial({ color: "#ff2a1f" }),
    power: new THREE.MeshStandardMaterial({ color: "#ff6a3d", roughness: 0.4, metalness: 0.5, emissive: "#3a1205" }),
    cooling: new THREE.MeshStandardMaterial({ color: "#43d39e", roughness: 0.4, metalness: 0.3, transparent: true, opacity: 0.7 }),
  };

  const root = new THREE.Group();
  const car = new THREE.Group();
  const unsprung = new THREE.Group();
  root.add(car, unsprung);
  const parts = [];
  // Every mesh gets its own material copy so one part can be highlighted.
  const add = (mesh, part, parent = car, { xrayHide = false, shadow = true } = {}) => {
    mesh.traverse((child) => {
      if (!child.isMesh) return;
      child.material = child.material.clone();
      child.userData.part = part;
      child.userData.xrayHide = xrayHide;
      child.userData.baseOpacity = child.material.opacity;
      child.castShadow = shadow;
      child.receiveShadow = true;
      parts.push(child);
    });
    parent.add(mesh);
    return mesh;
  };
  const mesh = (geometry, material) => new THREE.Mesh(geometry, material);

  // --- Body: nose, survival cell, engine cover (one smooth surface, three parts).
  const topStripe = (c, s) => s > 0.75 && Math.abs(c) < 0.22;
  const nose = loft([
    { x: 2.66, w: 0.09, h: 0.07, y: 0.17, n: 2.4 },
    { x: 2.4, w: 0.22, h: 0.15, y: 0.21 },
    { x: 2.1, w: 0.32, h: 0.24, y: 0.27 },
    { x: 1.85, w: 0.4, h: 0.31, y: 0.32, n: 2.8 },
  ], { colour: () => RED });
  add(mesh(nose, materials.paint), "nose", car, { xrayHide: true });

  const cell = loft([
    { x: 1.85, w: 0.4, h: 0.31, y: 0.32, n: 2.8 },
    { x: 1.4, w: 0.56, h: 0.44, y: 0.39, n: 3 },
    { x: 0.95, w: 0.7, h: 0.52, y: 0.44, n: 3.2 },
    { x: 0.5, w: 0.78, h: 0.56, y: 0.44, n: 3.4 },
    { x: 0.08, w: 0.8, h: 0.66, y: 0.46, n: 3.4 },
  ], { colour: (x, c, s) => (x > 1.45 || (s < -0.2 && x > 1.2) ? RED : topStripe(c, s) && x > 1.1 ? RED : BLACK) });
  add(mesh(cell, materials.paint), "survival-cell", car, { xrayHide: true });

  const cover = loft([
    { x: 0.08, w: 0.8, h: 0.66, y: 0.46, n: 3.4 },
    { x: -0.25, w: 0.6, h: 0.74, y: 0.45, n: 3 },
    { x: -0.7, w: 0.48, h: 0.6, y: 0.42, n: 2.8 },
    { x: -1.2, w: 0.36, h: 0.46, y: 0.37, n: 2.6 },
    { x: -1.7, w: 0.26, h: 0.34, y: 0.33, n: 2.6 },
    { x: -2.15, w: 0.16, h: 0.2, y: 0.3, n: 2.4 },
  ], { colour: (x, c, s) => (topStripe(c, s) ? RED : BLACK) });
  add(mesh(cover, materials.paint), "body", car, { xrayHide: true });

  // Airbox and roll hoop above the driver's head, with the intake and camera.
  const airbox = loft([
    { x: 0.12, w: 0.2, h: 0.2, y: 0.83, n: 2.6 },
    { x: -0.05, w: 0.26, h: 0.24, y: 0.84, n: 2.8 },
    { x: -0.35, w: 0.24, h: 0.18, y: 0.8, n: 2.6 },
    { x: -0.75, w: 0.12, h: 0.08, y: 0.74, n: 2.4 },
  ], { colour: () => RED });
  add(mesh(airbox, materials.paint), "airbox", car, { xrayHide: true });
  const intake = mesh(new THREE.CircleGeometry(0.075, 24), materials.black);
  intake.scale.set(1, 1.15, 1); intake.rotation.y = Math.PI / 2; intake.position.set(0.125, 0.84, 0);
  add(intake, "airbox");
  const tcam = mesh(new THREE.BoxGeometry(0.1, 0.035, 0.06), materials.black);
  tcam.position.set(-0.08, 0.975, 0);
  add(tcam, "airbox");

  // Sidepods: two pods with a deep undercut and a ramp that slopes down to the rear.
  for (const side of [1, -1]) {
    const pod = loft([
      { x: 0.88, zc: side * 0.5, w: 0.34, h: 0.24, y: 0.46, n: 3, u: 0.45 },
      { x: 0.6, zc: side * 0.52, w: 0.44, h: 0.32, y: 0.46, n: 3.6, u: 0.6 },
      { x: 0.1, zc: side * 0.5, w: 0.44, h: 0.3, y: 0.43, n: 3.6, u: 0.65 },
      { x: -0.5, zc: side * 0.43, w: 0.34, h: 0.24, y: 0.37, n: 3, u: 0.5 },
      { x: -1.1, zc: side * 0.32, w: 0.22, h: 0.16, y: 0.31, n: 2.6, u: 0.3 },
      { x: -1.6, zc: side * 0.22, w: 0.12, h: 0.1, y: 0.27, n: 2.4 },
    ], { colour: (x, c, sn) => (sn > 0.55 && sn < 0.85 && x < 0.7 && x > -1.0 ? RED : BLACK) });
    add(mesh(pod, materials.paint), "sidepods", car, { xrayHide: true });
    const inlet = mesh(new THREE.CircleGeometry(1, 28), materials.black);
    inlet.scale.set(0.15, 0.1, 1); inlet.rotation.y = Math.PI / 2; inlet.position.set(0.885, 0.47, side * 0.5);
    add(inlet, "sidepods");
  }

  // --- Floor, plank and diffuser.
  const floorOutline = [
    [1.35, 0.42], [1.05, 0.82], [0.7, 0.92], [-1.2, 0.92], [-1.55, 0.82], [-1.62, 0.55],
    [-1.62, -0.55], [-1.55, -0.82], [-1.2, -0.92], [0.7, -0.92], [1.05, -0.82], [1.35, -0.42],
  ];
  const floor = mesh(plate(floorOutline, 0.022), materials.carbon);
  floor.position.y = 0.035;
  add(floor, "floor");
  // Venturi tunnel fences under the floor (seen from underneath).
  for (const z of [-0.62, -0.36, 0.36, 0.62]) {
    const fence = mesh(new THREE.BoxGeometry(1.5, 0.05, 0.012), materials.carbon);
    fence.position.set(0.55, 0.012, z); fence.rotation.y = z * 0.08;
    add(fence, "floor");
  }
  for (const side of [1, -1]) {
    const tunnel = mesh(new THREE.PlaneGeometry(0.24, 0.05), materials.black);
    tunnel.rotation.y = Math.PI / 2; tunnel.position.set(1.36, 0.035, side * 0.49);
    add(tunnel, "floor", car, { shadow: false });
    const edgeWing = mesh(aerofoil(0.16, 0.025, 0.9), materials.carbon);
    edgeWing.rotation.y = -side * Math.PI / 2; edgeWing.rotation.x = side * 0.25;
    edgeWing.position.set(0.15, 0.085, side * 0.9);
    add(edgeWing, "floor");
  }
  const plank = mesh(new THREE.BoxGeometry(2.4, 0.012, 0.3), new THREE.MeshStandardMaterial({ color: "#a37b4a", roughness: 0.8 }));
  plank.position.set(-0.1, 0.03, 0);
  add(plank, "plank");
  const diffuser = mesh(sidePlate([[-1.6, 0.035], [-2.2, 0.32], [-2.2, 0.35], [-1.6, 0.06]], 1.0), materials.carbon);
  add(diffuser, "diffuser");
  for (const z of [-0.5, -0.25, 0, 0.25, 0.5]) {
    const strake = mesh(sidePlate([[-1.6, 0.04], [-2.2, 0.33], [-2.2, 0.2], [-1.75, 0.04]], 0.012), materials.carbon);
    strake.position.z = z;
    add(strake, "diffuser");
  }
  const crash = mesh(new THREE.BoxGeometry(0.3, 0.12, 0.14), materials.carbon);
  crash.position.set(-2.25, 0.32, 0);
  add(crash, "body");
  const rainLight = mesh(new THREE.BoxGeometry(0.02, 0.05, 0.1), materials.light);
  rainLight.position.set(-2.41, 0.32, 0);
  add(rainLight, "body", car, { shadow: false });

  // --- Front wing: four elements between two endplates.
  const frontWing = new THREE.Group();
  const wingElements = [];
  [
    { x: 2.86, y: 0.075, chord: 0.32, thick: 0.035, angle: 4, rise: 0.04, gain: 0.5 },
    { x: 2.62, y: 0.12, chord: 0.22, thick: 0.03, angle: 14, rise: 0.06, gain: 1 },
    { x: 2.48, y: 0.17, chord: 0.18, thick: 0.025, angle: 24, rise: 0.07, gain: 1.5 },
    { x: 2.37, y: 0.22, chord: 0.14, thick: 0.022, angle: 34, rise: 0.06, gain: 2 },
  ].forEach((element) => {
    const piece = mesh(aerofoil(element.chord, element.thick, 1.86, element.rise), materials.carbon);
    piece.position.set(element.x, element.y, 0);
    piece.rotation.z = -THREE.MathUtils.degToRad(element.angle);
    piece.userData.baseAngle = element.angle;
    piece.userData.gain = element.gain;
    wingElements.push(piece);
    frontWing.add(piece);
  });
  for (const side of [1, -1]) {
    const endplate = mesh(sidePlate([[2.9, 0.03], [2.9, 0.18], [2.6, 0.3], [2.25, 0.3], [2.25, 0.2], [2.5, 0.03]], 0.018), materials.carbon);
    endplate.position.z = side * 0.94;
    frontWing.add(endplate);
    const fin = mesh(new THREE.BoxGeometry(0.34, 0.01, 0.06), materials.red);
    fin.position.set(2.6, 0.3, side * 0.94);
    frontWing.add(fin);
  }
  add(frontWing, "front-wing");
  // Pylons from the nose to the wing.
  for (const side of [1, -1]) add(strut([2.5, 0.19, side * 0.05], [2.62, 0.1, side * 0.09], 0.012, materials.carbon), "nose");

  // --- Rear wing: endplates, mainplane, DRS flap, beam wing, pillar.
  const rearWing = new THREE.Group();
  for (const side of [1, -1]) {
    const endplate = mesh(curvedPlate((shape) => {
      shape.moveTo(-2.3, 0.4);
      shape.lineTo(-2.3, 0.78);
      shape.quadraticCurveTo(-2.3, 0.97, -2.5, 0.97);
      shape.lineTo(-2.8, 0.97);
      shape.quadraticCurveTo(-2.84, 0.97, -2.84, 0.92);
      shape.lineTo(-2.84, 0.5);
      shape.quadraticCurveTo(-2.75, 0.36, -2.55, 0.34);
      shape.closePath();
    }, 0.018), materials.carbon);
    endplate.position.z = side * 0.52;
    rearWing.add(endplate);
    const tip = mesh(new THREE.BoxGeometry(0.54, 0.03, 0.02), materials.red);
    tip.position.set(-2.55, 0.97, side * 0.52);
    rearWing.add(tip);
  }
  const mainplane = mesh(aerofoil(0.32, 0.04, 1.02), materials.carbon);
  mainplane.position.set(-2.34, 0.76, 0); mainplane.rotation.z = -THREE.MathUtils.degToRad(10);
  mainplane.userData.baseAngle = 10;
  rearWing.add(mainplane);
  add(rearWing, "rear-wing");
  const pillar = mesh(sidePlate([[-2.42, 0.3], [-2.5, 0.3], [-2.55, 0.74], [-2.47, 0.74]], 0.03), materials.carbon);
  add(pillar, "rear-wing");
  // The flap pivots about its leading edge; DRS open lays it almost flat.
  const drsPivot = new THREE.Group();
  drsPivot.position.set(-2.6, 0.86, 0);
  const flap = mesh(aerofoil(0.22, 0.035, 1.02), materials.carbon);
  drsPivot.add(flap);
  add(drsPivot, "drs");
  const beamWing = new THREE.Group();
  [[-2.36, 0.4, 0.2, 12], [-2.5, 0.48, 0.16, 26]].forEach(([x, y, chord, angle]) => {
    const piece = mesh(aerofoil(chord, 0.03, 0.9), materials.carbon);
    piece.position.set(x, y, 0); piece.rotation.z = -THREE.MathUtils.degToRad(angle);
    beamWing.add(piece);
  });
  add(beamWing, "beam-wing");

  // --- Cockpit: opening, driver, steering wheel, halo, mirrors.
  const opening = mesh(new THREE.CircleGeometry(1, 40), materials.black);
  opening.scale.set(0.42, 0.22, 1); opening.rotation.x = -Math.PI / 2; opening.position.set(0.48, 0.722, 0);
  add(opening, "cockpit", car, { shadow: false });
  const helmet = mesh(new THREE.SphereGeometry(0.125, 32, 20), materials.helmet);
  helmet.position.set(0.32, 0.79, 0);
  add(helmet, "cockpit");
  const visor = mesh(new THREE.SphereGeometry(0.127, 32, 12, -0.9, 1.8, 1.2, 0.5), materials.visor);
  visor.position.copy(helmet.position); visor.rotation.y = Math.PI / 2;
  add(visor, "cockpit");
  const wheel = mesh(new THREE.BoxGeometry(0.03, 0.12, 0.26), materials.darkMetal);
  wheel.position.set(0.7, 0.72, 0);
  add(wheel, "cockpit");

  const haloCurve = new THREE.CatmullRomCurve3([
    [0.04, 0.7, 0.31], [0.32, 0.84, 0.31], [0.68, 0.85, 0.2], [0.82, 0.85, 0], [0.68, 0.85, -0.2], [0.32, 0.84, -0.31], [0.04, 0.7, -0.31],
  ].map((p) => new THREE.Vector3(...p)));
  const halo = mesh(new THREE.TubeGeometry(haloCurve, 80, 0.03, 12), materials.paint.clone());
  halo.material.vertexColors = false; halo.material.color = BLACK.clone();
  add(halo, "halo");
  add(strut([0.82, 0.85, 0], [1.02, 0.7, 0], 0.024, materials.darkMetal), "halo");

  for (const side of [1, -1]) {
    const mirror = mesh(new THREE.BoxGeometry(0.06, 0.06, 0.15), materials.paint.clone());
    mirror.material.vertexColors = false; mirror.material.color = BLACK.clone();
    mirror.position.set(0.66, 0.66, side * 0.5);
    add(mirror, "mirrors");
    const glass = mesh(new THREE.PlaneGeometry(0.13, 0.045), materials.visor);
    glass.rotation.y = -Math.PI / 2; glass.position.set(0.629, 0.66, side * 0.5);
    add(glass, "mirrors");
    add(strut([0.68, 0.52, side * 0.42], [0.67, 0.64, side * 0.49], 0.01), "mirrors");
  }

  // --- Wheels, brakes and suspension.
  const wheels = [];
  const spin = [];
  const makeWheel = (x, z, width) => {
    const radius = 0.36;
    const h = width / 2;
    const group = new THREE.Group();
    group.position.set(x, radius, z);
    const rotor = new THREE.Group();
    group.add(rotor);
    const profile = [
      [0.232, -h + 0.02], [0.3, -h], [0.338, -h + 0.006], [0.354, -h + 0.03], [0.36, -h + 0.07],
      [0.36, h - 0.07], [0.354, h - 0.03], [0.338, h - 0.006], [0.3, h], [0.232, h - 0.02],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const tyreGeometry = new THREE.LatheGeometry(profile, 72);
    tyreGeometry.rotateX(Math.PI / 2);
    const rubber = mesh(tyreGeometry, materials.rubber);
    rubber.userData.tread = true;
    rotor.add(rubber);
    const print = sidewallTexture(compound.label, compound.colour);
    for (const side of [1, -1]) {
      const ring = mesh(new THREE.RingGeometry(0.245, 0.345, 72), new THREE.MeshStandardMaterial({ map: print, transparent: true, roughness: 0.6, depthWrite: false }));
      ring.userData.sidewall = true;
      ring.position.z = side * (h + 0.002);
      if (side < 0) ring.rotation.y = Math.PI;
      rotor.add(ring);
    }
    const coverGeometry = new THREE.CylinderGeometry(0.234, 0.234, width - 0.012, 48);
    coverGeometry.rotateX(Math.PI / 2);
    rotor.add(mesh(coverGeometry, materials.darkMetal));
    for (const side of [1, -1]) {
      const lip = mesh(new THREE.TorusGeometry(0.232, 0.008, 8, 48), materials.metal);
      lip.position.z = side * (h - 0.006);
      rotor.add(lip);
      const nut = mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 6), materials.metal);
      nut.rotation.x = Math.PI / 2; nut.position.z = side * (h - 0.018);
      rotor.add(nut);
    }
    add(group, "tyres", unsprung);
    // Carbon brake disc and duct just inboard of the wheel.
    const inboard = -Math.sign(z);
    const disc = mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.032, 32), new THREE.MeshStandardMaterial({ color: "#3a2a26", roughness: 0.6, emissive: "#ff5a1f", emissiveIntensity: 0.35 }));
    disc.rotation.x = Math.PI / 2; disc.position.set(x, radius, z + inboard * (h + 0.03));
    add(disc, "brakes", unsprung);
    const duct = mesh(new THREE.BoxGeometry(0.2, 0.12, 0.06), materials.carbon);
    duct.position.set(x + 0.08, radius - 0.02, z + inboard * (h + 0.08));
    add(duct, "brakes", unsprung);
    wheels.push(group);
    spin.push(rotor);
    return group;
  };
  makeWheel(1.8, 0.845, 0.305); makeWheel(1.8, -0.845, 0.305);
  makeWheel(-1.8, 0.795, 0.405); makeWheel(-1.8, -0.795, 0.405);

  const arms = [
    // Front: upper and lower wishbones, push-rod, track rod.
    [[1.98, 0.42, 0.18], [1.8, 0.47, 0.7]], [[1.58, 0.42, 0.22], [1.8, 0.47, 0.7]],
    [[2.02, 0.2, 0.15], [1.8, 0.22, 0.72]], [[1.55, 0.22, 0.2], [1.8, 0.22, 0.72]],
    [[1.75, 0.5, 0.16], [1.8, 0.24, 0.7]], [[1.92, 0.3, 0.17], [1.86, 0.3, 0.72]],
    // Rear.
    [[-1.55, 0.44, 0.12], [-1.8, 0.47, 0.6]], [[-2.05, 0.44, 0.1], [-1.8, 0.47, 0.6]],
    [[-1.5, 0.2, 0.18], [-1.8, 0.22, 0.6]], [[-2.1, 0.22, 0.12], [-1.8, 0.22, 0.6]],
    [[-1.9, 0.32, 0.1], [-1.82, 0.42, 0.6]],
  ];
  const suspension = new THREE.Group();
  for (const [from, to] of arms) {
    suspension.add(strut(from, to));
    suspension.add(strut(flipZ(from), flipZ(to)));
  }
  suspension.traverse((child) => { if (child.isMesh) child.material = materials.carbon; });
  add(suspension, "suspension");

  // --- Power unit, only visible in X-ray.
  const power = new THREE.Group();
  power.visible = false;
  const block = (part, size, position, material = materials.power) => {
    const piece = mesh(new THREE.BoxGeometry(...size), material);
    piece.position.set(...position);
    add(piece, part, power);
    return piece;
  };
  block("ice", [0.6, 0.34, 0.4], [-0.75, 0.36, 0]);
  block("fuel-cell", [0.42, 0.4, 0.52], [-0.05, 0.42, 0], new THREE.MeshStandardMaterial({ color: "#ff9a6b", roughness: 0.6, transparent: true, opacity: 0.85 }));
  block("energy-store", [0.42, 0.08, 0.5], [-0.05, 0.13, 0]);
  block("mgu-k", [0.16, 0.12, 0.14], [-0.42, 0.2, 0.18]);
  block("gearbox", [0.6, 0.2, 0.22], [-1.45, 0.3, 0]);
  const turbo = mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.5, 20), materials.power);
  turbo.rotation.z = Math.PI / 2; turbo.position.set(-0.75, 0.6, 0);
  add(turbo, "turbo", power);
  block("mgu-h", [0.14, 0.1, 0.12], [-0.75, 0.6, 0]);
  for (const side of [1, -1]) block("sidepods", [0.6, 0.24, 0.06], [0.25, 0.4, side * 0.55], materials.cooling);
  car.add(power);

  return { root, car, unsprung, parts, wheels, spin, drsPivot, power, materials, wingElements, mainplane };
}

// ---------------------------------------------------------------- airflow --
// Streamlines that follow the car's shape. The rear-wing lines depend on DRS.
export function airflowPaths(drs) {
  const v = (x, y, z) => new THREE.Vector3(x, y, z);
  const wingExit = drs ? [v(-2.95, 0.98, 0), v(-4.2, 1.02, 0)] : [v(-2.95, 1.15, 0), v(-3.6, 1.5, 0), v(-4.4, 1.85, 0)];
  const lines = [];
  for (const z of [-0.3, 0, 0.3]) {
    lines.push([v(4.4, 0.32, z), v(2.9, 0.3, z), v(1.9, 0.55, z), v(1.0, 0.86, z), v(0.2, 1.06, z), v(-0.6, 1.02, z), v(-1.7, 0.86, z), v(-2.4, 0.86, z),
      ...wingExit.map((p) => p.clone().setZ(z))]);
  }
  for (const side of [1, -1]) {
    lines.push([v(4.4, 0.4, side * 0.5), v(1.2, 0.5, side * 0.55), v(0.85, 0.66, side * 0.6), v(-0.5, 0.62, side * 0.56), v(-1.6, 0.42, side * 0.36), v(-2.3, 0.4, side * 0.3), v(-4.2, 0.55, side * 0.3)]);
    lines.push([v(4.4, 0.18, side * 1.0), v(2.9, 0.2, side * 1.05), v(2.2, 0.32, side * 1.15), v(1.4, 0.45, side * 1.2), v(0.0, 0.42, side * 1.1), v(-1.4, 0.45, side * 1.15), v(-2.4, 0.5, side * 1.05), v(-4.2, 0.6, side * 1.0)]);
    lines.push([v(4.4, 0.06, side * 0.42), v(1.6, 0.04, side * 0.42), v(-1.0, 0.02, side * 0.48), v(-1.6, 0.04, side * 0.48), v(-2.25, 0.34, side * 0.45), v(-4.2, 0.7, side * 0.45)]);
  }
  lines.push([v(4.4, 0.05, 0), v(1.6, 0.02, 0), v(-1.6, 0.02, 0), v(-2.25, 0.3, 0), v(-4.2, 0.62, 0)]);
  return lines.map((points) => new THREE.CatmullRomCurve3(points));
}

// --------------------------------------------------------------- pressure --
// Illustrative surface pressure, not a CFD result: surfaces facing the oncoming
// air are pushed (high pressure); the underside of the floor and of the wings,
// and air speeding over curved bodywork, pull (low pressure). Returns -1..1.
const WINGS = new Set(["front-wing", "rear-wing", "drs", "beam-wing"]);
const UNDERBODY = new Set(["floor", "plank", "diffuser"]);
export function pressureCoefficient(normal, position, part) {
  const facing = Math.max(0, normal.x) ** 1.5;
  let cp;
  if (WINGS.has(part)) {
    // Upside-down wings: high pressure on top, strong suction underneath.
    cp = 0.7 * facing + (normal.y > 0 ? 0.55 * normal.y : 1.1 * normal.y);
  } else if (UNDERBODY.has(part) || position.y < 0.07) {
    // Venturi floor: suction strongest at the narrowest point, mid-car.
    const throat = 1 - Math.min(1, Math.abs(position.x + 0.3) / 2.2);
    cp = normal.y < 0 ? -(0.55 + 0.45 * throat) : 0.6 * facing - 0.1;
  } else {
    cp = 0.95 * facing - 0.45 * Math.max(0, normal.y) * (1 - facing) - 0.25 * Math.abs(normal.z) * (1 - facing);
  }
  return Math.max(-1, Math.min(1, cp));
}

// Diverging blue (suction) – grey – red (push) scale.
const SUCTION = new THREE.Color("#2f6dff");
const NEUTRAL = new THREE.Color("#5c6670");
const PUSH = new THREE.Color("#ff3b2f");
export function pressureColour(cp, target = new THREE.Color()) {
  return cp < 0 ? target.copy(NEUTRAL).lerp(SUCTION, -cp) : target.copy(NEUTRAL).lerp(PUSH, cp);
}

function applyPressureColours(mesh) {
  const geometry = mesh.geometry;
  const normals = geometry.attributes.normal;
  const positions = geometry.attributes.position;
  if (!normals) return;
  mesh.updateMatrixWorld(true);
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const colours = new Float32Array(positions.count * 3);
  const n = new THREE.Vector3();
  const v = new THREE.Vector3();
  const colour = new THREE.Color();
  for (let i = 0; i < positions.count; i += 1) {
    n.fromBufferAttribute(normals, i).applyMatrix3(normalMatrix).normalize();
    v.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
    pressureColour(pressureCoefficient(n, v, mesh.userData.part), colour);
    colours[i * 3] = colour.r; colours[i * 3 + 1] = colour.g; colours[i * 3 + 2] = colour.b;
  }
  // Remember the painted colours once, before any pressure colours replace them.
  if (!geometry.userData.paintChecked) {
    geometry.userData.paintChecked = true;
    if (geometry.attributes.color) geometry.userData.paintColours = geometry.attributes.color;
  }
  geometry.userData.pressureColours = new THREE.Float32BufferAttribute(colours, 3);
}

// ---------------------------------------------------------------- viewer --
const SPEED_REFERENCE = 250; // km/h at which the animation runs at its base rate

export function createViewer(container, { onSelect, onHover } = {}) {
  const small = window.matchMedia?.("(pointer: coarse)").matches || window.innerWidth < 760;
  const renderer = new THREE.WebGLRenderer({ antialias: !small, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, small ? 1.25 : 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const camera = new THREE.PerspectiveCamera(32, 2, 0.1, 100);
  camera.position.set(...CAMERA_VIEWS.orbit.position);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(TARGET);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 3;
  controls.maxDistance = 14;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.8;
  let cameraTween = null;
  controls.addEventListener("start", () => { controls.autoRotate = false; cameraTween = null; });
  controls.addEventListener("change", () => invalidate());

  const key = new THREE.DirectionalLight("#ffffff", 2.4);
  key.position.set(3, 6, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(small ? 512 : 1024, small ? 512 : 1024);
  Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 15 });
  key.shadow.radius = 4;
  scene.add(key);
  const rim = new THREE.DirectionalLight("#9fd8ff", 1.2);
  rim.position.set(-5, 3, -4);
  scene.add(rim);
  scene.add(new THREE.HemisphereLight("#cfd6e0", "#0a0b0d", 0.35));

  // Unlit ground disc that fades out at the edge, plus a layer that only shows shadows.
  // Both are one-sided, so the underside of the car stays visible from below.
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(9, 64),
    new THREE.MeshBasicMaterial({ color: "#0b0c0f", alphaMap: groundTexture(), transparent: true, depthWrite: false }),
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  const shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.ShadowMaterial({ opacity: 0.55 }));
  shadowCatcher.rotation.x = -Math.PI / 2;
  shadowCatcher.position.y = 0.001;
  shadowCatcher.receiveShadow = true;
  scene.add(shadowCatcher);
  const grid = new THREE.GridHelper(12, 24, "#24303c", "#171c23");
  grid.position.y = 0.002;
  grid.material.transparent = true;
  grid.material.opacity = 0.25;
  scene.add(grid);

  const model = buildCar();
  scene.add(model.root);

  // Airflow particles moving along the streamlines.
  const airflow = new THREE.Group();
  airflow.visible = false;
  scene.add(airflow);
  const PER_LINE = small ? 16 : 26;
  let paths = [];
  let particles = null;
  let offsets = [];
  const buildAirflow = (drs) => {
    airflow.traverse((object) => { object.geometry?.dispose(); object.material?.map?.dispose(); object.material?.dispose(); });
    airflow.clear();
    paths = airflowPaths(drs);
    for (const path of paths) {
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(path.getPoints(80)),
        new THREE.LineBasicMaterial({ color: "#4cc3ff", transparent: true, opacity: 0.22 }),
      );
      airflow.add(line);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(paths.length * PER_LINE * 3), 3));
    particles = new THREE.Points(geometry, new THREE.PointsMaterial({
      size: 0.075, map: dotTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: "#8fdcff",
    }));
    offsets = Array.from({ length: paths.length * PER_LINE }, (_, index) => (index % PER_LINE) / PER_LINE + Math.random() * 0.02);
    airflow.add(particles);
    placeParticles(0);
  };
  const point = new THREE.Vector3();
  function placeParticles(step) {
    const positions = particles.geometry.attributes.position;
    for (let i = 0; i < offsets.length; i += 1) {
      offsets[i] = (offsets[i] + step) % 1;
      paths[Math.floor(i / PER_LINE)].getPointAt(offsets[i], point);
      positions.setXYZ(i, point.x, point.y, point.z);
    }
    positions.needsUpdate = true;
  }

  const state = {
    active: null, xray: false, airflow: false, drs: false, pressure: false, colour: "#4cc3ff",
    wing: 3, rideHeight: 30, speed: SPEED_REFERENCE, porpoising: "low", tyreHeat: null,
  };
  buildAirflow(false);

  const applyHighlight = () => {
    for (const part of model.parts) {
      const material = part.material;
      // The pressure colours are the point of that mode, so the selection glow is left off.
      const on = part.userData.part === state.active && !state.pressure;
      if (material.emissive) {
        if (!part.userData.baseEmissive) part.userData.baseEmissive = { colour: material.emissive.clone(), intensity: material.emissiveIntensity };
        if (on) { material.emissive.set(state.colour); material.emissiveIntensity = 0.22; }
        else if (part.userData.tread && state.tyreHeat && !state.pressure) { material.emissive.set(state.tyreHeat); material.emissiveIntensity = 0.14; }
        else { material.emissive.copy(part.userData.baseEmissive.colour); material.emissiveIntensity = part.userData.baseEmissive.intensity; }
      }
      const ghost = state.xray && part.userData.xrayHide;
      const print = part.userData.sidewall;
      material.transparent = ghost || print || part.userData.baseOpacity < 1;
      material.opacity = ghost ? 0.14 : part.userData.baseOpacity;
      material.depthWrite = !ghost && !print;
      part.castShadow = !ghost;
    }
    model.power.visible = state.xray;
    invalidate();
  };

  // Pressure map: swap every part to a plain material coloured per vertex.
  const applyPressure = () => {
    for (const part of model.parts) {
      if (part.parent === model.power || part.userData.sidewall) continue;
      const geometry = part.geometry;
      if (state.pressure) {
        if (!geometry.userData.pressureColours) applyPressureColours(part);
        if (!part.userData.paintMaterial) {
          part.userData.paintMaterial = part.material;
          part.userData.pressureMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
        }
        geometry.setAttribute("color", geometry.userData.pressureColours);
        part.material = part.userData.pressureMaterial;
      } else if (part.userData.paintMaterial) {
        if (geometry.userData.paintColours) geometry.setAttribute("color", geometry.userData.paintColours);
        else geometry.deleteAttribute("color");
        part.material = part.userData.paintMaterial;
      }
    }
    for (const part of model.parts) if (part.userData.sidewall) part.visible = !state.pressure;
    applyHighlight();
  };

  const applySetup = () => {
    const step = state.wing - 3;
    for (const element of model.wingElements) element.rotation.z = -THREE.MathUtils.degToRad(element.userData.baseAngle + step * 2.5 * element.userData.gain);
    model.mainplane.rotation.z = -THREE.MathUtils.degToRad(model.mainplane.userData.baseAngle + step * 3);
    // Ride height is shown three times larger than life so a few millimetres can be seen.
    baseHeight = ((state.rideHeight - 30) / 1000) * 3;
    model.car.position.y = baseHeight;
    if (state.pressure) {
      for (const part of model.parts) if (part.geometry.userData.pressureColours) delete part.geometry.userData.pressureColours;
      applyPressure();
    }
    invalidate();
  };
  let baseHeight = 0;

  let flapAngle = 32;
  const flapClosed = () => 32 + (state.wing - 3) * 5;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let down = null;
  let hovered = null;

  const pick = (event) => {
    const box = renderer.domElement.getBoundingClientRect();
    pointer.set(((event.clientX - box.left) / box.width) * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(model.parts.filter((part) => part.visible && !(state.xray && part.userData.xrayHide) && (part.parent !== model.power || state.xray)), false);
    const hit = hits.find((item) => item.object.userData.part && item.object.userData.part !== "body");
    return hit ? hit.object.userData.part : null;
  };
  const onPointerDown = (event) => { down = [event.clientX, event.clientY]; };
  const onPointerUp = (event) => {
    if (!down || Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 5) return;
    const part = pick(event);
    if (part && onSelect) onSelect(part);
  };
  const onPointerMove = (event) => {
    if (event.buttons || event.pointerType === "touch") return;
    const part = pick(event);
    if (part !== hovered) {
      hovered = part;
      renderer.domElement.style.cursor = part ? "pointer" : "grab";
      if (onHover) onHover(part, event);
    } else if (part && onHover) onHover(part, event);
  };
  const onPointerLeave = () => { hovered = null; if (onHover) onHover(null); };
  renderer.domElement.addEventListener("pointerdown", onPointerDown);
  renderer.domElement.addEventListener("pointerup", onPointerUp);
  renderer.domElement.addEventListener("pointermove", onPointerMove);
  renderer.domElement.addEventListener("pointerleave", onPointerLeave);

  // Keyboard: arrows orbit, + and - zoom, Home returns to the 3/4 view.
  const orbit = (dTheta, dPhi, scale = 1) => {
    controls.autoRotate = false;
    cameraTween = null;
    const offset = camera.position.clone().sub(controls.target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    spherical.theta += dTheta;
    spherical.phi = THREE.MathUtils.clamp(spherical.phi + dPhi, 0.05, Math.PI - 0.05);
    spherical.radius = THREE.MathUtils.clamp(spherical.radius * scale, controls.minDistance, controls.maxDistance);
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(spherical));
    camera.lookAt(controls.target);
    invalidate();
  };
  const onKey = (event) => {
    const actions = {
      ArrowLeft: () => orbit(-0.12, 0), ArrowRight: () => orbit(0.12, 0),
      ArrowUp: () => orbit(0, -0.1), ArrowDown: () => orbit(0, 0.1),
      "+": () => orbit(0, 0, 0.88), "=": () => orbit(0, 0, 0.88), "-": () => orbit(0, 0, 1.14),
      Home: () => api.view("orbit"),
    };
    if (actions[event.key]) { event.preventDefault(); actions[event.key](); }
  };
  container.addEventListener("keydown", onKey);

  const resize = () => {
    const width = container.clientWidth;
    const height = container.clientHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
    invalidate();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  // Draw only when something changes or moves, and stop entirely off screen.
  let needsRender = true;
  let onScreen = true;
  let frame = 0;
  let porpoiseTime = 0;
  const clock = new THREE.Clock();
  function invalidate() { needsRender = true; start(); }
  const animating = () => cameraTween || controls.autoRotate || state.airflow || Math.abs((state.drs ? 6 : flapClosed()) - flapAngle) > 0.05;
  function start() { if (!frame && onScreen && !document.hidden) { clock.getDelta(); frame = requestAnimationFrame(tick); } }
  function tick() {
    frame = 0;
    const dt = Math.min(clock.getDelta(), 0.05);
    if (cameraTween) {
      const t = Math.min(1, (performance.now() - cameraTween.start) / 900);
      const e = 1 - (1 - t) ** 3;
      const turn = new THREE.Quaternion().slerpQuaternions(cameraTween.fromDir, cameraTween.toDir, e);
      const direction = cameraTween.fromVec.clone().applyQuaternion(turn);
      const distance = THREE.MathUtils.lerp(cameraTween.fromDist, cameraTween.toDist, e);
      camera.position.copy(TARGET).add(direction.multiplyScalar(distance));
      if (t >= 1) cameraTween = null;
    }
    const moved = controls.update();
    // DRS flap eases between closed (steep, steeper with more wing) and open (nearly flat).
    const targetAngle = state.drs ? 6 : flapClosed();
    flapAngle += (targetAngle - flapAngle) * Math.min(1, dt * 8);
    model.drsPivot.rotation.z = -THREE.MathUtils.degToRad(flapAngle);
    if (state.airflow) {
      // Slow motion: speed sets the pace, but real wheel speed (≈ 190 rad/s at 250 km/h) would just blur.
      const pace = state.speed / SPEED_REFERENCE;
      for (const rotor of model.spin) rotor.rotation.z -= dt * 9 * pace;
      placeParticles(dt * 0.28 * pace);
      // Porpoising: with the floor too low the car bounces as the downforce stalls and returns.
      const amplitude = { high: 0.014, medium: 0.005, low: 0 }[state.porpoising] * pace;
      porpoiseTime += dt;
      model.car.position.y = baseHeight + amplitude * Math.sin(porpoiseTime * Math.PI * 2 * 3.2);
    } else {
      model.car.position.y = baseHeight;
    }
    if (needsRender || moved || animating()) {
      renderer.render(scene, camera);
      needsRender = false;
    }
    // Keep going only while visible; scrolling back or returning to the tab restarts it.
    if ((animating() || moved) && onScreen && !document.hidden) frame = requestAnimationFrame(tick);
  }

  const visibility = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; if (onScreen) invalidate(); });
  visibility.observe(container);
  const onVisibility = () => { if (!document.hidden) invalidate(); };
  document.addEventListener("visibilitychange", onVisibility);
  resize();

  let sidewallKey = "MEDIUM#e8c34f";
  const api = {
    setActive(part, colour) { state.active = part; state.colour = colour || state.colour; applyHighlight(); },
    setXray(value) { state.xray = value; applyHighlight(); },
    setAirflow(value) { state.airflow = value; airflow.visible = value; invalidate(); },
    setDrs(value) { if (value !== state.drs) { state.drs = value; buildAirflow(value); airflow.visible = state.airflow; } invalidate(); },
    setPressure(value) { if (value !== state.pressure) { state.pressure = value; applyPressure(); } },
    setSetup({ wing, rideHeight, speed, porpoising }) {
      Object.assign(state, { wing, rideHeight, speed, porpoising });
      applySetup();
    },
    setTyre({ label, colour, heat, status }) {
      const nextKey = `${label}${colour}`;
      if (nextKey !== sidewallKey) {
        sidewallKey = nextKey;
        const print = sidewallTexture(label, colour);
        const old = new Set();
        for (const part of model.parts) {
          if (!part.userData.sidewall) continue;
          old.add(part.material.map);
          part.material.map = print;
          part.material.needsUpdate = true;
        }
        old.forEach((texture) => texture?.dispose());
      }
      // Glow only when the tyre is out of its window: blue when cold, red when overheating.
      state.tyreHeat = status === "ok" ? null : heat;
      applyHighlight();
    },
    setAutoRotate(value) { controls.autoRotate = value; invalidate(); },
    view(name) {
      const preset = CAMERA_VIEWS[name];
      if (!preset) return;
      controls.autoRotate = false;
      const from = camera.position.clone().sub(TARGET);
      const to = new THREE.Vector3(...preset.position).sub(TARGET);
      controls.target.copy(TARGET);
      cameraTween = {
        start: performance.now(),
        fromDir: new THREE.Quaternion(), toDir: new THREE.Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize()),
        fromVec: from.clone().normalize(), fromDist: from.length(), toDist: to.length(),
      };
      invalidate();
    },
    // For checks: how far the front-left wheel has turned and whether a frame is scheduled.
    debug() { return { wheelAngle: model.spin[0].rotation.z, running: Boolean(frame) }; },
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      visibility.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      container.removeEventListener("keydown", onKey);
      controls.dispose();
      scene.traverse((object) => {
        if (object.geometry) object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
        materials.forEach((material) => { material.map?.dispose(); material.alphaMap?.dispose(); material.dispose(); });
      });
      for (const part of model.parts) { part.userData.paintMaterial?.dispose(); part.userData.pressureMaterial?.dispose(); }
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
  return api;
}
