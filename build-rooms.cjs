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
