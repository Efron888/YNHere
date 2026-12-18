import Dexie, { type EntityTable } from 'dexie';
import { OcrLine } from './spatialParser';
import { toOcrLines, OcrItem } from './ocrLines';

/** 在手機 / 電腦本機執行的 PaddleOCR (PP-OCRv6)：照片不離開裝置、不需要金鑰 */

const STANDARD = 'PP-OCRv6_small';
const LITE = 'PP-OCRv6_tiny';
const SIZES: Record<string, number> = { [STANDARD]: 31_211_520, [LITE]: 6_318_080 };

const BUSY_KEY = 'ynhere_ocr_busy';
const LITE_KEY = 'ynhere_ocr_lite';

export interface ModelProgress {
  loaded: number;
  total: number;
}
let progressListener: ((p: ModelProgress | null) => void) | null = null;
export function onModelProgress(fn: ((p: ModelProgress | null) => void) | null): void {
  progressListener = fn;
}

// 模型存 IndexedDB 而非 Cache Storage：本站更新時會清空 Cache Storage
class ModelDB extends Dexie {
  files!: EntityTable<{ name: string; data: ArrayBuffer }, 'name'>;
  constructor() {
    super('YNHereModels');
    this.version(1).stores({ files: 'name' });
  }
}
let modelDb: ModelDB | null = null;

async function getModelFile(name: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  modelDb ??= new ModelDB();
  const cached = await modelDb.files.get(name).catch(() => undefined);
  if (cached) return cached.data;

  const res = await fetch(new URL(`ocr/${name}.tar`, document.baseURI));
  if (!res.ok || !res.body) throw new Error(`辨識模型下載失敗 (HTTP ${res.status})`);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    onBytes(value.length);
  }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    data.set(c, offset);
    offset += c.length;
  }
  // 存不下就下次再下載，不影響這次辨識
  await modelDb.files.put({ name, data: data.buffer }).catch(() => {});
  return data.buffer;
}

let enginePromise: Promise<Worker> | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function call<T>(worker: Worker, msg: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    worker.postMessage({ id, ...msg }, transfer);
  });
}

let workerRef: Worker | null = null;

/** 共用的背景執行緒（辨識與裁切都在這裡跑，不卡畫面） */
function getWorker(): Worker {
  if (workerRef) return workerRef;
  const worker = new Worker(new URL('./paddle.worker.ts', import.meta.url), { type: 'module' });
  const fail = (message: string) => {
    pending.forEach((p) => p.reject(new Error(message)));
    pending.clear();
    worker.terminate();
    if (workerRef === worker) workerRef = null;
    enginePromise = null;
  };
  worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.error !== undefined) p.reject(new Error(e.data.error));
    else p.resolve(e.data.result);
  };
  worker.onerror = () => fail('辨識引擎無法啟動，請確認網路後再試一次');
  workerRef = worker;
  return worker;
}

function resetWorker(): void {
  workerRef?.terminate();
  workerRef = null;
}

async function startEngine(): Promise<Worker> {
  // 上次辨識到一半整頁被系統關掉（記憶體不足），改用輕量模型
  if (localStorage.getItem(BUSY_KEY)) localStorage.setItem(LITE_KEY, '1');
  localStorage.removeItem(BUSY_KEY);
  const model = localStorage.getItem(LITE_KEY) ? LITE : STANDARD;

  let loaded = 0;
  const onBytes = (n: number) => {
    loaded += n;
    progressListener?.({ loaded, total: SIZES[model] });
  };
  const worker = getWorker();

  const urls: string[] = [];
  try {
    const files = await Promise.all([getModelFile(`${model}_det`, onBytes), getModelFile(`${model}_rec`, onBytes)]);
    urls.push(...files.map((f) => URL.createObjectURL(new Blob([f]))));
    await guarded(() => call(worker, { type: 'init', model, detUrl: urls[0], recUrl: urls[1] }));
    return worker;
  } catch (err) {
    resetWorker();
    throw err;
  } finally {
    urls.forEach((u) => URL.revokeObjectURL(u));
    progressListener?.(null);
  }
}

/** 標記「辨識中」；正常離開頁面會清掉標記，只有被系統強制關閉才會留下 */
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  const clear = () => localStorage.removeItem(BUSY_KEY);
  localStorage.setItem(BUSY_KEY, '1');
  window.addEventListener('pagehide', clear);
  try {
    return await fn();
  } finally {
    clear();
    window.removeEventListener('pagehide', clear);
  }
}

export function preloadPaddle(): Promise<Worker> {
  if (!enginePromise) {
    enginePromise = startEngine().catch((err) => {
      enginePromise = null;
      throw err;
    });
  }
  return enginePromise;
}

async function toImageData(source: Blob | string): Promise<ImageData> {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('圖片無法讀取'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('圖片無法讀取');
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url);
  }
}

export async function recognizeLines(
  source: Blob | string
): Promise<{ lines: OcrLine[]; size: { width: number; height: number } }> {
  const worker = await preloadPaddle();
  const { data, width, height } = await toImageData(source);
  const items = await guarded(() =>
    call<OcrItem[]>(worker, { type: 'predict', data: data.buffer, width, height }, [data.buffer])
  );
  return { lines: toOcrLines(items), size: { width, height } };
}

export interface CroppedImage {
  data: ArrayBuffer;
  width: number;
  height: number;
  /** 名片四角（照片座標） */
  quad: [number, number][];
}

/** 找出照片中的名片並拉正；找不到回傳空陣列。逾時或失敗由呼叫端改用原圖 */
export async function cropCardsInWorker(image: ImageData, timeoutMs = 20000): Promise<CroppedImage[]> {
  const worker = getWorker();
  const buf = image.data.slice().buffer;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      call<CroppedImage[]>(worker, { type: 'crop', data: buf, width: image.width, height: image.height }, [buf]),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('裁切逾時')), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** 依手動調整的四角裁切 */
export async function warpInWorker(image: ImageData, quads: [number, number][][]): Promise<CroppedImage[]> {
  const buf = image.data.slice().buffer;
  return call<CroppedImage[]>(getWorker(), { type: 'warp', data: buf, width: image.width, height: image.height, quads }, [buf]);
}
