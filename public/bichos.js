// Liga as gosmas do GrockBot (avatars.js) às tarefas:
// a cor diz o projeto, o formato varia entre as tarefas e o jeito diz a situação.

const CORES = ['#ff6700', '#00bba5', '#935cfc', '#1381ff', '#ff309b', '#22c55e', '#ff9800', '#96683f'];

function svgNode(tag, attributes, text) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v);
  if (text) el.textContent = text;
  return el;
}

// O símbolo que marca o que foi feito pelo Claude: um sol de raios irregulares.
function claudeMark(className = 'claude-mark') {
  const rays = [11, 8.5, 10, 7.5, 10.5, 9, 11, 8, 10, 9.5, 10.5, 8];
  const d = rays.map((length, i) => {
    const angle = (i / rays.length) * Math.PI * 2 - Math.PI / 2;
    return `M12 12L${(12 + Math.cos(angle) * length).toFixed(2)} ${(12 + Math.sin(angle) * length).toFixed(2)}`;
  }).join('');
  const svg = svgNode('svg', { viewBox: '0 0 24 24', class: className, 'aria-hidden': 'true' });
  svg.append(svgNode('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.3, 'stroke-linecap': 'round' }));
  return svg;
}

// Troca os olhos abertos por arcos: curva para cima (feliz) ou para baixo (dormindo).
function arcEyes(svg, direction) {
  for (const eye of svg.querySelectorAll('.eye')) {
    const open = eye.lastElementChild; // o primeiro filho é a sombra
    const num = (name) => Number(open.getAttribute(name));
    const oval = open.tagName === 'ellipse';
    const w = Math.max(14, oval ? num('rx') * 2 : num('width'));
    const x = oval ? num('cx') : num('x') + num('width') / 2;
    const y = oval ? num('cy') : num('y') + num('height') / 2;
    eye.replaceChildren(svgNode('path', {
      d: `M${x - w / 2} ${y + 3 * direction}Q${x} ${y - 9 * direction} ${x + w / 2} ${y + 3 * direction}`,
      fill: 'none', stroke: '#f4f5f7', 'stroke-width': 5.5, 'stroke-linecap': 'round',
    }));
    eye.parentNode.removeAttribute('transform'); // arcos ficam retos, sem a inclinação da cápsula
  }
}

// estado: 'a_fazer' | 'fazendo' | 'travada' | 'feito' | 'festa'
// tamanho: 'tiny' (parada) | 'medium' | 'big', como no GrockBot
function bicho(formato, cor, estado, tamanho = 'medium') {
  const shape = AVATAR_SHAPES[formato % AVATAR_SHAPES.length];
  // Dormindo, o contorno não ondula; o movimento é a respiração, feita no CSS.
  const svg = createAvatar({ shape, color: cor }, estado === 'feito' ? 'tiny' : tamanho);
  svg.classList.add(estado);
  // Nos cards pequenos o contorno ondulando quase não se vê e é o que mais pesa:
  // fica só nas grandes e na que está em andamento. Balanço, pingo e piscada continuam.
  if (tamanho === 'medium' && estado !== 'fazendo') {
    for (const animation of svg.querySelectorAll('animate')) animation.remove();
  }
  if (estado === 'fazendo') svg.classList.add('working');
  if (estado === 'festa') arcEyes(svg, 1);
  if (estado === 'feito') {
    arcEyes(svg, -1);
    [[80, 22, 17], [95, 8, 22], [108, -6, 27]].forEach(([x, y, size], i) => {
      const z = svgNode('text', { class: 'zzz', x, y, 'font-size': size, fill: cor }, 'z');
      z.style.animationDelay = `${i * 0.9 - ((performance.now() / 1000) % 3.6) - 3.6}s`;
      svg.append(z);
    });
  }
  return svg;
}
