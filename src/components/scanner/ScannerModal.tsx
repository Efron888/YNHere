import React, { useEffect, useRef, useState } from 'react';
import { X, Camera, Images, RotateCw, Trash2, UserPlus, AlertTriangle, Sparkles } from 'lucide-react';
import { detectPhoto, cropByQuads, CardImage, DetectedCard } from '../../services/cv/cardDetector';
import type { Point } from '../../services/cv/cropCards';
import { CropEditor } from './CropEditor';
import { CardImageLightbox } from '../common/CardImageLightbox';
import { recognizeBusinessCardsFromImage, getOcrSettings, saveOcrSettings, isMissingApiKey, ENGINE_LABELS, OcrSettings } from '../../services/ocr/ocrEngine';
import { onModelProgress, preloadPaddle, ModelProgress } from '../../services/ocr/paddleOcr';
import { normalizePhone } from '../../services/ocr/twValidators';
import { findDuplicate } from '../../services/deduplication/duplicateMatcher';
import { ContactCard } from '../../types/contact';
import { isIOS, isStandaloneMode } from '../../db/storageGuard';
import { db } from '../../db/database';

interface ScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingContacts: ContactCard[];
  /** 存入名片庫並回傳實際存入的名片（重複者為合併後的名片） */
  onSave: (cards: ContactCard[], keepSeparateIds: Set<string>) => Promise<ContactCard[]>;
  onAddToPhone: (cards: ContactCard[]) => void;
  onOpenSettings: () => void;
}

const UNNAMED = '未命名聯絡人';

const fieldClass =
  'w-full min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

export const ScannerModal: React.FC<ScannerModalProps> = ({
  isOpen,
  onClose,
  existingContacts,
  onSave,
  onAddToPhone,
  onOpenSettings,
}) => {
  const [cards, setCards] = useState<ContactCard[]>([]);
  const [separateIds, setSeparateIds] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [modelProgress, setModelProgress] = useState<ModelProgress | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [ocrSettings, setOcrSettings] = useState<OcrSettings>(getOcrSettings);
  const [zoomTarget, setZoomTarget] = useState<ContactCard | null>(null);

  const albumRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  // 辨識佇列：辨識進行中也能繼續拍下一張
  const queue = useRef<File[]>([]);
  // 每張照片的原圖與名片框，可以回頭手動調整；cardId → 照片
  const photos = useRef(new Map<string, { original: CardImage; quads: Point[][]; auto: boolean }>());
  const cardPhoto = useRef(new Map<string, string>());
  const [editing, setEditing] = useState<string | null>(null);
  const [redoing, setRedoing] = useState<string | null>(null);
  const running = useRef(false);

  useEffect(() => {
    const sync = () => setOcrSettings(getOcrSettings());
    sync();
    window.addEventListener('ocr-settings-updated', sync);
    return () => window.removeEventListener('ocr-settings-updated', sync);
  }, [isOpen]);

  // 一打開掃描就先準備本機模型，拍完照不用等
  useEffect(() => {
    if (!isOpen || ocrSettings.engine !== 'local') return;
    onModelProgress(setModelProgress);
    preloadPaddle().catch(() => {});
    return () => onModelProgress(null);
  }, [isOpen, ocrSettings.engine]);

  const putImage = async (id: string, img: CardImage) =>
    db.cardImages.put({
      id,
      mimeType: img.blob.type === 'image/webp' ? 'image/webp' : 'image/jpeg',
      data: new Uint8Array(await img.blob.arrayBuffer()),
      width: img.width,
      height: img.height,
      createdAt: new Date().toISOString(),
    });

  /** 辨識每張裁好的名片並建成待存的名片 */
  const buildCards = async (photoKey: string, items: DetectedCard[]): Promise<ContactCard[]> => {
    const result: ContactCard[] = [];
    for (const item of items) {
      const partials = await recognizeBusinessCardsFromImage(
        item.blob,
        { width: item.width, height: item.height },
        item.thumbnailDataUrl
      );
      const imageId = crypto.randomUUID();
      await putImage(imageId, item);
      for (const p of partials) {
        const now = new Date().toISOString();
        const id = crypto.randomUUID();
        cardPhoto.current.set(id, photoKey);
        result.push({
          id,
          createdAt: now,
          updatedAt: now,
          name: p.name || UNNAMED,
          nameEn: p.nameEn || '',
          company: p.company || '',
          department: p.department || '',
          jobTitle: p.jobTitle || '',
          taxId: p.taxId || '',
          phones: p.phones || [],
          emails: p.emails || [],
          websites: p.websites || [],
          addresses: p.addresses || [],
          socialLinks: {},
          tags: [],
          ribbon: { status: 'none', taskTitle: '' },
          timelineNotes: [],
          careerHistory: [],
          isMyDigitalCard: false,
          frontImageId: imageId,
          thumbnailDataUrl: item.thumbnailDataUrl,
        });
      }
    }
    return result;
  };

  const recognizeFile = async (file: File): Promise<ContactCard[]> => {
    const photo = await detectPhoto(file);
    const key = crypto.randomUUID();
    photos.current.set(key, { original: photo.original, quads: photo.quads, auto: photo.quads.length > 0 });
    return buildCards(key, photo.cards);
  };

  /** 手動調整後：這張照片的名片全部重新裁切、重新辨識；quads 為空表示用整張照片 */
  const applyManualCrop = async (photoKey: string, quads: Point[][]) => {
    const photo = photos.current.get(photoKey);
    if (!photo) return;
    setEditing(null);
    setRedoing(photoKey);
    try {
      const items: DetectedCard[] = quads.length
        ? await cropByQuads(photo.original, quads)
        : [{ id: crypto.randomUUID(), ...photo.original }];
      photo.quads = quads;
      photo.auto = false;
      const fresh = await buildCards(photoKey, items);
      setCards((prev) => {
        const old = prev.filter((c) => cardPhoto.current.get(c.id) === photoKey);
        // 換掉的名片照片還沒存，直接清掉
        old.forEach((c) => c.frontImageId && db.cardImages.delete(c.frontImageId).catch(() => {}));
        const at = prev.findIndex((c) => cardPhoto.current.get(c.id) === photoKey);
        const rest = prev.filter((c) => cardPhoto.current.get(c.id) !== photoKey);
        const pos = at < 0 ? rest.length : prev.slice(0, at).filter((c) => cardPhoto.current.get(c.id) !== photoKey).length;
        return [...rest.slice(0, pos), ...fresh, ...rest.slice(pos)];
      });
    } catch (err) {
      setErrors((prev) => [...prev, err instanceof Error ? err.message : String(err)]);
    } finally {
      setRedoing(null);
    }
  };

  const enqueue = async (files: File[]) => {
    if (files.length === 0) return;
    queue.current.push(...files);
    setProgress((p) => ({ done: p?.done ?? 0, total: (p?.total ?? 0) + files.length }));
    if (running.current) return;

    running.current = true;
    setErrors([]);
    let file: File | undefined;
    while ((file = queue.current.shift())) {
      try {
        const recognized = await recognizeFile(file);
        setCards((prev) => [...prev, ...recognized]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '圖片無法讀取';
        setErrors((prev) => [...prev, msg]);
      }
      setProgress((p) => p && { ...p, done: p.done + 1 });
    }
    running.current = false;
    setProgress(null);
  };

  const handleFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    enqueue(files);
  };

  if (!isOpen) return null;

  const update = (id: string, patch: Partial<ContactCard>) =>
    setCards((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  const editPhone = (card: ContactCard, value: string) => {
    const idx = Math.max(0, card.phones.findIndex((p) => p.type === 'mobile'));
    const current = card.phones[idx];
    const next = value.trim()
      ? [...card.phones.slice(0, idx), { ...current, type: current?.type ?? 'mobile', number: value, normalizedDialString: value }, ...card.phones.slice(idx + 1)]
      : card.phones.filter((_, i) => i !== idx);
    update(card.id, { phones: next });
  };

  const save = async (thenAddToPhone: boolean) => {
    setIsSaving(true);
    try {
      const cleaned = cards.map((c) => ({
        ...c,
        name: c.name.trim() || UNNAMED,
        emails: c.emails.map((x) => x.trim()).filter(Boolean),
        phones: c.phones.map((p) =>
          p.type === 'mobile' ? { ...p, normalizedDialString: normalizePhone(p.number, 'mobile').normalizedDialString } : p
        ),
      }));
      const saved = await onSave(cleaned, separateIds);
      setCards([]);
      setSeparateIds(new Set());
      photos.current.clear();
      cardPhoto.current.clear();
      setErrors([]);
      onClose();
      if (thenAddToPhone) onAddToPhone(saved);
    } catch (err) {
      setErrors([`儲存失敗：${err instanceof Error ? err.message : String(err)}`]);
    } finally {
      setIsSaving(false);
    }
  };

  const isCloud = ocrSettings.engine !== 'local';
  const missingKey = isMissingApiKey(ocrSettings);
  const hasCards = cards.length > 0;
  const isWorking = progress !== null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="掃描名片"
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center sm:p-4"
    >
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          enqueue(Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/')));
        }}
        className="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col h-[94dvh] sm:h-auto sm:max-h-[88vh] overflow-hidden"
      >
        <div className="px-5 pt-4 pb-3 flex items-center justify-between gap-2">
          <h2 className="text-lg font-extrabold text-slate-900">掃描名片</h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onOpenSettings}
              className="min-h-[40px] px-3 rounded-full bg-slate-100 text-xs font-bold text-slate-600 flex items-center gap-1.5"
            >
              {isCloud && <Sparkles className="w-3.5 h-3.5 text-indigo-600" />}
              {ENGINE_LABELS[ocrSettings.engine]}
            </button>
            <button type="button" onClick={onClose} aria-label="關閉" className="w-11 h-11 -mr-2 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-500">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="px-5 pb-4 overflow-y-auto flex-1 space-y-3">
          {missingKey && (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 text-sm text-amber-900 space-y-2">
              <p>AI 辨識需要金鑰才能使用。</p>
              <div className="flex gap-2">
                <button type="button" onClick={onOpenSettings} className="min-h-[40px] px-4 rounded-xl bg-amber-600 text-white font-bold">
                  填入金鑰
                </button>
                <button
                  type="button"
                  onClick={() => {
                    saveOcrSettings({ ...ocrSettings, engine: 'local' });
                  }}
                  className="min-h-[40px] px-4 rounded-xl bg-white border border-amber-300 font-bold"
                >
                  改用本機辨識
                </button>
              </div>
            </div>
          )}

          <div className={hasCards || isWorking ? 'grid grid-cols-2 gap-2' : 'space-y-3 pt-2'}>
            <button
              type="button"
              disabled={missingKey}
              onClick={() => cameraRef.current?.click()}
              className={`w-full rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold flex items-center justify-center gap-2 disabled:opacity-40 ${
                hasCards || isWorking ? 'min-h-[52px] text-sm' : 'min-h-[120px] text-lg flex-col'
              }`}
            >
              <Camera className={hasCards || isWorking ? 'w-5 h-5' : 'w-9 h-9'} />
              {hasCards || isWorking ? '再拍一張' : '拍名片'}
            </button>
            <button
              type="button"
              disabled={missingKey}
              onClick={() => albumRef.current?.click()}
              className={`w-full rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-extrabold flex items-center justify-center gap-2 disabled:opacity-40 ${
                hasCards || isWorking ? 'min-h-[52px] text-sm' : 'min-h-[88px] text-base'
              }`}
            >
              <Images className="w-5 h-5" />
              {hasCards || isWorking ? '選照片' : '從相簿選照片（可一次選多張）'}
            </button>
          </div>
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" onChange={handleFiles} className="hidden" />
          <input ref={albumRef} data-testid="album" type="file" accept="image/*" multiple onChange={handleFiles} className="hidden" />

          {isIOS() && !isStandaloneMode() && !hasCards && (
            <p className="text-xs text-slate-500 text-center">還沒加入主畫面：名片可能會被 iPhone 清掉，建議先加入再掃</p>
          )}

          {modelProgress && (
            <div role="status" className="rounded-2xl bg-slate-100 px-4 py-3 text-sm text-slate-700 space-y-2">
              <div className="font-bold">
                第一次使用，下載辨識模型 {Math.min(100, Math.round((modelProgress.loaded / modelProgress.total) * 100))}%
              </div>
              <div className="h-1.5 rounded-full bg-slate-300 overflow-hidden">
                <div className="h-full bg-slate-600" style={{ width: `${Math.min(100, (modelProgress.loaded / modelProgress.total) * 100)}%` }} />
              </div>
              <div className="text-xs">約 {Math.round(modelProgress.total / 1e6)} MB，建議用 Wi-Fi，之後不用再下載。</div>
            </div>
          )}

          {isWorking && (
            <div role="status" className="rounded-2xl bg-blue-50 px-4 py-3 text-sm font-bold text-blue-900 space-y-2">
              <div className="flex items-center gap-2">
                <RotateCw className="w-4 h-4 animate-spin" />
                辨識中 {Math.min(progress.done + 1, progress.total)} / {progress.total}，可以繼續拍下一張
              </div>
              <div className="h-1.5 rounded-full bg-blue-200 overflow-hidden">
                <div className="h-full bg-blue-600 transition-all" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
              </div>
            </div>
          )}

          {errors.map((msg, i) => (
            <div key={i} role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800 flex gap-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <span>有一張沒有成功：{msg}</span>
            </div>
          ))}

          {cards.map((card, index) => {
            // 也要比對同一批前面的名片，否則會在使用者不知情下合併
            const dup = findDuplicate(card, [...existingContacts, ...cards.slice(0, index)]);
            const unnamed = card.name === UNNAMED || !card.name.trim();
            const phone = card.phones.find((p) => p.type === 'mobile') ?? card.phones[0];
            return (
              <div key={card.id} data-testid="scanned-card" className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <div className="flex gap-3">
                  <div className="flex-1 min-w-0 space-y-1">
                    <button
                      type="button"
                      aria-label="放大名片照片"
                      onClick={() => setZoomTarget(card)}
                      className="w-full h-28 rounded-xl bg-white border border-slate-200 overflow-hidden"
                    >
                      <img src={card.thumbnailDataUrl} alt="" className="w-full h-full object-contain" />
                    </button>
                    {(() => {
                      const key = cardPhoto.current.get(card.id);
                      const photo = key ? photos.current.get(key) : undefined;
                      if (!key || !photo) return null;
                      const siblings = cards.filter((c) => cardPhoto.current.get(c.id) === key).length;
                      return (
                        <div className="flex items-center justify-between text-xs text-slate-500 px-1">
                          <span>
                            {redoing === key
                              ? '重新裁切辨識中…'
                              : photo.quads.length === 0
                                ? '沒找到名片邊緣，用整張照片'
                                : `${photo.auto ? '已自動裁切' : '已手動裁切'}${siblings > 1 ? `（同一張照片 ${siblings} 張）` : ''}`}
                          </span>
                          <button
                            type="button"
                            disabled={redoing !== null || isWorking}
                            onClick={() => setEditing(key)}
                            className="min-h-[32px] px-2 font-bold text-blue-700 disabled:opacity-40"
                          >
                            {photo.quads.length === 0 ? '手動框選' : '調整裁切'}
                          </button>
                        </div>
                      );
                    })()}
                  </div>
                  <button
                    type="button"
                    aria-label={`移除 ${card.name}`}
                    onClick={() => setCards((prev) => prev.filter((c) => c.id !== card.id))}
                    className="w-11 h-11 rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center flex-shrink-0"
                  >
                    <Trash2 className="w-5 h-5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    aria-label="姓名"
                    placeholder="請填姓名"
                    value={card.name === UNNAMED ? '' : card.name}
                    onChange={(e) => update(card.id, { name: e.target.value })}
                    className={`${fieldClass} font-bold ${unnamed ? 'border-amber-400 bg-amber-50' : ''}`}
                  />
                  <input aria-label="職稱" placeholder="職稱" value={card.jobTitle} onChange={(e) => update(card.id, { jobTitle: e.target.value })} className={fieldClass} />
                  <input aria-label="公司" placeholder="公司" value={card.company} onChange={(e) => update(card.id, { company: e.target.value })} className={`${fieldClass} col-span-2`} />
                  <input aria-label="電話" type="tel" placeholder="電話" value={phone?.number ?? ''} onChange={(e) => editPhone(card, e.target.value)} className={fieldClass} />
                  <input
                    aria-label="Email"
                    type="email"
                    placeholder="Email"
                    value={card.emails[0] ?? ''}
                    onChange={(e) => update(card.id, { emails: [e.target.value, ...card.emails.slice(1)] })}
                    className={fieldClass}
                  />
                </div>
                {dup && (
                  <label className="flex items-center gap-2 text-sm text-amber-900 min-h-[40px]">
                    <input
                      type="checkbox"
                      className="w-5 h-5 accent-amber-600"
                      checked={!separateIds.has(card.id)}
                      onChange={() =>
                        setSeparateIds((prev) => {
                          const next = new Set(prev);
                          if (!next.delete(card.id)) next.add(card.id);
                          return next;
                        })
                      }
                    />
                    <span>
                      已有「{dup.name}」，合併成一張
                    </span>
                  </label>
                )}
              </div>
            );
          })}
        </div>

        {hasCards && (
          <div className="px-5 pt-3 pb-safe border-t border-slate-100 space-y-2">
            <button
              type="button"
              disabled={isWorking || isSaving || redoing !== null}
              onClick={() => save(true)}
              className="w-full min-h-[52px] rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-base flex items-center justify-center gap-2 disabled:opacity-40"
            >
              <UserPlus className="w-5 h-5" /> 儲存並加入手機聯絡人（{cards.length}）
            </button>
            <button
              type="button"
              disabled={isWorking || isSaving || redoing !== null}
              onClick={() => save(false)}
              className="w-full min-h-[44px] rounded-2xl text-slate-600 font-bold text-sm disabled:opacity-40"
            >
              只存名片
            </button>
          </div>
        )}
      </div>

      {editing && photos.current.get(editing) && (
        <CropEditor
          image={photos.current.get(editing)!.original.blob}
          width={photos.current.get(editing)!.original.width}
          height={photos.current.get(editing)!.original.height}
          initialQuads={photos.current.get(editing)!.quads}
          onCancel={() => setEditing(null)}
          onUseOriginal={() => applyManualCrop(editing, [])}
          onConfirm={(quads) => applyManualCrop(editing, quads)}
        />
      )}

      <CardImageLightbox
        isOpen={Boolean(zoomTarget)}
        onClose={() => setZoomTarget(null)}
        imageId={zoomTarget?.frontImageId}
        fallbackDataUrl={zoomTarget?.thumbnailDataUrl}
        title={zoomTarget?.name || '名片'}
      />
    </div>
  );
};
