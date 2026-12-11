import { OcrLine } from './spatialParser';

export interface OcrItem {
  text: string;
  score: number;
  poly: Array<[number, number]> | number[][];
}

const CJK = '\\u4e00-\\u9fa5';
const SHORT_CJK = new RegExp(`^[${CJK}]{1,2}$`);
const NAME_CJK = new RegExp(`^[${CJK}]{2,4}$`);
const ENGLISH = /^[A-Z][A-Za-z.'-]*(?:[ ,]+[A-Za-z.'-]+)+$/;
const LABEL = /^(?:公司)?(?:電話|傳真|手機|行動|行動電話|專線|統編|統一編號|地址|信箱|TEL|FAX|MOBILE|PHONE|CELL|E-?MAIL|[TFMEP])\s*[:：.]?$/i;

// 模型偶爾會把繁體認成簡體
const SIMPLIFIED: Record<string, string> = { 区: '區', 号: '號', 楼: '樓', 编: '編', 统: '統', 资: '資' };

/** 把偵測框轉成文字行，並接回被拆開的內容（寬字距姓名、欄位標籤、中英文姓名） */
export function toOcrLines(items: OcrItem[], minScore = 0.5): OcrLine[] {
  const lines: OcrLine[] = items
    .filter((i) => i.score >= minScore && i.text.trim())
    .map((i) => {
      const xs = i.poly.map((p) => p[0]);
      const ys = i.poly.map((p) => p[1]);
      // 「Al產品代理部」→「AI產品代理部」
      const text = i.text
        .normalize('NFKC') // 全形括號、數字轉半形，電話才抓得到
        .replace(/[区号楼编统资]/g, (c) => SIMPLIFIED[c])
        .trim()
        .replace(new RegExp(`\\bAl(?=[${CJK}])`, 'g'), 'AI');
      return { text, bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
    });

  const joinRight = (
    match: (left: OcrLine, right: OcrLine) => boolean,
    maxGapInHeights: number,
    separator: string
  ) => {
    for (let i = 0; i < lines.length; i++) {
      for (;;) {
        const a = lines[i];
        const h = a.bbox[3] - a.bbox[1];
        const candidates = lines.filter((b) => {
          if (b === a) return false;
          const bh = b.bbox[3] - b.bbox[1];
          const dy = Math.abs((a.bbox[1] + a.bbox[3] - b.bbox[1] - b.bbox[3]) / 2);
          const gap = b.bbox[0] - a.bbox[2];
          return dy < Math.max(h, bh) * 0.5 && gap > -h * 0.3 && gap < h * maxGapInHeights;
        });
        const b = candidates.sort((x, y) => x.bbox[0] - y.bbox[0])[0];
        if (!b || !match(a, b)) break;
        lines[i] = {
          text: a.text + separator + b.text,
          bbox: [
            Math.min(a.bbox[0], b.bbox[0]),
            Math.min(a.bbox[1], b.bbox[1]),
            Math.max(a.bbox[2], b.bbox[2]),
            Math.max(a.bbox[3], b.bbox[3]),
          ],
        };
        const at = lines.indexOf(b);
        lines.splice(at, 1);
        if (at < i) i--;
      }
    }
  };

  joinRight(
    (a, b) => SHORT_CJK.test(b.text) && /^[一-龥]{1,3}$/.test(a.text) && (a.text.length === 1 || b.text.length === 1) && a.text.length + b.text.length <= 4,
    2.5,
    ''
  );
  joinRight((a) => LABEL.test(a.text), 8, ' ');
  joinRight((a, b) => NAME_CJK.test(a.text) && ENGLISH.test(b.text), 3, ' ');
  return lines;
}
