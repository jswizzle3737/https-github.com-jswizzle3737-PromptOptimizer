import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizePreferences,learnPatch,preferenceGuidance} from '../shared/preferences.js';
import {estimateRequest} from '../shared/estimate.js';

test('new installs start simple, returning users retain Advanced and invalid steps never run',()=>{
  assert.equal(normalizePreferences().uiMode,'simple');
  const result=normalizePreferences({onboardingComplete:true,activeProfile:'missing',
    favoriteActions:['legal','legal','other'],workflows:[{id:'test',name:'Example',steps:['grammar','bad']}]});
  assert.equal(result.uiMode,'advanced');
  assert.equal(result.activeProfile,'');
  assert.deepEqual(result.favoriteActions,['legal']);
  assert.deepEqual(result.workflows,[]);
});

test('learning is optional, bounded and cleared on opt-out',()=>{
  const signal={quickAction:'friendly',edited:true,delta:-20,original:'private'};
  assert.deepEqual(learnPatch({},signal),{});
  const prefs=normalizePreferences({learningEnabled:true});
  for(let i=0;i<1200;i++) Object.assign(prefs,learnPatch(prefs,signal));
  assert.ok(prefs.learnedStyle.accepted<=1000);
  assert.match(preferenceGuidance(prefs),/friendly/);
  assert.match(preferenceGuidance(prefs),/compact/);
  assert.ok(!JSON.stringify(prefs).includes('private'));
  assert.equal(normalizePreferences({...prefs,learningEnabled:false}).learnedStyle.accepted,0);
});

test('request estimates use both rates per million and multiply steps without provider calls',()=>{
  const payload={engine:'openai',inputTokens:1000,steps:3};
  assert.equal(estimateRequest(payload).cost,null);
  assert.equal(estimateRequest({...payload,engine:'offline'}).cost,0);
  const result=estimateRequest({...payload,rates:{openai:{input:2,output:6}}});
  assert.deepEqual([result.input,result.output,result.cost],[3000,2250,0.0195]);
});
