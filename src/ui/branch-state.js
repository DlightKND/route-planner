// The default also applies to rows that have not finished loading yet.
// An explicit toggle overrides just this node, never its siblings.
export const branchState=(all=false)=>({all,exceptions:new Set()});
export const isOpen=(state,key)=>!!state?.all!==!!state?.exceptions?.has(key);
export function setBranch(state,key,open=!isOpen(state,key)){
 const exceptions=new Set(state?.exceptions);
 if(open===!!state?.all)exceptions.delete(key);
 else exceptions.add(key);
 return {all:!!state?.all,exceptions};
}
export function toggleAllButtons(attr){
 return `<span class="branch-actions" role="group" aria-label="Все разделы">
  <button type="button" ${attr}="all">Развернуть всё</button>
  <button type="button" ${attr}="reset">Свернуть всё</button>
 </span>`;
}
