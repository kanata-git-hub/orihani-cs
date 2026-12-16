// Temporary synthetic startup check. No external request parameters, no persistent data.
// Return numeric timings/status only, including when a request is rejected.
import { GoogleGenAI } from '@google/genai';
const service = 'orihani-cs';
const expire = Date.parse('2026-12-16T12:10:21.359Z');
const H='gemini-4-hydrogen', N='gemini-4-neon', T='gemini-3.8-flash-tts';
const results = [];
function need(b, reason='format'){ if(!b)throw Object.assign(new Error('check'), {reason}); }
function same(actual,id){
  need(typeof actual==='string' && (actual===id || (actual.startsWith(id+'-') && /^\d{3,4}(?:-\d\d-\d\d)?$/.test(actual.slice(id.length+1)))), 'model');
}
const api = () => new GoogleGenAI({apiKey:process.env.GEMINI_API_KEY, httpOptions:{retryOptions:{attempts:1},timeout:40000}});
const schema = keys=>({type:'OBJECT',properties:Object.fromEntries(keys.map(k=>[k,{type:'STRING'}])),required:keys});
const asJson = keys=>({responseMimeType:'application/json',responseSchema:schema(keys)});
const exact = (x,ks)=>ks.every(k=>typeof x[k]==='string'&&x[k].trim());
async function check(name, f, limit=40000) {
  const ti=Date.now(), ac=new AbortController();
  let timer;
  try {
    const x=await Promise.race([f(ac.signal),new Promise((_,reject)=>{timer=setTimeout(()=>{ac.abort();reject(Object.assign(Error(),{reason:'timeout'}))},limit)})]);
    results.push(name+':pass:'+String(Date.now()-ti)+(Number.isSafeInteger(x)?':'+x:''));
    return x;
  } catch(e){
    const status=Number(e?.status||e?.code);
    const code=Number.isInteger(status)&&status>=400&&status<600?'http'+status:['model','format','content','finish','timeout','timing','missing','config','stream','interrupted','noaudio'].includes(e?.reason)?e.reason:'error';
    results.push(name+':'+code+':'+String(Date.now()-ti));
  } finally{clearTimeout(timer)}
}
async function generate(model,parts,config,signal,thinking){
  const r=await api().models.generateContent({model,contents:[{role:'user',parts:typeof parts==='string'?[{text:parts}]:parts}],
    config:{...config,...(thinking?{thinkingConfig:{thinkingLevel:thinking}}:{}),abortSignal:signal}});
  same(r.modelVersion,model);
  need(r.candidates?.[0]?.finishReason==='STOP','finish');
  return r;
}
const textOf=r=>r.candidates[0].content.parts.filter(p=>!p.thought).map(p=>p.text||'').join('').trim();
async function tasks(){
  await Promise.all([[H,'LOW','hyd'],[N,'MEDIUM','neon']].map(async ([id,t,label])=>{
    for(const [k,term] of [['note','오후 3시'],['reply','방문']]){
      await check(label+k,async signal=>{
        const r=await generate(id,'가상 예시입니다. “'+term+'”을 그대로 포함하는 짧은 한국어 존댓말 한 문장만 작성해주세요. 진단, 치료 및 개인정보는 언급하지 마세요.',
          {systemInstruction:k==='note'?'안내 문자 초안을 씁니다.':'후기에 대한 감사 답글을 씁니다.',maxOutputTokens:8192},signal,t);
        const msg=textOf(r);
        need(msg.includes(term)&&msg.length>=6&&msg.length<220&&/[가-힣]/.test(msg),'content');
      },24000);
    }
  }));
}
async function syntheticBoot() {
  if (process.env.K_SERVICE!==service || !process.env.K_REVISION || Date.now()>expire) return;
  let timer;
  try {
    await Promise.race([tasks(),new Promise(r=>{timer=setTimeout(()=>{results.push('deadline');r()},76000)})]);
  } catch {results.push('invalid')} finally {clearTimeout(timer)}
  const summary = results.sort().join(';')||'empty';
  if (!/^[A-Za-z0-9._:,;|+-]{1,900}$/.test(summary)) return;

  // Readiness metadata only. No URL, headers or request data collected or sent upstream.
  const { subscribe } = await import('node:diagnostics_channel');
  subscribe('http.server.request.start', ({request, response}) => {
    if (request.method==='HEAD' && request.url==='/' && !response.headersSent && Date.now()<expire+3600000)
      response.setHeader('X-Ori-Check-1216',summary);
  });
}
await syntheticBoot();
