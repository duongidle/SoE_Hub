
(function(){
class DCLogic { constructor(p){ this.props = p || {}; this.state = {}; } setState(s){ Object.assign(this.state, typeof s==='function'? s(this.state): s); window.__dcRender && window.__dcRender(); } }
window.DCLogic = DCLogic;
function get(path, scope, vals){ path = path.trim(); if (path==='true') return true; if (path==='false') return false; if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
  const parts = path.split('.'); let v = parts[0] in scope ? scope[parts[0]] : vals[parts[0]]; for (const k of parts.slice(1)) v = v == null ? v : v[k]; return v; }
function sub(str, scope, vals){ return str.replace(/\{\{([^}]*)\}\}/g, (_, e) => { const v = get(e, scope, vals); return v == null || v === false ? '' : String(v); }); }
function proc(node, scope, vals){
  for (const ch of [...node.childNodes]) {
    if (ch.nodeType === 3) { if (ch.nodeValue.includes('{{')) ch.nodeValue = sub(ch.nodeValue, scope, vals); continue; }
    if (ch.nodeType !== 1) continue;
    const tag = ch.localName;
    if (tag === 'sc-for') { const m = ch.getAttribute('list').match(/\{\{(.*)\}\}/); const list = get(m[1], scope, vals) || []; const as = ch.getAttribute('as');
      const frag = document.createDocumentFragment();
      list.forEach((item, i) => { const wrap = document.createElement('div'); wrap.innerHTML = ''; for (const c of ch.childNodes) wrap.appendChild(c.cloneNode(true)); const sc = Object.assign({}, scope, {[as]: item, index: i}); proc(wrap, sc, vals); while (wrap.firstChild) frag.appendChild(wrap.firstChild); });
      ch.replaceWith(frag); continue; }
    if (tag === 'sc-if') { const m = ch.getAttribute('value').match(/\{\{(.*)\}\}/); const ok = !!get(m[1], scope, vals);
      if (!ok) { ch.remove(); continue; } proc(ch, scope, vals); ch.replaceWith(...ch.childNodes); continue; }
    for (const a of [...ch.attributes]) { if (!a.value.includes('{{')) continue;
      if (/^on/i.test(a.name)) { const m = a.value.match(/\{\{(.*)\}\}/); const fn = get(m[1], scope, vals); ch.removeAttribute(a.name); if (typeof fn === 'function') ch.addEventListener(a.name.slice(2).toLowerCase(), fn); continue; }
      ch.setAttribute(a.name, sub(a.value, scope, vals)); }
    proc(ch, scope, vals);
  }
}
document.addEventListener('DOMContentLoaded', () => {
  const host = document.querySelector('x-dc'); const helmet = host.querySelector('helmet'); if (helmet) { for (const c of [...helmet.childNodes]) document.head.appendChild(c); helmet.remove(); }
  const tpl = host.innerHTML; const s = document.querySelector('script[data-dc-script]'); const props = JSON.parse(s.dataset.props || '{}');
  const Component = new Function('DCLogic', s.textContent + '\n;return Component;')(DCLogic);
  const comp = new Component(props);
  window.__dcRender = () => { host.innerHTML = tpl; proc(host, {}, comp.renderVals() || {}); };
  window.__dcRender();
});
})();