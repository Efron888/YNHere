import React, { useState } from 'react';
import { X, Share2, Check, ChevronDown } from 'lucide-react';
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

  const platform = detectPlatform();
  const backupLink = (
    <button type="button" onClick={onOpenBackup} className="text-blue-600 font-semibold underline py-1">
      前往備份分享
    </button>
  );

  const sections: Array<{ title: string; tips: Array<{ title: string; body: React.ReactNode }> }> = [
    {
      title: '開始前',
      tips: [
        { title: '不要在 LINE 裡使用', body: 'LINE 會另外存一份資料，加入聯絡人也可能失敗。請改用 Safari 或 Chrome 打開。' },
        { title: platform === 'android' ? '可以加到主畫面' : '先加入主畫面再開始掃', body: ADD_TO_HOME[platform] },
        ...(platform === 'ios'
          ? [
              {
                title: '已經在 Safari 掃過名片？',
                body: (
                  <>
                    主畫面版和 Safari 的資料是分開的，名片不會自動跟過去：
                    <br />① 在 Safari 的「備份分享」→「匯出 / 備份」，按「完整備份」，存到「檔案」
                    <br />② 加入主畫面，從主畫面打開
                    <br />③ 到「備份分享」→「匯入」，按「還原備份」，選剛才的檔案
                    <br />
                    {backupLink}
                  </>
                ),
              },
            ]
          : []),
        { title: '第一次掃描請連 Wi-Fi', body: '會下載約 40 MB 的辨識模型，之後不用再下載。' },
      ],
    },
    {
      title: '掃描名片',
      tips: [
        { title: '存檔前核對一下', body: '辨識可能會有錯字，點名片照片可以放大對照，直接修改。' },
        {
          title: '照片會自動裁成名片大小',
          body: '一張照片拍好幾張名片也會分開裁。名片放在顏色跟名片不同的桌面上、四個角都拍進去、名片之間不要重疊，最準。裁得不準或沒找到，按名片下方的「調整裁切」或「手動框選」，拖動四個角對準名片，也可以「再框一張」，完成後會重新辨識。之前存的名片，打開名片按「裁切照片」。',
        },
        { title: '同名會合併成一張', body: '掃到同名或同一個人的名片會自動合併。如果其實是不同人，存檔前取消勾選「合併成一張」。' },
      ],
    },
    {
      title: '加入手機聯絡人',
      tips: [
        { title: '加完要按「都加好了」', body: '沒按的話，下次還會列為未加入，再加一次可能會重複。' },
        { title: '之後修改不會同步', body: '在這裡修改或刪除名片，手機聯絡人不會跟著變，要自己到通訊錄改。' },
      ],
    },
    {
      title: '資料與備份',
      tips: [
        {
          title: '名片只存在這台裝置',
          body: <>手機和電腦不會互相同步。換手機、刪掉 App 或清除瀏覽器資料，名片就沒了，請定期備份。{backupLink}</>,
        },
        { title: '備份請選「完整備份」', body: 'Excel 和聯絡人檔案沒有名片照片。「我的名片」和辨識金鑰不在備份裡，換裝置要重新填。' },
        { title: '還原會覆蓋同一張名片', body: '備份之後修改過的內容，會變回備份當時的樣子。' },
        { title: '刪除無法復原', body: '刪掉的名片只能從備份檔救回來。' },
      ],
    },
    {
      title: '隱私',
      tips: [
        { title: '哪些資料會傳出去', body: '本機辨識不會。改用 Claude 或 Google 辨識，會把名片照片傳給該公司；打開人脈地圖，會把地址的路段傳給地圖服務；使用 Google 同步，會把選取的聯絡人傳到你的 Google 帳號。' },
        { title: '名片分享連結要小心', body: '指「分享/匯出」裡複製的名片連結：選到的名片資料直接放在網址裡（沒有加密），連結被轉傳，拿到的人都看得到，傳之前確認對象。一次最多 10 張。最下面「分享這個工具給朋友」只傳這個網站的網址，不會帶出你的名片。' },
      ],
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
        <div className="px-5 pb-4 overflow-y-auto divide-y divide-slate-100">
          {sections.map((sec, i) => (
            <details key={sec.title} open={i === 0} className="group py-1">
              <summary className="min-h-[48px] flex items-center justify-between cursor-pointer list-none font-bold text-slate-900 [&::-webkit-details-marker]:hidden">
                {sec.title}
                <ChevronDown className="w-4 h-4 text-slate-400 transition-transform group-open:rotate-180" />
              </summary>
              <ul className="pb-3 space-y-3">
                {sec.tips.map((t) => (
                  <li key={t.title} className="text-sm leading-6">
                    <div className="font-semibold text-slate-800">{t.title}</div>
                    <div className="text-slate-600">{t.body}</div>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
        <div className="px-5 pt-3 pb-safe border-t border-slate-100">
          <button type="button" onClick={share} className="w-full min-h-[48px] rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-sm flex items-center justify-center gap-2">
            {copied ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
            {copied ? '已複製，貼給朋友就可以' : '分享這個工具給朋友'}
          </button>
          <p className="text-[11px] text-slate-400 text-center mt-1.5">只傳網站網址，不含你的任何名片</p>
        </div>
      </div>
    </div>
  );
};
