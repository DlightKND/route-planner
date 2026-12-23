import {allowedModel} from './models.js';
import {fields,snapshot,modelRequest,inputLimit,withQuestion,protocol,answerLimit} from './input.js';
export {snapshot};
export function handler({url,anon,service}, request=fetch) {
  return async req => {
    const origin = req.headers.get('origin');
    const headers = {
      'Access-Control-Allow-Origin':origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ? origin : 'https://dlightknd.github.io',
      'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type',
      'Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Vary':'Origin'
    };
    const reply = (data,status=200) => Response.json(data,{status,headers});
    const error = (code,status) => reply({code},status);
    if (req.method==='OPTIONS') return new Response(null,{headers});
    if (req.method!=='POST') return error('invalid',405);
    const authorization = req.headers.get('authorization');
    if (!/^Bearer \S+$/i.test(authorization||'')) return error('auth',401);
    let body, stats;
    try {
      const raw = await req.text();
      if (raw.length>500000) return error('large',413);
      body = JSON.parse(raw);
      if (!['status','save','delete','analyze'].includes(body.action)) throw Error();
      if (body.action==='analyze') {
        if(body.model!==undefined&&!allowedModel(body.model))return error('invalid',400);
        if(body.effort!==undefined&&!['low','medium','high'].includes(body.effort))return error('invalid',400);
        stats = snapshot(body.stats);
        if(body.version!=null&&![2,protocol].includes(body.version))throw Error();
        if(body.question!=null)stats=withQuestion(stats,body.question,body.version===protocol?body.history:null);
        if(JSON.stringify(stats).length>inputLimit)return error('large',413);
      }
      if (body.action==='save' && (typeof body.key!=='string'||!/^sk-[A-Za-z0-9_-]{20,500}$/.test(body.key))) return error('key');
    } catch { return error('invalid',400); }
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
      if (access.code) return error(access.code,access.code==='forbidden'?403:200);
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
        if (!result.ok) return error(({401:'key',403:'access',404:'access',429:'quota'})[result.status]||'provider');
        data = await result.json();
      } catch (e) { return error(e?.name==='TimeoutError'?'timeout':'service'); }
      // The answer did not fit the output budget (reasoning tokens included).
      if (data.status==='incomplete'&&data.incomplete_details?.reason==='max_output_tokens') return error('long');
      if (data.status!=='completed') return error('provider');
      const value=data.output?.flatMap(o=>o.content||[]).find(c=>c.type==='output_text')?.text;
      if(typeof value==='string'&&value.length>answerLimit)return error('long');
      if(typeof value!=='string'||!value.trim())return error('provider');
      if(body.version===protocol)return reply({answer:value.trim()});
      const answer=JSON.parse(value);
      if (!fields.every(k=>typeof answer[k]==='string'&&answer[k].trim())) return error('provider');
      return reply({answer:Object.fromEntries(fields.map(k=>[k,answer[k]]))});
    } catch { return error('service'); }
  };
}
