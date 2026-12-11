/**
 * The globe, drawn with three.js. Land comes from the bundled Natural Earth
 * countries, painted once into a texture; night is shaded from the Sun's
 * position at the clock time. Satellites are GPU points whose positions a
 * worker computes at two keyframe times; each frame mixes the two. The few
 * labelled objects are propagated exactly on the main thread every frame.
 *
 * Scene axes: Earth-fixed, y up (north), x toward 0°E, -z toward 90°E.
 * One unit is 6,371 km.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { fromElements, gmst, stateAt, temeToEcf, type Orbit } from '@tesserae/orbit';
import type { CatalogObject } from './catalog';
import { now as clockNow, type ClockView } from './clock';
import { sunDirection } from './sun';

export type Category = 'crewed' | 'radio' | 'watched' | 'other';

const RE_KM = 6371;
/** On the dark canvas in both themes. Only highlighted groups get a hue; everything else is neutral. */
export const CATEGORY_COLOUR: Record<Category, string> = {
  crewed: '#f4f6f8',
  radio: '#3fa3c6',
  watched: '#86a9f6',
  other: '#71839a',
};
const SIZE: Record<Category, number> = { crewed: 7, radio: 5.5, watched: 6, other: 2.2 };

export interface GeoJson {
  features: { geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: number[][][] | number[][][][] } | null }[];
}

export interface GlobeStats {
  fps: number;
  drawn: number;
  /** Objects SGP4 refused at the current keyframe. */
  refused: number;
}

export interface Label {
  id: number;
  text: string;
  kind: Category | 'selected';
}

const toScene = (r: [number, number, number]): THREE.Vector3 => new THREE.Vector3(r[0] / RE_KM, r[2] / RE_KM, -r[1] / RE_KM);

function exactPosition(o: Orbit, t: number): THREE.Vector3 | null {
  const s = stateAt(o, t);
  return s ? toScene(temeToEcf(s.r, gmst(t))) : null;
}

function landTexture(geo: GeoJson | null, maxAniso: number): THREE.Texture {
  const W = 4096;
  const H = 2048;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0d1520';
  g.fillRect(0, 0, W, H);
  // Graticule every 30°.
  g.strokeStyle = '#17222f';
  g.lineWidth = 2;
  for (let lon = -180; lon <= 180; lon += 30) {
    const x = ((lon + 180) / 360) * W;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, H);
    g.stroke();
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const y = ((90 - lat) / 180) * H;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    g.stroke();
  }
  if (geo) {
    const ring = (pts: number[][]) => {
      pts.forEach(([lon, lat], i) => {
        const x = ((lon! + 180) / 360) * W;
        const y = ((90 - lat!) / 180) * H;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      });
      g.closePath();
    };
    g.fillStyle = '#2a3646';
    g.strokeStyle = '#46566b';
    g.lineWidth = 1.2;
    for (const f of geo.features) {
      if (!f.geometry) continue;
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates as number[][][]] : (f.geometry.coordinates as number[][][][]);
      g.beginPath();
      for (const poly of polys) for (const r of poly) ring(r);
      g.fill('evenodd');
      g.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

const EARTH_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormal;
void main() {
  vUv = uv;
  vNormal = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const EARTH_FRAG = /* glsl */ `
uniform sampler2D map;
uniform vec3 sunDir;
varying vec2 vUv;
varying vec3 vNormal;
void main() {
  vec3 c = texture2D(map, vUv).rgb;
  float l = dot(normalize(vNormal), sunDir);
  float day = smoothstep(-0.1, 0.15, l);
  gl_FragColor = vec4(mix(c * 0.45, c * 1.08, day), 1.0);
  #include <colorspace_fragment>
}`;

const POINT_VERT = /* glsl */ `
attribute vec3 a;
attribute vec3 b;
attribute vec3 colour;
attribute float size;
uniform float mixT;
uniform float pxRatio;
varying vec3 vColour;
void main() {
  vec3 p = mix(a, b, mixT);
  vColour = colour;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = size * pxRatio;
}`;

const POINT_FRAG = /* glsl */ `
varying vec3 vColour;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c);
  if (r > 0.5) discard;
  gl_FragColor = vec4(vColour, smoothstep(0.5, 0.32, r));
  #include <colorspace_fragment>
}`;

interface Keyframe {
  t: number;
  buf: Float32Array;
  refused: number;
}

export class GlobeScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly earth: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private track: THREE.Line | null = null;
  private link: THREE.Line | null = null;
  private worker: Worker | null = null;
  private objects: CatalogObject[] = [];
  private index = new Map<number, number>();
  private categories = new Map<number, Category>();
  private selected: number[] = [];
  private exact = new Map<number, Orbit>();
  private keyframes = new Map<number, Keyframe>();
  private pending = new Set<number>();
  private pair: [number, number] | null = null;
  private mixT = 0;
  private req = 0;
  private frames = 0;
  private fpsSince = performance.now();
  private trackFrom = Number.NaN;
  private readonly ro: ResizeObserver;
  private disposed = false;
  private labelEls = new Map<number, HTMLElement>();
  private speed = 1;

  constructor(
    private readonly host: HTMLElement,
    private readonly overlay: HTMLElement,
    private readonly handlers: { onPick: (id: number) => void; onStats: (s: GlobeStats) => void },
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor('#06090d');
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.setAttribute('aria-hidden', 'true');

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.01, 200);
    this.camera.position.set(0.9, 1.4, 3.2);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.25;
    this.controls.maxDistance = 14;
    this.controls.rotateSpeed = 0.5;

    this.earth = new THREE.Mesh(
      new THREE.SphereGeometry(1, 128, 64),
      new THREE.ShaderMaterial({
        uniforms: { map: { value: landTexture(null, 1) }, sunDir: { value: new THREE.Vector3(1, 0, 0) } },
        vertexShader: EARTH_VERT,
        fragmentShader: EARTH_FRAG,
      }),
    );
    this.scene.add(this.earth);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.bindPicking();
    this.renderer.setAnimationLoop(() => this.tick());
  }

  setLand(geo: GeoJson): void {
    const old = this.earth.material.uniforms.map!.value as THREE.Texture;
    this.earth.material.uniforms.map!.value = landTexture(geo, this.renderer.capabilities.getMaxAnisotropy());
    old.dispose();
  }

  setCatalog(objects: CatalogObject[]): void {
    this.objects = objects;
    this.index = new Map(objects.map((o, i) => [o.id, i]));
    this.keyframes.clear();
    this.pending.clear();
    this.pair = null;
    this.worker?.terminate();
    this.worker = new Worker(new URL('./propagate.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<{ type: string; t: number; buf: Float32Array; failed: number }>) => {
      if (e.data.type !== 'positions') return;
      this.pending.delete(e.data.t);
      this.keyframes.set(e.data.t, { t: e.data.t, buf: e.data.buf, refused: e.data.failed });
    };
    this.worker.postMessage({ type: 'load', elements: objects.map((o) => o.elements) });

    if (this.points) {
      this.scene.remove(this.points);
      this.points.geometry.dispose();
      this.points.material.dispose();
    }
    const n = objects.length;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('a', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geom.setAttribute('b', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    // three.js needs a "position" attribute to know how many points to draw.
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geom.setAttribute('colour', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geom.setAttribute('size', new THREE.BufferAttribute(new Float32Array(n), 1));
    geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 50);
    const mat = new THREE.ShaderMaterial({
      uniforms: { mixT: { value: 0 }, pxRatio: { value: this.renderer.getPixelRatio() } },
      vertexShader: POINT_VERT,
      fragmentShader: POINT_FRAG,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(geom, mat);
    this.points.frustumCulled = false;
    this.scene.add(this.points);
    this.paint();
  }

  setCategories(categories: Map<number, Category>): void {
    this.categories = categories;
    this.paint();
  }

  setSelected(ids: number[]): void {
    this.selected = ids;
    this.trackFrom = Number.NaN;
    this.paint();
  }

  setSpeed(speed: number): void {
    this.speed = speed;
  }

  /** Turn the view to look down on an object at the current clock time. */
  focus(id: number): void {
    const o = this.orbitOf(id);
    const p = o ? exactPosition(o, clockNow()) : null;
    if (!p) return;
    const d = Math.max(this.camera.position.length(), p.length() + 1.2);
    this.camera.position.copy(p.clone().normalize().multiplyScalar(d));
    this.controls.update();
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.ro.disconnect();
    this.worker?.terminate();
    this.controls.dispose();
    this.points?.geometry.dispose();
    this.points?.material.dispose();
    this.earth.geometry.dispose();
    (this.earth.material.uniforms.map!.value as THREE.Texture).dispose();
    this.earth.material.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.overlay.replaceChildren();
  }

  private orbitOf(id: number): Orbit | null {
    if (!this.exact.has(id)) {
      const i = this.index.get(id);
      if (i === undefined) return null;
      try {
        this.exact.set(id, fromElements(this.objects[i]!.elements));
      } catch {
        return null;
      }
    }
    return this.exact.get(id) ?? null;
  }

  private paint(): void {
    if (!this.points) return;
    const colour = this.points.geometry.getAttribute('colour') as THREE.BufferAttribute;
    const size = this.points.geometry.getAttribute('size') as THREE.BufferAttribute;
    const c = new THREE.Color();
    const sel = new Set(this.selected);
    this.objects.forEach((o, i) => {
      const cat = this.categories.get(o.id) ?? 'other';
      c.set(CATEGORY_COLOUR[cat]);
      if (sel.has(o.id)) c.set('#ffffff');
      colour.setXYZ(i, c.r, c.g, c.b);
      size.setX(i, sel.has(o.id) ? 10 : SIZE[cat]);
    });
    colour.needsUpdate = true;
    size.needsUpdate = true;
  }

  private resize(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Keyframes sit on a grid whose spacing grows with speed, so a fast clock asks less often per simulated hour. */
  private step(): number {
    return Math.min(600_000, Math.max(2_000, Math.abs(this.speed) * 2_000));
  }

  private ask(t: number): void {
    if (!this.worker || this.keyframes.has(t) || this.pending.has(t) || this.pending.size >= 3) return;
    this.pending.add(t);
    this.worker.postMessage({ type: 'positions', t, req: ++this.req });
  }

  private updateKeyframes(t: number): void {
    if (!this.points) return;
    const dt = this.step();
    const ka = Math.floor(t / dt) * dt;
    const kb = ka + dt;
    this.ask(ka);
    this.ask(kb);
    this.ask(kb + dt);
    const A = this.keyframes.get(ka);
    const B = this.keyframes.get(kb);
    if (A && B) {
      if (!this.pair || this.pair[0] !== ka || this.pair[1] !== kb) {
        const g = this.points.geometry;
        (g.getAttribute('a') as THREE.BufferAttribute).copyArray(A.buf).needsUpdate = true;
        (g.getAttribute('b') as THREE.BufferAttribute).copyArray(B.buf).needsUpdate = true;
        this.pair = [ka, kb];
        this.lastRefused = B.refused;
      }
      this.mixT = (t - ka) / dt;
      this.points.material.uniforms.mixT!.value = this.mixT;
    }
    // Keep the cache small: only keyframes near the clock.
    for (const k of this.keyframes.keys()) if (k < ka - dt || k > kb + 2 * dt) this.keyframes.delete(k);
  }

  private lastRefused = 0;

  private updateTrack(t: number): void {
    const id = this.selected[0];
    const o = id !== undefined ? this.orbitOf(id) : null;
    if (!o) {
      if (this.track) {
        this.scene.remove(this.track);
        this.track.geometry.dispose();
        this.track = null;
      }
      return;
    }
    const period = o.periodMin * 60_000;
    if (!Number.isNaN(this.trackFrom) && Math.abs(t - this.trackFrom) < period / 40) return;
    this.trackFrom = t;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 240; i++) {
      const p = exactPosition(o, t + (period * i) / 240);
      if (p) pts.push(p);
    }
    if (this.track) {
      this.scene.remove(this.track);
      this.track.geometry.dispose();
    }
    this.track = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.45 }));
    this.scene.add(this.track);
  }

  private updateLink(t: number): void {
    const [a, b] = this.selected;
    const oa = a !== undefined ? this.orbitOf(a) : null;
    const ob = b !== undefined ? this.orbitOf(b) : null;
    const pa = oa ? exactPosition(oa, t) : null;
    const pb = ob ? exactPosition(ob, t) : null;
    if (!pa || !pb) {
      if (this.link) this.link.visible = false;
      return;
    }
    if (!this.link) {
      this.link = new THREE.Line(new THREE.BufferGeometry().setFromPoints([pa, pb]), new THREE.LineBasicMaterial({ color: '#f0cd62' }));
      this.scene.add(this.link);
    } else {
      (this.link.geometry.getAttribute('position') as THREE.BufferAttribute).setXYZ(0, pa.x, pa.y, pa.z).setXYZ(1, pb.x, pb.y, pb.z).needsUpdate = true;
    }
    this.link.visible = true;
  }

  /** Is a point hidden behind the Earth from the camera? */
  private occluded(p: THREE.Vector3): boolean {
    const cam = this.camera.position;
    const d = p.clone().sub(cam);
    const len = d.length();
    d.divideScalar(len);
    const tc = -cam.dot(d);
    if (tc <= 0 || tc >= len) return false;
    return cam.clone().addScaledVector(d, tc).length() < 1;
  }

  private labels(): Label[] {
    const out: Label[] = [];
    for (const [id, cat] of this.categories) if (cat === 'crewed' || cat === 'watched') out.push({ id, text: this.nameOf(id), kind: cat });
    for (const id of this.selected) if (!out.some((l) => l.id === id)) out.push({ id, text: this.nameOf(id), kind: 'selected' });
    return out;
  }

  private nameOf(id: number): string {
    const i = this.index.get(id);
    return i === undefined ? String(id) : this.objects[i]!.name;
  }

  private placeLabels(t: number): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    const want = this.labels();
    const keep = new Set(want.map((l) => l.id));
    for (const [id, el] of this.labelEls) {
      if (!keep.has(id)) {
        el.remove();
        this.labelEls.delete(id);
      }
    }
    for (const l of want) {
      let el = this.labelEls.get(l.id);
      if (!el) {
        el = document.createElement('span');
        el.className = 'globe-label';
        el.dataset.kind = l.kind;
        el.textContent = l.text;
        this.overlay.appendChild(el);
        this.labelEls.set(l.id, el);
      }
      el.dataset.kind = this.selected.includes(l.id) ? 'selected' : l.kind;
      const o = this.orbitOf(l.id);
      const p = o ? exactPosition(o, t) : null;
      if (!p || this.occluded(p)) {
        el.style.display = 'none';
        continue;
      }
      const s = p.clone().project(this.camera);
      if (s.z > 1) {
        el.style.display = 'none';
        continue;
      }
      el.style.display = '';
      el.style.transform = `translate(${((s.x + 1) / 2) * w + 8}px, ${((1 - s.y) / 2) * h - 10}px)`;
    }
  }

  private bindPicking(): void {
    const el = this.renderer.domElement;
    let down: { x: number; y: number } | null = null;
    el.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
    el.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
      down = null;
      const id = this.pick(e.clientX, e.clientY);
      if (id !== null) this.handlers.onPick(id);
    });
  }

  /** The nearest drawn object within 12 px of a screen point, not hidden by the Earth. */
  pick(clientX: number, clientY: number): number | null {
    if (!this.points || !this.pair) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const g = this.points.geometry;
    const a = (g.getAttribute('a') as THREE.BufferAttribute).array as Float32Array;
    const b = (g.getAttribute('b') as THREE.BufferAttribute).array as Float32Array;
    const v = new THREE.Vector3();
    let best: number | null = null;
    let bestD = 12;
    const m = this.mixT;
    for (let i = 0; i < this.objects.length; i++) {
      v.set(a[i * 3]! + (b[i * 3]! - a[i * 3]!) * m, a[i * 3 + 1]! + (b[i * 3 + 1]! - a[i * 3 + 1]!) * m, a[i * 3 + 2]! + (b[i * 3 + 2]! - a[i * 3 + 2]!) * m);
      if (v.lengthSq() < 1) continue;
      const world = v.clone();
      v.project(this.camera);
      if (v.z > 1) continue;
      const x = ((v.x + 1) / 2) * rect.width + rect.left;
      const y = ((1 - v.y) / 2) * rect.height + rect.top;
      const d = Math.hypot(x - clientX, y - clientY);
      if (d < bestD && !this.occluded(world)) {
        bestD = d;
        best = this.objects[i]!.id;
      }
    }
    return best;
  }

  /** Screen position of an object, for tests and the replay. Null when hidden. */
  screenPosition(id: number): { x: number; y: number } | null {
    const o = this.orbitOf(id);
    const p = o ? exactPosition(o, clockNow()) : null;
    if (!p || this.occluded(p)) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const s = p.project(this.camera);
    return { x: ((s.x + 1) / 2) * rect.width + rect.left, y: ((1 - s.y) / 2) * rect.height + rect.top };
  }

  private tick(): void {
    if (this.disposed) return;
    const t = clockNow();
    const sun = sunDirection(t);
    (this.earth.material.uniforms.sunDir!.value as THREE.Vector3).set(sun[0], sun[1], sun[2]);
    this.updateKeyframes(t);
    this.updateTrack(t);
    this.updateLink(t);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.placeLabels(t);
    this.frames++;
    const ms = performance.now() - this.fpsSince;
    if (ms >= 2_000) {
      this.handlers.onStats({ fps: (this.frames * 1000) / ms, drawn: this.pair ? this.objects.length - this.lastRefused : 0, refused: this.lastRefused });
      this.frames = 0;
      this.fpsSince = performance.now();
    }
  }
}

export type { ClockView };
