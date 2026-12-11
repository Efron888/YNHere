/// <reference lib="webworker" />
import { PaddleOCR } from '@paddleocr/paddleocr-js';
import cvModule from '@techstark/opencv-js';

type Request =
  | { id: number; type: 'init'; model: string; detUrl: string; recUrl: string }
  | { id: number; type: 'predict'; data: ArrayBuffer; width: number; height: number };

let ocr: Awaited<ReturnType<typeof PaddleOCR.create>> | null = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cv: any = null;

async function handle(msg: Request): Promise<unknown> {
  if (msg.type === 'init') {
    ocr = await PaddleOCR.create({
      textDetectionModelName: `${msg.model}_det`,
      textRecognitionModelName: `${msg.model}_rec`,
      textDetectionModelAsset: { url: msg.detUrl },
      textRecognitionModelAsset: { url: msg.recUrl },
      ortOptions: { backend: 'wasm', numThreads: 1, simd: true },
    });
    // 不可直接 await：OpenCV 模組自帶 then，會無限等待
    cv = cvModule instanceof Promise ? await cvModule : cvModule;
    return null;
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
    self.postMessage({ id: e.data.id, result: await handle(e.data) });
  } catch (err) {
    self.postMessage({ id: e.data.id, error: err instanceof Error ? err.message : String(err) });
  }
};
