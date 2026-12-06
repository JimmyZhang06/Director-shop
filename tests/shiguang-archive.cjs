const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');

const deployed = process.env.DIRECTOR_ARCHIVE_ORIGIN;
const build = process.env.DIRECTOR_VERIFY_DIST || 'dist';
const types = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.mp4': 'video/mp4',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json'};

async function serveFixture() {
  const user = {id: 'archive-review', email: 'review@example.test'};
  let signedIn = false;
  const server = http.createServer(async (request, response) => {
    const {pathname} = new URL(request.url, 'http://127.0.0.1');
    const json = (value, status = 200) => response.writeHead(status, {'Content-Type': 'application/json'}).end(JSON.stringify(value));
    if (pathname === '/api/v1/auth/login') {
      signedIn = true;
      return json(user);
    }
    if (pathname === '/api/v1/auth/me') return signedIn ? json(user) : json({}, 401);
    if (pathname.startsWith('/api/v1/')) return json([]);
    const ext = path.extname(pathname);
    try {
      const body = await fs.readFile(path.join(build, ext ? pathname.slice(1) : 'index.html'));
      const headers = {'Content-Type': types[ext || '.html'] || 'application/octet-stream'};
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || '');
      if (ext === '.mp4') headers['Accept-Ranges'] = 'bytes';
      if (range && ext === '.mp4') {
        const start = Number(range[1]);
        const end = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
        if (start > end) return response.writeHead(416).end();
        headers['Content-Range'] = `bytes ${start}-${end}/${body.length}`;
        headers['Content-Length'] = end - start + 1;
        return response.writeHead(206, headers).end(body.subarray(start, end + 1));
      }
      response.writeHead(200, {...headers, 'Content-Length': body.length}).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return server;
}

async function play(page, player) {
  await player.evaluate(async video => {
    video.muted = true;
    await video.play();
  });
  const label = await player.getAttribute('aria-label');
  await page.waitForFunction(name => [...document.querySelectorAll('video')].some(video =>
    video.getAttribute('aria-label') === name && video.currentTime > 0.12 && video.played.length), label);
  return player.evaluate(video => video.duration);
}

async function main() {
  const browser = await chromium.launch({headless: true, executablePath: process.env.CHROME_PATH});
  let fixture;
  try {
    if (!deployed) fixture = await serveFixture();
    const origin = deployed || `http://127.0.0.1:${fixture.address().port}`;
    const page = await browser.newPage({viewport: {width: 390, height: 844}, acceptDownloads: true, reducedMotion: 'reduce'});
    const errors = [];
    const writes = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method())) {
        writes.push(new URL(request.url()).pathname);
      }
    });
    if (deployed) {
      await page.goto(`${origin}/history`);
      await page.getByRole('heading', {name: '登录', exact: true}).waitFor();
      assert.equal(new URL(page.url()).searchParams.get('next'), '/history');
      await page.goto(`${origin}/history/examples/shiguang`);
    } else {
      await page.goto(`${origin}/login?next=%2Fhistory`);
      await page.locator('input[name=email]').fill('review@example.test');
      await page.locator('input[name=password]').fill('local-test-secret');
      await page.getByRole('button', {name: '登录', exact: true}).click();
      await page.getByRole('heading', {name: '历史记录', exact: true}).waitFor();
      await page.getByRole('link', {name: /今天，在这儿喝/}).click();
    }
    await page.getByRole('heading', {name: '《今天，在这儿喝》', exact: true}).waitFor();
    assert.equal(await page.locator('#chatComposerInput').isVisible(), false);
    const frames = page.locator('.studio-archive-frames a');
    await page.getByRole('heading', {name: '生成分镜参考图', exact: true}).waitFor();
    assert.deepEqual(await frames.evaluateAll(items => items.map(item => item.getAttribute('href'))),
      Array.from({length: 10}, (_, index) => `/cases/shiguang/reference-${String(index + 1).padStart(2, '0')}.png`));
    assert.equal(await page.locator('#chatStream video').count(), 0);
    await page.locator('.stage-nav').getByRole('button', {name: '改分镜', exact: true}).click();
    const editor = page.locator('#stage-editor');
    await editor.waitFor();
    assert.equal(new URL(page.url()).searchParams.get('stage'), 'editor');
    assert.equal(await editor.locator('[data-pick-shot]').count(), 10);
    assert.equal(await editor.locator('#btnAddShot').isVisible(), false);
    const preview = editor.locator('#editorPreview');
    const parameters = editor.locator('#manualEditorBody');
    for (const [number, phrase] of [[2, '薄亚麻帘'], [5, '细咖啡粉'], [6, '鹅颈壶嘴']]) {
      await editor.locator('#editorPanes[data-active-pane="1"]').waitFor();
      await preview.getByRole('combobox', {name: '当前分镜，选择其他镜头'}).click();
      await page.getByRole('option', {name: new RegExp(`^第 ${number} 镜`)}).click();
      const key = `shot-${String(number).padStart(2, '0')}.mp4`;
      const player = preview.locator('video');
      assert.equal(await player.getAttribute('src'), `/cases/shiguang/${key}`);
      await preview.getByRole('button', {name: '播放单镜', exact: true}).click();
      await play(page, player);
      const [download] = await Promise.all([page.waitForEvent('download'), preview.getByRole('link', {name: '下载此镜 MP4'}).click()]);
      assert.equal(download.suggestedFilename(), key);
      assert.deepEqual(await fs.readFile(await download.path()), await fs.readFile(path.join('public', 'cases', 'shiguang', key)));
      await preview.getByRole('button', {name: '参数', exact: true}).click();
      await editor.locator('#editorPanes[data-active-pane="2"]').waitFor();
      await parameters.getByText('展开视频提示词', {exact: true}).click();
      await parameters.locator('details[open] p').filter({hasText: phrase}).waitFor();
      await parameters.getByText('展开关键帧提示词', {exact: true}).click();
      await parameters.getByRole('button', {name: '复制关键帧提示词', exact: true}).waitFor();
      await editor.getByRole('region', {name: '调整参数'}).getByRole('button', {name: '返回预览'}).click();
      console.log(`Shot ${number} played, downloaded byte-for-byte, and showed both prompts.`);
    }
    await page.locator('.stage-nav').getByRole('button', {name: '看成片', exact: true}).click();
    const production = page.locator('#stage-production');
    await production.waitFor();
    assert.equal(new URL(page.url()).searchParams.get('stage'), 'production');
    assert.equal(await production.locator('#productionShotRail').isVisible(), false);
    assert.equal(await production.locator('#edlTrack [data-scrub-id]').count(), 0);
    assert.equal(await production.locator('#gearScrubber').isVisible(), true);
    assert.equal(await production.locator('[data-prod-jump]').count(), 10);
    assert.equal(await production.locator('#btnStartOrApprove').isVisible(), false);
    const final = production.locator('#archiveFilm');
    assert.equal(await final.getAttribute('src'), '/cases/shiguang/final.mp4');
    const duration = await play(page, final);
    assert.ok(Math.abs(duration - 18) < 0.08, `Incorrect final duration: ${duration}`);
    await final.evaluate(video => video.pause());
    await production.locator('[data-prod-jump="shiguang-6"]').click();
    assert.ok(Math.abs(await final.evaluate(video => video.currentTime) - 5.47) < 0.12);
    await production.getByText('第 6 镜 · 壶嘴入画', {exact: true}).waitFor();
    await page.reload();
    await final.waitFor();
    await page.locator('.stage-nav').getByRole('button', {name: '聊想法', exact: true}).click();
    await page.getByRole('heading', {name: '生成分镜参考图', exact: true}).waitFor();
    assert.deepEqual(writes, deployed ? [] : ['/api/v1/auth/login']);
    assert.deepEqual(errors, []);
    console.log(`Final film played (${duration} seconds). ${deployed ? 'Verified on the deployed example.' : 'Verified login-to-history with an isolated test account.'}`);
  } finally {
    await browser.close();
    await new Promise(resolve => fixture ? fixture.close(resolve) : resolve());
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
