import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'module';
import { cropCards, orderCorners } from '../src/services/cv/cropCards';

/* eslint-disable @typescript-eslint/no-explicit-any */
let cv: any;

beforeAll(async () => {
  // 用 require 載入，避免 Vite 轉譯 10 MB 的 OpenCV
  const m: any = createRequire(import.meta.url)('@techstark/opencv-js');
  while (!m.Mat) await new Promise((r) => setTimeout(r, 30));
  cv = m;
}, 60000);

/** 畫一張深色桌面，上面放一張歪斜的白色名片與雜物 */
function scene(w: number, h: number, quads: number[][], bg = 50, card = 235): Uint8ClampedArray {
  const mat = new cv.Mat(h, w, cv.CV_8UC4, new cv.Scalar(bg, bg, bg + 10, 255));
  cv.line(mat, new cv.Point(20, h - 30), new cv.Point(w - 40, h - 80), new cv.Scalar(200, 40, 40, 255), 12);
  cv.rectangle(mat, new cv.Point(w - 160, 20), new cv.Point(w - 60, 120), new cv.Scalar(30, 160, 60, 255), -1);
  for (const q of quads) {
    const pts = cv.matFromArray(4, 1, cv.CV_32SC2, q);
    const v = new cv.MatVector();
    v.push_back(pts);
    cv.fillPoly(mat, v, new cv.Scalar(card, card, card, 255));
    // 名片上的字
    const cx = (q[0] + q[4]) / 2;
    const cy = (q[1] + q[5]) / 2;
    cv.putText(mat, 'KENMEC 02-2786', new cv.Point(cx - 120, cy), cv.FONT_HERSHEY_SIMPLEX, 1, new cv.Scalar(20, 20, 120, 255), 3);
    v.delete();
    pts.delete();
  }
  const data = new Uint8ClampedArray(mat.data);
  mat.delete();
  return data;
}

describe('自動裁切名片', () => {
  it('四個角排成左上、右上、右下、左下', () => {
    expect(orderCorners([[10, 90], [100, 0], [0, 0], [110, 95]])).toEqual([[0, 0], [100, 0], [110, 95], [10, 90]]);
  });

  it('桌面上歪斜的名片會被拉正，長寬比接近名片', () => {
    const q = [260, 180, 1020, 230, 990, 690, 230, 640];
    const crops = cropCards(cv, scene(1280, 960, [q]), 1280, 960);
    expect(crops).toHaveLength(1);
    const { width, height } = crops[0];
    expect(width / height).toBeGreaterThan(1.45);
    expect(width / height).toBeLessThan(1.85);
    expect(width).toBeGreaterThan(700);
  });

  it('一張照片裡兩張名片會分開裁', () => {
    const a = [60, 60, 560, 70, 555, 360, 55, 350];
    const b = [660, 520, 1180, 510, 1190, 820, 670, 830];
    const crops = cropCards(cv, scene(1280, 960, [a, b]), 1280, 960);
    expect(crops).toHaveLength(2);
    // 先左上那張
    expect(crops[0].quad[0][0]).toBeLessThan(200);
  });

  it('直拍、名片左右幾乎貼齊照片邊緣也要裁（實機回報）', () => {
    // 640x960 直拍，名片左右兩邊離照片邊框不到 2%
    const q = [14, 360, 610, 345, 634, 705, 10, 725];
    const crops = cropCards(cv, scene(640, 960, [q]), 640, 960);
    expect(crops).toHaveLength(1);
    expect(crops[0].width / crops[0].height).toBeGreaterThan(1.5);
  });

  it('已經裁好、整張都是名片的圖不再裁', () => {
    const crops = cropCards(cv, scene(1000, 580, [], 235), 1000, 580);
    expect(crops).toHaveLength(0);
  });

  it('沒有名片的照片不會亂裁', () => {
    expect(cropCards(cv, scene(1280, 960, []), 1280, 960)).toHaveLength(0);
  });
});
