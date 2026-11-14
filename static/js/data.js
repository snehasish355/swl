export const bands=[
 {name:'120 m',key:'120m',lo:2300,hi:2500,mid:2400,desc:'Tropical-region broadcasts'},
 {name:'90 m',key:'90m',lo:3200,hi:3400,mid:3300,desc:'Mostly tropical / regional'},
 {name:'75 m',key:'75m',lo:3900,hi:4050,mid:3975,desc:'Strongest after dark'},
 {name:'60 m',key:'60m',lo:4700,hi:5100,mid:4900,desc:'Tropical and regional'},
 {name:'49 m',key:'49m',lo:5800,hi:6300,mid:6100,desc:'Reliable evening / night'},
 {name:'41 m',key:'41m',lo:7200,hi:7600,mid:7350,desc:'Useful around dusk and night'},
 {name:'31 m',key:'31m',lo:9300,hi:9995,mid:9600,desc:'Versatile day-to-night band'},
 {name:'25 m',key:'25m',lo:11500,hi:12200,mid:11800,desc:'Good daytime and evening'},
 {name:'22 m',key:'22m',lo:13500,hi:13900,mid:13700,desc:'Daytime / afternoon'},
 {name:'19 m',key:'19m',lo:15000,hi:15900,mid:15400,desc:'Strong daytime band'},
 {name:'16 m',key:'16m',lo:17400,hi:17995,mid:17700,desc:'Best with a lively ionosphere'},
 {name:'15 m',key:'15m',lo:18800,hi:19100,mid:19000,desc:'Little broadcast activity'},
 {name:'13 m',key:'13m',lo:21450,hi:21995,mid:21600,desc:'Daytime; higher solar activity helps'},
 {name:'11 m',key:'11m',lo:25500,hi:26200,mid:25800,desc:'Sparse broadcast activity'}
];
export const antennaProfiles={
 mla30plus:{label:'MLA-30+ active loop',low:500,high:30000,score:88,detail:'Broadband receive loop; range model only. Rotation can help null local interference.',source:'https://www.tecsunradios.com.au/store/product/mla-30-shortwave-loop-antenna/'},
 mla30:{label:'MLA-30 active loop',low:500,high:30000,score:88,detail:'Modeled using the commonly published 0.5–30 MHz coverage; listings and revisions vary.',source:'https://www.tecsunradios.com.au/store/product/mla-30-shortwave-loop-antenna/'},
 an48x:{label:'Tecsun AN-48X active loop',low:3500,high:20000,score:86,detail:'Published shortwave range is 3.5–20 MHz; lower bands and higher bands fall outside that range.',source:'https://www.tecsun-radios.com/product/an48x-loop-antenna/'},
 aorLa400:{label:'AOR LA400 shielded loop',low:150,high:30000,score:86,detail:'150 kHz–30 MHz aligned range; this model assumes its tuning is set for the listening frequency.',source:'https://www.aorusa.com/support/manuals/LA400_manual.pdf'},
 bonitoFx:{label:'Bonito MegaLoop FX active loop',low:9,high:180000,score:86,detail:'Wideband loop preset; check the exact version and installation details.',source:'https://www.hamradio.co.uk/accessories/accessories-by-manufacturer/bonito-megaloop-fx-active-loop-antenna-pd-14549'},
 k480wla:{label:'K-480WLA active loop',low:500,high:500000,score:86,detail:'0.5–500 MHz coverage (SW mode 2–30 MHz), 0–30 dB adjustable gain, 50 Ω output, built-in MW/FM band-stop filters. Coverage-only model; gain setting and filter losses are not modelled.',source:''}
};
