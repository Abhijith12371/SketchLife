import { describe, expect, it } from 'vitest';
import { parseSandboxMessage, SANDBOX_HTML, validateCodeSimulation } from './sandbox';
import src from '../workspace/CodeSandbox.tsx?raw';

describe('experimental code sandbox', () => {
  it('locks the frame down: no network, scripts only inline/blob, worker-based', () => {
    expect(SANDBOX_HTML).toContain("default-src 'none'");
    expect(SANDBOX_HTML).toContain("worker-src blob:");
    expect(SANDBOX_HTML).not.toMatch(/connect-src|unsafe-eval/);
    expect(SANDBOX_HTML).toContain('new Worker(');
    expect(SANDBOX_HTML).toContain('transferControlToOffscreen');
    expect(SANDBOX_HTML).toContain("'fetch', 'XMLHttpRequest', 'WebSocket'");
  });

  it('the frame is sandboxed without same-origin access', () => {
    expect(src).toContain('sandbox="allow-scripts"');
    expect(src).not.toMatch(/allow-same-origin|allow-top-navigation|allow-popups|allow-forms/);
    expect(src).toContain('ev.source !== frameRef.current.contentWindow');
  });

  it('accepts only well-formed messages and strips everything else', () => {
    expect(parseSandboxMessage({ type: 'ready' })).toBeNull(); // missing marker
    expect(parseSandboxMessage('hello')).toBeNull();
    expect(parseSandboxMessage({ __s2l: true, type: 'navigate', url: 'https://evil' })).toBeNull();
    const r = parseSandboxMessage({ __s2l: true, type: 'readouts', t: 2, values: { a: 1, b: 'x', c: Infinity, d: 4, e: 5, f: 6, g: 7, h: 8 } });
    expect(r).toEqual({ type: 'readouts', t: 2, values: { a: 1, d: 4, e: 5, f: 6 } });
    const e = parseSandboxMessage({ __s2l: true, type: 'error', message: 'x'.repeat(1000) });
    expect(e && e.type === 'error' && e.message.length).toBe(300);
  });

  it('validates what the API returned', () => {
    const ok = validateCodeSimulation({ title: 'T', code: 'function setup(){} function update(){} function draw(){}', controls: [{ key: 'g', min: 0, max: 1, value: 0.5 }, { key: 'bad key', min: 0, max: 1, value: 0 }] });
    expect(ok?.controls.map((c) => c.key)).toEqual(['g']);
    expect(validateCodeSimulation({ title: 'T', code: 'short' })).toBeNull();
    expect(validateCodeSimulation({ code: 'x'.repeat(30) })).toBeNull();
    expect(validateCodeSimulation({ title: 'T', code: 'x'.repeat(20001) })).toBeNull();
  });
});
