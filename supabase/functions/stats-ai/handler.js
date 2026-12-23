import {allowedModel,defaultModel} from './models.js';
import {fields,snapshot,modelRequest,inputLimit,withQuestion,protocol,answerLimit} from './input.js';
export {snapshot};
// HTTP status of each error code. Clients read the code from the body either way;
// the function log and monitoring tell user and setup errors (4xx) from failures (5xx).
export const errorStatus={invalid:400,key:400,access:400,auth:401,forbidden:403,missing:409,large:413,long:422,
  slow:429,quota:429,service:500,provider:502,timeout:504};
// Tokens of one OpenAI response: input (with cached), output (with reasoning).
export function usageOf(data){
  const u=data?.usage,n=v=>Number.isFinite(v)&&v>=0?Math.round(v):0;
  if(!u)return null;
  return {input:n(u.input_tokens),cached:n(u.input_tokens_details?.cached_tokens),
    output:n(u.output_tokens),reasoning:n(u.output_tokens_details?.reasoning_tokens)};
}
const actions=['status','save','delete','analyze'];
export function handler({url,anon,service}, request=fetch, log=console.log) {
  return async req => {
    const started = Date.now();
    const origin = req.headers.get('origin');
    const headers = {
      'Access-Control-Allow-Origin':origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ? origin : 'https://dlightknd.github.io',
      'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type',
      'Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Vary':'Origin'
    };
    // One line per call in the function log: result, model, depth, time and tokens.
    // No user data, question text, key or statistics.
    let body, stats, note={};
    const reply = (data,status=200) => {
      log(JSON.stringify({fn:'stats-ai',action:actions.includes(body?.action)?body.action:null,status,code:data.code??null,
        model:stats?body.model??defaultModel:null,effort:stats?body.effort??'medium':null,question:!!stats?.question,
        ms:Date.now()-started,...note}));
      return Response.json(data,{status,headers});
    };
    const error = (code,status=errorStatus[code]??500) => reply({code,...(note.usage?{usage:note.usage}:{})},status);
    if (req.method==='OPTIONS') return new Response(null,{headers});
    if (req.method!=='POST') return error('invalid',405);
    const authorization = req.headers.get('authorization');
    if (!/^Bearer \S+$/i.test(authorization||'')) return error('auth',401);
    try {
      const raw = await req.text();
      if (raw.length>500000) return error('large',413);
      body = JSON.parse(raw);
      if (!actions.includes(body.action)) throw Error();
      if (body.action==='analyze') {
        if(body.model!==undefined&&!allowedModel(body.model))return error('invalid',400);
        if(body.effort!==undefined&&!['low','medium','high'].includes(body.effort))return error('invalid',400);
        stats = snapshot(body.stats);
        if(body.version!=null&&![2,protocol].includes(body.version))throw Error();
        if(body.question!=null)stats=withQuestion(stats,body.question,body.version===protocol?body.history:null);
        note.chars=JSON.stringify(stats).length;
        if(note.chars>inputLimit)return error('large',413);
      }
      if (body.action==='save' && (typeof body.key!=='string'||!/^sk-[A-Za-z0-9_-]{20,500}$/.test(body.key))) return error('key');
    } catch { stats=undefined; return error('invalid',400); }
    try {
      const auth = await request(url+'/auth/v1/user',{headers:{apikey:anon,authorization},signal:AbortSignal.timeout(8000)});
      if (!auth.ok) return error('auth',401);
      const {id} = await auth.json();
      if (!id) return error('auth',401);
      const rpc = await request(url+'/rest/v1/rpc/stats_ai_access',{
        method:'POST',headers:{'Content-Type':'application/json',apikey:service,authorization:'Bearer '+service},
        body:JSON.stringify({p_actor:id,p_action:body.action,p_key:body.action==='save'?body.key:null}),
        signal:AbortSignal.timeout(10000)
      });
      if (!rpc.ok) return error('service');
      const access = await rpc.json();
      if (access.code) return error(access.code);
      if (!stats) return reply({configured:access.configured===true,...([2,protocol].includes(body.version)?{version:body.version}:{})});
      if (!access.key) return error('missing');
      let data;
      try {
        // The gateway waits up to 150 s; leave room for the user and key checks above.
        const result = await request('https://api.openai.com/v1/responses',{
          method:'POST',redirect:'error',signal:AbortSignal.timeout(140000),
          headers:{authorization:'Bearer '+access.key,'Content-Type':'application/json'},
          body:JSON.stringify(modelRequest(body,stats))
        });
        if (!result.ok) { note.upstream=result.status; return error(({401:'key',403:'access',404:'access',429:'quota'})[result.status]||'provider'); }
        data = await result.json();
      } catch (e) { return error(e?.name==='TimeoutError'?'timeout':'service'); }
      // Billed tokens: also for an answer that did not fit, the request was paid for.
      note.usage=usageOf(data)||undefined;
      // The answer did not fit the output budget (reasoning tokens included).
      if (data.status==='incomplete'&&data.incomplete_details?.reason==='max_output_tokens') return error('long');
      if (data.status!=='completed') { note.state=String(data.status).slice(0,40); return error('provider'); }
      const value=data.output?.flatMap(o=>o.content||[]).find(c=>c.type==='output_text')?.text;
      if(typeof value==='string'&&value.length>answerLimit)return error('long');
      if(typeof value!=='string'||!value.trim())return error('provider');
      if(body.version===protocol)return reply({answer:value.trim(),...(note.usage?{usage:note.usage}:{})});
      const answer=JSON.parse(value);
      if (!fields.every(k=>typeof answer[k]==='string'&&answer[k].trim())) return error('provider');
      return reply({answer:Object.fromEntries(fields.map(k=>[k,answer[k]]))});
    } catch { return error('service'); }
  };
}
