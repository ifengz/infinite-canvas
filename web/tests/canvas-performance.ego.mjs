// Ego Lite: 登录隔离开发账号后调用 await checkCanvasPerformance(page)。每次创建一份独立样本供复查。
import assert from 'node:assert/strict';

const origin = 'http://127.0.0.1:2327';
const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

async function createSample(page) {
    return page.evaluate(async () => {
        const token = JSON.parse(localStorage.getItem('infinite-canvas-auth-token-v1'))?.state.token;
        if (!token) throw new Error('需要登录隔离开发账号');
        const id = crypto.randomUUID();
        const title = 'Canvas-E2E-' + id.slice(0, 8);
        const time = new Date().toISOString();
        const nodes = Array.from({ length: 100 }, (_, i) => ({
            id: 'n' + i, title: 'Item ' + i, type: i % 2 ? 'text' : 'image',
            position: { x: 160 + (i % 10) * 285, y: 175 + Math.floor(i / 10) * 188 },
            width: i % 2 ? 180 : 140, height: 140,
            metadata: i % 2 ? { content: 'Note ' + i } : {
                content: '/guide-' + ['front', 'side', 'mint'][(i / 2) % 3] + '.webp', status: 'success',
            },
        }));
        const connections = Array.from({ length: 30 }, (_, i) => ({
            id: 'c' + i, fromNodeId: 'n' + (2 * i), toNodeId: 'n' + (2 * i + 1),
        }));
        const data = { id, title, nodes, connections, createdAt: time, updatedAt: time, chatSessions: [],
            activeChatId: null, backgroundMode: 'lines', viewport: { x: 0, y: 0, k: 0.39 } };
        const response = await fetch('/api/v1/canvas/projects', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ data, baseUpdatedAt: '' }),
        });
        const result = await response.json();
        if (!response.ok || result.code !== 0 || result.data?.id !== id) throw new Error('创建样本失败');
        return title;
    });
}

async function openSample(page, title) {
    await page.goto(origin + '/canvas');
    await page.waitForSelector('text=' + title);
    await page.evaluate(() => {
        window.canvasReadyMs = null;
        document.addEventListener('click', event => {
            const observer = new MutationObserver(() => {
                if (!document.querySelector('[data-node-id]')) return;
                observer.disconnect();
                requestAnimationFrame(() => requestAnimationFrame(() => {
                    window.canvasReadyMs = performance.now() - event.timeStamp;
                }));
            });
            observer.observe(document.body, { childList: true, subtree: true });
        }, { capture: true, once: true });
    });
    await page.click('text=' + title);
    await page.waitForFunction(() => {
        const images = [...document.querySelectorAll('[data-node-id] img')];
        return window.canvasReadyMs > 0 && images.length === 50 && images.every(img => img.naturalWidth === 460);
    });
    return page.evaluate(() => Math.round(window.canvasReadyMs));
}

async function zoomSample(page) {
    await page.mouse.move(694, 442, { label: '定位画布缩放锚点' });
    await page.cdp('LayerTree.enable');
    await page.events();
    await page.evaluate(() => {
        const world = document.querySelector('[data-canvas-world]');
        if (world.style.transform !== 'scale(0.39)') throw new Error('样本起始比例已变化');
        window.zoomTimes = [];
        const observer = new MutationObserver(() => {
            window.zoomTimes.push(performance.now());
            if (world.style.transform === 'scale(0.429)') observer.disconnect();
        });
        observer.observe(world, { attributes: true, attributeFilter: ['style'] });
    });
    await page.mouse.wheel(0, -100, { label: '跨过四成缩放边界' });
    await page.waitForFunction(() => document.querySelector('[data-canvas-world]').style.transform === 'scale(0.429)');
    const result = await page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const titles = ['n44', 'n45', 'n75'].map(id => {
            const node = document.querySelector('[data-node-id=' + id + ']');
            return getComputedStyle(node, '::before').content;
        });
        const times = window.zoomTimes;
        return { titles, nodes: document.querySelectorAll('[data-node-id]').length,
            links: document.querySelectorAll('[data-connection-id]').length,
            gap: Math.round(Math.max(...times.slice(1).map((t, i) => t - times[i]))) };
    });
    const events = await page.events();
    await page.cdp('LayerTree.disable');
    const layers = Math.max(...events.map(event => event.params.layers?.length || 0));
    assert.ok(layers > 0 && Number.isFinite(result.gap), '缺少合成层或缩放时间数据');
    assert.deepEqual(result.titles, ['Item 44', 'Item 45', 'Item 75'].map(title => JSON.stringify(title)));
    assert.equal(result.nodes, 100);
    assert.equal(result.links, 30);
    return { gap: result.gap, layers };
}

async function checkPan(page) {
    await page.mouse.move(610, 525, { label: '定位画布空白处' });
    await page.evaluate(() => {
        window.scrollTimes = [];
        const scroller = document.querySelector('[data-canvas-world]').parentElement.parentElement;
        scroller.addEventListener('scroll', () => window.scrollTimes.push(performance.now()));
    });
    await page.keyboard.down('Space');
    await page.mouse.down();
    try {
        for (let i = 1; i <= 48; i++) {
            const x = 610 + Math.round(60 * Math.sin(i * Math.PI / 24));
            await page.mouse.move(x, 525, { label: '按住空格往返平移' });
        }
    } finally {
        await page.mouse.up();
        await page.keyboard.up('Space');
    }
    const times = await page.evaluate(() => window.scrollTimes);
    assert.ok(times.length >= 24, '平移有效滚动次数不足');
    return median(times.slice(1).map((time, i) => time - times[i]));
}

async function checkEditor(page) {
    await page.click('[data-node-id=n44]');
    const pixels = () => page.evaluate(() => {
        const c = document.querySelector('.ant-modal canvas');
        return [...c.getContext('2d').getImageData(c.width / 2 - 8, c.height / 2 - 8, 16, 16).data];
    });
    const open = async () => {
        await page.evaluate(() => {
            window.editorMs = null;
            document.addEventListener('click', event => {
                function measure() {
                    const canvas = document.querySelector('.ant-modal canvas');
                    if (canvas?.clientWidth > 300 && canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3]) {
                        window.editorMs = performance.now() - event.timeStamp;
                    } else requestAnimationFrame(measure);
                }
                requestAnimationFrame(measure);
            }, { once: true, capture: true });
        });
        await page.click('button[aria-label=PS编辑]');
        await page.waitForFunction(() => window.editorMs > 0);
        return page.evaluate(() => Math.round(window.editorMs));
    };
    const close = async () => {
        await page.click('.ant-modal-close');
        await page.waitForFunction(() => !document.querySelector('.ant-modal')?.clientWidth);
    };
    const first = await open();
    console.log('PS 首开 ms', first);
    const original = await pixels();
    await page.mouse.move(310, 280, { label: '定位图片左上方' });
    await page.mouse.wheel(0, -300, { label: '偏离中心放大图片' });
    await page.waitForFunction(original => {
        const c = document.querySelector('.ant-modal canvas');
        return c.getContext('2d').getImageData(c.width / 2 - 8, c.height / 2 - 8, 16, 16).data.some((v, i) => v !== original[i]);
    }, original);
    await close();
    const times = [];
    for (let i = 0; i < 5; i++) {
        times.push(await open());
        assert.deepEqual(await pixels(), original, 'PS 重新打开后中心像素应复位');
        await close();
    }
    console.log('PS 重开 ms', times);
    await page.keyboard.down('Control');
    try {
        await page.click('[data-node-id=n46]');
    } finally {
        await page.keyboard.up('Control');
    }
    await open();
    for (const index of [44, 46, 44]) {
        await page.click('text=Item ' + index);
        await page.waitForFunction(index => {
            const image = document.querySelector('[data-node-id=n' + index + '] img');
            const source = document.createElement('canvas');
            source.width = source.height = 160;
            const context = source.getContext('2d');
            context.drawImage(image, 150, 150, 160, 160, 0, 0, 160, 160);
            const expected = context.getImageData(0, 0, 160, 160).data;
            const canvas = document.querySelector('.ant-modal canvas');
            const actual = canvas.getContext('2d').getImageData(Math.round(canvas.width / 2) - 80, Math.round(canvas.height / 2) - 80, 160, 160).data;
            return actual.every((value, i) => value === expected[i]);
        }, index, { timeout: 3000 });
    }
    await close();
    return { first, repeat: median(times) };
}

async function checkDrag(page) {
    await page.reload();
    await page.waitForSelector('[data-node-id=n45]');
    const { x, y } = await page.evaluate(() => {
        const rect = document.querySelector('[data-node-id=n45]').getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await page.mouse.move(x, y, { label: '定位已连线文本' });
    await page.keyboard.down('Alt');
    await page.mouse.down();
    try {
        await page.mouse.move(x + 20, y + 20, { steps: 5, label: '向右下拖动文本' });
    } finally {
        await page.mouse.up();
        await page.keyboard.up('Alt');
    }
    await page.waitForFunction(async () => {
        const token = JSON.parse(localStorage.getItem('infinite-canvas-auth-token-v1')).state.token;
        const response = await fetch('/api/v1/canvas/projects', { headers: { Authorization: 'Bearer ' + token } });
        const result = await response.json();
        if (!response.ok || result.code !== 0) throw new Error('读取项目失败');
        const project = result.data.find(item => item.id === location.pathname.split('/').at(-1));
        const { x, y } = project.nodes.find(node => node.id === 'n45').position;
        return Math.abs((x - 1585) * 0.39 - 20) < 1 && Math.abs((y - 927) * 0.39 - 20) < 1;
    }, undefined, { polling: 250, timeout: 10000 });
    await page.reload();
    await page.waitForSelector('[data-connection-id=c22]');
    const saved = await page.evaluate(() => {
        const node = document.querySelector('[data-node-id=n45]');
        const rect = node.getBoundingClientRect();
        const edge = document.querySelector('[data-connection-id=c22]').getBoundingClientRect();
        return { x: parseFloat(node.style.left), y: parseFloat(node.style.top),
            dx: edge.right - rect.left, dy: edge.bottom - rect.top - rect.height / 2,
            links: document.querySelectorAll('[data-connection-id]').length };
    });
    console.log('刷新后节点坐标和连线误差', saved);
    assert.ok(Math.abs((saved.x - 1585) * 0.39 - 20) < 1 && Math.abs((saved.y - 927) * 0.39 - 20) < 1);
    assert.ok(Math.abs(saved.dx) < 1 && Math.abs(saved.dy) < 1);
    assert.equal(saved.links, 30);
}

export async function checkCanvasPerformance(page) {
    assert.equal(new URL(await page.url()).origin, origin);
    console.log('视口大小', await page.evaluate(() => [innerWidth, innerHeight]));
    const title = await createSample(page);
    await openSample(page, title); // 预热开发路由
    const samples = [];
    for (let i = 0; i < 5; i++) {
        const open = await openSample(page, title);
        samples.push({ open, ...await zoomSample(page) });
        await page.mouse.wheel(0, 100, { label: '还原样本缩放比例' });
        await page.waitForFunction(() => document.querySelector('[data-canvas-world]').style.transform === 'scale(0.39)');
    }
    console.log(title, samples);
    const pan = await checkPan(page);
    console.log('平移间隔中位数 ms', pan);
    const editor = await checkEditor(page);
    await checkDrag(page);
    assert.ok(pan <= 30, '平移间隔中位数超过 30 ms');
    assert.ok(editor.first <= 300, 'PS 首开超过 300 ms');
    assert.ok(editor.repeat <= 80, 'PS 重开中位数超过 80 ms');
    for (const [key, budget] of Object.entries({ open: 1200, gap: 50, layers: 50 })) {
        const actual = median(samples.map(sample => sample[key]));
        assert.ok(actual <= budget, key + ' 中位数 ' + actual + ' 超过 ' + budget);
    }
}
