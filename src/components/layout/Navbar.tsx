import React, { useState, useEffect } from 'react';
import { AlertCircle, CircleHelp, Sparkles, DownloadCloud, Settings, Cpu, X, RefreshCw } from 'lucide-react';
import { isIOS, isLineBrowser, externalBrowserUrl, isStandaloneMode, getUnbackedCount } from '../../db/storageGuard';
import { getOcrSettings, ENGINE_LABELS, OcrSettings } from '../../services/ocr/ocrEngine';

interface NavbarProps {
  onOpenExchange: () => void;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
  totalContacts?: number;
}

export const Navbar: React.FC<NavbarProps> = ({ onOpenExchange, onOpenSettings, onOpenHelp, totalContacts = 0 }) => {
  const [isDismissed, setIsDismissed] = useState(false);
  const [ocrSettings, setOcrSettings] = useState<OcrSettings>(() => getOcrSettings());

  useEffect(() => {
    const sync = () => setOcrSettings(getOcrSettings());
    sync();
    window.addEventListener('ocr-settings-updated', sync);
    return () => window.removeEventListener('ocr-settings-updated', sync);
  }, []);

  // iPhone 主畫面版與 Safari 資料分開：在 Safari 已有名片時，改為提醒要搬移
  const hasCardsToMove = isIOS() && totalContacts > 0;
  const hintKey = hasCardsToMove ? 'ynhere_move_hint_hidden' : 'ynhere_home_hint_hidden';
  const [hiddenHints, setHiddenHints] = useState<string[]>([]);
  const hintHidden = hiddenHints.includes(hintKey) || localStorage.getItem(hintKey) === '1';
  const inLine = isLineBrowser();
  const showIosHint = (isIOS() || /Android/.test(navigator.userAgent)) && !isStandaloneMode() && !hintHidden;
  const unbackedCount = getUnbackedCount(totalContacts);
  const showBackupPrompt = !isDismissed && unbackedCount >= 5 && totalContacts > 0;
  const isCloudAiActive = ocrSettings.engine !== 'local';

  // 強制清除手機端 Service Worker 舊快取並重新載入最新版
  const handleForceRefresh = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const r of regs) {
          await r.unregister();
        }
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        for (const k of keys) {
          await caches.delete(k);
        }
      }
    } catch {
      // 忽略清理異常
    }
    window.location.href = `${window.location.pathname}?v=${Date.now()}${window.location.hash}`;
  };

  return (
    <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200">
      {/* 低調的一行提醒：LINE 內建瀏覽器優先，其次是 iPhone 尚未加入主畫面 */}
      {inLine ? (
        <a href={externalBrowserUrl()} className="block bg-slate-100 px-4 py-2 text-xs text-slate-700">
          在 LINE 裡無法完整使用，<span className="font-semibold underline">改用瀏覽器打開</span>
        </a>
      ) : (
        showIosHint && (
          <div className="bg-slate-50 pl-4 pr-1 text-xs text-slate-600 flex items-center justify-between">
            <button type="button" onClick={onOpenHelp} className="min-h-[36px] py-1.5 text-left">
              {hasCardsToMove ? (
                <>
                  已掃的名片不會自動跟到主畫面版，<span className="font-semibold underline whitespace-nowrap">看搬移方法</span>
                </>
              ) : isIOS() ? (
                <>
                  請先加入主畫面再掃，名片才不會被清掉，<span className="font-semibold underline whitespace-nowrap">看做法</span>
                </>
              ) : (
                <>
                  開始前先看<span className="font-semibold underline">使用說明</span>
                </>
              )}
            </button>
            <button
              type="button"
              aria-label="不再顯示"
              onClick={() => {
                localStorage.setItem(hintKey, '1');
                setHiddenHints((prev) => [...prev, hintKey]);
              }}
              className="w-10 h-9 flex items-center justify-center flex-shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )
      )}

      {/* 未備份名片提醒 */}
      {showBackupPrompt && (
        <div className="bg-blue-50 border-b border-blue-200 px-4 py-1.5 text-xs text-blue-800 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 text-blue-600 flex-shrink-0" />
            <span>您已有 {unbackedCount} 張新增名片未備份，建議立即匯出備份檔。</span>
          </div>
          <div className="flex items-center space-x-3">
            <button
              onClick={onOpenExchange}
              className="flex items-center space-x-1 font-semibold text-blue-700 hover:text-blue-900 underline"
            >
              <DownloadCloud className="w-3.5 h-3.5" />
              <span>立即備份</span>
            </button>
            <button
              onClick={() => setIsDismissed(true)}
              className="text-blue-600 hover:text-blue-900 p-0.5 rounded"
              title="關閉提示"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2">
        <div className="flex items-center space-x-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center text-white font-bold shadow-sm shadow-blue-500/20 flex-shrink-0">
            Y
          </div>
          <div className="min-w-0">
            <div className="flex items-center space-x-1.5">
              <span className="font-extrabold text-slate-900 text-base sm:text-lg tracking-tight">YNHere</span>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-800">
                v3.6.1
              </span>
            </div>
            <p className="text-[10px] text-slate-500 hidden sm:block -mt-1">跨平台智慧名片管理・Local-First</p>
          </div>
        </div>

        <div className="flex items-center space-x-1.5 sm:space-x-2 flex-shrink-0">
          {/* AI 狀態快捷標籤（手機與電腦皆常駐顯示，點擊直接切換/設定） */}
          <button
            type="button"
            onClick={onOpenSettings}
            title="辨識設定"
            className={`flex items-center space-x-1 px-2.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold border transition-all ${
              isCloudAiActive
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
            }`}
          >
            {isCloudAiActive ? (
              <>
                <Sparkles className="w-3.5 h-3.5 flex-shrink-0" />
                <span className="truncate max-w-[90px] sm:max-w-none">
                  {ENGINE_LABELS[ocrSettings.engine]}
                </span>
              </>
            ) : (
              <>
                <Cpu className="w-3.5 h-3.5 flex-shrink-0 text-slate-500" />
                <span>本機辨識</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenExchange}
            className="hidden sm:flex px-3 py-1.5 rounded-xl text-xs font-semibold bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200/60 items-center space-x-1.5 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>交換 / 備份</span>
          </button>

          <button
            type="button"
            onClick={handleForceRefresh}
            className="hidden sm:block p-2 rounded-xl text-slate-500 hover:text-blue-600 hover:bg-slate-100 transition-colors"
            title="強制更新最新版本（清除手機舊版快取）"
          >
            <RefreshCw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onOpenHelp}
            aria-label="使用說明"
            title="使用說明"
            className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
          >
            <CircleHelp className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 border border-transparent hover:border-slate-200 transition-colors"
            title="設定"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
