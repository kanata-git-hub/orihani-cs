import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configureClinicProducts, clinicNames, buildClinicPrescriptionContext, getClinicPrescription } from '../src/clinicPrescriptions.ts';
import { findDisclosedPrescription, getEffectPrescriptionNames, getReferencedPrescriptions, inspectSymptomField, isKnownPrescriptionName, namedEffects } from '../src/prescriptionFields.ts';
import { effectReviewFor, IncompleteEffectReview } from '../prescriptionEffectReview.ts';

const examples = [
  { name: '시험가탕', purpose: '가상작용가', legacyNames: ['시험옛환'] },
  { name: '시험나탕', purpose: '가상작용나' },
];
configureClinicProducts(JSON.stringify(examples));
const establishedFormulaNames = ['오령산', '온청음'];

test('configuration is validated atomically and returns only product labels', () => {
  const snapshot = { active: ['시험가탕', '시험나탕'], blocked: ['시험옛환'] };
  assert.deepEqual(clinicNames(), snapshot);
  for (const raw of ['{', 'null', '[]', '[{}]', JSON.stringify([...examples, examples[0]]),
    JSON.stringify([{ ...examples[0], purpose: '' }]), JSON.stringify([{ ...examples[0], name: 'bad' }]),
    JSON.stringify([{ ...examples[0], legacyNames: ['시험가탕'] }]), JSON.stringify([examples[0], examples[0]])]) {
    assert.throws(() => configureClinicProducts(raw), /^Error: Invalid clinic product configuration$/);
    assert.deepEqual(clinicNames(), snapshot);
  }
  assert.equal(getClinicPrescription('시험 나탕')?.purpose, '가상작용나');
  assert.equal(getClinicPrescription('시험 가탕'), getClinicPrescription('시험가탕'));
  assert.equal(getClinicPrescription('시험나탕가미'), undefined);
  assert.equal(getClinicPrescription('시험미등록탕'), undefined);
});

test('aliases work in the prescription field, combinations and message references without expanding review count', () => {
  assert.deepEqual(getEffectPrescriptionNames('', '', '시험가탕 + 시험 나탕 / 오령산'),
    ['시험가탕', '시험나탕', '오령산']);
  assert.deepEqual(getEffectPrescriptionNames('시험가탕을 이번에 드립니다.', '', ''), ['시험가탕']);
  assert.deepEqual(getEffectPrescriptionNames('', '처방명: 시험나탕', ''), ['시험나탕']);
  assert.ok(getReferencedPrescriptions('시험 나탕을 복용했습니다.').includes('시험나탕'));
  assert.equal(isKnownPrescriptionName('시험가탕'), true);
  assert.equal(isKnownPrescriptionName('시험나탕'), true);
  assert.equal(isKnownPrescriptionName('시험미등록탕'), false);
});

test('internal context includes only requested references without doses or reconstructed base formulas', () => {
  const context = buildClinicPrescriptionContext(['시험가탕', '시험 가탕', '미등록처방']);
  assert.match(context, /시험가탕 처방 목적: .*가상작용가/);
  assert.doesNotMatch(context, /시험가탕 약재:|시험옛환|가상작용나/);
  assert.equal(context.split('시험가탕 처방 목적:').length, 2);
  assert.ok(!context.includes('시험나탕'));
  assert.ok(!context.includes('가장 많은 양 하나'));
  assert.ok(!context.includes('중복 약재의 용량을 더하지 않고'));
  for (const name of establishedFormulaNames) assert.ok(!context.includes(name));
  assert.ok(!/\d+(?:\.\d+)?\s*(?:mg|g|그램|밀리그램|미)/u.test(context));
  assert.equal(buildClinicPrescriptionContext(['미등록처방']), '');
});

test('review receives the same purpose context and preserves separate aliases when both are used', () => {
  const review = effectReviewFor('이번 처방의 작용을 안내해 주세요.', '', '시험가탕+시험나탕');
  assert.deepEqual(review.names, ['시험가탕', '시험나탕']);
  const context = buildClinicPrescriptionContext(review.names);
  assert.ok(review.instruction.includes(context));
  assert.ok(context.includes('시험가탕 처방 목적:'));
  assert.ok(context.includes('시험나탕 처방 목적:'));
  assert.ok(!/\d+(?:\.\d+)?\s*(?:mg|g|그램|밀리그램|미)/u.test(context));
});

test('approved aliases can have verified explanations without verbatim employee action input', () => {
  // Synthetic evidence-matching fixture; not a clinical recommendation.
  for (const [name, action] of [['시험가탕', '가상작용가를'], ['시험나탕', '가상작용나를']]) {
    const patientText = `이번 한약은 ${action} 불편을 덜어 줍니다.`;
    const review = effectReviewFor('', '', name);
    const effect = { index: 0, kind: 'explained', action, patientQuote: patientText, sourceQuote: '' };
    assert.deepEqual(review.validate({ formulaEffects: [effect] }, patientText), [patientText]);
    assert.throws(() => review.validate({ formulaEffects: [{ ...effect, kind: 'unidentified', action: '', patientQuote: '', sourceQuote: name }] }, ''),
      (error: unknown) => error instanceof IncompleteEffectReview && error.reason === 'invalid_classification');
  }
});

test('unregistered custom prescriptions still require grounded action evidence', () => {
  const review = effectReviewFor('', '', '시험미등록탕');
  const patientText = '가상작용가를 불편을 덜어 줍니다.';
  assert.throws(() => review.validate({ formulaEffects: [
    { index: 0, kind: 'explained', action: '가상작용가를', patientQuote: patientText, sourceQuote: '' },
  ] }, patientText), (error: unknown) => error instanceof IncompleteEffectReview && error.reason === 'ungrounded_action');
  assert.deepEqual(review.validate({ formulaEffects: [
    { index: 0, kind: 'unidentified', action: '', patientQuote: '', sourceQuote: '시험미등록탕' },
  ] }, ''), []);
  assert.ok(!review.instruction.includes('[원장 승인 원내 처방 구성'));
});

test('aliases and established formula names remain private and are not accepted as symptoms', () => {
  for (const name of establishedFormulaNames) {
    assert.ok(findDisclosedPrescription(`이번 약은 ${name}입니다.`));
  }
  for (const formula of examples) {
    assert.ok(findDisclosedPrescription(`이번 약은 ${formula.name}입니다.`));
    const inspected = inspectSymptomField(`시험항목나, ${formula.name}`);
    assert.equal(inspected.symptoms, '시험항목나');
    assert.deepEqual(inspected.prescriptions, [formula.name]);
    assert.equal(inspected.error, null);
    assert.ok(findDisclosedPrescription(formula.name.split('').join(' ')));
  }
});


test('the approved subject belongs to the entered product and its own cited action', () => {
  const review = effectReviewFor('', '', '시험나탕 + 시험 가탕');
  const other = '첫 번째 한약은 가상작용나를 나타냅니다.';
  const focus = '두 번째 한약은 가상작용가를 나타냅니다.';
  const items = [
    { index: 0, kind: 'explained', action: '가상작용나를', patientQuote: other, sourceQuote: '' },
    { index: 1, kind: 'explained', action: '가상작용가를', patientQuote: focus, sourceQuote: '' },
  ];
  const text = other + ' ' + focus;
  assert.deepEqual(review.validate({ formulaEffects: items }, text), [other, focus]);
  assert.match(review.instruction, /시험나탕의 작용.*첫 번째 한약은/);
  assert.match(review.instruction, /시험가탕의 작용.*두 번째 한약은/);
  assert.throws(() => review.validate({ formulaEffects: [{ ...items[0], patientQuote: text }, items[1]] }, text), IncompleteEffectReview);
  assert.throws(() => review.validate({ formulaEffects: [{ ...items[0], action: '첫 번째 한약은' }, items[1]] }, text), IncompleteEffectReview);
  for (const bad of [focus.replace('두 번째 한약은 ', ''), '다른 약과 달리 ' + focus, focus + ' ' + focus]) {
    assert.throws(() => review.validate({ formulaEffects: [items[0], { ...items[1], patientQuote: bad }] }, other + ' ' + bad), IncompleteEffectReview);
  }
  assert.throws(() => review.validate({ formulaEffects: items.map((item, index) => ({ ...item, index: 1 - index })) }, text), IncompleteEffectReview);
  assert.throws(() => effectReviewFor('지난번 시험가탕은 중단했습니다.', '', '시험가탕').validate({
    formulaEffects: [{ index: 0, kind: 'background', action: '', patientQuote: '', sourceQuote: '지난번 시험가탕은 중단했습니다.' }]
  }, ''), IncompleteEffectReview);
});

test('the retired product label is blocked even if copied from an old draft', () => {
  assert.equal(findDisclosedPrescription('시험 옛환은'), '시험옛환');
  assert.equal(getClinicPrescription('시험옛환'), undefined);
  assert.equal(getClinicPrescription('시험 가탕')?.name, '시험가탕');
});

test('named subjects follow the prescription field alone and are assigned once per product', () => {
  assert.deepEqual(namedEffects('시험 나탕 + 시험나탕'), [
    {name: '시험나탕', subject: '이번 한약은 ', label: '시험나탕은 '},
  ]);
  assert.deepEqual(namedEffects('시험가탕 + 오령산 / 시험 나탕'), [
    {name: '시험가탕', subject: '첫 번째 한약은 ', label: '시험가탕은 '},
    {name: '시험나탕', subject: '두 번째 한약은 ', label: '시험나탕은 '},
  ]);
  assert.deepEqual(namedEffects('시험나탕2 + 시험가탕가미 + 오령산'), []);
});
