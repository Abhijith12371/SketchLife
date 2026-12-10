// Offline "Modify with AI" fallback: understands a set of common instructions
// and turns them into edit operations. With an API key the backend's Gemini
// modifier is used instead; this keeps the feature honest in demo mode.

import type { Operation, SimObject, SimulationConfig } from './schema';
import { param } from './schema';
import { parallelBulb, seriesInsert } from './knowledge';
import { dist } from './sketch/geometry';

export interface ModifyResult {
  operations: Operation[];
  summary: string;
}

const isDyn = (o: SimObject) => !o.isStatic && !['anchor', 'ground', 'wall', 'ramp', 'star'].includes(o.type);

function factorFrom(t: string): number | null {
  if (/\b(twice|double|2x|x2|two times)\b/.test(t)) return 2;
  if (/\b(triple|three times|3x|x3)\b/.test(t)) return 3;
  if (/\b(half|halve)\b/.test(t)) return 0.5;
  if (/\b(quarter)\b/.test(t)) return 0.25;
  const m = t.match(/(\d+(?:\.\d+)?)\s*(?:x|times)\b/);
  return m ? parseFloat(m[1]) : null;
}

function findTarget(cfg: SimulationConfig, t: string, selected?: string | null, pred: (o: SimObject) => boolean = () => true) {
  const named = cfg.objects.find((o) => pred(o) && ((o.label && t.includes(o.label.toLowerCase())) || t.includes(o.id.toLowerCase())));
  if (named) return named;
  const sel = cfg.objects.find((o) => o.id === selected && pred(o));
  return sel ?? cfg.objects.find(pred);
}

export function modifyOffline(cfg: SimulationConfig, instruction: string, selected?: string | null): ModifyResult | null {
  const t = instruction.toLowerCase().trim();
  const ops: Operation[] = [];
  const notes: string[] = [];
  const type = cfg.simulationType;
  const factor = factorFrom(t);
  const more = /\b(more|increase|higher|stronger|bigger|larger|raise|longer|heavier|faster|stiffer)\b/.test(t);
  const less = /\b(less|reduce|decrease|lower|weaker|smaller|shorter|lighter|slower|softer)\b/.test(t);
  const scale = factor ?? (more ? 1.5 : less ? 0.6 : null);
  const numberWith = (unit: RegExp) => { const m = t.match(new RegExp(`(-?\\d+(?:\\.\\d+)?)\\s*${unit.source}`)); return m ? parseFloat(m[1]) : null; };

  // ---------------------------------------------------------------- gravity
  if (/gravit/.test(t)) {
    if (type === 'orbital') {
      const g = param(cfg, 'gravityStrength', 1);
      const v = /\b(no|zero|off)\b/.test(t) ? 0 : scale ? g * scale : null;
      if (v !== null) { ops.push({ op: 'set_parameter', key: 'gravityStrength', value: round(v) }); notes.push(`gravity strength → ${round(v)}×`); }
    } else {
      const g = param(cfg, 'gravity', 9.81);
      let v: number | null = null;
      if (/\b(no|zero|off|weightless)\b/.test(t)) v = 0;
      else if (/\bmoon\b/.test(t)) v = 1.62;
      else if (/\bmars\b/.test(t)) v = 3.71;
      else if (/\bjupiter\b/.test(t)) v = 24.79;
      else if (/\b(reverse|upside|flip)\b/.test(t)) v = -g;
      else v = numberWith(/m\/s/) ?? (t.match(/gravity\s*(?:to|=|of)\s*(-?\d+(?:\.\d+)?)/) ? parseFloat(t.match(/gravity\s*(?:to|=|of)\s*(-?\d+(?:\.\d+)?)/)![1]) : scale ? g * scale : null);
      if (v !== null) { ops.push({ op: 'set_parameter', key: 'gravity', value: round(v) }); notes.push(`gravity → ${round(v)} m/s²`); }
    }
  }

  // ---------------------------------------------------------------- physics
  if (type === 'physics') {
    if (/\b(heavier|lighter|mass|weight|kg)\b/.test(t)) {
      const o = findTarget(cfg, t, selected, isDyn);
      const kg = numberWith(/kg/);
      if (o) {
        const m = kg ?? (o.mass ?? 1) * (scale ?? (/(lighter)/.test(t) ? 0.5 : 2));
        ops.push({ op: 'update_object', id: o.id, changes: { mass: round(m) } });
        notes.push(`${o.label || o.id} mass → ${round(m)} kg`);
      }
    }
    if (/friction/.test(t)) {
      const none = /\b(no|zero|without|frictionless|remove)\b/.test(t);
      const v = none ? 0 : scale ? Math.min(1, param(cfg, 'friction', 0.3) * scale) : null;
      if (v !== null) {
        ops.push({ op: 'set_parameter', key: 'friction', value: round(v) });
        for (const o of cfg.objects) if (o.friction !== undefined) ops.push({ op: 'update_object', id: o.id, changes: { friction: round(v) } });
        notes.push(`friction → ${round(v)}`);
      }
    }
    if (/\b(air|drag|damping)\b/.test(t)) {
      const v = /\b(no|zero|without|remove)\b/.test(t) ? 0 : more ? 0.02 : less ? 0.002 : null;
      if (v !== null) { ops.push({ op: 'set_parameter', key: 'damping', value: v }); notes.push(`air resistance → ${v}`); }
    }
    if (/\b(longer|shorter|length)\b/.test(t)) {
      const c = cfg.connections.find((x) => x.type === 'rod' || x.type === 'rope' || x.type === 'spring');
      if (c) {
        const ppm = param(cfg, 'pixelsPerMeter', 100);
        const meters = numberWith(/m\b/);
        const cur = c.length ?? dist(cfg.objects.find((o) => o.id === c.from)!.position, cfg.objects.find((o) => o.id === c.to)!.position);
        const L = meters ? meters * ppm : cur * (scale ?? 1.5);
        ops.push({ op: 'update_connection', from: c.from, to: c.to, changes: { length: Math.round(Math.min(L, 520)) } });
        notes.push(`${c.type} length → ${round(Math.min(L, 520) / ppm)} m`);
      }
    }
    if (/\b(stiff|stiffer|softer|spring constant|k\s*=)/.test(t)) {
      const c = cfg.connections.find((x) => x.type === 'spring');
      if (c) {
        const k = numberWith(/n\/m/) ?? (c.stiffness ?? 20) * (scale ?? (/softer/.test(t) ? 0.5 : 2));
        ops.push({ op: 'update_connection', from: c.from, to: c.to, changes: { stiffness: round(k) } });
        notes.push(`spring constant → ${round(k)} N/m`);
      }
    }
    if (/\b(bouncy|bouncier|bounce|elastic)\b/.test(t)) {
      const o = findTarget(cfg, t, selected, isDyn);
      const e = /\b(less|not|dead|no)\b/.test(t) ? 0.1 : 0.95;
      const targets = /\b(all|every)\b/.test(t) ? cfg.objects.filter(isDyn) : o ? [o] : [];
      for (const x of targets) ops.push({ op: 'update_object', id: x.id, changes: { restitution: e } });
      if (targets.length) notes.push(`bounciness → ${e}`);
    }
    if (/\b(faster|harder|speed|launch|throw)\b/.test(t) && cfg.objects.some((o) => o.velocity)) {
      const o = cfg.objects.find((x) => x.velocity)!;
      const k = scale ?? 1.5;
      ops.push({ op: 'update_object', id: o.id, changes: { velocity: { x: round(o.velocity!.x * k), y: round(o.velocity!.y * k) } } });
      notes.push(`launch speed × ${k}`);
    }
    const addBall = t.match(/\badd\b.*\b(ball|box|block)\b/);
    if (addBall) {
      const isBox = addBall[1] !== 'ball';
      const id = isBox ? 'new_box' : 'new_ball';
      const x = 120 + Math.round(Math.random() * 560);
      ops.push({ op: 'add_object', object: isBox ? { id, type: 'box', label: 'new box', position: { x, y: 80 }, width: 50, height: 50, mass: 1 } : { id, type: 'circle', label: 'new ball', position: { x, y: 80 }, radius: 22, mass: 1, restitution: 0.6 } });
      notes.push(`added a ${isBox ? 'box' : 'ball'}`);
    }
  }

  // ---------------------------------------------------------------- orbital
  if (type === 'orbital') {
    if (/\badd\b.*\bmoon\b/.test(t)) {
      const host = findTarget(cfg, t, selected, (o) => o.type === 'planet');
      if (host) {
        ops.push({ op: 'add_object', object: { id: `${host.id}_moon`, type: 'moon', label: `${host.label || host.id}'s moon`, position: { x: host.position.x + (host.radius ?? 10) + 12, y: host.position.y }, radius: 3, mass: 0.2, color: '#cbd5e1' } });
        ops.push({ op: 'add_connection', connection: { type: 'orbit', from: `${host.id}_moon`, to: host.id } });
        if ((host.mass ?? 10) < 40) ops.push({ op: 'update_object', id: host.id, changes: { mass: 40 } });
        notes.push(`added a moon around ${host.label || host.id}`);
      }
    } else if (/\badd\b.*\b(planet|world)\b/.test(t)) {
      const star = cfg.objects.find((o) => o.type === 'star');
      const outer = Math.max(0, ...cfg.objects.filter((o) => o.type === 'planet').map((p) => (star ? dist(p.position, star.position) : 0)));
      const r = Math.min(280, outer + 60);
      const big = /\b(giant|big|large|huge|jupiter)\b/.test(t);
      ops.push({ op: 'add_object', object: { id: 'new_planet', type: 'planet', label: big ? 'Gas giant' : 'New planet', position: { x: (star?.position.x ?? 400) - r, y: star?.position.y ?? 300 }, radius: big ? 18 : 11, mass: big ? 30 : 6, color: big ? '#d6a76c' : '#34d399' } });
      notes.push(`added a planet ${Math.round(r)} px from the star`);
    }
    if (/\b(faster|slower|speed)\b/.test(t) && !/gravit/.test(t)) {
      const v = param(cfg, 'timeScale', 1) * (scale ?? (/(slower)/.test(t) ? 0.5 : 2));
      ops.push({ op: 'set_parameter', key: 'timeScale', value: round(Math.min(5, Math.max(0.1, v))) });
      notes.push(`orbital speed → ${round(v)}×`);
    }
    if (/\b(heavier|bigger|more massive|mass)\b/.test(t)) {
      const o = findTarget(cfg, t, selected);
      if (o) { ops.push({ op: 'update_object', id: o.id, changes: { mass: round((o.mass ?? 10) * (scale ?? 2)) } }); notes.push(`${o.label} mass × ${scale ?? 2}`); }
    }
  }

  // ---------------------------------------------------------------- circuit
  if (type === 'circuit') {
    if (/\b(add|connect|another|more)\b.*\b(bulb|lamp|light)/.test(t)) {
      const plan = /series/.test(t) ? seriesInsert(cfg, 'bulb') : parallelBulb(cfg);
      if (plan) { ops.push(...plan); notes.push(`connected another bulb in ${/series/.test(t) ? 'series' : 'parallel'}`); }
    }
    if (/\b(add|another|insert)\b.*\bresistor/.test(t)) {
      const ohms = numberWith(/(?:Ω|ohm)/) ?? 12;
      const plan = seriesInsert(cfg, 'resistor', ohms);
      if (plan) { ops.push(...plan); notes.push(`added a ${ohms} Ω resistor in series`); }
    }
    const volts = numberWith(/v\b/);
    const battery = cfg.objects.find((o) => o.type === 'battery');
    if (battery && (/\b(volt|voltage|battery)\b/.test(t) || volts !== null) && !/\bresistor\b/.test(t)) {
      const v = volts ?? (battery.voltage ?? 6) * (scale ?? 2);
      ops.push({ op: 'update_object', id: battery.id, changes: { voltage: round(Math.min(240, v)) } });
      notes.push(`battery → ${round(v)} V`);
    }
    if (/\bswitch\b/.test(t)) {
      const sw = cfg.objects.find((o) => o.type === 'switch');
      if (sw) {
        const closed = /\b(close|on|connect)\b/.test(t) ? true : /\b(open|off|break)\b/.test(t) ? false : sw.closed === false;
        ops.push({ op: 'update_object', id: sw.id, changes: { closed } });
        notes.push(`switch ${closed ? 'closed' : 'opened'}`);
      }
    }
    if (/\b(brighter|dimmer)\b/.test(t) && battery) {
      const v = (battery.voltage ?? 6) * (/brighter/.test(t) ? 1.5 : 0.6);
      ops.push({ op: 'update_object', id: battery.id, changes: { voltage: round(v) } });
      notes.push(`battery → ${round(v)} V`);
    }
  }

  // ------------------------------------------------------------- mechanical
  if (type === 'mechanical') {
    if (/\b(faster|slower|speed|rpm)\b/.test(t)) {
      const rpm = numberWith(/rpm/) ?? param(cfg, 'motorRpm', 30) * (scale ?? (/slower/.test(t) ? 0.5 : 2));
      ops.push({ op: 'set_parameter', key: 'motorRpm', value: round(rpm) });
      notes.push(`motor → ${round(rpm)} rpm`);
    }
    if (/\b(reverse|backwards|other way)\b/.test(t)) {
      ops.push({ op: 'set_parameter', key: 'motorRpm', value: -param(cfg, 'motorRpm', 30) });
      notes.push('motor reversed');
    }
    if (/\badd\b.*\bgear\b/.test(t)) {
      const gears = cfg.objects.filter((o) => o.type === 'gear' || o.type === 'pulley');
      const last = gears[gears.length - 1];
      if (last) {
        const r = /\b(big|large)\b/.test(t) ? 50 : 28;
        const id = `gear_${gears.length + 1}`;
        ops.push({ op: 'add_object', object: { id, type: 'gear', label: `gear ${gears.length + 1}`, position: { x: Math.min(760 - r, last.position.x + (last.radius ?? 30) + r), y: last.position.y }, radius: r, teeth: Math.round(r / 3.3) } });
        ops.push({ op: 'add_connection', connection: { type: 'mesh', from: last.id, to: id } });
        notes.push('added a gear meshed with the last one');
      }
    }
  }

  // -------------------------------------------------------------- ecosystem
  if (type === 'ecosystem') {
    if (/\b(drought|less food|less grass)\b/.test(t)) {
      ops.push({ op: 'set_parameter', key: 'carryingCapacity', value: Math.round(param(cfg, 'carryingCapacity', 1000) * 0.3) });
      notes.push('carrying capacity reduced to 30%');
    } else if (/\b(rain|more food|more grass|fertile)\b/.test(t)) {
      ops.push({ op: 'set_parameter', key: 'carryingCapacity', value: Math.round(param(cfg, 'carryingCapacity', 1000) * 2) });
      notes.push('carrying capacity doubled');
    }
    for (const o of cfg.objects.filter((x) => x.type === 'species')) {
      const name = (o.label || o.id).toLowerCase().replace(/s$/, '');
      if (!t.includes(name)) continue;
      if (/\b(remove|kill|extinct|no)\b/.test(t)) { ops.push({ op: 'remove_object', id: o.id }); notes.push(`removed ${o.label}`); }
      else if (scale) { ops.push({ op: 'update_object', id: o.id, changes: { population: Math.round((o.population ?? 10) * scale) } }); notes.push(`${o.label} population × ${round(scale)}`); }
    }
  }

  // ---------------------------------------------------------------- generic
  if (/\bremove\b/.test(t) && !ops.some((o) => o.op === 'remove_object')) {
    const o = cfg.objects.find((x) => (x.label && t.includes(x.label.toLowerCase())) || t.includes(x.id.toLowerCase()));
    if (o) { ops.push({ op: 'remove_object', id: o.id }); notes.push(`removed ${o.label || o.id}`); }
  }

  if (!ops.length) return null;
  return { operations: ops, summary: notes.join('; ') };
}

const round = (v: number) => Math.round(v * 100) / 100;
