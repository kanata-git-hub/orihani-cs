const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
test('frontend keeps the request and refreshes its ID token, without sending it to external URLs',async()=>{
 const calls=[];const auth={authStateReady:async()=>{},currentUser:{getIdToken:async()=> 'fresh-token'}};
 const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/authFetch.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const m={exports:{}};new Function('require','module','exports','fetch',code)(()=>({auth}),m,m.exports,async(...args)=>{calls.push(args);return new Response('{}');});
 const body=JSON.stringify({prompt:'원래 입력',data:'same-image'});
 await m.exports.authFetch('/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},body});
 assert.equal(calls[0][1].body,body);assert.equal(calls[0][1].headers.get('Authorization'),'Bearer fresh-token');assert.equal(calls[0][1].headers.get('Content-Type'),'application/json');
 await assert.rejects(m.exports.authFetch('https://external.invalid/api/generate'),/Invalid/);
 auth.currentUser=null;await assert.rejects(m.exports.authFetch('/api/generate'),/로그인/);assert.equal(calls.length,1);
});

test('approval changes, stale listeners and offline cache cannot grant frontend access', () => {
  const state = [], listeners = [];
  let notify, cleanup;
  const react = {
    createContext: () => ({ Provider: 'provider' }),
    createElement: (type, props) => ({ type, props }),
    useState(value) {
      const index = state.push(value) - 1;
      return [value, next => { state[index] = next; }];
    },
    useEffect(start) { cleanup = start(); },
  };
  const modules = {
    react,
    '../firebase': { auth: {}, db: {} },
    '../accountStorage': { initializeDraftOwner() {} },
    'firebase/auth': { onAuthStateChanged(_auth, callback) { notify = callback; return () => {}; } },
    'firebase/firestore': {
      collection: (_db, name) => name,
      where: (field, op, email) => ({ field, op, email }),
      query: (collection, filter) => ({ collection, filter }),
      onSnapshot(query, options, next, error) {
        const listener = { query, options, next, error, stopped: false };
        listeners.push(listener);
        return () => { listener.stopped = true; };
      },
    },
  };
  const source = fs.readFileSync(path.join(__dirname, '../src/contexts/AuthContext.tsx'), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true,
  }}).outputText;
  const m = { exports: {} };
  new Function('require', 'module', 'exports', 'localStorage', code)(id => modules[id], m, m.exports, {});
  m.exports.AuthProvider({ children: null });
  const user = { uid: 'first', email: 'first@example.test', emailVerified: true };
  const snapshot = (empty, fromCache = false) => ({ empty, metadata: { fromCache } });
  notify(user);
  assert.equal(state[1], false);
  assert.equal(listeners[0].query.collection, 'approved_users');
  assert.equal(listeners[0].query.filter.email, user.email);
  listeners[0].next(snapshot(false, true));
  assert.equal(state[1], false, 'cached approvals never grant access');
  listeners[0].next(snapshot(false));
  assert.equal(state[1], true);
  listeners[0].next(snapshot(true));
  assert.equal(state[1], false, 'removal immediately hides protected UI');
  listeners[0].next(snapshot(false));
  notify({ ...user, uid: 'second', email: 'second@example.test' });
  assert.equal(listeners[0].stopped, true);
  assert.equal(state[1], false, 'switching users clears the previous approval');
  listeners[0].next(snapshot(false));
  assert.equal(state[1], false, 'late callbacks cannot approve the next user');
  listeners[1].next(snapshot(false));
  assert.equal(state[1], true);
  listeners[1].error(Error('unavailable'));
  assert.equal(state[1], false);
  assert.ok(state[2]);
  notify(null);
  listeners[1].next(snapshot(false));
  assert.equal(state[1], false, 'sign-out also invalidates pending callbacks');
  notify({ ...user, email: 'kanata840@gmail.com', emailVerified: false });
  assert.equal(state[1], false);
  notify({ ...user, email: 'kanata840@gmail.com' });
  assert.equal(state[1], true, 'verified owner retains administrative access');
  assert.equal(listeners.length, 2);
  cleanup();
});

test('direct tool navigation requires approval even when already signed in', () => {
  let access = { user: { uid: 'user' }, isAdmin: false, isApproved: false, loading: false };
  const react = { createElement: (type, props) => ({ type, props }), Fragment: 'fragment' };
  const modules = { react, 'react-router-dom': { Navigate: 'navigate' }, '../contexts/AuthContext': { useAuth: () => access } };
  const source = fs.readFileSync(path.join(__dirname, '../src/components/ProtectedRoute.tsx'), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true,
  }}).outputText;
  const m = { exports: {} };
  new Function('require', 'module', 'exports', code)(id => modules[id], m, m.exports);
  assert.equal(m.exports.ProtectedRoute({ children: 'patient data' }).type, 'navigate');
  access = { ...access, isApproved: true };
  assert.equal(m.exports.ProtectedRoute({ children: 'patient data' }).type, 'fragment');
  assert.equal(m.exports.ProtectedRoute({ children: 'admin data', requireAdmin: true }).type, 'navigate');
});
