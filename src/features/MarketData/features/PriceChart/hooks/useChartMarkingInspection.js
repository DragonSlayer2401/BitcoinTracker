import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const getEventMarking = (event, chart) => {
  if (!event?.seriesId?.startsWith('engine:')) return null;
  const id = event.data?.annotationId ?? event.seriesId.slice('engine:'.length);
  const x = event.event?.offsetX / chart?.getWidth?.();
  const y = event.event?.offsetY / chart?.getHeight?.();
  const anchor = Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  return { id, anchor };
};

export default function useChartMarkingInspection(isDrawing) {
  const [hovered, setHovered] = useState(null);
  const [pinned, setPinned] = useState(null);
  const previewRef = useRef(null);
  const leaveTimer = useRef(null);
  const keepPreview = useCallback(() => clearTimeout(leaveTimer.current), []);
  const leavePreview = useCallback(() => {
    keepPreview();
    // Bridge the small gap between the SVG stroke and its hover card.
    leaveTimer.current = setTimeout(() => {
      if (!previewRef.current?.matches(':hover')) setHovered(null);
    }, 180);
  }, [keepPreview]);
  useEffect(() => keepPreview, [keepPreview]);

  const selectMarking = useCallback((id, anchor = null) => {
    clearTimeout(leaveTimer.current);
    setHovered(null);
    setPinned(id ? { id, anchor } : null);
  }, []);
  const markingEvents = useMemo(
    () => ({
      mouseover: (event, chart) => {
        if (isDrawing) return;
        const marking = getEventMarking(event, chart);
        if (marking) {
          keepPreview();
          setHovered(marking);
        }
      },
      mouseout: (event) => {
        if (event.seriesId?.startsWith('engine:')) leavePreview();
      },
      globalout: leavePreview,
      click: (event, chart) => {
        if (isDrawing) return;
        const marking = getEventMarking(event, chart);
        if (marking) selectMarking(marking.id, marking.anchor);
      },
    }),
    [isDrawing, keepPreview, leavePreview, selectMarking],
  );
  return {
    selectedId: pinned?.id ?? null,
    preview: isDrawing ? null : (pinned ?? hovered),
    previewRef,
    selectMarking,
    markingEvents,
    keepPreview,
    leavePreview,
  };
}
