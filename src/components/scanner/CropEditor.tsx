import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { Point } from '../../services/cv/cropCards';

interface CropEditorProps {
  /** 原始照片 */
  image: Blob;
  width: number;
  height: number;
  /** 自動找到的名片四角（照片座標），沒有就給空陣列 */
  initialQuads: Point[][];
  /** 只能框一張（名片詳細資料用） */
  single?: boolean;
  onCancel: () => void;
  onConfirm: (quads: Point[][]) => void;
  /** 不裁切，用整張照片 */
  onUseOriginal?: () => void;
}

/** 照片中央放一個名片比例的框 */
function defaultQuad(w: number, h: number, offset = 0): Point[] {
  const size = offset ? 0.45 : 0.7;
  const bw = Math.min(w * size, h * size * 1.75);
  const bh = bw / 1.75;
  const cx = w / 2 + offset * w * 0.05;
  const cy = h / 2 + offset * h * 0.05;
  return [
    [cx - bw / 2, cy - bh / 2],
    [cx + bw / 2, cy - bh / 2],
    [cx + bw / 2, cy + bh / 2],
    [cx - bw / 2, cy + bh / 2],
  ];
}

const COLORS = ['#2563eb', '#16a34a', '#ea580c', '#9333ea', '#db2777', '#0891b2', '#ca8a04', '#dc2626'];

/**
 * 手動調整裁切：拖曳四個角對準名片邊緣，一張照片可框好幾張名片
 */
export const CropEditor: React.FC<CropEditorProps> = ({ image, width, height, initialQuads, single, onCancel, onConfirm, onUseOriginal }) => {
  const [quads, setQuads] = useState<Point[][]>(() =>
    initialQuads.length ? (single ? initialQuads.slice(0, 1) : initialQuads) : [defaultQuad(width, height)]
  );
  const [active, setActive] = useState(0);
  const [url, setUrl] = useState('');
  const [box, setBox] = useState({ w: 0, h: 0 });
  const areaRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  // c = -1 表示整個框一起移動
  const drag = useRef<{ q: number; c: number; from: Point; start: Point[] } | null>(null);

  useEffect(() => {
    const u = URL.createObjectURL(image);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [image]);

  // 照片等比例塞進可用空間
  useLayoutEffect(() => {
    const fit = () => {
      const el = areaRef.current;
      if (!el) return;
      const s = Math.min(el.clientWidth / width, el.clientHeight / height);
      setBox({ w: width * s, h: height * s });
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [width, height]);

  const scale = box.w / width || 1;
  // 手指比較粗：把手的感應範圍至少 22px（螢幕上）
  const handleR = 22 / scale;

  const toImage = (e: React.PointerEvent): Point => {
    const r = svgRef.current!.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * width;
    const y = ((e.clientY - r.top) / r.height) * height;
    return [Math.max(0, Math.min(width, x)), Math.max(0, Math.min(height, y))];
  };

  const onDown = (q: number, c: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { q, c, from: toImage(e), start: quads[q] };
    setActive(q);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const p = toImage(e);
    const { q, c, from, start } = drag.current;
    if (c < 0) {
      const dx = p[0] - from[0];
      const dy = p[1] - from[1];
      setQuads((prev) => prev.map((quad, i) => (i === q ? start.map(([x, y]) => [x + dx, y + dy] as Point) : quad)));
      return;
    }
    setQuads((prev) => prev.map((quad, i) => (i === q ? quad.map((pt, j) => (j === c ? p : pt)) : quad)));
  };
  const onUp = () => {
    drag.current = null;
  };

  const add = () => {
    setQuads((prev) => [...prev, defaultQuad(width, height, prev.length)]);
    setActive(quads.length);
  };
  const remove = () => {
    setQuads((prev) => prev.filter((_, i) => i !== active));
    setActive(0);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="調整裁切" className="fixed inset-0 z-[70] bg-slate-950 flex flex-col">
      <div className="px-4 pt-safe pb-2 text-white">
        <div className="pt-3 font-extrabold">調整裁切</div>
        <p className="text-xs text-slate-300 mt-1">
          拖動四個圓點對準名片的四個角，拖框的中間可以整個移動。{single ? '' : '同一張照片有好幾張名片，按「再框一張」。'}
        </p>
      </div>

      <div ref={areaRef} className="flex-1 min-h-0 mx-3 flex items-center justify-center touch-none select-none">
        {url && box.w > 0 && (
          <div className="relative" style={{ width: box.w, height: box.h }}>
            <img src={url} alt="" draggable={false} className="absolute inset-0 w-full h-full" />
            <svg
              ref={svgRef}
              viewBox={`0 0 ${width} ${height}`}
              className="absolute inset-0 w-full h-full overflow-visible"
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
            >
              {quads.map((q, qi) => {
                const color = COLORS[qi % COLORS.length];
                return (
                  <g key={qi}>
                    <polygon
                      data-testid={`box-${qi}`}
                      onPointerDown={onDown(qi, -1)}
                      style={{ cursor: 'move' }}
                      points={q.map((p) => p.join(',')).join(' ')}
                      fill={qi === active ? `${color}33` : `${color}1a`}
                      stroke={color}
                      strokeWidth={(qi === active ? 3 : 2) / scale}
                    />
                    {!single && (
                      <text pointerEvents="none"
                        x={(q[0][0] + q[2][0]) / 2}
                        y={(q[0][1] + q[2][1]) / 2}
                        fill="white"
                        stroke={color}
                        strokeWidth={4 / scale}
                        paintOrder="stroke"
                        fontSize={28 / scale}
                        fontWeight={800}
                        textAnchor="middle"
                        dominantBaseline="middle"
                      >
                        {qi + 1}
                      </text>
                    )}
                    {q.map((p, ci) => (
                      <g key={ci}>
                        <circle
                          data-testid={`handle-${qi}-${ci}`}
                          cx={p[0]}
                          cy={p[1]}
                          r={handleR}
                          fill="transparent"
                          onPointerDown={onDown(qi, ci)}
                          style={{ cursor: 'grab' }}
                        />
                        <circle cx={p[0]} cy={p[1]} r={9 / scale} fill="white" stroke={color} strokeWidth={3 / scale} pointerEvents="none" />
                      </g>
                    ))}
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </div>

      <div className="px-4 pt-3 pb-safe space-y-2">
        {!single && (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={add} className="min-h-[44px] rounded-xl bg-white/10 text-white text-sm font-bold flex items-center justify-center gap-1.5">
              <Plus className="w-4 h-4" /> 再框一張
            </button>
            <button
              type="button"
              disabled={quads.length === 0}
              onClick={remove}
              className="min-h-[44px] rounded-xl bg-white/10 text-white text-sm font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <Trash2 className="w-4 h-4" /> 刪掉第 {Math.min(active + 1, Math.max(1, quads.length))} 框
            </button>
          </div>
        )}
        {onUseOriginal && (
          <button type="button" onClick={onUseOriginal} className="w-full min-h-[40px] text-sm font-bold text-slate-300">
            不裁切，用整張照片
          </button>
        )}
        <div className="grid grid-cols-2 gap-2 pb-3">
          <button type="button" onClick={onCancel} className="min-h-[48px] rounded-xl bg-white/10 text-white font-bold">
            取消
          </button>
          <button
            type="button"
            disabled={quads.length === 0}
            onClick={() => onConfirm(quads)}
            className="min-h-[48px] rounded-xl bg-blue-600 text-white font-extrabold disabled:opacity-40"
          >
            完成{!single && quads.length > 1 ? `（${quads.length} 張）` : ''}
          </button>
        </div>
      </div>
    </div>
  );
};
