import { describe, it, expect, vi, afterEach } from 'vitest';
import { splitOcrLinesIntoCardClusters } from '../src/services/ocr/ocrEngine';
import { parseCards, runGeminiOcr, runClaudeOcr } from '../src/services/ocr/cloudOcr';
import { parseSpatialLayout } from '../src/services/ocr/spatialParser';
import { toOcrLines } from '../src/services/ocr/ocrLines';

const IMG = 'data:image/png;base64,iVBORw0KGgo=';
const box = (x: number, y: number, w: number, h: number) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const CARD = { name: '王大明', company: '甲公司', jobTitle: '總經理', taxId: '04757891', phones: [{ type: 'work', number: '02-2786-3797', extension: '136' }] };

afterEach(() => vi.unstubAllGlobals());

describe('OCR 文字框整理', () => {
  it('寬字距姓名被拆成單字時要接回來，並接上右邊的英文名', () => {
    const lines = toOcrLines([
      { text: '文', score: 1, poly: box(300, 10, 40, 40) },
      { text: '劉', score: 1, poly: box(100, 10, 40, 40) },
      { text: '景', score: 1, poly: box(200, 10, 40, 40) },
      { text: 'Ching-Wen Liu', score: 1, poly: box(360, 15, 200, 35) },
    ]);
    expect(lines.map((l) => l.text)).toEqual(['劉景文 Ching-Wen Liu']);
  });

  it('欄位標籤要接上同一列的內容，不同列不可混在一起', () => {
    const lines = toOcrLines([
      { text: '傳真', score: 1, poly: box(0, 0, 40, 20) },
      { text: '(04)25609512', score: 1, poly: box(60, 0, 120, 20) },
      { text: '統編', score: 1, poly: box(0, 40, 40, 20) },
      { text: '29182991', score: 1, poly: box(60, 40, 120, 20) },
      { text: '雜訊', score: 0.2, poly: box(0, 80, 40, 20) },
    ]);
    expect(lines.map((l) => l.text)).toEqual(['傳真 (04)25609512', '統編 29182991']);
  });

  it('市話與傳真不可被當成統編', () => {
    const lines = toOcrLines([
      { text: '電話（04)25545527分機4160', score: 1, poly: box(0, 0, 200, 20) },
      { text: '傳真(04)25609512', score: 1, poly: box(0, 40, 200, 20) },
    ]);
    const card = parseSpatialLayout(lines, { width: 900, height: 500 });
    expect(card.taxId).toBe('');
    expect(card.phones.map((p) => [p.type, p.number, p.extension])).toEqual([
      ['work', '04-2554-5527', '4160'],
      ['fax', '04-2560-9512', undefined],
    ]);
  });

  it('上下兩張名片要分成兩群', () => {
    const clusters = splitOcrLinesIntoCardClusters(
      [
        { text: '矽品精密工業股份有限公司', bbox: [40, 20, 400, 50] },
        { text: '陳小明 技術副理', bbox: [40, 60, 300, 90] },
        { text: '0900-000-111', bbox: [40, 100, 250, 130] },
        // 垂直間距 420 - 130 = 290px (> 12% of 800 = 96px) -> 自動切分為第 2 張名片
        { text: '矽品精密工業股份有限公司', bbox: [40, 420, 400, 450] },
        { text: '林小華 資深工程師', bbox: [40, 460, 300, 490] },
        { text: '0900-000-222', bbox: [40, 500, 250, 530] },
      ],
      { width: 600, height: 800 }
    );
    expect(clusters.length).toBe(2);
  });
});

describe('雲端辨識', () => {
  it('支援陣列、cards 包裹與 Markdown 包裹', () => {
    expect(parseCards(JSON.stringify([CARD, CARD])).length).toBe(2);
    expect(parseCards(JSON.stringify({ cards: [CARD] }))[0].phones[0].extension).toBe('136');
    expect(parseCards('```json\n' + JSON.stringify(CARD) + '\n```')[0].taxId).toBe('04757891');
  });

  it('Gemini 首選模型下架時改用備用，且金鑰不可出現在網址', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      return urls.length === 1
        ? new Response('{}', { status: 404 })
        : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hmm', thought: true }, { text: JSON.stringify({ cards: [CARD] }) }] } }] }));
    }));
    expect((await runGeminiOcr(IMG, 'SECRET'))[0].name).toBe('王大明');
    expect(urls.length).toBe(2);
    expect(urls.join()).not.toContain('SECRET');
  });

  it('Gemini 金鑰錯誤要給看得懂的訊息且不再重試', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 400 }));
    vi.stubGlobal('fetch', f);
    await expect(runGeminiOcr(IMG, 'x')).rejects.toThrow('金鑰不正確');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('Claude 使用 Haiku，略過 thinking 區塊；金鑰錯誤有清楚訊息', async () => {
    let body: { model?: string } = {};
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: JSON.stringify({ cards: [CARD] }) }] }), { headers: { 'content-type': 'application/json' } });
    }));
    expect((await runClaudeOcr(IMG, 'k'))[0].name).toBe('王大明');
    expect(body.model).toBe('claude-haiku-5-5');

    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":{"message":"no"}}', { status: 401, headers: { 'content-type': 'application/json' } })));
    await expect(runClaudeOcr(IMG, 'k')).rejects.toThrow('Claude 金鑰不正確');
  });
});
