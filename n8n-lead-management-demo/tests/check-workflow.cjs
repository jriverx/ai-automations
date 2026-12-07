// Offline graph/logic checks. This is not an n8n runtime or API integration test.
const assert = require('node:assert/strict');
const workflow = require('../workflows/lead-management.json');
const cases = require('./sample-inquiries.json');
const nodes = new Map(workflow.nodes.map(n=>[n.name,n]));
assert.equal(nodes.size,workflow.nodes.length);
for (const [name, c] of Object.entries(workflow.connections)) {
  assert(nodes.has(name));
  for(const branch of c.main) for(const e of branch) assert(nodes.has(e.node));
}
const records = new Map(); let nextId = 1;
const fixtures = [
 {classification:'sales_inquiry',name:'Sarah Miller',email:'sarah.miller@example.com',company:'Example Studio',need:'CRM integration quote'},
 {classification:'sales_inquiry',name:'Sarah Miller',email:'SARAH.MILLER@example.com',company:'Example Studio Plus',need:'Workflow automation quote'},
 {classification:'service_request',name:'Alex Lee',email:'alex.lee@example.com',company:null,need:'Fix existing integration'},
 {classification:'irrelevant',name:null,email:'spam@example.com',company:null,need:null},
 {classification:'sales_inquiry',name:null,email:null,company:null,need:'CRM demo'},
 null
];
function run(payload, fixture, flags={}) {
 const seen={}; let name='Receive inquiry', data={body:payload}; let branch=0, count=0;
 const $=n=>({first:()=>({json:seen[n]})});
 const evaluate=(e)=>new Function('$json','$','return ('+e.slice(3,-2)+');')(data,$);
 while(name){
  if(++count>workflow.nodes.length) throw Error('Unexpected cycle');
  const n=nodes.get(name), p=n.parameters; branch=0;
  if(n.type.endsWith('.code')) data=new Function('$input','$',p.jsCode)({first:()=>({json:data}),all:()=>[{json:data}]},$)[0].json;
  if(n.type.endsWith('.if')) branch=evaluate(p.conditions.conditions[0].leftValue)?0:1;
  if(n.type.endsWith('.httpRequest')){
    const url=p.url.startsWith('={{')?evaluate(p.url):p.url;
    const body=p.jsonBody?JSON.parse(evaluate(p.jsonBody)):null;
    if(name.startsWith('OpenAI')) {assert.equal(body.response_format.json_schema.strict,true);data={choices:[{finish_reason:'stop',message:{content:JSON.stringify(fixture)}}]};}
    else if(name==='HubSpot - find by email') {
      const email=decodeURIComponent(url.split('/').at(-1).split('?')[0]); const r=records.get(email);
      data=flags.lookupError?{statusCode:401,body:{}}:r&&!flags.conflict?{statusCode:200,body:r}:{statusCode:404,body:{}};
    } else if(name==='HubSpot - create contact') {
      const email=body.properties.email;
      if(records.has(email)) data={statusCode:409,body:{}};
      else {const r={id:String(nextId++),properties:body.properties};records.set(email,r);data={statusCode:201,body:r};}
    } else if(name.startsWith('HubSpot - update')||name.startsWith('HubSpot - recover')) {
      const r=records.get(body.properties.email);assert(r);Object.assign(r.properties,body.properties);data=r;
    } else if(name.startsWith('Slack')) {assert.equal(body.mrkdwn,false);data=flags.slackError?{ok:false,error:'channel_not_found'}:{ok:true};}
    else throw Error('Unknown HTTP node');
  }
  if(n.type.endsWith('.respondToWebhook')){assert.equal(evaluate(p.options.responseCode),data.http_status);return JSON.parse(evaluate(p.responseBody));}
  seen[name]=data;
  name=workflow.connections[name]?.main[branch]?.[0]?.node;
 }
 throw Error('No response');
}
let first;
for(let i=0;i<cases.length;i++){
 const c=cases[i], result=run(c.payload,fixtures[i]);
 for(const [k,v] of Object.entries(c.expect)) assert.equal(result[k],v,c.case+' '+k);
 if(i===0) first=result.contact_id;
 if(i===1) assert.equal(result.contact_id,first);
 console.log('PASS:',c.case);
}
assert.equal(records.size,2);
assert.equal(records.get('sarah.miller@example.com').properties.company,'Example Studio Plus');
const conflict=run(cases[1].payload,fixtures[1],{conflict:true});assert.equal(conflict.contact_action,'updated_after_conflict');assert.equal(conflict.contact_id,first);console.log('PASS: concurrent create conflict recovery');
assert.throws(()=>run(cases[1].payload,fixtures[1],{lookupError:true}),/lookup failed: HTTP 401/);console.log('PASS: unauthorized lookup stops workflow');
assert.throws(()=>run(cases[1].payload,fixtures[1],{slackError:true}),/Slack notification failed/);console.log('PASS: Slack API logical error stops workflow');
const hallucinated=run(cases[4].payload,{...fixtures[4],email:'invented@example.com'});assert.equal(hallucinated.status,'needs_review');console.log('PASS: hallucinated email rejected');
