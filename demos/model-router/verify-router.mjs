import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { createRouter, createStaticProvider } from './.build/router-sdk.mjs';

// Fictional fixtures, executed against the actual SDK. No model API calls.
const model = (id, provider, latency, capabilities = ['reasoning', 'tool-calling', 'streaming']) => ({
  id, provider, model: id, type: 'self-hosted', kind: 'self-hosted', capabilities,
  tier: 'balanced', contextWindow: 8192, enabled: true, latencyClass: latency,
  health: { status: 'ok', successRate: 1 },
  cost: { inputPer1M: 0, outputPer1M: 0, estimated: true },
});
const a = model('demo/primary', 'demo-a', 'low');
const b = model('demo/fallback', 'demo-b', 'medium');
const c = model('demo/no-tools', 'demo-c', 'low', ['reasoning']);
const request = { messages: [{ role: 'user', content: 'Plan a change that can use a tool.' }], tools: [{}], route: { task: 'plan', quality: 'balanced', explain: true }, stream: false };
function make(mode) {
  return createRouter({ providers: [
    createStaticProvider('demo-a', [a], mode === 'success' ? {} : { failTimes: 1, errorCode: mode === 'final' ? 'AR_PROVIDER_AUTH_FAILED' : 'AR_PROVIDER_TIMEOUT' }),
    createStaticProvider('demo-b', [b], mode === 'exhausted' ? { failTimes: 1, errorCode: 'AR_PROVIDER_TIMEOUT' } : {}),
    createStaticProvider('demo-c', [c]),
  ], policy: { maxFallbacks: 1 } });
}
const decision = await make('success').evaluate(request);
assert.equal(decision.candidates.find(x => x.modelId === c.id).skipped, true);
assert.match(decision.candidates.find(x => x.modelId === c.id).skippedReason, /tool-calling/);
assert.equal(decision.candidates[0].modelId, a.id);
const success = await make('success').chat(request);
const fallback = await make('fallback').chat(request);
const final = await make('final').chat(request);
const exhausted = await make('exhausted').chat(request);
const stream = await make('fallback').chat({ ...request, stream: true });
const noCandidate = await createRouter({ providers: [createStaticProvider('demo-c', [c])] }).chat(request);
assert.equal(success.routerTrace.status, 'success');
assert.equal(success.routerTrace.attempts.length, 1);
assert.equal(fallback.routerTrace.status, 'fallback_success');
assert.deepEqual(fallback.routerTrace.attempts.map(x => x.status), ['failed', 'success']);
assert.equal(fallback.routerTrace.attempts[0].errorCode, 'AR_PROVIDER_TIMEOUT');
assert.equal(final.routerTrace.status, 'failed');
assert.equal(final.routerTrace.attempts.length, 1);
assert.equal(exhausted.routerTrace.status, 'failed');
assert.equal(exhausted.routerTrace.attempts.length, 2);
assert.equal(exhausted.response.content, '');
assert.equal(stream.routerTrace.attempts.length, 1);
assert.ok(stream.routerTrace.notes.includes('fallback disabled: stream mode'));
assert.equal(noCandidate.response.raw.error, 'AR_NO_CANDIDATE');
function compact(r) { return { status: r.routerTrace.status, chosenModel: r.routerTrace.chosenModel ?? null, attempts: r.routerTrace.attempts.map(({ attemptNo, modelId, status, errorCode, errorType }) => ({ attemptNo, modelId, status, ...(errorCode ? { errorCode, errorType } : {}) })), notes: r.routerTrace.notes ?? [] }; }
const report = { sourceCommit: '32ef6ed9de87832bdbd2cd932d5e6d3af987fab1', simulation: true, networkCalls: false, modelIdsAreFictional: true, cacheConfigured: false, request, candidateOrder: decision.candidates.map(({ modelId, skipped, skippedReason }) => ({ modelId, skipped, ...(skippedReason ? { skippedReason } : {}) })), cases: { success: compact(success), fallback: compact(fallback), final: compact(final), exhausted: compact(exhausted), stream: compact(stream), noCandidate: compact(noCandidate) }, note: 'Routing logic executed against SDK source with static providers. Not live model performance, cost, latency, or quality data.' };
await writeFile(new URL('./verified-traces.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ passed: true, cases: Object.keys(report.cases), candidateOrder: report.candidateOrder, fallback: report.cases.fallback }, null, 2));
