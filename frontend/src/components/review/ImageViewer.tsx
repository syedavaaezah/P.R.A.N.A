import { useState } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, ChevronLeft, ChevronRight } from 'lucide-react';
import type { BoundingBox } from '../../api/types';

export interface OverlayBox {
  id: string;
  label: string;
  box: BoundingBox;
  flagged: boolean;
}

export function ImageViewer({
  src,
  alt,
  pageCount = 1,
  currentPage = 1,
  onPageChange,
  overlays = [],
  activeOverlayId,
}: {
  src: string;
  alt: string;
  pageCount?: number;
  currentPage?: number;
  onPageChange?: (page: number) => void;
  overlays?: OverlayBox[];
  activeOverlayId?: string | null;
}) {
  const [zoom, setZoom] = useState(1);

  const visibleOverlays = overlays.filter(
    (o) => (o.box.page ?? 1) === currentPage && o.box.x !== undefined && o.box.y !== undefined
  );

  return (
    <div className="flex flex-col rounded-xl border border-border bg-slate-100 overflow-hidden h-full">
      <div className="flex items-center justify-between px-3 py-2 bg-surface border-b border-border">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.75, +(z - 0.25).toFixed(2)))}
            aria-label="Zoom out"
            className="p-2 rounded-lg text-muted hover:text-text hover:bg-slate-100 cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-[12px] font-medium text-muted w-12 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)))}
            aria-label="Zoom in"
            className="p-2 rounded-lg text-muted hover:text-text hover:bg-slate-100 cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            aria-label="Reset zoom"
            className="p-2 rounded-lg text-muted hover:text-text hover:bg-slate-100 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>

        {pageCount > 1 && onPageChange && (
          <div className="flex items-center gap-1.5 text-[12px]">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => onPageChange(currentPage - 1)}
              className="p-1.5 rounded-lg hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span>
              Page {currentPage} / {pageCount}
            </span>
            <button
              type="button"
              disabled={currentPage >= pageCount}
              onClick={() => onPageChange(currentPage + 1)}
              className="p-1.5 rounded-lg hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
              aria-label="Next page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-auto p-4 flex items-start justify-center min-h-[380px] max-h-[70vh]">
        {src ? (
          <div
            className="relative inline-block origin-top transition-transform duration-150 shadow-sm rounded-lg overflow-hidden bg-white"
            style={{ transform: `scale(${zoom})` }}
          >
            <img src={src} alt={alt} className="max-w-full h-auto block select-none" />
            {visibleOverlays.map((ov) => {
              const isActive = ov.id === activeOverlayId;
              return (
                <div
                  key={ov.id}
                  title={ov.label}
                  style={{
                    left: `${(ov.box.x || 0) * 100}%`,
                    top: `${(ov.box.y || 0) * 100}%`,
                    width: `${(ov.box.w || 0.15) * 100}%`,
                    height: `${(ov.box.h || 0.04) * 100}%`,
                  }}
                  className={`absolute rounded pointer-events-none border-2 transition-all ${
                    isActive
                      ? 'border-primary bg-primary/15 ring-2 ring-primary/40'
                      : ov.flagged
                      ? 'border-warning bg-warning/20'
                      : 'border-transparent'
                  }`}
                />
              );
            })}
          </div>
        ) : (
          <div className="text-[13px] text-muted py-16 text-center">
            Original document preview is not available.
          </div>
        )}
      </div>
    </div>
  );
}
