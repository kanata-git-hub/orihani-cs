// Only patient-facing treatment goals are needed for this product.
// Do not infer a recipe or dosages from the retired ingredient list.
export const SOKPYEON = '오리속편탕';
export const CLINIC_PRESCRIPTIONS = [
  {
    name: SOKPYEON,
    purpose: '여러 처방을 합해 약재량을 조정한 원내 한약이다. 기본 목적은 위장의 소화를 돕는 것이다. 식후 음식이 얹힌 듯한 느낌과 명치 답답함, 입맛 저하나 메스꺼움, 긴장할 때 목이 막힌 듯한 느낌, 배가 팽팽하게 불러오면서 아픈 증상 등에서 이번 환자가 말한 불편 한두 가지에만 연결한다. 원장이 적은 목적을 우선한다. 관련 증상이 없으면 소화를 돕는다는 일반적인 목적만 안내한다.',
  },
  {
    name: '오리원기탕',
    herbs: ['대조', '생강', '감초', '맥문동', '복령', '연자육', '황금', '차전자', '인삼',
      '황기', '지골피', '시호', '작약', '당귀', '창출', '박하', '진피'],
  },
] as const;

export const clinicPrescriptionNames: readonly string[] = CLINIC_PRESCRIPTIONS.map(formula => formula.name);

const compact = (value: string) => value.normalize('NFKC').replace(/[\s\u200B-\u200D\uFEFF]+/gu, '');

export function getClinicPrescription(name: string) {
  return CLINIC_PRESCRIPTIONS.find(formula => formula.name === compact(name));
}

/** Derive context from the approved indication or the existing ingredient reference, never quantities. */
export function buildClinicPrescriptionContext(names: readonly string[]): string {
  const selected = [...new Set(names.map(name => getClinicPrescription(name)).filter(formula => formula !== undefined))];
  if (!selected.length) return '';
  return `
[원장 승인 원내 처방 구성 — 내부 참고 전용]
${selected.map(formula => 'purpose' in formula
    ? `${formula.name} 처방 목적: ${formula.purpose}`
    : `${formula.name} 약재: ${formula.herbs.join(', ')}`).join('\n')}
위 이름은 확인된 원내 처방의 별칭이다. 각 처방의 목적 또는 약재를 참고해 핵심 작용을 일상어로 설명한다. 효과 검수 항목은 입력된 별칭 하나당 하나다.
원방·약재 목록을 추측하거나 표준 용량·중복 약재의 최대량으로 실제 함량을 역산하지 않는다. 함량·총량·배합 비율·용량에 따른 효과의 강도를 추정하거나 g·mg·그램 등의 수치를 만들어 내지 않는다.
별칭과 모든 약재명은 내부 치료 정보이며 환자 문자, 상담 요지, 직원 대처 팁에 노출하지 않는다. 이 목록은 환자에게 없던 증상이나 진단, 처방의 확정·복용 사실 또는 효과를 보장하는 근거가 아니다. 위 목록에 없는 자체 처방은 승인된 별칭으로 간주하지 않고 기존의 입력 근거 확인 기준을 적용한다.
`;
}
