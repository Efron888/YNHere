/**
 * 在照片中找出名片的四個角並拉正（OpenCV，於 Worker 內執行）
 * 只做幾何運算，不依賴 DOM，可單獨測試
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Point = [number, number];
export interface CropResult {
  data: ArrayBuffer;
  width: number;
  height: number;
  quad: Point[];
}

const DETECT_SIZE = 900;
// 名片（含透視變形）長寬比的合理範圍
const MIN_RATIO = 1.15;
const MAX_RATIO = 2.4;
// 名片至少占照片 4%（離太遠拍的也要能找到）
const MIN_AREA = 0.04;

/**
 * 有一整條邊貼著照片邊框：多半是照片邊框而不是名片邊緣（例如已經裁好的圖）
 * 只有一兩個角靠近邊框（名片拍得很滿）不算
 */
function touchesBorder(q: Point[], w: number, h: number): boolean {
  // 已裁好的圖，輪廓會緊貼邊框（幾個像素內）；名片拍得很滿時中間仍留有一點桌面
  const m = Math.max(3, Math.max(w, h) * 0.006);
  const sides = ([x, y]: Point) => [x < m, y < m, x > w - m, y > h - m];
  return q.some((p, i) => {
    const a = sides(p);
    const b = sides(q[(i + 1) % 4]);
    return a.some((v, k) => v && b[k]);
  });
}

function polygonArea(p: Point[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i];
    const [x2, y2] = p[(i + 1) % p.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** 排成 左上、右上、右下、左下 */
export function orderCorners(pts: Point[]): Point[] {
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4;
  const cy = pts.reduce((s, p) => s + p[1], 0) / 4;
  const sorted = [...pts].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  // atan2 由 -π 起算：左上會落在第一個或附近，取 x+y 最小者為起點
  let start = 0;
  sorted.forEach((p, i) => {
    if (p[0] + p[1] < sorted[start][0] + sorted[start][1]) start = i;
  });
  return [0, 1, 2, 3].map((i) => sorted[(start + i) % 4]);
}

function isConvex(p: Point[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = p[i];
    const [bx, by] = p[(i + 1) % 4];
    const [cx, cy] = p[(i + 2) % 4];
    const z = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (z === 0) return false;
    if (sign === 0) sign = Math.sign(z);
    else if (Math.sign(z) !== sign) return false;
  }
  return true;
}

/** 四個角都接近 90 度（透視下放寬到 55~125 度） */
function anglesOk(p: Point[]): boolean {
  for (let i = 0; i < 4; i++) {
    const a = p[(i + 3) % 4];
    const b = p[i];
    const c = p[(i + 1) % 4];
    const v1 = [a[0] - b[0], a[1] - b[1]];
    const v2 = [c[0] - b[0], c[1] - b[1]];
    const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]));
    const deg = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
    if (deg < 55 || deg > 125) return false;
  }
  return true;
}

function outputSize(q: Point[]): { w: number; h: number } {
  const w = Math.max(dist(q[0], q[1]), dist(q[3], q[2]));
  const h = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
  return { w: Math.round(w), h: Math.round(h) };
}

function ratioOk(q: Point[]): boolean {
  const { w, h } = outputSize(q);
  const r = Math.max(w, h) / Math.max(1, Math.min(w, h));
  return r >= MIN_RATIO && r <= MAX_RATIO;
}

/** 兩個四邊形是否大幅重疊（以中心點互相包含判斷） */
function overlaps(a: Point[], b: Point[]): boolean {
  const inside = (q: Point[], [x, y]: Point) => {
    let c = false;
    for (let i = 0, j = 3; i < 4; j = i++) {
      const [xi, yi] = q[i];
      const [xj, yj] = q[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const center = (q: Point[]): Point => [q.reduce((s, p) => s + p[0], 0) / 4, q.reduce((s, p) => s + p[1], 0) / 4];
  return inside(a, center(b)) || inside(b, center(a));
}

/** 從二值圖找出像名片的四邊形 */
function quadsFromBinary(cv: any, bin: any, imgArea: number, out: { q: Point[]; score: number }[]): void {
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  cv.findContours(bin, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
  for (let i = 0; i < contours.size(); i++) {
    const c = contours.get(i);
    const area = cv.contourArea(c);
    if (area < imgArea * MIN_AREA) {
      c.delete();
      continue;
    }
    const hull = new cv.Mat();
    cv.convexHull(c, hull);
    const peri = cv.arcLength(hull, true);
    let pts: Point[] | null = null;
    for (const eps of [0.02, 0.03, 0.045]) {
      const approx = new cv.Mat();
      cv.approxPolyDP(hull, approx, eps * peri, true);
      if (approx.rows === 4) {
        pts = [];
        for (let k = 0; k < 4; k++) pts.push([approx.data32S[k * 2], approx.data32S[k * 2 + 1]]);
      }
      approx.delete();
      if (pts) break;
    }
    // 角被手指或陰影吃掉時，退而用最小外接矩形，但輪廓要夠「方」
    if (!pts) {
      const rect = cv.minAreaRect(hull);
      const rectArea = rect.size.width * rect.size.height;
      if (rectArea > 0 && cv.contourArea(hull) / rectArea > 0.9) {
        const v = cv.RotatedRect.points(rect);
        pts = v.map((p: { x: number; y: number }) => [p.x, p.y] as Point);
      }
    }
    hull.delete();
    c.delete();
    if (!pts) continue;
    const q = orderCorners(pts);
    if (!isConvex(q) || !anglesOk(q) || !ratioOk(q)) continue;
    const a = polygonArea(q);
    if (a < imgArea * MIN_AREA) continue;
    if (touchesBorder(q, bin.cols, bin.rows)) continue;
    out.push({ q, score: a });
  }
  contours.delete();
  hierarchy.delete();
}

/** 回傳照片中名片的四角（依面積由大到小，最多 4 張），座標為原圖尺寸 */
export function findCardQuads(cv: any, src: any): Point[][] {
  const scale = Math.min(1, DETECT_SIZE / Math.max(src.cols, src.rows));
  const small = new cv.Mat();
  cv.resize(src, small, new cv.Size(Math.round(src.cols * scale), Math.round(src.rows * scale)), 0, 0, cv.INTER_AREA);
  const imgArea = small.cols * small.rows;
  const gray = new cv.Mat();
  cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
  cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);

  const candidates: { q: Point[]; score: number }[] = [];
  const bin = new cv.Mat();
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));

  // 1. 邊緣
  for (const [lo, hi] of [
    [30, 90],
    [60, 180],
  ]) {
    cv.Canny(gray, bin, lo, hi);
    cv.dilate(bin, bin, kernel);
    quadsFromBinary(cv, bin, imgArea, candidates);
  }
  // 2. 亮度分離（白色名片在深色桌面，或反之）
  cv.threshold(gray, bin, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
  cv.morphologyEx(bin, bin, cv.MORPH_CLOSE, kernel);
  quadsFromBinary(cv, bin, imgArea, candidates);
  cv.bitwise_not(bin, bin);
  quadsFromBinary(cv, bin, imgArea, candidates);

  // 3. 顏色飽和度（彩色名片在灰白桌面）
  const hsv = new cv.Mat();
  cv.cvtColor(small, hsv, cv.COLOR_RGBA2RGB);
  cv.cvtColor(hsv, hsv, cv.COLOR_RGB2HSV);
  const ch = new cv.MatVector();
  cv.split(hsv, ch);
  const sat = ch.get(1);
  cv.GaussianBlur(sat, sat, new cv.Size(5, 5), 0);
  cv.threshold(sat, bin, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
  cv.morphologyEx(bin, bin, cv.MORPH_CLOSE, kernel);
  quadsFromBinary(cv, bin, imgArea, candidates);
  sat.delete();
  ch.delete();
  hsv.delete();

  kernel.delete();
  bin.delete();
  gray.delete();
  small.delete();

  // 幾乎整張照片就是名片（已裁好的圖）：不用裁
  const picked: Point[][] = [];
  candidates.sort((a, b) => b.score - a.score);
  for (const c of candidates) {
    if (c.score > imgArea * 0.93) continue;
    if (picked.length && c.score < polygonArea(picked[0]) * 0.45) break;
    if (picked.some((p) => overlaps(p, c.q))) continue;
    picked.push(c.q);
    if (picked.length >= 4) break;
  }
  return picked.map((q) => q.map(([x, y]) => [x / scale, y / scale] as Point));
}

/** 往中心內縮一點，去掉邊緣殘留的桌面 */
function shrink(q: Point[], ratio: number): Point[] {
  const cx = q.reduce((s, p) => s + p[0], 0) / 4;
  const cy = q.reduce((s, p) => s + p[1], 0) / 4;
  return q.map(([x, y]) => [x + (cx - x) * ratio, y + (cy - y) * ratio] as Point);
}

export function warpCard(cv: any, src: any, detected: Point[]): CropResult {
  const quad = shrink(detected, 0.012);
  const { w, h } = outputSize(quad);
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, quad.flat());
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]);
  const M = cv.getPerspectiveTransform(from, to);
  const dst = new cv.Mat();
  cv.warpPerspective(src, dst, M, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
  const data = new Uint8ClampedArray(dst.data).buffer;
  from.delete();
  to.delete();
  M.delete();
  dst.delete();
  return { data, width: w, height: h, quad };
}

/** 主入口：RGBA → 每張名片裁切後的 RGBA；找不到則回傳空陣列 */
export function cropCards(cv: any, rgba: Uint8ClampedArray, width: number, height: number): CropResult[] {
  const src = cv.matFromImageData({ data: rgba, width, height });
  try {
    const quads = findCardQuads(cv, src);
    // 由上而下、由左而右排列，跟拍照時的順序一致
    quads.sort((a, b) => {
      const ay = a.reduce((s, p) => s + p[1], 0);
      const by = b.reduce((s, p) => s + p[1], 0);
      return Math.abs(ay - by) > height * 0.8 ? ay - by : a.reduce((s, p) => s + p[0], 0) - b.reduce((s, p) => s + p[0], 0);
    });
    return quads.map((q) => warpCard(cv, src, q));
  } finally {
    src.delete();
  }
}
