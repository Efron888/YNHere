import { ContactCard } from '../../types/contact';
import { splitDisplayName } from './vcardCodec';

/**
 * Google 通訊錄直接寫入。iPhone 開啟 Google 帳號的「聯絡人」同步後，新聯絡人會自動出現在通訊錄，
 * 是網頁端唯一不需要在 iPhone 上逐筆確認的做法。需要使用者自備 OAuth 用戶端 ID。
 */
const CLIENT_ID_KEY = 'ynhere_google_client_id';
const GIS_SRC = 'https://accounts.google.com/gsi/client';
const SCOPE = 'https://www.googleapis.com/auth/contacts';
const BATCH_LIMIT = 200; // People API batchCreateContacts 單次上限

interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}
interface GoogleApi {
  accounts: {
    oauth2: {
      initTokenClient: (cfg: {
        client_id: string;
        scope: string;
        callback: (r: TokenResponse) => void;
        error_callback: (e: { type?: string; message?: string }) => void;
      }) => { requestAccessToken: () => void };
    };
  };
}
const getGoogle = () => (window as unknown as { google?: GoogleApi }).google;

let cachedToken: { value: string; expiresAt: number; clientId: string } | null = null;
let gisPromise: Promise<void> | null = null;

export const getGoogleClientId = (): string => localStorage.getItem(CLIENT_ID_KEY) || '';

export function saveGoogleClientId(id: string): void {
  const clean = id.trim();
  if (clean) localStorage.setItem(CLIENT_ID_KEY, clean);
  else localStorage.removeItem(CLIENT_ID_KEY);
}

export const isValidGoogleClientId = (id: string): boolean => /^[\w-]+\.apps\.googleusercontent\.com$/.test(id.trim());

/** 預先載入 Google 登入元件，確保按下按鈕時能同步跳出視窗、不被瀏覽器擋下 */
export function preloadGoogle(): Promise<void> {
  if (getGoogle()) return Promise.resolve();
  if (!gisPromise) {
    gisPromise = new Promise<void>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = GIS_SRC;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        gisPromise = null;
        s.remove();
        reject(new Error('無法載入 Google 登入元件，請檢查網路'));
      };
      document.head.appendChild(s);
    });
  }
  return gisPromise;
}

async function getAccessToken(): Promise<string> {
  const clientId = getGoogleClientId();
  if (!clientId) throw new Error('尚未設定 Google 用戶端 ID');
  if (cachedToken && cachedToken.clientId === clientId && Date.now() < cachedToken.expiresAt) return cachedToken.value;
  // 已載入時不可 await，否則會失去使用者手勢
  if (!getGoogle()) await preloadGoogle();

  return new Promise<string>((resolve, reject) => {
    getGoogle()!
      .accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPE,
        callback: (r) => {
          if (!r.access_token) return reject(new Error(r.error_description || r.error || 'Google 授權失敗'));
          cachedToken = {
            value: r.access_token,
            expiresAt: Date.now() + (Number(r.expires_in) || 3600) * 1000 - 60_000,
            clientId,
          };
          resolve(r.access_token);
        },
        error_callback: (e) =>
          reject(new Error(e.type === 'popup_closed' ? '已取消 Google 登入' : e.message || 'Google 登入視窗無法開啟')),
      })
      .requestAccessToken();
  });
}

export function toGooglePerson(c: ContactCard) {
  const { family, given } = splitDisplayName(c.name);
  const notes = [c.nameEn && `英文名: ${c.nameEn}`, c.taxId && `統編: ${c.taxId}`].filter(Boolean).join('\n');
  const phoneType = { mobile: 'mobile', work: 'work', fax: 'workFax', other: 'other' } as const;
  return {
    names: [{ familyName: family, givenName: given }],
    ...(c.company || c.jobTitle || c.department
      ? { organizations: [{ name: c.company, department: c.department, title: c.jobTitle }] }
      : {}),
    phoneNumbers: c.phones.map((p) => ({
      value: p.number.split(',')[0] + (p.extension ? `,${p.extension}` : ''),
      type: phoneType[p.type],
    })),
    emailAddresses: c.emails.filter(Boolean).map((value) => ({ value, type: 'work' })),
    addresses: c.addresses.filter(Boolean).map((formattedValue) => ({ formattedValue, type: 'work' })),
    urls: c.websites.filter(Boolean).map((value) => ({ value, type: 'work' })),
    ...(notes ? { biographies: [{ value: notes, contentType: 'TEXT_PLAIN' }] } : {}),
  };
}

/**
 * 批次寫入。每批成功就回呼 onBatchSaved，中途失敗時已寫入的部分不會被重送而產生重複聯絡人。
 */
export async function pushToGoogleContacts(
  contacts: ContactCard[],
  onBatchSaved: (ids: string[]) => Promise<void> | void
): Promise<void> {
  const token = await getAccessToken();
  for (let i = 0; i < contacts.length; i += BATCH_LIMIT) {
    const batch = contacts.slice(i, i + BATCH_LIMIT);
    const res = await fetch('https://people.googleapis.com/v1/people:batchCreateContacts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contacts: batch.map((c) => ({ contactPerson: toGooglePerson(c) })),
        readMask: 'names',
      }),
    });
    if (!res.ok) {
      if (res.status === 401) cachedToken = null;
      const body = await res.json().catch(() => null);
      throw new Error(`Google 通訊錄寫入失敗：${body?.error?.message || `HTTP ${res.status}`}`);
    }
    await onBatchSaved(batch.map((c) => c.id));
  }
}
