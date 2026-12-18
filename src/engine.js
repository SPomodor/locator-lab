import { computeAccessibleName, getRole } from 'dom-accessibility-api';

const normalize = value => String(value || '').replace(/\s+/g, ' ').trim();
const unstable = value => /(?:[a-f0-9]{8}-[a-f0-9-]{20,}|[a-f0-9]{12,}|\d{5,}|^(?:react|ember|radix|headlessui|:r)[-_:0-9])/i.test(value);
const cssString = value => '"'+String(value).replace(/["\\\x00-\x1f\x7f]/g,char=>char==='"'||char==='\\'?'\\'+char:'\\'+(char.charCodeAt(0)||0xfffd).toString(16)+' ')+'"';
const attrSelector = (name, value) => `[${CSS.escape(name)}=${cssString(value)}]`;
const xpathLiteral = value => !value.includes('"') ? `"${value}"` : !value.includes("'") ? `'${value}'` : `concat(${value.split('"').map(part => `"${part}"`).join(',\'"\',')})`;

function createQueryContext() {
  const rootsCache = new WeakMap(), textCache = new WeakMap();
  function roots(root) {
    if (rootsCache.has(root)) return rootsCache.get(root);
    const result = [root];
    const visit = scope => {
      for (const child of scope.querySelectorAll('*')) if (child.shadowRoot) { result.push(child.shadowRoot); visit(child.shadowRoot); }
    };
    if (root.shadowRoot) { result.push(root.shadowRoot); visit(root.shadowRoot); }
    visit(root); rootsCache.set(root, result); return result;
  }
  const queryDeep = (root, query) => [...new Set(roots(root).flatMap(scope => [...query(scope)]))];
  const cssQuery = (root, selector) => queryDeep(root, scope => scope.querySelectorAll(selector));
  function rawText(element) {
    if (textCache.has(element)) return textCache.get(element);
    let text = '';
    if (element.matches('input[type=button],input[type=submit]')) text = element.value;
    else if (!element.matches('script,style,noscript') && !element.closest('head')) {
      text = [...element.childNodes, ...(element.shadowRoot?.childNodes || [])].map(node => node.nodeType === 3 ? node.nodeValue : node.nodeType === 1 ? rawText(node) : '').join('');
    }
    textCache.set(element, text); return text;
  }
  const textOf = element => normalize(rawText(element));
  function matchesExactText(element, text) {
    if (element.matches('script,style,noscript') || element.closest('head')) return false;
    if (element.matches('input[type=button],input[type=submit]')) return normalize(element.value)===text;
    const immediate=[];let chunk='';
    for(const node of element.childNodes){if(node.nodeType===3)chunk+=node.nodeValue;else{if(chunk)immediate.push(chunk);chunk='';}}
    if(chunk)immediate.push(chunk);
    return immediate.some(value=>normalize(value)===text);
  }
  const textQuery = (root, text) => queryDeep(root, scope => [...scope.querySelectorAll('*')].filter(element => matchesExactText(element,text) && ![...element.children, ...(element.shadowRoot?.children || [])].some(child => matchesExactText(child,text))));
  return { cssQuery, textOf, textQuery };
}

function isVisible(element) {
  const style = getComputedStyle(element);
  if (style.visibility !== 'visible') return false;
  if (style.display === 'contents') return [...element.childNodes].some(node => {
    if (node.nodeType === 1) return isVisible(node);
    if (node.nodeType !== 3) return false;
    const range = element.ownerDocument.createRange(); range.selectNode(node);
    const rect = range.getBoundingClientRect(); return rect.width > 0 && rect.height > 0;
  });
  if (element.checkVisibility && !element.checkVisibility()) return false;
  const rect = element.getBoundingClientRect(); return rect.width > 0 && rect.height > 0;
}

function ancestors(element) {
  const result = []; let next = element.parentElement || element.getRootNode().host;
  while (next && result.length < 6) { result.push(next); next = next.parentElement || next.getRootNode().host; }
  return result;
}

/** Every candidate is a selector string accepted by page.locator(), not API code. */
export function analyzeElement(element, options = {}) {
  if (!element || element.nodeType !== 1) throw new TypeError('Select a DOM element.');
  const document = element.ownerDocument, tag = CSS.escape(element.localName);
  const testIdAttribute = options.testIdAttribute || 'data-testid';
  const { cssQuery, textOf, textQuery } = createQueryContext();
  const candidates = [], specs = [], seen = new Set();
  const add = (kind, label, selector, score, query, reasons = [], warnings = [], scopeable = true) => {
    if (seen.has(selector)) return;
    const matches = query(document);
    if (!matches.includes(element)) return;
    seen.add(selector);
    const unique = matches.length === 1;
    const candidate = { id: `${kind}-${candidates.length}`, kind, label, selector, code: selector,
      score: Math.max(0, Math.min(100, score - (unique ? 0 : 28))), count: matches.length, unique,
      reasons: [...reasons, unique ? 'Одно совпадение' : `Совпадений: ${matches.length}`],
      warnings: [...warnings, ...(unique ? [] : ['Нужно уточнить контейнер'])] };
    candidates.push(candidate); specs.push({ candidate, selector, score, query, scopeable });
  };
  const addCSS = (label, selector, score, reasons, warnings, kind='css') => add(kind, label, selector, score, root => cssQuery(root, selector), reasons, warnings);

  const testId = element.getAttribute(testIdAttribute);
  if (testId) addCSS('Test ID', attrSelector(testIdAttribute, testId), unstable(testId) ? 73 : 99, ['Тестовый атрибут'], unstable(testId) ? ['Динамическое значение'] : [], 'testid');
  if (element.id) addCSS('ID', `#${CSS.escape(element.id)}`, unstable(element.id) ? 47 : 94, ['Поиск по ID'], unstable(element.id) ? ['ID похож на сгенерированный'] : []);
  for (const [attribute, label, score] of [
    ['data-test','data-test',93],['data-qa','data-qa',93],['data-cy','data-cy',93],
    ['name','Имя поля',88],['placeholder','Placeholder',85],['aria-label','aria-label',86],
    ['aria-labelledby','aria-labelledby',80],['alt','Alt',82],['title','Title',77],['type','Тип',60],
  ]) {
    const value = element.getAttribute(attribute);
    if (!value || value.length > 200 || attribute === testIdAttribute) continue;
    addCSS(label, `${tag}${attrSelector(attribute,value)}`, score-(unstable(value)?26:0), [`Атрибут ${attribute}`], unstable(value)?['Динамическое значение']:[], attribute==='placeholder'?'placeholder':'css');
  }
  const classes = [...element.classList].filter(value => !unstable(value)).slice(0,3);
  for (const value of classes) addCSS('Класс', `.${CSS.escape(value)}`, 73, ['CSS-класс'], ['Зависит от оформления']);
  if (classes.length) addCSS('Тег и класс', `${tag}${classes.map(value=>'.'+CSS.escape(value)).join('')}`, 75, ['Тег и CSS-класс'], ['Зависит от оформления']);

  const text = textOf(element);
  if (text && text.length <= 140) {
    const selector = `${tag}:has-text(${JSON.stringify(text)})`;
    add('has-text','Тег и текст',selector,83,root=>cssQuery(root,tag).filter(node=>textOf(node).toLowerCase().includes(text.toLowerCase())),['Текст элемента'],['Зависит от текста']);
    add('text','Точный текст',`text=${JSON.stringify(text)}`,79,root=>textQuery(root,text),['Точное совпадение текста'],['Зависит от текста'],false);
  }

  for (const spec of specs.slice()) {
    if (spec.candidate.unique) continue;
    if (spec.scopeable) for (const ancestor of ancestors(element)) {
      const test = ancestor.getAttribute(testIdAttribute);
      const scope = test&&!unstable(test) ? attrSelector(testIdAttribute,test) : ancestor.id&&!unstable(ancestor.id) ? `#${CSS.escape(ancestor.id)}` : ancestor.getAttribute('aria-label') ? `${CSS.escape(ancestor.localName)}${attrSelector('aria-label',ancestor.getAttribute('aria-label'))}` : null;
      if (!scope || cssQuery(document,scope).length!==1 || spec.query(ancestor).length!==1) continue;
      add('scoped','В контейнере',`${scope} ${spec.selector}`,spec.score-5,root=>cssQuery(root,scope).flatMap(parent=>spec.query(parent)),['Уникальный контейнер'],spec.candidate.warnings.filter(w=>!w.includes('уточнить')));
      break;
    }
    if (spec.scopeable && isVisible(element)) {
      const visibleQuery = root=>spec.query(root).filter(isVisible);
      if (visibleQuery(document).length < spec.candidate.count) add('visible','Видимый',`${spec.selector}:visible`,spec.score-7,visibleQuery,['Только видимые элементы'],['Зависит от видимости']);
    }
  }

  let current = element; const path = [];
  while (current && path.length < 8) {
    let part = CSS.escape(current.localName);
    const siblings = current.parentElement ? [...current.parentElement.children].filter(child=>child.localName===current.localName) : [];
    if (siblings.length>1) part+=`:nth-of-type(${siblings.indexOf(current)+1})`;
    path.unshift(part); const selector=path.join(' > ');
    if (cssQuery(document,selector).length===1) {addCSS('Структура',selector,path.length===1?50:35,['Резервный CSS'],['Зависит от структуры DOM']);break;}
    current=current.parentElement;
  }
  if (element.getRootNode()===document && element.namespaceURI==='http://www.w3.org/1999/xhtml') {
    let expression;
    const attribute = [testIdAttribute,'id','name','type'].find(name=>element.getAttribute(name));
    if (attribute && /^[a-zA-Z_][\w.-]*$/.test(attribute)) expression=`//${element.localName}[@${attribute}=${xpathLiteral(element.getAttribute(attribute))}]`;
    else {
      const parts=[];let node=element;
      while(node){const siblings=node.parentElement?[...node.parentElement.children].filter(child=>child.localName===node.localName):[];parts.unshift(`${node.localName}${siblings.length>1?'['+(siblings.indexOf(node)+1)+']':''}`);node=node.parentElement;}
      expression='/'+parts.join('/');
    }
    add('xpath','XPath',`xpath=${expression}`,40,root=>{
      const iterator=document.evaluate(expression,root,null,XPathResult.ORDERED_NODE_ITERATOR_TYPE,null);const result=[];let node;while((node=iterator.iterateNext()))result.push(node);return result;
    },['Резервный XPath'],['Не проходит через Shadow DOM'],false);
  }
  if (!candidates.length) addCSS('Тег',tag,25,['Резервный CSS'],['Нужно уточнить селектор']);
  candidates.sort((a,b)=>Number(b.unique)-Number(a.unique)||b.score-a.score||a.selector.length-b.selector.length);
  return {tag:element.localName,role:getRole(element)||null,name:computeAccessibleName(element),text:text.slice(0,200),
    attributes:Object.fromEntries([...element.attributes].filter(attr=>!/^on/i.test(attr.name)&&!['value','style'].includes(attr.name)).map(attr=>[attr.name,attr.value.slice(0,300)])),candidates};
}
