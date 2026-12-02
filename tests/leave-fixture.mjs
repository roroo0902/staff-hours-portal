// Anonymous test workbooks. The production application never imports this file.
const prefix = '診所月累計工時查詢・';
const asOf = '2026/11/30';
const first = '小禾';
const second = '小晴';
export const registerColumns = ['姓名','資料種類','假別','案件編號','開始日期','結束日期','已休天數','本期或本次額度','剩餘天數','已登錄分鐘','狀態','資料截至日'];
const rows = [
  [first,'特休','特休','','2026/03/12','2027/03/11','5','10','5','','已核對',asOf],
  [first,'案件','婚假','C-0001','2026/11/07','2027/02/07','2','14','12','','已核對',asOf],
  [first,'登錄','婚假','C-0001','2026/11/09','2026/11/09','','','','480','已核對',asOf],
  [first,'登錄','婚假','C-0001','2026/11/10','2026/11/10','','','','480','已核對',asOf],
  [second,'特休','特休','','2026/09/01','2027/08/31','0','7','7','','已核對',asOf],
  [second,'案件','產假','C-0002','2026/11/02','2026/12/27','','','','','已核對',asOf],
];
const fields = ['員工','類型','應上班 h','實際打卡 h','加班加成 h','含加成 h','實際－應上 h','待核天數','核對狀態'];
const oldHeaders = ['姓名','特休結算日','本期特休起日','本期特休額度（分鐘）','本期已休（分鐘）','剩餘特休（分鐘）','特休到期日'];

export function leaveFixture(role = 'employee') {
  const admin = role === 'admin';
  const people = admin ? [first,second] : [first];
  const names = new Set(people);
  const name = prefix + (admin ? '全員總覽' : first);
  const values = people.map((n,i) => [n,'示例',i ? '0' : '8',i ? '0' : '8','0',i ? '0' : '8','0','0','已核對']);
  const month = [[name],['核對期間','2026/11/01 ～ ' + asOf],['資料更新（台灣時間）',asOf],[],
    admin ? fields : ['項目','目前累計'],...(admin ? values : fields.map((field,i) => [field,values[0][i]]))];
  const annual = rows.filter(row => names.has(row[0]) && row[1] === '特休')
    .map(([n,,,,start,end,used,quota,balance]) => [n,asOf,start,Number(quota)*480,Number(used)*480,Number(balance)*480,end]);
  [oldHeaders,...annual].forEach((cells,i) => {
    while (month[i].length < 22) month[i].push('');
    month[i].push(...cells);
  });
  const history=[['姓名','月份','資料種類','假別','月結天數','日期','登錄分鐘','核對狀態']];
  for (const n of people) for (const m of ['2026/11','2026/04']) {
    const summary = m === '2026/11' ? ['1.5','0','0','0','0','0'] : ['9','','1','0.125','','1'];
    ['特休','病假','事假','公喪假','產假育嬰假','其他假期'].forEach((label,i)=>{
      history.push([n,m,'月結',label,summary[i]]);
    });
    history.push([n,m,'登錄','特休','',m+'/10',m==='2026/11'?'720':'240','已登錄']);
    if (m === '2026/04') {
      history.push([n,m,'登錄','公喪假','',m+'/11','61.5','已登錄'],
        [n,m,'登錄','其他假期','',m+'/12','','待核對']);
    }
  }
  return {name, month, history, register:[registerColumns, ...rows.filter(row => names.has(row[0]))].map(row => [...row])};
}
