import { ContactCard } from '../../types/contact';
import { exportToVCard } from './vcardCodec';

export type PhonePlatform = 'ios' | 'android' | 'desktop';

export function detectPlatform(): PhonePlatform {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua)) return 'ios';
  // iPadOS 會偽裝成 Mac，但有多點觸控
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

function vcfFileName(contacts: ContactCard[]): string {
  return contacts.length === 1
    ? `${contacts[0].name.replace(/[\\/:*?"<>|]/g, '') || 'contact'}.vcf`
    : `YNHere-${contacts.length}-contacts.vcf`;
}

export function downloadVcf(contacts: ContactCard[]): void {
  const blob = new Blob([exportToVCard(contacts)], { type: 'text/vcard;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = vcfFileName(contacts);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/**
 * 開啟系統分享選單；裝置不支援時改為下載。
 * 只能傳 files：夾帶 title / text 會讓 iOS 把部分 App 從選單隱藏。
 * 必須在點擊事件內同步呼叫（iOS 要求使用者手勢）。
 */
export async function shareVcf(contacts: ContactCard[]): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([exportToVCard(contacts)], vcfFileName(contacts), { type: 'text/vcard' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
    }
  }
  downloadVcf(contacts);
  return 'downloaded';
}
