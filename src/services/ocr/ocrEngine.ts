import { parseSpatialLayout, OcrLine, ParsedCardFields } from './spatialParser';
import { normalizeTaiwanTaxId } from './twValidators';
import { recognizeLines } from './paddleOcr';
import { runClaudeOcr, runGeminiOcr } from './cloudOcr';
import { ContactCard } from '../../types/contact';

export type OcrEngineType = 'local' | 'claude' | 'gemini';

export interface OcrSettings {
  engine: OcrEngineType;
  claudeApiKey?: string;
  geminiApiKey?: string;
}

export const OCR_SETTINGS_KEY = 'ynhere_ocr_settings';

export const ENGINE_LABELS: Record<OcrEngineType, string> = {
  local: '本機辨識',
  claude: 'Claude',
  gemini: 'Google Gemini',
};

export function getOcrSettings(): OcrSettings {
  try {
    const parsed = JSON.parse(localStorage.getItem(OCR_SETTINGS_KEY) || '{}');
    // v3.0 以前只有 Gemini 一種雲端，名稱為 cloud
    const engine = parsed.engine === 'cloud' ? 'gemini' : parsed.engine;
    return {
      engine: engine in ENGINE_LABELS ? engine : 'local',
      claudeApiKey: parsed.claudeApiKey || '',
      geminiApiKey: parsed.geminiApiKey || '',
    };
  } catch {
    return { engine: 'local' };
  }
}

/** 儲存並通知所有畫面同步 */
export function saveOcrSettings(settings: OcrSettings): void {
  localStorage.setItem(OCR_SETTINGS_KEY, JSON.stringify(settings));
  window.dispatchEvent(new CustomEvent('ocr-settings-updated', { detail: settings }));
}

export function getActiveApiKey(s: OcrSettings): string {
  return ((s.engine === 'claude' ? s.claudeApiKey : s.engine === 'gemini' ? s.geminiApiKey : '') || '').trim();
}

export const isMissingApiKey = (s: OcrSettings): boolean => s.engine !== 'local' && !getActiveApiKey(s);

/**
 * 將多張同框名片的 OCR 文字行依 2D 空間聚類切分為多張獨立名片群組 (供本機離線 OCR 多名片同框使用)
 */
export function splitOcrLinesIntoCardClusters(
  lines: OcrLine[],
  imageSize: { width: number; height: number }
): Array<{ lines: OcrLine[]; size: { width: number; height: number } }> {
  if (lines.length < 4) {
    return [{ lines, size: imageSize }];
  }

  // 輔助判斷：一組文字行是否具備獨立名片特徵（至少有公司/職稱/電話/Email/人名其中兩項）
  const isValidCardCluster = (cluster: OcrLine[]): boolean => {
    if (cluster.length < 2) return false;
    const joined = cluster.map((l) => l.text).join(' ');
    let signals = 0;
    if (/公司|企業|集團|銀行|診所|事務所|工廠|股份|有限|Corp|Inc|Ltd|Co\./i.test(joined)) signals++;
    if (/(?:09\d{2}|0[2-89][-\s]?\d{3,4}|\+886|\d{4}[-\s]\d{4})/.test(joined)) signals++;
    if (/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(joined)) signals++;
    if (/總經理|經理|副理|總監|主任|工程師|董事長|執行長|處長|組長|課長|專員|顧問|代表|Manager|Director|Engineer/i.test(joined)) signals++;
    return signals >= 2;
  };

  // 1. 先檢查是否為左右並排 (2 欄獨立名片) 或 2x2 網格
  const midX = imageSize.width * 0.5;
  const leftLines = lines.filter((l) => (l.bbox[0] + l.bbox[2]) / 2 < midX);
  const rightLines = lines.filter((l) => (l.bbox[0] + l.bbox[2]) / 2 >= midX);

  // 判斷左右兩側是否各自都有獨立的公司或電話/信箱（而非單張雙欄名片）
  const leftHasContact = isValidCardCluster(leftLines);
  const rightHasContact = isValidCardCluster(rightLines);
  const bothSidesHavePhoneOrEmail =
    leftLines.some((l) => /@|(?:09\d{2}|0[2-8][-\s]?\d{3,4})/.test(l.text)) &&
    rightLines.some((l) => /@|(?:09\d{2}|0[2-8][-\s]?\d{3,4})/.test(l.text));

  const horizontalGroups =
    leftHasContact && rightHasContact && bothSidesHavePhoneOrEmail
      ? [
          {
            lines: leftLines.map((l) => ({
              ...l,
              bbox: [l.bbox[0], l.bbox[1], l.bbox[2], l.bbox[3]] as [number, number, number, number],
            })),
            width: Math.round(midX),
          },
          {
            lines: rightLines.map((l) => ({
              ...l,
              bbox: [
                Math.max(0, l.bbox[0] - Math.round(midX)),
                l.bbox[1],
                Math.max(0, l.bbox[2] - Math.round(midX)),
                l.bbox[3],
              ] as [number, number, number, number],
            })),
            width: Math.round(imageSize.width - midX),
          },
        ]
      : [{ lines, width: imageSize.width }];

  // 2. 對每個水平分區，再依垂直間距 (Y 軸空白走廊) 切分上下多張名片
  const finalClusters: Array<{ lines: OcrLine[]; size: { width: number; height: number } }> = [];

  for (const hGroup of horizontalGroups) {
    const sortedByY = [...hGroup.lines].sort((a, b) => a.bbox[1] - b.bbox[1]);
    if (sortedByY.length === 0) continue;

    // 找出顯著的垂直間隙 (大於整體高度 7% 或平均行高 2.2 倍)
    const heights = sortedByY.map((l) => Math.max(8, l.bbox[3] - l.bbox[1]));
    const avgLineHeight = heights.reduce((a, b) => a + b, 0) / heights.length;
    const gapThreshold = Math.max(avgLineHeight * 2.2, imageSize.height * 0.065);

    const vSubGroups: OcrLine[][] = [[sortedByY[0]]];
    let currentMaxY = sortedByY[0].bbox[3];

    for (let i = 1; i < sortedByY.length; i++) {
      const line = sortedByY[i];
      const gap = line.bbox[1] - currentMaxY;
      if (gap >= gapThreshold) {
        vSubGroups.push([line]);
      } else {
        vSubGroups[vSubGroups.length - 1].push(line);
      }
      currentMaxY = Math.max(currentMaxY, line.bbox[3]);
    }

    // 合併過小且不構成獨立名片的碎片至相鄰群組
    const mergedVGroups: OcrLine[][] = [];
    for (const grp of vSubGroups) {
      if (mergedVGroups.length === 0) {
        mergedVGroups.push(grp);
      } else if (isValidCardCluster(grp) && isValidCardCluster(mergedVGroups[mergedVGroups.length - 1])) {
        mergedVGroups.push(grp);
      } else {
        mergedVGroups[mergedVGroups.length - 1].push(...grp);
      }
    }

    for (const grp of mergedVGroups) {
      const minY = Math.min(...grp.map((l) => l.bbox[1]));
      const maxY = Math.max(...grp.map((l) => l.bbox[3]));
      const subH = Math.max(100, maxY - minY + 40);
      const normalizedLines: OcrLine[] = grp.map((l) => ({
        ...l,
        bbox: [l.bbox[0], Math.max(0, l.bbox[1] - minY + 20), l.bbox[2], Math.max(0, l.bbox[3] - minY + 20)],
      }));
      finalClusters.push({
        lines: normalizedLines,
        size: { width: hGroup.width, height: subH },
      });
    }
  }

  return finalClusters.length > 0 ? finalClusters : [{ lines, size: imageSize }];
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * 智慧辨識主入口（多名片同框支援）：依設定調用引擎 A 或 B，並轉換為 ContactCard 實體陣列
 * 遵守 Fail Fast 原則：若使用者選取雲端 AI 卻未設定 Key 或 API 失敗，絕不靜默降級，保證透明回報！
 */
export async function recognizeBusinessCardsFromImage(
  imageSource: Blob | File | string,
  _imageDimensions: { width: number; height: number },
  thumbnailDataUrl?: string
): Promise<Partial<ContactCard>[]> {
  const settings = getOcrSettings();
  let parsedList: ParsedCardFields[] = [];

  if (settings.engine === 'local') {
    const { lines, size } = await recognizeLines(imageSource);
    parsedList = splitOcrLinesIntoCardClusters(lines, size).map((c) => parseSpatialLayout(c.lines, c.size));
  } else {
    const key = getActiveApiKey(settings);
    if (!key) throw new Error('尚未填入 AI 金鑰');
    const dataUrl = typeof imageSource === 'string' ? imageSource : await blobToDataUrl(imageSource);
    parsedList = settings.engine === 'claude' ? await runClaudeOcr(dataUrl, key) : await runGeminiOcr(dataUrl, key);
  }

  if (parsedList.length === 0) {
    parsedList = [
      {
        name: '未命名聯絡人',
        nameEn: '',
        company: '',
        department: '',
        jobTitle: '',
        taxId: '',
        phones: [],
        emails: [],
        websites: [],
        addresses: [],
      },
    ];
  }

  return parsedList.map((parsed) => ({
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    name: parsed.name,
    nameEn: parsed.nameEn,
    company: parsed.company,
    department: parsed.department,
    jobTitle: parsed.jobTitle,
    taxId: normalizeTaiwanTaxId(parsed.taxId),
    phones: parsed.phones,
    emails: parsed.emails,
    websites: parsed.websites,
    addresses: parsed.addresses,
    socialLinks: {},
    tags: [],
    ribbon: { status: 'none', taskTitle: '' },
    timelineNotes: [],
    careerHistory: [],
    isMyDigitalCard: false,
    thumbnailDataUrl,
  }));
}

/**
 * 智慧辨識（單張相容性入口）：回傳辨識結果陣列之首筆
 */
export async function recognizeBusinessCard(
  imageSource: Blob | File | string,
  imageDimensions: { width: number; height: number },
  thumbnailDataUrl?: string
): Promise<Partial<ContactCard>> {
  const cards = await recognizeBusinessCardsFromImage(imageSource, imageDimensions, thumbnailDataUrl);
  return cards[0] || {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    name: '未命名聯絡人',
    nameEn: '',
    company: '',
    department: '',
    jobTitle: '',
    taxId: '',
    phones: [],
    emails: [],
    websites: [],
    addresses: [],
    socialLinks: {},
    tags: [],
    ribbon: { status: 'none', taskTitle: '' },
    timelineNotes: [],
    careerHistory: [],
    isMyDigitalCard: false,
    thumbnailDataUrl,
  };
}
