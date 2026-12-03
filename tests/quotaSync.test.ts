import assert from 'node:assert/strict';
import test from 'node:test';
import {
  QuotaSyncStore,
  formatPeriodMins,
  modelMatchesScope,
  normalizeEpochSec,
  parseClaudeCache,
} from '../src/quotaSync.ts';

test('cuotas desconocidas, ausentes o fallidas no se convierten en 0 %', () => {
  const store = new QuotaSyncStore(null, 1_000_000);

  for (const p of ['claude', 'codex', 'antigravity'] as const) {
    const s = store.summarize(p, { nowSec: 1_000_000 });
    assert.equal(s.status, 'unknown');
    assert.equal(s.usedPercent, null);
    assert.equal(s.remainingPercent, null);
    assert.ok(s.reason.length > 0);
  }

  store.failCodexFetch('timeout', store.beginCodexFetch(), 1_000_010);
  const failed = store.summarize('codex', { nowSec: 1_000_010 });
  assert.equal(failed.status, 'unknown');
  assert.equal(failed.usedPercent, null);
  assert.match(failed.reason, /timeout/);
});

test('distingue 0 % real reportado de cuota desconocida y consumido vs restante', () => {
  const now = 1_796_300_000;
  const store = new QuotaSyncStore(null, now);
  store.applyCodexRateLimits(
    {
      primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: now + 3600 },
      secondary: { usedPercent: 18, windowDurationMins: 10080, resetsAt: now + 86400 },
      rateLimitReachedType: null,
    },
    { source: 'Codex CLI · account/rateLimits/read', nowSec: now },
  );

  const s = store.summarize('codex', { nowSec: now });
  assert.equal(s.status, 'known');
  assert.equal(s.usedPercent, 18);
  assert.equal(s.remainingPercent, 82);
  assert.equal(s.period, 'Semana');
  assert.equal(s.windows.length, 2);

  // Si solo hay una ventana a 0 % real vigente, debe mostrarse 0 % usado y 100 % libre.
  const storeZero = new QuotaSyncStore(null, now);
  storeZero.applyCodexRateLimits(
    {
      primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: now + 3600 },
      secondary: null,
      rateLimitReachedType: null,
    },
    { source: 'Codex CLI · account/rateLimits/read', nowSec: now },
  );
  const sz = storeZero.summarize('codex', { nowSec: now });
  assert.equal(sz.status, 'known');
  assert.equal(sz.usedPercent, 0);
  assert.equal(sz.remainingPercent, 100);
});

test('ventanas vencidas dejan de ser vigentes al expirar el timestamp de reinicio', () => {
  const now = 1_796_300_000;
  const store = new QuotaSyncStore(null, now);
  store.applyClaudeRateLimit(
    {
      status: 'allowed',
      unifiedWindows: {
        five_hour: { utilization: 0.87, resetsAt: now + 60 },
        seven_day: { utilization: 0.42, resetsAt: now + 7200 },
      },
    },
    now,
  );

  let s = store.summarize('claude', { nowSec: now + 10 });
  assert.equal(s.usedPercent, 87);
  assert.equal(s.period, 'Ventana de 5 h');

  // Tras vencer la ventana de 5h, pasa a prevalecer la semanal vigente.
  s = store.summarize('claude', { nowSec: now + 61 });
  assert.equal(s.usedPercent, 42);
  assert.equal(s.period, 'Semana');

  // Tras vencer ambas, no inventa 0 %: queda desconocida.
  s = store.summarize('claude', { nowSec: now + 7201 });
  assert.equal(s.status, 'unknown');
  assert.equal(s.usedPercent, null);
  assert.match(s.reason, /venció/i);
});

test('no atribuye la cuota de un modelo a otro modelo ni mezcla cuentas', () => {
  const now = 1_796_300_000;
  const store = new QuotaSyncStore(null, now);
  store.applyClaudeRateLimit(
    {
      status: 'allowed',
      unifiedWindows: {
        five_hour: { utilization: 0.2, resetsAt: now + 3600 },
        seven_day_opus: { utilization: 0.94, resetsAt: now + 86400 },
      },
    },
    now,
  );

  // Resumen global del proveedor y sesión Sonnet NO heredan el 94 % exclusivo de Opus.
  assert.equal(store.summarize('claude', { nowSec: now }).usedPercent, 20);
  assert.equal(store.summarize('claude', { modelId: 'claude-sonnet-4-5', nowSec: now }).usedPercent, 20);
  // Sesión Opus sí refleja su ventana específica de Opus.
  assert.equal(store.summarize('claude', { modelId: 'claude-opus-4-5', nowSec: now }).usedPercent, 94);

  // Antigravity: cuota agotada en un modelo concreto no se atribuye a otro modelo ni a cuota agregada.
  store.applyHealth({
    id: 'agy',
    connected: true,
    observedAt: now,
    message: 'Cuota agotada para el modelo utilizado; cuota agregada desconocida',
    quotaModel: 'gemini-3-pro',
    quotaObservedAt: now,
  });
  const agyGlobal = store.summarize('antigravity', { nowSec: now });
  assert.equal(agyGlobal.status, 'unknown');
  assert.equal(agyGlobal.usedPercent, null);
  assert.equal(agyGlobal.modelExhausted?.model, 'gemini-3-pro');
  assert.equal(store.summarize('antigravity', { modelId: 'gemini-3-flash', nowSec: now }).status, 'unknown');
  assert.equal(store.summarize('antigravity', { modelId: 'gemini-3-pro', nowSec: now }).status, 'exhausted');

  // Cambio de cuenta / desconexión invalida las cuotas cacheadas anteriores.
  store.applyHealth({
    id: 'claude',
    connected: true,
    observedAt: now + 5,
    message: 'Sesión iniciada',
    quotaModel: null,
    quotaObservedAt: null,
    accountId: 'acc-1',
  });
  assert.equal(store.summarize('claude', { nowSec: now + 5 }).usedPercent, 20);

  store.applyHealth({
    id: 'claude',
    connected: true,
    observedAt: now + 10,
    message: 'Sesión iniciada',
    quotaModel: null,
    quotaObservedAt: null,
    accountId: 'acc-2',
  });
  const switched = store.summarize('claude', { nowSec: now + 10 });
  assert.equal(switched.status, 'unknown');
  assert.equal(switched.usedPercent, null);
});

test('descarta respuestas tardías de Codex fuera de orden y conserva datos vigentes ante error', () => {
  const now = 1_796_300_000;
  const store = new QuotaSyncStore(null, now);
  const seqSlow = store.beginCodexFetch();

  // Llega un evento en vivo más reciente antes de que responda el RPC lento.
  const appliedLive = store.applyCodexRateLimits(
    {
      primary: { usedPercent: 35, windowDurationMins: 300, resetsAt: now + 3600 },
      secondary: { usedPercent: 18, windowDurationMins: 10080, resetsAt: now + 86400 },
      rateLimitReachedType: null,
    },
    { source: 'Codex CLI · evento en vivo', nowSec: now + 2 },
  );
  assert.equal(appliedLive, true);

  // La respuesta tardía del RPC anterior (seqSlow) con datos viejos (10 %) se descarta.
  const appliedLate = store.applyCodexRateLimits(
    {
      primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: now + 3600 },
      secondary: { usedPercent: 12, windowDurationMins: 10080, resetsAt: now + 86400 },
      rateLimitReachedType: null,
    },
    { seq: seqSlow, source: 'Codex CLI · account/rateLimits/read', nowSec: now + 3 },
  );
  assert.equal(appliedLate, false);
  assert.equal(store.summarize('codex', { nowSec: now + 3 }).usedPercent, 35);

  // Un fallo tardío tampoco borra la cuota válida ni sobreescribe el evento nuevo.
  assert.equal(store.failCodexFetch('offline', seqSlow, now + 4), false);
  assert.equal(store.summarize('codex', { nowSec: now + 4 }).lastError, null);

  // Un fallo de una lectura nueva conserva las ventanas vigentes y expone el error.
  const seqNew = store.beginCodexFetch();
  assert.equal(store.failCodexFetch('offline', seqNew, now + 5), true);
  const afterErr = store.summarize('codex', { nowSec: now + 5 });
  assert.equal(afterErr.usedPercent, 35);
  assert.equal(afterErr.lastError, 'offline');
});

test('compatibilidad de caché Claude, timestamps en ms y desconexión', () => {
  const now = 1_796_300_000;
  const legacyObj = JSON.stringify({
    observedAt: now - 600,
    windows: [
      { label: '5 h', percent: 92, resetsAt: now + 7200 },
      { label: 'Opus', percent: 70, resetsAt: now + 7200 },
      { label: 'semana', percent: 40, resetsAt: now - 10 },
    ],
  });
  const parsed = parseClaudeCache(legacyObj, now);
  assert.equal(parsed.windows.length, 2);
  assert.equal(parsed.hadExpired, true);

  const store = new QuotaSyncStore(legacyObj, now);
  const s = store.summarize('claude', { nowSec: now });
  assert.equal(s.usedPercent, 92);
  assert.equal(s.stale, true);

  // Si Claude pasa a desconectado, no muestra el porcentaje cacheado.
  store.applyHealth({
    id: 'claude',
    connected: false,
    observedAt: now + 1,
    message: 'Sin sesión iniciada',
    quotaModel: null,
    quotaObservedAt: null,
  });
  const disc = store.summarize('claude', { nowSec: now + 1 });
  assert.equal(disc.status, 'disconnected');
  assert.equal(disc.usedPercent, null);

  assert.equal(normalizeEpochSec(1_796_300_000_000), 1_796_300_000);
  assert.equal(formatPeriodMins(300), 'Ventana de 5 h');
  assert.equal(formatPeriodMins(10080), 'Semana');
});
