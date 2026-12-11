import React, { useState } from 'react';
import { X, Share2, Check } from 'lucide-react';
import { detectPlatform } from '../../services/exchange/phoneContacts';

const APP_URL = 'https://efron888.github.io/YNHere/';

const SHARE_TEXT = `名片掃描工具，免費、免註冊，名片存在你自己的手機：
${APP_URL}?openExternalBrowser=1

① 用 Safari（iPhone）或 Chrome（Android）打開，不要在 LINE 裡用
② 點「分享」→「加入主畫面」，再從主畫面打開（Android 在右上角選單）
③ 第一次掃描請連 Wi-Fi，會下載約 40 MB`;

const ADD_TO_HOME = {
  ios: '在 Safari 點「分享」→「加入主畫面」，之後從主畫面打開。沒加的話，一段時間沒用，名片可能會被系統清掉。',
  android: '在 Chrome 點右上角選單 →「加到主畫面」，打開比較方便；不加也可以用。',
  desktop: '手機上使用時，iPhone 用 Safari、Android 用 Chrome 打開，並加到主畫面。',
};

interface HelpSheetProps {
  onClose: () => void;
  onOpenBackup: () => void;
}

export const HelpSheet: React.FC<HelpSheetProps> = ({ onClose, onOpenBackup }) => {
  const [copied, setCopied] = useState(false);

  const share = async () => {
    try {
      if (navigator.share) {
        await navigator.share({ text: SHARE_TEXT });
        return;
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
    }
    await navigator.clipboard.writeText(SHARE_TEXT).catch(() => window.prompt('請複製這段文字', SHARE_TEXT));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const tips: Array<{ title: string; body: React.ReactNode }> = [
    { title: '不要在 LINE 裡使用', body: 'LINE 會另外存一份資料，加入聯絡人也可能失敗。請改用 Safari 或 Chrome 打開。' },
    { title: detectPlatform() === 'android' ? '可以加到主畫面' : '先加入主畫面再開始掃', body: ADD_TO_HOME[detectPlatform()] },
    { title: '第一次掃描請連 Wi-Fi', body: '會下載約 40 MB 的辨識模型，之後不用再下載。' },
    {
      title: '記得定期備份',
      body: (
        <>
          名片只存在這台裝置，換手機或刪掉就沒了。
          <button type="button" onClick={onOpenBackup} className="text-blue-600 font-semibold underline py-1">
            前往備份
          </button>
        </>
      ),
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="使用說明"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 z-[60] bg-slate-900/60 flex items-end sm:items-center justify-center sm:p-4"
    >
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col max-h-[92dvh] overflow-hidden">
        <div className="px-5 pt-4 pb-2 flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-slate-900">使用說明</h2>
          <button type="button" onClick={onClose} aria-label="關閉" className="w-11 h-11 -mr-2 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>
        <ol className="px-5 pb-4 overflow-y-auto space-y-4">
          {tips.map((t, i) => (
            <li key={t.title} className="flex gap-3">
              <span className="w-6 h-6 rounded-full bg-slate-100 text-slate-600 text-xs font-bold flex items-center justify-center flex-shrink-0">{i + 1}</span>
              <div className="text-sm leading-6">
                <div className="font-bold text-slate-900">{t.title}</div>
                <div className="text-slate-600">{t.body}</div>
              </div>
            </li>
          ))}
        </ol>
        <div className="px-5 pt-3 pb-safe border-t border-slate-100">
          <button type="button" onClick={share} className="w-full min-h-[48px] rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-sm flex items-center justify-center gap-2">
            {copied ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
            {copied ? '已複製，貼給朋友就可以' : '分享這個工具給朋友'}
          </button>
        </div>
      </div>
    </div>
  );
};
