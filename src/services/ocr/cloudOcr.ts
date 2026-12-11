import type { ParsedCardFields } from './spatialParser';
import { normalizePhone, normalizeTaiwanTaxId } from './twValidators';

// 名片擷取很單純，一律用各家最便宜的模型
const CLAUDE_MODEL = 'claude-haiku-5-5';
// 滾動別名：Google 下架舊版時不必改程式；前者失效或忙碌時改用後者
const GEMINI_MODELS = ['gemini-flash-lite-latest', 'gemini-flash-latest'];

const PROMPT = `請讀取照片中的名片。照片裡可能有一張或多張名片，每張各輸出一筆。
規則：
- 只填名片上看得到的內容，看不清楚或沒有的欄位留空，不要猜。
- name 是主要姓名（優先中文），nameEn 是英文名。
- 電話的 type：手機 mobile、市話 work、傳真 fax；number 不含分機，分機放 extension。
- taxId 是 8 碼統一編號，保留開頭的 0。
- addresses 為完整地址，含郵遞區號。`;

const stringArray = { type: 'array', items: { type: 'string' } };
const CARD_PROPERTIES = {
  name: { type: 'string' },
  nameEn: { type: 'string' },
  company: { type: 'string' },
  department: { type: 'string' },
  jobTitle: { type: 'string' },
  taxId: { type: 'string' },
  phones: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['mobile', 'work', 'fax'] },
        number: { type: 'string' },
        extension: { type: 'string' },
      },
      required: ['type', 'number', 'extension'],
      additionalProperties: false,
    },
  },
  emails: stringArray,
  websites: stringArray,
  addresses: stringArray,
};
const CARDS_SCHEMA = {
  type: 'object',
  properties: {
    cards: {
      type: 'array',
      items: {
        type: 'object',
        properties: CARD_PROPERTIES,
        required: Object.keys(CARD_PROPERTIES),
        additionalProperties: false,
      },
    },
  },
  required: ['cards'],
  additionalProperties: false,
};

type RawCard = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);

function toCard(raw: RawCard): ParsedCardFields {
  const phones = (Array.isArray(raw.phones) ? (raw.phones as RawCard[]) : []).flatMap((p) => {
    const number = str(p?.number);
    if (!number) return [];
    const type = p.type === 'mobile' || p.type === 'fax' ? p.type : 'work';
    const item = normalizePhone(number, type);
    const ext = str(p.extension);
    if (ext && !item.extension) {
      item.extension = ext;
      item.normalizedDialString = `${item.normalizedDialString},${ext}`;
    }
    return [item];
  });
  return {
    name: str(raw.name) || '未命名聯絡人',
    nameEn: str(raw.nameEn),
    company: str(raw.company),
    department: str(raw.department),
    jobTitle: str(raw.jobTitle),
    taxId: normalizeTaiwanTaxId(str(raw.taxId)),
    phones,
    emails: strs(raw.emails),
    websites: strs(raw.websites),
    addresses: strs(raw.addresses),
  };
}

export function parseCards(text: string): ParsedCardFields[] {
  const clean = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const parsed = JSON.parse(clean);
  const list: RawCard[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.cards) ? parsed.cards : [parsed];
  return list.map(toCard);
}

function splitDataUrl(dataUrl: string): { mimeType: string; data: string } {
  const m = dataUrl.match(/^data:(image\/[\w.+-]+);base64,([\s\S]+)$/i);
  if (!m) throw new Error('無法讀取名片圖片');
  return { mimeType: m[1].toLowerCase().replace('image/jpg', 'image/jpeg'), data: m[2] };
}

// ── Claude ─────────────────────────────────────────────

async function claudeClient(apiKey: string) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  // 使用者自己的金鑰、只存在自己的裝置，由瀏覽器直接連線
  return { Anthropic, client: new Anthropic({ apiKey: apiKey.trim(), dangerouslyAllowBrowser: true }) };
}

async function withClaude<T>(
  apiKey: string,
  fn: (client: Awaited<ReturnType<typeof claudeClient>>['client']) => Promise<T>
): Promise<T> {
  const { Anthropic, client } = await claudeClient(apiKey);
  try {
    return await fn(client);
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new Error('Claude 金鑰不正確，請重新複製一次');
    if (err instanceof Anthropic.PermissionDeniedError) throw new Error('這把 Claude 金鑰沒有使用權限');
    if (err instanceof Anthropic.RateLimitError) throw new Error('Claude 使用太頻繁，請稍後再試');
    if (err instanceof Anthropic.APIConnectionError) throw new Error('連不上 Claude，請檢查網路');
    if (err instanceof Anthropic.APIError) throw new Error(`Claude 回應錯誤：${err.message}`);
    throw err;
  }
}

export async function runClaudeOcr(dataUrl: string, apiKey: string): Promise<ParsedCardFields[]> {
  const { mimeType, data } = splitDataUrl(dataUrl);
  return withClaude(apiKey, async (client) => {
    const response = await client.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: 8000,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: CARDS_SCHEMA } },
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: mimeType as 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif', data },
            },
            { type: 'text', text: PROMPT },
          ],
        },
      ],
    });
    if (response.stop_reason === 'refusal') throw new Error('Claude 無法處理這張圖片');
    if (response.stop_reason === 'max_tokens') throw new Error('名片內容太多，請分開拍攝');
    const text = response.content.find((b) => b.type === 'text');
    if (!text) throw new Error('Claude 沒有回傳結果');
    return parseCards(text.text);
  });
}

// ── Google Gemini ──────────────────────────────────────

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

async function geminiError(res: Response): Promise<Error> {
  const body = await res.json().catch(() => null);
  const msg = body?.error?.message || `HTTP ${res.status}`;
  if (/API_KEY_INVALID|API key not valid/i.test(msg) || res.status === 401) return new Error('Google 金鑰不正確，請重新複製一次');
  if (res.status === 403) return new Error('這把 Google 金鑰沒有使用權限');
  if (res.status === 429) return new Error('Google 免費額度用完或太頻繁，請稍後再試');
  return new Error(`Google 回應錯誤：${msg}`);
}

export async function runGeminiOcr(dataUrl: string, apiKey: string): Promise<ParsedCardFields[]> {
  const { mimeType, data } = splitDataUrl(dataUrl);
  let lastError: Error | null = null;
  for (const model of GEMINI_MODELS) {
    const res = await fetch(`${GEMINI_BASE}/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey.trim() },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { inlineData: { mimeType, data } },
              { text: `${PROMPT}\n\n只輸出 JSON，格式：{"cards":[{${Object.keys(CARD_PROPERTIES).join(', ')}}]}；phones 的每一項為 {type, number, extension}。` },
            ],
          },
        ],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    });
    if (!res.ok) {
      lastError = await geminiError(res);
      // 模型不存在、額度用完或伺服器忙碌才換下一個模型
      if (res.status === 404 || res.status === 429 || res.status >= 500) continue;
      throw lastError;
    }
    const body = await res.json();
    const parts: Array<{ text?: string; thought?: boolean }> = body.candidates?.[0]?.content?.parts ?? [];
    const text = parts.filter((p) => !p.thought).map((p) => p.text ?? '').join('');
    if (!text) throw new Error('Google 沒有回傳結果');
    return parseCards(text);
  }
  throw lastError ?? new Error('Google 辨識失敗');
}

/** 測試金鑰是否可用；失敗時丟出可直接給使用者看的訊息 */
export async function testApiKey(provider: 'claude' | 'gemini', apiKey: string): Promise<void> {
  if (provider === 'claude') {
    await withClaude(apiKey, (client) => client.models.retrieve(CLAUDE_MODEL));
    return;
  }
  const res = await fetch(GEMINI_BASE, { headers: { 'x-goog-api-key': apiKey.trim() } });
  if (!res.ok) throw await geminiError(res);
}
