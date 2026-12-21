const $ = id => document.getElementById(id);
const KEY = 'reelpick.v1', PREFS = 'reelpick.prefs';
const SAMPLE = [["Perfect Days",2023],["In the Mood for Love",2000],["Paris, Texas",1984],["Stalker",1979],["Aftersun",2022],["Chungking Express",1994],["The Apartment",1960],["Past Lives",2023],["Portrait of a Lady on Fire",2019],["Mulholland Drive",2001],["Seven Samurai",1954],["Lost in Translation",2003],["Burning",2018],["Before Sunrise",1995],["Cléo from 5 to 7",1962],["The Zone of Interest",2023],["Drive My Car",2021],["Spirited Away",2001],["Heat",1995],["Ida",2013]];

/* state */
let S = load();
let P = {theme:'', tmdb:'', sort:'title'};
try{ Object.assign(P, JSON.parse(localStorage.getItem(PREFS))); }catch(e){}
const F = {decade:'', genre:'', len:''};
let cur = null, spinning = false, seg = 'todo', view = 'pick';

function load(){
  try{ const d = JSON.parse(localStorage.getItem(KEY)); if(d && Array.isArray(d.films)) return d; }catch(e){}
  return {films: SAMPLE.map(([n,y]) => mk(n,y,'')), watched:[], history:[], sample:true};
}
function save(){ try{ localStorage.setItem(KEY, JSON.stringify(S)); }catch(e){ toast('Storage is full. Changes may not be kept.'); } }
function savePrefs(){ try{ localStorage.setItem(PREFS, JSON.stringify(P)); }catch(e){} }
function mk(name, year, uri){ year = parseInt(year)||null; return {id:(uri||(name+'|'+(year||''))).toLowerCase(), name, year, uri}; }
const esc = s => String(s??'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const byId = id => S.films.find(f => f.id === id);
const isW = id => S.watched.includes(id);
const wait = ms => new Promise(r => setTimeout(r, ms));

/* film data: Wikipedia + Wikidata by default, TMDB with the user's own key. Cached in IndexedDB. */
const M = new Map();
const db = new Promise(ok => { try{ const r = indexedDB.open('reelpick', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('meta'); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); }catch(e){ ok(null); } });
async function loadMeta(){
  const d = await db; if(!d) return;
  await new Promise(ok => { const c = d.transaction('meta').objectStore('meta').openCursor();
    c.onsuccess = () => { const x = c.result; if(x){ M.set(x.key, x.value); x.continue(); } else ok(); }; c.onerror = ok; });
}
async function putMeta(id, m){ M.set(id, m); const d = await db; if(d) try{ d.transaction('meta','readwrite').objectStore('meta').put(m, id); }catch(e){} }
async function clearMeta(){ M.clear(); const d = await db; if(d) d.transaction('meta','readwrite').objectStore('meta').clear(); }

const GENRES = [['Action',/action|martial arts|superhero/i],['Adventure',/adventure|swashbuckler/i],['Animation',/animat|anime/i],['Comedy',/comed/i],['Crime',/crime|gangster|heist|noir/i],['Documentary',/documentary/i],['Drama',/drama/i],['Family',/family|children/i],['Fantasy',/fantasy/i],['History',/histor|period|biograph/i],['Horror',/horror|slasher/i],['Music',/music/i],['Mystery',/mystery|detective|whodunit/i],['Romance',/roman(ce|tic)/i],['Sci-Fi',/science.fiction|sci-fi|dystopia|cyberpunk/i],['Thriller',/thriller/i],['War',/\bwar\b/i],['Western',/western/i]];
const genresOf = list => GENRES.map(([g,re]) => [g, list.filter(x => re.test(x)).length]).filter(x => x[1]).sort((a,b) => b[1]-a[1]).map(x => x[0]);

async function getJSON(url, opt){
  const r = await fetch(url, opt);
  if(r.status === 429 || r.status >= 500){ const e = new Error('busy'); e.wait = (parseInt(r.headers.get('retry-after'))||30)*1000; throw e; }
  if(!r.ok) throw Object.assign(new Error('HTTP '+r.status), {status:r.status});
  return r.json();
}
const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/&/g,'and').replace(/[^\p{L}\p{N}]+/gu,' ').trim();

function scoreWiki(f, p){
  const base = p.title.replace(/\s*\([^)]*\)\s*$/,''), paren = p.title.slice(base.length), desc = p.description||'', intro = (p.extract||'').slice(0,400);
  if(/disambiguation/i.test(paren) || /topics referred to by/i.test(desc)) return 0;
  if(!/film|movie|documentary|anime|mini-?series|television|special/i.test(paren+' '+desc+' '+intro.slice(0,250))) return 0;
  if(/novel|soundtrack|album|song|actor|actress|director\b(?!.*film by)|franchise|film series/i.test(desc) && !/film (by|directed)|^\d{4}.*film/i.test(desc)) return 0;
  let s = 0;
  if(norm(base) === norm(f.name) || norm(p.title) === norm(f.name)) s += 4;
  else if((' '+norm(intro)+' ').includes(' '+norm(f.name)+' ')) s += 2;
  else return 0;
  if(f.year){
    const ys = (paren+' '+desc+' '+intro.slice(0,250)).match(/\b(18|19|20)\d\d\b/g)||[];
    if(ys.some(y => +y === f.year)) s += 4; else if(ys.some(y => Math.abs(y-f.year) === 1)) s += 3; else return 0;
  } else s += 2;
  return s;
}
async function fromWiki(f){
  const u = 'https://en.wikipedia.org/w/api.php?' + new URLSearchParams({action:'query',format:'json',formatversion:2,origin:'*',generator:'search',
    gsrsearch:`${f.name} ${f.year||''} film`, gsrlimit:6, prop:'pageimages|description|extracts|pageprops', piprop:'thumbnail', pithumbsize:500, pilicense:'any',
    exintro:1, explaintext:1, exlimit:'max', ppprop:'wikibase_item'});
  const j = await getJSON(u);
  if(j.error) throw new Error(j.error.code);
  const best = (j.query?.pages||[]).map(p => [scoreWiki(f,p), p]).filter(x => x[0] >= 6).sort((a,b) => b[0]-a[0] || a[1].index-b[1].index)[0];
  if(!best) return {none:true, t:Date.now()};
  const p = best[1];
  return {img:p.thumbnail?.source||'', text:(p.extract||'').split(/\n+/).slice(0,2).join('\n\n').slice(0,1100), page:'https://en.wikipedia.org/wiki/'+encodeURIComponent(p.title.replace(/ /g,'_')), q:p.pageprops?.wikibase_item||'', src:'wiki', t:Date.now()};
}
const factQ = new Map(); let factT = 0;
function wantFacts(id, m){ if(!/^Q\d+$/.test(m.q||'')) return; factQ.set(id, m); clearTimeout(factT); if(factQ.size >= 30) flushFacts(); else factT = setTimeout(flushFacts, 700); }
async function flushFacts(){
  const batch = [...factQ]; factQ.clear(); if(!batch.length) return;
  const sparql = `SELECT ?f (MIN(?d) AS ?dur) (GROUP_CONCAT(DISTINCT ?gl;separator="|") AS ?g) (GROUP_CONCAT(DISTINCT ?dl;separator="|") AS ?dir) WHERE { VALUES ?f { ${[...new Set(batch.map(b => 'wd:'+b[1].q))].join(' ')} } OPTIONAL { ?f p:P2047/psn:P2047/wikibase:quantityAmount ?d } OPTIONAL { ?f wdt:P136/rdfs:label ?gl FILTER(LANG(?gl)="en") } OPTIONAL { ?f wdt:P57/rdfs:label ?dl FILTER(LANG(?dl)="en") } } GROUP BY ?f`;
  try{
    const j = await getJSON('https://query.wikidata.org/sparql?format=json&query='+encodeURIComponent(sparql));
    const by = new Map(j.results.bindings.map(b => [b.f.value.split('/').pop(), b]));
    for(const [id,m] of batch){ const b = by.get(m.q); if(M.get(id) !== m) continue;
      const list = s => (s?.value||'').split('|').filter(Boolean);
      await putMeta(id, {...m, facts:1, min:b?.dur ? Math.round(b.dur.value/60) : 0, dir:list(b?.dir).slice(0,3), gen:genresOf(list(b?.g))}); onMeta(id); }
  }catch(e){ setTimeout(() => batch.forEach(([id,m]) => M.get(id) === m && wantFacts(id, m)), Math.max(60000, e.wait||0)); }
}
async function tmdb(path, params={}){
  const long = P.tmdb.length > 40;
  return getJSON('https://api.themoviedb.org/3/'+path+'?'+new URLSearchParams(long ? params : {...params, api_key:P.tmdb}), long ? {headers:{Authorization:'Bearer '+P.tmdb}} : undefined);
}
async function fromTmdb(f){
  let r = (await tmdb('search/movie', {query:f.name, ...(f.year ? {primary_release_year:f.year} : {})})).results;
  if(!r.length && f.year) r = (await tmdb('search/movie', {query:f.name})).results.filter(x => Math.abs(parseInt(x.release_date)-f.year) <= 1);
  const hit = r.find(x => norm(x.title) === norm(f.name) || norm(x.original_title||'') === norm(f.name)) || r[0];
  if(!hit) return fromWiki(f);
  const d = await tmdb('movie/'+hit.id, {append_to_response:'credits,videos'});
  const tr = (d.videos?.results||[]).filter(v => v.site === 'YouTube' && v.type === 'Trailer').sort((a,b) => (b.official||0)-(a.official||0))[0];
  const w = d.poster_path && d.overview ? null : await fromWiki(f).catch(() => null);
  return {img:d.poster_path ? 'https://image.tmdb.org/t/p/w500'+d.poster_path : w?.img||'', text:d.overview||w?.text||'', trailer:tr?.key||'', score:d.vote_count >= 20 ? Math.round(d.vote_average*10)/10 : 0, page:'https://www.themoviedb.org/movie/'+d.id, src:'tmdb', facts:1,
    min:d.runtime||0, dir:(d.credits?.crew||[]).filter(c => c.job === 'Director').map(c => c.name).slice(0,3), gen:genresOf(d.genres.map(g => g.name)), t:Date.now()};
}
// Wikipedia results stay on screen until TMDB ones replace them.
const stale = m => !m || (m.none && Date.now()-m.t > 12096e5) || !!(P.tmdb && m.src !== 'tmdb' && !m.tried);
let front = [], running = 0, pausedUntil = 0, gen = 0;
const busy = new Set(), fails = new Map();
function want(ids){ front = [...new Set([...ids, ...front])].filter(id => stale(M.get(id))).slice(0,60); pump(); }
function pump(){ while(running < 2){ running++; worker().finally(() => running--); } }
async function worker(){
  for(;;){
    if(navigator.onLine === false) return;
    if(pausedUntil > Date.now()) await wait(pausedUntil-Date.now());
    const urgent = front.length > 0;
    const f = urgent ? byId(front.shift()) : S.films.find(f => stale(M.get(f.id)) && !busy.has(f.id));
    if(!f){ if(urgent) continue; return; }
    if(busy.has(f.id) || !stale(M.get(f.id))) continue;
    busy.add(f.id); const g = gen;
    try{
      const m = P.tmdb ? await fromTmdb(f) : await fromWiki(f);
      if(P.tmdb && m.src !== 'tmdb') m.tried = 1;
      if(g === gen){ await putMeta(f.id, m); if(!m.facts) wantFacts(f.id, m); onMeta(f.id); }
    }catch(e){
      if(e.status === 401 && P.tmdb){ P.tmdb = ''; savePrefs(); if(view === 'you') drawYou(); toast('TMDB rejected the key. Using Wikipedia.'); }
      else if(navigator.onLine !== false){
        const n = (fails.get(f.id)||0)+1; fails.set(f.id, n);
        if(n >= 3 && !e.wait) M.set(f.id, {...(M.get(f.id)||{none:true}), t:Date.now(), tried:1}); // skip until next start
        pausedUntil = Date.now() + Math.min(e.wait||3000*n, 120000);
      }
    }finally{ busy.delete(f.id); }
    await wait(front.length ? 60 : 350);
  }
}
let metaT = 0;
function onMeta(id){
  const f = byId(id); if(!f) return;
  document.querySelectorAll('[data-pt]').forEach(el => { if(el.dataset.pt === id && el.dataset.src !== img(f)) el.outerHTML = tile(f, el.dataset.eager, el.dataset.big); });
  if(cur && cur.id === id && !spinning) paint(cur);
  if($('filmSheet').open && $('filmSheet').dataset.id === id) drawFilm(f);
  clearTimeout(metaT); metaT = setTimeout(() => { if(view === 'you') drawYou(); if($('filterSheet').open) drawFilters(); }, 400);
}

/* drawing */
function hue(s){ let h=0; for(const c of s) h=(h*31+c.charCodeAt(0))>>>0; return h; }
function colors(f){ const h=hue(f.name+f.year), a=h%360, b=(a+40+(h>>9)%80)%360; return `--c1:hsl(${a} 40% 20%);--c2:hsl(${b} 50% 42%)`; }
const img = f => { const u = M.get(f.id)?.img||''; return /^https:\/\/((upload|thumb)\.wikimedia\.org|image\.tmdb\.org)\//.test(u) ? u : ''; };
const small = u => u.replace('.org/t/p/w500/', '.org/t/p/w342/');
function tile(f, eager, big){
  const src = img(f), u = big ? src : small(src);
  return `<span class="pt${u?' has':''}" data-pt="${esc(f.id)}" data-src="${esc(src)}"${eager?' data-eager="1"':''}${big?' data-big="1"':''} style="${colors(f)}"><span class="fb">${esc(f.name)}</span>${u?`<img src="${esc(u)}" alt="" crossorigin="anonymous" ${eager?'':'loading="lazy"'} decoding="async">`:''}</span>`;
}
document.addEventListener('error', e => { if(e.target.matches?.('.pt img')){ e.target.parentNode.classList.remove('has'); e.target.remove(); } }, true);
const dur = m => !m ? '' : m < 60 ? `${m} min` : `${Math.floor(m/60)} h${m%60 ? ` ${m%60} min` : ''}`;
function facts(f){ const m = M.get(f.id)||{}; return [f.year, dur(m.min), (m.gen||[]).slice(0,2).join(' and ')].filter(Boolean).join(', '); }
function toast(m){ const t=$('toast'); t.textContent=m; t.classList.add('show'); clearTimeout(t._h); t._h=setTimeout(()=>t.classList.remove('show'),2200); }

function pool(){
  return S.films.filter(f => { if(isW(f.id)) return false; const m = M.get(f.id)||{};
    if(F.decade && (!f.year || Math.floor(f.year/10)*10 !== +F.decade)) return false;
    if(F.genre && !(m.gen||[]).includes(F.genre)) return false;
    if(F.len && !(m.min && (F.len==='s' ? m.min<=95 : F.len==='m' ? m.min>95&&m.min<=125 : m.min>125))) return false;
    return true; });
}
function paint(f, spin){
  const on = f && isW(f.id);
  $('watched').classList.toggle('on', !!on); $('watched').setAttribute('aria-label', on ? 'Mark as not watched' : 'Mark as watched');
  $('details').disabled = !f;
  if(!f){
    const filtered = F.decade||F.genre||F.len;
    $('hero').innerHTML = `<div class="hero empty"><h1>${filtered ? 'Nothing matches' : S.films.length ? 'All caught up' : 'No films yet'}</h1><p>${filtered ? 'No unwatched films fit these filters.' : S.films.length ? 'You have watched everything on your list.' : 'Import your Letterboxd list to start.'}</p><button class="btn" data-act="${filtered?'clearFilters':'goImport'}">${filtered?'Clear filters':'Import a list'}</button></div>`;
    return;
  }
  const u = small(img(f));
  $('hero').innerHTML = `<button class="hero${spin?' spin':''}" data-act="film" aria-label="${esc(f.name)}, open details" style="${colors(f)}"><span class="bd${u?' img':''}"${u?` style="--img:url('${esc(u.replace(/['()\\\s]/g, c => '%'+c.charCodeAt(0).toString(16).padStart(2,'0')))}')"`:''}></span>${tile(f,1,!spin)}<h1>${esc(f.name)}</h1><span class="facts">${spin?'':esc(facts(f))}</span></button>`;
}
function setPick(f){ cur = f; paint(f); want([f.id]); S.history = [{id:f.id,t:Date.now()}, ...S.history.filter(h => h.id !== f.id)].slice(0,30); save(); }
const rnd = a => a[Math.floor(Math.random()*a.length)];
async function shuffle(){
  if(spinning) return;
  const all = pool(); if(!all.length){ cur = null; paint(null); return; }
  const pick = rnd(all.length > 1 && cur ? all.filter(f => f.id !== cur.id) : all);
  want([pick.id]);
  if(all.length > 2 && !matchMedia('(prefers-reduced-motion: reduce)').matches){
    spinning = true;
    const ready = all.filter(img), reel = ready.length > 5 ? ready : all;
    const strip = Array.from({length:12}, () => rnd(reel));
    await Promise.race([wait(350), Promise.all([...strip, pick].filter(img).map(f => { const i = new Image(); i.crossOrigin = 'anonymous'; i.src = f === pick ? img(f) : small(img(f)); return i.decode().catch(()=>{}); }))]);
    for(let i=0;i<strip.length;i++){ paint(strip[i], true); await wait(45 + (i/strip.length)**3*240); }
    spinning = false;
  }
  setPick(pick);
}
function toggleW(id){
  const was = isW(id); S.watched = was ? S.watched.filter(x => x !== id) : [...S.watched, id];
  save(); if(cur) paint(cur); if(view === 'list') drawList(); toast(was ? 'Back on your list' : 'Marked as watched');
}

/* film sheet */
function region(){ const r = (navigator.language||'').split('-')[1]; return (r && r.length === 2 ? r : (navigator.language||'').startsWith('pl') ? 'pl' : 'us').toLowerCase(); }
function drawFilm(f){
  const m = M.get(f.id), q = encodeURIComponent(f.name+(f.year?' '+f.year:''));
  const lb = /^https:\/\//.test(f.uri) ? f.uri : `https://letterboxd.com/search/films/${encodeURIComponent(f.name)}/`;
  const d = $('filmSheet'); d.dataset.id = f.id;
  const line = [f.year, dur(m?.min)].filter(Boolean).join(', ');
  d.innerHTML = `<div class="sheet"><div class="film">${tile(f,1,1)}<div><h2>${esc(f.name)}</h2>${line?`<p>${esc(line)}</p>`:''}${m?.score?`<p>${m.score} out of 10 on TMDB</p>`:''}${m?.dir?.length?`<p>Directed by ${esc(m.dir.join(', '))}</p>`:''}</div>
    <button class="close" data-act="close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    ${m?.gen?.length?`<div class="tags">${m.gen.map(g=>`<span>${esc(g)}</span>`).join('')}</div>`:''}
    <p class="desc">${m?.text ? esc(m.text) : m ? 'No description found for this film. Try the Letterboxd link below.' : navigator.onLine===false ? 'Connect to the internet to load the description.' : 'Loading description…'}</p>
    ${m?.page?`<p class="src">From <a href="${esc(m.page)}" target="_blank" rel="noopener">${m.src==='tmdb'?'TMDB':'Wikipedia'}</a></p>`:''}
    <div class="actions"><button class="btn${isW(f.id)?' on':' pri'}" data-act="toggle">${isW(f.id)?'Watched':'Mark as watched'}</button><button class="btn" data-act="share">Share</button></div>
    <div class="links"><a href="https://www.justwatch.com/${region()}/search?q=${encodeURIComponent(f.name)}" target="_blank" rel="noopener">Where to watch</a><a href="${/^[\w-]{6,20}$/.test(m?.trailer||'') ? 'https://www.youtube.com/watch?v='+m.trailer : `https://www.youtube.com/results?search_query=${q}+trailer`}" target="_blank" rel="noopener">Trailer</a><a href="${esc(lb)}" target="_blank" rel="noopener">Letterboxd</a></div></div>`;
}
function openFilm(f){ drawFilm(f); want([f.id]); if(!$('filmSheet').open) $('filmSheet').showModal(); $('filmSheet').scrollTop = 0; }
async function share(f){
  const data = {title:f.name, text:`${f.name}${f.year?` (${f.year})`:''}`, url:/^https:\/\//.test(f.uri) ? f.uri : `https://letterboxd.com/search/films/${encodeURIComponent(f.name)}/`};
  try{ if(navigator.share) await navigator.share(data); else { await navigator.clipboard.writeText(data.text+' '+data.url); toast('Link copied'); } }catch(e){}
}

/* filters */
const LENS = [['','Any'],['s','Up to 95 min'],['m','95 to 125 min'],['l','Over 125 min']];
function drawFilters(){
  const un = S.films.filter(f => !isW(f.id));
  const ds = [...new Set(un.filter(f => f.year).map(f => Math.floor(f.year/10)*10))].sort((a,b) => b-a);
  const gc = {}; un.forEach(f => (M.get(f.id)?.gen||[]).forEach(g => gc[g] = (gc[g]||0)+1));
  const gs = Object.keys(gc).sort((a,b) => gc[b]-gc[a]);
  const chips = (k, o) => `<div class="chips">${o.map(([v,l]) => `<button class="chip" data-f="${k}" data-v="${esc(v)}" aria-pressed="${F[k]===String(v)}">${esc(l)}</button>`).join('')}</div>`;
  const n = pool().length, miss = un.filter(f => { const m = M.get(f.id); return !m || (!m.none && !m.facts); }).length;
  const y = $('filterSheet').scrollTop;
  $('filterSheet').innerHTML = `<div class="sheet f"><div class="top"><h2>Filters</h2><button class="close" data-act="close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    <h3>Length</h3>${chips('len',LENS)}<h3>Genre</h3>${chips('genre',[['','Any'],...gs.map(g=>[g,g])])}<h3>Decade</h3>${chips('decade',[['','Any'],...ds.map(d=>[d,d+'s'])])}
    ${miss?`<p class="note">Still loading genre and length for ${miss} ${miss===1?'film':'films'}.</p>`:''}
    <div class="actions"><button class="btn" data-act="clearFilters">Clear</button><button class="btn pri" data-act="apply"${n?'':' disabled'}>${n?`Shuffle ${n} ${n===1?'film':'films'}`:'No films match'}</button></div></div>`;
  $('filterSheet').scrollTop = y;
  const c = [F.len,F.genre,F.decade].filter(Boolean).length;
  $('filterLabel').textContent = c ? `Filters (${c})` : 'Filters'; $('openFilters').classList.toggle('on', !!c);
}

/* pick 3 */
function openThree(){
  const a = pool(); if(a.length < 2){ toast('Not enough films to choose from'); return; }
  const t = []; while(t.length < 3 && a.length) t.push(a.splice(Math.floor(Math.random()*a.length),1)[0]);
  want(t.map(f => f.id));
  $('threeSheet').innerHTML = `<div class="sheet"><div class="top"><h2>Choose one</h2><button class="close" data-act="close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div><div class="three">${t.map(f => card(f,1)).join('')}</div><button class="btn" data-act="three">Deal 3 more</button></div>`;
  if(!$('threeSheet').open) $('threeSheet').showModal();
}

/* watchlist */
const SORTS = {title:['Title',(a,b) => a.name.localeCompare(b.name)], new:['Newest first',(a,b) => (b.year||0)-(a.year||0)], old:['Oldest first',(a,b) => (a.year||9e3)-(b.year||9e3)], short:['Shortest first',(a,b) => (M.get(a.id)?.min||9e3)-(M.get(b.id)?.min||9e3)]};
function card(f, eager){ return `<button class="g${isW(f.id)?' done':''}" data-film="${esc(f.id)}">${tile(f,eager)}<b>${esc(f.name)}</b><small>${f.year||''}</small></button>`; }
const seen = new IntersectionObserver(es => { const ids = es.filter(e => e.isIntersecting).map(e => e.target.dataset.film); if(ids.length) want(ids); }, {rootMargin:'300px'});
function drawList(){
  const q = norm($('q').value), left = S.films.filter(f => !isW(f.id)).length;
  $('count').textContent = `${left} to watch`;
  document.querySelectorAll('[data-seg]').forEach(b => b.setAttribute('aria-pressed', b.dataset.seg === seg));
  $('sort').textContent = 'Sort: '+SORTS[P.sort][0];
  const L = S.films.filter(f => isW(f.id) === (seg === 'done') && (!q || norm([f.name,f.year,...(M.get(f.id)?.dir||[]),...(M.get(f.id)?.gen||[])].join(' ')).includes(q))).sort(SORTS[P.sort][1]);
  $('shown').textContent = `${L.length} ${L.length===1?'film':'films'}`;
  $('grid').innerHTML = L.map(f => card(f)).join('');
  seen.disconnect(); $('grid').querySelectorAll('.g').forEach(e => seen.observe(e));
  if(!L.length) $('grid').innerHTML = `<p class="none" style="grid-column:1/-1">${q ? 'No films match your search.' : seg === 'done' ? 'Films you mark as watched show up here.' : 'Nothing left to watch.'}</p>`;
}

/* you */
function drawYou(){
  const un = S.films.filter(f => !isW(f.id)), mins = un.reduce((s,f) => s+(M.get(f.id)?.min||0), 0), got = S.films.filter(f => !stale(M.get(f.id))).length, pics = S.films.filter(img).length;
  $('stats').innerHTML = `<div><b>${un.length}</b>to watch</div><div><b>${S.watched.length}</b>watched</div><div><b>${Math.round(mins/60)}</b>hours left</div>`;
  $('srcNote').textContent = S.sample ? 'You are looking at sample films. Import yours to replace them.' : `${S.films.length} films${S.importedAt?', imported '+new Date(S.importedAt).toLocaleDateString():''}. Import again any time to update; watched marks are kept.`;
  $('metaNote').textContent = got < S.films.length ? `Loading ${got} of ${S.films.length} films. You can keep using the app.` : `Posters found for ${pics} of ${S.films.length} films.`;
  $('metaBar').hidden = got >= S.films.length; $('metaBar').firstElementChild.style.width = (S.films.length ? got/S.films.length*100 : 0)+'%';
  document.querySelectorAll('[data-theme-set]').forEach(b => b.setAttribute('aria-pressed', b.dataset.themeSet === P.theme));
  $('keyForm').hidden = !!P.tmdb; $('keyOn').hidden = !P.tmdb;
}
function applyTheme(){ if(P.theme) document.documentElement.dataset.theme = P.theme; else delete document.documentElement.dataset.theme;
  const dark = P.theme ? P.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; document.querySelector('meta[name=theme-color]').content = dark ? '#0f0f10' : '#f4f3f0'; }
function go(v){
  view = v; for(const n of ['pick','list','you']) $('v-'+n).hidden = n !== v;
  document.querySelectorAll('[data-view]').forEach(b => b.dataset.view === v ? b.setAttribute('aria-current','page') : b.removeAttribute('aria-current'));
  if(v === 'list') drawList(); if(v === 'you') drawYou(); scrollTo(0,0);
}

/* CSV */
function parseCSV(txt){
  const rows=[]; let r=[], f='', q=false;
  txt = txt.replace(/^\uFEFF/,'');
  for(let i=0;i<txt.length;i++){
    const c=txt[i];
    if(q){ if(c==='"'){ if(txt[i+1]==='"'){f+='"';i++;} else q=false; } else f+=c; }
    else if(c==='"') q=true;
    else if(c===','){ r.push(f); f=''; }
    else if(c==='\n'||c==='\r'){ if(c==='\r'&&txt[i+1]==='\n') i++; r.push(f); rows.push(r); r=[]; f=''; }
    else f+=c;
  }
  if(f||r.length){ r.push(f); rows.push(r); }
  return rows.filter(x=>x.some(v=>v.trim()));
}
function filmsFromCSV(txt){
  const rows=parseCSV(txt); if(!rows.length) return [];
  const h=rows[0].map(x=>x.trim().toLowerCase());
  const ni=h.indexOf('name'), yi=h.indexOf('year'), ui=h.findIndex(x=>x.includes('uri')||x==='url');
  if(ni<0) throw new Error('No "Name" column found. Is this watchlist.csv?');
  return rows.slice(1).map(r=>mk((r[ni]||'').trim(), r[yi], (r[ui]||'').trim())).filter(f=>f.name);
}
function setFilms(list){
  const dup=new Set(); list=list.filter(f=>!dup.has(f.id)&&dup.add(f.id));
  if(!list.length){ toast('No films found in that file'); return; }
  const ids=new Set(list.map(f=>f.id));
  S = {films:list, watched:S.sample?[]:S.watched.filter(i=>ids.has(i)), history:S.sample?[]:S.history.filter(h=>ids.has(h.id)), importedAt:Date.now()};
  save(); cur=null; F.decade=F.genre=F.len=''; drawFilters(); go('pick'); shuffle(); pump();
  toast(`${list.length} films loaded`);
}
/* Reads one file out of a zip with the browser's own inflate. */
async function unzip(file, want){
  const buf = await file.arrayBuffer(), v = new DataView(buf), dec = new TextDecoder();
  let e = buf.byteLength-22; while(e >= 0 && v.getUint32(e,true) !== 0x06054b50) e--;
  if(e < 0) throw new Error('This zip file looks damaged. Download it again.');
  let p = v.getUint32(e+16,true);
  for(let n = v.getUint16(e+10,true); n--;){
    const len = v.getUint16(p+28,true), name = dec.decode(new Uint8Array(buf, p+46, len));
    if(want.test(name)){
      const method = v.getUint16(p+10,true), size = v.getUint32(p+20,true), at = v.getUint32(p+42,true);
      const data = new Uint8Array(buf, at+30+v.getUint16(at+26,true)+v.getUint16(at+28,true), size);
      if(!method) return dec.decode(data);
      if(!window.DecompressionStream) throw new Error('This browser cannot open zips. Unzip it and pick watchlist.csv.');
      return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    p += 46+len+v.getUint16(p+30,true)+v.getUint16(p+32,true);
  }
  throw new Error('No watchlist.csv inside this zip.');
}
async function handleFile(file){
  if(!file) return;
  try{
    let txt;
    if(/\.zip$/i.test(file.name) || file.type.includes('zip')){
      txt = await unzip(file, /^(?!.*(deleted|orphaned)\/).*watchlist\.csv$/i);
    } else txt=await file.text();
    setFilms(filmsFromCSV(txt));
  }catch(err){ toast(err.message||'Could not read that file'); }
}


/* events */
const clearF = () => { F.decade = F.genre = F.len = ''; drawFilters(); };
const ACT = {
  film: () => cur && openFilm(cur), close: el => el.closest('dialog').close(), goImport: () => go('you'),
  toggle: () => { const f = byId($('filmSheet').dataset.id); toggleW(f.id); drawFilm(f); }, share: () => share(byId($('filmSheet').dataset.id)),
  clearFilters: () => { clearF(); if(!$('filterSheet').open) shuffle(); }, apply: () => { $('filterSheet').close(); shuffle(); }, three: openThree
};
document.addEventListener('click', e => {
  if(e.target.tagName === 'DIALOG'){ e.target.close(); return; }
  const el = e.target.closest('[data-act],[data-film],[data-f],[data-view],[data-seg],[data-theme-set]'); if(!el) return;
  const d = el.dataset;
  if(d.act) ACT[d.act](el);
  else if(d.film){ const f = byId(d.film); if(!f) return; if(el.closest('#threeSheet')){ $('threeSheet').close(); setPick(f); } else openFilm(f); }
  else if(d.f){ F[d.f] = F[d.f] === d.v ? '' : d.v; drawFilters(); $('filterSheet').querySelector(`[data-f="${d.f}"][data-v="${d.v}"]`)?.focus(); }
  else if(d.view) go(d.view);
  else if(d.seg){ seg = d.seg; drawList(); }
  else { P.theme = d.themeSet; savePrefs(); applyTheme(); drawYou(); }
});
$('shuffle').addEventListener('click', shuffle);
$('details').addEventListener('click', () => cur && !spinning && openFilm(cur));
$('pick3').addEventListener('click', () => !spinning && openThree());
$('openFilters').addEventListener('click', () => { drawFilters(); $('filterSheet').showModal(); });
$('watched').addEventListener('click', () => cur && !spinning && toggleW(cur.id));
$('back').addEventListener('click', () => { if(spinning) return; const h = S.history.map(x => byId(x.id)).filter(Boolean), i = h.findIndex(f => cur && f.id === cur.id), p = h[i+1]; if(p){ cur = p; paint(p); want([p.id]); } else toast('No earlier picks'); });
$('q').addEventListener('input', drawList);
$('sort').addEventListener('click', () => { const k = Object.keys(SORTS); P.sort = k[(k.indexOf(P.sort)+1)%k.length]; savePrefs(); drawList(); });
$('file').addEventListener('change', e => { handleFile(e.target.files[0]); e.target.value=''; });
$('addPaste').addEventListener('click', () => {
  const add = $('paste').value.split(/\n/).map(s=>s.trim()).filter(Boolean).map(l=>{ const m=l.match(/^(.*?)[\s,]*\(?((?:18|19|20)\d\d)\)?\s*$/); return m&&m[1]?mk(m[1].trim(),m[2],''):mk(l,null,''); });
  if(add.length){ $('paste').value=''; setFilms([...(S.sample?[]:S.films), ...add]); }
});
async function saveKey(){
  const old = P.tmdb, key = $('tmdb').value.trim().replace(/^Bearer\s+/i,'');
  if(key === old){ toast(key ? 'This key is already saved' : 'Paste your key first'); return; }
  P.tmdb = key;
  if(key){
    $('saveTmdb').disabled = true;
    try{ await tmdb('authentication'); }catch(e){ P.tmdb = old; toast(e.status === 401 ? 'TMDB does not accept this key' : 'Could not reach TMDB. Try again.'); return; }
    finally{ $('saveTmdb').disabled = false; }
  }
  savePrefs(); gen++; pausedUntil = 0; fails.clear(); if(!key) await clearMeta();
  $('tmdb').blur(); drawYou(); if(cur){ paint(cur); want([cur.id]); } pump(); toast(key ? 'Key saved. Loading sharp posters.' : 'Key removed');
}
$('saveTmdb').addEventListener('click', saveKey);
$('tmdb').addEventListener('paste', () => setTimeout(saveKey));
$('dropTmdb').addEventListener('click', () => { $('tmdb').value = ''; saveKey(); });
let armed=false;
$('reset').addEventListener('click', () => {
  if(!armed){ armed=true; $('reset').textContent='Tap again to clear'; setTimeout(()=>{armed=false; $('reset').textContent='Clear all data';},3000); return; }
  try{localStorage.removeItem(KEY)}catch(e){} S=load(); cur=null; armed=false; $('reset').textContent='Clear all data'; clearF(); drawYou(); shuffle(); toast('Cleared');
});
document.addEventListener('keydown', e => { if(e.code==='Space' && view==='pick' && !document.querySelector('dialog[open]') && !/INPUT|TEXTAREA|BUTTON/.test(e.target.tagName)){ e.preventDefault(); shuffle(); } });
addEventListener('online', () => { pausedUntil = 0; pump(); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

/* install + offline */
{
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let dismissed = false, promptEvent = null;
  try{ dismissed = localStorage.getItem('reelpick.install') === 'no'; }catch(e){}
  const offer = text => { if(standalone || dismissed) return; $('installText').textContent = text; $('install').hidden = false; };
  if(ios) offer('Tap Share, then Add to Home Screen. Import after installing.');
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); promptEvent = e; $('installGo').hidden = false; offer('Full screen, works offline.'); });
  addEventListener('appinstalled', () => { $('install').hidden = true; });
  $('installGo').addEventListener('click', async () => { if(!promptEvent) return; promptEvent.prompt(); await promptEvent.userChoice; promptEvent = null; $('install').hidden = true; });
  $('installX').addEventListener('click', () => { $('install').hidden = true; try{ localStorage.setItem('reelpick.install','no'); }catch(e){} });
  if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});
  if(standalone && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(()=>{});
}

/* start */
applyTheme(); go('pick');
loadMeta().finally(() => {
  drawFilters();
  const last = S.history.map(h => byId(h.id)).find(Boolean);
  if(last){ cur = last; paint(last); want([last.id]); } else shuffle();
  for(const [id,m] of M) if(!m.none && !m.facts && byId(id)) wantFacts(id, m);
  pump();
});
