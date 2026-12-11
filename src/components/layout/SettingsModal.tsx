import React, { useEffect, useState } from 'react';
import { X, Smartphone, Sparkles, CheckCircle2, AlertCircle, ExternalLink } from 'lucide-react';
import { OcrEngineType, OcrSettings, getOcrSettings, saveOcrSettings } from '../../services/ocr/ocrEngine';
import { testApiKey } from '../../services/ocr/cloudOcr';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const ENGINES: Array<{ id: OcrEngineType; title: string; desc: string }> = [
  { id: 'local', title: '本機辨識（建議）', desc: '用這台裝置的算力，免費，照片不會傳出去' },
  { id: 'claude', title: 'Claude', desc: '使用 Haiku 5.5，照片會傳給 Anthropic' },
  { id: 'gemini', title: 'Google Gemini', desc: '使用 Flash-Lite，照片會傳給 Google' },
];

const PROVIDERS = {
  claude: { field: 'claudeApiKey', label: 'Claude 金鑰', placeholder: 'sk-ant-…', url: 'https://platform.claude.com/settings/keys' },
  gemini: { field: 'geminiApiKey', label: 'Google 金鑰', placeholder: 'AIza…', url: 'https://aistudio.google.com/apikey' },
} as const;

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose }) => {
  const [settings, setSettings] = useState<OcrSettings>(getOcrSettings);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSettings(getOcrSettings());
    setResult(null);
  }, [isOpen]);

  if (!isOpen) return null;

  const apply = (patch: Partial<OcrSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    setResult(null);
    saveOcrSettings(next);
  };

  const engine = settings.engine;
  const provider = engine === 'local' ? null : PROVIDERS[engine];
  const key = provider ? settings[provider.field] || '' : '';

  const test = async () => {
    if (engine === 'local') return;
    setTesting(true);
    setResult(null);
    try {
      await testApiKey(engine, key);
      setResult({ ok: true, message: '金鑰可以使用' });
    } catch (err) {
      setResult({ ok: false, message: err instanceof Error ? err.message : String(err) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="辨識設定"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 z-[60] bg-slate-900/60 flex items-end sm:items-center justify-center sm:p-4"
    >
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col max-h-[92dvh] overflow-hidden">
        <div className="px-5 pt-4 pb-3 flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-slate-900">名片辨識方式</h2>
          <button type="button" onClick={onClose} aria-label="關閉" className="w-11 h-11 -mr-2 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 pb-4 overflow-y-auto space-y-3">
          {ENGINES.map((e) => (
            <button
              key={e.id}
              type="button"
              aria-pressed={engine === e.id}
              onClick={() => apply({ engine: e.id })}
              className={`w-full min-h-[64px] px-4 py-3 rounded-2xl border-2 text-left flex items-center gap-3 ${
                engine === e.id ? 'border-blue-600 bg-blue-50' : 'border-slate-200 bg-white'
              }`}
            >
              {e.id === 'local' ? <Smartphone className="w-5 h-5 text-blue-600 flex-shrink-0" /> : <Sparkles className="w-5 h-5 text-indigo-600 flex-shrink-0" />}
              <span className="flex-1">
                <span className="block text-sm font-bold text-slate-900">{e.title}</span>
                <span className="block text-xs text-slate-600">{e.desc}</span>
              </span>
              {engine === e.id && <CheckCircle2 className="w-5 h-5 text-blue-600 flex-shrink-0" />}
            </button>
          ))}

          {provider && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <label htmlFor="api-key" className="text-sm font-bold text-slate-800">{provider.label}</label>
                <a href={provider.url} target="_blank" rel="noreferrer" className="text-sm text-blue-600 font-semibold flex items-center gap-1 min-h-[40px]">
                  取得金鑰 <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
              <input
                id="api-key"
                key={engine}
                type="password"
                autoComplete="off"
                value={key}
                onChange={(e) => apply({ [provider.field]: e.target.value.trim() })}
                placeholder={provider.placeholder}
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-300 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <p className="text-xs text-slate-600">金鑰只存在這台裝置。換手機或電腦要重新填一次。</p>
              <button type="button" disabled={!key || testing} onClick={test} className="w-full min-h-[44px] rounded-xl bg-slate-100 font-bold text-sm disabled:opacity-40">
                {testing ? '測試中…' : '測試金鑰'}
              </button>
              {result && (
                <p role="status" className={`text-sm rounded-xl px-3 py-2 flex items-center gap-2 ${result.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
                  {result.ok ? <CheckCircle2 className="w-4 h-4 flex-shrink-0" /> : <AlertCircle className="w-4 h-4 flex-shrink-0" />}
                  {result.message}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="px-5 pt-3 pb-safe border-t border-slate-100">
          <button type="button" onClick={onClose} className="w-full min-h-[52px] rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold">
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
