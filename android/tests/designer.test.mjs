// מעצב התלת־ממד: בניית מודל אמיתי ב־three.js מתיאור חלקים, חיבור חלקים, מגבלות, ושגיאות ברורות.
// הרצה: node --test android/tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../assets/www/vendor/three.module.min.js';
import { buildDesign, DESIGN_TOOL, MAX_PARTS, SHAPES } from '../assets/www/designer.js';

const RING = {
  title: 'טבעת זהב עם יהלום',
  parts: [
    { name: 'חישוק', shape: 'torus', radius: 9, tube: 1.2, color: '#d4af37', metalness: 0.95, roughness: 0.2 },
    { name: 'משבצת', shape: 'cylinder', radius_top: 2.2, radius_bottom: 1.4, height: 2, position: [0, 10.2, 0], color: '#d4af37', metalness: 0.95 },
    { name: 'יהלום', shape: 'cone', radius: 2.4, height: 3, position: [0, 1.5, 0], rotation: [180, 0, 0], color: '#e8f4ff', opacity: 0.6, parent: 'משבצת' },
  ],
};

test('טבעת עם יהלום: שלושה חלקים, היהלום מחובר למשבצת, מידות במ"מ', () => {
  const { root, stats, warnings } = buildDesign(THREE, RING);
  assert.equal(root.name, 'טבעת זהב עם יהלום');
  assert.deepEqual(warnings, []);
  assert.equal(stats.parts, 3);
  assert.ok(stats.triangles > 1000);
  const setting = root.getObjectByName('משבצת');
  const diamond = root.getObjectByName('יהלום');
  assert.equal(diamond.parent, setting); // מחובר: זז איתו
  assert.ok(diamond.material.transparent && Math.abs(diamond.material.opacity - 0.6) < 1e-9);
  assert.equal(root.getObjectByName('חישוק').material.color.getHexString(), new THREE.Color('#d4af37').getHexString());
  // הטבעת: קוטר חיצוני ~ 2*(9+1.2) = 20.4
  assert.ok(Math.abs(stats.size[0] - 20.4) < 0.2, `width ${stats.size[0]}`);
  // הטבעת עומדת (כמו על אצבע), והיהלום מעליה: מ־10.2- עד 13.2 בערך
  assert.ok(Math.abs(stats.size[1] - 23.4) < 0.3, `height ${stats.size[1]}`);
  assert.ok(Math.abs(stats.size[2] - 4.8) < 0.1, `depth ${stats.size[2]}`); // העומק = קוטר היהלום
});

test('סיבוב בזמן הצגה, lathe (בקבוק) ו־tube (צינור)', () => {
  const { spinners, stats } = buildDesign(THREE, { title: 't', parts: [
    { name: 'מדחף', shape: 'box', width: 100, height: 4, depth: 10, spin: 360 },
    { name: 'בקבוק', shape: 'lathe', points: [[0, 0], [20, 0], [22, 40], [10, 60], [10, 80], [0, 80]], position: [200, 0, 0] },
    { name: 'כבל', shape: 'tube', points: [[0, 0, 0], [30, 20, 0], [60, 0, 20]], tube: 2 },
  ] });
  assert.equal(spinners.length, 1);
  assert.ok(Math.abs(spinners[0].speed - 2 * Math.PI) < 1e-9);
  assert.equal(stats.parts, 3);
});

test('חלקים לא תקינים: אזהרה ברורה, והשאר נבנים; בלי חלקים בכלל = שגיאה', () => {
  const { warnings, stats } = buildDesign(THREE, { title: 't', parts: [
    { shape: 'dragon' },
    { shape: 'ring', inner_radius: 10, outer_radius: 5 },
    { shape: 'lathe', points: [[1, 1]] },
    { shape: 'box', width: 1e12, height: -5, depth: 'x', position: [1e9, 0, 0], color: 'red; drop' },
    { name: 'a', shape: 'sphere', parent: 'b' }, { name: 'b', shape: 'sphere', parent: 'a' },
    { name: 'c', shape: 'sphere', parent: 'אין כזה' },
  ] });
  assert.equal(stats.parts, 4);
  assert.match(warnings.join('\n'), /חלק 1: צורה לא מוכרת \(dragon\)/);
  assert.match(warnings.join('\n'), /הרדיוס החיצוני צריך להיות גדול מהפנימי/);
  assert.match(warnings.join('\n'), /צריך לפחות 2 נקודות בפרופיל/);
  assert.match(warnings.join('\n'), /"c": לא מצאתי חלק בשם "אין כזה"/);
  assert.ok(stats.size[0] <= 20000 + 1); // גדלים מוגבלים ל־10 מטר
  assert.throws(() => buildDesign(THREE, { title: 't', parts: [] }), /אין חלקים/);
  assert.throws(() => buildDesign(THREE, { title: 't', parts: [{ shape: 'nope' }] }), /אף חלק לא נבנה/);
});

test('עד MAX_PARTS חלקים, והכלי מתואר נכון למודל', () => {
  const parts = Array.from({ length: MAX_PARTS + 5 }, (_, i) => ({ shape: 'box', width: 1, height: 1, depth: 1, position: [i * 2, 0, 0] }));
  const r = buildDesign(THREE, { title: 't', parts });
  assert.equal(r.stats.parts, MAX_PARTS);
  assert.match(r.warnings[0], /יותר מ־400 חלקים/);
  assert.equal(DESIGN_TOOL.name, 'design_3d');
  assert.deepEqual(DESIGN_TOOL.parameters.properties.parts.items.properties.shape.enum, SHAPES);
});
