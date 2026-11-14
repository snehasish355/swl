export const $=id=>document.getElementById(id);
export const pad=n=>String(n).padStart(2,'0');
export function safeUrl(u){try{const x=new URL(u,location.href);return /^https?:$/.test(x.protocol)?x.href:'#'}catch(e){return '#'}}
export function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
export function formatUpdated(value){if(!value)return 'not yet updated';const d=new Date(value);return Number.isNaN(d.valueOf())?value:d.toLocaleString()}
