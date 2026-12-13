import assert from "node:assert/strict";
import { isDeepStrictEqual } from 'node:util';

const devCanvas = /^http:\/\/(localhost|127\.0\.0\.1):(2325|2327)\/canvas\/[^/]+$/;

const routes = {
    '/': '套用提示词', '/prompts': 'Amazon 主图', '/login': '账号登录', '/tokendance/callback': '授权信息已失效',
    '/canvas': 'Sidebar-E2E-208', '/canvas/vSbMsBJRcmlDNXyzpW0tq': '回归配置',
    '/3d': 'AI 导演台', '/3d/modeling': '3D 视窗',
    '/assets': '我的素材', '/asset-library': '素材库', '/image': '生图工作台', '/video': '视频创作台', '/workflows': '新建工作流',
    '/admin': '用户管理', '/admin/users': '用户管理', '/admin/usage': '使用统计', '/admin/credit-logs': '算力点日志',
    '/admin/image-tasks': '图片记录', '/admin/video-tasks': '视频记录', '/admin/model-prices': '模型成本价',
    '/admin/prompts': '提示词管理', '/admin/skills': 'Skill 管理', '/admin/assets': '素材库管理', '/admin/settings': '系统设置',
};

const startupReads = {
    '/asset-library': ['/api/assets'],
    '/image': ['/api/v1/generation-logs/images', '/api/v1/canvas/image-tasks'],
    '/video': ['/api/v1/generation-logs/videos', '/api/v1/video-tasks'],
    '/workflows': ['/api/v1/workflows'],
    '/admin/settings': ['/api/admin/settings'],
    '/admin/model-prices': ['/api/admin/settings'],
};

export async function measurePages(page, paths = Object.keys(routes)) {
    const origin = new URL(await page.url()).origin;
    assert.equal(origin, 'http://127.0.0.1:2327');
    const samples = [];
    for (const path of paths) {
        const target = path === '/admin' ? '/admin/users' : path === '/prompts' ? '/#prompts' : path;
        const label = routes[path];
        assert.ok(label, path);
        await page.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 90000 });
        const reads = startupReads[path] ?? [];
        await page.waitForFunction(({ target, label, reads }) => {
            if (location.pathname + location.hash !== target) return false;
            const entries = performance.getEntriesByType('resource');
            const loaded = (prefix) => entries.some((entry) => new URL(entry.name).pathname.startsWith(prefix) && entry.responseStatus === 200);
            if (!loaded('/api/settings') || (target !== '/login' && !loaded('/api/auth/me'))) return false;
            if (!reads.every(loaded)) return false;
            if (target.startsWith('/admin/')) {
                return loaded('/api/admin/') && document.querySelector('header')?.innerText.includes(label) && document.querySelector('main')?.innerText.trim() && !document.querySelector('main .ant-spin-spinning');
            }
            if (target.startsWith('/canvas/')) return document.querySelector(`aside button[title="${label}"]`)?.offsetWidth && document.querySelector('aside h2 span')?.textContent === '208';
            if (target === '/3d/modeling') {
                const canvas = document.querySelector(`canvas[aria-label="${label}"]`);
                return canvas?.clientWidth && canvas.width === Math.floor(canvas.clientWidth * Math.min(devicePixelRatio, 2)) && !document.querySelector('main [role=alert]');
            }
            if (['/image', '/video', '/3d'].includes(target)) return document.querySelector('header button[aria-label="打开工作台菜单"]')?.closest('header').innerText.includes(label) && document.querySelector('main [contenteditable=true], main textarea')?.offsetWidth;
            if (['/assets', '/asset-library', '/login'].includes(target)) return [...document.querySelectorAll('h1')].some((title) => title.innerText.includes(label));
            return document.body.innerText.includes(label);
        }, { target, label, reads }, { timeout: 20000 }).catch((error) => { throw new Error(`${path}: ${error.message}`); });
        const metrics = await page.evaluate(async () => {
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const entries = performance.getEntriesByType('resource');
            const api = entries.filter((entry) => new URL(entry.name).pathname.startsWith('/api/'));
            return {
                ms: Math.round(performance.now()), html: Math.round(performance.getEntriesByType('navigation')[0].responseStart),
                js: entries.filter((entry) => entry.initiatorType === 'script').length,
                lastApi: Math.round(Math.max(...api.map((entry) => entry.responseEnd))),
                api: api.map((entry) => new URL(entry.name).pathname.split('/').at(-1) + (entry.responseStatus === 200 ? '' : `:${entry.responseStatus}`)),
                errors: document.querySelectorAll('.ant-message-error, nextjs-portal [data-nextjs-dialog]').length,
            };
        });
        assert.equal(metrics.errors, 0, path);
        if (target !== '/login' && target !== '/tokendance/callback') await page.waitForSelector('button[aria-label="账户菜单"]');
        if (reads.length) {
            const counts = await page.evaluate((paths) => paths.map((path) => performance.getEntriesByType('resource').filter((entry) => new URL(entry.name).pathname === path).length), reads);
            assert.deepEqual(counts, reads.map(() => 1), `${path} 重复请求: ${counts}`);
        }
        if (path === '/admin/usage') {
            await page.waitForFunction(() => /共 [0-9]+ 次|使用统计响应格式异常/.test(document.querySelector('main')?.innerText || ''));
            metrics.usage = await page.evaluate(() => document.querySelector('main').innerText.includes('使用统计响应格式异常') ? 'invalid-response' : 'summary');
        }
        samples.push({ path, ...metrics });
        console.log(path, metrics.ms, metrics.html, metrics.lastApi, metrics.api.join(','), metrics.usage ?? '');
    }
    return samples;
}

export async function checkAdminSearch(page) {
    for (const key of ['users', 'prompts', 'assets', 'credit-logs']) {
        const path = `/admin/${key}`;
        await measurePages(page, [path]);
        const selector = `#${key.split('-')[0].replace(/s$/, '')}-search`;
        const keyword = 'E2E419missing';
        const rows = 'main tbody tr[data-row-key]';
        const before = await page.evaluate((rows) => document.querySelectorAll(rows).length, rows);
        const samples = await page.evaluate(async ({ selector, keyword }) => {
            const input = document.querySelector(selector);
            const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
            const samples = [];
            for (const char of keyword) {
                await frame();
                const start = performance.now();
                setValue.call(input, input.value + char);
                input.dispatchEvent(new InputEvent('input', { bubbles: true, data: char }));
                await frame();
                samples.push(Math.round(performance.now() - start));
            }
            return samples;
        }, { selector, keyword });
        console.log(key, before, samples);
        assert.ok(samples.filter((ms) => ms >= 50).length < samples.length / 2, `${key} 输入半数超过 50ms`);
        const requests = () => page.evaluate((path) => performance.getEntriesByType('resource').filter((entry) => new URL(entry.name).pathname === `/api${path}`).length, path);
        assert.equal(await requests(), 1);
        await page.press(selector, 'Enter');
        await page.waitForFunction(({ path, keyword, rows }) => performance.getEntriesByType('resource').some((entry) => {
            const url = new URL(entry.name);
            return url.pathname === `/api${path}` && url.searchParams.get('keyword') === keyword && entry.responseStatus === 200;
        }) && !document.querySelector(rows) && document.querySelector('main .ant-empty'), { path, keyword, rows });
        assert.equal(await requests(), 2);
        if (key === 'credit-logs') {
            await page.fill(selector, 'pending');
            await page.click('#credit-date');
            await page.waitForSelector('.ant-picker-cell-in-view');
            const date = await page.evaluate(() => document.querySelector('.ant-picker-cell-in-view').title);
            await page.click(`.ant-picker-cell-in-view[title="${date}"]`);
            await page.waitForFunction((date) => performance.getEntriesByType('resource').some((entry) => {
                const url = new URL(entry.name);
                return url.pathname === '/api/admin/credit-logs' && url.searchParams.get('keyword') === 'pending' && url.searchParams.get('date') === date && entry.responseStatus === 200;
            }), date);
        } else {
            await page.click('main form .ant-input-clear-icon');
            await page.waitForFunction(({ selector, rows, before }) => document.querySelector(selector).value === '' && document.querySelectorAll(rows).length === before, { selector, rows, before });
            await page.fill(selector, 'pending');
        }
        await page.click('main form button[type="button"]:has-text("重")');
        await page.waitForFunction(({ selector, rows, before }) => document.querySelector(selector).value === '' && document.querySelectorAll(rows).length === before && !document.querySelector('main .ant-spin-spinning'), { selector, rows, before });
        if (key === 'credit-logs') assert.equal(await page.evaluate(() => document.querySelector('#credit-date').value), '');
    }
}

export async function checkWorkbenchPanels(page) {
    for (const path of ['/image', '/video']) {
        await measurePages(page, [path]);
        await page.click('nav button[title="作品"]');
        await page.waitForFunction(() => document.querySelector('aside[aria-label="作品"]')?.innerText.includes('暂无作品') || document.querySelector('aside button[title="复用生成参数"]')?.offsetWidth);
        await page.click('nav button[title="素材"]');
        await page.waitForSelector('aside button[title="筛选素材"]');
        await page.click('nav button[title="提示词库"]');
        await page.waitForSelector('aside button[title="商品白底主图"]');
        try {
            await page.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
            await measurePages(page, [path]);
            await page.waitForSelector('nav[aria-label="创作工具"]', { state: 'hidden' });
            for (const [button, title] of [['我的素材', '选择素材'], ['提示词库', '提示词库']]) {
                await page.click(`main button[aria-label="${button}"]`);
                await page.waitForSelector(`[role=dialog] .ant-modal-title:has-text("${title}")`);
                await page.keyboard.press('Escape');
                await page.waitForSelector('[role=dialog]', { state: 'hidden' });
            }
        } finally {
            await page.cdp('Emulation.clearDeviceMetricsOverride');
        }
    }
}

export async function checkDevReads() {
    const paths = [
        '/api/prompts?page=1&pageSize=1', '/api/settings',
        '/api/prompts?tag=Amazon+主图&page=2&pageSize=24',
        '/api/prompts?tag=Amazon%20A%2B&page=1&pageSize=24',
        '/api/prompts?keyword=正面白底&page=1&pageSize=24',
        '/api/prompts?tag=poster&tag=ui&tag=海报设计&page=2&pageSize=24',
        '/api/prompts?keyword=无匹配提示词E2E419',
    ];
    const read = async (port, path) => {
        const start = performance.now();
        const response = await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(15000) });
        const body = await response.json();
        assert.equal(response.status, 200);
        assert.equal(body.code, 0);
        return { body, policy: response.headers.get('cache-control'), ms: Math.round(performance.now() - start) };
    };
    const times = [];
    for (const path of paths) {
        const direct = await read(8080, path);
        const proxied = await read(2327, path);
        assert.ok(isDeepStrictEqual(direct.body, proxied.body), `响应不一致：${path}`);
        assert.equal(proxied.policy, direct.policy);
        times.push(proxied.ms);
    }
    assert.ok(times.filter((ms) => ms >= 1000).length < 2, `多次慢请求：${times}`);
    return times;
}

export async function measureCanvas(page, rounds = 3) {
    assert.match(await page.url(), devCanvas);
    await page.waitForSelector('text="Sidebar-E2E-208"');
    const samples = [];
    for (let round = 0; round < rounds; round++) {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
        await page.waitForFunction(() => document.querySelector('aside h2 span')?.textContent === '208' && document.querySelector('aside button[title="回归配置"]')?.offsetWidth, undefined, { timeout: 90000 });
        const ready = await page.evaluate(() => Math.round(performance.now()));
        await page.click('nav button[title="提示词库"]');
        await page.waitForSelector('aside button[title="商品白底主图"]', { timeout: 20000 });
        const visible = await page.evaluate(() => Math.round(performance.now()));
        await page.waitForFunction(() => performance.getEntriesByType('resource').some((entry) => new URL(entry.name).pathname === '/api/v1/user-data/assets' && entry.responseStatus === 200));
        const metrics = await page.evaluate(() => {
            const requests = performance.getEntriesByType('resource');
            const reads = (path) => requests.filter((entry) => new URL(entry.name).pathname === path).length;
            const catalog = requests.findLast((entry) => new URL(entry.name).pathname === '/api/prompts' && entry.responseStatus === 200);
            return {
                configReads: reads('/api/v1/user-config'),
                assetReads: reads('/api/v1/user-data/assets'),
                htmlMs: Math.round(performance.getEntriesByType('navigation')[0].responseStart),
                catalogMs: catalog && Math.round(catalog.duration),
            };
        });
        assert.ok(Number.isFinite(metrics.catalogMs));
        assert.ok(metrics.configReads >= 1 && metrics.configReads <= 2);
        assert.equal(metrics.assetReads, 1);
        samples.push({ readyMs: ready, panelMs: visible - ready, ...metrics });
    }
    return samples;
}

export async function measurePromptToggle(page) {
    assert.match(await page.url(), devCanvas);
    await page.waitForSelector('aside[aria-label="提示词库"] button[title="商品白底主图"]');
    const folders = 'aside > div:not([hidden]) button[aria-expanded][title]';
    const result = await page.evaluate(async (selector) => {
        const headers = [...document.querySelectorAll(selector)].slice(0, 8);
        const rows = (header) => header.parentElement.querySelectorAll('button[title="查看详情"]').length;
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        const opened = headers.filter((header) => header.ariaExpanded === 'false');
        try {
            for (const header of opened) {
                header.click();
                await nextFrame();
            }
            const deadline = performance.now() + 10000;
            while (headers.some((header) => !rows(header))) {
                if (performance.now() > deadline) throw new Error('目录内容未就绪');
                await nextFrame();
            }
            const counts = headers.map(rows);
            const target = headers.at(-1);
            const samples = [];
            for (let step = 0; step < 12; step++) {
                await nextFrame();
                const start = performance.now();
                target.click();
                await nextFrame();
                const elapsed = Math.round(performance.now() - start);
                const expected = step % 2 ? counts.at(-1) : 0;
                if (rows(target) !== expected || headers.slice(0, -1).some((header, index) => rows(header) !== counts[index])) throw new Error('折叠后目录内容不一致');
                samples.push(elapsed);
            }
            return { counts, samples };
        } finally {
            for (const header of opened) if (header.ariaExpanded === 'true') header.click();
        }
    }, folders);
    assert.equal(result.counts.length, 8);
    assert.ok(result.samples.filter((ms) => ms >= 65).length < 6, `目录切换至少半数达到 65ms：${JSON.stringify(result)}`);
    return result;
}

export async function checkSidebar(page) {
    await page.waitForSelector('text="Sidebar-E2E-208"');
    assert.match(await page.url(), devCanvas);
    const panel = (selector) => `aside > div:not([hidden]) ${selector}`;
    const nav = (title) => `nav button[title="${title}"]`;
    const click = (title) => page.click(`aside button[title="${title}"]`);
    const visible = (selector) => page.evaluate((selector) => Boolean(document.querySelector(selector)?.offsetWidth), selector);
    const open = async (title) => {
        const button = nav(title);
        if (!await visible(`${button}[aria-expanded=true]`)) await page.click(button);
        await page.waitForSelector(`aside[aria-label="${title}"]`);
    };
    await open("画布结构");
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('nav[aria-label="画布工具"] button svg')].map((icon) => icon.getBoundingClientRect().height)), [18, 18, 18, 18, 18]);
    if (await visible('aside button[title="取消固定"]')) await click("取消固定");
    const leftWidth = () => page.evaluate(() => document.querySelector('nav[aria-label="画布工具"]').parentElement.offsetWidth);
    assert.equal(await leftWidth(), 48);
    await click("固定面板");
    assert.equal(await leftWidth(), 48 + await page.evaluate(() => document.querySelector("aside").offsetWidth));
    await page.click(nav("灵感"));
    await page.waitForSelector('text="采集插件由管理员分发"');
    await page.keyboard.press("Escape");
    await page.waitForSelector('[role=dialog]', { state: "hidden" });
    const search = 'input[placeholder="搜索节点"]';
    await page.fill(search, "");
    if (await visible('aside button[title="展开全部"]')) await click("展开全部");
    await click("折叠全部");
    await page.fill(search, "搜索命中内容");
    await page.waitForSelector(panel('button[title="组内文案"]'));
    await page.fill(search, "测试文案199");
    await page.waitForSelector(panel('button[title="测试文案199"]'));
    await open("素材");
    await click("筛选素材");
    await click("筛选素材");
    await open("提示词库");
    await page.waitForSelector('input[placeholder="搜索提示词"]');
    await open("画布结构");
    assert.equal(await page.evaluate((selector) => document.querySelector(selector).value, search), "测试文案199");
    await page.fill(search, "");
    await click("展开全部");
    await open("画布作品");
    const cards = panel('button[aria-label^="定位 "]');
    assert.deepEqual(await page.evaluate((selector) => [...document.querySelectorAll(selector)].map((button) => button.ariaLabel), cards), ["定位 回归失败", "定位 front", "定位 side"]);
    await page.click('text="同批对比"');
    await page.waitForFunction(() => document.querySelectorAll('[role=dialog] figure img').length === 2 && [...document.querySelectorAll('[role=dialog] figure img')].every((image) => image.naturalWidth > 0), undefined, { timeout: 60000 });
    await page.keyboard.press("Escape");
    await page.waitForSelector('[role=dialog]', { state: "hidden" });
    await click("重试生成");
    await page.click('loc=css:.ant-modal-confirm-btns button:not(.ant-btn-primary)');
    await page.waitForSelector('.ant-modal-confirm', { state: "hidden" });
    await page.click(panel('button[aria-label="定位 side"]'));
    await page.waitForSelector(panel('button[aria-label="定位 side"][aria-pressed=true]'));
    await open("画布结构");
    await page.waitForSelector(panel('button[title="side"][aria-pressed=true]'));
    const result = await page.evaluate(() => ({ count: document.querySelector("aside h2 span").textContent, mounted: document.querySelectorAll('aside > div:not([hidden]) button[aria-pressed]').length }));
    assert.equal(result.count, "208");
    assert.ok(result.mounted > 0 && result.mounted < 208);
    return result;
}

export async function checkStickyFolders(page, capture) {
    const folders = 'aside > div:not([hidden]) button[aria-expanded][title]';
    await page.waitForSelector('aside[aria-label="提示词库"]');
    const pair = await page.evaluate((selector) => {
        const headers = [...document.querySelectorAll(selector)];
        const index = headers.findIndex((header, index) => header.parentElement.offsetHeight > 240 && headers[index + 1]?.parentElement.offsetHeight > 240);
        if (index < 0) return null;
        const first = headers[index];
        const list = first.closest('.overflow-y-auto');
        const start = (header) => header.parentElement.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
        return { index, first: start(first), second: start(headers[index + 1]), height: first.offsetHeight };
    }, folders);
    assert.ok(pair, '先展开两个相邻且有内容的提示词分类');
    const results = [];
    for (const [name, top] of [['first', pair.first + 128], ['push', pair.second - pair.height / 2], ['second', pair.second + 98], ['back', pair.first + 128]]) {
        const result = await page.evaluate(async ({ folders, index, top }) => {
            const headers = document.querySelectorAll(folders);
            const first = headers[index];
            const second = headers[index + 1];
            const list = first.closest('.overflow-y-auto');
            list.scrollTop = top;
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const rect = list.getBoundingClientRect();
            const offset = (header) => header.getBoundingClientRect().top - rect.top;
            const active = document.elementFromPoint(rect.left + 12, rect.top + 2)?.closest('button');
            return { top: rect.top, scroll: list.scrollTop, first: offset(first), second: offset(second), active: active?.title, hit: active === first ? 1 : active === second ? 2 : 0 };
        }, { folders, index: pair.index, top });
        assert.ok(Math.abs(result.scroll - top) <= 1);
        assert.equal(result.top, results[0]?.top ?? result.top);
        assert.equal(result.hit, name === 'second' ? 2 : 1);
        if (name === 'push') {
            assert.ok(result.first < 0 && result.second > 0);
            assert.equal(result.second - result.first, pair.height);
        } else assert.equal(name === 'second' ? result.second : result.first, 0);
        results.push(result);
        if (capture && name !== 'back') await capture(name);
    }
    return results;
}

export async function checkPromptTopics(page, capture) {
    const search = 'aside input[placeholder="搜索提示词"]';
    const folder = (label) => `aside button[title="${label}"][aria-expanded]`;
    const topics = {
        商品白底主图: 'Amazon 主图', 卖点与尺寸副图: 'Amazon 副图', 'A+ 详情页': 'Amazon A+',
        商品使用场景: '产品场景图', 商品静物摄影: '高端产品摄影', 商品展示视频: '产品视频',
        独立站首页横幅: '独立站 Banner', 社媒广告图: '社媒广告',
    };
    await page.waitForSelector(search);
    await page.fill(search, '');
    await page.waitForSelector(folder('浏览全部'));
    const counts = {};
    for (const [label, tag] of Object.entries(topics)) {
        const selector = folder(label);
        const result = await page.fetch(`/api/prompts?tag=${encodeURIComponent(tag)}&page=1&pageSize=500`);
        assert.equal(result.status, 200);
        const { code, data } = JSON.parse(result.body);
        assert.equal(code, 0);
        assert.ok(data.total > 0 && data.items.length === data.total && data.items.every((item) => item.tags.includes(tag)));
        if (await page.evaluate((selector) => document.querySelector(selector).ariaExpanded !== 'true', selector)) await page.click(selector);
        const loaded = (count) => page.waitForFunction(({ selector, count }) => document.querySelector(selector).parentElement.querySelectorAll('button[title="查看详情"]').length >= count, { selector, count });
        await loaded(Math.min(data.total, 24));
        while (await page.evaluate((selector) => document.querySelector(selector).parentElement.innerText.includes('加载更多'), selector)) {
            const before = await page.evaluate((selector) => document.querySelector(selector).parentElement.querySelectorAll('button[title="查看详情"]').length, selector);
            await page.click('text="加载更多"');
            await loaded(before + 1);
        }
        const rows = await page.evaluate((selector) => [...document.querySelector(selector).parentElement.querySelectorAll('button[title="查看详情"]')].map((button) => {
            const material = button.lastElementChild.textContent;
            return button.firstElementChild.textContent + (material === '通用' ? '' : ` · ${material}`);
        }), selector);
        assert.deepEqual(rows.sort(), data.items.map((item) => item.title).sort());
        counts[label] = rows.length;
        await page.click(selector);
    }
    await page.fill(search, '正面白底');
    await page.waitForSelector(`${folder('搜索结果')}[aria-expanded=true]`);
    await page.waitForSelector('aside button[title="查看详情"]');
    await page.click(folder('搜索结果'));
    await page.waitForSelector(`${folder('搜索结果')}[aria-expanded=false]`);
    await page.fill(search, '卖点与尺寸副图');
    await page.waitForSelector(folder('卖点与尺寸副图'));
    await page.waitForSelector(folder('搜索结果'), { state: 'hidden' });
    assert.equal(await page.evaluate(() => document.querySelector('aside').innerText.includes('未找到相关提示词')), false);
    await page.fill(search, '无匹配提示词E2E419');
    await page.waitForSelector('text="未找到相关提示词"');
    assert.equal(await page.evaluate(() => document.querySelectorAll('aside > div:not([hidden]) button[aria-expanded][title]').length), 0);
    await page.fill(search, '');
    await page.waitForSelector(folder('浏览全部'));
    for (const label of ['卖点与尺寸副图', '商品白底主图']) await page.click(folder(label));
    await checkStickyFolders(page, capture);
    for (const label of ['商品白底主图', '卖点与尺寸副图']) await page.click(folder(label));
    return counts;
}

export async function checkPromptTimeout(page, capture) {
    assert.match(await page.url(), devCanvas);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForSelector('nav button[title="提示词库"]', { timeout: 60000 });
    const throttle = (matchedNetworkConditions) => page.cdp('Network.emulateNetworkConditionsByRule', { offline: false, matchedNetworkConditions });
    const retry = 'text="加载超时，点击重试"';
    const urlPattern = new URL('/api/prompts', await page.url()).href;
    await throttle([{ urlPattern, latency: 22000, downloadThroughput: -1, uploadThroughput: -1 }]);
    try {
        await page.click('nav button[title="提示词库"]');
        await page.waitForSelector(retry, { timeout: 20000 });
        if (capture) await capture('timeout');
    } finally {
        await throttle([]);
    }
    await page.click(retry);
    await page.waitForSelector('aside button[title="商品白底主图"]');
}
