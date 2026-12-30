// Build static accommodation pages from the public catalog without running browser code.
const fs = require('node:fs');
const path = require('node:path');

function generate(home){
  const origin='https://www.villasboutiquelafortuna.com';
  const rooms=JSON.parse(home.match(/const ROOMS_DATA\s*=\s*(\[[\s\S]*?\])\s*;/)[1]);
  const gallery=JSON.parse(home.match(/galleries:\s*(\{[\s\S]*?\})\s*\}\s*;/)[1]);
  const consent=home.match(/<script>\s*document\.addEventListener\('DOMContentLoaded'[\s\S]*?<\/script>/)[0];
  if(!consent.includes('whatsapp_click')) throw Error('Missing analytics consent block');
  const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const slug=r=>r.name.normalize('NFD').toLowerCase().replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const path=(r,l)=>`/${l==='en'?'en/stays':'alojamientos'}/${slug(r)}.html`;
  const pages=new Map();
  if(rooms.length<25||new Set(rooms.map(slug)).size!==rooms.length) throw Error('Check room identifiers');
  const routes={};
  home = addGuides(home,rooms,gallery,pages,path,escape,origin,consent);
function addGuides(home,rooms,gallery,pages,path,escape,origin,consent){
  const groups=[
    ['jacuzzi-privado','private-hot-tub',r=>/jacuzzi (completamente )?privado/i.test(r.summary.es),
      ['Jacuzzi privado','Alojamientos con jacuzzi privado en La Fortuna','¿Preferís relajarte bajo techo o al aire libre? Studio Mapache tiene el jacuzzi dentro del estudio. Los Studio Atardecer lo tienen en la terraza trasera, con horario de 8 a. m. a 10 p. m. Para usarlo más tarde, compará Green Buddha y Firebush.'],
      ['Private hot tub','La Fortuna stays with a private hot tub','For an indoor soak, look at Studio Mapache. The Atardecer studios have a hot tub on the back terrace from 8 am to 10 pm. For a late soak after a day out, compare Green Buddha and Firebush.']],
    ['vista-volcan-arenal','arenal-volcano-view',r=>/vista al volcán arenal/i.test(r.summary.es),
      ['Vista al Arenal','Hospedaje con vista al Volcán Arenal','En los Studio Deluxe Vista podés ver el volcán desde la habitación. Si preferís una terraza con jacuzzi, compará las dos opciones Firebush y revisá el parqueo de cada una. La visibilidad depende del clima.'],
      ['Volcano views','Where to stay in La Fortuna with views of Arenal Volcano','The Deluxe Vista studios face the volcano from the bedroom. For a terrace and a hot tub, compare the two Firebush stays and check their parking arrangements. Cloud cover can affect the view.']],
    ['cabinas-economicas','budget-stays',r=>r.crc<=40000,
      ['Hasta ₡40 000','Cabinas económicas en La Fortuna','Estas opciones tienen una tarifa base de hasta ₡40 000 por noche. Si querés cocinar, compará los estudios Coati y Superior. Para cuatro huéspedes, fijate en la distribución de la cama y el sofá cama. Confirmá el total para tus fechas antes de reservar.'],
      ['Budget stays','Budget stays in La Fortuna, Costa Rica','These stays have a base rate of up to ₡40,000 per night. Compare Coati and Superior studios if you plan to cook. For four guests, check the bed and sofa bed layout. Confirm the total for your dates before booking.']],
    ['familias','family-stays',r=>Number(r.capacity.es.match(/\d+/)?.[0])>=4,
      ['Familias y grupos','Alojamientos para familias en La Fortuna','Para cuatro personas, los estudios con sofá cama permiten compartir un solo espacio. Si necesitás dos habitaciones separadas o viajan cinco personas, revisá Villa Pura Vida. Al consultar, indicá las edades de los niños y cuántas camas necesitan.'],
      ['Families and groups','Family stays in La Fortuna for four or five guests','Studios with a sofa bed let four guests share one space. For two separate bedrooms or a group of five, look at Villa Pura Vida. When checking availability, mention the ages of children and how many beds you need.']],
    ['villas-para-parejas','romantic-villas',r=>/^(Rainforest Wellness Villa|Romantic & Wellness Villa)/.test(r.name)&&/Hasta 2 personas/.test(r.capacity.es),
      ['Villas para parejas','Villas para parejas en La Fortuna','Las Rainforest Wellness Villas tienen terraza con hamaca y jacuzzi privado. Si preferís vistas al Arenal y al Cerro Chato, explorá las dos terrazas de Romantic & Wellness Villa. Para una fecha especial, consultá la disponibilidad antes de organizar el viaje.'],
      ['Couples','Romantic villas for two in La Fortuna','The Rainforest Wellness Villas have a terrace with a hammock and a private hot tub. For views of Arenal and Cerro Chato, explore the two terraces at Romantic & Wellness Villa. Check availability for your special date before planning the trip.']]
  ].filter(g=>rooms.some(g[2]));
  const route=(g,i)=>`/${i?'en/guides':'guias'}/${g[i]}.html`;
  const links=(i,current)=>groups.filter(g=>g!==current).map(g=>`<a href="${route(g,i)}">${escape(g[3+i][0])}</a>`).join('');
  for(const g of groups){
    const list=rooms.filter(g[2]).sort((a,b)=>a.crc-b.crc);
    for(const i of [0,1]){
      const lang=i?'en':'es', [label,title,intro]=g[3+i],url=origin+route(g,i);
      const photo=r=>new URL(gallery[r.id][0],origin).pathname;
      const cards=list.map((r,n)=>`<article><a href="${path(r,lang)}"><img ${n?'loading="lazy"':'fetchpriority="high"'} src="${photo(r)}" alt="${escape(r.name)}"><div><small>${escape(r.capacity[lang])}</small><h2>${escape(r.name)}</h2><p>${escape(r.summary[lang])}</p><b>${i?'US$'+r.usd+' per night':'₡'+r.crc.toLocaleString('en-US').replaceAll(',',' ')+' por noche'}</b><span>${i?'Photos and details':'Fotos y detalles'} →</span></div></a></article>`).join('');
      const query=(i?'Hello, could you check availability and rates for these options? ':'Hola, quisiera consultar disponibilidad y tarifas para estas opciones. ')+title;
      pages.set(route(g,i),`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | Villas Boutique</title><meta name="description" content="${escape(title)}. ${i?'Compare photos, nightly rates and availability in La Fortuna.':'Compará fotos, tarifas y disponibilidad en La Fortuna.'}">
<link rel="canonical" href="${url}"><link rel="alternate" hreflang="es" href="${origin+route(g,0)}"><link rel="alternate" hreflang="en" href="${origin+route(g,1)}">
<meta property="og:title" content="${title}"><meta property="og:type" content="website"><meta property="og:url" content="${url}"><meta property="og:image" content="${origin+photo(list[0])}"><meta property="og:description" content="${escape(intro)}">
${consent}
<style>*{box-sizing:border-box}body{margin:auto;width:min(1150px,91%);background:#0b1918;color:#faf6eb;font:16px/1.65 system-ui}header,nav{display:flex;flex-wrap:wrap;gap:14px;padding:22px 0}header{justify-content:space-between;border-bottom:1px solid #ffffff30}a{color:inherit;text-underline-offset:4px}header a:first-child{font:22px Georgia;text-decoration:none}h1,h2{font:normal clamp(35px,4vw,58px)/1.1 Georgia;margin:16px 0;max-width:830px}h2{font-size:26px}main{padding:35px 0}small,span,nav{color:#e2c490}main>p{max-width:770px}section{display:grid;gap:20px;grid-template-columns:repeat(auto-fit,minmax(min(310px,100%),1fr));margin:32px 0}article{background:#142a28;border-radius:18px;overflow:hidden}article a{display:flex;flex-direction:column;height:100%;text-decoration:none}article:hover{outline:1px solid #e2c490}img{width:100%;aspect-ratio:3/2;object-fit:cover}article div{display:flex;flex-direction:column;flex:1;padding:20px}article p{margin:0 0 18px}b{margin-top:auto}span{padding-top:10px}main>a{display:inline-block;background:#ead3a8;color:#102822;padding:12px 22px;border-radius:32px;font-weight:600;text-decoration:none}footer{padding:24px 0;border-top:1px solid #ffffff30}footer button{background:transparent;color:inherit}</style></head>
<body><header><a href="/">Villas Boutique La Fortuna</a><a href="${route(g,1-i)}">${i?'Español':'English'}</a></header><main><small>LA FORTUNA · COSTA RICA</small><h1>${title}</h1><p>${escape(intro)}</p>
<section>${cards}</section><p>${i?'Share your dates and guest count to confirm the total.':'Indicá las fechas y el número de huéspedes para confirmar el total.'}</p><a href="https://wa.me/50684510806?text=${encodeURIComponent(query)}" target="_blank" rel="noopener">${i?'Check dates on WhatsApp':'Consultar fechas por WhatsApp'}</a></main>
<footer><a href="/#alojamientos">${i?'All stays':'Todos los alojamientos'}</a><nav>${links(i,g)}</nav></footer></body></html>`);
    }
  }
  if(home.includes('id="stay-guides"'))return home;
  const nav=`<style>#stay-guides{max-width:1180px;margin:0 auto 30px;padding:0 20px}#stay-guides nav{display:flex;flex-wrap:wrap;gap:10px;justify-content:center}#stay-guides a{border:1px solid currentColor;border-radius:30px;font-size:14px;padding:8px 15px}#stay-guides a:hover{background:#ead3a8;color:#102822}html:lang(en) #stay-guides [lang=es],html:not(:lang(en)) #stay-guides [lang=en]{display:none}</style><div class="t-text-primary" id="stay-guides"><nav lang="es" aria-label="Guías de hospedaje">${links(0)}</nav><nav lang="en" aria-label="Stay guides">${links(1)}</nav></div>`;
  return home.replace(/<section id="alojamientos"[^>]*>/,s=>s+nav);
}

  for(const r of rooms){
    routes[r.id]={es:path(r,'es'),en:path(r,'en')};
    const photos=[...new Set(gallery[r.id])].map(src=>new URL(src,origin).pathname);
    if(!photos.length||!photos.every(src=>src.startsWith('/catalogo/'))) throw Error('Check photos for '+r.name);
    for(const lang of ['es','en']){
      const pick=(es,en)=>lang==='es'?es:en;
      const url=origin+path(r,lang), name=escape(r.name), title=name+' | La Fortuna, Costa Rica';
      const description=escape(`${r.name} en La Fortuna`.replace(' en ',pick(' en ',' in '))+'. '+r.capacity[lang]+'. '+r.summary[lang]);
      const message=pick('Hola, quisiera consultar disponibilidad y tarifa para ','Hello, could I check availability and rates for ')+r.name+'.';
      const related=rooms.filter(x=>x.id!==r.id).sort((a,b)=>Number(b.collection===r.collection)-Number(a.collection===r.collection)||Math.abs(a.crc-r.crc)-Math.abs(b.crc-r.crc)).slice(0,3);
      const schema={'@context':'https://schema.org','@type':'Accommodation',name:r.name,url,description:r.summary[lang],image:photos.map(src=>origin+src),containedInPlace:{'@type':'LodgingBusiness',name:'Villas Boutique La Fortuna',url:origin+'/',telephone:'+50684510806',address:{'@type':'PostalAddress',addressLocality:'La Fortuna',addressRegion:'Alajuela',addressCountry:'CR'}}};
      const cost='₡'+r.crc.toLocaleString('en-US').replaceAll(',',' ');
      pages.set(path(r,lang),`<!doctype html>
<html lang="${lang}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<link rel="alternate" hreflang="es" href="${origin+path(r,'es')}">
<link rel="alternate" hreflang="en" href="${origin+path(r,'en')}">
<link rel="alternate" hreflang="x-default" href="${origin+path(r,'es')}">
<meta property="og:type" content="website"><meta property="og:title" content="${title}">
<meta property="og:url" content="${url}"><meta property="og:description" content="${description}">
<meta property="og:image" content="${origin+photos[0]}"><meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify(schema).replaceAll('<','\\u003c')}</script>
${consent.replace("room || 'general'",'room || document.body.dataset.room')}
<style>
*{box-sizing:border-box}body{background:#0b1918;color:#faf6eb;font:16px/1.6 system-ui;margin:0}a{color:inherit;text-underline-offset:4px}header,main,footer{width:min(1140px,91%);margin:auto}header,nav{display:flex;justify-content:space-between;align-items:center;gap:1rem;flex-wrap:wrap}header{padding:21px 0;border-bottom:1px solid #ffffff30}header a:first-child{font:23px Georgia;text-decoration:none}main{padding:30px 0}article{display:grid;grid-template-columns:1.25fr 1fr;gap:4%;margin:24px 0 42px}small,h2{color:#e2c490;letter-spacing:.12em;text-transform:uppercase;font:600 13px system-ui}h1{font:normal clamp(36px,4vw,63px)/1.05 Georgia;margin:15px 0}h2{margin:32px 0 18px}img{display:block;width:100%;object-fit:cover;border-radius:14px}article img{aspect-ratio:5/4}ul{padding-left:20px}strong{font:29px Georgia}.cta{display:block;text-align:center;background:#ead3a8;color:#102822;padding:14px;border-radius:28px;text-decoration:none;font-weight:650;margin-top:20px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.grid img{aspect-ratio:4/3}.grid a:hover img{opacity:.86}footer{padding:26px 0 48px;border-top:1px solid #ffffff30}footer button{background:transparent;color:inherit}nav{justify-content:start;margin-bottom:26px}@media(max-width:760px){article{display:block}article img{margin-bottom:22px}.grid{grid-template-columns:1fr 1fr;gap:9px}header a:first-child{font-size:19px}}
</style></head><body data-room="${name}">
<header><a href="/">Villas Boutique La Fortuna</a><a href="${path(r,pick('en','es'))}">${pick('English','Español')}</a></header>
<main><a href="/#alojamientos">← ${pick('Todos los alojamientos','All stays')}</a>
<article><img src="${photos[0]}" alt="${name}, La Fortuna" fetchpriority="high">
<div><small>${escape(r.collectionLabel)} · La Fortuna</small><h1>${name}</h1>
<b>${escape(r.capacity[lang])} · ${escape(r.floor[lang])}</b><p>${escape(r.summary[lang])}</p>
<ul>${r.extra[lang].map(x=>`<li>${escape(x)}</li>`).join('')}</ul>
<strong>${pick(cost,'US$'+r.usd)}</strong> ${pick('por noche','per night')} · ${pick('US$'+r.usd,cost)}
<p>${pick('Consultá la tarifa para tus fechas y cantidad de huéspedes.','Confirm the rate for your dates and group size.')}</p>
<a class="cta" href="https://wa.me/50684510806?text=${encodeURIComponent(message)}" target="_blank" rel="noopener">${pick('Consultar disponibilidad por WhatsApp','Check availability on WhatsApp')}</a></div></article>
<h2>${pick('Galería','Gallery')}</h2><div class="grid">${photos.slice(1).map((src,i)=>`<a href="${src}" target="_blank" rel="noopener"><img loading="lazy" src="${src}" alt="${name} · ${pick('Foto','Photo')} ${i+2}"></a>`).join('')}</div>
<h2>${pick('Otros alojamientos','Other stays')}</h2><nav>${related.map(x=>`<a href="${path(x,lang)}">${escape(x.name)} →</a>`).join('')}</nav></main>
<footer>La Fortuna, Alajuela · Costa Rica<br><a href="/#ubicacion">${pick('Ubicación','Location')}</a> </footer></body></html>`);
    }
  }
  // Vercel can run the same build twice. Regenerate all room files each time.
  const alreadyLinked = home.includes('const ROOM_LINKS = ') && home.includes('Alojamientos · All stays');
  const marker=home.match(/\$\{room\.name\}\s*<\/h3>/)?.[0];
  if(!alreadyLinked && (!marker || !home.includes('</footer>'))) throw Error('Check homepage markup');
  const index=alreadyLinked ? home : home.replace(/const ROOMS_DATA\s*=/,()=>`const ROOM_LINKS = ${JSON.stringify(routes)};\nconst ROOMS_DATA =`).replace(marker,()=>'<a href="${ROOM_LINKS[room.id][state.lang] || ROOM_LINKS[room.id].es}">${room.name} ↗</a></h3>');
  const directory=`<details style="max-width:1100px;margin:24px auto;padding:12px"><summary style="cursor:pointer">Alojamientos · All stays</summary><ul style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px;padding:18px 0">${rooms.map(r=>`<li><a href="${path(r,'es')}">${escape(r.name)}</a> · <a href="${path(r,'en')}" lang="en" aria-label="${escape(r.name)} in English">EN</a></li>`).join('')}</ul></details>`;
  const sitemap='<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+['/',...pages.keys()].map(x=>`  <url><loc>${origin+x}</loc></url>`).join('\n')+'\n</urlset>\n';
  pages.set('/sitemap.xml',sitemap);
  pages.set('/index.html',alreadyLinked ? home : index.replace('</footer>',()=>directory+'</footer>'));
  return pages;
}

const root = path.join(__dirname,'public');
const source = fs.readFileSync(path.join(root,'index.html'),'utf8');
const output = generate(source);
for (const [url, html] of output) {
  const file = path.join(root,url.slice(1));
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,html);
}
console.log('Static catalog built:',output.size-2,'room pages');
