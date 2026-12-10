import {journalIcon as icon} from './journal-icons.js';
// GPS record header as in mockup v65: crumbs, title with link state, source and link facts, tabs underneath.
export function frameGpsRecordHead(head,{back,linkLabel,linkHref,openLink,source,status,period=null}){
 if(!head||head.querySelector('.workflow-gps-crumbs'))return;
 const doc=head.ownerDocument,el=(tag,cls)=>{const node=doc.createElement(tag);node.className=cls;return node;};
 const crumbs=el('div','workflow-gps-crumbs'),backButton=head.querySelector('[data-ut-back]');
 if(backButton){backButton.classList.add('workflow-back');backButton.setAttribute('aria-label',backButton.textContent.replace(/^←\s*/,'')||'К журналу');backButton.innerHTML=icon('back');crumbs.append(backButton);}
 const label=el('span','workflow-gps-crumb');label.textContent='Журнал GPS';crumbs.append(label);
 const all=el('a','workflow-crumb-link');all.href='#/journal';all.textContent='Все записи';all.onclick=event=>{event.preventDefault();back?.();};crumbs.append(all);
 head.prepend(crumbs);
 const menu=head.querySelector(':scope>.journal-record-actions');if(menu){menu.classList.add('workflow-gps-menu');crumbs.append(menu);}
 const titleBox=[...head.children].find(node=>node.querySelector?.(':scope>h2'));
 if(titleBox){
  titleBox.classList.add('workflow-gps-title');
  const chip=el('span','design-status workflow-stage');chip.textContent=status;titleBox.querySelector('h2').after(chip);
  const facts=el('dl','workflow-metadata workflow-gps-facts');
  facts.innerHTML=period?'<div><dt>Период</dt><dd></dd></div><div><dt>Связанный выезд</dt><dd></dd></div>':'<div><dt>Источник</dt><dd></dd></div><div><dt>Связь</dt><dd></dd></div>';
  facts.querySelector('div:first-child dd').textContent=period||source;
  const link=el(openLink?'a':'span',openLink?'workflow-request-link':'');link.textContent=linkLabel||'Без выезда';if(openLink){link.href=linkHref||'#';link.onclick=event=>{event.preventDefault();openLink();};}facts.querySelector('div:last-child dd').append(link);
  titleBox.append(facts);
 }
 const tabs=head.querySelector('.journal-trip-tabs');if(tabs){tabs.setAttribute('role','tablist');tabs.classList.add('workflow-gps-tabs');head.append(tabs);}
}
