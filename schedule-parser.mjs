// The clinic template contains a daily A/B/C matrix beneath its checkbox timetable.
const shifts = {A:'早診', B:'午診', C:'晚診'};
const hours = {A:4, B:4, C:3};
const assets = new URL('./assets/schedule-reader/', import.meta.url);
const clean = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, '');
const pad = value => String(value).padStart(2,'0');

function pdfLines(items) {
  const lines = [];
  for (const token of items.sort((a,b) => a.y-b.y || a.x-b.x)) {
    let line = lines.at(-1);
    if (!line || token.y-line[0].y > Math.max(1,token.h*0.55)) lines.push(line=[]);
    line.push(token);
  }
  for (const line of lines) line.sort((a,b)=>a.x-b.x);
  return lines;
}

function documentMonth(text) {
  const match = clean(text).match(/(20\d{2})年(0?[1-9]|1[012])月/);
  return match ? match[1]+'-'+pad(match[2]) : '';
}

function lastDay(month) {
  const [y,m] = month.split('-').map(Number);
  return new Date(Date.UTC(y,m,0)).getUTCDate();
}

function reviewRepeatedPeople(people, rows, warnings, location) {
  const seen=new Set(), repeated=new Set();
  for (const name of people) {
    if (seen.has(name)) repeated.add(name);
    seen.add(name);
  }
  if (!repeated.size) return;
  for (const row of rows) if (repeated.has(row.name)) row.status='待核對';
  for (const name of repeated) warnings.push(name+'：原表有重複姓名列（'+location+'）。');
}

function reviewUnverifiedMonth({rows,warnings}, page) {
  warnings.push('第 '+page+' 頁未辨識到原表年月，日期依所選月份暫列待核。');
  for (const row of rows) row.status='待核對';
}

export function parseMatrix(lines, month, names, page) {
  const heading = lines.findIndex(line=>line.some(t=>t.s==='總時數'));
  if (heading < 0) return null;
  const head = lines[heading];
  const dates = head.filter(t=>/^\d{1,2}$/.test(t.s));
  if (dates.length !== lastDay(month) || dates.some((t,i)=>Number(t.s)!==i+1))
    throw Error('班表表頭的日期與月份不符，請核對月份或原檔。');
  const end = head.find(t=>t.s==='總時數').x;
  const pitch = (dates.at(-1).x-dates[0].x)/(dates.length-1);
  if (!(pitch>0) || dates.some((t,i)=>Math.abs(t.x-dates[0].x-i*pitch)>pitch*.18))
    throw Error('日期欄位間距不一致，無法可靠對應班別。');
  const weekdayHeader = lines[heading+1]?.map(t=>t.s).join('') || '';
  if (!weekdayHeader.includes('姓名')) return null;
  const weekdays = lines[heading+1].filter(t=>/^[日一二三四五六]$/.test(t.s));
  const first = new Date(month+'-01T00:00:00Z').getUTCDay();
  if (weekdays.length!==dates.length || weekdays.some((t,i)=>
    t.s!=='日一二三四五六'[(first+i)%7] || Math.abs(t.x-dates[i].x)>pitch*.45))
    throw Error('星期欄與所選月份或日期位置不符，請核對原檔。');
  const warnings=[], rows=[], people=[], unmarked=[];
  let completeRows=0;
  for (const line of lines.slice(heading+2)) {
    const left=dates[0].x-pitch*.55;
    const name=line.filter(t=>t.x<left).map(t=>t.s).join('');
    const total=line.filter(t=>Math.abs(t.x-end)<pitch*.6).map(t=>t.s).join('');
    if (!name && !total) continue;
    if (!name || !/^\d+(?:\.\d+)?$/.test(total)) {
      if (name && names.has(name)) people.push(name);
      warnings.push('第 '+page+' 頁有一列缺少姓名或可核對的總時數。');
      continue;
    }
    completeRows++;
    const codes=Array.from({length:dates.length},()=>[]);
    const problems = [];
    for (const t of line.filter(t=>t.x>=left && t.x<end-pitch*.6)) {
      const i=Math.round((t.x-dates[0].x)/pitch);
      if (i<0 || i>=dates.length || Math.abs(t.x-dates[i].x)>pitch*.5) {
        problems.push('有資料落在日期欄外'); continue;
      }
      codes[i].push(t.s);
    }
    const entries=[];
    let sum=0;
    for (let i=0;i<codes.length;i++) {
      if (!codes[i].length) continue;
      const raw=codes[i].join(''), date=month+'-'+pad(i+1);
      if (!/^(?:A?B?C?)$/.test(raw)) {
        entries.push({date,name,shift:'未辨識',raw,page,status:'待核對'});
        problems.push('有無法辨識的班別代碼'); continue;
      }
      for (const code of raw) {
        sum+=hours[code];
        entries.push({date,name,shift:shifts[code],raw,page,status:'已辨識'});
      }
    }
    if (sum!==Number(total)) problems.push('班別換算時數與原表總時數不符');
    if (names.size && !names.has(name)) problems.push('姓名未與目前名冊相符');
    if (problems.length) {
      for(const row of entries) row.status='待核對';
      warnings.push(name+'：'+[...new Set(problems)].join('、')+'。');
    }
    if (!codes.some(cell=>cell.length) && Number(total)===0) unmarked.push(name);
    people.push(name); rows.push(...entries);
  }
  if (!completeRows) throw Error('沒有找到含姓名和總時數的班表資料列。');
  reviewRepeatedPeople(people,rows,warnings,'第 '+page+' 頁');
  if (unmarked.length) warnings.push('第 '+page+' 頁共 '+completeRows+' 人，其中 '+unmarked.length+
    ' 人原表沒有排班記號：'+unmarked.join('、')+'。');
  return {rows,warnings,people};
}

async function parsePdf(file, options) {
  const lib = await import('./assets/schedule-reader/pdf.min.mjs');
  lib.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs',assets).href;
  const task=lib.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,
    useSystemFonts:true,enableXfa:false});
  const abort=()=>{void task.destroy();};
  const {signal,names,onProgress}=options;
  signal?.addEventListener('abort',abort,{once:true});
  try {
    signal?.throwIfAborted();
    const doc=await task.promise;
    const result={month:options.month,rows:[],warnings:[]};
    const peopleByPage=[];
    for(let pageNo=1;pageNo<=doc.numPages;pageNo++) {
      signal?.throwIfAborted();
      onProgress('正在解析 PDF 第 '+pageNo+' / '+doc.numPages+' 頁');
      const page=await doc.getPage(pageNo);
      const vp=page.getViewport({scale:1});
      const content=await page.getTextContent();
      const tokens=content.items.filter(i=>i.str?.trim()).map(i=>({
        s:clean(i.str), x:i.transform[4]+i.width/2, y:vp.height-i.transform[5], h:i.height
      }));
      const lines = pdfLines(tokens);
      const printedMonth=lines.map(line=>documentMonth(line.map(t=>t.s).join(''))).find(Boolean);
      if (printedMonth && printedMonth!==options.month) throw Error('原檔月份為 '+printedMonth+'，請選擇相同的班表月份。');
      let parsed = vp.rotation===0 ? parseMatrix(lines,options.month,names,pageNo) : null;
      if (!parsed) {
        onProgress('正在辨識第 '+pageNo+' 頁的圖片格線');
        const operators=await page.getOperatorList();
        // Scanners often store a single whole-page image. Rendering at its
        // native resolution keeps thin grey grid lines from being averaged away.
        const images=operators.fnArray.flatMap((op,i)=>op===lib.OPS.paintImageXObject
          ? [operators.argsArray[i].slice(1,3)] : []);
        const [width,height]=images.length===1?images[0]:[];
        const nativeScale=width && height && Math.abs((width/height)/(vp.width/vp.height)-1)<.01
          ? width/vp.width : 3;
        const viewport=page.getViewport({scale:Math.min(nativeScale,4800/Math.max(vp.width,vp.height),
          Math.sqrt(16_000_000/(vp.width*vp.height)))});
        const canvas=document.createElement('canvas');
        canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
        try {
          await page.render({canvas,viewport}).promise;
          parsed=await parseImageCanvas(canvas,{...options,pageNo});
        } finally {canvas.width=canvas.height=0;}
      }
      if (!printedMonth && !parsed.printedMonth) reviewUnverifiedMonth(parsed,pageNo);
      peopleByPage.push(...new Set(parsed.people));
      result.rows.push(...parsed.rows);result.warnings.push(...parsed.warnings);
      page.cleanup();
    }
    reviewRepeatedPeople(peopleByPage,result.rows,result.warnings,'跨頁');
    const firstOccurrence=new Map(), repeated=new Set();
    for(const row of result.rows) {
      const key=JSON.stringify([row.name,row.date,row.shift]);
      const prior=firstOccurrence.get(key);
      if (!prior) firstOccurrence.set(key,row);
      else {
        prior.status=row.status='待核對';
        repeated.add(key);
      }
    }
    if(repeated.size)result.warnings.push('有 '+repeated.size+' 組姓名、日期與班別重複，請對照原表頁次。');
    return result;
  } finally {signal?.removeEventListener('abort',abort);await task.destroy();}
}

export async function parseSchedule(file,{month,names=[],signal,onProgress=()=>{}}={}) {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw Error('請先選擇要核對的班表月份。');
  const options={month,names:new Set(Array.from(names,clean).filter(Boolean)),signal,onProgress};
  signal?.throwIfAborted();
  if (file.type==='application/pdf' || /\.pdf$/i.test(file.name)) return parsePdf(file,options);
  const image=await createImageBitmap(file);
  const canvas=document.createElement('canvas');
  try {
    const scale=Math.min(1,4800/Math.max(image.width,image.height),
      Math.sqrt(16_000_000/(image.width*image.height)));
    canvas.width=Math.round(image.width*scale); canvas.height=Math.round(image.height*scale);
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const parsed=await parseImageCanvas(canvas,{...options,pageNo:1});
    if (!parsed.printedMonth) reviewUnverifiedMonth(parsed,1);
    return {rows:parsed.rows,warnings:parsed.warnings,month};
  } finally {image.close();canvas.width=canvas.height=0;}
}


// Long ruled lines distinguish the three checkbox blocks from the smaller monthly
// summary. Recover both tables independently before associating any mark with a date.
function ruledGrid(canvas, days) {
  const {width:w,height:h}=canvas;
  const rgba=canvas.getContext('2d',{willReadFrequently:true}).getImageData(0,0,w,h).data;
  const gray=new Uint8Array(w*h);
  for(let i=0;i<gray.length;i++) gray[i]=(rgba[i*4]*3+rgba[i*4+1]*6+rgba[i*4+2])/10;
  const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
  // A second pass finds pale thin lines which were anti-aliased during scanning.
  // Local contrast rejects solid grey headers that share the same luminance.
  for(const [threshold,contrast] of [[181,false],[191,false],[205,false],[210,true],[218,true],[224,true]]) {
    const horizontal=[];
    for(let y=0;y<h;y++) {
      let start=0,last=-1,best=0,edge=0;
      const above=Math.max(0,y-3)*w, below=Math.min(h-1,y+3)*w;
      for(let x=0;x<w;x++) if(gray[y*w+x]<threshold && (!contrast ||
        gray[y*w+x]+5<Math.max(gray[above+x],gray[below+x]))) {
        if(x-last>3) start=x;
        last=x;
        if(x-start>best){best=x-start;edge=x;}
      }
      if(best<w*.42) continue;
      const previous=horizontal.at(-1);
      if(previous && y-previous.end<=2 && Math.abs(previous.right-edge)<w*.012){
        previous.end=y;previous.y=(previous.start+y)/2;
      } else horizontal.push({start:y,end:y,y,left:edge-best,right:edge});
    }
    const last=horizontal.at(-1);
    if(!last) continue;
    let split=horizontal.length-1;
    while(split>0 && Math.abs(horizontal[split-1].right-last.right)<w*.012 &&
      (contrast || Math.abs(horizontal[split-1].left-last.left)<w*.012)) split--;
    const lower=horizontal.slice(split);
    const count=lower.length-3;
    if(count<1 || count>70 || !split) continue;
    const lowerPitch=median(lower.slice(3).map((line,i)=>line.y-lower[i+2].y));
    if(!(lowerPitch>8) || lower.slice(3).some((line,i)=>Math.abs((line.y-lower[i+2].y)/lowerPitch-1)>.14))continue;
    const ref=horizontal[split-1];
    const top=horizontal.slice(0,split).filter(line=>Math.abs(line.right-ref.right)<w*.012);
    const pitch=median(top.slice(1).map((line,i)=>line.y-top[i].y));
    if(!(pitch>=9) || top.length<count*3-1) continue;
    let lastY=ref.y;
    while(lastY+pitch<lower[0].y-pitch*.07) lastY+=pitch;
    // Anchor against measured lines on every row, not a cumulative estimate.
    const boundaries=[lastY];
    for(let i=0;i<count*3;i++) {
      const expected=boundaries[0]-pitch;
      const neighbor=top.find(line=>Math.abs(line.y-expected)<pitch*.2);
      if(!neighbor)break;
      boundaries.unshift(neighbor.y);
    }
    if(boundaries.length!==count*3+1) continue;
    const columns=[];
    for(let x=0;x<=ref.right+1;x++){
      let dark=0;
      const y1=Math.ceil(boundaries[0]), y2=Math.floor(lastY);
      for(let y=y1;y<y2;y+=2) if(gray[y*w+x]<threshold)dark++;
      if(dark<.90*Math.ceil((y2-y1)/2))continue;
      const prev=columns.at(-1);
      if(prev && x-prev.end<=2)prev.end=x;
      else columns.push({start:x,end:x});
    }
    const cols=columns.map(c=>(c.start+c.end)/2);
    // Three leading columns contain the name, shift and weekday label. Some
    // exports retain an empty day 31 when the selected month is shorter.
    if(cols.length<days+4 || cols.length>35)continue;
    const widths=cols.slice(4).map((x,i)=>x-cols[i+3]);
    const typical=median(widths);
    if(widths.some(x=>x<typical*.65 || x>typical*1.45))continue;
    return {gray,w,boundaries,cols,count,lower,pitch,days};
  }
  throw Error('無法定位班表的日期欄與三個班別區塊。請使用清楚、完整、拍正的門診班表圖片，或改選原始 PDF。');
}

function strip(canvas,rects) {
  // Isolate labels from cell borders, adjacent shifts and colored backgrounds.
  const rowHeight=52;
  const out=document.createElement('canvas');
  const widths=rects.map(r=>Math.ceil(34*r.w/r.h));
  out.width=Math.max(...widths)+32;out.height=rects.length*rowHeight;
  const ctx=out.getContext('2d',{willReadFrequently:true});
  ctx.fillStyle='#fff';ctx.fillRect(0,0,out.width,out.height);
  rects.forEach((r,i)=>ctx.drawImage(canvas,r.x,r.y,r.w,r.h,12,i*rowHeight+9,widths[i],34));
  const data=ctx.getImageData(0,0,out.width,out.height);
  for(let i=0;i<data.data.length;i+=4) {
    const dark=data.data[i]*.3+data.data[i+1]*.6+data.data[i+2]*.1;
    const val=Math.max(0,Math.min(255,(dark-84)*3.4));
    data.data[i]=data.data[i+1]=data.data[i+2]=val;
  }
  ctx.putImageData(data,0,0);
  return {out,rowHeight};
}

async function labels(worker,canvas,rects,alphabet='') {
  const {out,rowHeight}=strip(canvas,rects);
  try {
    await worker.setParameters({tessedit_pageseg_mode:'6',tessedit_char_whitelist:alphabet});
    const {data}=await worker.recognize(out,{}, {blocks:true,text:false});
    const values=rects.map(()=>[]);
    for(const block of data.blocks||[]) for(const p of block.paragraphs) for(const line of p.lines)
      for(const word of line.words) {
        const i=Math.floor((word.bbox.y0+word.bbox.y1)/2/rowHeight);
        if(values[i])values[i].push(word);
      }
    return values.map(words=>clean(words.sort((a,b)=>a.bbox.x0-b.bbox.x0).map(w=>w.text).join('')));
  } finally {out.width=out.height=0;}
}

async function parseImageCanvas(canvas,{month,names,signal,onProgress,pageNo}) {
  signal?.throwIfAborted();
  const days=lastDay(month);
  onProgress('正在定位圖片的日期欄與早、午、晚診格線');
  const {gray,w,boundaries:y,cols:x,count,lower,pitch}=ruledGrid(canvas,days);
  const {default:Tesseract}=await import('./assets/schedule-reader/tesseract.esm.min.js');
  onProgress('正在載入繁體中文辨識工具');
  const worker=await Tesseract.createWorker('chi_tra',1,{
    workerPath:new URL('worker.min.js',assets).href,workerBlobURL:false,
    corePath:new URL('tesseract-core-lstm.wasm.js',assets).href,langPath:assets.href,
    cacheMethod:'none'
  });
  let cancel;
  const aborted=new Promise((_,reject)=>{cancel=()=>reject(new DOMException('已取消','AbortError'));});
  const run=async()=>{
    signal?.throwIfAborted();
    const rect=(x1,y1,x2,y2)=>({x:x1+2,y:y1+2,w:x2-x1-4,h:y2-y1-4});
    const headers=Array.from({length:days},(_,i)=>rect(x[i+3],y[0]-3*pitch,x[i+4],y[0]-2*pitch));
    onProgress('正在讀取日期表頭和月份');
    const recognized=await labels(worker,canvas,headers,'0123456789');
    // Do not infer column 1 from shape alone. Verify multiple independent day
    // labels, including both ends, before using the grid as a calendar.
    const matches=recognized.map((s,i)=>Number(s)===i+1);
    if(!matches[0] || !matches.at(-1) || matches.filter(Boolean).length<days*.75 ||
       recognized.some((s,i)=>s && !matches[i] && Number(s)>=1 && Number(s)<=days && Math.abs(Number(s)-(i+1))===1))
      throw Error('未能核實圖片的完整日期表頭，請使用原始 PDF 或上傳更清晰的正面圖片。');
    const gridWidth=x.at(-1)-x[0];
    const title=rect(x[0]+gridWidth*.30,Math.max(0,y[0]-4.65*pitch),x[0]+gridWidth*.73,y[0]-3.12*pitch);
    const titleText=await labels(worker,canvas,[title],'0123456789年月排班表');
    const printedMonth=documentMonth(titleText[0]);
    if(printedMonth && printedMonth!==month)throw Error('原檔月份為 '+printedMonth+'，請選擇相同的班表月份。');
    const warnings=[];
    const nameAreas=Array.from({length:3*count},(_,i)=>rect(x[0],y[i],x[1],y[i+1]));
    const lowerNames=Array.from({length:count},(_,i)=>rect(lower[0].left,lower[i+2].y,x[1],lower[i+3].y));
    onProgress('正在辨識姓名並核對上下兩張表格的位置');
    const alphabet=[...new Set([...names].join(''))].join('');
    const topNames=await labels(worker,canvas,nameAreas,alphabet);
    const bottomNames=await labels(worker,canvas,lowerNames,alphabet);
    const rows=[],people=[],unmarked=[];
    for(let i=0;i<count;i++) {
      const candidates=[...new Set([topNames[i],topNames[i+count],topNames[i+2*count],bottomNames[i]].filter(Boolean))];
      const found=candidates.filter(s=>names.has(s));
      const recognizedName=found.length===1?found[0]:(candidates.length===1?candidates[0]:'');
      const name=recognizedName || '姓名列 '+(i+1);
      if (recognizedName) people.push(recognizedName);
      if(!found.length || found.length>1)warnings.push('第 '+(i+1)+' 個姓名列待核對：'+(candidates.join('／')||'無法辨識')+'。');
      let nonempty=0;
      for(let k=0;k<3;k++){
        const r=k*count+i,y1=y[r],height=y[r+1]-y1;
        const shiftName=found.length>1 && names.has(topNames[r]) ? topNames[r] : name;
        for(let d=0;d<days;d++) {
          const x1=x[d+3],width=x[d+4]-x1;
          let dark=0,area=0;
          for(let py=Math.ceil(y1+height*.14);py<y1+height*.86;py++)
            for(let px=Math.ceil(x1+width*.14);px<x1+width*.86;px++){
              area++;if(gray[py*w+px]<108)dark++;
            }
          const ratio=dark/area;
          if(ratio<.006)continue;
          const certainty=ratio>.025 && ratio<.33;
          rows.push({date:month+'-'+pad(d+1),shift:['早診','午診','晚診'][k],name:shiftName,
            raw:certainty?'影像勾選記號':'格內有模糊標記',page:pageNo,status:'待核對'});
          nonempty++;
        }
      }
      if(!nonempty)unmarked.push(name);
    }
    reviewRepeatedPeople(people,rows,warnings,'第 '+pageNo+' 頁');
    warnings.unshift('影像勾選與姓名皆須對照原檔；沒有辨識到記號的空格未列為排休。');
    if(unmarked.length)warnings.push('第 '+pageNo+' 頁共 '+count+' 人，以下 '+unmarked.length+' 人未辨識到排班記號：'+unmarked.join('、')+'。');
    return {rows,warnings,people,printedMonth};
  };
  signal?.addEventListener('abort',cancel,{once:true});
  try {return await Promise.race([run(),aborted]);}
  finally {signal?.removeEventListener('abort',cancel);await worker.terminate();}
}
