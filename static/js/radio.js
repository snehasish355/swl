import {$,esc,safeUrl,pad,formatUpdated} from './util.js';
import {distanceKm} from './geo.js';
let indiaRadioMode='FM',indiaRadioRows=[];
export function setRadioAntennaOptions(){const fm=indiaRadioMode==='FM',select=$('radioAntenna'),options=fm?['Whip antenna','Dipole','Directional Yagi']:['Built-in ferrite rod','Passive tuned loop','Active loop','Long wire'];select.innerHTML=options.map(x=>`<option>${x}</option>`).join('');$('radioAntennaHelp').textContent=fm?'The antenna choice changes the tip on each card (element lengths) and stretches the local/regional/DX distance bands using assumed gains relative to a whip: dipole +2 dB, aimed Yagi +8 dB. It does not change which stations are listed, and no signal strength is predicted.':'The antenna choice changes the tip shown on each card (how that antenna behaves on MW). It does not change which stations are listed, and no signal strength is predicted.'}
export function radioAntennaNote(freqKhz){const antenna=$('radioAntenna').value;if(indiaRadioMode!=='FM'){const tips={'Built-in ferrite rod':'Picks up best broadside to the rod and has a null off its ends: rotate the radio to peak a station or null interference.','Passive tuned loop':'Tune it to the station. It is strongest in the plane of the loop with a sharp null broadside, which can reject local noise or a co-channel station.','Active loop':'Broadband and rotatable like a passive loop; a very strong local MW station can overload its amplifier.','Long wire':'Delivers the most signal but also the most local noise; strong local stations can overload the receiver. A good ground helps.'};return `${antenna}: ${tips[antenna]||''} MW reception depends on local noise, orientation, tuning and transmitter power; this tool cannot infer it.`}const mhz=freqKhz/1000,lambda=299.792458/mhz,quarter=lambda*.25*.95,half=lambda*.5*.95;return antenna==='Dipole'?`At ${mhz.toFixed(2)} MHz a half-wave dipole is about ${half.toFixed(2)} m end to end (≈0.95 × free-space λ/2), roughly ${(half/2).toFixed(2)} m per leg.`:antenna==='Directional Yagi'?`At ${mhz.toFixed(2)} MHz a Yagi's driven element is about ${(lambda*.47).toFixed(2)} m (≈0.47 λ), with a reflector roughly 5% longer and directors roughly 5% shorter. Gain depends on boom length; aim it at the transmitter and match its polarization.`:`At ${mhz.toFixed(2)} MHz a quarter-wave whip is about ${quarter.toFixed(2)} m (≈0.95 × free-space λ/4); practical loading and mounting change this.`}
export async function loadIndiaRadio(){const query=$('radioQuery').value.trim(),params=new URLSearchParams({mode:indiaRadioMode,q:query});$('radioStatus').textContent='Searching local Wikipedia-derived catalogue…';try{const response=await fetch(`/api/radio?${params}`),data=await response.json();if(!response.ok)throw new Error(data.error||'Could not load catalogue');indiaRadioRows=data.stations||[];renderIndiaRadio(data)}catch(error){$('radioStatus').textContent=`Radio catalogue unavailable: ${error.message}`;$('radioCards').innerHTML=''}}
export function radioNorm(value){return String(value||'').toLowerCase().replace(/\([^)]*\)/g,' ').replace(/[^a-z0-9]+/g,' ').trim()}
export function radioCanonical(value){const key=radioNorm(value).split(',')[0].trim(),aliases={calcutta:'kolkata',bombay:'mumbai',madras:'chennai',bangalore:'bengaluru',allahabad:'prayagraj','national capital region':'delhi',ncr:'delhi'};return aliases[key]||key}
export function radioLocalCity(){const entered=radioCanonical($('loc').value),match=indiaRadioRows.find(row=>radioCanonical(row.city)===entered);if(match)return radioCanonical(match.city);const rxLat=Number($('lat').value),rxLon=Number($('lon').value),near=indiaRadioRows.map(row=>({...row,d:row.lat!=null&&row.lon!=null?distanceKm(rxLat,rxLon,Number(row.lat),Number(row.lon)):Infinity})).sort((a,b)=>a.d-b.d)[0];return near&&near.d<=50?radioCanonical(near.city):entered}
export const radioStateMap={kolkata:'West Bengal',asansol:'West Bengal',siliguri:'West Bengal',patna:'Bihar',bhagalpur:'Bihar',darbhanga:'Bihar',muzaffarpur:'Bihar',ranchi:'Jharkhand',jamshedpur:'Jharkhand',bhubaneswar:'Odisha',cuttack:'Odisha',balasore:'Odisha',santiniketan:'West Bengal',suri:'West Bengal',jaipur:'Rajasthan',delhi:'Delhi',mumbai:'Maharashtra',bengaluru:'Karnataka',chennai:'Tamil Nadu',hyderabad:'Telangana',dhaka:'Bangladesh',rajshahi:'Bangladesh',khulna:'Bangladesh'};
export function radioReceiverState(){const city=radioLocalCity();const direct=Object.entries(radioStateMap).find(([name])=>city===name||city.includes(name));if(direct)return direct[1];const row=indiaRadioRows.find(item=>radioCanonical(item.city)===city&&item.state&&item.state!=='India');return row?.state||''}
export const radioNeighborStateMap={
 'Andhra Pradesh':['Telangana','Karnataka','Tamil Nadu','Odisha','Chhattisgarh'],
 'Arunachal Pradesh':['Assam','Nagaland'],
 Assam:['Arunachal Pradesh','Nagaland','Manipur','Mizoram','Tripura','Meghalaya','West Bengal'],
 Bihar:['Uttar Pradesh','Jharkhand','West Bengal'],
 Chhattisgarh:['Madhya Pradesh','Maharashtra','Telangana','Andhra Pradesh','Odisha','Jharkhand','Uttar Pradesh'],
 Goa:['Maharashtra','Karnataka'],
 Gujarat:['Rajasthan','Madhya Pradesh','Maharashtra'],
 Haryana:['Punjab','Himachal Pradesh','Rajasthan','Uttar Pradesh','Delhi','Chandigarh'],
 'Himachal Pradesh':['Punjab','Haryana','Uttarakhand','Jammu and Kashmir','Ladakh'],
 'Jammu and Kashmir':['Himachal Pradesh','Punjab','Ladakh'],
 Jharkhand:['Bihar','Uttar Pradesh','Chhattisgarh','Odisha','West Bengal'],
 Karnataka:['Goa','Maharashtra','Telangana','Andhra Pradesh','Tamil Nadu','Kerala'],
 Kerala:['Karnataka','Tamil Nadu'],
 'Madhya Pradesh':['Rajasthan','Gujarat','Maharashtra','Chhattisgarh','Uttar Pradesh'],
 Maharashtra:['Gujarat','Madhya Pradesh','Chhattisgarh','Telangana','Karnataka','Goa'],
 Manipur:['Nagaland','Assam','Mizoram'],
 Meghalaya:['Assam'],
 Mizoram:['Assam','Manipur','Tripura'],
 Nagaland:['Assam','Arunachal Pradesh','Manipur'],
 Odisha:['West Bengal','Jharkhand','Chhattisgarh','Andhra Pradesh'],
 Punjab:['Himachal Pradesh','Haryana','Rajasthan','Jammu and Kashmir','Chandigarh'],
 Rajasthan:['Punjab','Haryana','Uttar Pradesh','Madhya Pradesh','Gujarat'],
 Sikkim:['West Bengal'],
 'Tamil Nadu':['Kerala','Karnataka','Andhra Pradesh'],
 Telangana:['Maharashtra','Chhattisgarh','Andhra Pradesh','Karnataka'],
 Tripura:['Assam','Mizoram'],
 'Uttar Pradesh':['Uttarakhand','Himachal Pradesh','Haryana','Delhi','Rajasthan','Madhya Pradesh','Chhattisgarh','Jharkhand','Bihar'],
 Uttarakhand:['Himachal Pradesh','Uttar Pradesh'],
 'West Bengal':['Assam','Bihar','Jharkhand','Odisha','Sikkim'],
 Delhi:['Haryana','Uttar Pradesh'],
 Chandigarh:['Punjab','Haryana'],
 Ladakh:['Jammu and Kashmir','Himachal Pradesh']
};
// Assumed receive gain relative to a telescopic whip (dB). A rough guide, not a measurement.
export const FM_ANTENNA_GAIN_DB={'Whip antenna':0,'Dipole':2,'Directional Yagi':8};
export function radioReachScale(){return indiaRadioMode==='FM'?Math.pow(10,(FM_ANTENNA_GAIN_DB[$('radioAntenna').value]||0)/20):1}
export function radioReachTier(distance){if(distance==null)return 'distance unavailable';const k=radioReachScale();if(indiaRadioMode==='FM'){const note=k>1.01?` (distance bands ×${k.toFixed(1)} for ${$('radioAntenna').value.toLowerCase()})`:'';return (distance<=150*k?'local/regional distance':distance<=500*k?'regional fringe distance':'long-distance FM DX')+note}return distance<=300?'nearby MW distance':distance<=1000?'regional/night-path distance':'long-distance MW DX'}
export function radioDistanceText(distance){if(distance==null)return '';return distance<15?' · in your city / same area':' · approx. '+Math.round(distance).toLocaleString()+' km away'}
export function renderIndiaRadio(data){
 const rxLat=Number($('lat').value),rxLon=Number($('lon').value),localRadius=Math.min(50,Math.max(1,Number($('radioLocalRange').value)||50)),nearbyMax=Math.min(200,Math.max(localRadius+1,Number($('radioNearbyRange').value)||200)),scope=$('radioScope').value,localCity=radioLocalCity(),rxState=radioReceiverState(),rxCountry=rxState==='Bangladesh'?'BD':rxState?'IN':'';
 $('radioLocalRange').value=String(localRadius);$('radioNearbyRange').value=String(nearbyMax);
 const rows=[...indiaRadioRows].map(row=>({...row,distance:row.lat!=null&&row.lon!=null?distanceKm(rxLat,rxLon,Number(row.lat),Number(row.lon)):null,local:radioCanonical(row.city)===localCity,country:row.state==='Bangladesh'?'BD':'IN'})).filter(row=>{
  if(scope==='local')return row.distance!==null&&row.distance<=localRadius;
  if(scope==='nearby')return !!rxState&&row.country===rxCountry&&row.state===rxState&&row.distance!==null&&row.distance>localRadius&&row.distance<=nearbyMax;
  if(scope==='neighborStates'){const bordering=radioNeighborStateMap[rxState]||[];return rxCountry==='IN'&&bordering.includes(row.state)&&row.country==='IN'}
  if(scope==='state')return !!rxState&&row.country===rxCountry&&row.state===rxState;
  if(scope==='country')return !!rxCountry&&row.country===rxCountry;
  return scope==='all';
 }).sort((a,b)=>(a.distance??Infinity)-(b.distance??Infinity));
 const visible=rows.slice(0,100),catalogue=data.catalogue||{},scopeLabel={local:`within ${localRadius} km`,nearby:`${localRadius}–${nearbyMax} km · same state and country`,neighborStates:`bordering states of ${rxState||'unknown state'} · India only`,state:`${rxState||'state unavailable'} only`,country:rxCountry==='BD'?'Bangladesh only':rxCountry==='IN'?'India only':'country unavailable',all:'all sourced countries'}[scope];
 $('radioStatus').textContent=`${visible.length.toLocaleString()} ${indiaRadioMode} entries · scope: ${scopeLabel} · distances use station-city centres and are approximate. Reception is not predicted.`;
 if(!visible.length){$('radioCards').innerHTML='<div class="notice">No stations match this scope and range. Check the receiver location and coordinates, or widen the radius.</div>';return}
 $('radioCards').innerHTML=visible.map(row=>`<article class="radioCard"><h3>${esc(row.station)}</h3><div class="radioFreq">${esc(row.frequency_display)}</div>${row.frequency_check?`<div class="radioNote" style="color:var(--amber)">⚠ ${esc(row.frequency_check)}</div>`:''}<div class="radioMeta">${esc([row.city,row.state].filter(Boolean).join(', '))}${radioDistanceText(row.distance)} · ${esc(radioReachTier(row.distance))}</div><div class="radioNote"><b>Source: ${esc(row.source_label||'Wikipedia listing')}</b><br>${esc(row.data_quality)}${row.details?`<br>${esc(row.details)}`:''}<br><span>Antenna: ${esc(radioAntennaNote(Number(row.frequency_khz)))}</span><br><a href="${esc(safeUrl(row.station_url))}" target="_blank" rel="noopener">Station article ↗</a> · <a href="${esc(safeUrl(row.page_url))}" target="_blank" rel="noopener">Frequency list ↗</a></div></article>`).join('')
}
export function rerenderIndiaRadio(){if(indiaRadioRows.length)renderIndiaRadio({count:indiaRadioRows.length,catalogue:{updated_at:''}})}
export async function initIndiaRadio(){try{const config=await fetch('/api/config').then(r=>r.json()),modes=config.modes||{},buttons=[...document.querySelectorAll('[data-radio-mode]')],enabled=buttons.filter(b=>modes[b.dataset.radioMode.toLowerCase()]?.enabled);buttons.forEach(b=>b.hidden=!modes[b.dataset.radioMode.toLowerCase()]?.enabled);if(!enabled.length){$('indiaRadioPanel').hidden=true;$('tabBtnFm').hidden=true;return}if(!modes[indiaRadioMode.toLowerCase()]?.enabled){indiaRadioMode=enabled[0].dataset.radioMode;enabled[0].setAttribute('aria-pressed','true')}enabled.forEach(button=>button.addEventListener('click',()=>{indiaRadioMode=button.dataset.radioMode;buttons.forEach(b=>b.setAttribute('aria-pressed',String(b===button)));setRadioAntennaOptions();loadIndiaRadio()}));setRadioAntennaOptions();['radioAntenna','radioLocalRange','radioNearbyRange','radioScope'].forEach(id=>$(id).addEventListener('change',()=>{if(indiaRadioRows.length)renderIndiaRadio({count:indiaRadioRows.length,catalogue:{updated_at:''}})}));let radioQueryTimer;$('radioQuery').addEventListener('input',()=>{clearTimeout(radioQueryTimer);radioQueryTimer=setTimeout(loadIndiaRadio,250)});$('radioRefresh').addEventListener('click',async()=>{const button=$('radioRefresh');button.disabled=true;button.textContent='Updating…';$('radioStatus').textContent='Refreshing SW schedules and India FM/MW listings, including AIR from the All India Radio page…';try{const started=await fetch('/api/radio/update',{method:'POST'});if(!started.ok)throw new Error('Could not start catalogue refresh');let running=true;while(running){await new Promise(resolve=>setTimeout(resolve,1200));const status=await fetch('/api/status').then(r=>r.json());running=!!status.refresh_running;if(!running){const radio=status.radio_catalogue||{};$('radioStatus').textContent=`Update finished. India radio catalogue: ${Number(radio.count||0)} records · ${radio.last_error?'refresh failed: '+radio.last_error:radio.updated_at?formatUpdated(radio.updated_at):'refresh failed; see database status above'}.`;}}await loadIndiaRadio()}catch(error){$('radioStatus').textContent=`Update failed: ${error.message}`}finally{button.disabled=false;button.textContent='Refresh radio data'}});loadIndiaRadio()}catch(error){$('radioStatus').textContent=`Radio mode configuration unavailable: ${error.message}`}}
