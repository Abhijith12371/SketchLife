// Fabric.js drawing surface: tools, history, zoom, export and conversion of
// everything on the page into geometric primitives for the analyzers.

import {
  Canvas, Circle, FabricImage, FabricObject, IText, Line, Path, PencilBrush, Point, Rect, Triangle, util,
  type TPointerEventInfo,
} from 'fabric';
import { dist, type P } from './geometry';
import { recognizeStroke, SKETCH_HEIGHT, SKETCH_WIDTH, type Primitive } from './primitives';

export type Tool = 'select' | 'pencil' | 'eraser' | 'line' | 'arrow' | 'circle' | 'rect' | 'triangle' | 'text';

const CUSTOM_PROPS = ['s2l', 's2lOrigin'];
const PAPER = '#f7f5ef';

type Tagged = FabricObject & { s2l?: Primitive; s2lOrigin?: P };

/** Canvas that draws a dot grid under the drawing (not included in exports). */
class PaperCanvas extends Canvas {
  showGrid = true;
  _renderBackground(ctx: CanvasRenderingContext2D) {
    super._renderBackground(ctx);
    if (!this.showGrid) return;
    const v = this.viewportTransform;
    ctx.save();
    ctx.transform(v[0], v[1], v[2], v[3], v[4], v[5]);
    ctx.fillStyle = 'rgba(30, 41, 59, 0.16)';
    for (let x = 20; x < SKETCH_WIDTH; x += 20) for (let y = 20; y < SKETCH_HEIGHT; y += 20) ctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
    ctx.restore();
  }
}

/** Points along a stroke with a little hand-drawn wobble, deterministic per seed. */
function wobbly(points: P[], seed: number, closed = false, amp = 1.1): P[] {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * amp;
  const src = closed ? [...points, points[0]] : points;
  const out: P[] = [];
  for (let i = 1; i < src.length; i++) {
    const a = src[i - 1], b = src[i];
    const n = Math.max(1, Math.round(dist(a, b) / 7));
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n + rnd(), y: a.y + ((b.y - a.y) * k) / n + rnd() });
  }
  out.push({ ...src[src.length - 1] });
  return out;
}

function toPathData(points: P[]): string {
  if (!points.length) return '';
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const mx = (points[i].x + points[i + 1].x) / 2, my = (points[i].y + points[i + 1].y) / 2;
    d += ` Q ${points[i].x.toFixed(1)} ${points[i].y.toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

function arrowHead(a: P, b: P, size = 14): P[] {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  return [
    { x: b.x - size * Math.cos(ang - 0.42), y: b.y - size * Math.sin(ang - 0.42) },
    { x: b.x, y: b.y },
    { x: b.x - size * Math.cos(ang + 0.42), y: b.y - size * Math.sin(ang + 0.42) },
  ];
}

export interface ControllerEvents {
  onChange?: () => void;
  onHistory?: (canUndo: boolean, canRedo: boolean) => void;
  onZoom?: (zoom: number) => void;
}

export class SketchController {
  canvas: PaperCanvas;
  tool: Tool = 'pencil';
  color = '#1f2937';
  width = 3;
  zoom = 1;
  private fit = 1;
  private history: string[] = [];
  private future: string[] = [];
  private restoring = false;
  private draft: FabricObject | null = null;
  private start: P | null = null;
  private erasing = false;
  private wasEditing = false;
  private resizeObserver: ResizeObserver;
  private seed = 1;

  constructor(el: HTMLCanvasElement, private host: HTMLElement, private events: ControllerEvents = {}) {
    this.canvas = new PaperCanvas(el, { backgroundColor: PAPER, preserveObjectStacking: true, selection: false, enableRetinaScaling: true });
    this.canvas.freeDrawingBrush = new PencilBrush(this.canvas);
    this.bind();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
    this.setTool('pencil');
    this.snapshot();
  }

  dispose() {
    this.resizeObserver.disconnect();
    void this.canvas.dispose();
  }

  /* ----------------------------------------------------------- viewport */

  resize() {
    const r = this.host.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    this.fit = Math.min(r.width / SKETCH_WIDTH, r.height / SKETCH_HEIGHT);
    this.canvas.setDimensions({ width: Math.floor(SKETCH_WIDTH * this.fit), height: Math.floor(SKETCH_HEIGHT * this.fit) });
    this.applyZoom(this.zoom);
  }

  applyZoom(z: number, focus?: P) {
    const old = this.zoom;
    this.zoom = Math.min(4, Math.max(0.5, z));
    const k = this.fit * this.zoom;
    const vpt = this.canvas.viewportTransform.slice() as typeof this.canvas.viewportTransform;
    if (focus && old !== this.zoom) {
      // keep the scene point under the cursor fixed
      const sx = (focus.x - vpt[4]) / vpt[0], sy = (focus.y - vpt[5]) / vpt[3];
      vpt[4] = focus.x - sx * k;
      vpt[5] = focus.y - sy * k;
    } else if (this.zoom <= 1) {
      vpt[4] = (this.canvas.getWidth() - SKETCH_WIDTH * k) / 2;
      vpt[5] = (this.canvas.getHeight() - SKETCH_HEIGHT * k) / 2;
    }
    vpt[0] = vpt[3] = k;
    this.clampPan(vpt);
    this.canvas.setViewportTransform(vpt);
    this.events.onZoom?.(this.zoom);
  }

  private clampPan(v: number[]) {
    const w = this.canvas.getWidth(), h = this.canvas.getHeight();
    const sw = SKETCH_WIDTH * v[0], sh = SKETCH_HEIGHT * v[3];
    v[4] = sw <= w ? (w - sw) / 2 : Math.min(0, Math.max(w - sw, v[4]));
    v[5] = sh <= h ? (h - sh) / 2 : Math.min(0, Math.max(h - sh, v[5]));
  }

  pan(dx: number, dy: number) {
    const v = this.canvas.viewportTransform.slice() as typeof this.canvas.viewportTransform;
    v[4] -= dx;
    v[5] -= dy;
    this.clampPan(v);
    this.canvas.setViewportTransform(v);
  }

  set grid(on: boolean) {
    this.canvas.showGrid = on;
    this.canvas.requestRenderAll();
  }

  /* ----------------------------------------------------------- tools */

  setTool(tool: Tool) {
    this.tool = tool;
    const c = this.canvas;
    c.isDrawingMode = tool === 'pencil';
    c.selection = tool === 'select';
    c.discardActiveObject();
    if (c.freeDrawingBrush) {
      c.freeDrawingBrush.color = this.color;
      c.freeDrawingBrush.width = this.width;
    }
    for (const o of c.getObjects()) {
      const locked = (o as Tagged).s2l?.kind === 'image';
      o.selectable = tool === 'select' && !locked;
      o.evented = tool === 'select' || tool === 'eraser';
      o.perPixelTargetFind = tool === 'eraser';
    }
    c.defaultCursor = tool === 'select' ? 'default' : tool === 'eraser' ? 'not-allowed' : tool === 'text' ? 'text' : 'crosshair';
    c.hoverCursor = tool === 'select' ? 'move' : c.defaultCursor;
    c.targetFindTolerance = tool === 'eraser' ? 8 : 4;
    c.requestRenderAll();
  }

  setColor(color: string) {
    this.color = color;
    if (this.canvas.freeDrawingBrush) this.canvas.freeDrawingBrush.color = color;
    const active = this.canvas.getActiveObjects();
    for (const o of active) o.set(o instanceof IText ? { fill: color } : { stroke: color });
    if (active.length) { this.canvas.requestRenderAll(); this.commit(); }
  }

  setWidth(w: number) {
    this.width = w;
    if (this.canvas.freeDrawingBrush) this.canvas.freeDrawingBrush.width = w;
  }

  private styleFor(o: FabricObject) {
    const isText = o instanceof IText;
    o.set({
      selectable: this.tool === 'select',
      evented: this.tool === 'select' || this.tool === 'eraser',
      strokeUniform: true,
      ...(isText ? {} : { strokeLineCap: 'round', strokeLineJoin: 'round' }),
    });
  }

  private bind() {
    const c = this.canvas;
    c.on('path:created', ({ path }) => {
      const pts = pathPoints(path as Path);
      const prim = recognizeStroke(pts);
      const t = path as Tagged;
      if (prim) {
        t.s2l = prim;
        t.s2lOrigin = { x: path.left, y: path.top };
      }
      this.styleFor(path);
      this.commit();
    });
    // Fabric ends text editing in its own mouse-down handling, before 'mouse:down'
    c.on('mouse:down:before', () => {
      const a = c.getActiveObject();
      this.wasEditing = a instanceof IText && !!a.isEditing;
    });
    c.on('mouse:down', (opt) => this.down(opt));
    c.on('mouse:move', (opt) => this.move(opt));
    c.on('mouse:up', () => this.up());
    c.on('object:modified', () => this.commit());
    c.on('text:editing:exited', ({ target }) => {
      if (!(target as IText).text?.trim()) c.remove(target);
      this.commit();
    });
    c.on('mouse:wheel', (opt) => {
      const e = opt.e as WheelEvent;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) this.applyZoom(this.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), opt.viewportPoint);
      else if (this.zoom > 1) this.pan(e.deltaX, e.deltaY);
    });
  }

  private down(opt: TPointerEventInfo) {
    const p = { x: opt.scenePoint.x, y: opt.scenePoint.y };
    if (this.tool === 'eraser') {
      this.erasing = true;
      this.eraseTarget(opt.target);
      return;
    }
    if (this.tool === 'text') {
      if (opt.target instanceof IText) return;
      if (this.wasEditing) {
        // a click outside finishes the current label instead of starting a new one
        this.wasEditing = false;
        this.canvas.discardActiveObject();
        this.canvas.requestRenderAll();
        return;
      }
      const t = new IText('label', {
        left: p.x, top: p.y, originX: 'center', originY: 'center',
        fontFamily: 'Caveat, Comic Sans MS, cursive', fontSize: 26, fill: this.color,
      });
      this.styleFor(t);
      t.selectable = true;
      t.evented = true;
      c(this).add(t);
      c(this).setActiveObject(t);
      t.enterEditing();
      t.selectAll();
      return;
    }
    if (!['line', 'arrow', 'circle', 'rect', 'triangle'].includes(this.tool)) return;
    this.start = p;
    const common = { stroke: this.color, strokeWidth: this.width, fill: 'transparent', selectable: false, evented: false, strokeLineCap: 'round' as const };
    if (this.tool === 'line' || this.tool === 'arrow') this.draft = new Line([p.x, p.y, p.x, p.y], common);
    else if (this.tool === 'circle') this.draft = new Circle({ ...common, left: p.x, top: p.y, radius: 1, originX: 'center', originY: 'center' });
    else if (this.tool === 'rect') this.draft = new Rect({ ...common, left: p.x, top: p.y, width: 1, height: 1 });
    else this.draft = new Triangle({ ...common, left: p.x, top: p.y, width: 1, height: 1 });
    c(this).add(this.draft);
  }

  private move(opt: TPointerEventInfo) {
    if (this.tool === 'eraser' && this.erasing) {
      this.eraseTarget(this.canvas.findTarget(opt.e).target);
      return;
    }
    if (!this.draft || !this.start) return;
    const p = opt.scenePoint, s = this.start;
    if (this.draft instanceof Line) this.draft.set({ x2: p.x, y2: p.y });
    else if (this.draft instanceof Circle) this.draft.set({ radius: Math.max(1, dist(s, p)) });
    else this.draft.set({ left: Math.min(s.x, p.x), top: Math.min(s.y, p.y), width: Math.abs(p.x - s.x), height: Math.abs(p.y - s.y) });
    this.draft.setCoords();
    this.canvas.requestRenderAll();
  }

  private up() {
    this.erasing = false;
    const d = this.draft, s = this.start;
    this.draft = null;
    this.start = null;
    if (!d || !s) return;
    const tiny = d instanceof Line ? dist({ x: d.x1, y: d.y1 }, { x: d.x2, y: d.y2 }) < 6 : d instanceof Circle ? d.radius < 4 : (d.width ?? 0) < 6 && (d.height ?? 0) < 6;
    if (tiny) {
      c(this).remove(d);
      return;
    }
    if (this.tool === 'arrow' && d instanceof Line) {
      c(this).remove(d);
      const a = { x: d.x1, y: d.y1 }, b = { x: d.x2, y: d.y2 };
      this.addArrow(a, b, this.color, this.width);
    } else {
      this.styleFor(d);
    }
    this.commit();
  }

  private eraseTarget(target?: FabricObject) {
    if (!target) return;
    c(this).remove(target);
    this.commit();
  }

  deleteSelection() {
    const objs = this.canvas.getActiveObjects();
    if (!objs.length) return;
    for (const o of objs) this.canvas.remove(o);
    this.canvas.discardActiveObject();
    this.commit();
  }

  private addArrow(a: P, b: P, color: string, width: number, wobbleSeed?: number) {
    const shaft = wobbleSeed ? wobbly([a, b], wobbleSeed, false, 0.8) : [a, b];
    const head = arrowHead(a, b, 10 + width * 2);
    const path = new Path(`${toPathData(shaft)} M ${head[0].x} ${head[0].y} L ${head[1].x} ${head[1].y} L ${head[2].x} ${head[2].y}`, {
      stroke: color, strokeWidth: width, fill: '', strokeLineCap: 'round', strokeLineJoin: 'round',
    });
    const t = path as Tagged;
    t.s2l = { kind: 'arrow', points: [a, b] };
    t.s2lOrigin = { x: path.left, y: path.top };
    this.styleFor(path);
    c(this).add(path);
  }

  /* ----------------------------------------------------------- content */

  async addImage(dataUrl: string) {
    const img = await FabricImage.fromURL(dataUrl);
    const k = Math.min(SKETCH_WIDTH / img.width, SKETCH_HEIGHT / img.height);
    img.set({ scaleX: k, scaleY: k, left: (SKETCH_WIDTH - img.width * k) / 2, top: (SKETCH_HEIGHT - img.height * k) / 2, selectable: false, evented: false });
    const t = img as unknown as Tagged;
    t.s2l = { kind: 'image', x: img.left, y: img.top, w: img.width * k, h: img.height * k };
    this.canvas.add(img);
    this.canvas.sendObjectToBack(img);
    this.commit();
  }

  /** Draw primitives (e.g. an example sketch) with a hand-drawn look. */
  loadPrimitives(prims: Primitive[], replace = true) {
    this.restoring = true;
    if (replace) this.canvas.clear();
    this.canvas.backgroundColor = PAPER;
    const ink = '#1f2937';
    for (const p of prims) {
      const seed = this.seed++ * 97;
      let obj: FabricObject | null = null;
      if (p.kind === 'text') {
        obj = new IText(p.text, { left: p.x, top: p.y, originX: 'center', originY: 'center', fontFamily: 'Caveat, Comic Sans MS, cursive', fontSize: 24, fill: '#7c3aed' });
      } else if (p.kind === 'arrow') {
        this.addArrow(p.points[0], p.points[1], ink, 3, seed);
        continue;
      } else if (p.kind === 'image') {
        continue;
      } else {
        let pts: P[];
        let closed = false;
        if (p.kind === 'circle') {
          const n = Math.max(24, Math.round(p.r * 1.2));
          pts = Array.from({ length: n + 1 }, (_, i) => ({ x: p.cx + Math.cos((i / n) * Math.PI * 2) * p.r, y: p.cy + Math.sin((i / n) * Math.PI * 2) * p.r }));
        } else if (p.kind === 'rect') {
          const cx = p.x + p.w / 2, cy = p.y + p.h / 2, a = ((p.angle ?? 0) * Math.PI) / 180;
          pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
            const x = (sx * p.w) / 2, y = (sy * p.h) / 2;
            return { x: cx + x * Math.cos(a) - y * Math.sin(a), y: cy + x * Math.sin(a) + y * Math.cos(a) };
          });
          closed = true;
        } else {
          pts = p.points;
          closed = p.kind === 'polygon';
        }
        const path = new Path(toPathData(p.kind === 'circle' ? wobbly(pts, seed, false, 0.7) : wobbly(pts, seed, closed)), {
          stroke: ink, strokeWidth: 3, fill: '', strokeLineCap: 'round', strokeLineJoin: 'round',
        });
        obj = path;
      }
      const t = obj as Tagged;
      t.s2l = p;
      t.s2lOrigin = { x: obj.left, y: obj.top };
      this.styleFor(obj);
      this.canvas.add(obj);
    }
    this.restoring = false;
    this.canvas.requestRenderAll();
    this.commit();
  }

  clear() {
    this.canvas.clear();
    this.canvas.backgroundColor = PAPER;
    this.commit();
  }

  isEmpty() {
    return this.canvas.getObjects().length === 0;
  }

  /** Everything on the page as primitives in sketch coordinates. */
  primitives(): Primitive[] {
    const out: Primitive[] = [];
    for (const o of this.canvas.getObjects()) {
      const p = toPrimitive(o as Tagged);
      if (p) out.push(p);
    }
    return out;
  }

  /** PNG of the 800 × 600 page (no grid, no selection). */
  exportPNG(): string {
    const c = this.canvas;
    c.discardActiveObject();
    const grid = c.showGrid;
    c.showGrid = false;
    const v = c.viewportTransform;
    const k = v[0];
    const url = c.toDataURL({
      format: 'png',
      multiplier: 1 / k,
      left: v[4],
      top: v[5],
      width: SKETCH_WIDTH * k,
      height: SKETCH_HEIGHT * k,
      enableRetinaScaling: false,
    });
    c.showGrid = grid;
    c.requestRenderAll();
    return url;
  }

  toJSON(): string {
    return JSON.stringify(this.canvas.toObject(CUSTOM_PROPS));
  }

  async fromJSON(json: string) {
    this.restoring = true;
    await this.canvas.loadFromJSON(JSON.parse(json));
    this.canvas.backgroundColor = PAPER;
    this.restoring = false;
    this.setTool(this.tool);
    this.canvas.requestRenderAll();
    this.events.onChange?.();
  }

  /* ----------------------------------------------------------- history */

  private commit() {
    if (this.restoring) return;
    this.snapshot();
    this.events.onChange?.();
  }

  private snapshot() {
    const json = this.toJSON();
    if (this.history[this.history.length - 1] === json) return;
    this.history.push(json);
    if (this.history.length > 60) this.history.shift();
    this.future = [];
    this.events.onHistory?.(this.history.length > 1, false);
  }

  async undo() {
    if (this.history.length < 2) return;
    this.future.push(this.history.pop()!);
    await this.fromJSON(this.history[this.history.length - 1]);
    this.events.onHistory?.(this.history.length > 1, this.future.length > 0);
  }

  async redo() {
    const next = this.future.pop();
    if (!next) return;
    this.history.push(next);
    await this.fromJSON(next);
    this.events.onHistory?.(this.history.length > 1, this.future.length > 0);
  }
}

const c = (self: SketchController) => self.canvas;

/** Scene-space points of a freshly drawn Fabric path (commands are absolute). */
function pathPoints(path: Path): P[] {
  const pts: P[] = [];
  for (const cmd of path.path as unknown as (string | number)[][]) {
    const nums = cmd.slice(1) as number[];
    if (nums.length >= 2) pts.push({ x: nums[nums.length - 2], y: nums[nums.length - 1] });
  }
  return pts;
}

function transformed(o: FabricObject, pts: P[]): P[] {
  const m = o.calcTransformMatrix();
  return pts.map((p) => {
    const q = util.transformPoint(new Point(p.x, p.y), m);
    return { x: q.x, y: q.y };
  });
}

function translate(p: Primitive, dx: number, dy: number): Primitive {
  if (!dx && !dy) return p;
  switch (p.kind) {
    case 'circle': return { ...p, cx: p.cx + dx, cy: p.cy + dy };
    case 'rect':
    case 'image': return { ...p, x: p.x + dx, y: p.y + dy };
    case 'text': return { ...p, x: p.x + dx, y: p.y + dy };
    case 'line':
    case 'arrow': return { ...p, points: [{ x: p.points[0].x + dx, y: p.points[0].y + dy }, { x: p.points[1].x + dx, y: p.points[1].y + dy }] };
    default: return { ...p, points: p.points.map((q) => ({ x: q.x + dx, y: q.y + dy })) };
  }
}

function toPrimitive(o: Tagged): Primitive | null {
  if (o instanceof IText) {
    const c = o.getCenterPoint();
    return { kind: 'text', x: c.x, y: c.y, text: o.text ?? '' };
  }
  if (o instanceof Circle) {
    const c = o.getCenterPoint();
    return { kind: 'circle', cx: c.x, cy: c.y, r: o.radius * Math.max(o.scaleX, o.scaleY) };
  }
  if (o instanceof Rect) {
    const c = o.getCenterPoint();
    const w = o.width * o.scaleX, h = o.height * o.scaleY;
    return { kind: 'rect', x: c.x - w / 2, y: c.y - h / 2, w, h, angle: o.angle || undefined };
  }
  if (o instanceof Triangle) {
    const w = o.width / 2, h = o.height / 2;
    return { kind: 'polygon', points: transformed(o, [{ x: -w, y: h }, { x: 0, y: -h }, { x: w, y: h }]) };
  }
  if (o instanceof Line) {
    const lp = o.calcLinePoints();
    const [a, b] = transformed(o, [{ x: lp.x1, y: lp.y1 }, { x: lp.x2, y: lp.y2 }]);
    return { kind: 'line', points: [a, b] };
  }
  if (o.s2l) {
    const origin = o.s2lOrigin ?? { x: o.left, y: o.top };
    if (o.s2l.kind === 'image') {
      const r = o.getBoundingRect();
      return { kind: 'image', x: r.left, y: r.top, w: r.width, h: r.height };
    }
    return translate(o.s2l, o.left - origin.x, o.top - origin.y);
  }
  return null;
}
