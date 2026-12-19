import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { analysisEndpoint } from '../analysisApi.ts';
import { HERBAL_FOLLOWUP_SITUATION } from '../src/herbalFollowup.ts';
import { buildClinicPrescriptionContext } from '../src/clinicPrescriptions.ts';
import { publicReviewContext } from '../src/publicReview.ts';

// Synthetic requests and stubbed AI responses exercise the real request and output boundaries.
const examples = [
  { name: '시험가탕', purpose: '가상작용가', legacyNames: ['시험옛환'] },
  { name: '시험나탕', purpose: '가상작용나' },
];
const establishedFormulaNames = ['오령산', '온청음', '시험옛환'];
const effect = '이번 한약은 가상작용가를 나타냅니다.';
const secondEffect = '이번 한약은 가상작용나를 나타냅니다.';
const cleanResult = { strategy: '복용 경과를 확인합니다.', responseDraft: effect, staffTip: '불편의 변화를 확인해 주세요.' };
const source = {
  patientName: '테스트', symptoms: '시험항목가', input: '이번 처방의 작용을 안내해 주세요.', direction: '',
  prescriptionName: '', selectedTreatments: [] as string[], selectedSituations: [] as string[],
};

async function harness(load = async () => JSON.stringify(examples)) {
  const state = {
    instruction: '', prompt: '', reviewedName: '', reviewedReferences: [] as string[],
    reviewMode: '', reviewedEffect: effect, leak: '', leakField: 'responseDraft' as keyof typeof cleanResult,
  };
  const app = express();
  app.use('/generate', analysisEndpoint(async (instruction, prompt) => {
    state.instruction = instruction;
    state.prompt = prompt;
    return prompt.startsWith('{') ? state.reviewedEffect : `###1###\n${cleanResult.strategy}\n###2###\n${state.reviewedEffect}\n###3###\n${cleanResult.staffTip}`;
  }, (_req, res, next) => { res.locals.isDirectorAccount = true; next(); }, {
    async reviewFree(context) {
      state.reviewMode = 'free';
      state.reviewedName = context.prescriptionName ?? '';
      state.reviewedReferences = context.prescriptionReferences ?? [];
      return state.leak ? { ...cleanResult, [state.leakField]: `${state.leak}을 안내합니다.` } : { ...cleanResult, responseDraft: state.reviewedEffect };
    },
    async reviewFixedSymptoms(context) {
      state.reviewMode = 'fixed';
      state.reviewedName = context.prescriptionName ?? '';
      state.reviewedReferences = context.prescriptionReferences ?? [];
      return { terms: ['시험항목가'], effectParagraph: state.leak ? `${state.leak}을 안내합니다.` : state.reviewedEffect };
    },
  }, load));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/generate';
  return {
    state,
    catalog: () => fetch(url + '/product-names'),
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
      for (const formula of examples) {
        app.state.reviewedEffect = formula.name === '시험나탕' ? secondEffect : effect;
        const response = await app.post(formula.name, fixed);
        assert.equal(response.status, 200);
        assert.ok(app.state.instruction.includes(buildClinicPrescriptionContext([formula.name])));
        const other = examples.find(candidate => candidate.name !== formula.name)!;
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
        const expected = app.state.reviewedEffect.replace('이번 한약은', formula.name + '은');
        assert.ok(patient.includes(expected));
        assert.equal(patient.split(formula.name).length, 2);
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
    for (const reversed of [true, false]) {
      const products = reversed ? ['시험나탕', '시험가탕'] : ['시험가탕', '시험나탕'];
      const entered = products.map(name => name.replace('시험', '시험 ')).join(' + 오령산 + ');
      const expectedNames = [products[0], '오령산', products[1]];
      app.state.reviewedEffect = (reversed ? secondEffect : effect).replace('이번 한약은', '첫 번째 한약은') +
        ' ' + (reversed ? effect : secondEffect).replace('이번 한약은', '두 번째 한약은');
      for (const fixed of [false, true]) {
        const response = await app.post(entered, fixed);
        assert.equal(response.status, 200);
        const { text, effectParagraph } = await response.json();
        const [strategy, patient, tip] = text.split(/###(?:2|3)###/);
        assert.match(patient, /시험가탕은 가상작용가를/);
        assert.match(patient, /시험나탕은 가상작용나를/);
        assert.doesNotMatch(text, /오령산|첫 번째 한약|두 번째 한약/);
        assert.doesNotMatch(strategy + tip, /시험가탕|시험나탕/);
        if (fixed) assert.ok(patient.includes(effectParagraph));
        assert.equal(app.state.reviewedName, entered);
        assert.deepEqual(app.state.reviewedReferences, expectedNames);
        assert.ok(app.state.instruction.includes(buildClinicPrescriptionContext(products)));
        if (fixed) assert.deepEqual(JSON.parse(app.state.prompt).formulaNames, expectedNames);
      }
    }
    app.state.reviewedEffect = effect;
    assert.equal((await app.post('온청음')).status, 200);
    assert.ok(!app.state.instruction.includes('[원장 승인 원내 처방 구성'));
  } finally { await app.close(); }
});

test('unregistered custom names never receive trusted alias context', async () => {
  const app = await harness();
  try {
    for (const fixed of [false, true]) {
      for (const name of ['시험미등록탕', '시험가탕가미', '시험나탕2']) {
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
    const response = await app.post('', false, publicReviewContext('시험가탕을 안내받았어요.', ''));
    assert.equal(response.status, 200);
    assert.equal(app.state.reviewedName, '');
    assert.ok(!app.state.instruction.includes('[원장 승인 원내 처방 구성'));
  } finally { await app.close(); }
});

test('the final API boundary rejects aliases and established formula names in any returned section', async () => {
  const app = await harness();
  try {
    const allNames = [...examples.map(formula => formula.name), ...establishedFormulaNames];
    for (const leak of allNames) {
      app.state.leak = leak;
      for (const field of ['strategy', 'responseDraft', 'staffTip'] as const) {
        app.state.leakField = field;
        const response = await app.post('시험가탕+시험나탕');
        assert.equal(response.status, 422, `${field}: ${leak}`);
        assert.equal((await response.json()).code, 'PRESCRIPTION_IN_OUTPUT');
      }
      const fixed = await app.post('시험가탕+시험나탕', true);
      assert.equal(fixed.status, 422, `fixed: ${leak}`);
      assert.equal((await fixed.json()).code, 'PRESCRIPTION_IN_OUTPUT');
    }
  } finally { await app.close(); }
});


test('only the dedicated field authorizes the product name, including a check-in without message text', async () => {
  const app = await harness();
  try {
    const checkIn = { input: '', selectedSituations: ['원장', '한약 복용/경과'] };
    const response = await app.post('시험 가탕', false, checkIn);
    assert.equal(response.status, 200);
    assert.match((await response.json()).text, /시험가탕은 가상작용가를/);
    assert.match(app.state.instruction, /이번 한약은/);
    for (const extra of [
      { input: '지난번에 시험가탕을 드셨습니다.', prescriptionName: '' },
      { direction: '시험가탕이라고 쓰세요.', prescriptionName: '' },
      { selectedSituations: ['리뷰 답변'] },
      { selectedSituations: ['한약 복용/경과'] },
      { prescriptionName: '시험가탕가미' },
    ]) {
      const result = await app.post('시험가탕', false, extra);
      assert.equal(result.status, 200);
      assert.doesNotMatch((await result.json()).text, /시험가탕/);
    }
  } finally { await app.close(); }
});

test('a stale or indirect mention cannot expose the second product, and both requested labels need their own sentence', async () => {
  const app = await harness();
  try {
    app.state.reviewedEffect = secondEffect;
    const direct = await app.post('시험 나탕', false, { input: '', selectedSituations: ['원장', '한약 복용/경과'] });
    assert.equal(direct.status, 200);
    assert.match((await direct.json()).text, /시험나탕은 가상작용나를/);
    for (const extra of [
      { prescriptionName: '', input: '지난번에 시험나탕을 드셨습니다.' },
      { prescriptionName: '', direction: '시험나탕으로 표기해 주세요.' },
      { selectedSituations: ['리뷰 답변'] },
      { selectedSituations: ['한약 복용/경과'] },
      { prescriptionName: '시험나탕가미' },
    ]) {
      const hidden = await app.post('시험나탕', false, extra);
      assert.equal(hidden.status, 200);
      assert.doesNotMatch((await hidden.json()).text, /시험나탕/);
    }
    app.state.reviewedEffect = secondEffect.replace('이번 한약은', '첫 번째 한약은');
    for (const fixed of [true, false]) {
      const response = await app.post('시험나탕 + 시험가탕', fixed);
      assert.equal(response.status, 503);
      assert.equal((await response.json()).code, 'EFFECT_REVIEW_INCOMPLETE');
    }
  } finally { await app.close(); }
});

test('authenticated product metadata contains names only and is not cacheable', async () => {
  const app = await harness();
  try {
    const response = await app.catalog();
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') || '', /no-store/);
    assert.deepEqual(await response.json(), { active: ['시험가탕', '시험나탕'], blocked: ['시험옛환'] });
    assert.equal(app.state.prompt, '');
  } finally { await app.close(); }
});

test('product metadata cannot be fetched anonymously', async () => {
  const app = express();
  let loads = 0;
  app.use('/generate', analysisEndpoint(async () => '', undefined, undefined, async () => {
    loads++;
    return JSON.stringify(examples);
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/generate/product-names';
    const response = await fetch(url);
    assert.equal(response.status, 401);
    assert.equal(loads, 0);
    assert.doesNotMatch(await response.text(), /시험가탕|시험나탕|시험옛환|가상작용/);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('settings are loaded on demand and transient failures do not interrupt unrelated messages', async () => {
  let loads = 0;
  let available = false;
  const app = await harness(async () => {
    loads++;
    if (!available) throw new Error('synthetic-private-record');
    return JSON.stringify(examples);
  });
  try {
    const ordinary = { input: '예약을 변경하고 싶습니다.', selectedSituations: ['예약 변경/취소'] };
    assert.equal((await app.post('', false, ordinary)).status, 200);
    assert.equal(loads, 0);
    const catalog = await app.catalog();
    assert.equal(catalog.status, 503);
    assert.doesNotMatch(await catalog.text(), /synthetic-private-record|시험가탕|가상작용/);
    const unavailable = await app.post('시험가탕');
    assert.equal(unavailable.status, 503);
    assert.doesNotMatch(await unavailable.text(), /synthetic-private-record|시험가탕|가상작용/);
    assert.equal((await app.post('', false, { selectedSituations: ['한약 복용/경과'] })).status, 200);
    assert.equal((await app.post('', false, ordinary)).status, 200);
    assert.equal((await app.post('오령산')).status, 200);
    assert.equal(loads, 4);
    available = true;
    const retried = await app.post('시험가탕');
    assert.equal(retried.status, 200);
    assert.match((await retried.json()).text, /시험가탕은 가상작용가를/);
    assert.equal(loads, 5);
  } finally { await app.close(); }
});
