// Единая нумерация заявок, заданий, выездов и GPS-записей (с 01.01.2027).
// Номер «DLS-REQ-20/11/26-01»: отдел — вид записи — день ДД/ММ/ГГ — номер за этот день.
// Виды: REQ — заявка, TSK — задание, TRP — выезд, GPS — GPS-запись. Номер выдаёт база (public.*.code,
// у GPS-записи выезда — trips.gps_code), и он не меняется. Прежний сквозной номер (number) остаётся
// в базе для внутреннего порядка и поиска, на экран не выводится.
//
// Строки таблиц приходят уже с номером. Ответы RPC и связанные записи часто несут только id или
// прежний number — для них здесь справочник «id → номер» и «вид + прежний номер → номер».
// GPS-запись выезда в справочнике — по ключу «trip:<id выезда>», как в журнале GPS.

const KIND={job:'job',request:'job',order:'order',task:'order',trip:'trip',gps:'gps',record:'gps'};
// Вид по части номера; З/Д/В — номера первых часов перехода, пока база не перешла на латиницу.
const KIND_OF={REQ:'job',TSK:'order',TRP:'trip',GPS:'gps','З':'job','Д':'order','В':'trip'};
const WORD={job:'Заявка',order:'Задание',trip:'Выезд',gps:'GPS-запись'};
const byId=new Map(),byNumber=new Map();
const kindOfCode=code=>KIND_OF[String(code||'').split('-')[1]]||'';

/**
 * Запоминает номера строк (select('*'), вложенные выборки, справочник). У строки выезда с gps_code
 * запоминается и номер его GPS-записи.
 */
export function rememberCodes(rows){
 for(const row of rows||[]){
  if(!row)continue;
  if(row.gps_code&&row.id)byId.set('trip:'+row.id,String(row.gps_code));
  if(!row.code)continue;
  const code=String(row.code),kind=KIND[row.kind]||kindOfCode(code);
  if(row.id)byId.set(String(row.id),code);
  if(row.number!=null&&kind)byNumber.set(kind+':'+row.number,code);
 }
}

let loading=null,lastLoad=0,missedAt=0,source=null;
async function pages(db,table){
 const out=[];
 for(let from=0;;from+=1000){
  const {data,error}=await db.from(table).select('id,number,code').range(from,from+999);
  if(error)throw error;
  out.push(...(data||[]));
  if(!data||data.length<1000)return out;
 }
}
/**
 * Загружает справочник номеров. Сначала — entity_code_directory(): она отдаёт номера всех записей,
 * в том числе тех, что сотрудник не видит в списках, но встречает в расчётах и проверках.
 * Пока функции нет в базе, справочник собирается из трёх таблиц в пределах прав сотрудника.
 */
export function loadEntityCodes(db,{cache}={}){
 if(!db)return Promise.resolve();
 source=db;
 loading??=(async()=>{
  try{
   let rows;
   const directory=await db.rpc('entity_code_directory');
   if(!directory.error)rows=directory.data||[];
   else{
    const [jobs,orders,trips]=await Promise.all(['jobs','service_orders','trips'].map(table=>pages(db,table)));
    rows=[...jobs,...orders,...trips];
   }
   rememberCodes(rows);lastLoad=Date.now();
   try{cache?.set?.(rows.map(r=>({id:r.id,kind:r.kind,number:r.number,code:r.code,gps_code:r.gps_code})));}catch{}
  }catch{
   // Без связи — последний сохранённый справочник.
   try{rememberCodes(await cache?.get?.());}catch{}
  }finally{loading=null;}
 })();
 return loading;
}
// Запись создана в другом окне уже после загрузки справочника: дозагружаем его, но не чаще раза в минуту.
function missed(){
 const now=Date.now();
 if(!source||loading||now-lastLoad<60000||now-missedAt<60000)return;
 missedAt=now;void loadEntityCodes(source);
}

/**
 * Номер записи для экрана. value — строка записи, её id или прежний номер (из ответа RPC).
 * id — необязательный id, если строки нет под рукой.
 */
export function entityCode(kind,value,id){
 const record=value&&typeof value==='object'?value:null;
 if(record?.code)return String(record.code);
 const raw=record?record.number:value;
 const number=raw!=null&&raw!==''&&/^\d+$/.test(String(raw))?String(raw):null;
 const key=String(id??record?.id??(record||number!=null?'':value??''));
 const known=(key&&byId.get(key))||(number!=null&&byNumber.get((KIND[kind]||'')+':'+number));
 if(known)return known;
 if(number!=null||key)missed();
 // Неизвестная запись: прежний номер лучше обрывка идентификатора.
 return number!=null?'№'+number:'—';
}
/** «Заявка DLS-REQ-20/11/26-01», «Задание …», «Выезд …», «GPS-запись …». */
export function entityLabel(kind,value,id){
 const code=entityCode(kind,value,id);
 return (WORD[KIND[kind]]||'Запись')+(code==='—'?'':' '+code);
}
export const requestLabel=(record,id)=>entityLabel('job',record??id,id);
export const orderLabel=(record,id)=>entityLabel('order',record??id,id);
export const tripLabel=(record,id)=>entityLabel('trip',record??id,id);
export const jobCode=(value,id)=>entityCode('job',value,id);
export const orderCode=(value,id)=>entityCode('order',value,id);
export const tripCode=(value,id)=>entityCode('trip',value,id);
/**
 * Номер GPS-записи. record — строка трека (code) или выезд (gps_code); id — ключ записи в журнале:
 * id трека или «trip:<id выезда>».
 */
export function gpsCode(record,id){
 if(record?.gps_code)return String(record.gps_code);
 if(record?.code&&kindOfCode(record.code)==='gps')return String(record.code);
 return (id&&byId.get(String(id)))||'—';
}

// Номер без разделителей: «sreq201126» находит «DLS-REQ-20/11/26-01».
const compact=text=>String(text).replace(/[-/.\s]/g,'');
/** Текст для поиска: новый номер (как есть и без разделителей), прежний номер — его ещё помнят. */
export function codeSearchText(kind,record,id){
 const code=entityCode(kind,record,id),number=record&&typeof record==='object'?record.number:null;
 return [code,compact(code),number!=null?'№'+number+' '+number:''].filter(Boolean).join(' ');
}
/**
 * Совпадает ли строка поиска с номером: часть нового номера — «s-req», «21/12», «211226», «21/12/26-01»;
 * прежний номер — только целиком: «33» или «№33».
 */
export function codeMatches(kind,record,query,id){
 const q=String(query||'').trim().toLowerCase().replace(/\s+/g,'');
 if(!q)return true;
 const code=entityCode(kind,record,id).toLowerCase(),number=record&&typeof record==='object'?record.number:null;
 if(code!=='—'&&!code.startsWith('№')&&(code.includes(q)||compact(code).includes(compact(q))))return true;
 return number!=null&&q.replace(/^№/,'')===String(number);
}

/** Только для тестов: очистить справочник. */
export function resetEntityCodes(){byId.clear();byNumber.clear();loading=null;lastLoad=0;missedAt=0;source=null;}
