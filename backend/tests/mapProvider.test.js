'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mode,generate,validate}=require('../services/mapProvider');
const budget=require('../services/generation');
const text='Water becomes Vapour';
const map={nodes:[{id:'a',label:'Water'},{id:'b',label:'Vapour'}],edges:[{from:'a',to:'b'}]};
const params={provider:'gemini',key:Symbol(),text,signal:new AbortController().signal};
const response=value=>Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(value)}]}}]});
test('defaults closed and mocked REST sends just the exact selection as user data',async()=>{
  assert.equal(mode({}),'off');
  assert.equal(mode({AI_MAPS:'gemini'}),'off');
  let calls=0;
  const result=await generate({...params,transport:async(url,options)=>{
    calls++;
    assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    assert.equal(options.headers['x-goog-api-key'],params.key);
    assert.equal(options.method,'POST');
    const body=JSON.parse(options.body);
    assert.deepEqual(body.contents,[{role:'user',parts:[{text}]}]);
    assert.deepEqual(Object.keys(body),['systemInstruction','contents','generationConfig']);
    assert.equal(body.generationConfig.maxOutputTokens,1024);
    assert.ok(body.generationConfig.responseJsonSchema.properties.edges);
    return response(map);
  }});
  assert.equal(calls,1);
  assert.equal(result.anchors[1].start,14);
});
test('rejects ungrounded, duplicate, malformed and oversized output without fallback',async()=>{
  for(const value of [null,{...map,html:'x'},{...map,edges:[{from:'b',to:'x'}]},
    {...map,nodes:[map.nodes[0],{id:'a',label:'Vapour'}]},{...map,nodes:[map.nodes[0],{id:'b',label:'Rain'}]}])
    assert.throws(()=>validate(value,text));
  for(const transport of [()=>response({}),()=>Response.json('x'.repeat(34000)),()=>Response.json({}, {status:429})])
    await assert.rejects(generate({...params,transport}),/No usable/);
});
test('abort and deadline cancel mocked Gemini transport',async()=>{
  const transport=(_,o)=>require('node:timers/promises').setTimeout(2000,null,{signal:o.signal});
  await assert.rejects(generate({...params,transport,timeout:20}),/timeout/);
  const c=new AbortController();
  const pending=generate({...params,transport,signal:c.signal});
  c.abort();
  await assert.rejects(pending,/Cancelled/);
});
test('known names, links and secret patterns blocked, quotas count attempts',async()=>{
  for(const text of ['Hello Mira','visit site.org','bearer credential','private 123456','abc@def.com']) {
    assert.equal(budget.selection({roomId:'ABCDE',notes:text+' extra',participants:[{userName:'Mira'}]},
      {start:0,end:text.length,text,version:0}),false);
  }
  for(let i=0;i<20;i++){
    const user=String(Math.floor(i/3));
    assert.ok(await budget.reserve(user,'mock'));
    assert.equal(await budget.reserve(user,'mock'),false);
    budget.release(user);
    if(i===2)assert.equal(await budget.reserve(user,'mock'),false);
  }
  assert.equal(await budget.reserve('new','mock'),false);
});
