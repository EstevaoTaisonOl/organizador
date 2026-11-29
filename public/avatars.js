// Os bichos: gosmas em SVG. O contorno ondula como geleia, a base escorre numa
// pocinha e cada formato tem seu jeito de olhos.

(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const EYE_COLOR = '#f4f5f7';

  // Olhos: [centro x, centro y, largura, altura, rotacao, tipo]
  // 'oval' e usado nos olhos redondos; o resto e uma capsula.
  const SHAPES = {
    circle: {
      path: 'M50 3a47 47 0 1 1 0 94a47 47 0 1 1 0-94z',
      eyes: [[56, 35, 13, 25, -28], [79, 28, 8, 24, -24, 'oval']],
    },
    blob: {
      path: 'M50 6C79 6 97 25 97 51C97 76 77 94 50 94C22 94 3 76 3 50C3 24 22 6 50 6z',
      eyes: [[27, 33, 8, 28, 32, 'oval'], [51, 35, 11, 26, -20]],
    },
    cloud: {
      path: 'M30 23C35 6 59 6 66 22C82 19 94 32 90 47C102 56 99 77 82 80C76 92 60 93 52 85C42 95 24 91 21 79C6 79-1 64 6 53C3 40 13 31 24 34C25 29 27 26 30 23z',
      eyes: [[36, 57, 12, 29, 10], [57, 61, 12, 29, 10]],
    },
    squircle: {
      path: 'M31 5C45 3 73 10 85 17C94 23 97 33 96 48L93 73C91 90 79 98 62 95L26 87C9 83 3 72 4 55L8 29C10 14 19 7 31 5z',
      eyes: [[42, 51, 13, 31, 7], [66, 58, 13, 31, 7]],
    },
    square: {
      path: 'M42 10Q57-1 69 13L92 43Q102 58 88 69L58 90Q43 101 31 87L8 57Q-2 42 12 31z',
      eyes: [[33, 70, 10, 19, -35], [49, 59, 10, 19, -35]],
    },
    triangle: {
      path: 'M50 5C59 5 64 13 73 28L92 61C101 76 99 87 87 91C69 98 31 98 13 91C1 87-1 76 8 61L27 28C36 13 41 5 50 5z',
      eyes: [[48, 40, 11, 19, -9], [68, 42, 10, 19, -14]],
    },
    cylinder: {
      path: 'M15 19C26 3 74 3 85 19V81C74 97 26 97 15 81z',
      tilt: 19,
      eyes: [[38, 49, 18, 23, 8, 'oval'], [62, 51, 22, 22, 0, 'oval']],
    },
    drop: {
      path: 'M15 5L61 16C82 23 96 40 96 57C96 79 76 97 52 97C27 97 7 79 7 55C7 46 9 39 11 31L7 14C6 7 9 4 15 5z',
      eyes: [[28, 61, 21, 27, -12, 'oval'], [49, 47, 13, 13, 0, 'oval']],
    },
  };

  function node(tag, attributes) {
    const element = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  }

  // Mistura duas cores #rrggbb: amount 0 devolve a primeira, 1 a segunda.
  function mix(color, other, amount) {
    const parse = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const [a, b] = [parse(color), parse(other)];
    return `#${a.map((v, i) => Math.round(v + (b[i] - v) * amount).toString(16).padStart(2, '0')).join('')}`;
  }

  let serial = 0; // ids unicos para os degrades de cada avatar

  function gradient(tag, id, attributes, stops) {
    const element = node(tag, { id, ...attributes });
    for (const [offset, color, opacity = 1] of stops) {
      element.append(node('stop', { offset, 'stop-color': color, 'stop-opacity': opacity }));
    }
    return element;
  }

  function group(name, ...children) {
    const element = node('g', { class: name });
    element.append(...children);
    return element;
  }

  // ---------- Contorno gosmento ----------

  const POINTS = 36;
  const FRAMES = 8;
  const outlines = new Map(); // formato -> quadros da ondulacao

  // Pega pontos igualmente espacados do formato original.
  function sample(shape) {
    const path = node('path', { d: shape.path });
    const total = path.getTotalLength();
    const angle = ((shape.tilt || 0) * Math.PI) / 180;
    return Array.from({ length: POINTS }, (_, i) => {
      const { x, y } = path.getPointAtLength((total * i) / POINTS);
      const [dx, dy] = [x - 50, y - 50];
      return [50 + dx * Math.cos(angle) - dy * Math.sin(angle), 50 + dx * Math.sin(angle) + dy * Math.cos(angle)];
    });
  }

  // Curva suave e fechada passando pelos pontos (Catmull-Rom).
  function smooth(points) {
    const at = (i) => points[(i + points.length) % points.length];
    const n = (v) => v.toFixed(2);
    let d = `M${n(points[0][0])} ${n(points[0][1])}`;
    for (let i = 0; i < points.length; i += 1) {
      const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      d += `C${n(p1[0] + (p2[0] - p0[0]) / 6)} ${n(p1[1] + (p2[1] - p0[1]) / 6)} ${n(p2[0] - (p3[0] - p1[0]) / 6)} ${n(p2[1] - (p3[1] - p1[1]) / 6)} ${n(p2[0])} ${n(p2[1])}`;
    }
    return `${d}Z`;
  }

  // A massa pesa para baixo (a base alarga e achata) e ondas correm pela borda.
  function framesOf(name, shape) {
    if (!outlines.has(name)) {
      const base = sample(shape);
      const bottom = Math.max(...base.map((p) => p[1]));
      outlines.set(
        name,
        Array.from({ length: FRAMES }, (_, frame) => {
          const phase = (frame / FRAMES) * Math.PI * 2;
          return smooth(
            base.map(([x, y]) => {
              const theta = Math.atan2(y - 52, x - 50);
              const wave = 1.7 * Math.sin(3 * theta + phase) + 1.1 * Math.sin(5 * theta - phase * 2 + 1);
              const low = Math.max(0, (y - (bottom - 34)) / 34);
              const spread = 1 + 0.17 * low * low;
              const sag = 97 - bottom;
              return [
                50 + (x - 50) * spread + Math.cos(theta) * wave,
                Math.min(97.5, y + sag * low + Math.sin(theta) * wave * (1 - low)),
              ];
            }),
          );
        }),
      );
    }
    return outlines.get(name);
  }

  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  function createAvatar(agent, size = 'medium') {
    const name = SHAPES[agent?.shape] ? agent.shape : 'circle';
    const shape = SHAPES[name];
    const color = /^#[0-9a-f]{6}$/i.test(agent?.color) ? agent.color : '#935cfc';
    // O preto precisa de mais luz para aparecer o volume.
    const dim = parseInt(color.slice(1, 3), 16) + parseInt(color.slice(3, 5), 16) + parseInt(color.slice(5, 7), 16) < 120;
    serial += 1;
    const id = (part) => `av${serial}-${part}`;
    const url = (part) => `url(#${id(part)})`;
    const light = mix(color, '#ffffff', dim ? 0.34 : 0.42);
    // Cada personagem se mexe num momento diferente, e redesenhar nao reinicia.
    const seed = [...`${name}${color}`].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 97;
    const elapsed = performance.now() / 1000 + seed * 0.37;

    const svg = node('svg', { viewBox: '-9 -8 118 118', class: `avatar ${size}`, 'aria-hidden': 'true' });
    const frames = framesOf(name, shape);
    const loop = [...frames, frames[0]].join(';');
    const outline = (attributes) => {
      const path = node('path', { d: frames[seed % FRAMES], ...attributes });
      if (size !== 'tiny' && !calm.matches) {
        path.append(node('animate', { attributeName: 'd', values: loop, dur: '3.2s', repeatCount: 'indefinite', begin: `-${(elapsed % 3.2).toFixed(2)}s` }));
      }
      return path;
    };

    const defs = node('defs', {});
    const clip = node('clipPath', { id: id('clip') });
    clip.append(outline({}));
    defs.append(
      clip,
      // Geleia: a luz atravessa e clareia o miolo de baixo.
      gradient('radialGradient', id('body'), { gradientUnits: 'userSpaceOnUse', cx: 52, cy: 68, r: 68 }, [
        [0, light],
        [0.45, color],
        [1, mix(color, '#000000', 0.24)],
      ]),
      gradient('linearGradient', id('gloss'), { x1: 0, y1: 0, x2: 0, y2: 1 }, [
        [0, '#ffffff', 0.8],
        [1, '#ffffff', 0.05],
      ]),
      gradient('radialGradient', id('floor'), {}, [
        [0, mix(color, '#000000', 0.5), 0.3],
        [1, mix(color, '#000000', 0.5), 0],
      ]),
    );

    const puddle = group(
      'puddle',
      node('path', { d: 'M3 99C6 92 20 94 30 91C42 88 62 88 73 92C84 94 97 93 98 99C97 104 85 101 78 104C70 108 63 102 52 104C40 107 31 102 22 104C13 106 2 104 3 99Z', fill: mix(color, '#000000', 0.08), opacity: 0.88 }),
      node('ellipse', { cx: 27, cy: 97.5, rx: 9, ry: 1.5, fill: '#ffffff', opacity: 0.35 }),
      node('circle', { cx: 103, cy: 101, r: 3, fill: color, opacity: 0.85 }),
    );

    const inside = group(
      'inside',
      // Bolhas presas na gosma, subindo devagar.
      ...[[24, 72, 4.2], [76, 66, 2.8], [66, 82, 5], [38, 86, 2.2]].map(([cx, cy, r], i) => {
        const bubble = node('circle', { class: 'bubble', cx, cy, r, fill: '#ffffff', 'fill-opacity': 0.13, stroke: '#ffffff', 'stroke-opacity': 0.34, 'stroke-width': 0.9 });
        bubble.style.setProperty('--delay', `-${((elapsed + i * 1.3) % 5).toFixed(2)}s`);
        return bubble;
      }),
      node('ellipse', { cx: 52, cy: 92, rx: 34, ry: 7, fill: light, opacity: 0.5 }),
    );
    inside.setAttribute('clip-path', url('clip'));

    // Brilho molhado: uma faixa mole no alto e dois respingos de luz.
    const wet = group(
      'wet',
      node('path', { d: 'M17 47C16 31 28 17 45 14C54 12.500 55 18 47 20.500C34 24 28 31 25.500 43C24 51 17.500 54 17 47Z', fill: url('gloss') }),
      node('ellipse', { cx: 60, cy: 15.5, rx: 3.6, ry: 2.2, fill: '#ffffff', opacity: 0.75 }),
      node('ellipse', { cx: 81, cy: 76, rx: 2.2, ry: 6, fill: '#ffffff', opacity: 0.3, transform: 'rotate(24 81 76)' }),
    );
    wet.setAttribute('clip-path', url('clip'));

    const eyes = group('eyes');
    for (const [x, y, w, h, angle, type] of shape.eyes) {
      // A rotacao fica no grupo para a animacao de piscar nao desfazer.
      const holder = node('g', { transform: `rotate(${angle} ${x} ${y})` });
      const eye = (dx, dy, fill, extra = {}) =>
        type === 'oval'
          ? node('ellipse', { cx: x + dx, cy: y + dy, rx: w / 2, ry: h / 2, fill, ...extra })
          : node('rect', { x: x - w / 2 + dx, y: y - h / 2 + dy, width: w, height: h, rx: w / 2, fill, ...extra });
      holder.append(group('eye', eye(0.9, 1.5, '#000000', { opacity: 0.16 }), eye(0, 0, EYE_COLOR)));
      eyes.append(holder);
    }

    const drip = node('path', { class: 'drip', d: 'M8 66C10 71 13 74 13 78a5 5 0 0 1-10 0C3 74 6 71 8 66z', fill: color });
    const body = group(
      'hop',
      group('idle', group('turn', outline({ fill: url('body'), stroke: mix(color, '#000000', 0.18), 'stroke-width': 0.8 }), inside, wet, group('face', eyes))),
    );
    svg.append(defs, node('ellipse', { class: 'floor', cx: 50, cy: 102, rx: 50, ry: 8, fill: url('floor') }), puddle, drip, body);

    svg.style.setProperty('--t', `-${elapsed.toFixed(2)}s`);
    // Clique: a gosma pula e se esparrama.
    svg.addEventListener('pointerdown', () => {
      svg.classList.remove('jump');
      requestAnimationFrame(() => svg.classList.add('jump'));
    });
    svg.addEventListener('animationend', (event) => event.animationName === 'slime-jump' && svg.classList.remove('jump'));
    return svg;
  }
  // Os personagens olham para o mouse: o rosto desliza e o corpo vira um pouco.
  let pointer;
  let scheduled = false;
  function follow() {
    scheduled = false;
    // Ajuste do organizador: durante um arraste, não mede nem mexe nas gosmas.
    if (document.body.classList.contains('moving')) return;
    for (const svg of document.querySelectorAll('.avatar:not(.tiny)')) {
      const box = svg.getBoundingClientRect();
      if (!box.width) continue;
      const dx = pointer.x - (box.left + box.width / 2);
      const dy = pointer.y - (box.top + box.height / 2);
      const distance = Math.hypot(dx, dy) || 1;
      const pull = Math.min(1, distance / 220);
      svg.style.setProperty('--lx', ((dx / distance) * pull).toFixed(3));
      svg.style.setProperty('--ly', ((dy / distance) * pull).toFixed(3));
    }
  }
  window.addEventListener('pointermove', (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(follow);
    }
  });

  window.createAvatar = createAvatar;
  window.AVATAR_SHAPES = Object.keys(SHAPES);
  window.AVATAR_COLORS = ['#000000', '#ff6700', '#ff9800', '#00bba5', '#935cfc', '#1381ff', '#ff309b', '#787878', '#96683f', '#22c55e'];
})();
