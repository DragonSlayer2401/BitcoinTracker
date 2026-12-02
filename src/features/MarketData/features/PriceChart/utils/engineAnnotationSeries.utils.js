// Geometry comes from the engine. The renderer only clips it to the visible time
// window and maps its price or indicator coordinates into the matching grid.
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

export const getVisibleEngineAnnotations = (rows, range) => {
  const annotations = [];
  const price = [];
  const macd = [];
  for (const row of rows) {
    const points = clipGeometry(row.geometry, range);
    if (!points.length) continue;
    annotations.push({ ...row, geometry: { ...row.geometry, points } });
    const values = row.geometry.panel === 'macd' ? macd : price;
    if (row.geometry.panel === 'rsi') continue;
    for (const key of ordinateKeys(row.geometry)) {
      for (const point of points) values.push(point[key]);
    }
  }
  return { annotations, price, macd };
};

const getColor = (row) => {
  if (row.kind === 'invalidation-boundary' || row.evidence?.currentRole === 'resistance')
    return '#ff96a5';
  if (row.evidence?.currentRole === 'support') return '#6be4b3';
  if (row.basis === 'projected') return row.relevance === 'alternative' ? '#bba5ef' : '#83d5ff';
  if (row.geometry.type === 'time-marker') return '#ffd479';
  return row.family === 'momentum' ? '#d1b4ff' : '#f7ca85';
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

const drawAnnotation = (row, selected, labeled) => (params, api) => {
  const { type, points, panel } = row.geometry;
  const color = getColor(row);
  const provisional = row.state === 'provisional';
  const projected = row.basis === 'projected';
  const style = {
    stroke: color,
    fill: null,
    lineWidth: selected ? 3.5 : row.relevance === 'primary' ? 2.75 : 1.8,
    lineDash: projected
      ? row.relevance === 'alternative'
        ? [3, 4]
        : [7, 4]
      : provisional
        ? [2, 3]
        : null,
    lineJoin: 'round',
  };
  const grid = params.coordSys;
  const pixels = (key) => points.map((p) => api.coord([p.time, p[key]]));
  const children = [];
  let anchor;
  if (type === 'time-marker') {
    const x = api.coord([points[0].time, 0])[0];
    anchor = [x, grid.y + 8];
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
    anchor = upper.at(-1);
    if (points.length === 1 || points.every((p) => p.time === points[0].time)) {
      const [x, y] = anchor;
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
        style: { ...style, fill: color, fillOpacity: selected ? 0.23 : 0.13 },
      });
    }
  } else {
    const vertices = pixels(panel === 'price' || !panel ? 'price' : 'value');
    anchor = vertices.at(-1);
    if (vertices.length === 1) {
      children.push(
        getMarker(
          anchor,
          row,
          { ...style, fill: provisional || projected ? '#131d19' : color },
          selected ? 6 : 4.5,
        ),
      );
    } else {
      children.push(line(vertices, style));
    }
  }

  if (labeled && grid.width > 36 && grid.height > 16) {
    const alignRight = anchor[0] >= grid.x + grid.width / 2;
    const x = Math.max(
      grid.x + 4,
      Math.min(grid.x + grid.width - 4, anchor[0] + (alignRight ? -7 : 7)),
    );
    const y = Math.max(grid.y + 10, Math.min(grid.y + grid.height - 10, anchor[1] - 10));
    children.push({
      type: 'text',
      style: {
        text: row.label,
        x,
        y,
        align: alignRight ? 'right' : 'left',
        verticalAlign: 'middle',
        width: Math.min(172, (alignRight ? x - grid.x : grid.x + grid.width - x) - 6),
        overflow: 'truncate',
        fill: color,
        backgroundColor: '#142019',
        padding: [2, 3],
        borderRadius: 2,
        font: 'bold 11px sans-serif',
      },
    });
  }
  return { type: 'group', children };
};

const labelPriority = (row, selectedId) => {
  if (row.id === selectedId) return 5;
  if (row.kind === 'round-opening' || row.kind === 'exit-recommendation') return 4;
  if (row.relevance === 'primary') return 3;
  if (row.relevance === 'supporting' || row.kind === 'price-zone') return 2;
  return 1;
};

export const getEngineAnnotationSeries = (rows, panes, selectedId, isDrawing) => {
  // One persistent caption per pane keeps the price readable on narrow displays.
  // Selecting any other mark moves that pane's caption to the selected evidence.
  const labels = new Map();
  for (const row of rows) {
    const pane = row.geometry.panel ?? 'price';
    const previous = labels.get(pane);
    if (!previous || labelPriority(row, selectedId) > labelPriority(previous, selectedId))
      labels.set(pane, row);
  }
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
      renderItem: drawAnnotation(row, selected, labels.get(pane) === row),
      clip: true,
      silent: isDrawing,
      cursor: 'pointer',
      z: selected ? 8 : labels.get(pane) === row ? 7 : row.geometry.type === 'band' ? 2 : 5,
      tooltip: { show: false, trigger: 'none' },
      emphasis: { disabled: true },
    };
  });
};
