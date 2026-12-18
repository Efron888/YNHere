/// <reference lib="webworker" />
import { PaddleOCR } from '@paddleocr/paddleocr-js';
import cvModule from '@techstark/opencv-js';
import { cropCards, warpQuads, Point } from '../cv/cropCards';

type Request =
  | { id: number; type: 'init'; model: string; detUrl: string; recUrl: string }
  | { id: number; type: 'predict'; data: ArrayBuffer; width: number; height: number }
  | { id: number; type: 'crop'; data: ArrayBuffer; width: number; height: number }
  | { id: number; type: 'warp'; data: ArrayBuffer; width: number; height: number; quads: Point[][] };

let ocr: Awaited<ReturnType<typeof PaddleOCR.create>> | null = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cv: any = null;

/** 不可 await 或 return OpenCV 模組本身：它自帶 then，會無限等待 */
async function loadCv(): Promise<void> {
  if (cv) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m: any = cvModule instanceof Promise ? await cvModule : cvModule;
  while (!m.Mat) await new Promise((r) => setTimeout(r, 30));
  cv = m;
}

async function handle(msg: Request): Promise<unknown> {
  if (msg.type === 'init') {
    ocr = await PaddleOCR.create({
      textDetectionModelName: `${msg.model}_det`,
      textRecognitionModelName: `${msg.model}_rec`,
      textDetectionModelAsset: { url: msg.detUrl },
      textRecognitionModelAsset: { url: msg.recUrl },
      ortOptions: { backend: 'wasm', numThreads: 1, simd: true },
    });
    await loadCv();
    return null;
  }
  if (msg.type === 'crop') {
    await loadCv();
    const crops = cropCards(cv, new Uint8ClampedArray(msg.data), msg.width, msg.height);
    return { crops, transfer: crops.map((c) => c.data) };
  }
  if (msg.type === 'warp') {
    await loadCv();
    const crops = warpQuads(cv, new Uint8ClampedArray(msg.data), msg.width, msg.height, msg.quads);
    return { crops, transfer: crops.map((c) => c.data) };
  }
  // 直接傳 cv.Mat：Worker 裡沒有 DOM canvas 可用
  const mat = cv.matFromImageData({ data: new Uint8ClampedArray(msg.data), width: msg.width, height: msg.height });
  try {
    const [result] = await ocr!.predict(mat);
    return result.items.map((i) => ({ text: i.text, score: i.score, poly: i.poly }));
  } finally {
    mat.delete();
  }
}

self.onmessage = async (e: MessageEvent<Request>) => {
  try {
    const result = await handle(e.data);
    // 裁切結果的影像資料直接轉移，不複製
    if (result && typeof result === 'object' && 'transfer' in result) {
      const { crops, transfer } = result as { crops: unknown; transfer: Transferable[] };
      self.postMessage({ id: e.data.id, result: crops }, transfer);
    } else {
      self.postMessage({ id: e.data.id, result });
    }
  } catch (err) {
    self.postMessage({ id: e.data.id, error: err instanceof Error ? err.message : String(err) });
  }
};
