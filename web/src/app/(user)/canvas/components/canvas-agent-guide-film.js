export function createAgentFilm(host, kind) {
  const prefix = `agent-film-${kind}`;
  const blue = 'var(--blue)', ink = 'var(--ink)', muted = 'var(--muted)', panel = 'var(--panel)', paper = 'var(--paper)', fill = 'var(--fill)', line = 'var(--line)';
  const box = (left, top, width, height, bg = panel, radius = 10, edge = 'none') =>
    `<rect x="${left}" y="${top}" width="${width}" height="${height}" rx="${radius}" fill="${bg}" stroke="${edge}"/>`;
  const text = (left, base, value, size = 12, color = ink, weight = 500) =>
    `<text x="${left}" y="${base}" font-size="${size}" fill="${color}" font-weight="${weight}">${value}</text>`;
  const centered = (left, base, value, color = ink, size = 11, weight = 550) =>
    `<g text-anchor="middle">${text(left, base, value, size, color, weight)}</g>`;
  const icon = (left, top, path, color = ink, width = 1.5) =>
    `<path transform="translate(${left} ${top})" d="${path}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`;
  const group = (name, content) => `<g data-part="${name}">${content}</g>`;
  const raised = content => `<g filter="url(#${prefix}-shadow)">${content}</g>`;
  const frame = (left, top, width, height = width) => `<g stroke-width="2.5">${box(left - 4, top - 4, width + 8, height + 8, 'none', 12, blue)}</g>`;
  const product = (variant, left, top, size) => `<image href="/guide-${variant}.webp" x="${left}" y="${top}" width="${size}" height="${size}"/>`;
  const photo = (variant, left, top, size, bg) => box(left, top, size, size, bg || `url(#${prefix}-ice)`, 8) + product(variant, left, top, size);
  const node = (variant, left, top, size, label, selected = false, bg) =>
    (label ? text(left, top - 9, label, 10.5, muted) : '') + photo(variant, left, top, size, bg) + (selected ? frame(left, top, size) : '');
  const port = (left, top) => `<circle cx="${left}" cy="${top}" r="5.5" fill="${blue}" stroke="white" stroke-width="2"/>`;
  const wire = (x1, y1, x2, y2) => {
    const bend = Math.min(45, Math.abs(x2 - x1) / 2);
    return `<path d="M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}" stroke="${blue}" fill="none" stroke-width="2.5"/>` + port(x1, y1) + port(x2, y2);
  };
  const pill = (left, top, label, active = false) =>
    box(left, top, 84, 25, active ? blue : fill, 12, active ? 'none' : line) + centered(left + 42, top + 17, label, active ? panel : ink, 10);

  const bot = 'M3 6h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM8 2v4M5 11h.5M11 11h.5';
  const menu = 'M2 4h12M2 8h12M2 12h12';
  const wrench = 'M11 2a4 4 0 0 0-4.6 5.3L2 11.7 4.3 14l4.4-4.4A4 4 0 0 0 14 5l-2 2-2-2 2-2a4 4 0 0 0-1-1Z';
  const image = 'M2 3h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM1 10l4-4 3 3 2-2 4 4M10 6h.5';
  const send = 'M8 12V3M4 7l4-4 4 4';
  const history = 'M2 4v4h4M2 8a6 6 0 1 1 2 4.5M8 5v3l2 2';
  const closePanel = 'M13 3H3v10M9 6l3 3-3 3';
  const spark = 'M8 2Q9 7 14 8Q9 9 8 14Q7 9 2 8Q7 7 8 2Z';
  const check = 'M3 8l3 3 7-7';

  const aside = (content, promptLines = [], opts = {}) => group('aside',
    box(424, 0, 216, 360, panel, 0) +
    `<path d="M424 0V360M424 38H640" stroke="${line}"/>` +
    icon(438, 12, bot, ink) + text(458, 25, opts.title || 'AI设计师', 12.5, ink, 600) +
    icon(602, 12, history, muted) + icon(622, 12, closePanel, muted) +
    group('chat', content) +
    group('composer', box(434, 290, 196, 62, panel, 10, line) +
      (promptLines.length
        ? promptLines.map((value, index) => text(444, 309 + index * 14, value, 10, ink)).join('')
        : text(444, 309, '@ 引用图片，直接说想画什么', 9.5, muted)) +
      (opts.chips ? group('chips', opts.chips) : '') +
      icon(445, 332, menu, muted) + icon(463, 332, wrench, muted) +
      icon(481, 332, image, muted) +
      `<circle cx="611" cy="338" r="12" fill="${opts.activeSend ? blue : ink}"/>` +
      icon(605, 332, send, opts.activeSend ? 'white' : panel))
  );
  const bubble = (role, lines, top, width = 182) => {
    const left = role === 'user' ? 440 + (182 - width) : 436;
    const height = 14 + lines.length * 15;
    return group(`bubble-${top}`,
      box(left, top, width, height, role === 'user' ? fill : paper, 8, role === 'user' ? 'none' : line) +
      lines.map((value, index) => text(left + 9, top + 19 + index * 15, value, 9.8, ink)).join(''));
  };
  const miniChip = (left, top, label, active = false) =>
    group(`chip-${label}`, box(left, top, 68, 18, active ? blue : fill, 9) + centered(left + 34, top + 13, label, active ? panel : ink, 8.5));
  const followBar = box(434, 244, 196, 36, fill, 8, line) +
    group('followActive', box(440, 250, 84, 24, blue, 6) + centered(482, 266, '继续改图', panel, 9.5)) +
    box(530, 250, 94, 24, panel, 6, line) + centered(577, 266, '成品验收', ink, 9.5);
  const poster = (left, top, size, title) =>
    box(left, top, size, size, `url(#${prefix}-ice)`, 8) + product('front', left, top, size) +
    `<text x="${left + size / 2}" y="${top + 34}" text-anchor="middle" font-size="${Math.round(size * 0.11)}" font-weight="900" fill="#193543">${title}</text>`;

  const start = () => {
    const collapsed = box(604, 0, 36, 360, panel, 0) + `<path d="M604 0V360" stroke="${line}"/>` +
      box(611, 14, 22, 22, blue, 6, 'none') + icon(615, 17, bot, 'white') +
      icon(613, 334, closePanel, muted);
    const hint = raised(box(456, 10, 138, 28, ink, 7) + centered(525, 28, '点右上打开 AI 设计师', panel, 10));
    const s0 = node('front', 120, 100, 180, '相机图') + group('collapsed', collapsed + hint);

    const empty = text(438, 86, '从一个想法开始', 14, ink, 600) +
      text(438, 108, '你放在画布上的图我都能看见', 9.5, muted) +
      text(438, 123, '想做什么图、想改哪里，直接说', 9.5, muted) +
      pill(438, 146, '改字') + pill(530, 146, '去字去线') +
      group('activePill', pill(438, 179, '换底色', true)) + pill(530, 179, '借配色') +
      box(438, 218, 188, 56, fill, 8, line) +
      text(448, 241, '点一张画布上的图，', 10, muted) + text(448, 257, '告诉我怎么改', 10, muted);
    const s1 = node('front', 90, 100, 180, '相机图', true) + aside(empty, []);

    const s2 = node('front', 110, 100, 180, '图片生成', true) + aside(
      bubble('user', ['棚拍橙色复古相机，浅蓝背景，', '柔和侧光，正面构图'], 50, 182) +
      bubble('assistant', ['已按描述生成图片，可继续调整'], 118, 182),
      []
    );
    const s3 = node('front', 110, 100, 180, '新版本', true, '#efe6d6') + aside(
      bubble('user', ['主体别动，背景换成浅米色'], 50, 182) +
      bubble('assistant', ['已沿用主体与光线，仅换底色'], 104, 182) + followBar,
      ['@图片1 再暖一点，留白多一些']
    );
    return [s0, s1, s2, s3];
  };

  const talk = () => {
    const s0 = node('front', 22, 100, 126, '图片1', true) + node('side', 178, 100, 126, '图片2') + aside(
      bubble('user', ['@图片1 把这张的背景', '换成干净的浅米色'], 50, 182),
      ['@图片1 背景换浅米色'],
      { chips: miniChip(438, 266, '@图片1', true) }
    );

    const s1 = node('front', 22, 100, 126, '图片1', true) + node('side', 178, 100, 126, '图片2') + aside(
      bubble('user', ['@图片1 换底色，标题改成', '「新品上市」'], 46, 182) +
      bubble('assistant', ['确认一下：型号和镜头细节', '都保留，只改背景与标题？'], 105, 182) +
      bubble('user', ['对，产品本身别动'], 174, 182),
      ['保留型号和文字，只换背景与标题']
    );

    const s2 = text(70, 56, '终版 · 仅改背景与标题', 10.5, blue) + poster(70, 72, 230, '新品上市') + frame(70, 72, 230) + aside(
      bubble('user', ['再暖一点，留白多一些'], 50, 182) +
      bubble('assistant', ['已调整色温与留白，', '型号与文字不变'], 104, 182),
      ['@图片1 再暖一点，留白多一些'],
      { chips: miniChip(438, 266, '沿用上次要求', true) }
    );
    return [s0, s1, s2];
  };

  const prompt = () => {
    const s0 = text(70, 56, '原图 · 描述太笼统', 10.5, muted) + poster(70, 72, 230, 'FOCUS') + aside(
      bubble('user', ['这张海报再高级一点'], 46, 182) +
      bubble('assistant', ['优化后提示词：', '浅米色底，柔和侧光，留白 30%', '保留型号与 FOCUS 字样'], 96, 182),
      ['浅米色底、柔和侧光，保留型号与字样']
    );

    const s1 = node('front', 20, 100, 118, '底图', true) + node('mint', 160, 100, 118, '配色参考', true) +
      wire(278, 159, 300, 159) + node('mint', 302, 100, 118, '新图', true, '#efe6d6') + aside(
        bubble('user', ['拿第一张当底，只借', '第二张的配色'], 50, 182) +
        bubble('assistant', ['已提取配色规则写入提示词，', '构图和文字沿用底图'], 118, 182),
        ['只迁移配色，构图和字别变'],
        { chips: miniChip(438, 266, '@图片1', true) + miniChip(512, 266, '@图片2', true) }
      );

    const s2 = node('front', 30, 105, 140, '上一版', false, '#efe6d6') + wire(170, 175, 250, 175) +
      node('front', 252, 105, 140, '返工版', true, '#f3e2c8') + aside(
        bubble('user', ['背景再暖一点，其他不变'], 50, 182) +
        bubble('assistant', ['只改背景色温，型号、文字、', '构图与光线保持不变'], 104, 182),
        ['@上一版 背景再暖一点，其他不变'],
        { chips: miniChip(438, 266, '沿用有效条件', true) }
      );
    return [s0, s1, s2];
  };

  const plan = () => {
    const options = ['A｜简约棚拍 · 浅蓝背景', 'B｜浅米暖调 · 强调材质', 'C｜场景叙事 · 柔和光影'].map((label, index) =>
      box(436, 168 + index * 32, 188, 26, index === 1 ? blue : fill, 7) +
      text(446, 185 + index * 32, label, 9.5, index === 1 ? panel : ink)).join('');
    const s0 = node('front', 32, 100, 112, '', true) + node('side', 152, 100, 112, '', true) +
      node('mint', 272, 100, 112, '', true) + aside(
        text(438, 72, '已选 3 张图片', 13, ink, 600) +
        group('planButton', box(438, 88, 188, 30, blue, 8) + centered(532, 107, '规划设计方案', panel, 11, 600)) +
        text(438, 146, '先给方案，不直接生成', 9.5, muted) + options,
        []
      );

    const s1 = centered(214, 58, '按方案 B · 图片组 3 张', blue, 11, 600) +
      node('front', 30, 100, 115, '候选 1', true, '#efe6d6') +
      node('side', 160, 100, 115, '候选 2', true, '#efe6d6') +
      node('mint', 290, 100, 115, '候选 3', true, '#efe6d6') + aside(
        bubble('user', ['选 B，生成 3 个候选'], 50, 182) +
        bubble('assistant', ['已按方案 B 生成 3 张候选，', '产品结构与文字一致'], 104, 182),
        ['按方案 B 出 3 张，保持同一产品结构']
      );

    const skillRows = ['电商主图出图流程', '产品换底色', '海报改字规范'].map((label, index) =>
      group(`skill-${index}`, box(372, 132 + index * 36, 248, 30, index === 0 ? blue : paper, 7, index === 0 ? 'none' : line) +
        icon(384, 140 + index * 36, spark, index === 0 ? panel : blue) +
        text(406, 151 + index * 36, label, 10.5, index === 0 ? panel : ink))).join('');
    const skillPop = raised(box(360, 50, 272, 200, panel, 12, line) +
      text(376, 74, 'Skill', 13, ink, 600) +
      box(486, 60, 68, 22, fill, 6) + centered(520, 75, 'AI 生成', ink, 8.5) +
      box(560, 60, 56, 22, fill, 6) + centered(588, 75, '导入', ink, 8.5) +
      text(382, 103, '通用', 9.5, muted) +
      box(432, 88, 54, 22, fill, 6) + centered(459, 103, '我的', ink, 9.5) +
      box(496, 90, 126, 20, paper, 6, line) + text(504, 104, '搜索 Skill', 9.5, muted) +
      skillRows);
    const s2 = node('mint', 90, 110, 170, '成品 · 提炼为 Skill', true, '#efe6d6') + aside(
      bubble('assistant', ['已按操作记录生成', '「电商主图出图流程」Skill'], 50, 182) +
      box(436, 120, 188, 28, fill, 7, line) + icon(448, 128, check, blue) + text(466, 138, '提炼为 Skill', 10, ink),
      ['/ 电商主图出图流程 再做一款新品'],
      { chips: miniChip(438, 266, 'Skill: 电商主图', true) }
    ) + skillPop;
    return [s0, s1, s2];
  };

  const paths = {
    start: [
      { stops: [[0, 250, 260], [.45, 622, 25], [.85, 622, 25]], clicks: [.55] },
      { stops: [[0, 622, 25], [.45, 480, 191], [.85, 480, 191]], clicks: [.55] },
      { stops: [[0, 480, 191], [.45, 611, 338], [.85, 611, 338]], clicks: [.55] },
      { stops: [[0, 611, 338], [.45, 482, 262], [.85, 482, 262]], clicks: [.55] },
    ],
    talk: [
      { stops: [[0, 380, 300], [.45, 85, 163], [.85, 85, 163]], clicks: [.55] },
      { stops: [[0, 85, 163], [.45, 611, 338], [.85, 611, 338]], clicks: [.55] },
      { stops: [[0, 611, 338], [.45, 185, 187], [.85, 185, 187]], clicks: [.55] },
    ],
    prompt: [
      { stops: [[0, 500, 320], [.45, 527, 145], [.85, 527, 145]], clicks: [.55] },
      { stops: [[0, 527, 145], [.45, 611, 338], [.85, 611, 338]], clicks: [.55] },
      { stops: [[0, 611, 338], [.45, 322, 175], [.85, 322, 175]], clicks: [.55] },
    ],
    plan: [
      { stops: [[0, 380, 300], [.45, 532, 103], [.85, 532, 103]], clicks: [.55] },
      { stops: [[0, 532, 103], [.45, 217, 157], [.85, 217, 157]], clicks: [.55] },
      { stops: [[0, 217, 157], [.45, 496, 147], [.85, 496, 147]], clicks: [.55] },
    ],
  };
  const scenes = { start, talk, prompt, plan }[kind]();
  const chapters = paths[kind];
  const segment = 1 / scenes.length;
  const fade = 0.045;

  host.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="100%" height="100%" style="display:block;font-family:inherit;letter-spacing:0" aria-hidden="true">
    <defs>
      <pattern id="${prefix}-dots" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r="1.15" fill="var(--grid)"/></pattern>
      <linearGradient id="${prefix}-ice" x2=".25" y2="1"><stop stop-color="#edf8ff"/><stop offset="1" stop-color="#cde5f5"/></linearGradient>
      <filter id="${prefix}-shadow" x="-30%" y="-50%" width="160%" height="220%"><feDropShadow dx="0" dy="5" stdDeviation="7" flood-color="#20304a" flood-opacity=".16"/></filter>
    </defs>
    ${box(0, 0, 640, 360, paper, 0)}${box(0, 0, 424, 360, `url(#${prefix}-dots)`, 0)}
    ${scenes.map((scene, index) => group(`scene${index}`, scene)).join('')}
    ${group('pulse', `<circle r="22" stroke="${blue}" stroke-width="3" fill="${blue}" fill-opacity=".18"/>`)}
    ${group('cursor', raised(`<path d="M0 0L6 30 12 22 19 34 25 30 18 18 29 17Z" fill="${blue}" stroke="white" stroke-width="2.5" stroke-linejoin="round"/>`))}
  </svg>`;

  const parts = Object.fromEntries(Array.from(host.querySelectorAll('[data-part]'), part => [part.dataset.part, part]));
  const show = (name, opacity, left = 0, top = 0, scale = 1) => {
    parts[name].setAttribute('opacity', opacity);
    parts[name].setAttribute('transform', `translate(${left} ${top}) scale(${scale})`);
  };
  const stops = [], clicks = [];
  chapters.forEach((chapter, index) => {
    chapter.stops.forEach(([time, x, y], stopIndex) => {
      if (index || stopIndex) stops.push([index * segment + time * segment, x, y]);
    });
    chapter.clicks.forEach(time => clicks.push(index * segment + time * segment));
  });

  function draw(progress) {
    const ease = (start, end) => {
      const ratio = Math.max(0, Math.min(1, (progress - start) / (end - start)));
      return ratio * ratio * (3 - 2 * ratio);
    };
    scenes.forEach((_, index) => {
      const enter = index === 0 ? 1 : ease(index * segment - fade, index * segment);
      const leave = index === scenes.length - 1 ? 1 : 1 - ease((index + 1) * segment - fade, (index + 1) * segment);
      show(`scene${index}`, Math.min(enter, leave), 0, 6 * (1 - enter));
    });
    let [left, top] = stops[0].slice(1);
    for (let index = 1; index < stops.length; index++) {
      const [time, nextLeft, nextTop] = stops[index];
      const amount = ease(stops[index - 1][0], time);
      left += amount * (nextLeft - left);
      top += amount * (nextTop - top);
    }
    const hit = clicks.find(time => progress >= time && progress < time + .045);
    const ripple = hit ? ease(hit, hit + .045) : 1;
    show('pulse', hit ? 1 - ripple : 0, left, top, .4 + ripple);
    show('cursor', 1, left, top, 1 - .18 * (1 - ripple));
  }
  draw(0);
  return draw;
}
