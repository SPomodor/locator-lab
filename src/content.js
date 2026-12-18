import { analyzeElement } from './engine.js';
import css from './panel.css';
import { extensionAPI as chrome } from './browser-api.js';

if (!globalThis.__locatorLabInstalled) {
  globalThis.__locatorLabInstalled = true;
  let host, root, target, hover, picking=false, tab='locators', filter='all', analysis, history=[], activeId, toastTimer;
  let settings={testIdAttribute:'data-testid'}, dockLeft=false;
  const isExtensionPage=['chrome-extension:','moz-extension:'].includes(location.protocol);
  const siteName=isExtensionPage?'Демо':location.hostname||'Локальная страница';
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon=name=>`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${({pick:'<path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6M12 8v8m-4-4h8"/>',close:'<path d="m6 6 12 12M6 18 18 6"/>',copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',dock:'<path d="M4 8h16m-4-4 4 4-4 4M20 16H4m4-4-4 4 4 4"/>',refresh:'<path d="M20 8a8 8 0 1 0 0 8M20 3v5h-5"/>',arrow:'<path d="M7 17 17 7M7 7h10v10"/>',download:'<path d="M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4"/>'})[name]||''}</svg>`;
  const onUI=e=>e.composedPath().includes(host);
  function mount(){
    if(host?.isConnected)return;
    host=document.createElement('div');host.dataset.locatorLabRoot='';
    host.style.cssText='all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;';
    root=host.attachShadow({mode:'closed'});root.innerHTML=`<style>${css}</style><div class="highlight" hidden></div><div class="hover-label" hidden></div><aside class="panel" aria-label="Locator Lab"><div id="app"></div><div class="toast" role="status" hidden></div></aside>`;
    document.documentElement.append(host);
    root.querySelector('.panel').classList.toggle('dock-left',dockLeft);
    root.addEventListener('click',handleUI);
    root.addEventListener('change',e=>{if(e.target.id==='filter'){filter=e.target.value;render();}});
    root.addEventListener('pointerover',e=>{const card=e.target.closest('[data-candidate]');if(card&&target?.isConnected)highlight(target);});
    root.addEventListener('pointerout',e=>{if(!picking)hideHighlight();});
    render();
  }
  function render(){
    if(!root)return;
    const candidates=analysis?.candidates||[];
    const visible=candidates.filter(c=>filter==='all'||(filter==='unique'?c.unique:!c.unique));
    root.querySelector('#app').innerHTML=`
      <header><div class="brand">${icon('pick')}<span>Locator Lab</span></div><div class="header-actions"><button class="icon-btn" data-action="dock" aria-label="Переместить панель на другую сторону" title="Переместить панель">${icon('dock')}</button><button class="icon-btn" data-action="close" aria-label="Закрыть" title="Закрыть">${icon('close')}</button></div></header>
      <section class="toolbar"><button class="pick-button ${picking?'picking':''}" data-action="pick">${icon('pick')}<span>${picking?'Выбирайте элемент':'Выбрать элемент'}</span><kbd>${picking?'Esc':'Alt ⇧ L'}</kbd></button></section>
      <nav aria-label="Разделы">${[['locators','Локаторы'],['element','Элемент'],['history','Сессия']].map(([id,label])=>`<button data-tab="${id}" class="${tab===id?'active':''}">${label}${id==='history'&&history.length?`<span>${history.length}</span>`:''}</button>`).join('')}</nav>
      <main>${tab==='history'?renderHistory():tab==='element'?renderElement():analysis?`
      <div class="selection"><div><strong>${esc(analysis.name||analysis.tag)}</strong><small>${esc(analysis.tag)}${analysis.role&&analysis.role!==analysis.tag?' · '+esc(analysis.role):''}</small></div><button class="icon-btn" data-action="refresh" aria-label="Повторить анализ" title="Повторить анализ">${icon('refresh')}</button></div>
      <div class="list-heading"><span>${candidates.length} ${plural(candidates.length,'вариант','варианта','вариантов')}</span><select id="filter" aria-label="Фильтр локаторов"><option value="all" ${filter==='all'?'selected':''}>Все варианты</option><option value="unique" ${filter==='unique'?'selected':''}>Уникальные</option><option value="multiple" ${filter==='multiple'?'selected':''}>Несколько совпадений</option></select></div>
      <div class="candidates">${visible.map(c=>renderCandidate(c,c===candidates[0]&&c.unique)).join('')||'<div class="empty-small">В этой категории пока нет вариантов.</div>'}</div>
      `:renderEmpty()}</main>
      <footer><span title="${esc(siteName)}">${esc(siteName)}</span>${analysis?`<button class="text-btn" data-action="export" title="Экспорт анализа">${icon('download')} JSON</button>`:'<span>Playwright</span>'}</footer>`;
  }
  function plural(n,a,b,c){return n%10===1&&n%100!==11?a:n%10>=2&&n%10<=4&&(n%100<12||n%100>14)?b:c;}
  function renderEmpty(){return '<div class="empty">Выберите элемент на странице</div>';}
  function renderCandidate(c,best){return `<article class="candidate ${best?'best':''}" data-candidate="${esc(c.id)}"><div class="candidate-head"><span class="kind">${esc(c.label||c.kind)}</span>${best?'<span class="recommended">Лучший</span>':''}<span class="score ${c.score>=80?'good':c.score>=55?'medium':'weak'}" title="Эвристическая оценка устойчивости">${c.score}<small>/100</small></span></div><div class="code-row"><code>${esc(c.code)}</code><button class="icon-btn copy" data-copy="${esc(c.id)}" aria-label="Скопировать локатор" title="Скопировать">${icon('copy')}</button></div><div class="candidate-meta"><span class="${c.unique?'unique':'ambiguous'}">${c.count} ${plural(c.count,'совпадение','совпадения','совпадений')}</span><details><summary aria-label="Обоснование локатора">Детали <span class="expand"></span></summary><ul>${(c.reasons||[]).map(s=>`<li>${esc(s)}</li>`).join('')}${(c.warnings||[]).map(s=>`<li class="warning">${esc(s)}</li>`).join('')}</ul></details></div></article>`;}
  function renderElement(){if(!analysis)return renderEmpty();return `<div class="element-summary"><code>&lt;${esc(analysis.tag)}&gt;</code><h2>${esc(analysis.name||'Без имени')}</h2></div><dl><dt>Роль</dt><dd>${esc(analysis.role||'—')}</dd><dt>Имя</dt><dd>${esc(analysis.name||'—')}</dd><dt>Test ID</dt><dd>${esc(settings.testIdAttribute)}</dd></dl><div class="section-title">Атрибуты</div><div class="attributes">${Object.entries(analysis.attributes||{}).map(([k,v])=>`<div><code>${esc(k)}</code><span>${esc(v)}</span></div>`).join('')||'<p>Нет атрибутов</p>'}</div>`;}
  function renderHistory(){return `<div class="history-head"><div class="section-title">${history.length} / 20</div>${history.length?'<button class="text-btn" data-action="clear">Очистить</button>':''}</div>${history.length?history.map(item=>`<button class="history-item ${activeId===item.id?'selected':''}" data-history="${item.id}"><span><strong>${esc(item.analysis.name||item.analysis.tag)}</strong><small>${esc(item.analysis.tag)} · ${new Date(item.id).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}</small></span>${icon('arrow')}</button>`).join(''):'<div class="empty">История пуста</div>'}`;}
  async function handleUI(e){const el=e.target.closest('button');if(!el)return;
    if(el.dataset.tab){tab=el.dataset.tab;render();return;}
    if(el.dataset.copy){const c=analysis.candidates.find(c=>String(c.id)===el.dataset.copy);if(c)await copy(c.code);return;}
    if(el.dataset.history){const item=history.find(i=>String(i.id)===el.dataset.history);analysis=item.analysis;target=item.element;activeId=item.id;tab='locators';render();return;}
    switch(el.dataset.action){case 'close':close();break;case 'dock':dockLeft=!dockLeft;root.querySelector('.panel').classList.toggle('dock-left',dockLeft);break;case 'pick':setPicking(!picking);break;case 'refresh':if(!target?.isConnected){toast('Элемент удалён. Выберите его заново.');break;}select(target);toast('Анализ обновлён');break;case 'clear':history=[];render();break;case 'export':download();break;}
  }
  async function copy(value){try{await navigator.clipboard.writeText(value);toast('Локатор скопирован');}catch{const input=document.createElement('textarea');input.value=value;input.style.cssText='position:fixed;left:-9999px';root.append(input);input.select();const ok=document.execCommand('copy');input.remove();toast(ok?'Локатор скопирован':'Не удалось скопировать. Выделите код вручную.');}}
  function download(){const blob=new Blob([JSON.stringify({url:location.origin+location.pathname,analyzedAt:new Date().toISOString(),testIdAttribute:settings.testIdAttribute,...analysis},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='locator-lab-analysis.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('Анализ экспортирован');}
  function toast(message){if(!root)return;const el=root.querySelector('.toast');el.textContent=message;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,2800);}
  function highlight(el){if(!el?.isConnected)return;const rect=el.getBoundingClientRect(),box=root.querySelector('.highlight'),label=root.querySelector('.hover-label');box.hidden=false;box.style.cssText=`left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;label.hidden=false;label.textContent=`${el.tagName.toLowerCase()}${el.id?' #'+el.id:''} · ${Math.round(rect.width)} × ${Math.round(rect.height)}`;label.style.left=`${Math.max(8,Math.min(rect.left,innerWidth-300))}px`;label.style.top=`${rect.top>36?rect.top-29:rect.bottom+6}px`;}
  function hideHighlight(){if(!root)return;root.querySelector('.highlight').hidden=true;root.querySelector('.hover-label').hidden=true;}
  function setPicking(value){picking=value;hover=null;hideHighlight();render();}
  function select(el){try{const result=analyzeElement(el,settings);target=el;analysis=result;activeId=Date.now();history=[{id:activeId,element:el,analysis},...history.filter(i=>i.element!==el)].slice(0,20);tab='locators';filter='all';setPicking(false);if(el.tagName==='IFRAME')toast('Выбран iframe. Выбор внутри фреймов пока не поддерживается.');}catch(error){setPicking(false);toast('Не удалось проанализировать элемент: '+error.message);}}
  function move(e){if(!picking||onUI(e))return;const el=e.composedPath().find(n=>n instanceof Element);if(el&&el!==hover){hover=el;highlight(el);}}
  function block(e){if(picking&&!onUI(e)){e.preventDefault();e.stopImmediatePropagation();}}
  function click(e){if(!picking||onUI(e))return;e.preventDefault();e.stopImmediatePropagation();const el=e.composedPath().find(n=>n instanceof Element);if(el)select(el);}
  function key(e){if(!host?.isConnected)return;if(e.key==='Escape'){e.preventDefault();picking?setPicking(false):close();}}
  function close(){picking=false;hideHighlight();host?.remove();root=null;host=null;clearTimeout(toastTimer);}
  async function toggle(){if(host?.isConnected){close();return;}try{if(chrome?.storage)settings={...settings,...await chrome.storage.local.get('testIdAttribute')};}catch{}mount();setPicking(true);}
  document.addEventListener('pointermove',move,true);
  document.addEventListener('pointerdown',block,true);
  document.addEventListener('pointerup',block,true);
  document.addEventListener('mousedown',block,true);
  document.addEventListener('mouseup',block,true);
  document.addEventListener('click',click,true);
  document.addEventListener('keydown',key,true);
  window.addEventListener('scroll',()=>{if(picking&&hover)highlight(hover);else hideHighlight();},true);
  window.addEventListener('resize',()=>{if(picking&&hover)highlight(hover);});
  if(chrome?.runtime?.onMessage)chrome.runtime.onMessage.addListener((message,sender,reply)=>{if(message.type==='LOCATOR_LAB_TOGGLE'){toggle().then(()=>reply({ok:true}));return true;}});
  if(isExtensionPage&&new URLSearchParams(location.search).has('inspect'))toggle();
}
