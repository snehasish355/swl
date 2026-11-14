// Collapsible cards: every titled .panel outside the left-hand controls gets a clickable heading.
// Open/closed state is remembered per card in this browser.
import {lsGet, lsSet} from './storage.js';

const KEY = 'swl.collapsed';
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function setCollapsed(panel, collapsed) {
  panel.classList.toggle('collapsed', collapsed);
  panel.querySelector(':scope > h2 > .collapseBtn')?.setAttribute('aria-expanded', String(!collapsed));
}

export function initCollapsible(root = document) {
  const closed = new Set(lsGet(KEY, []));
  root.querySelectorAll('.panel').forEach(panel => {
    const h2 = [...panel.children].find(c => c.tagName === 'H2');
    if (!h2 || panel.closest('aside') || h2.querySelector('.collapseBtn')) return;
    if (!panel.id) panel.id = 'panel-' + slug(h2.textContent);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'collapseBtn';
    const chevron = document.createElement('span');
    chevron.className = 'chev';
    chevron.setAttribute('aria-hidden', 'true');
    chevron.textContent = '▾';
    const label = document.createElement('span');
    label.textContent = h2.textContent;
    btn.append(chevron, label);
    h2.textContent = '';
    h2.appendChild(btn);
    setCollapsed(panel, closed.has(panel.id));
    btn.addEventListener('click', () => {
      const nowCollapsed = !panel.classList.contains('collapsed');
      setCollapsed(panel, nowCollapsed);
      nowCollapsed ? closed.add(panel.id) : closed.delete(panel.id);
      lsSet(KEY, [...closed]);
      if (!nowCollapsed) window.dispatchEvent(new CustomEvent('swl:panel', {detail: panel.id})); // e.g. resize the map
    });
  });
}
