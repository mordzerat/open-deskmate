/**
 * Runtime screenshot annotation core for Build Mode (migration Phase 4).
 *
 * Extracted verbatim from pages/Build.tsx: annotation/selection/editor types,
 * geometry, hit-testing, resize/offset/duplicate helpers and the canvas
 * renderer. Pure module (no React, no IPC) so it can be unit-tested directly
 * and reused by the extracted screenshot editor UI.
 */

export type RuntimeScreenshotSelection = {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
};

export type RuntimeScreenshotLineStyle = 'solid' | 'dashed' | 'dotted';
export type RuntimeScreenshotTool = 'select' | 'draw' | 'rectangle' | 'ellipse' | 'triangle' | 'line' | 'arrow' | 'text';
export type RuntimeScreenshotResizeHandle = 'nw' | 'ne' | 'sw' | 'se' | 'start' | 'end';
export const RUNTIME_SCREENSHOT_STROKE_WIDTH_PRESETS = [
  { label: 'Thin', value: 1 },
  { label: 'Regular', value: 2 },
  { label: 'Thick', value: 4 },
  { label: 'Heavy', value: 8 },
];
export const RUNTIME_SCREENSHOT_COLOR_SWATCHES = [
  '#000000',
  '#ffffff',
  '#64748b',
  '#ef4444',
  '#f97316',
  '#f59e0b',
  '#22c55e',
  '#14b8a6',
  '#3b82f6',
  '#6366f1',
  '#a855f7',
  '#ec4899',
];

export type RuntimeScreenshotAnnotation =
  | {
      id: string;
      type: 'freehand';
      outlineColor: string;
      strokeWidth: number;
      strokeStyle: RuntimeScreenshotLineStyle;
      points: Array<{ x: number; y: number }>;
    }
  | {
      id: string;
      type: 'shape';
      shape: 'rectangle' | 'ellipse' | 'triangle';
      outlineColor: string;
      fillColor: string;
      fillOpacity: number;
      strokeWidth: number;
      strokeStyle: RuntimeScreenshotLineStyle;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }
  | {
      id: string;
      type: 'connector';
      connector: 'line' | 'arrow';
      outlineColor: string;
      strokeWidth: number;
      strokeStyle: RuntimeScreenshotLineStyle;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }
  | { id: string; type: 'text'; color: string; text: string; x: number; y: number; fontSize: number; width: number; height: number };

export type RuntimeScreenshotEditorState = {
  baseDataUrl: string;
  annotations: RuntimeScreenshotAnnotation[];
  tool: RuntimeScreenshotTool;
  selectedAnnotationId: string | null;
  outlineColor: string;
  outlineEnabled: boolean;
  fillColor: string;
  fillOpacity: number;
  strokeWidth: number;
  strokeStyle: RuntimeScreenshotLineStyle;
  text: string;
  width: number;
  height: number;
  notice: string | null;
  busy: boolean;
};

export type RuntimeScreenshotEditorHistorySnapshot = Pick<
  RuntimeScreenshotEditorState,
  | 'annotations'
  | 'tool'
  | 'selectedAnnotationId'
  | 'outlineColor'
  | 'outlineEnabled'
  | 'fillColor'
  | 'fillOpacity'
  | 'strokeWidth'
  | 'strokeStyle'
  | 'text'
>;

export const RUNTIME_SCREENSHOT_HISTORY_LIMIT = 60;
export const RUNTIME_SCREENSHOT_ZOOM_LEVELS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
export const RUNTIME_SCREENSHOT_TEXT_BOX_MIN_WIDTH = 96;
export const RUNTIME_SCREENSHOT_TEXT_BOX_MIN_HEIGHT = 34;
export const RUNTIME_SCREENSHOT_TEXT_BOX_PADDING_X = 6;
export const RUNTIME_SCREENSHOT_TEXT_BOX_PADDING_TOP = 6;

export function cloneRuntimeScreenshotAnnotation(annotation: RuntimeScreenshotAnnotation): RuntimeScreenshotAnnotation {
  if (annotation.type === 'freehand') {
    return { ...annotation, points: annotation.points.map((point) => ({ ...point })) };
  }
  return { ...annotation };
}

export function runtimeScreenshotTextBoxHeight(annotation: Extract<RuntimeScreenshotAnnotation, { type: 'text' }>): number {
  return Math.max(RUNTIME_SCREENSHOT_TEXT_BOX_MIN_HEIGHT, annotation.height || RUNTIME_SCREENSHOT_TEXT_BOX_MIN_HEIGHT);
}

export function runtimeScreenshotTextBoxWidth(annotation: Extract<RuntimeScreenshotAnnotation, { type: 'text' }>): number {
  return Math.max(RUNTIME_SCREENSHOT_TEXT_BOX_MIN_WIDTH, annotation.width || RUNTIME_SCREENSHOT_TEXT_BOX_MIN_WIDTH);
}

export function runtimeScreenshotWrapTextLines(
  context: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/(\s+)/).filter((word) => word.length > 0);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let currentLine = '';
    for (const word of words) {
      const candidate = currentLine ? `${currentLine}${word}` : word.trimStart();
      if (currentLine && context.measureText(candidate).width > maxWidth) {
        lines.push(currentLine.trimEnd());
        currentLine = word.trimStart();
      } else {
        currentLine = candidate;
      }
    }
    lines.push(currentLine.trimEnd());
  }
  return lines;
}

export function runtimeScreenshotEditorHistorySnapshot(editor: RuntimeScreenshotEditorState): RuntimeScreenshotEditorHistorySnapshot {
  return {
    annotations: editor.annotations.map(cloneRuntimeScreenshotAnnotation),
    tool: editor.tool,
    selectedAnnotationId: editor.selectedAnnotationId,
    outlineColor: editor.outlineColor,
    outlineEnabled: editor.outlineEnabled,
    fillColor: editor.fillColor,
    fillOpacity: editor.fillOpacity,
    strokeWidth: editor.strokeWidth,
    strokeStyle: editor.strokeStyle,
    text: editor.text,
  };
}

export function runtimeScreenshotEditorFromHistorySnapshot(
  editor: RuntimeScreenshotEditorState,
  snapshot: RuntimeScreenshotEditorHistorySnapshot
): RuntimeScreenshotEditorState {
  return {
    ...editor,
    ...snapshot,
    annotations: snapshot.annotations.map(cloneRuntimeScreenshotAnnotation),
    notice: null,
  };
}

export function runtimeScreenshotHistorySnapshotKey(snapshot: RuntimeScreenshotEditorHistorySnapshot): string {
  return JSON.stringify(snapshot);
}

export function runtimeScreenshotDashPattern(style: RuntimeScreenshotLineStyle, width: number): number[] {
  if (style === 'dashed') return [Math.max(4, width * 4), Math.max(3, width * 2.5)];
  if (style === 'dotted') return [Math.max(1, width), Math.max(3, width * 2.5)];
  return [];
}

export function applyRuntimeScreenshotStrokeStyle(
  context: CanvasRenderingContext2D,
  style: RuntimeScreenshotLineStyle,
  width: number
) {
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.setLineDash(runtimeScreenshotDashPattern(style, width));
}

export function runtimeScreenshotTrianglePath(
  context: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number
) {
  const left = Math.min(x1, x2);
  const right = Math.max(x1, x2);
  const top = Math.min(y1, y2);
  const bottom = Math.max(y1, y2);
  context.moveTo((left + right) / 2, top);
  context.lineTo(right, bottom);
  context.lineTo(left, bottom);
  context.closePath();
}

export function drawRuntimeScreenshotArrowHead(
  context: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width: number
) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const size = Math.max(8, width * 4);
  context.save();
  context.setLineDash([]);
  context.fillStyle = color;
  context.beginPath();
  context.moveTo(x2, y2);
  context.lineTo(x2 - size * Math.cos(angle - Math.PI / 6), y2 - size * Math.sin(angle - Math.PI / 6));
  context.lineTo(x2 - size * Math.cos(angle + Math.PI / 6), y2 - size * Math.sin(angle + Math.PI / 6));
  context.closePath();
  context.fill();
  context.restore();
}

export function runtimeScreenshotAnnotationBounds(annotation: RuntimeScreenshotAnnotation): {
  left: number;
  top: number;
  right: number;
  bottom: number;
} {
  if (annotation.type === 'freehand') {
    const pad = Math.max(8, annotation.strokeWidth + 4);
    const xs = annotation.points.map((point) => point.x);
    const ys = annotation.points.map((point) => point.y);
    return {
      left: Math.min(...xs) - pad,
      top: Math.min(...ys) - pad,
      right: Math.max(...xs) + pad,
      bottom: Math.max(...ys) + pad,
    };
  }
  if (annotation.type === 'text') {
    const width = runtimeScreenshotTextBoxWidth(annotation);
    const height = runtimeScreenshotTextBoxHeight(annotation);
    return {
      left: annotation.x - RUNTIME_SCREENSHOT_TEXT_BOX_PADDING_X,
      top: annotation.y - annotation.fontSize - RUNTIME_SCREENSHOT_TEXT_BOX_PADDING_TOP,
      right: annotation.x - RUNTIME_SCREENSHOT_TEXT_BOX_PADDING_X + width,
      bottom: annotation.y - annotation.fontSize - RUNTIME_SCREENSHOT_TEXT_BOX_PADDING_TOP + height,
    };
  }
  return {
    left: Math.min(annotation.x1, annotation.x2) - Math.max(6, annotation.strokeWidth + 3),
    top: Math.min(annotation.y1, annotation.y2) - Math.max(6, annotation.strokeWidth + 3),
    right: Math.max(annotation.x1, annotation.x2) + Math.max(6, annotation.strokeWidth + 3),
    bottom: Math.max(annotation.y1, annotation.y2) + Math.max(6, annotation.strokeWidth + 3),
  };
}

export function runtimeScreenshotPointToSegmentDistance(
  x: number,
  y: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return Math.hypot(x - x1, y - y1);
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

export function runtimeScreenshotPointDistance(
  first: { x: number; y: number },
  second: { x: number; y: number }
): number {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

export function appendRuntimeScreenshotFreehandPoints(
  existingPoints: Array<{ x: number; y: number }>,
  nextPoints: Array<{ x: number; y: number }>
): Array<{ x: number; y: number }> {
  if (nextPoints.length === 0) return existingPoints;
  const points = [...existingPoints];
  for (const point of nextPoints) {
    const previous = points[points.length - 1];
    if (!previous) {
      points.push(point);
      continue;
    }
    const distance = runtimeScreenshotPointDistance(previous, point);
    if (distance < 1.25) continue;
    const steps = distance > 8 ? Math.max(1, Math.ceil(distance / 5)) : 1;
    for (let index = 1; index <= steps; index += 1) {
      points.push({
        x: previous.x + ((point.x - previous.x) * index) / steps,
        y: previous.y + ((point.y - previous.y) * index) / steps,
      });
    }
  }
  return points;
}

export function runtimeScreenshotAnnotationContainsPoint(
  annotation: RuntimeScreenshotAnnotation,
  point: { x: number; y: number }
): boolean {
  const bounds = runtimeScreenshotAnnotationBounds(annotation);
  if (point.x < bounds.left || point.x > bounds.right || point.y < bounds.top || point.y > bounds.bottom) return false;
  if (annotation.type === 'connector') {
    return runtimeScreenshotPointToSegmentDistance(point.x, point.y, annotation.x1, annotation.y1, annotation.x2, annotation.y2) <= Math.max(10, annotation.strokeWidth + 6);
  }
  if (annotation.type === 'freehand') {
    for (let index = 1; index < annotation.points.length; index += 1) {
      const previous = annotation.points[index - 1];
      const current = annotation.points[index];
      if (runtimeScreenshotPointToSegmentDistance(point.x, point.y, previous.x, previous.y, current.x, current.y) <= Math.max(10, annotation.strokeWidth + 6)) {
        return true;
      }
    }
    return annotation.points.length <= 1;
  }
  return true;
}

export function runtimeScreenshotResizeHandlePoints(annotation: RuntimeScreenshotAnnotation): Array<[RuntimeScreenshotResizeHandle, number, number]> {
  if (annotation.type === 'connector') {
    return [
      ['start', annotation.x1, annotation.y1],
      ['end', annotation.x2, annotation.y2],
    ];
  }
  if (annotation.type !== 'shape') return [];

  const left = Math.min(annotation.x1, annotation.x2);
  const right = Math.max(annotation.x1, annotation.x2);
  const top = Math.min(annotation.y1, annotation.y2);
  const bottom = Math.max(annotation.y1, annotation.y2);
  return [
    ['nw', left, top],
    ['ne', right, top],
    ['sw', left, bottom],
    ['se', right, bottom],
  ];
}

export function runtimeScreenshotResizeHandleAtPoint(
  annotation: RuntimeScreenshotAnnotation,
  point: { x: number; y: number },
  tolerance: number
): RuntimeScreenshotResizeHandle | null {
  if (annotation.type === 'freehand' || annotation.type === 'text') return null;
  for (const [handle, x, y] of runtimeScreenshotResizeHandlePoints(annotation)) {
    const isConnectorHandle = handle === 'start' || handle === 'end';
    const hit = isConnectorHandle
      ? Math.hypot(point.x - x, point.y - y) <= tolerance
      : Math.abs(point.x - x) <= tolerance && Math.abs(point.y - y) <= tolerance;
    if (hit) {
      return handle;
    }
  }
  return null;
}

export function resizeRuntimeScreenshotAnnotation(
  annotation: RuntimeScreenshotAnnotation,
  handle: RuntimeScreenshotResizeHandle,
  point: { x: number; y: number }
): RuntimeScreenshotAnnotation {
  if (annotation.type === 'connector') {
    if (handle === 'start') return { ...annotation, x1: point.x, y1: point.y };
    if (handle === 'end') return { ...annotation, x2: point.x, y2: point.y };
    return annotation;
  }
  if (annotation.type !== 'shape') return annotation;

  const x1IsLeft = annotation.x1 <= annotation.x2;
  const y1IsTop = annotation.y1 <= annotation.y2;
  const patch: Partial<Extract<RuntimeScreenshotAnnotation, { type: 'shape' }>> = {};
  if (handle === 'nw' || handle === 'sw') {
    if (x1IsLeft) patch.x1 = point.x;
    else patch.x2 = point.x;
  }
  if (handle === 'ne' || handle === 'se') {
    if (x1IsLeft) patch.x2 = point.x;
    else patch.x1 = point.x;
  }
  if (handle === 'nw' || handle === 'ne') {
    if (y1IsTop) patch.y1 = point.y;
    else patch.y2 = point.y;
  }
  if (handle === 'sw' || handle === 'se') {
    if (y1IsTop) patch.y2 = point.y;
    else patch.y1 = point.y;
  }
  return { ...annotation, ...patch };
}

export function offsetRuntimeScreenshotAnnotation(
  annotation: RuntimeScreenshotAnnotation,
  dx: number,
  dy: number
): RuntimeScreenshotAnnotation {
  if (annotation.type === 'freehand') {
    return { ...annotation, points: annotation.points.map((point) => ({ x: point.x + dx, y: point.y + dy })) };
  }
  if (annotation.type === 'text') {
    return { ...annotation, x: annotation.x + dx, y: annotation.y + dy };
  }
  return { ...annotation, x1: annotation.x1 + dx, y1: annotation.y1 + dy, x2: annotation.x2 + dx, y2: annotation.y2 + dy };
}

export function duplicateRuntimeScreenshotAnnotation(annotation: RuntimeScreenshotAnnotation, offset: number): RuntimeScreenshotAnnotation {
  return {
    ...offsetRuntimeScreenshotAnnotation(cloneRuntimeScreenshotAnnotation(annotation), offset, offset),
    id: `copy_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  } as RuntimeScreenshotAnnotation;
}

export function runtimeScreenshotControlPatchForAnnotation(annotation: RuntimeScreenshotAnnotation): Partial<RuntimeScreenshotEditorState> {
  if (annotation.type === 'text') {
    return {
      fillColor: annotation.color,
      strokeWidth: Math.max(1, Math.round(annotation.fontSize / 5)),
      text: annotation.text,
    };
  }
  if (annotation.type === 'shape') {
    return {
      outlineColor: annotation.outlineColor,
      outlineEnabled: annotation.outlineColor !== 'transparent' && annotation.strokeWidth > 0,
      fillColor: annotation.fillColor,
      fillOpacity: annotation.fillOpacity,
      strokeWidth: annotation.strokeWidth,
      strokeStyle: annotation.strokeStyle,
    };
  }
  return {
    outlineColor: annotation.outlineColor,
    outlineEnabled: annotation.outlineColor !== 'transparent' && annotation.strokeWidth > 0,
    strokeWidth: annotation.strokeWidth,
    strokeStyle: annotation.strokeStyle,
  };
}

export function drawRuntimeScreenshotAnnotations(
  context: CanvasRenderingContext2D,
  editor: RuntimeScreenshotEditorState,
  showSelection = true,
  hiddenAnnotationId: string | null = null
) {
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const annotation of editor.annotations) {
    if (annotation.id === hiddenAnnotationId) continue;
    if (annotation.type === 'freehand') {
      if (annotation.points.length === 0) continue;
      if (annotation.outlineColor === 'transparent' || annotation.strokeWidth <= 0) continue;
      context.beginPath();
      context.strokeStyle = annotation.outlineColor;
      context.lineWidth = annotation.strokeWidth;
      applyRuntimeScreenshotStrokeStyle(context, annotation.strokeStyle, annotation.strokeWidth);
      context.moveTo(annotation.points[0].x, annotation.points[0].y);
      for (let pointIndex = 1; pointIndex < annotation.points.length; pointIndex += 1) {
        const point = annotation.points[pointIndex];
        context.lineTo(point.x, point.y);
      }
      context.stroke();
    } else if (annotation.type === 'shape') {
      const left = Math.min(annotation.x1, annotation.x2);
      const top = Math.min(annotation.y1, annotation.y2);
      const width = Math.abs(annotation.x2 - annotation.x1);
      const height = Math.abs(annotation.y2 - annotation.y1);
      context.beginPath();
      if (annotation.shape === 'rectangle') {
        context.rect(left, top, width, height);
      } else if (annotation.shape === 'ellipse') {
        context.ellipse(left + width / 2, top + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
      } else {
        runtimeScreenshotTrianglePath(context, annotation.x1, annotation.y1, annotation.x2, annotation.y2);
      }
      if (annotation.fillColor !== 'transparent' && annotation.fillOpacity > 0) {
        context.save();
        context.globalAlpha = annotation.fillOpacity;
        context.fillStyle = annotation.fillColor;
        context.fill();
        context.restore();
      }
      if (annotation.outlineColor !== 'transparent' && annotation.strokeWidth > 0) {
        context.strokeStyle = annotation.outlineColor;
        context.lineWidth = annotation.strokeWidth;
        applyRuntimeScreenshotStrokeStyle(context, annotation.strokeStyle, annotation.strokeWidth);
        context.stroke();
      }
    } else if (annotation.type === 'connector') {
      if (annotation.outlineColor === 'transparent' || annotation.strokeWidth <= 0) continue;
      context.beginPath();
      context.strokeStyle = annotation.outlineColor;
      context.lineWidth = annotation.strokeWidth;
      applyRuntimeScreenshotStrokeStyle(context, annotation.strokeStyle, annotation.strokeWidth);
      context.moveTo(annotation.x1, annotation.y1);
      context.lineTo(annotation.x2, annotation.y2);
      context.stroke();
      if (annotation.connector === 'arrow') {
        drawRuntimeScreenshotArrowHead(context, annotation.x1, annotation.y1, annotation.x2, annotation.y2, annotation.outlineColor, annotation.strokeWidth);
      }
    } else {
      context.setLineDash([]);
      context.font = `${annotation.fontSize}px Arial, sans-serif`;
      context.fillStyle = annotation.color;
      const lineHeight = annotation.fontSize * 1.2;
      const bounds = runtimeScreenshotAnnotationBounds(annotation);
      const maxTextWidth = Math.max(12, runtimeScreenshotTextBoxWidth(annotation) - RUNTIME_SCREENSHOT_TEXT_BOX_PADDING_X * 2);
      context.save();
      context.beginPath();
      context.rect(bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
      context.clip();
      for (const [lineIndex, line] of runtimeScreenshotWrapTextLines(context, annotation.text, maxTextWidth).entries()) {
        const y = annotation.y + lineIndex * lineHeight;
        context.fillText(line, annotation.x, y);
      }
      context.restore();
    }
  }
  if (showSelection && editor.selectedAnnotationId) {
    const selectedAnnotation = editor.annotations.find((annotation) => annotation.id === editor.selectedAnnotationId);
    if (selectedAnnotation && selectedAnnotation.id !== hiddenAnnotationId) {
      const bounds = runtimeScreenshotAnnotationBounds(selectedAnnotation);
      context.save();
      context.setLineDash([6, 4]);
      context.lineWidth = 1.5;
      context.strokeStyle = '#14b8a6';
      context.strokeRect(bounds.left, bounds.top, Math.max(1, bounds.right - bounds.left), Math.max(1, bounds.bottom - bounds.top));
      context.setLineDash([]);
      context.fillStyle = '#14b8a6';
      const resizeHandlePoints = runtimeScreenshotResizeHandlePoints(selectedAnnotation);
      const handlePoints = resizeHandlePoints.length > 0 ? resizeHandlePoints.map(([, x, y]) => [x, y] as const) : [
        [bounds.left, bounds.top],
        [bounds.right, bounds.top],
        [bounds.left, bounds.bottom],
        [bounds.right, bounds.bottom],
      ] as const;
      for (const [x, y] of handlePoints) {
        context.fillRect(x - 3, y - 3, 6, 6);
      }
      context.restore();
    }
  }
}
