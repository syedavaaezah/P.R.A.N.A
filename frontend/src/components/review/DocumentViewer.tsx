import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { ActiveOverlayField } from './types';

interface DocumentViewerProps {
  documentId: string;
  pageCount: number;
  currentPage: number;
  onPageChange: (page: number) => void;
  overlays: ActiveOverlayField[];
  activeFieldKey: string | null;
  onSelectOverlay?: (fieldKey: string) => void;
  getAccessToken?: () => string | null;
  apiBase?: string;
}

export const DocumentViewer: React.FC<DocumentViewerProps> = ({
  documentId,
  pageCount,
  currentPage,
  onPageChange,
  overlays,
  activeFieldKey,
  onSelectOverlay,
  getAccessToken,
  apiBase = '/api',
}) => {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    async function loadPage() {
      setLoading(true);
      setError(null);
      try {
        const token = getAccessToken?.();
        const headers: Record<string, string> = {};
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
        const res = await fetch(
          `${apiBase}/documents/${encodeURIComponent(documentId)}/file?page=${currentPage}`,
          { headers, credentials: 'include' },
        );
        if (!res.ok) {
          throw new Error(res.status === 404 ? 'Original document image is unavailable.' : 'Could not load document image.');
        }
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        if (!cancelled) {
          setImageUrl(objectUrl);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load original image.');
          setImageUrl(null);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadPage();
    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [documentId, currentPage, apiBase, getAccessToken]);

  const handleReset = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragStartRef.current) return;
    setPan({
      x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
      y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
    });
  };

  const handleMouseUp = () => {
    dragStartRef.current = null;
  };

  const pageOverlays = overlays.filter(
    (ov) =>
      ov.box.page === currentPage &&
      ov.box.x != null &&
      ov.box.y != null &&
      ov.box.w != null &&
      ov.box.h != null &&
      (ov.box.w ?? 0) > 0 &&
      (ov.box.h ?? 0) > 0,
  );

  return (
    <div className="flex flex-col rounded-xl border border-border bg-surface shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-bg px-3 py-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-border bg-surface text-text hover:bg-primary-soft focus:outline-none focus:ring-2 focus:ring-primary"
            aria-label="Zoom out"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="min-w-[48px] text-center text-xs font-medium text-muted">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-border bg-surface text-text hover:bg-primary-soft focus:outline-none focus:ring-2 focus:ring-primary"
            aria-label="Zoom in"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-text hover:bg-primary-soft focus:outline-none focus:ring-2 focus:ring-primary"
            aria-label="Reset zoom and pan"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>

        {pageCount > 1 && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => onPageChange(Math.max(1, currentPage - 1))}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-border bg-surface text-text disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-primary"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-xs font-medium text-muted">
              Page {currentPage} of {pageCount}
            </span>
            <button
              type="button"
              disabled={currentPage >= pageCount}
              onClick={() => onPageChange(Math.min(pageCount, currentPage + 1))}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-border bg-surface text-text disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-primary"
              aria-label="Next page"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      <div
        className="relative h-[520px] w-full overflow-hidden bg-bg select-none cursor-grab active:cursor-grabbing"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      >
        {loading && (
          <div className="flex h-full items-center justify-center text-sm text-muted">
            Loading original page...
          </div>
        )}
        {!loading && error && (
          <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted">
            {error}
          </div>
        )}
        {!loading && imageUrl && (
          <div
            className="flex h-full w-full items-center justify-center"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: 'center center',
            }}
          >
            <div className="relative inline-block max-h-full max-w-full">
              <img
                src={imageUrl}
                alt={`Original medical document page ${currentPage}`}
                draggable={false}
                className="block max-h-[500px] w-auto object-contain rounded"
              />
              {pageOverlays.map((ov) => {
                const isActive = ov.key === activeFieldKey;
                const borderColor = ov.flagged
                  ? 'border-warning bg-warning/20'
                  : isActive
                    ? 'border-primary bg-primary/15'
                    : 'border-primary/40 bg-transparent hover:bg-primary/10';
                return (
                  <button
                    key={ov.key}
                    type="button"
                    title={ov.label}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectOverlay?.(ov.key);
                    }}
                    style={{
                      left: `${(ov.box.x ?? 0) * 100}%`,
                      top: `${(ov.box.y ?? 0) * 100}%`,
                      width: `${(ov.box.w ?? 0) * 100}%`,
                      height: `${(ov.box.h ?? 0) * 100}%`,
                    }}
                    className={`absolute rounded-sm border-2 transition-colors ${borderColor} ${
                      isActive ? 'ring-2 ring-primary ring-offset-1' : ''
                    }`}
                    aria-label={`Highlight ${ov.label}`}
                  />
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
