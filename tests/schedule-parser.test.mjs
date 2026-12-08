import test from 'node:test';
import assert from 'node:assert/strict';
import {parseMatrix,parseSchedule} from '../schedule-parser.mjs';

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

function person(name, day, code, total) {
  return [token(name,0), ...(code ? [token(code,20+(day-1)*10)] : []), token(String(total),340)];
}

// A small valid PDF with a Unicode text layer, processed by the real PDF reader.
// November 2020 and November 2026 have the same Sunday-first 30-day calendar.
function schedulePdf(pages) {
  const linesByPage=pages.map(({title,people})=>[
    ...(title ? [[token(title,170)]] : []), ...matrix().slice(0,2), ...people
  ]);
  const chars=[...new Set(linesByPage.flat(2).flatMap(t=>[...t.s]))];
  const hex=(number,length)=>number.toString(16).padStart(length,'0');
  const codes=new Map(chars.map((char,i)=>[char,hex(i+1,4)]));
  const toUnicode=[
    '/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Fixture def', '/CMapType 2 def', '1 begincodespacerange',
    '<0000> <FFFF>', 'endcodespacerange', `${chars.length} beginbfchar`,
    ...chars.map(char=>`<${codes.get(char)}> <${hex(char.charCodeAt(0),4)}>`),
    'endbfchar', 'endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end'
  ].join('\n');
  const stream=content=>`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`;
  const pageRef=i=>7+i*2;
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_,i)=>`${pageRef(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type0 /BaseFont /Fixture /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 5 0 R >>',
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Fixture /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 1000 /FontDescriptor 6 0 R >>',
    stream(toUnicode),
    '<< /Type /FontDescriptor /FontName /Fixture /Flags 4 /FontBBox [0 -200 1000 800] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>'
  ];
  for (const [i,lines] of linesByPage.entries()) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 250] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageRef(i)+1} 0 R >>`);
    const content=lines.flatMap((line,y)=>line.map(({s,x})=>{
      const encoded=[...s].map(char=>codes.get(char)).join('');
      return `BT /F1 6 Tf 1 0 0 1 ${50+x*2-3*s.length} ${220-y*15} Tm <${encoded}> Tj ET`;
    })).join('\n');
    objects.push(stream(content));
  }
  let pdf='%PDF-1.7\n';
  const offsets=objects.map((object,i)=>{
    const offset=Buffer.byteLength(pdf);
    pdf+=`${i+1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref=Buffer.byteLength(pdf);
  pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+
    offsets.map(offset=>`${String(offset).padStart(10,'0')} 00000 n \n`).join('')+
    `trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new File([pdf], 'fixture.pdf', {type:'application/pdf'});
}

const month='2026-11', title='2026年11月排班表';
const personnel=['測試甲','測試乙','測試丙'];
const rowDetails=({rows})=>rows.map(({name,date,shift,page,status})=>[name,date,shift,page,status]);
// PDF.js's browser build initializes a DOMMatrix on import. Text extraction does
// not render a canvas or use its methods, so a browser is unnecessary here.
globalThis.DOMMatrix ??= class DOMMatrix {};

test('both occurrences of a same-page duplicate person need review even with disjoint shifts',()=>{
  const lines=[...matrix().slice(0,2),person('測試甲',2,'A',4),person('測試甲',4,'C',3)];
  const result=parseMatrix(lines,month,new Set(personnel),1);
  assert.deepEqual(rowDetails(result),[
    ['測試甲','2026-11-02','早診',1,'待核對'], ['測試甲','2026-11-04','晚診',1,'待核對']
  ]);
  assert.match(result.warnings.join(' '),/測試甲.*重複姓名列/);
});

test('a duplicate roster name with an unreadable total still raises a review on its valid row',()=>{
  const lines=[...matrix().slice(0,2),person('測試甲',2,'A',4),person('測試甲',4,'C','?')];
  const result=parseMatrix(lines,month,new Set(personnel),1);
  assert.deepEqual(rowDetails(result),[['測試甲','2026-11-02','早診',1,'待核對']]);
  assert.match(result.warnings.join(' '),/可核對的總時數/);
});

test('duplicate personnel on different PDF pages need review on both pages with disjoint shifts',async()=>{
  const result=await parseSchedule(schedulePdf([
    {title,people:[person('測試甲',2,'A',4),person('測試乙',3,'B',4)]},
    {title,people:[person('測試甲',4,'C',3),person('測試丙',5,'A',4)]}
  ]),{month,names:personnel});
  assert.deepEqual(rowDetails(result),[
    ['測試甲','2026-11-02','早診',1,'待核對'], ['測試乙','2026-11-03','午診',1,'已辨識'],
    ['測試甲','2026-11-04','晚診',2,'待核對'], ['測試丙','2026-11-05','早診',2,'已辨識']
  ]);
  assert.match(result.warnings.join(' '),/測試甲.*重複姓名列/);
});

test('an empty personnel row still counts as a duplicate occurrence on another PDF page',async()=>{
  const result=await parseSchedule(schedulePdf([
    {title,people:[person('測試甲',2,'',0)]},
    {title,people:[person('測試甲',4,'C',3)]}
  ]),{month,names:personnel});
  assert.deepEqual(rowDetails(result),[['測試甲','2026-11-04','晚診',2,'待核對']]);
});

test('each unlabeled PDF page needs its own month review even with an identical calendar',async()=>{
  const result=await parseSchedule(schedulePdf([
    {people:[person('測試甲',2,'A',4)]},
    {title,people:[person('測試乙',3,'B',4)]},
    {people:[person('測試丙',4,'C',3)]}
  ]),{month,names:personnel});
  assert.deepEqual(rowDetails(result),[
    ['測試甲','2026-11-02','早診',1,'待核對'], ['測試乙','2026-11-03','午診',2,'已辨識'],
    ['測試丙','2026-11-04','晚診',3,'待核對']
  ]);
  assert.match(result.warnings.join(' '),/第 1 頁未辨識到原表年月/);
  assert.match(result.warnings.join(' '),/第 3 頁未辨識到原表年月/);
});

test('a later PDF page with the same calendar but a different printed year is rejected',async()=>{
  await assert.rejects(parseSchedule(schedulePdf([
    {title,people:[person('測試甲',2,'A',4)]},
    {title:'2020年11月排班表',people:[person('測試乙',3,'B',4)]}
  ]),{month,names:personnel}),/原檔月份為 2020-11/);
});
