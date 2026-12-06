import { state } from '../../app/state.js';
import { escapeHtml, showToast } from '../../shared/dom.js';
import { mountCatalog } from '../catalog/catalog.js';

export function mount(body, { updateDock }) {
  const existingCatalog = body.querySelector('[data-memory-catalog]');
  body.innerHTML = `
    <div class="space-y-1 border-t border-ink-primary/10 pt-4">
      <h2 class="font-serif text-xl">创作记忆</h2>
      <p class="text-sm text-ink-secondary">这些条目用于本次会话，可以随时关闭引用。</p>
    </div>
    <div class="grid gap-3 md:grid-cols-2">
      ${state.contextItems.map(item => `
        <div class="bg-white/75 border ${item.enabled ? 'border-ink-primary/10' : 'border-ink-primary/5 opacity-55'} rounded-2xl p-4 transition-all">
          <div class="flex items-center justify-between gap-2 mb-1.5">
            <span class="font-mono text-[10px] text-warm-accent">${escapeHtml(item.type)}</span>
            <button data-toggle-ctx="${escapeHtml(item.id)}" class="text-[11px] px-2.5 py-0.5 rounded-full border border-ink-primary/12 bg-white hover:border-warm-accent text-ink-primary transition-colors">
              ${item.enabled ? '✓ 已引用' : '已移除'}
            </button>
          </div>
          <button type="button" data-edit-memory="${escapeHtml(item.id)}" class="text-left text-sm font-medium text-ink-primary hover:underline">${escapeHtml(item.title)}</button>
          <p class="text-xs text-ink-secondary mt-1 leading-relaxed">${escapeHtml(item.detail)}</p>
        </div>
      `).join('')}
    </div>
    <form id="memoryForm" class="space-y-3 rounded-2xl bg-white/75 p-4">
      <h2 id="memoryFormTitle" class="font-medium">新增记忆</h2>
      <label class="block text-sm">标题<input name="title" required class="tool-input mt-1"></label>
      <label class="block text-sm">内容<textarea name="detail" required rows="3" class="tool-input mt-1"></textarea></label>
      <div class="flex flex-wrap gap-2">
        <button type="submit" class="voice-orb rounded-full px-4 py-2 text-sm text-white">保存记忆</button>
        <button type="reset" class="floating-pill px-4 py-2 text-sm">清空表单</button>
      </div>
    </form>
  `;
  const catalog = existingCatalog || document.createElement('section');
  catalog.dataset.memoryCatalog = '';
  body.prepend(catalog);
  if (!existingCatalog) mountCatalog(catalog);
  const form = document.getElementById('memoryForm');
  let editingId = null;
  body.querySelectorAll('[data-edit-memory]').forEach(button => button.addEventListener('click', () => {
    const item = state.contextItems.find(entry => entry.id === button.dataset.editMemory);
    editingId = item.id;
    document.getElementById('memoryFormTitle').textContent = '编辑记忆';
    form.elements.namedItem('title').value = item.title;
    form.elements.namedItem('detail').value = item.detail;
    form.elements.namedItem('title').focus();
  }));
  form.addEventListener('reset', () => {
    editingId = null;
    document.getElementById('memoryFormTitle').textContent = '新增记忆';
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const data = new FormData(form);
    const title = data.get('title').trim();
    const detail = data.get('detail').trim();
    if (!title || !detail) return;
    const item = state.contextItems.find(entry => entry.id === editingId);
    if (item) Object.assign(item, { title, detail });
    else state.contextItems.push({ id: crypto.randomUUID(), title, detail, type: '商家记忆', enabled: true });
    updateDock();
    mount(body, {updateDock});
    showToast('已保存商家记忆');
  });
  body.querySelectorAll('[data-toggle-ctx]').forEach(btn => {
    btn.addEventListener('click', () => {
      const it = state.contextItems.find(x => x.id === btn.dataset.toggleCtx);
      if (it) {
        it.enabled = !it.enabled;
        updateDock();
        mount(body, {updateDock});
        showToast(it.enabled ? `已恢复引用：${it.title}` : `已移除引用：${it.title}`);
      }
    });
  });
}
