export const $=id=>document.getElementById(id);
export const pad=n=>String(n).padStart(2,'0');
export function safeUrl(u){try{const x=new URL(u,location.href);return /^https?:$/.test(x.protocol)?x.href:'#'}catch(e){return '#'}}
export function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
// Returns a sorted copy. Only the frequency order flips; ties stay on-air first, then earliest start, then name.
export function sortByFrequency(stations,order='asc'){const dir=order==='desc'?-1:1;return [...stations].sort((a,b)=>dir*(Number(a.frequency_khz)-Number(b.frequency_khz))||Number(!!b.on_air)-Number(!!a.on_air)||String(a.start_utc??'').localeCompare(String(b.start_utc??''))||String(a.station??'').localeCompare(String(b.station??'')))}
// size 0 (or less) means everything on one page. An out-of-range page is clamped.
export function paginate(total,page,size){const per=size>0?size:Math.max(1,total),pages=Math.max(1,Math.ceil(total/per)),current=Math.min(pages,Math.max(1,page||1)),start=(current-1)*per;return {page:current,pages,start,end:Math.min(total,start+per)}}
// First, last and the neighbours of the current page; null marks a gap.
export function pageNumbers(page,pages){const keep=[...new Set([1,page-1,page,page+1,pages])].filter(n=>n>=1&&n<=pages).sort((a,b)=>a-b),out=[];keep.forEach((n,i)=>{const gap=i?n-keep[i-1]:1;if(gap===2)out.push(n-1);else if(gap>2)out.push(null);out.push(n)});return out}
export function formatUpdated(value){if(!value)return 'not yet updated';const d=new Date(value);return Number.isNaN(d.valueOf())?value:d.toLocaleString()}
