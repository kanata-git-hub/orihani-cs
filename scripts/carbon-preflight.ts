import assert from 'node:assert/strict';
import { REVIEW_MODEL, reviewFree, reviewFixedSymptoms } from '../reviewPatientMessage.ts';

export async function runCarbonPreflight() {
  // Temporary migration gate. No server listens until both real provider calls pass.
  // Inputs are synthetic and results stay in memory; never log text or credentials.
  const started = Date.now();
  const request = globalThis.fetch;
  let passed = 0;
  const calls: { modelVersion: string; finishReason: string; status: number;
    elapsedMs: number; promptTokens?: number; outputTokens?: number; thinkingTokens?: number }[] = [];
  const report = (ok: boolean) => JSON.stringify({
    event: 'carbon_preflight', requestedModel: REVIEW_MODEL, ok, passed,
    total: 2, elapsedMs: Date.now() - started, calls,
  });
  // Remain below the standard Cloud Run startup probe window, including startup time.
  const deadline = setTimeout(() => {
    console.error(report(false));
    process.exit(1);
  }, 210_000);

  const input = {
    patientName: '검증용 가상환자', symptoms: '', prescriptionName: '',
    input: '검증용 가상환자가 예약 시간을 문의했습니다. 예약은 오후 3시로 확정되어 있습니다.',
    direction: '', selectedTreatments: [], selectedSituations: [],
  };

  try {
    assert.ok(process.env.GEMINI_API_KEY);
    assert.equal(REVIEW_MODEL, 'gemini-4-carbon');
    globalThis.fetch = async (url, options) => {
      assert.equal(String(url), 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-carbon:generateContent');
      const callStarted = Date.now();
      const response = await request(url, options);
      const body = await response.clone().json();
      const modelVersion = typeof body.modelVersion === 'string' && /^[a-z0-9.-]{1,80}$/.test(body.modelVersion)
        ? body.modelVersion : 'INVALID_MODEL_ID';
      const finishReason = body.candidates?.[0]?.finishReason;
      const numeric = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
      calls.push({ modelVersion, finishReason: typeof finishReason === 'string' && /^[A-Z_]{1,50}$/.test(finishReason)
        ? finishReason : 'INVALID_FINISH_REASON', status: response.status, elapsedMs: Date.now() - callStarted,
        promptTokens: numeric(body.usageMetadata?.promptTokenCount),
        outputTokens: numeric(body.usageMetadata?.candidatesTokenCount),
        thinkingTokens: numeric(body.usageMetadata?.thoughtsTokenCount),
      });
      assert.equal(response.status, 200);
      assert.match(modelVersion, /^gemini-4-carbon(?:-[\w.-]+)?$/);
      assert.equal(finishReason, 'STOP');
      return response;
    };
    await Promise.all([
      (async () => {
        const result = await reviewFree(input, {
          strategy: '속마음: 예약 시각을 문의했습니다.\n\n가이드: 확정된 오후 3시 예약을 안내합니다.',
          responseDraft: '안녕하세요. 예약은 오후 3시로 확정되어 있습니다.',
          staffTip: '거절 시: 시간 변경을 원하시면 희망 시간을 여쭙습니다.\n\n핵심: 오후 3시 예약이 확정되어 있습니다.',
        });
        for (const field of ['strategy', 'responseDraft', 'staffTip'] as const) {
          assert.equal(typeof result[field], 'string');
          assert.ok(result[field].trim());
        }
        assert.match(result.responseDraft, /오후\s*3\s*시/);
        assert.doesNotMatch(result.responseDraft, /미정|취소|확정되지|정해지지/);
        passed++;
      })(),
      (async () => {
        const result = await reviewFixedSymptoms({ ...input, symptoms: '어깨 결림, 속 더부룩함',
          input: '', selectedTreatments: ['한약'], selectedSituations: ['일반한약 첫 15일 마무리 안내'] },
        '안녕하세요. 어깨 결림과 속 더부룩함의 최근 상태를 확인하려고 연락드립니다.');
        assert.deepEqual(result.terms, ['어깨 결림', '속 더부룩함']);
        assert.equal(result.effectParagraph, '');
        passed++;
      })(),
    ]);
    console.log(report(true));
  } catch {
    console.error(report(false));
    throw new Error('CARBON_PREFLIGHT_FAILED');
  } finally {
    globalThis.fetch = request;
    clearTimeout(deadline);
  }
}
