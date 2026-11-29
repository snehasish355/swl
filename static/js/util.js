export const $=id=>document.getElementById(id);
export const pad=n=>String(n).padStart(2,'0');
export function safeUrl(u){try{const x=new URL(u,location.href);return /^https?:$/.test(x.protocol)?x.href:'#'}catch(e){return '#'}}
export function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
// Returns a sorted copy: by frequency (only this flips), then broadcaster country (unlisted last), start time and name,
// so the broadcasts that share a country card sit together in time order.
export function sortByFrequency(stations,order='asc'){const dir=order==='desc'?-1:1,text=v=>String(v??''),country=s=>s.broadcaster_country||'';return [...stations].sort((a,b)=>dir*(Number(a.frequency_khz)-Number(b.frequency_khz))||Number(!country(a))-Number(!country(b))||country(a).localeCompare(country(b))||text(a.start_utc).localeCompare(text(b.start_utc))||text(a.station).localeCompare(text(b.station)))}
// Joins listings that continue one another (same station, language, site, days, power and beam; one ends as the next
// starts) into one slot such as 00:00–02:00. The originals stay in .segments. Input must be in start-time order.
export function joinBackToBack(stations){const out=[],open=new Map();stations.forEach(s=>{(s.segments||[s]).forEach(part=>{const key=[Number(part.frequency_khz).toFixed(1),part.station,part.language,part.site,part.days,part.power_kw,part.azimuth,part.broadcaster_country].join('|'),at=open.get(key),prev=at==null?null:out[at];
if(prev&&prev.end_utc===part.start_utc&&part.start_utc!=='00:00'){const segments=[...(prev.segments||[prev]),part],windows=[...new Set(segments.flatMap(x=>x.other_windows||[]))];out[at]={...prev,end_utc:part.end_utc,on_air:segments.some(x=>x.on_air),source_count:Math.min(...segments.map(x=>x.source_count||1)),last_seen:segments.map(x=>x.last_seen||'').sort()[0],other_windows:windows,segments}}
else{open.set(key,out.length);out.push(part)}})});return out}
// Neighbouring entries with the same frequency and broadcaster country share one card.
export function countryGroups(stations,unlisted='??'){const groups=[];stations.forEach((s,i)=>{const freq=Number(s.frequency_khz).toFixed(1),country=s.broadcaster_country||unlisted,last=groups.at(-1);if(last&&last.freq===freq&&last.country===country)last.indices.push(i);else groups.push({freq,country,indices:[i]})});return groups}
// size 0 (or less) means everything on one page. An out-of-range page is clamped.
export function paginate(total,page,size){const per=size>0?size:Math.max(1,total),pages=Math.max(1,Math.ceil(total/per)),current=Math.min(pages,Math.max(1,page||1)),start=(current-1)*per;return {page:current,pages,start,end:Math.min(total,start+per)}}
// First, last and the neighbours of the current page; null marks a gap.
export function pageNumbers(page,pages){const keep=[...new Set([1,page-1,page,page+1,pages])].filter(n=>n>=1&&n<=pages).sort((a,b)=>a-b),out=[];keep.forEach((n,i)=>{const gap=i?n-keep[i-1]:1;if(gap===2)out.push(n-1);else if(gap>2)out.push(null);out.push(n)});return out}
export function formatUpdated(value){if(!value)return 'not yet updated';const d=new Date(value);return Number.isNaN(d.valueOf())?value:d.toLocaleString()}
