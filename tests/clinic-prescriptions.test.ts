import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLINIC_PRESCRIPTIONS, buildClinicPrescriptionContext, getClinicPrescription } from '../src/clinicPrescriptions.ts';
import { findDisclosedPrescription, getEffectPrescriptionNames, getReferencedPrescriptions, inspectSymptomField, isKnownPrescriptionName } from '../src/prescriptionFields.ts';
import { effectReviewFor, IncompleteEffectReview } from '../prescriptionEffectReview.ts';

// These names remain private independently of the clinic's current ingredient reference.
const establishedFormulaNames = [
  '육군자탕', '향소산', '반하후박탕', '복령음', '이진탕', '평위산', '청심연자음', '청서익기탕', '소요산',
];

test('clinic aliases use the current purpose or ingredients without quantities', () => {
  const sokpyeon = getClinicPrescription('오리속편탕');
  const wongi = getClinicPrescription('오리원기탕');
  assert.ok(sokpyeon && 'purpose' in sokpyeon && !('herbs' in sokpyeon));
  assert.match(sokpyeon.purpose, /소화/);
  assert.ok(wongi && 'herbs' in wongi);
  assert.deepEqual(wongi?.herbs,
    ['대조', '생강', '감초', '맥문동', '복령', '연자육', '황금', '차전자', '인삼', '황기', '지골피', '시호', '작약', '당귀', '창출', '박하', '진피']);
  assert.equal(wongi?.herbs.length, 17);
  assert.ok(wongi?.herbs.some(herb => herb === '대조'));
  assert.ok(!wongi?.herbs.some(herb => ['황백', '오미자'].includes(herb)));
  for (const formula of CLINIC_PRESCRIPTIONS) {
    if (!('herbs' in formula)) continue;
    assert.equal(new Set(formula.herbs).size, formula.herbs.length);
    assert.ok(formula.herbs.every(herb => typeof herb === 'string' && !/\d/u.test(herb)));
  }
  assert.equal(getClinicPrescription('오리 속편탕'), getClinicPrescription('오리속편탕'));
  assert.equal(getClinicPrescription('오리원기탕가미'), undefined);
  assert.equal(getClinicPrescription('오리미등록탕'), undefined);
});

test('aliases work in the prescription field, combinations and message references without expanding review count', () => {
  assert.deepEqual(getEffectPrescriptionNames('', '', '오리속편탕 + 오리 원기탕 / 맥문동탕'),
    ['오리속편탕', '오리원기탕', '맥문동탕']);
  assert.deepEqual(getEffectPrescriptionNames('오리속편탕을 이번에 드립니다.', '', ''), ['오리속편탕']);
  assert.deepEqual(getEffectPrescriptionNames('', '처방명: 오리원기탕', ''), ['오리원기탕']);
  assert.ok(getReferencedPrescriptions('오리 원기탕을 복용했습니다.').includes('오리원기탕'));
  assert.equal(isKnownPrescriptionName('오리속편탕'), true);
  assert.equal(isKnownPrescriptionName('오리원기탕'), true);
  assert.equal(isKnownPrescriptionName('오리미등록탕'), false);
});

test('internal context includes only requested references without doses or reconstructed base formulas', () => {
  const context = buildClinicPrescriptionContext(['오리속편탕', '오리 속편탕', '미등록처방']);
  assert.match(context, /오리속편탕 처방 목적: .*소화/);
  assert.doesNotMatch(context, /오리속편탕 약재:|차전자|연자육/);
  assert.equal(context.split('오리속편탕 처방 목적:').length, 2);
  assert.ok(!context.includes('오리원기탕 약재:'));
  assert.ok(!context.includes('가장 많은 양 하나'));
  assert.ok(!context.includes('중복 약재의 용량을 더하지 않고'));
  for (const name of establishedFormulaNames) assert.ok(!context.includes(name));
  assert.ok(!/\d+(?:\.\d+)?\s*(?:mg|g|그램|밀리그램|미)/u.test(context));
  assert.equal(buildClinicPrescriptionContext(['미등록처방']), '');
});

test('review receives the same purpose and ingredient context and preserves separate aliases when both are used', () => {
  const review = effectReviewFor('이번 처방의 작용을 안내해 주세요.', '', '오리속편탕+오리원기탕');
  assert.deepEqual(review.names, ['오리속편탕', '오리원기탕']);
  const context = buildClinicPrescriptionContext(review.names);
  assert.ok(review.instruction.includes(context));
  assert.ok(context.includes('오리속편탕 처방 목적:'));
  assert.ok(context.includes('오리원기탕 약재:'));
  assert.ok(!/\d+(?:\.\d+)?\s*(?:mg|g|그램|밀리그램|미)/u.test(context));
});

test('approved aliases can have verified explanations without verbatim employee action input', () => {
  // Synthetic evidence-matching fixture; not a clinical recommendation.
  const patientText = '이번 한약은 소화 기능을 도와 불편을 덜어 줍니다.';
  for (const name of ['오리속편탕', '오리원기탕']) {
    const review = effectReviewFor('', '', name);
    const effect = { index: 0, kind: 'explained', action: '소화 기능을 도와', patientQuote: patientText, sourceQuote: '' };
    assert.deepEqual(review.validate({ formulaEffects: [effect] }, patientText), [patientText]);
    assert.throws(() => review.validate({ formulaEffects: [{ ...effect, kind: 'unidentified', action: '', patientQuote: '', sourceQuote: name }] }, ''),
      (error: unknown) => error instanceof IncompleteEffectReview && error.reason === 'invalid_classification');
  }
});

test('unregistered custom prescriptions still require grounded action evidence', () => {
  const review = effectReviewFor('', '', '오리미등록탕');
  const patientText = '소화 기능을 도와 불편을 덜어 줍니다.';
  assert.throws(() => review.validate({ formulaEffects: [
    { index: 0, kind: 'explained', action: '소화 기능을 도와', patientQuote: patientText, sourceQuote: '' },
  ] }, patientText), (error: unknown) => error instanceof IncompleteEffectReview && error.reason === 'ungrounded_action');
  assert.deepEqual(review.validate({ formulaEffects: [
    { index: 0, kind: 'unidentified', action: '', patientQuote: '', sourceQuote: '오리미등록탕' },
  ] }, ''), []);
  assert.ok(!review.instruction.includes('[원장 승인 원내 처방 구성'));
});

test('aliases and established formula names remain private and are not accepted as symptoms', () => {
  for (const name of establishedFormulaNames) {
    assert.ok(findDisclosedPrescription(`이번 약은 ${name}입니다.`));
  }
  for (const formula of CLINIC_PRESCRIPTIONS) {
    assert.ok(findDisclosedPrescription(`이번 약은 ${formula.name}입니다.`));
    const inspected = inspectSymptomField(`피로, ${formula.name}`);
    assert.equal(inspected.symptoms, '피로');
    assert.deepEqual(inspected.prescriptions, [formula.name]);
    assert.equal(inspected.error, null);
    assert.ok(findDisclosedPrescription(formula.name.split('').join(' ')));
  }
});


test('the approved subject belongs to the entered product and its own cited action', () => {
  const review = effectReviewFor('', '', '오리원기탕 + 오리 속편탕');
  const other = '기운을 보충하도록 돕습니다.';
  const focus = '이번 한약은 소화 기능을 도와 더부룩함을 덜어 드리려는 약입니다.';
  const items = [
    { index: 0, kind: 'explained', action: '기운을 보충', patientQuote: other, sourceQuote: '' },
    { index: 1, kind: 'explained', action: '소화 기능을 도와', patientQuote: focus, sourceQuote: '' },
  ];
  const text = other + ' ' + focus;
  assert.deepEqual(review.validate({ formulaEffects: items }, text), [other, focus]);
  for (const bad of [focus.replace('이번 한약은 ', ''), '다른 약과 달리 ' + focus, focus + ' ' + focus]) {
    assert.throws(() => review.validate({ formulaEffects: [items[0], { ...items[1], patientQuote: bad }] }, other + ' ' + bad), IncompleteEffectReview);
  }
  assert.throws(() => review.validate({ formulaEffects: items.map((item, index) => ({ ...item, index: 1 - index })) }, text), IncompleteEffectReview);
  assert.throws(() => effectReviewFor('지난번 오리속편탕은 중단했습니다.', '', '오리속편탕').validate({
    formulaEffects: [{ index: 0, kind: 'background', action: '', patientQuote: '', sourceQuote: '지난번 오리속편탕은 중단했습니다.' }]
  }, ''), IncompleteEffectReview);
});

test('the retired product label is blocked even if copied from an old draft', () => {
  assert.equal(findDisclosedPrescription('오리 속편환은'), '오리속편환');
  assert.equal(getClinicPrescription('오리속편환'), undefined);
  assert.equal(getClinicPrescription('오리 속편탕')?.name, '오리속편탕');
});
