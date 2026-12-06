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
    video.getAttribute('aria-label') === name && video.currentTime > 0.12 && !video.ended), label);
  return player.evaluate(video => video.duration);
}

async function main() {
  const browser = await chromium.launch({headless: true, executablePath: process.env.CHROME_PATH});
  let fixture;
  try {
    if (!deployed) fixture = await serveFixture();
    const origin = deployed || `http://127.0.0.1:${fixture.address().port}`;
    const page = await browser.newPage({viewport: {width: 390, height: 844}, acceptDownloads: true});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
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
    await page.getByRole('button', {name: '逐镜提示词', exact: true}).click();
    const board = page.locator('.reading-board');
    await board.waitFor();
    assert.equal(await board.locator('.reading-shot').count(), 10);
    for (const [number, phrase] of [[2, '薄亚麻帘'], [5, '细咖啡粉'], [6, '鹅颈壶嘴']]) {
      const shot = board.locator(`[data-reading-shot="shiguang-${number}"]`);
      await shot.locator('summary').first().click();
      const key = `shot-${String(number).padStart(2, '0')}.mp4`;
      const player = shot.locator('video');
      assert.equal(await player.getAttribute('src'), `/cases/shiguang/${key}`);
      await play(page, player);
      await shot.getByText('展开视频提示词', {exact: true}).click();
      await shot.locator('pre').filter({hasText: phrase}).first().waitFor();
      await shot.getByText('展开关键帧提示词', {exact: true}).click();
      await shot.getByRole('button', {name: '复制关键帧提示词', exact: true}).waitFor();
      const [download] = await Promise.all([page.waitForEvent('download'), shot.getByRole('link', {name: '下载此镜 MP4'}).click()]);
      assert.equal(download.suggestedFilename(), key);
      assert.deepEqual(await fs.readFile(await download.path()), await fs.readFile(path.join('public', 'cases', 'shiguang', key)));
      console.log(`Shot ${number} played, downloaded byte-for-byte, and showed both prompts.`);
    }
    await page.getByRole('button', {name: '返回对话'}).click();
    await page.locator('.stage-nav').getByRole('button', {name: '看成片', exact: true}).click();
    const final = page.locator('#shiguang-final video');
    assert.equal(await final.getAttribute('src'), '/cases/shiguang/final.mp4');
    const duration = await play(page, final);
    assert.ok(Math.abs(duration - 18) < 0.08, `Incorrect final duration: ${duration}`);
    assert.deepEqual(errors, []);
    console.log(`Final film played (${duration} seconds). ${deployed ? 'Verified on the deployed example.' : 'Verified login-to-history with an isolated test account.'}`);
  } finally {
    await browser.close();
    await new Promise(resolve => fixture ? fixture.close(resolve) : resolve());
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
