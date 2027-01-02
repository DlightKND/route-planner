// Only the requested Markdown subset. Never parse model output as HTML.
function inline(node,line){
 const parts=line.split(/\*\*([^*\n]+)\*\*/g);
 parts.forEach((part,i)=>{
  if(i%2===0)node.append(part);
  else{
   const bold=node.ownerDocument.createElement('strong');
   bold.textContent=part;
   node.append(bold);
  }
 });
}

export function renderReport(root,markdown){
 const doc=root.ownerDocument;
 root.replaceChildren();
 root.classList.add('ai-report');
 let list=null;
 for(const raw of markdown.split(/\r?\n/)){
  const line=raw.trim();
  if(!line)continue;
  const item=line.match(/^([-*•]|\d+[.)])\s+(.+)$/);
  if(item){
   const tag=/^\d/.test(item[1])?'ol':'ul';
   if(list?.localName!==tag){
    list=doc.createElement(tag);
    root.append(list);
   }
   const li=doc.createElement('li');
   inline(li,item[2]);list.append(li);
  }else{
   list=null;
   const head=line.match(/^#{1,4}\s+(.+)$/);
   const node=doc.createElement(head?'h3':'p');
   inline(node,head?head[1]:line);
   root.append(node);
  }
 }
}
