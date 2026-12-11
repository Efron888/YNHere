import React, { useEffect, useState } from 'react';
import { X, UserPlus, CheckCircle2, Check, Zap, Copy, ChevronRight } from 'lucide-react';
import { ContactCard } from '../../types/contact';
import { detectPlatform, downloadVcf, shareVcf } from '../../services/exchange/phoneContacts';
import {
  getGoogleClientId,
  isValidGoogleClientId,
  preloadGoogle,
  pushToGoogleContacts,
  saveGoogleClientId,
} from '../../services/exchange/googleContacts';

interface AddToPhoneSheetProps {
  /** 開啟時由呼叫端決定的名單 */
  contacts: ContactCard[];
  onClose: () => void;
  onMarkSaved: (ids: string[]) => Promise<void> | void;
}

type Step = 'pick' | 'confirm' | 'done';

export const AddToPhoneSheet: React.FC<AddToPhoneSheetProps> = ({ contacts, onClose, onMarkSaved }) => {
  const [platform] = useState(detectPlatform);
  // 名單在開啟當下固定，避免標記完成後清單邊用邊變
  const [list] = useState(contacts);
  const [checked, setChecked] = useState(() => new Set(contacts.map((c) => c.id)));
  const [step, setStep] = useState<Step>('pick');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [doneCount, setDoneCount] = useState(0);
  const [attempted, setAttempted] = useState<string[]>([]);
  const [openedIds, setOpenedIds] = useState<Set<string>>(new Set());

  const [showGoogle, setShowGoogle] = useState(false);
  const [clientId, setClientId] = useState(getGoogleClientId);
  const [clientIdDraft, setClientIdDraft] = useState(getGoogleClientId);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (clientId) preloadGoogle().catch(() => {});
  }, [clientId]);

  const targets = list.filter((c) => checked.has(c.id));
  const n = targets.length;

  const finish = async (ids: string[]) => {
    await onMarkSaved(ids);
    setDoneCount(ids.length);
    setStep('done');
  };

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleGoogle = () =>
    run(async () => {
      const saved = new Set<string>();
      try {
        await pushToGoogleContacts(targets, async (ids) => {
          ids.forEach((id) => saved.add(id));
          await onMarkSaved(ids);
        });
      } catch (err) {
        // 已成功的批次要移出待辦，重試才不會重複建立
        setChecked((prev) => new Set([...prev].filter((id) => !saved.has(id))));
        throw err;
      }
      setDoneCount(saved.size);
      setStep('done');
    });

  const handleVcf = () =>
    run(async () => {
      // iPhone 單筆：Safari 會直接跳出「加入聯絡人」，比分享選單快
      const direct = platform === 'desktop' || (platform === 'ios' && n === 1);
      if (direct) downloadVcf(targets);
      else if ((await shareVcf(targets)) === 'cancelled') return;
      setAttempted(targets.map((c) => c.id));
      setStep('confirm');
    });

  const toggle = (id: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const steps: React.ReactNode[] =
    platform === 'ios'
      ? n === 1
        ? ['點下方按鈕', <>選<b>「建立新聯絡資訊」</b>並儲存</>]
        : [
            <>點下方按鈕，選<b>「訊息」</b>或<b>「郵件」</b>傳給自己（選單裡若有「通訊錄」，直接點更快）</>,
            '打開剛收到的訊息，點那個聯絡人檔案',
            <>點<b>「加入全部 {n} 位聯絡人」</b>，完成</>,
          ]
      : platform === 'android'
        ? ['點下方按鈕', <>選<b>「通訊錄」</b>開啟檔案，按「匯入」就全部加入</>]
        : [
            '點下方按鈕下載聯絡人檔案',
            <>
              開啟{' '}
              <a className="text-blue-600 underline font-bold" href="https://www.icloud.com/contacts/" target="_blank" rel="noreferrer">
                iCloud 通訊錄
              </a>
              （iPhone）或{' '}
              <a className="text-blue-600 underline font-bold" href="https://contacts.google.com/" target="_blank" rel="noreferrer">
                Google 通訊錄
              </a>
              （Android）
            </>,
            '選「匯入」剛下載的檔案，手機會自動同步出現',
          ];

  const primaryClass =
    'w-full min-h-[52px] px-4 rounded-2xl font-extrabold text-base bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white flex items-center justify-center gap-2 disabled:opacity-40';
  const secondaryClass =
    'w-full min-h-[48px] px-4 rounded-2xl font-bold text-sm bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center gap-2 disabled:opacity-40';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="加入手機聯絡人"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 z-[60] bg-slate-900/60 flex items-end sm:items-center justify-center sm:p-4"
    >
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col max-h-[92dvh] overflow-hidden">
        <div className="px-5 pt-4 pb-3 flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-slate-900">加入手機聯絡人</h2>
          <button type="button" onClick={onClose} aria-label="關閉" className="w-11 h-11 -mr-2 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        {step === 'done' ? (
          <div className="px-5 pb-6 pb-safe space-y-5 text-center">
            <CheckCircle2 className="w-16 h-16 text-emerald-500 mx-auto mt-2" />
            <p className="text-lg font-bold text-slate-900">{doneCount} 位聯絡人已完成</p>
            <button type="button" onClick={onClose} className={primaryClass}>
              完成
            </button>
          </div>
        ) : step === 'confirm' ? (
          <div className="px-5 pb-5 pb-safe space-y-4 overflow-y-auto">
            <p className="text-base font-bold text-slate-900">{attempted.length} 位都加進聯絡人了嗎？</p>
            <p className="text-sm text-slate-600">按「都加好了」之後，這些名片下次不會再重複加入。</p>
            <div className="space-y-2 pt-1">
              <button type="button" onClick={() => finish(attempted)} className={primaryClass}>
                <Check className="w-5 h-5" /> 都加好了
              </button>
              <button type="button" onClick={() => setStep('pick')} className={secondaryClass}>
                還沒，再試一次
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="px-5 pb-3 overflow-y-auto flex-1 space-y-4">
              {list.length === 0 ? (
                <p className="text-sm text-slate-600 py-6 text-center">所有名片都已加入手機聯絡人。</p>
              ) : (
                <>
                  <ul className="rounded-2xl border border-slate-200 divide-y divide-slate-100 max-h-60 overflow-y-auto">
                    {list.map((c) => (
                      <li key={c.id}>
                        <label className="flex items-center gap-3 px-3.5 min-h-[52px] cursor-pointer">
                          <input type="checkbox" checked={checked.has(c.id)} onChange={() => toggle(c.id)} className="w-5 h-5 accent-blue-600 flex-shrink-0" />
                          <span className="min-w-0 flex-1 py-1.5">
                            <span className="block text-sm font-bold text-slate-900 truncate">{c.name}</span>
                            <span className="block text-xs text-slate-500 truncate">{c.company || c.phones[0]?.number || c.emails[0]}</span>
                          </span>
                          {c.phoneSavedAt && <span className="text-xs text-emerald-700 font-semibold flex-shrink-0">已加入過</span>}
                        </label>
                      </li>
                    ))}
                  </ul>

                  {!clientId && n > 0 && (
                    <ol className="space-y-2.5">
                      {steps.map((s, i) => (
                        <li key={i} className="flex gap-3 text-sm text-slate-700 leading-6">
                          <span className="w-6 h-6 rounded-full bg-blue-100 text-blue-700 text-xs font-extrabold flex items-center justify-center flex-shrink-0">{i + 1}</span>
                          <span>{s}</span>
                        </li>
                      ))}
                    </ol>
                  )}

                  {platform === 'ios' && n > 1 && (
                    <details className="text-sm">
                      <summary className="cursor-pointer text-slate-500 font-semibold py-2">改成一位一位加</summary>
                      <ul className="space-y-1.5 pt-1">
                        {targets.map((c) => (
                          <li key={c.id}>
                            <button
                              type="button"
                              onClick={() => {
                                downloadVcf([c]);
                                setOpenedIds((prev) => new Set(prev).add(c.id));
                              }}
                              className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between font-semibold"
                            >
                              <span className="truncate">{c.name}</span>
                              <span className={openedIds.has(c.id) ? 'text-emerald-700' : 'text-blue-600'}>{openedIds.has(c.id) ? '已開啟' : '加入'}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                      {openedIds.size > 0 && (
                        <button type="button" onClick={() => finish([...openedIds])} className={`${secondaryClass} mt-2`}>
                          完成，標記這 {openedIds.size} 位
                        </button>
                      )}
                    </details>
                  )}

                  <div className="rounded-2xl border border-slate-200">
                    <button type="button" aria-expanded={showGoogle} onClick={() => setShowGoogle(!showGoogle)} className="w-full min-h-[52px] px-3.5 flex items-center gap-3 text-left">
                      <Zap className="w-5 h-5 text-amber-500 flex-shrink-0" />
                      <span className="flex-1 text-sm font-bold text-slate-800">{clientId ? 'Google 同步已設定' : '想要按一下就全部加好？'}</span>
                      <ChevronRight className={`w-4 h-4 text-slate-400 transition-transform ${showGoogle ? 'rotate-90' : ''}`} />
                    </button>
                    {showGoogle && (
                      <div className="px-3.5 pb-4 space-y-3 text-sm text-slate-700">
                        <p>設定一次 Google 同步，之後每次按一下，所有名片就會自動出現在 iPhone 和 Android 的聯絡人裡。</p>
                        <ol className="list-decimal pl-5 space-y-2">
                          <li>
                            到{' '}
                            <a className="text-blue-600 underline" target="_blank" rel="noreferrer" href="https://console.cloud.google.com/apis/library/people.googleapis.com">
                              Google Cloud
                            </a>{' '}
                            建立專案，啟用 People API，並把自己的 Google 帳號加為測試使用者。
                          </li>
                          <li>
                            在{' '}
                            <a className="text-blue-600 underline" target="_blank" rel="noreferrer" href="https://console.cloud.google.com/auth/clients">
                              用戶端
                            </a>{' '}
                            建立「網頁應用程式」，JavaScript 來源填：
                            <button
                              type="button"
                              onClick={() =>
                                navigator.clipboard?.writeText(window.location.origin).then(() => {
                                  setCopied(true);
                                  setTimeout(() => setCopied(false), 1500);
                                })
                              }
                              className="mt-1 w-full min-h-[40px] px-3 rounded-lg bg-slate-100 font-mono text-xs flex items-center justify-between gap-2"
                            >
                              <span className="truncate">{window.location.origin}</span>
                              <span className="flex items-center gap-1 font-sans flex-shrink-0">
                                <Copy className="w-3.5 h-3.5" /> {copied ? '已複製' : '複製'}
                              </span>
                            </button>
                          </li>
                          <li>iPhone：設定 → App → 通訊錄 → 通訊錄帳號，加入同一個 Google 帳號並開啟「通訊錄」。</li>
                          <li>把用戶端 ID 貼在這裡：</li>
                        </ol>
                        <input
                          aria-label="Google 用戶端 ID"
                          value={clientIdDraft}
                          onChange={(e) => setClientIdDraft(e.target.value)}
                          placeholder="xxxx.apps.googleusercontent.com"
                          autoCapitalize="off"
                          autoCorrect="off"
                          className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 font-mono text-xs"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={!isValidGoogleClientId(clientIdDraft)}
                            onClick={() => {
                              saveGoogleClientId(clientIdDraft);
                              setClientId(clientIdDraft.trim());
                              setShowGoogle(false);
                            }}
                            className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-white font-bold disabled:opacity-30"
                          >
                            儲存
                          </button>
                          {clientId && (
                            <button
                              type="button"
                              onClick={() => {
                                saveGoogleClientId('');
                                setClientId('');
                                setClientIdDraft('');
                              }}
                              className="px-4 min-h-[44px] rounded-xl bg-slate-100 font-bold"
                            >
                              移除
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            <div className="px-5 pt-3 pb-safe border-t border-slate-100 space-y-2">
              {error && <p role="alert" className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2">{error}</p>}
              {clientId ? (
                <>
                  <button type="button" disabled={n === 0 || busy} onClick={handleGoogle} className={primaryClass}>
                    <Zap className="w-5 h-5" /> {busy ? '加入中…' : `一鍵加入 ${n} 位`}
                  </button>
                  <button type="button" disabled={n === 0 || busy} onClick={handleVcf} className={secondaryClass}>
                    改用聯絡人檔案
                  </button>
                </>
              ) : (
                <button type="button" disabled={n === 0 || busy} onClick={handleVcf} className={primaryClass}>
                  <UserPlus className="w-5 h-5" /> {platform === 'desktop' ? `下載 ${n} 位聯絡人檔案` : `加入 ${n} 位聯絡人`}
                </button>
              )}
              {n > 0 && (
                <button type="button" disabled={busy} onClick={() => finish(targets.map((c) => c.id))} className="w-full min-h-[40px] text-sm text-slate-500 font-semibold">
                  這些已經在手機裡了，不用再加
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
