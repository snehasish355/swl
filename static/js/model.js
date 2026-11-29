import {bands} from './data.js';
import {bearing,distanceKm,dest} from './geo.js';
/*MODEL-START*/
const D2R=Math.PI/180,R_E=6371,EIRP_DBW=55,KTB_DBW=-204+10*Math.log10(5000),RX_NF_DB=20;
const NOISE_ENV={quiet:{c:53.6,d:28.6},suburban:{c:72.5,d:27.7},urban:{c:76.8,d:27.7},storm:{c:72.5,d:27.7}};
function pwrSum(...db){return 10*Math.log10(db.reduce((a,x)=>a+Math.pow(10,x/10),0))}
function normCdf(z){const t=1/(1+0.2316419*Math.abs(z)),d=0.3989423*Math.exp(-z*z/2),p=d*t*(0.3193815+t*(-0.3565638+t*(1.781478+t*(-1.821256+t*1.330274))));return z>0?1-p:p}
function pcOffsetHours(y,m,d,hh,mm){return -new Date(y,m-1,d,hh,mm).getTimezoneOffset()/60}
/* Sun position. The entered time is local to the chosen UTC offset (blank = this PC's zone). */
function solar(lat,lon,date,time,tzField){
 const [y,m,d]=date.split('-').map(Number),[hh,mm]=time.split(':').map(Number);
 const tzNum=(tzField===''||tzField==null)?NaN:Number(tzField);
 const tz=Number.isFinite(tzNum)?tzNum:pcOffsetHours(y,m,d,hh,mm);
 const u=new Date(Date.UTC(y,m-1,d,hh,mm)-tz*3600000);
 const uy=u.getUTCFullYear(),um=u.getUTCMonth()+1,ud=u.getUTCDate(),utc=u.getUTCHours()+u.getUTCMinutes()/60;
 const N=Math.floor((Date.UTC(uy,um-1,ud)-Date.UTC(uy,0,0))/86400000),B=2*Math.PI*(N-81)/364;
 const eqMin=9.87*Math.sin(2*B)-7.53*Math.cos(B)-1.5*Math.sin(B),decl=23.44*D2R*Math.sin(B);
 const solarT=((utc+lon/15+eqMin/60)%24+24)%24,H=(solarT-12)*15*D2R,p=lat*D2R;
 const elev=Math.asin(Math.sin(p)*Math.sin(decl)+Math.cos(p)*Math.cos(decl)*Math.cos(H))/D2R;
 return{N,solarT,elev,utc,tz,month:um,eqMin,utcMs:u.getTime()};
}
/* Centred-dipole geomagnetic latitude (pole ~80.8N, 287.3E). */
function geomagLat(lat,lon){const pl=80.8*D2R,pn=-72.7*D2R,p=lat*D2R,l=lon*D2R;return Math.asin(Math.sin(p)*Math.sin(pl)+Math.cos(p)*Math.cos(pl)*Math.cos(l-pn))/D2R}
/* Simplified F2 critical frequency: solar cycle, day/night, season, equatorial anomaly, geomagnetic activity. */
function ionosphere(s,lat,lon,sfi,kp){
 const ssn=Math.max(0,(sfi-67)/0.7),mlat=Math.abs(geomagLat(lat,lon)),day=1/(1+Math.exp(-(s.elev-5)/6));
 const dayF=5.0+0.05*ssn,nightF=2.5+0.025*ssn;let fo=nightF+(dayF-nightF)*day;
 const crest=Math.exp(-Math.pow((mlat-15)/10,2));
 fo*=1+0.12*crest*day;
 fo*=1+0.25*crest*Math.min(1,ssn/80)*Math.exp(-Math.pow((s.solarT-20)/2.5,2)); /* post-sunset enhancement near the crests */
 fo*=1+0.06*Math.cos(4*Math.PI*(s.N-80)/365);                                  /* semiannual (equinox) peak */
 const kpSens=0.02+0.04*Math.min(1,Math.max(0,(mlat-10)/50)),kpFactor=Math.max(0.5,1-kpSens*Math.max(0,kp-3));fo*=kpFactor; /* storm-time depression grows with geomagnetic latitude */
 return{ssn,mlat,day,foF2:Math.max(1.5,fo),kpFactor};
}
function hopGeometry(hopKm,h){const th=hopKm/(2*R_E),ratio=R_E/(R_E+h),beta=Math.atan2(Math.cos(th)-ratio,Math.sin(th));return{beta,x:ratio*Math.cos(beta)}}
function mufFactor(hopKm){const g=hopGeometry(hopKm,300);return 1/Math.sqrt(Math.max(1e-3,1-g.x*g.x))}
function dSecant(hopKm){const beta=hopGeometry(hopKm,300).beta,x=(R_E/(R_E+100))*Math.cos(beta);return Math.min(6,1/Math.sqrt(Math.max(1e-3,1-x*x)))}
function absorptionDb(f,s,ssn,secD){const c=s.elev>0?Math.max(0.02,Math.sin(s.elev*D2R)):0.02*Math.exp(s.elev/8);return 200*(1+0.0037*ssn)*Math.pow(c,0.75)*secD/Math.pow(f+1,2)}
/* External noise figure in dB above kT0 (man-made + galactic + atmospheric, power sum). */
function noiseFa(f,env,cut,day,storm){const man=env.c-cut-env.d*Math.log10(f),gal=52-23*Math.log10(f),atm=48+14*(1-day)+(storm?12:0)-28*Math.log10(f/3);return pwrSum(man,gal,atm)}
/* Receive-antenna loss and local-noise rejection at band/frequency b (b.mid in kHz). */
function antennaLoss(p,b){
 const f=b.mid/1000,lambdaFt=983.57/f;
 if(p.antennaType!=='wire'){const inRange=b.mid>=p.profileLow&&b.mid<=p.profileHigh;return{lossDb:inRange?3:25,manmadeCut:inRange?6:0,inRange,mhz:f,lambdaFt,ratio:null}}
 const ratio=p.wireFt/lambdaFt,phase=((ratio%0.5)+0.5)%0.5,quarterDist=Math.abs(phase-0.25),halfDist=Math.min(phase,0.5-phase);
 let match=p.feed==='hiz'?88-(halfDist/0.25)*38:p.feed==='unun'?92-(quarterDist/0.25)*40:82-(quarterDist/0.25)*40;
 if(p.feed==='unun')match+=p.hasCounterpoise?5:-8;else if(p.feed==='50')match+=p.hasCounterpoise?3:-6;
 const shortLoss=ratio<0.25?Math.min(30,20*Math.log10(0.25/Math.max(ratio,0.01))):0,mismatch=Math.max(0,100-Math.min(100,match))*0.1;
 return{lossDb:shortLoss+mismatch,manmadeCut:0,ratio,lambdaFt,mhz:f};
}
/* One transmitter-to-listener link. Unlike the band cards, the ionosphere is evaluated along the real
   great-circle path: at the middle of every hop. The path MUF is the lowest hop MUF (one closed hop
   closes the path) and D-layer absorption is summed hop by hop with each hop's own sun height.
   Noise is the listener's. tx: {lat, lon}; fMHz; eirp in dBW. */
function pathLink(p,tx,fMHz,eirp){
 const dist=Math.max(300,distanceKm(tx.lat,tx.lon,p.lat,p.lon)),hops=Math.max(1,Math.ceil(dist/4000)),hopKm=dist/hops;
 const brg=bearing(tx.lat,tx.lon,p.lat,p.lon),secD=dSecant(hopKm),mf=mufFactor(hopKm);
 let muf=Infinity,absDb=0,worst=null;
 for(let i=0;i<hops;i++){
  const [lat,lon]=dest(tx.lat,tx.lon,brg,(i+0.5)*hopKm),s=solar(lat,lon,p.date,p.time,p.tz),io=ionosphere(s,lat,lon,p.sfi,p.kp),m=io.foF2*mf;
  if(m<muf){muf=m;worst={lat,lon,elev:s.elev,foF2:io.foF2}}
  absDb+=absorptionDb(fMHz,s,io.ssn,secD);
 }
 const sRx=solar(p.lat,p.lon,p.date,p.time,p.tz),ioRx=ionosphere(sRx,p.lat,p.lon,p.sfi,p.kp);
 const env=NOISE_ENV[p.noise]||NOISE_ENV.suburban,storm=p.noise==='storm'||!!p.stormWx,ant=antennaLoss(p,{mid:fMHz*1000});
 const pOpen=normCdf((muf-fMHz)/(0.14*muf));
 const fspl=32.44+20*Math.log10(dist*1.05)+20*Math.log10(fMHz),extra=12+3*(hops-1);
 const ps=eirp-fspl-extra-absDb-ant.lossDb,fa=noiseFa(fMHz,env,ant.manmadeCut,ioRx.day,storm);
 const noise=KTB_DBW+pwrSum(fa-ant.lossDb,RX_NF_DB),snr=ps-noise,q=1/(1+Math.exp(-(snr-25)/8));
 return{dist,hops,hopKm,muf,worst,pOpen,absDb,snr,fa,score:100*pOpen*q,ant};
}
function computeModel(p){
 const s=solar(p.lat,p.lon,p.date,p.time,p.tz),iono=ionosphere(s,p.lat,p.lon,p.sfi,p.kp);
 const hops=Math.max(1,Math.ceil(p.pathKm/4000)),hopKm=p.pathKm/hops,muf=iono.foF2*mufFactor(hopKm),secD=dSecant(hopKm);
 const env=NOISE_ENV[p.noise]||NOISE_ENV.suburban,storm=p.noise==='storm'||!!p.stormWx;
 const link=(f,ant,eirp=EIRP_DBW)=>{
  const pOpen=normCdf((muf-f)/(0.14*muf)),absDb=hops*absorptionDb(f,s,iono.ssn,secD);
  const fspl=32.44+20*Math.log10(p.pathKm*1.05)+20*Math.log10(f),extra=12+3*(hops-1);
  const ps=eirp-fspl-extra-absDb-ant.lossDb,fa=noiseFa(f,env,ant.manmadeCut,iono.day,storm);
  const noise=KTB_DBW+pwrSum(fa-ant.lossDb,RX_NF_DB),snr=ps-noise,q=1/(1+Math.exp(-(snr-25)/8));
  return{pOpen,absDb,snr,fa,score:100*pOpen*q};
 };
 const antennaFor=b=>antennaLoss(p,b);
 const ideal={lossDb:0,manmadeCut:0},scores=bands.map(b=>{
  const ant=antennaFor(b),ref=link(b.mid/1000,ideal),act=link(b.mid/1000,ant);
  return{band:b,ant,ref,act,propagation:Math.max(1,Math.round(ref.score)),overall:Math.max(1,Math.round(act.score)),antenna:Math.round(Math.max(5,Math.min(100,100-3.5*ant.lossDb)))};
 });
 return{s,iono,muf,hops,hopKm,env,storm,scores,link,antennaFor,noise10:noiseFa(10,env,0,iono.day,storm)};
}
/*MODEL-END*/
export {D2R,R_E,EIRP_DBW,NOISE_ENV,pwrSum,normCdf,solar,geomagLat,ionosphere,mufFactor,dSecant,absorptionDb,noiseFa,antennaLoss,pathLink,computeModel};
