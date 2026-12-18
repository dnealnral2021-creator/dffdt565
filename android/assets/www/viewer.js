// מציג התלת־ממד: מרנדר את העיצוב, סיבוב וזום באצבע, מצלמה שמתמקדת לבד, וייצוא ל־GLB, STL ו־OBJ.
import * as THREE from './vendor/three.module.min.js';
import { OrbitControls } from './vendor/OrbitControls.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
import { GLTFExporter } from './vendor/GLTFExporter.js';
import { STLExporter } from './vendor/STLExporter.js';
import { OBJExporter } from './vendor/OBJExporter.js';
import { buildDesign } from './designer.js';

const b64 = (buf) => {
  const bytes = new Uint8Array(buf instanceof ArrayBuffer ? buf : buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export function createViewer(canvas) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  } catch (err) {
    return { error: `אין תמיכה ב־WebGL במכשיר הזה (${err.message}).` };
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.9;
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100000);
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  const rim = new THREE.DirectionalLight(0x9db4ff, 1.2);
  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x1a1f2e, 0.9), key, rim);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.autoRotateSpeed = 1.6;
  let model = null, spinners = [], raf = 0;
  const clock = new THREE.Clock();

  function resize() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  function frame() {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, clock.getDelta());
    for (const s of spinners) s.mesh.rotation.y += s.speed * dt;
    controls.update();
    renderer.render(scene, camera);
  }

  return {
    /** מציג עיצוב. מחזיר { stats, warnings }; זורק שגיאה בעברית אם אי אפשר לבנות. */
    show(spec) {
      const built = buildDesign(THREE, spec);
      if (model) { scene.remove(model); dispose(model); }
      model = built.root;
      spinners = built.spinners;
      scene.add(model);
      scene.background = new THREE.Color(/^#[0-9a-f]{6}$/i.test(spec.background ?? '') ? spec.background : '#0b0f17');
      // מצלמה ואור לפי גודל המודל
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const r = Math.max(size.length() / 2, 0.5);
      controls.target.copy(center);
      camera.near = r / 100; camera.far = r * 100;
      camera.position.copy(center).add(new THREE.Vector3(r * 1.4, r * 0.9, r * 1.9));
      camera.updateProjectionMatrix();
      key.position.copy(center).add(new THREE.Vector3(r * 2, r * 3, r * 2));
      rim.position.copy(center).add(new THREE.Vector3(-r * 2, r, -r * 2));
      controls.minDistance = r * 0.2; controls.maxDistance = r * 20;
      resize();
      if (!raf) frame();
      return { stats: built.stats, warnings: built.warnings };
    },
    resize,
    setAutoRotate(on) { controls.autoRotate = !!on; },
    async exportFile(kind) {
      if (!model) throw new Error('אין מודל');
      if (kind === 'glb') return b64(await new GLTFExporter().parseAsync(model, { binary: true }));
      if (kind === 'stl') return b64(new STLExporter().parse(model, { binary: true }));
      if (kind === 'obj') return btoa(unescape(encodeURIComponent(new OBJExporter().parse(model))));
      if (kind === 'png') { renderer.render(scene, camera); return canvas.toDataURL('image/png').split(',')[1]; }
      throw new Error('פורמט לא מוכר');
    },
    stop() { cancelAnimationFrame(raf); raf = 0; },
    start() { if (!raf && model) { clock.getDelta(); frame(); } },
  };
}

function dispose(obj) {
  obj.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
}
