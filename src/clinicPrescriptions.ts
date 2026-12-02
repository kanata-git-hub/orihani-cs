/**
 * Internal ingredient names from the 한약환자관리 spreadsheet's 약재 tab.
 * Source: https://docs.google.com/spreadsheets/d/1Nz9rBTwGYog-HEPPUyX5YsNnKvWBW5B9E7LADKMVZ48/edit#gid=1824216982
 * Verified 2026-12-03: ex7 rows 1041-1059; ex8 rows 1060-1076, column C only.
 * Keep amounts, totals and ratios out of this reference and all model context.
 */
export const CLINIC_PRESCRIPTIONS = [
  {
    name: '오리속편환',
    herbs: ['대조', '생강', '감초', '인삼', '반하', '창출', '복령', '진피', '후박', '소엽',
      '향부자', '지실', '맥문동', '연자육', '황금', '차전자', '황기', '지골피', '갱미'],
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

/** Include only the referenced clinic aliases and ingredient names, without amounts. */
export function buildClinicPrescriptionContext(names: readonly string[]): string {
  const selected = [...new Set(names.map(name => getClinicPrescription(name)).filter(formula => formula !== undefined))];
  if (!selected.length) return '';
  return `
[원장 승인 원내 처방 구성 — 내부 참고 전용]
기준은 한약환자관리 시트의 약재 목록이며, 아래에는 약재 종류만 제공한다.
${selected.map(formula => `${formula.name} 약재: ${formula.herbs.join(', ')}`).join('\n')}
위 이름은 약재 종류가 확인된 원내 처방의 별칭이다. 이름만 보고 식별 불가한 자체 처방으로 취급하지 않는다. 각 처방에 실제로 포함된 약재를 내부 참고로 삼아, 이번 안내에 필요한 핵심 작용을 환자가 알아들을 일상어로 자연스럽게 연결한다. 약재마다 별도 문장을 나열하지 않는다. 효과 검수 항목은 입력된 별칭 하나당 하나이며, 약재 수만큼 늘리지 않는다.
기존 원방들의 단순 합방으로 치환하거나 목록에 없는 약재를 보충하지 않는다. 약재별 함량·총량·배합 비율·복용량은 이 자료에 제공하지 않는다. 원방의 표준 용량이나 중복 약재의 최대량으로 함량을 재구성하지 않는다. 함량, 증량·감량 여부, 배합 비율 또는 용량에 따른 효과의 강도를 추정하지 않는다. 환자 문자, 상담 요지, 직원 대처 팁에 이 원내 처방의 함량·총량·배합 비율을 쓰거나 g·mg·그램 등의 수치를 만들어 내지 않는다.
별칭과 모든 약재명은 내부 치료 정보이며 환자 문자, 상담 요지, 직원 대처 팁에 노출하지 않는다. 이 목록은 환자에게 없던 증상이나 진단, 처방의 확정·복용 사실 또는 효과를 보장하는 근거가 아니다. 위 목록에 없는 자체 처방은 승인된 별칭으로 간주하지 않고 기존의 입력 근거 확인 기준을 적용한다.
`;
}

