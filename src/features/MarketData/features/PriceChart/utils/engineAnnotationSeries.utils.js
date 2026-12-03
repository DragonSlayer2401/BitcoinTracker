import { getFocusedChartOverlays } from './chartOverlaySelection.utils';

// Geometry comes from the engine. Clip it to the visible time window before
// choosing representative markings and scaling the matching price or indicator grid.
export const getDrawableEngineAnnotations = (rows, source, panes) => {
  const coinbase = source === 'coinbase';
  return (Array.isArray(rows) ? rows : []).filter(
    ({ series, geometry }) =>
      series?.sourceId === (coinbase ? 'coinbase-btc-usd' : 'cf-brti') &&
      series.construction === (coinbase ? 'native-minutes' : 'index-seconds') &&
      series.instrument === (coinbase ? 'BTC-USD' : 'BRTI') &&
      series.currency === 'USD' &&
      series.recordingId == null &&
      series.connectionId == null &&
      panes.includes(geometry?.panel ?? 'price') &&
      geometry?.points?.length > 0,
  );
};

export const getEngineAxisEnd = (rows, endTime) => {
  let end = endTime;
  for (const row of rows) {
    if (row.basis === 'projected' || row.family === 'round') {
      for (const point of row.geometry.points) end = Math.max(end, point.time);
    }
  }
  return end;
};

const ordinateKeys = ({ type, panel }) => {
  if (type === 'time-marker') return [];
  if (type === 'band') return ['lower', 'upper'];
  return [panel === 'price' || !panel ? 'price' : 'value'];
};

// These are straight engine segments. Clipping both the line and its axis
// contribution avoids squeezing today's prices around an off-screen extreme.
const clipGeometry = (geometry, { startTime, endTime }) => {
  const keys = ordinateKeys(geometry);
  const points = [];
  let previous;
  for (const point of geometry.points) {
    if (previous && point.time !== previous.time) {
      const boundaries = point.time > previous.time ? [startTime, endTime] : [endTime, startTime];
      for (const time of boundaries) {
        const fraction = (time - previous.time) / (point.time - previous.time);
        if (fraction <= 0 || fraction >= 1) continue;
        const edge = { time };
        for (const key of keys) edge[key] = previous[key] + fraction * (point[key] - previous[key]);
        points.push(edge);
      }
    }
    if (point.time >= startTime && point.time <= endTime) points.push(point);
    previous = point;
  }
  return points;
};

export const getVisibleEngineAnnotations = (rows, range, detail, selectedId) => {
  const available = [];
  for (const row of rows) {
    const points = clipGeometry(row.geometry, range);
    if (points.length) available.push({ ...row, geometry: { ...row.geometry, points } });
  }
  const annotations =
    detail === 'focused' ? getFocusedChartOverlays(available, selectedId) : available;
  const price = [];
  const macd = [];
  for (const row of annotations) {
    const values = row.geometry.panel === 'macd' ? macd : price;
    if (row.geometry.panel === 'rsi') continue;
    for (const key of ordinateKeys(row.geometry)) {
      for (const point of row.geometry.points) values.push(point[key]);
    }
  }
  return { annotations, availableIds: new Set(available.map((row) => row.id)), price, macd };
};

export const getChartMarkingColor = (row) => {
  const role = row.evidence?.currentRole ?? row.evidence?.originalRole;
  if (row.kind === 'invalidation-boundary' || role === 'resistance') return '#ff96a5';
  if (role === 'support') return '#6be4b3';
  if (row.basis === 'projected') return row.relevance === 'alternative' ? '#bba5ef' : '#83d5ff';
  if (row.geometry.type === 'time-marker') return '#ffd479';
  if (['divergence-line', 'momentum-marker', 'volume-confirmation'].includes(row.kind))
    return '#d1b4ff';
  return '#f7ca85';
};

const getMarker = ([x, y], row, style, size) => {
  if (row.kind === 'swing-marker') {
    const sign = row.evidence?.kind === 'high' ? -1 : 1;
    return {
      type: 'polygon',
      shape: {
        points: [
          [x, y],
          [x - size, y + sign * size * 1.8],
          [x + size, y + sign * size * 1.8],
        ],
      },
      style,
    };
  }
  return { type: 'circle', shape: { cx: x, cy: y, r: size }, style };
};

const line = (points, style) => ({ type: 'polyline', shape: { points }, style });

const drawAnnotation = (row, selected) => (params, api) => {
  const { type, points, panel } = row.geometry;
  const color = getChartMarkingColor(row);
  const provisional = row.state === 'provisional';
  const projected = row.basis === 'projected';
  const style = {
    stroke: color,
    fill: null,
    lineWidth: selected ? 2.25 : row.relevance === 'primary' ? 1.75 : 1.2,
    lineDash: projected
      ? row.relevance === 'alternative'
        ? [3, 4]
        : [7, 4]
      : provisional
        ? [2, 3]
        : null,
    lineJoin: 'round',
    strokeOpacity: selected || projected ? 1 : 0.85,
  };
  const grid = params.coordSys;
  const pixels = (key) => points.map((p) => api.coord([p.time, p[key]]));
  const children = [];
  if (type === 'time-marker') {
    const x = api.coord([points[0].time, 0])[0];
    children.push(
      line(
        [
          [x, grid.y],
          [x, grid.y + grid.height],
        ],
        { ...style, lineDash: [2, 3] },
      ),
    );
  } else if (type === 'band') {
    const upper = pixels('upper');
    const lower = pixels('lower');
    if (points.length === 1 || points.every((p) => p.time === points[0].time)) {
      const [x, y] = upper.at(-1);
      const bottom = lower.at(-1)[1];
      children.push(
        line(
          [
            [x, y],
            [x, bottom],
          ],
          style,
        ),
        line(
          [
            [x - 4, y],
            [x + 4, y],
          ],
          style,
        ),
        line(
          [
            [x - 4, bottom],
            [x + 4, bottom],
          ],
          style,
        ),
      );
    } else {
      children.push({
        type: 'polygon',
        shape: { points: [...upper, ...lower.reverse()] },
        style: { ...style, fill: color, fillOpacity: selected ? 0.12 : 0.055 },
      });
    }
  } else {
    const vertices = pixels(panel === 'price' || !panel ? 'price' : 'value');
    if (vertices.length === 1) {
      children.push(
        getMarker(
          vertices[0],
          row,
          { ...style, fill: provisional || projected ? '#131d19' : color },
          selected ? 4.5 : 3.25,
        ),
      );
    } else {
      children.push(line(vertices, style));
    }
  }

  // All markings share one series layer so any visible shape wins over nearby
  // invisible touch padding, even when a narrow band and a line nearly touch.
  const visibleOrder = (type === 'band' ? 0 : 2) + Number(selected);
  const hitAreas = children.map(({ type, shape, style }) => ({
    type,
    shape,
    z2: -1,
    invisible: true,
    style: { fill: style.fill, stroke: color, lineWidth: 24 },
  }));
  return {
    type: 'group',
    children: [...children.map((shape) => ({ ...shape, z2: visibleOrder })), ...hitAreas],
  };
};

export const getEngineAnnotationSeries = (rows, panes, selectedId, isDrawing) => {
  return rows.map((row) => {
    const pane = row.geometry.panel ?? 'price';
    const axis = panes.indexOf(pane);
    const selected = row.id === selectedId;
    return {
      id: 'engine:' + row.id,
      name: row.label,
      type: 'custom',
      coordinateSystem: 'cartesian2d',
      xAxisIndex: axis,
      yAxisIndex: axis,
      dimensions: ['time'],
      encode: { x: 'time', y: [], tooltip: [] },
      data: [{ value: [row.geometry.points[0].time], annotationId: row.id }],
      renderItem: drawAnnotation(row, selected),
      clip: true,
      silent: isDrawing,
      cursor: 'pointer',
      z: 5,
      tooltip: { show: false, trigger: 'none' },
      emphasis: { disabled: true },
    };
  });
};
