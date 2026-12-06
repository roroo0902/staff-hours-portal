import test from 'node:test';
import assert from 'node:assert/strict';
import {parseMatrix} from '../schedule-parser.mjs';

const token=(s,x)=>({s,x});
function matrix(){
  const days=Array.from({length:30},(_,i)=>token(String(i+1),20+i*10));
  const weekdays=days.map((day,i)=>token('日一二三四五六'[i%7],day.x));
  return [[...days,token('總時數',340)],[token('姓名',0),...weekdays],
    [token('測試甲',0),token('A',27),token('C',32),token('7',340)],
    [token('測試乙',0),token('0',340)]];
}

test('schedule matrix keeps split shift codes in the day cell, preserving empty days',()=>{
  const result=parseMatrix(matrix(),'2026-11',new Set(['測試甲','測試乙']),1);
  assert.deepEqual(result.rows.map(row=>[row.date,row.shift,row.status]),
    [['2026-11-02','早診','已辨識'],['2026-11-02','晚診','已辨識']]);
  assert.equal(result.people.length,2);
  assert.match(result.warnings[0],/測試乙/);
});
test('misaligned or incorrect weekday headers cannot generate dated shifts',()=>{
  const lines=matrix();
  lines[1][4].x+=8;
  assert.throws(()=>parseMatrix(lines,'2026-11',new Set(),1),/星期欄/);
  const wrong=matrix();wrong[0][4].s='7';
  assert.throws(()=>parseMatrix(wrong,'2026-11',new Set(),1),/日期/);
});
test('unmatched personnel or a discrepant printed total require review',()=>{
  for(const reason of ['unknown','total']){
    const lines=matrix(),names=new Set(['測試乙']);
    if(reason==='total'){names.add('測試甲');lines[2].at(-1).s='12';}
    const result=parseMatrix(lines,'2026-11',names,2);
    assert.ok(result.rows.every(row=>row.status==='待核對' && row.page===2));
    assert.match(result.warnings.join(' '),reason==='unknown'?/名冊/:/總時數不符/);
  }
});
