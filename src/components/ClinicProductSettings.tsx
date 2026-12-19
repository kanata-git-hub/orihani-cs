import React, { useState } from 'react';
import { authFetch } from '../authFetch';

const endpoint = '/api/clinic-product-settings';
const emptyRow = { name: '', previous: '', purpose: '' };
type Row = typeof emptyRow;
type Product = { name: string; legacyNames?: string[]; purpose: string };
const input = 'mt-1 block w-full rounded-xl border border-[#552c24]/20 bg-white p-3 text-base font-normal focus:ring-2 focus:ring-[#ffcd4a] outline-none';

async function readSettings(response: Response) {
  if (!response.ok) throw new Error();
  const data = await response.json();
  if (typeof data?.version !== 'string' || !Array.isArray(data.products) || data.products.length > 2) throw new Error();
  const rows = data.products.map((product: Product) => {
    if (typeof product?.name !== 'string' || typeof product.purpose !== 'string' ||
      (product.legacyNames !== undefined && (!Array.isArray(product.legacyNames) ||
        !product.legacyNames.every(name => typeof name === 'string')))) throw new Error();
    return { name: product.name, previous: product.legacyNames?.join(', ') ?? '', purpose: product.purpose };
  });
  return { version: data.version as string, rows: rows as Row[] };
}

export function ClinicProductSettings() {
  const [saved, setSaved] = useState<{version: string; rows: Row[]} | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState<'load' | 'save' | null>(null);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const refresh = async () => {
    if (busy) return;
    setBusy('load');
    setError('');
    setSuccess(false);
    try {
      const settings = await readSettings(await authFetch(endpoint, { cache: 'no-store' }));
      setSaved(settings);
      setRows(settings.rows.length ? settings.rows : [emptyRow]);
      setConflict(false);
    } catch {
      setError('설정을 불러오지 못했습니다. 관리자 계정과 연결 상태를 확인한 뒤 다시 시도해 주세요.');
    } finally {
      setBusy(null);
    }
  };

  const change = (next: Row[]) => {
    setRows(next);
    setSuccess(false);
    setError('');
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || conflict || !saved) return;
    const products = rows.map(row => ({
      name: row.name.trim(),
      legacyNames: row.previous.split(',').map(value => value.trim()).filter(Boolean),
      purpose: row.purpose.trim().replace(/[\r\n\t]+/g, ' '),
    }));
    const names = products.flatMap(product => [product.name, ...product.legacyNames]);
    if (products.some(p => !p.purpose || p.legacyNames.length > 8) ||
        names.some(name => !/^[가-힣]{2,24}$/u.test(name)) || new Set(names).size !== names.length) {
      setError('이름은 중복 없이 한글 2~24자로 적고, 이전 이름은 한약별로 최대 8개까지 입력하세요. 처방 목적도 입력해 주세요.');
      return;
    }
    setBusy('save');
    setError('');
    setSuccess(false);
    try {
      const response = await authFetch(endpoint, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ products, version: saved.version }),
      });
      if (response.status === 409) {
        setConflict(true);
        setError('다른 곳에서 설정이 변경되어 저장하지 않았습니다. 입력한 내용을 복사해 둔 뒤 최신 설정을 불러오세요.');
        return;
      }
      // Refresh both fields and version from the server's committed snapshot.
      const settings = await readSettings(response);
      if (!settings.version || settings.rows.length !== products.length) throw new Error();
      setSaved(settings);
      setRows(settings.rows);
      setSuccess(true);
    } catch {
      setError('저장 결과를 확인하지 못했습니다. 입력 내용과 연결 상태를 확인해 주세요.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <details className="rounded-[28px] border border-[#552c24]/10 bg-white px-5 shadow-sm sm:px-8"
      onToggle={event => { if (event.currentTarget.open && !saved) void refresh(); }}>
      <summary className="cursor-pointer py-5 text-lg font-bold">원내 한약 설명 설정</summary>
      <form onSubmit={save} autoComplete="off" aria-busy={!!busy} className="space-y-4 pb-6">
        {busy === 'load' && <p role="status">설정을 불러오는 중입니다.</p>}
        {saved && rows.map((row, index) => {
          const update = (patch: Partial<Row>) => change(rows.map((item, i) => i === index ? { ...item, ...patch } : item));
          return (
            <fieldset key={index} disabled={!!busy} className="min-w-0 space-y-3 border-t border-[#552c24]/10 text-sm font-bold">
              <legend className="pr-3">한약 {index + 1}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <label>이름
                  <input value={row.name} readOnly={conflict} required maxLength={24} className={input} onChange={e => update({ name: e.target.value })} />
                </label>
                <label>이전 이름 (선택, 쉼표로 구분)
                  <input value={row.previous} readOnly={conflict} className={input} onChange={e => update({ previous: e.target.value })} />
                </label>
              </div>
              <label className="block">처방 목적
                <textarea value={row.purpose} readOnly={conflict} required rows={3} maxLength={1200} className={input} onChange={e => update({ purpose: e.target.value })} />
              </label>
            </fieldset>
          );
        })}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {success && <p role="status" className="text-sm text-green-800">원내 한약 설명을 저장했습니다.</p>}
        <div className="flex flex-wrap items-center gap-3 text-sm font-bold">
          {(!saved || conflict) && !busy && <button type="button" onClick={refresh} className="min-h-11 rounded-xl border px-4">
            {conflict ? '입력값을 버리고 최신 설정 불러오기' : '다시 불러오기'}
          </button>}
          {saved && !conflict && <>
            {rows.length < 2 && <button type="button" disabled={!!busy} onClick={() => change([...rows, emptyRow])} className="min-h-11 rounded-xl border px-4">한약 추가</button>}
            {rows.length === 2 && saved.rows.length < 2 && <button type="button" disabled={!!busy} onClick={() => change(rows.slice(0, 1))} className="min-h-11 rounded-xl border px-4">추가 취소</button>}
            <button type="submit" disabled={!!busy} className="ml-auto min-h-11 rounded-xl bg-[#ffcd4a] px-6 disabled:opacity-50">
              {busy === 'save' ? '저장 중…' : '설정 저장'}
            </button>
          </>}
        </div>
      </form>
    </details>
  );
}
