import { state } from '../../app/state.js';
import { api } from '../../services/api-client.js';

const profileFields = {
  shop_name: '店铺名称', category: '店铺分类', introduction: '店铺介绍',
  brand_voice: '品牌语气', visual_style: '视觉偏好', target_audience: '目标人群',
  prohibited_claims: '禁止宣传表述', platform_preferences: '常用平台',
};
const productFields = {
  name: '商品名称', category: '商品分类', description: '商品描述', selling_points: '已确认卖点',
  specifications: '规格（每行格式：名称=值）', price: '价格', promotion: '活动信息', prohibited_claims: '禁止宣传表述',
};
const listFields = new Set([
  'brand_voice', 'visual_style', 'target_audience', 'prohibited_claims', 'platform_preferences', 'selling_points',
]);

function fields(form, definitions, values = {}) {
  form.replaceChildren();
  for (const [name, title] of Object.entries(definitions)) {
    const label = document.createElement('label');
    label.className = 'account-field';
    label.textContent = title + (listFields.has(name) ? '（每行一项）' : '');
    const multiline = listFields.has(name) || ['specifications', 'description', 'introduction'].includes(name);
    const input = document.createElement(multiline ? 'textarea' : 'input');
    input.className = 'tool-input w-full bg-white/75';
    input.name = name;
    input.required = ['shop_name', 'name'].includes(name);
    if (name === 'price') {
      input.type = 'number';
      input.min = '0';
      input.step = '0.01';
    }
    if (Array.isArray(values[name])) input.value = values[name].join('\n');
    else if (name === 'specifications') {
      input.value = Object.entries(values[name] ?? {}).map(([key, value]) => `${key}=${value}`).join('\n');
    } else input.value = values[name] ?? '';
    label.append(input);
    form.append(label);
  }
}

function formValues(form) {
  return Object.fromEntries([...new FormData(form)].map(([name, value]) => {
    const lines = value.trim().split('\n').map(line => line.trim()).filter(Boolean);
    if (listFields.has(name)) return [name, lines];
    if (name === 'specifications') {
      const entries = lines.map(line => {
        const split = line.indexOf('=');
        if (split < 1) throw new Error('商品规格请按每行「名称=值」填写。');
        return [line.slice(0, split).trim(), line.slice(split + 1).trim()];
      });
      return [name, Object.fromEntries(entries)];
    }
    if (['price', 'promotion'].includes(name)) return [name, value.trim() || null];
    return [name, value.trim()];
  }));
}

export function initCatalog() {
  const dialog = document.createElement('dialog');
  dialog.className = 'account-dialog milk-card text-ink-primary';
  dialog.setAttribute('aria-labelledby', 'catalogTitle');
  dialog.innerHTML = `
    <header class="relative pr-10">
      <button type="button" class="floating-pill account-close" data-close aria-label="关闭">×</button>
      <h2 id="catalogTitle" class="font-serif text-2xl">商家与商品</h2>
    </header>
    <label class="account-field mt-4">工作空间
      <select data-workspace class="tool-input mt-1 bg-white/80"></select>
    </label>
    <p role="status" class="account-status"></p>
    <details class="mt-5">
      <summary class="cursor-pointer">商家档案</summary>
      <form data-profile class="mt-3 grid gap-2"></form>
    </details>
    <details class="mt-4">
      <summary class="cursor-pointer">商品目录</summary>
      <select data-products aria-label="选择商品" class="tool-input mt-3 bg-white/80"></select>
      <form data-product class="mt-3 grid gap-2"></form>
      <label class="account-field mt-2">商品图片（可多选）
        <select data-images multiple size="4" class="tool-input mt-1 bg-white/80"></select>
      </label>
      <label class="account-field mt-3" data-upload>上传商品图片
        <input type="file" accept="image/jpeg,image/png,image/webp">
      </label>
    </details>
    <details class="mt-4" data-references>
      <summary class="cursor-pointer">历史作品与参考片</summary>
      <label class="account-field mt-2">上传参考视频<input type="file" data-reference-upload accept="video/mp4"></label>
      <form data-search class="mt-2 flex gap-2">
        <input name="query" aria-label="搜索参考片" placeholder="名称、风格或标签" maxlength="120" class="tool-input min-w-0">
        <button type="submit" class="account-option">搜索</button>
      </form>
      <label class="account-field mt-2">按已确认方案关联的商品筛选
        <select data-reference-product class="tool-input bg-white/80"></select>
      </label>
      <ul data-reference-list class="mt-3 grid gap-3"></ul>
    </details>
  `;
  document.body.append(dialog);
  const find = selector => dialog.querySelector(selector);
  const workspace = find('[data-workspace]');
  const products = find('[data-products]');
  const profile = find('[data-profile]');
  const product = find('[data-product]');
  const images = find('[data-images]');
  const upload = find('[data-upload] input');
  const status = find('[role=status]');
  const references = find('[data-references]');
  const referenceUpload = find('[data-reference-upload]');
  const search = find('[data-search]');
  const referenceProduct = find('[data-reference-product]');
  let records = [];
  let busy = false;

  const path = () => `/workspaces/${workspace.value}`;
  const role = () => state.workspaces.find(item => item.id === workspace.value)?.role;
  const canEdit = () => ['workspace_owner', 'workspace_admin', 'creator'].includes(role());

  function submitButton(form, text) {
    const button = document.createElement('button');
    button.type = 'submit';
    button.className = 'voice-orb account-submit mt-2';
    button.textContent = text;
    form.append(button);
  }

  function updateProduct() {
    const item = records.find(entry => entry.id === products.value);
    fields(product, productFields, item);
    const label = document.createElement('label');
    label.className = 'account-field';
    label.textContent = '商品状态';
    const select = document.createElement('select');
    select.name = 'status';
    select.className = 'tool-input bg-white/75';
    select.append(new Option('草稿', 'draft'), new Option('已启用', 'active'), new Option('已归档', 'archived'));
    select.value = item?.status ?? 'draft';
    label.append(select);
    product.append(label);
    if (canEdit()) submitButton(product, item ? '保存商品' : '创建商品');
    for (const control of product.elements) control.disabled = !canEdit();
    for (const option of images.options) option.selected = item?.asset_ids.includes(option.value) ?? false;
    images.disabled = !canEdit();
  }

  async function load(selected = '') {
    if (!workspace.value) return;
    const [details, items, assets] = await Promise.all([
      api(path() + '/shop-profile'), api(path() + '/products'), api(path() + '/assets?kind=product_image'),
    ]);
    fields(profile, profileFields, details ?? {});
    const canEditProfile = ['workspace_owner', 'workspace_admin'].includes(role());
    if (canEditProfile) submitButton(profile, '保存档案');
    for (const control of profile.elements) control.disabled = !canEditProfile;
    records = items;
    products.replaceChildren(new Option(canEdit() ? '新建商品' : '选择商品', ''),
      ...items.map(item => new Option(item.name, item.id)));
    products.value = selected;
    images.replaceChildren(...assets.map(item => new Option(item.name, item.id)));
    find('[data-upload]').hidden = !canEdit();
    referenceUpload.closest('label').hidden = !canEdit();
    const filter = referenceProduct.value;
    referenceProduct.replaceChildren(new Option('全部商品', ''), ...items.map(item => new Option(item.name, item.id)));
    if (items.some(item => item.id === filter)) referenceProduct.value = filter;
    if (references.open) await loadReferences();
    updateProduct();
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    workspace.disabled = products.disabled = upload.disabled = true;
    status.textContent = '处理中…';
    try {
      status.textContent = await action() ?? '';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = workspace.disabled = products.disabled = upload.disabled = false;
    }
  }

  async function loadReferences() {
    const query = new URLSearchParams({ query: search.elements.query.value });
    if (referenceProduct.value) query.set('product_id', referenceProduct.value);
    const items = await api(path() + '/references?' + query);
    const list = find('[data-reference-list]');
    const entries = items.map(item => {
      const row = document.createElement('li');
      row.className = 'rounded-xl bg-white/70 p-3 text-sm';
      const title = document.createElement('p');
      title.textContent = item.name;
      const video = document.createElement('video');
      video.className = 'my-2 max-h-48 w-full rounded-lg';
      video.controls = true;
      video.preload = 'none';
      video.src = `/api/v1${path()}/assets/${item.id}/content`;
      row.append(title, video);
      if (item.analysis) {
        const notes = document.createElement('p');
        notes.textContent = [item.analysis.summary, item.analysis.framing, item.analysis.lighting,
          item.analysis.color, item.analysis.rhythm, item.analysis.tags.join(' · ')].filter(Boolean).join(' · ');
        row.append(notes);
      } else if (canEdit()) {
        const analyze = document.createElement('button');
        analyze.type = 'button';
        analyze.className = 'account-option';
        analyze.textContent = item.analysis_status === 'failed' ? '重试分析' : '分析参考片';
        analyze.addEventListener('click', () => run(async () => {
          const result = await api(path() + `/references/${item.id}/analysis`, { method: 'POST', timeout: 180000 });
          await loadReferences();
          return result.analysis_status === 'succeeded' ? '分析已保存' : '分析失败，可重试或直接用文字描述参考风格。';
        }));
        row.append(analyze);
      }
      return row;
    });
    list.replaceChildren(...entries);
    if (!entries.length) list.textContent = '暂无参考片';
  }

  references.addEventListener('toggle', () => {
    if (references.open && workspace.value) run(loadReferences);
  });
  referenceProduct.addEventListener('change', () => run(loadReferences));
  search.addEventListener('submit', event => {
    event.preventDefault();
    run(loadReferences);
  });
  referenceUpload.addEventListener('change', () => {
    const file = referenceUpload.files[0];
    if (!file) return;
    run(async () => {
      const query = new URLSearchParams({ kind: 'reference_video', name: file.name });
      if (state.cloudProject?.workspace_id === workspace.value) query.set('project_id', state.cloudProject.id);
      await api(path() + '/assets?' + query, { method: 'POST', body: file, timeout: 60000 });
      referenceUpload.value = '';
      search.reset();
      await loadReferences();
      return '参考片已上传';
    });
  });

  workspace.addEventListener('change', () => run(() => load()));
  products.addEventListener('change', updateProduct);
  find('[data-close]').addEventListener('click', () => dialog.close());
  profile.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
      await api(path() + '/shop-profile', { method: 'PUT', body: formValues(profile) });
      return '商家档案已保存';
    });
  });
  product.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
      const id = products.value;
      const saved = await api(path() + '/products' + (id ? `/${id}` : ''), {
        method: id ? 'PUT' : 'POST',
        body: { ...formValues(product), asset_ids: [...images.selectedOptions].map(option => option.value) },
      });
      await load(saved.id);
      return '商品已保存';
    });
  });
  upload.addEventListener('change', () => {
    const file = upload.files[0];
    if (!file) return;
    run(async () => {
      const selected = new Set([...images.selectedOptions].map(option => option.value));
      const query = new URLSearchParams({ kind: 'product_image', name: file.name });
      const asset = await api(path() + '/assets?' + query, { method: 'POST', body: file, timeout: 45000 });
      selected.add(asset.id);
      for (const option of images.options) option.selected = selected.has(option.value);
      images.append(new Option(asset.name, asset.id, false, true));
      upload.value = '';
      return '图片已上传。保存商品后建立关联。';
    });
  });

  return () => {
    workspace.replaceChildren(...state.workspaces.map(item => new Option(item.name, item.id)));
    if (state.cloudProject) workspace.value = state.cloudProject.workspace_id;
    dialog.showModal();
    run(() => load());
  };
}
