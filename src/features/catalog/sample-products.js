import { shopExamples } from '../../data/shop-examples.js';
import { escapeHtml } from '../../shared/dom.js';

export function mountSampleProducts(host, useProduct) {
  let selected = 'online';
  let writable = false;
  const detail = document.createElement('div');
  host.innerHTML = `
    <h2 class="font-serif text-xl">商品素材示例</h2>
    <div class="flex flex-wrap gap-2" aria-label="选择商品场景" role="group">
      <button type="button" data-shop-example="online" class="floating-pill px-3 py-2 text-sm">夜间带货</button>
      <button type="button" data-shop-example="offline" class="floating-pill px-3 py-2 text-sm">线下商品店</button>
    </div>`;
  host.append(detail);

  function render() {
    const {channel, product, media, requirements} = shopExamples[selected];
    for (const button of host.querySelectorAll('[data-shop-example]')) {
      button.setAttribute('aria-pressed', String(button.dataset.shopExample === selected));
    }
    detail.innerHTML = `
      <article class="sample-product overflow-hidden rounded-2xl border border-ink-primary/10 bg-white/65">
        <div class="sample-product-photos">
          ${media.map(item => `<figure class="relative min-w-0">
            <img src="${item.src}" alt="${escapeHtml(item.label)}" class="h-full w-full object-cover" width="320" height="400" loading="lazy">
            <figcaption>${escapeHtml(item.label)} · AI</figcaption>
          </figure>`).join('')}
        </div>
        <div class="space-y-3 p-4">
          <header class="space-y-1">
            <p class="text-xs text-ink-secondary">${escapeHtml(channel)} · 示例</p>
            <h3 class="font-serif text-xl">${escapeHtml(product.name)}</h3>
            <p class="text-sm text-ink-secondary">${escapeHtml(product.description)}</p>
          </header>
          <dl class="grid grid-cols-2 gap-2 text-xs">
            <div><dt class="text-ink-secondary">示例价格</dt><dd class="mt-1 font-medium">¥${escapeHtml(product.price)}</dd></div>
            ${Object.entries(product.specifications).map(([label, value]) => `<div><dt class="text-ink-secondary">${escapeHtml(label)}</dt>
              <dd class="mt-1 break-words font-medium">${escapeHtml(value)}</dd></div>`).join('')}
          </dl>
          <details class="border-t border-ink-primary/10 pt-2.5 text-sm">
            <summary class="cursor-pointer">拍摄所需素材</summary>
            <dl class="mt-3 space-y-3 text-xs leading-relaxed">
              ${requirements.map(item => `<div><dt class="font-medium">${escapeHtml(item.type)}</dt>
                <dd class="text-ink-secondary">${escapeHtml(item.description)}</dd></div>`).join('')}
            </dl>
          </details>
          <details class="text-sm">
            <summary class="cursor-pointer">商品卖点与核对事项</summary>
            <p class="mt-2 text-xs leading-relaxed">${escapeHtml(product.selling_points.join(' · '))}</p>
            <ul class="mt-2 space-y-1 text-xs leading-relaxed text-ink-secondary">
              ${product.prohibited_claims.map(item => `<li>${escapeHtml(item)}</li>`).join('')}
            </ul>
          </details>
          ${writable && useProduct ? '<button type="button" data-prefill-product class="floating-pill px-4 py-2 text-sm">填入商品草稿</button>' : ''}
        </div>
      </article>`;
  }
  host.addEventListener('click', event => {
    const option = event.target.closest('[data-shop-example]');
    if (option) {
      selected = option.dataset.shopExample;
      render();
    }
    if (writable && event.target.closest('[data-prefill-product]')) useProduct(shopExamples[selected].product);
  });
  render();
  return canWrite => {
    if (writable === canWrite) return;
    writable = canWrite;
    render();
  };
}
