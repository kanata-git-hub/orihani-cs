import express, { type RequestHandler, type ErrorRequestHandler } from 'express';
import { GoogleAuth } from 'google-auth-library';
import { FIRESTORE_DOCUMENTS, requireUser } from './serverSecurity.ts';

type Entry = { name: string; purpose: string; legacyNames?: string[] };
type Settings = { products: Entry[]; version: string };
type Store = { read(): Promise<Settings>; save(data: Settings): Promise<Settings> };
const path = FIRESTORE_DOCUMENTS + '/clinic_settings/message_products';
const client = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/datastore'] });
const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/;
const invalid = () => new Error('INVALID_SETTINGS');

function validate(input: unknown): Settings {
  const { products, version } = (input ?? {}) as Partial<Settings>;
  if (typeof version !== 'string' || (version !== '' && !timestamp.test(version)) ||
      !Array.isArray(products) || !products.length || products.length > 2) throw invalid();
  const used = new Set<string>();
  const check = (name: string) => {
    if (typeof name !== 'string' || !/^[가-힣]{2,24}$/u.test(name) || used.has(name)) throw invalid();
    used.add(name);
    return name;
  };
  return { version, products: products.map(p => {
    if (typeof p?.purpose !== 'string' || !p.purpose.trim() || p.purpose.length > 1200 ||
        /[\x00-\x1f\x7f]/u.test(p.purpose) ||
        (p.legacyNames !== undefined && (!Array.isArray(p.legacyNames) || p.legacyNames.length > 8))) throw invalid();
    return { name: check(p.name), purpose: p.purpose.trim(), legacyNames: (p.legacyNames ?? []).map(check) };
  }) };
}

type Document = { fields?: { products?: { stringValue?: string } }; updateTime?: string };
function decode(doc: Document): Settings {
  if (!doc.updateTime || !doc.fields?.products?.stringValue) throw invalid();
  return validate({ products: JSON.parse(doc.fields.products.stringValue), version: doc.updateTime });
}

// Fixed, server-only document. No patient or account data, service account keys
// or caller-supplied document paths. Every write requires a version precondition.
const store: Store = {
  async read() {
    const { data, status } = await client.request<Document>({
      url: path, method: 'GET', timeout: 6000, retry: false,
      validateStatus: status => status === 200 || status === 404,
    });
    if (status === 404) return { products: [], version: '' };
    return decode(data);
  },
  async save({ products, version }) {
    const precondition = version ? 'currentDocument.updateTime=' + encodeURIComponent(version) : 'currentDocument.exists=false';
    const { data, status } = await client.request<Document>({
      url: path + '?updateMask.fieldPaths=products&' + precondition, method: 'PATCH',
      data: { fields: { products: { stringValue: JSON.stringify(products) } } },
      timeout: 6000, retry: false, validateStatus: status => [200, 400, 409, 412].includes(status),
    });
    if (status !== 200) throw new Error('CONFLICT');
    return decode(data);
  },
};

export async function loadProductSettings(): Promise<string> {
  const { products } = await store.read();
  return products.length ? JSON.stringify(products) : (process.env.CLINIC_PRODUCT_PURPOSES ?? '');
}

export function productSettingsEndpoint(authenticate: RequestHandler = requireUser, storage = store) {
  const router = express.Router();
  router.use(authenticate, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (res.locals.isOwner !== true) { res.status(403).json({ error: '관리자만 설정할 수 있습니다.' }); return; }
    next();
  });
  const unavailable = { error: '원내 설정에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.' };
  router.get('/', async (_req, res) => {
    try { res.json(await storage.read()); }
    catch { res.status(503).json(unavailable); }
  });
  router.put('/', express.json({ limit: '16kb', inflate: false }), async (req, res) => {
    let settings: Settings;
    try { settings = validate(req.body); }
    catch { res.status(400).json({ error: '설정 내용을 확인해 주세요.' }); return; }
    try { res.json(await storage.save(settings)); }
    catch (error) {
      if (error instanceof Error && error.message === 'CONFLICT') {
        res.status(409).json({ error: '다른 곳에서 설정을 변경했습니다. 다시 불러와 주세요.' });
      } else res.status(503).json(unavailable);
    }
  });
  const invalidBody: ErrorRequestHandler = (_error, _req, res, _next) => {
    res.status(400).json({ error: '설정 형식을 확인해 주세요.' });
  };
  router.use(invalidBody);
  return router;
}
