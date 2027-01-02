import {jobCode} from './entity-codes.js';
export const manualDraftFields='id,revision,stay_from,stay_to,job_id,crew_ids,reason,jobs(clients(name))';

const kyivDateTime=new Intl.DateTimeFormat('sv-SE',{
 timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'
});
const localTime=value=>value?kyivDateTime.format(new Date(value)).replace(' ','T'):'';

export function manualVisitPartyFields(jobs,people,{job,crew=[]}={}){
 const engineers=people.filter(person=>person.role==='engineer'&&person.active!==false);
 return [
  {key:'job',label:'Заявка и объект',type:'select',required:true,value:job,
   options:[{value:'',label:'Выберите заявку'},...jobs.map(item=>({value:item.id,label:(item.clients?.name||'Заявка')+' · '+jobCode(item)}))]},
  {key:'crew',label:'Присутствовавшие инженеры',type:'select',multiple:true,required:true,value:crew,
   options:engineers.map(person=>({value:person.id,label:person.full_name||'Инженер'}))}
 ];
}

export function manualVisitTimeFields(draft,source){
 const min=localTime(source.started_at),max=localTime(source.ended_at||source.last_ts);
 return [
  {key:'from',label:'Начало',type:'datetime-local',required:true,value:localTime(draft?.stay_from),min,max},
  {key:'to',label:'Окончание',type:'datetime-local',required:true,value:localTime(draft?.stay_to),min,max},
  {key:'reason',label:'Причина отсутствия GPS',type:'textarea',required:true,value:draft?.reason}
 ];
}
