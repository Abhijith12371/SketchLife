import type { Primitive } from '../lib/sketch/primitives';
import { SKETCH_HEIGHT, SKETCH_WIDTH } from '../lib/sketch/primitives';

const pts = (p: { x: number; y: number }[]) => p.map((q) => `${q.x},${q.y}`).join(' ');

/** Lightweight SVG rendering of a primitive sketch (used for previews). */
export default function SketchThumb({ sketch, ink = '#1f2937', className = '' }: { sketch: Primitive[]; ink?: string; className?: string }) {
  return (
    <svg viewBox={`0 0 ${SKETCH_WIDTH} ${SKETCH_HEIGHT}`} className={`h-full w-full ${className}`} fill="none" stroke={ink} strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <marker id="thumb-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10" fill="none" stroke={ink} strokeWidth={2} />
        </marker>
      </defs>
      {sketch.map((p, i) => {
        switch (p.kind) {
          case 'circle': return <circle key={i} cx={p.cx} cy={p.cy} r={p.r} />;
          case 'rect': return <rect key={i} x={p.x} y={p.y} width={p.w} height={p.h} transform={p.angle ? `rotate(${p.angle} ${p.x + p.w / 2} ${p.y + p.h / 2})` : undefined} />;
          case 'polygon': return <polygon key={i} points={pts(p.points)} />;
          case 'line': return <polyline key={i} points={pts(p.points)} />;
          case 'path': return <polyline key={i} points={pts(p.points)} />;
          case 'arrow': return <polyline key={i} points={pts(p.points)} markerEnd="url(#thumb-arrow)" />;
          case 'text': return <text key={i} x={p.x} y={p.y} fill="#7c3aed" stroke="none" fontSize={28} fontFamily="Caveat, cursive" textAnchor="middle" dominantBaseline="middle">{p.text}</text>;
          default: return null;
        }
      })}
    </svg>
  );
}
