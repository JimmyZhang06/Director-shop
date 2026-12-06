import { state } from '../../app/state.js';
import { api } from '../../services/api-client.js';
import { auth } from '../../services/auth-api.js';
import { mountSampleProducts } from './sample-products.js';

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

export function mountCatalog(root) {
  root.innerHTML = `
    <section data-catalog-samples class="mb-4 space-y-3"></section>
    <label class="account-field" data-catalog-space hidden>工作空间
      <select data-workspace class="tool-input mt-1 bg-white/80"></select>
    </label>
    <p role="status" class="account-status"></p>
    <a class="account-option" data-catalog-login href="/login?next=%2F%23%2Ftools%2Fmemory" hidden>登录管理商家资料</a>
    <details data-editor class="mt-2" hidden>
      <summary class="cursor-pointer">商家档案</summary>
      <form data-profile class="mt-3 grid gap-2"></form>
    </details>
    <details data-editor class="mt-4" hidden>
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
  `;
  const find = selector => root.querySelector(selector);
  const workspace = find('[data-workspace]');
  const products = find('[data-products]');
  const profile = find('[data-profile]');
  const product = find('[data-product]');
  const images = find('[data-images]');
  const upload = find('[data-upload] input');
  const status = find('[role=status]');
  const editors = root.querySelectorAll('[data-editor]');
  const samples = mountSampleProducts(find('[data-catalog-samples]'), example => {
    if (busy || !canEdit()) return;
    find('[data-product]').closest('details').open = true;
    products.value = '';
    updateProduct(example);
    status.textContent = '示例资料已填入草稿。保存前请核对价格、规格和商品图。';
    product.elements.name.focus();
  });
  let workspaces = [];
  let records = [];
  let busy = false;

  const path = () => `/workspaces/${workspace.value}`;
  const role = () => workspaces.find(item => item.id === workspace.value)?.role;
  const canEdit = () => ['workspace_owner', 'workspace_admin', 'creator'].includes(role());

  function submitButton(form, text) {
    const button = document.createElement('button');
    button.type = 'submit';
    button.className = 'voice-orb account-submit mt-2';
    button.textContent = text;
    form.append(button);
  }

  function updateProduct(example) {
    const item = records.find(entry => entry.id === products.value);
    fields(product, productFields, example ?? item);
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
    editors.forEach(editor => { editor.hidden = true; });
    samples(false);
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
    updateProduct();
    editors.forEach(editor => { editor.hidden = false; });
    samples(canEdit());
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    workspace.disabled = products.disabled = upload.disabled = true;
    status.textContent = '处理中…';
    try {
      status.textContent = await action() ?? '';
    } catch (error) {
      if (error.status === 401) {
        editors.forEach(editor => { editor.hidden = true; });
        find('[data-catalog-login]').hidden = false;
        status.textContent = '';
      } else status.textContent = error.message;
    } finally {
      busy = workspace.disabled = products.disabled = upload.disabled = false;
    }
  }

  workspace.addEventListener('change', () => run(() => load()));
  products.addEventListener('change', () => updateProduct());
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
      if (state.creationFlow?.project?.workspace_id === workspace.value) state.creationFlow.products = null;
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

  void run(async () => {
    workspaces = await auth.workspaces();
    if (!workspaces.length) return '当前账号没有可用的工作空间。';
    workspace.replaceChildren(...workspaces.map(item => new Option(item.name, item.id)));
    const current = state.creationFlow?.project?.workspace_id || state.cloudProject?.workspace_id;
    if (workspaces.some(item => item.id === current)) workspace.value = current;
    find('[data-catalog-space]').hidden = workspaces.length < 2;
    await load();
  });
}
