const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');

const origin = 'https://director-examples.test';
const workspace = '76333295-58a0-44a3-9182-7db25cd204d6';
const types = {'.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.mp4': 'video/mp4', '.webmanifest': 'application/manifest+json'};

async function check(browser, width) {
  const page = await browser.newPage({viewport: {width, height: 860}, isMobile: width < 600, hasTouch: width < 600});
  const errors = [];
  const writes = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    const file = url.pathname;
    if (file.startsWith('/api/v1/')) {
      if (request.method() !== 'GET') {
        writes.push(file);
        return route.abort();
      }
      if (file.endsWith('/auth/me')) return route.fulfill({json: {id: 'review-user', email: 'review@example.test'}});
      if (file.endsWith('/workspaces')) return route.fulfill({json: [{id: workspace, name: '验证商品', role: 'workspace_owner'}]});
      return route.fulfill({json: file.endsWith('/shop-profile') ? null : []});
    }
    const type = types[path.extname(file)];
    return route.fulfill({path: path.join('dist', type ? file.slice(1) : 'index.html'), contentType: type || 'text/html'});
  });

  const capture = async name => {
    const directory = process.env.DIRECTOR_VERIFY_SCREENSHOTS;
    if (!directory) return;
    await fs.mkdir(directory, {recursive: true});
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.getElementById('toolPage').scrollTop = 0;
    });
    await page.screenshot({path: path.join(directory, `${name}-${width}.png`), animations: 'disabled'});
  };
  const visibleTool = page.locator('#toolBody');
  const tool = name => page.goto(`${origin}/#/tools/${name}`);
  async function pick(label, option) {
    await visibleTool.getByRole('combobox', {name: label, exact: true}).click();
    await page.getByRole('option', {name: option, exact: true}).click();
  }
  await tool('reference');
  const reference = visibleTool.locator('[data-reference-breakdown]');
  await reference.getByRole('heading', {name: '今天，在这儿喝'}).waitFor();
  assert.match(await reference.locator('video').getAttribute('src'), /\/shiguang\/final\.mp4$/);
  assert.equal(await reference.locator('details').count(), 3);
  await reference.locator('details').nth(1).locator('summary').click();
  assert.equal(await reference.locator('details').nth(1).getByRole('button', {name: '从这里播放'}).getAttribute('data-reference-seek'), '3.625');
  await pick('选择样片或分镜示例', '半夜起身，脚边有一束光（分镜示例）');
  await reference.getByRole('heading', {name: '半夜起身，脚边有一束光'}).waitFor();
  assert.equal(await reference.locator('details').count(), 4);
  assert.equal(await reference.locator('video').count(), 0);
  await capture('样片拆解');
  await pick('选择样片或分镜示例', '这杯，先听一声（分镜示例）');
  await reference.getByRole('heading', {name: '这杯，先听一声'}).waitFor();
  await reference.getByRole('button', {name: '带着拍法去聊想法'}).click();
  assert.match(await page.locator('#chatInput').inputValue(), /这杯，先听一声/);

  await tool('library');
  await visibleTool.getByRole('button', {name: '商品素材', exact: true}).click();
  await visibleTool.getByRole('heading', {name: '磁吸感应小夜灯'}).waitFor();
  await visibleTool.locator('[data-shop-example=offline]').click();
  await visibleTool.getByRole('heading', {name: '橙香冷萃'}).waitFor();
  await visibleTool.getByText('拍摄所需素材', {exact: true}).click();
  await visibleTool.getByText(/从真实北门拍到店铺门头/).waitFor();
  await capture('商品素材');

  await tool('memory');
  const catalog = visibleTool.locator('[data-memory-catalog]');
  await catalog.getByRole('button', {name: '填入商品草稿'}).click();
  const draft = catalog.locator('[data-product]');
  assert.equal(await draft.locator('[name=name]').inputValue(), '磁吸感应小夜灯');
  assert.equal(await draft.locator('[name=status]').inputValue(), 'draft');
  await catalog.locator('[data-shop-example=offline]').click();
  await catalog.getByRole('button', {name: '填入商品草稿'}).click();
  assert.equal(await draft.locator('[name=name]').inputValue(), '橙香冷萃');
  assert.match(await draft.locator('[name=specifications]').inputValue(), /午休 11:30–14:00/);

  await tool('performance');
  await visibleTool.getByRole('heading', {name: '橙香冷萃的两版表现'}).waitFor();
  await visibleTool.getByRole('row', {name: /团购核销.*16.*24/}).waitFor();
  await visibleTool.locator('#perfBubbleChart').waitFor();
  await capture('到店复盘');
  await pick('选择视频或数据集', '夜间带货 · 感应小夜灯（模拟）');
  await visibleTool.getByRole('row', {name: /商品点击率.*3\.0%.*3\.5%/}).waitFor();
  await visibleTool.getByRole('row', {name: /商品页支付转化.*9\.1%.*11\.7%/}).waitFor();
  assert.equal(await visibleTool.locator('canvas').count(), 0);
  await capture('带货复盘');
  await visibleTool.getByRole('button', {name: '把选题带去聊想法'}).click();
  assert.match(await page.locator('#chatInput').inputValue(), /真实木柜拍一次安装和拆卸/);

  await tool('performance');
  await visibleTool.getByText('导入留存 CSV', {exact: true}).click();
  await visibleTool.locator('#reportCsv').setInputFiles({name: '手动样例.csv', mimeType: 'text/csv',
    buffer: Buffer.from('seconds,retention\n0,100\n3,88\n6,73\n')});
  await visibleTool.getByRole('heading', {name: '手动样例 · 观众留存'}).waitFor();
  await pick('选择视频或数据集', '线下 · 橙香冷萃（模拟）');
  await visibleTool.locator('#perfBubbleChart').waitFor();
  assert.deepEqual(writes, [], 'Exploring samples must not write to the workspace');
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`${width}px sample references, catalog drafts, two report goals, CSV and chat handoff passed`);
}

(async () => {
  const browser = await chromium.launch({headless: true, executablePath: process.env.CHROME_PATH || undefined});
  try {
    for (const width of [390, 1366]) await check(browser, width);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
