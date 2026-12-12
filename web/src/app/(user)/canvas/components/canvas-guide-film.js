export function createFilm(host, kind, targets) {
  const prefix = `film-${kind}`;
  const product = (variant, left, top, size) => `<image href="/guide-${variant}.webp" x="${left}" y="${top}" width="${size}" height="${size}"/>`;
  const paint = name => `url(#${prefix}-${name})`;
  const blue = 'var(--blue)', ink = 'var(--ink)', muted = 'var(--muted)', panel = 'var(--panel)';
  const box = (left, top, width, height, fill = panel, radius = 12, edge = 'none') =>
    `<rect x="${left}" y="${top}" width="${width}" height="${height}" rx="${radius}" fill="${fill}" stroke="${edge}"/>`;
  const text = (left, base, value, size = 19, color = ink, weight = 550) =>
    `<text x="${left}" y="${base}" font-size="${size}" fill="${color}" font-weight="${weight}">${value}</text>`;
  const icon = (left, top, path, color = ink) =>
    `<path transform="translate(${left} ${top})" d="${path}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  const group = (name, content) => `<g data-part="${name}">${content}</g>`;
  const raised = content => `<g filter="${paint('shadow')}">${content}</g>`;
  const frame = (left, top, size) => `<g stroke-width="2.5">${box(left-4, top-4, size+8, size+8, 'none', 15, blue)}</g>`;
  const photo = (variant, left, top, size) => box(left, top, size, size, paint('ice')) + product(variant, left, top, size);
  const image = 'M4 3h16a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 17l6-6 5 5 3-3 5 5M16 8h.5';
  const stack = 'M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5';
  const orbit = 'M6 8c-7 2-6 9 6 9s13-7 6-9M9 14l3 3-3 3M12 3v7';
  const spark = 'M10 5Q11 13 18 14Q11 15 10 22Q9 15 2 14Q9 13 10 5ZM19 1v6M16 4h6';
  const button = (left, top, width, value, symbol) => box(left, top, width, 44, '#222528', 10) +
    icon(left+15, top+10, symbol, 'white') + text(left+48, top+29, value, 19, 'white');
  const toolbar = (value, symbol) => group('tool', raised(button(250, 21, 140, value, symbol)) + frame(195, 85, 250));
  const source = variant => group('source', photo(variant, 0, 0, 220));
  const port = (left, top) => `<circle cx="${left}" cy="${top}" r="8" fill="${blue}" stroke="white" stroke-width="3"/>`;
  const result = variant => group('result', photo(variant, 370, 80, 220) + frame(370, 80, 220));
  const link = () => group('wire', icon(0, 0, 'M0 0', blue)) +
    group('original', photo('front', 50, 80, 220) + text(50, 61, '参考图', 18, muted) +
      group('selected', frame(50, 80, 220) + `<circle cx="274" cy="190" r="19" fill="${blue}" opacity=".15"/>`) + port(274, 190)) +
    group('menu', raised(box(354, 73, 236, 218) + text(374, 106, '引用该节点生成', 18, muted) +
      icon(550, 86, 'M5 5l14 14M5 19L19 5', muted) +
      group('choice', box(364, 176, 216, 50, blue, 8)) +
      icon(380, 138, 'M3 5h18M3 12h18M3 19h11') + text(420, 157, '文本生成') +
      icon(380, 189, image, blue) + text(420, 208, '图片生成', 19, blue, 650) +
      icon(380, 239, 'M2 5h13v14H2ZM15 10l7-4v12l-7-4') + text(420, 258, '视频生成'))) +
    group('node', text(370, 61, '图片生成', 18, muted) + box(370, 80, 220, 220) + frame(370, 80, 220) +
      icon(467, 117, image, muted) + group('prompt', text(391, 183, '机身改为薄荷绿', 19)) +
      group('generate', button(456, 236, 118, '生成', spark)) + port(366, 190)) + result('mint');

  const poster = editable => {
    const plane = (name, content) => editable ? group(name, content) : content;
    return plane('back', box(0, 0, 250, 250, paint('ice')) + '<path d="M0 200L250 132V238Q250 250 238 250H12Q0 250 0 238Z" fill="#b6d7ed"/>') +
      plane('object', product('front', 16, 38, 218)) +
      plane('type', '<text x="125" y="62" text-anchor="middle" font-family="Arial Black, sans-serif" font-size="54" font-weight="950" fill="#193543">FOCUS</text>');
  };
  const layerPanel = () => {
    const eye = 'M1 12Q12 -5 23 12Q12 29 1 12ZM16 12a4 4 0 1 0-8 0 4 4 0 1 0 8 0';
    const thumbs = [text(390, 153, 'T', 23), product('front', 380, 176, 36), box(383, 229, 30, 30, paint('ice'), 4)];
    const rows = ['文字', '主体', '背景'].map((name, index) => {
      const center = 145+index*49;
      return group(`row${index}`, thumbs[index] + text(430, center+7, name)) + icon(528, center-12, eye, muted) +
        (index === 0 ? group('hide', icon(528, 133, 'M2 2l20 20', muted)) : icon(528,center-12,'M2 2l20 20',muted));
    });
    return raised(box(360, 72, 216, 208) + icon(381, 88, stack) + text(416, 107, '图层', 20) +
      group('hover', box(370, 123, 196, 44, blue, 8)) + rows.join(''));
  };
  const layers = () => group('poster', poster(false)) + toolbar('拆图层', stack) +
    group('copy', poster(true) + group('focus', frame(0, 0, 250)) + group('badge', icon(0, -34, stack) + text(34, -15, '3 层'))) +
    group('panel', layerPanel());

  const angle = () => group('start', photo('front', 195, 85, 250) + toolbar('换视角', orbit)) +
    group('dialog', raised(box(33, 35, 574, 290)) + text(64, 78, '导演台 · 产品模式', 23, ink, 650) +
      icon(555, 58, 'M5 5l14 14M5 19L19 5', muted) +
      group('preview', photo('front', 81, 99, 178)) +
      `<ellipse cx="170" cy="278" rx="65" ry="10" fill="none" stroke="${muted}" opacity=".55"/>` +
      text(134, 307, '方向预览', 17, muted) + text(310, 130, '左右角度') + group('value', text(521, 130, '0°', 21, blue)) +
      box(310, 157, 248, 6, 'var(--line)', 3) + group('track', box(310, 157, 124, 6, blue, 3)) +
      group('thumb', `<circle cx="434" cy="160" r="10" fill="white" stroke="${blue}" stroke-width="4"/>`) +
      text(310, 210, '俯仰角度', 18, muted) + text(537, 210, '0°', 18, muted) +
      group('generate', button(425, 248, 140, 'AI 生成', spark))) +
    group('pair', source('front') + text(50, 61, '原图', 18, muted) + icon(270, 190, 'M0 0h96', blue) + port(270, 190) +
      text(370, 61, '新视角 · 45°', 18, muted) + result('side') + port(366, 190));

  const centered = (left, top, value, color = ink, size = 19) => `<g text-anchor="middle">${text(left, top+7, value, size, color)}</g>`;
  const control = (left, top, width, value, active = false) => box(left-width/2, top-22, width, 44, active ? ink : panel, 9, 'var(--line)') + centered(left, top, value, active ? panel : ink);
  const submit = label => control(474, 263, 188, label, true);
  const card = (variant, left, top, size, selected = false) => photo(variant, left-size/2, top-size/2, size) + (selected ? frame(left-size/2, top-size/2, size) : '');
  const selectedTool = label => card('front', 320, 200, 218, true) + control(320, 44, 168, label, true);
  const panelBox = (left, top, width, height) => box(left, top, width, height, panel, 14, 'var(--line)');
  const wire = (left, top, right, end) => `<path d="M${left} ${top} C${left+70} ${top} ${right-70} ${end} ${right} ${end}" stroke="${blue}" fill="none" stroke-width="3"/>` + port(left, top) + port(right, end);
  const compare = (label, content) => card('front', 164, 190, 218) + centered(164, 52, '原图', muted) + wire(273, 190, 351, 190) + centered(460, 52, label) + content;
  const detail = (left, top, size, originLeft, originTop, full) => `<svg x="${left}" y="${top}" width="${size}" height="${size}" viewBox="${originLeft} ${originTop} ${full} ${full}" overflow="hidden">${photo('front', 0, 0, 260)}</svg>`;
  const edit = (title, action, fields) => card('front', 171, 175, 260) + panelBox(354, 45, 240, 260) + centered(474, 86, title) + fields + submit(action);
  const mask = painted => edit('修改要求', 'AI 修改', centered(474, 163, painted ? '上沿改成薄荷绿' : '描述要修改的区域', muted)) + (painted ? '<path d="M97 125H260" stroke="#ec4899" opacity=".68" stroke-linecap="round" stroke-width="26"/>' : '');
  const cropBox = size => box(111, 115, size, size, 'none', 0, blue) + port(111+size, 115+size);
  const crop = size => edit('裁剪图片', '确认裁剪', centered(474, 163, '自由比例', muted)) + cropBox(size);
  const split = ready => edit('切图', '生成子节点', control(474, 163, 190, ready ? '2 行 × 2 列' : '行数 · 列数')) + (ready ? icon(41, 45, 'M130 0V260M0 130H260', blue) : '');
  const pair = (count, offset = 0) => card('front', 180+offset, 165, 156, count > 0) + card('mint', 390+offset, 165, 156, count > 1);
  const shortcut = key => `Ctrl / Cmd + ${key}`;
  const clipboard = copied => card('front', 180, 165, 156, true) + control(200, 307, 206, shortcut('C'), !copied) + control(440, 307, 206, shortcut('V'), copied);
  const nodePair = connected => card('front', 158, 165, 158, !connected) + panelBox(403, 86, 158, 158) + centered(482, 165, '图片节点', muted) + (connected ? wire(240, 165, 400, 165) : port(240, 165) + port(400, 165));
  const refPicker = picked => centered(320, 43, '从画布选择参考 · ESC 返回输入框', muted) + card('front', 203, 163, 164, picked) + card('side', 437, 163, 164) + (picked ? centered(203, 281, '参考图 1', blue) : '');
  const refBar = filled => panelBox(94, 188, 452, 122) + text(120, 222, '参考内容', 18, muted) + control(144, 267, 50, '+') + (filled ? card('front', 212, 267, 50) + card('side', 280, 267, 50) : '');
  const composer = (title, prompt, action) => centered(320, 77, title) + panelBox(82, 151, 516, 156) + text(110, 214, prompt, 20, prompt ? ink : muted) + control(187, 263, 154, action) + submit('生成 ↑');
  const batch = count => composer('图片生成', '拍摄三种不同配色的相机', `设置 · ${count} 张`);
  const original = () => card('front', 320, 200, 218);
  const bottom = label => control(320, 290, 164, label, true);
  const stage = (left, top, scale) => `<g transform="translate(${left} ${top}) scale(${scale})">${box(0, 0, 320, 180, paint('ice'), 8)}<path d="M0 106H320L320 180H0Z" fill="#adc4dc"/><ellipse cx="166" cy="142" rx="86" ry="14" fill="#69879b" opacity=".3"/>${product('side', 74, 0, 172)}</g>`;
  const landscape = `<g transform="translate(160 93)">${box(0, 0, 320, 160, paint('ice'), 8)}<circle cx="226" cy="42" r="21" fill="#ffb468"/><path d="M0 103L60 40L130 110L178 62L270 102L320 63V160H0Z" fill="#83aabc"/><path d="M0 112Q100 84 166 116T320 108V160H0Z" fill="#398488"/></g>`;
  const prompt = '棚拍相机，浅蓝背景，柔和侧光';
  const library = found => panelBox(68, 28, 504, 304) + control(320, 90, 420, found ? '相机' : '按标题查询') + (found ? card('front', 206, 219, 154) + centered(460, 166, '产品摄影 · 相机') + control(460, 230, 200, '使用此提示词', true) : card('mint', 206, 219, 154) + card('side', 421, 219, 154));
  const chat = filled => panelBox(309, 33, 306, 290) + text(338, 83, 'Agent', 22) + box(332, 141, 260, 86, 'var(--paper)', 8) + (filled ? text(346, 178, '新建一个文本节点，') + text(346, 207, '内容是「相机脚本」') : text(346, 191, '描述要做的事…', 18, muted)) + submit('发送 ↑');
  const optics = blur => `<g style="filter:blur(${blur}px)">${landscape}</g>` + product('front', 230, 88, 180);
  const lensPanel = blur => `<g transform="translate(-132 0)">${optics(blur)}</g>` + panelBox(356, 64, 222, 230) + centered(467, 105, '镜头风格 · 开启') + control(467, 160, 172, blur ? '光圈  f/1.8' : '光圈  f/8', !!blur) + control(467, 225, 172, '焦距  50 mm');
  const scenes = {
    camera: () => [optics(0) + bottom('镜头风格'), lensPanel(0), lensPanel(7), group('focus', optics(8)) + control(320, 318, 250, '细节特写 · 100 mm', true)],
    director: () => [panelBox(162, 64, 316, 236) + centered(320, 142, '3D 导演台', ink, 26) + control(320, 240, 182, '打开导演台', true), stage(112, 88, 1.3) + control(480, 48, 200, '当前视角截图', true), stage(34, 90, 1) + centered(480, 66, '相机截图') + stage(384, 102, .6) + submit('发送到画布'), control(134, 180, 164, '导演台') + wire(216, 180, 308, 180) + stage(308, 99, .9) + centered(452, 290, '截图 · 图片节点', muted)],
    panorama: () => [bottom('上传素材'), centered(320, 54, '全景照片 · 4096 × 2048') + landscape, landscape + panelBox(122, 183, 396, 139) + centered(320, 216, '检测到 2:1 图片') + control(320, 266, 224, '作为全景图导入', true), group('horizon', landscape) + control(320, 309, 206, '拖动环视 · 360°', true)],
    video: () => [bottom('视频'), composer('视频', '描述要生成的视频内容', '选择模型'), composer('视频', '镜头缓慢推向橙色复古相机', '视频模型'), stage(112, 55, 1.3) + box(132, 257, 376, 6, panel, 3) + box(132, 257, 164, 6, blue, 3) + centered(320, 318, '视频预览')],
    saveAsset: () => [original(), selectedTool('存素材'), card('front', 320, 148, 164) + centered(320, 40, '已加入我的素材', blue) + bottom('我的素材'), centered(320, 58, '我的素材') + card('front', 142, 184, 154, true) + card('side', 320, 184, 154) + card('mint', 498, 184, 154)],
    prompts: () => [composer('图片节点', '描述要生成的图片内容', '提示词库'), library(false), library(true), composer('图片节点', prompt, '提示词库')],
    agent: () => [card('front', 164, 175, 170) + control(531, 45, 144, 'Agent', true), chat(false), chat(true), chat(true) + text(50, 92, '文本', 18, muted) + panelBox(44, 112, 224, 126) + text(66, 164, '相机脚本', 23)],
    select: () => [pair(0) + control(320, 308, 150, '移动'), pair(0) + control(320, 308, 150, '选择', true), pair(2), pair(2, 81)],
    group: () => [pair(0), pair(1) + control(390, 307, 124, 'Shift', true), pair(2) + control(320, 307, 206, shortcut('G'), true), text(73, 44, '组 · 2 个节点', 19, blue) + box(72, 58, 426, 216, 'none', 14, blue) + pair(0)],
    copy: () => [card('front', 180, 165, 156), clipboard(false), clipboard(true), card('front', 180, 165, 156) + card('front', 440, 165, 156, true) + centered(440, 289, '副本', blue)],
    connect: () => [card('front', 158, 165, 158) + panelBox(403, 86, 158, 158) + centered(482, 165, '图片节点', muted), nodePair(false), nodePair(true), nodePair(true) + panelBox(360, 264, 244, 66) + text(378, 304, '参考内容', 18, muted) + card('front', 538, 297, 46)],
    references: () => [card('front', 233, 100, 128) + card('side', 407, 100, 128) + refBar(false), refPicker(false), refPicker(true), card('front', 233, 100, 128, true) + card('side', 407, 100, 128, true) + refBar(true)],
    reversePrompt: () => [original(), selectedTool('反推提示词'), card('front', 126, 100, 126) + control(126, 255, 178, '反推提示词') + wire(189, 100, 350, 156) + wire(215, 255, 350, 185) + panelBox(350, 86, 246, 224) + centered(474, 130, '反推提示词配置') + centered(474, 182, '文本模型', muted) + submit('生成 ↑'), card('front', 132, 180, 162) + panelBox(244, 97, 358, 166) + text(270, 140, '文本结果', 18, blue) + text(270, 186, '橙色复古相机，浅蓝背景，') + text(270, 221, '正面构图，柔和棚拍光线。')],
    batch: () => [batch(1), panelBox(78, 100, 484, 128) + text(105, 170, '生成张数') + [1, 2, 3, 4].map(value => control(230+64*value, 163, 48, value, value===1)).join(''), batch(3), card('front', 228, 179, 194) + card('side', 320, 179, 194) + card('mint', 412, 179, 194, true) + centered(320, 311, '图片组 · 3 张')],
    maskEdit: () => [selectedTool('局部编辑'), mask(false), mask(true), compare('局部编辑结果', card('front', 460, 190, 218) + '<svg x="351" y="81" width="218" height="81" overflow="hidden">' + product('mint', 0, 0, 218) + '</svg>')],
    crop: () => [selectedTool('裁剪'), crop(190), crop(123), compare('裁剪特写', detail(351, 81, 218, 70, 70, 123) + frame(351, 81, 218))],
    split: () => [selectedTool('切图'), split(false), split(true), compare('4 个子节点', [0, 1, 2, 3].map(index => {
      const col = index%2, row = Math.floor(index/2);
      return detail(345+120*col, 76+120*row, 108, 130*col, 130*row, 130);
    }).join(''))],
    superResolve: () => [card('front', 320, 200, 218), selectedTool('超分'), compare('AI 超分', card('front', 460, 190, 218)), compare('镜头细节 · 放大查看', detail(351, 81, 218, 88, 88, 94) + frame(351, 81, 218))],
  };
  const frames = scenes[kind]?.();
  const content = frames ? frames.map((scene, index) => group(`scene${index}`, scene)).join('') + group('gesture', '<path/>') : {link, layers, angle}[kind]();
  host.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="100%" height="100%" style="display:block;font-family:inherit;letter-spacing:0" aria-hidden="true">
    <defs>
      <pattern id="${prefix}-dots" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r="1.15" fill="var(--grid)"/></pattern>
      <linearGradient id="${prefix}-ice" x2=".25" y2="1"><stop stop-color="#edf8ff"/><stop offset="1" stop-color="#cde5f5"/></linearGradient>
      <filter id="${prefix}-shadow" x="-30%" y="-50%" width="160%" height="220%"><feDropShadow dx="0" dy="5" stdDeviation="7" flood-color="#20304a" flood-opacity=".14"/></filter>
    </defs>
    ${box(0, 0, 640, 360, 'var(--paper)', 0)}${box(0, 0, 640, 360, paint('dots'), 0)}
    ${content}
    ${group('pulse', `<circle r="25" stroke="${blue}" stroke-width="3" fill="${blue}" fill-opacity=".18"/>`)}
    ${group('cursor', raised(`<path d="M0 0L6 33 13 24 21 37 28 33 20 20 32 19Z" fill="${blue}" stroke="white" stroke-width="2.5" stroke-linejoin="round"/>`))}
  </svg>`;

  const parts = Object.fromEntries(Array.from(host.querySelectorAll('[data-part]'), part => [part.dataset.part, part]));
  const show = (name, opacity, left = 0, top = 0, scale = 1) => {
    parts[name].setAttribute('opacity', opacity);
    parts[name].setAttribute('transform', `translate(${left} ${top}) scale(${scale})`);
  };
  const draw = (progress, practice = false) => {
    const ease = (start, end) => {
      const ratio = Math.max(0, Math.min(1, (progress-start)/(end-start)));
      return ratio*ratio*(3-2*ratio);
    };
    const pointer = (stops, clicks) => {
      let [, left, top] = stops[0];
      for (const [index, [time, nextLeft, nextTop]] of stops.entries()) {
        if (!index) continue;
        const amount = ease(stops[index-1][0], time);
        left += amount*(nextLeft-left);
        top += amount*(nextTop-top);
      }
      const hit = clicks.find(time => progress >= time && progress < time+.07);
      const ripple = hit ? ease(hit, hit+.07) : 1;
      show('pulse', practice ? 0 : 1-ripple, left, top, .4+ripple);
      show('cursor', practice ? 0 : 1-ease(.89,.96), left, top, 1-.18*(1-ripple));
    };
    const finish = ease(.82,.93);
    if (frames) {
      if (kind === 'camera') {
        const zoom = 1 + 1.4 * ease(.78, 1);
        show('focus', 1, 320 * (1 - zoom), 172 * (1 - zoom), zoom);
      }
      if (kind === 'panorama') show('horizon', 1, -605 - 340 * ease(.68, .92), -330 - 145 * ease(.87, 1), 3.4);
      const stops = [[0, 418, 264]], clicks = [];
      let previous = 1;
      show('gesture', 0);
      targets.forEach(([left, top, , , endLeft, endTop], index) => {
        const base = index * (kind === 'panorama' || kind === 'camera' ? .24 : .32), hit = base + .13, release = base + .24;
        const amount = ease(release, release+.065);
        show(`scene${index}`, previous-amount, 0, 4*(1-previous));
        previous = amount;
        stops.push([hit, left, top], [release, endLeft ?? left, endTop ?? top]);
        clicks.push(endLeft == null ? release-.035 : hit);
        if (endLeft == null || progress <= hit || progress >= release) return;
        const drag = ease(hit, release), right = left + (endLeft-left)*drag, bottom = top + (endTop-top)*drag;
        if (kind === 'select' && index === 2) {
          show('scene2', 1, right-left);
        } else {
          const path = kind === 'crop' ? `M111 115H${right}V${bottom}H111Z` : kind === 'select' ? `M${left} ${top}H${right}V${bottom}H${left}Z` : `M${left} ${top}L${right} ${bottom}`;
          parts.gesture.firstChild.setAttribute('d', path);
          parts.gesture.setAttribute('style', kind === 'maskEdit' ? 'stroke:#ec4899;stroke-width:26;stroke-linecap:round;stroke-opacity:.68' : `stroke:${blue};stroke-width:3;fill:${blue};fill-opacity:.12`);
          show('gesture', 1);
        }
      });
      show('scene3', previous, 0, 7*(1-previous));
      pointer(stops, clicks);
    } else if (kind === 'link') {
      const pan = 96*(1-ease(.01,.13)), drag = ease(.145,.30), node = ease(.49,.56);
      const target = 274+80*drag+12*node, base = 190-64*drag*(1-node);
      show('original', 1, pan);
      show('selected', 1-node);
      show('wire', drag*2 > 1 ? 1 : drag*2);
      parts.wire.firstChild.setAttribute('d', `M274 190C${274+45*drag} 190 ${target-45*drag} ${base} ${target} ${base}`);
      show('menu', ease(.30,.36)*(1-node), 0, 9*(1-ease(.30,.36)));
      show('choice', .11*ease(.38,.42));
      show('node', node);
      parts.prompt.firstChild.textContent = '机身改为薄荷绿'.slice(0, Math.round(7*ease(.56,.69)));
      show('generate', 1-.55*ease(.735,.78));
      show('result', finish);
      pointer([[0,413,244],[.13,274,190],[.145,274,190],[.30,354,126],[.34,354,126],[.43,516,206],[.51,516,206],[.60,444,184],[.72,539,264],[.78,539,264],[.91,592,278]], [.13,.30,.47,.735]);
    } else if (kind === 'layers') {
      const move = ease(.17,.32), open = ease(.54,.67), spread = ease(.32,.43)-ease(.47,.55);
      const hidden = ease(.80,.86);
      show('tool', 1-ease(.145,.19));
      show('poster', 1-open, 195-145*move-298*open, 85-13*move, 1-.12*move);
      show('copy', ease(.22,.32), 50+300*move-270*open, 72-12*open, .88+.08*open);
      show('back', 1, -28*spread, 22*spread);
      show('type', 1-hidden, 28*spread, -24*spread);
      show('badge', 1-spread);
      show('focus', open);
      show('panel', open, 50*(1-open));
      show('hover', .09*ease(.71,.77));
      show('hide', 1-hidden);
      show('row0', 1-.6*hidden);
      pointer([[0,425,183],[.13,362,48],[.19,362,48],[.36,310,170],[.51,479,191],[.55,479,191],[.66,321,210],[.77,540,145],[.83,540,145],[.92,586,199]], [.14,.53,.80]);
    } else {
      const dialog = ease(.15,.25), turn = ease(.39,.60), shift = turn*93;
      show('start', 1-dialog);
      show('dialog', dialog*(1-finish), 0, 12*(1-dialog));
      parts.preview.setAttribute('transform', `translate(170 188) skewY(${-7*turn}) scale(${1-.19*turn} 1) translate(-170 -188)`);
      parts.value.firstChild.textContent = `${Math.round(45*turn)}°`;
      parts.track.firstChild.setAttribute('width', 124+shift);
      show('thumb', 1, shift);
      show('generate', 1-.55*ease(.75,.80));
      show('pair', finish);
      show('source', 1, 50, 80);
      pointer([[0,425,183],[.13,362,48],[.19,362,48],[.37,434,160],[.39,434,160],[.60,527,160],[.65,527,160],[.74,534,274],[.80,534,274],[.92,589,289]], [.14,.38,.75]);
    }
  };
  draw(0);
  return draw;
}
