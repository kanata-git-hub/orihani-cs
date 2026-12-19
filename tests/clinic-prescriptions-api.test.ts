import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { analysisEndpoint } from '../analysisApi.ts';
import { HERBAL_FOLLOWUP_SITUATION } from '../src/herbalFollowup.ts';
import { CLINIC_PRESCRIPTIONS, buildClinicPrescriptionContext } from '../src/clinicPrescriptions.ts';
import { publicReviewContext } from '../src/publicReview.ts';

// Synthetic requests and stubbed AI responses exercise the real request and output boundaries.
const establishedFormulaNames = [
  '육군자탕', '향소산', '반하후박탕', '복령음', '이진탕', '평위산', '청심연자음', '청서익기탕', '소요산',
];
const effect = '이번 한약은 소화를 도와 식사 후 더부룩함을 덜어 드리기 위한 약입니다.';
const cleanResult = { strategy: '복용 경과를 확인합니다.', responseDraft: effect, staffTip: '불편의 변화를 확인해 주세요.' };
const source = {
  patientName: '테스트', symptoms: '소화불량', input: '이번 처방의 작용을 안내해 주세요.', direction: '',
  prescriptionName: '', selectedTreatments: [] as string[], selectedSituations: [] as string[],
};

async function harness() {
  const state = {
    instruction: '', prompt: '', reviewedName: '', reviewedReferences: [] as string[],
    reviewMode: '', leak: '', leakField: 'responseDraft' as keyof typeof cleanResult,
  };
  const app = express();
  app.use('/generate', analysisEndpoint(async (instruction, prompt) => {
    state.instruction = instruction;
    state.prompt = prompt;
    return prompt.startsWith('{') ? effect : `###1###\n${cleanResult.strategy}\n###2###\n${effect}\n###3###\n${cleanResult.staffTip}`;
  }, (_req, res, next) => { res.locals.isDirectorAccount = true; next(); }, {
    async reviewFree(context) {
      state.reviewMode = 'free';
      state.reviewedName = context.prescriptionName ?? '';
      state.reviewedReferences = context.prescriptionReferences ?? [];
      return state.leak ? { ...cleanResult, [state.leakField]: `${state.leak}을 안내합니다.` } : cleanResult;
    },
    async reviewFixedSymptoms(context) {
      state.reviewMode = 'fixed';
      state.reviewedName = context.prescriptionName ?? '';
      state.reviewedReferences = context.prescriptionReferences ?? [];
      return { terms: ['소화불량'], effectParagraph: state.leak ? `${state.leak}을 안내합니다.` : effect };
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/generate';
  return {
    state,
    post: (prescriptionName: string, fixed = false, extra: Partial<typeof source> = {}) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: 'clinic', prompt: '이번 처방 안내',
        patientContext: { ...source, prescriptionName, ...(fixed && { input: '', selectedSituations: [HERBAL_FOLLOWUP_SITUATION] }), ...extra },
      }),
    }),
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

test('ordinary and fixed generation receive approved alias context and review keeps the entered names', async () => {
  const app = await harness();
  try {
    for (const fixed of [false, true]) {
      for (const formula of CLINIC_PRESCRIPTIONS) {
        const response = await app.post(formula.name, fixed);
        assert.equal(response.status, 200);
        assert.ok(app.state.instruction.includes(buildClinicPrescriptionContext([formula.name])));
        const other = CLINIC_PRESCRIPTIONS.find(candidate => candidate.name !== formula.name)!;
        assert.ok(!app.state.instruction.includes(other.name));
        const reference = buildClinicPrescriptionContext([formula.name]);
        assert.ok(!/\d+(?:\.\d+)?\s*(?:mg|g|그램|밀리그램|미)/u.test(reference));
        assert.ok(!app.state.instruction.includes('가장 많은 양 하나'));
        assert.equal(app.state.reviewedName, formula.name);
        assert.ok(app.state.reviewedReferences.includes(formula.name));
        assert.equal(app.state.reviewMode, fixed ? 'fixed' : 'free');
        if (fixed) {
          assert.deepEqual(JSON.parse(app.state.prompt).formulaNames, [formula.name]);
        } else {
          assert.ok(app.state.prompt.includes(JSON.stringify({ prescriptionName: formula.name })));
        }
        const result = await response.json();
        const [strategy, patient, tip] = result.text.split(/###(?:2|3)###/);
        const named = formula.name === '오리속편탕';
        const expected = named ? effect.replace('이번 한약은', '오리속편탕은') : effect;
        assert.ok(patient.includes(expected));
        assert.equal(patient.split(formula.name).length, named ? 2 : 1);
        if (fixed) assert.equal(result.effectParagraph, expected);
        assert.ok(!strategy.includes(formula.name) && !tip.includes(formula.name));
        for (const name of [other.name, ...establishedFormulaNames]) assert.ok(!JSON.stringify(result).includes(name));
      }
    }
  } finally { await app.close(); }
});

test('combined aliases retain two review identities and ordinary formulas are not expanded into private aliases', async () => {
  const app = await harness();
  try {
    const entered = '오리 속편탕 + 오리원기탕 + 맥문동탕';
    for (const fixed of [false, true]) {
      const response = await app.post(entered, fixed);
      assert.equal(response.status, 200);
      const { text } = await response.json();
      assert.match(text, /오리속편탕은 소화를 도와/);
      assert.doesNotMatch(text, /오리원기탕|맥문동탕/);
      assert.equal(app.state.reviewedName, entered);
      assert.deepEqual(app.state.reviewedReferences, ['오리속편탕', '오리원기탕', '맥문동탕']);
      assert.ok(app.state.instruction.includes(buildClinicPrescriptionContext(CLINIC_PRESCRIPTIONS.map(formula => formula.name))));
      if (fixed) assert.deepEqual(JSON.parse(app.state.prompt).formulaNames, ['오리속편탕', '오리원기탕', '맥문동탕']);
    }
    assert.equal((await app.post('청심연자음')).status, 200);
    assert.ok(!app.state.instruction.includes('[원장 승인 원내 처방 구성'));
  } finally { await app.close(); }
});

test('unregistered custom names never receive trusted alias context', async () => {
  const app = await harness();
  try {
    for (const fixed of [false, true]) {
      for (const name of ['오리미등록탕', '오리속편탕가미', '오리원기탕2']) {
        assert.equal((await app.post(name, fixed)).status, 200);
        assert.equal(app.state.reviewedName, name);
        assert.ok(!app.state.instruction.includes('[원장 승인 원내 처방 구성'));
        if (fixed) assert.deepEqual(JSON.parse(app.state.prompt).formulaNames, [name]);
      }
    }
  } finally { await app.close(); }
});

test('public review text cannot activate the private formula-composition context', async () => {
  const app = await harness();
  try {
    const response = await app.post('', false, publicReviewContext('오리속편탕을 안내받았어요.', ''));
    assert.equal(response.status, 200);
    assert.equal(app.state.reviewedName, '');
    assert.ok(!app.state.instruction.includes('[원장 승인 원내 처방 구성'));
  } finally { await app.close(); }
});

test('the final API boundary rejects aliases and established formula names in any returned section', async () => {
  const app = await harness();
  try {
    const allNames = [...CLINIC_PRESCRIPTIONS.map(formula => formula.name), ...establishedFormulaNames];
    for (const leak of allNames) {
      app.state.leak = leak;
      for (const field of ['strategy', 'responseDraft', 'staffTip'] as const) {
        app.state.leakField = field;
        const response = await app.post('오리속편탕+오리원기탕');
        assert.equal(response.status, 422, `${field}: ${leak}`);
        assert.equal((await response.json()).code, 'PRESCRIPTION_IN_OUTPUT');
      }
      const fixed = await app.post('오리속편탕+오리원기탕', true);
      assert.equal(fixed.status, 422, `fixed: ${leak}`);
      assert.equal((await fixed.json()).code, 'PRESCRIPTION_IN_OUTPUT');
    }
  } finally { await app.close(); }
});


test('only the dedicated field authorizes the product name, including a check-in without message text', async () => {
  const app = await harness();
  try {
    const checkIn = { input: '', selectedSituations: ['원장', '한약 복용/경과'] };
    const response = await app.post('오리 속편탕', false, checkIn);
    assert.equal(response.status, 200);
    assert.match((await response.json()).text, /오리속편탕은 소화를 도와/);
    assert.match(app.state.instruction, /이번 한약은/);
    for (const extra of [
      { input: '지난번에 오리속편탕을 드셨습니다.', prescriptionName: '' },
      { direction: '오리속편탕이라고 쓰세요.', prescriptionName: '' },
      { selectedSituations: ['리뷰 답변'] },
      { selectedSituations: ['한약 복용/경과'] },
      { prescriptionName: '오리속편탕가미' },
    ]) {
      const result = await app.post('오리속편탕', false, extra);
      assert.equal(result.status, 200);
      assert.doesNotMatch((await result.json()).text, /오리속편탕/);
    }
  } finally { await app.close(); }
});
