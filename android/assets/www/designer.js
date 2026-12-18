// מעצב תלת־ממד: המודל (ה־AI) מתאר את העיצוב כרשימת חלקים (צורה, מידות, מיקום, סיבוב, חומר), וכאן הוא נבנה ב־three.js.
// אין כאן הרצת קוד שהמודל כתב: רק תיאור, שנבדק ומוגבל (מספר חלקים, גדלים, צבעים). יחידה אחת = מילימטר.
export const SHAPES = ['box', 'sphere', 'cylinder', 'cone', 'torus', 'torus_knot', 'capsule', 'ring', 'plane', 'lathe', 'tube'];
export const MAX_PARTS = 400;
const LIMIT = 10000; // מ"מ

const num = (v, d, min = -LIMIT, max = LIMIT) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };
const pos = (v, d, min, max) => num(v, d, min ?? 0.001, max ?? LIMIT);
const vec3 = (v, d = [0, 0, 0], min, max) => (Array.isArray(v) ? [0, 1, 2].map((i) => num(v[i], d[i], min, max)) : typeof v === 'number' ? [v, v, v].map((x) => num(x, 1, min, max)) : d);
const color = (v, d) => (typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v.trim()) ? `#${v.trim().replace('#', '')}` : d);
const DEG = Math.PI / 180;

/** הכלי שהמודל מקבל (JSON Schema). */
export const DESIGN_TOOL = {
  name: 'design_3d',
  description: 'לעצב מודל תלת־ממדי ולהציג אותו למשתמש במציג שאפשר לסובב, ולשמור כקובץ GLB או STL (הדפסה בתלת־ממד). מתארים את המודל כרשימת חלקים. כדי לשנות מודל קיים שולחים את כל החלקים מחדש עם השינוי.',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'שם קצר לעיצוב, בעברית' },
      background: { type: 'string', description: 'צבע רקע #rrggbb (לא חובה)' },
      parts: {
        type: 'array',
        description: `החלקים (עד ${MAX_PARTS}). יחידה = מילימטר. ציר Y למעלה.`,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'שם החלק (למשל "להב 3")' },
            shape: { type: 'string', enum: SHAPES },
            width: { type: 'number', description: 'box, plane: רוחב (X)' },
            height: { type: 'number', description: 'box, plane, cylinder, cone, capsule: גובה (Y)' },
            depth: { type: 'number', description: 'box: עומק (Z)' },
            radius: { type: 'number', description: 'sphere, cone, capsule, torus, torus_knot: רדיוס' },
            radius_top: { type: 'number', description: 'cylinder: רדיוס למעלה' },
            radius_bottom: { type: 'number', description: 'cylinder: רדיוס למטה' },
            tube: { type: 'number', description: 'torus, torus_knot, tube: עובי הצינור' },
            inner_radius: { type: 'number', description: 'ring: רדיוס פנימי' },
            outer_radius: { type: 'number', description: 'ring: רדיוס חיצוני' },
            arc: { type: 'number', description: 'torus: זווית הקשת במעלות (360 = טבעת שלמה)' },
            points: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'lathe: פרופיל [[רדיוס, גובה], …] שמסתובב סביב Y (בקבוק, אגרטל). tube: נקודות [[x,y,z], …] שהצינור עובר דרכן' },
            position: { type: 'array', items: { type: 'number' }, description: '[x, y, z]' },
            rotation: { type: 'array', items: { type: 'number' }, description: '[x, y, z] במעלות' },
            scale: { type: 'array', items: { type: 'number' }, description: '[x, y, z]' },
            color: { type: 'string', description: '#rrggbb' },
            metalness: { type: 'number', description: '0–1' },
            roughness: { type: 'number', description: '0–1' },
            opacity: { type: 'number', description: '0–1 (זכוכית: 0.3)' },
            emissive: { type: 'string', description: 'צבע זוהר #rrggbb (לא חובה)' },
            spin: { type: 'number', description: 'סיבוב בזמן הצגה, מעלות לשנייה סביב ציר Y של החלק (מדחף, טורבינה)' },
            parent: { type: 'string', description: 'שם של חלק אחר שהחלק הזה מחובר אליו (זז ומסתובב איתו)' },
          },
          required: ['shape'],
        },
      },
    },
    required: ['title', 'parts'],
  },
};

export const DESIGN_GUIDE = `מעצב תלת־ממד (design_3d): כשמבקשים לעצב, לבנות או להראות משהו בתלת־ממד (מנוע, רהיט, תכשיט, רכב, בניין, חלק להדפסה):
- בונים את האובייקט מחלקים אמיתיים, בפרופורציות נכונות ובמידות במילימטרים (טבעת: רדיוס 9, מנוע סילון: אורך 3000). מרכז המודל קרוב ל־0,0,0.
- פרטים עושים את ההבדל: 15–80 חלקים למודל רציני. לחלקים חוזרים (להבים, ברגים, חלונות) מחשבים מיקום וסיבוב לכל אחד.
- כיוונים: Y למעלה. torus ו־ring עומדים אנכית (במישור XY), כמו טבעת על אצבע; כדי שישכבו על הרצפה: rotation [90,0,0]. cylinder ו־cone עומדים לאורך Y; לצינור שוכב: rotation [0,0,90].
- חומרים: מתכת metalness 0.9 roughness 0.25; פלסטיק metalness 0 roughness 0.5; זכוכית opacity 0.3; זהב #d4af37.
- חלקים שמסתובבים (מדחף, טורבינה, גלגל): spin, ו־parent כדי לחבר חלקים לחלק המסתובב.
- לבקבוק, אגרטל, כוס: lathe עם פרופיל. לצינור כפוף או כבל: tube עם נקודות.
- שינוי ("תעשה אותו אדום", "תוסיף כנף"): שולחים שוב את כל החלקים, עם השינוי.
- אחרי שהמודל מוצג, אומרים במשפט מה נבנה, ושאפשר לשמור GLB או STL מהמציג.`;

/**
 * בונה קבוצת three.js מהתיאור. מחזיר { root, spinners, stats, warnings }.
 * THREE מועבר כפרמטר (כדי שאפשר לבדוק גם ב־Node).
 */
export function buildDesign(THREE, spec) {
  const warnings = [];
  const parts = Array.isArray(spec?.parts) ? spec.parts : [];
  if (!parts.length) throw new Error('אין חלקים בעיצוב.');
  if (parts.length > MAX_PARTS) warnings.push(`יותר מ־${MAX_PARTS} חלקים: השאר לא נבנו.`);
  const root = new THREE.Group();
  root.name = String(spec.title ?? 'עיצוב').slice(0, 80);
  const byName = new Map();
  const spinners = [];
  const pending = [];
  let made = 0;

  for (const [i, p] of parts.slice(0, MAX_PARTS).entries()) {
    const shape = SHAPES.includes(p?.shape) ? p.shape : null;
    if (!shape) { warnings.push(`חלק ${i + 1}: צורה לא מוכרת (${String(p?.shape)}).`); continue; }
    let geo;
    try {
      geo = geometry(THREE, shape, p);
    } catch (err) { warnings.push(`חלק ${i + 1} (${shape}): ${err.message}`); continue; }
    const opacity = num(p.opacity, 1, 0.05, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: color(p.color, '#b8c4d6'),
      metalness: num(p.metalness, 0.1, 0, 1),
      roughness: num(p.roughness, 0.5, 0, 1),
      ...(opacity < 1 ? { transparent: true, opacity } : {}),
      ...(color(p.emissive) ? { emissive: color(p.emissive), emissiveIntensity: 0.8 } : {}),
      side: shape === 'plane' || shape === 'ring' ? THREE.DoubleSide : THREE.FrontSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = String(p.name ?? `${shape} ${i + 1}`).slice(0, 60);
    mesh.position.fromArray(vec3(p.position));
    const r = vec3(p.rotation, [0, 0, 0], -36000, 36000);
    mesh.rotation.set(r[0] * DEG, r[1] * DEG, r[2] * DEG);
    mesh.scale.fromArray(vec3(p.scale, [1, 1, 1], 0.001, 1000));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const spin = num(p.spin, 0, -3600, 3600);
    if (spin) spinners.push({ mesh, speed: spin * DEG });
    if (!byName.has(mesh.name)) byName.set(mesh.name, mesh);
    pending.push({ mesh, parent: typeof p.parent === 'string' ? p.parent : '' });
    made++;
  }
  // חיבור לחלק אב (אחרי שכל החלקים קיימים); בלי מעגלים
  for (const { mesh, parent } of pending) {
    const par = parent && byName.get(parent);
    let cyclic = false;
    for (let x = par; x; x = x.parent) if (x === mesh) cyclic = true;
    if (par && par !== mesh && !cyclic) par.add(mesh);
    else { if (parent) warnings.push(`"${mesh.name}": לא מצאתי חלק בשם "${parent}", אז הוא חובר למודל עצמו.`); root.add(mesh); }
  }
  if (!made) throw new Error(`אף חלק לא נבנה. ${warnings.join(' ')}`);
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  let triangles = 0;
  root.traverse((o) => { if (o.isMesh) { const g = o.geometry; triangles += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
  return { root, spinners, warnings, stats: { parts: made, triangles: Math.round(triangles), size: [size.x, size.y, size.z].map((v) => Math.round(v * 10) / 10) } };
}

function geometry(THREE, shape, p) {
  const seg = 48;
  switch (shape) {
    case 'box': return new THREE.BoxGeometry(pos(p.width, 10), pos(p.height, 10), pos(p.depth, 10));
    case 'sphere': return new THREE.SphereGeometry(pos(p.radius, 5), seg, seg / 2);
    case 'cylinder': {
      const rt = num(p.radius_top ?? p.radius, 5, 0, LIMIT), rb = num(p.radius_bottom ?? p.radius, 5, 0, LIMIT);
      if (rt === 0 && rb === 0) throw new Error('רדיוס 0');
      return new THREE.CylinderGeometry(rt, rb, pos(p.height, 10), seg);
    }
    case 'cone': return new THREE.ConeGeometry(pos(p.radius, 5), pos(p.height, 10), seg);
    case 'torus': return new THREE.TorusGeometry(pos(p.radius, 10), pos(p.tube, 2), 24, 96, num(p.arc, 360, 1, 360) * DEG);
    case 'torus_knot': return new THREE.TorusKnotGeometry(pos(p.radius, 10), pos(p.tube, 3), 160, 24);
    case 'capsule': return new THREE.CapsuleGeometry(pos(p.radius, 5), pos(p.height ?? p.length, 10), 12, 32);
    case 'ring': {
      const inner = pos(p.inner_radius, 5), outer = pos(p.outer_radius, 10);
      if (outer <= inner) throw new Error('הרדיוס החיצוני צריך להיות גדול מהפנימי');
      return new THREE.RingGeometry(inner, outer, 64);
    }
    case 'plane': return new THREE.PlaneGeometry(pos(p.width, 10), pos(p.height, 10));
    case 'lathe': {
      const pts = (Array.isArray(p.points) ? p.points : []).slice(0, 200).filter((x) => Array.isArray(x)).map(([r, y]) => new THREE.Vector2(num(r, 0, 0, LIMIT), num(y, 0)));
      if (pts.length < 2) throw new Error('צריך לפחות 2 נקודות בפרופיל');
      return new THREE.LatheGeometry(pts, 64);
    }
    case 'tube': {
      const pts = (Array.isArray(p.points) ? p.points : []).slice(0, 200).filter((x) => Array.isArray(x)).map((x) => new THREE.Vector3(...vec3(x)));
      if (pts.length < 2) throw new Error('צריך לפחות 2 נקודות');
      return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.min(400, pts.length * 16), pos(p.tube ?? p.radius, 2), 16, false);
    }
    default: throw new Error('צורה לא מוכרת');
  }
}
