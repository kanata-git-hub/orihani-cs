type Product = { name: string; purpose: string };
type Names = { active: string[]; blocked: string[] };

// Purposes stay in the server process. The authenticated browser receives only
// the two name lists, in memory, so that input and output filters agree.
let products: Product[] = [];
let names: Names = { active: [], blocked: [] };

export function clinicNames(): Readonly<Names> { return names; }

function validNames(value: unknown, limit: number): value is string[] {
  return Array.isArray(value) && value.length <= limit &&
    value.every(name => typeof name === 'string' && /^[가-힣]{2,24}$/u.test(name));
}

export function setClinicNames(value: unknown): void {
  const { active, blocked } = (value ?? {}) as Partial<Names>;
  if (!validNames(active, 2) || !validNames(blocked, 16) ||
      new Set([...active, ...blocked]).size !== active.length + blocked.length) {
    throw new Error('Invalid product name configuration');
  }
  names = { active: [...active], blocked: [...blocked] };
}

// Swap in a validated snapshot after loading the private settings.
// Configuration errors must not include raw values in logs or responses.
export function configureClinicProducts(raw?: string) {
  try {
    const entries = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(entries) || entries.length > 2 || (raw && !entries.length)) throw new Error();
    const next: Product[] = [];
    const blocked: string[] = [];
    for (const entry of entries) {
      if (typeof entry?.purpose !== 'string' || !entry.purpose.trim() ||
          entry.purpose.length > 1200 || /[\x00-\x1f\x7f]/u.test(entry.purpose) ||
          (entry.legacyNames !== undefined && !validNames(entry.legacyNames, 8))) throw new Error();
      next.push({ name: entry.name, purpose: entry.purpose.trim() });
      blocked.push(...(entry.legacyNames ?? []));
    }
    setClinicNames({ active: next.map(item => item.name), blocked });
    products = next;
  } catch {
    throw new Error('Invalid clinic product configuration');
  }
}

const compact = (value: string) => value.normalize('NFKC').replace(/[\s\u200B-\u200D\uFEFF]+/gu, '');

export function getClinicPrescription(name: string) {
  return products.find(formula => formula.name === compact(name));
}

/** Use the approved purposes without ingredients or quantities. */
export function buildClinicPrescriptionContext(names: readonly string[]): string {
  const selected = [...new Set(names.map(name => getClinicPrescription(name)).filter(formula => formula !== undefined))];
  if (!selected.length) return '';
  return `
[원장 승인 원내 처방 구성 — 내부 참고 전용]
${selected.map(formula => `${formula.name} 처방 목적: ${formula.purpose}`).join('\n')}
위 이름은 확인된 원내 처방의 별칭이다. 각 처방의 목적을 참고해 핵심 작용을 일상어로 설명한다. 효과 검수 항목은 입력된 별칭 하나당 하나다.
원방·약재 목록을 추측하거나 표준 용량·중복 약재의 최대량으로 실제 함량을 역산하지 않는다. 함량·총량·배합 비율·용량에 따른 효과의 강도를 추정하거나 g·mg·그램 등의 수치를 만들어 내지 않는다.
별칭과 모든 약재명은 내부 치료 정보이며 환자 문자, 상담 요지, 직원 대처 팁에 노출하지 않는다. 이 목록은 환자에게 없던 증상이나 진단, 처방의 확정·복용 사실 또는 효과를 보장하는 근거가 아니다. 위 목록에 없는 자체 처방은 승인된 별칭으로 간주하지 않고 기존의 입력 근거 확인 기준을 적용한다.
`;
}
