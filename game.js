'use strict';

const COLS = 10;
const ROWS = 20;
const BLOCK = 30;

const COLORS = [
  null,
  '#4dd0e1', // I - cyan
  '#ffd54f', // O - yellow
  '#ba68c8', // T - purple
  '#81c784', // S - green
  '#e57373', // Z - red
  '#90caf9', // J - pale blue
  '#ffb74d', // L - orange
  '#a1887f', // + - brown (pentominó)
];

const PIECES = [
  null,
  [[0,0,0,0],[1,1,1,1],[0,0,0,0],[0,0,0,0]], // I
  [[2,2],[2,2]],                               // O
  [[0,3,0],[3,3,3],[0,0,0]],                  // T
  [[0,4,4],[4,4,0],[0,0,0]],                  // S
  [[5,5,0],[0,5,5],[0,0,0]],                  // Z
  [[6,0,0],[6,6,6],[0,0,0]],                  // J
  [[0,0,7],[7,7,7],[0,0,0]],                  // L
  [[0,8,0],[8,8,8],[0,8,0]],                  // + (pentominó)
];

const LINE_SCORES = [0, 100, 300, 500, 800];

// La pieza + (5 bloques) sale de vez en cuando, fuera del sorteo de las 7 estándar
const PLUS_ID = 8;
const PLUS_CHANCE = 0.05;

// Un power-up aparece tras un número aleatorio de líneas dentro de este rango
const POWERUP_MIN_LINES = 6;
const POWERUP_MAX_LINES = 12;
const BOMB_BLOCK_SCORE = 10;
const FLASH_MS = 200;

// Power-ups de una pieza. Para añadir otro basta con una entrada nueva con un id libre.
//   area(x, y):  celdas afectadas si la pieza se fija en (x, y)
//   apply(x, y): efecto al fijarse (la pieza no se queda en el tablero)
const POWERUPS = [
  { id: 9, color: '#f06292', symbol: '💣', shape: [[9]], area: bombArea, apply: explodeBomb },
];

for (const powerup of POWERUPS) {
  COLORS[powerup.id] = powerup.color;
  PIECES[powerup.id] = powerup.shape;
}

const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const nextCanvas = document.getElementById('next-canvas');
const nextCtx = nextCanvas.getContext('2d');
const scoreEl = document.getElementById('score');
const linesEl = document.getElementById('lines');
const levelEl = document.getElementById('level');
const overlay = document.getElementById('overlay');
const overlayTitle = document.getElementById('overlay-title');
const overlayScore = document.getElementById('overlay-score');
const restartBtn = document.getElementById('restart-btn');
const themeToggle = document.getElementById('theme-toggle');
const themeLabel = document.getElementById('theme-label');

let gridColor = '#22222e';
let dangerColor = '#e57373';

let board, current, next, score, lines, level, paused, gameOver, lastTime, dropAccum, dropInterval, animId;
let linesToPowerup, pendingPowerups, flash;

function createBoard() {
  return Array.from({ length: ROWS }, () => new Array(COLS).fill(0));
}

function createPiece(type) {
  const shape = PIECES[type].map(row => [...row]);
  return { type, shape, x: Math.floor(COLS / 2) - Math.floor(shape[0].length / 2), y: 0 };
}

// Las 7 piezas estándar o, a veces, la +. Los power-ups no entran en este sorteo
function randomPiece() {
  if (Math.random() < PLUS_CHANCE) return createPiece(PLUS_ID);
  return createPiece(Math.floor(Math.random() * 7) + 1);
}

function findPowerup(type) {
  return POWERUPS.find(p => p.id === type);
}

function randomPowerupInterval() {
  return POWERUP_MIN_LINES + Math.floor(Math.random() * (POWERUP_MAX_LINES - POWERUP_MIN_LINES + 1));
}

function collide(shape, ox, oy) {
  for (let r = 0; r < shape.length; r++) {
    for (let c = 0; c < shape[r].length; c++) {
      if (!shape[r][c]) continue;
      const nx = ox + c;
      const ny = oy + r;
      if (nx < 0 || nx >= COLS || ny >= ROWS) return true;
      if (ny >= 0 && board[ny][nx]) return true;
    }
  }
  return false;
}

function rotateCW(shape) {
  const rows = shape.length, cols = shape[0].length;
  const result = Array.from({ length: cols }, () => new Array(rows).fill(0));
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      result[c][rows - 1 - r] = shape[r][c];
  return result;
}

function tryRotate() {
  const rotated = rotateCW(current.shape);
  const kicks = [0, -1, 1, -2, 2];
  for (const kick of kicks) {
    if (!collide(rotated, current.x + kick, current.y)) {
      current.shape = rotated;
      current.x += kick;
      return;
    }
  }
}

function merge() {
  for (let r = 0; r < current.shape.length; r++)
    for (let c = 0; c < current.shape[r].length; c++)
      if (current.shape[r][c])
        board[current.y + r][current.x + c] = current.shape[r][c];
}

// supported (opcional) es una matriz paralela al tablero que se desplaza con él
function clearLines(supported) {
  let cleared = 0;
  for (let r = ROWS - 1; r >= 0; r--) {
    if (board[r].every(v => v !== 0)) {
      board.splice(r, 1);
      board.unshift(new Array(COLS).fill(0));
      if (supported) {
        supported.splice(r, 1);
        supported.unshift(new Array(COLS).fill(false));
      }
      cleared++;
      r++;
    }
  }
  if (cleared) {
    lines += cleared;
    // una caída tras la bomba puede completar más de 4 filas a la vez
    score += LINE_SCORES[Math.min(cleared, LINE_SCORES.length - 1)] * level;
    level = Math.floor(lines / 10) + 1;
    dropInterval = Math.max(100, 1000 - (level - 1) * 90);
    linesToPowerup -= cleared;
    while (linesToPowerup <= 0) {
      pendingPowerups.push(POWERUPS[Math.floor(Math.random() * POWERUPS.length)].id);
      linesToPowerup += randomPowerupInterval();
    }
    updateHUD();
  }
  return cleared;
}

// Celdas ocupadas unidas por un lado a partir de (r, c); las anota en visited
function collectGroup(r, c, visited) {
  const cells = [];
  const stack = [[r, c]];
  while (stack.length) {
    const [y, x] = stack.pop();
    if (y < 0 || y >= ROWS || x < 0 || x >= COLS || visited[y][x] || !board[y][x]) continue;
    visited[y][x] = true;
    cells.push([y, x]);
    stack.push([y - 1, x], [y + 1, x], [y, x - 1], [y, x + 1]);
  }
  return cells;
}

function createMask() {
  return Array.from({ length: ROWS }, () => new Array(COLS).fill(false));
}

// Bloques conectados con el suelo
function supportedMask() {
  const mask = createMask();
  for (let c = 0; c < COLS; c++) collectGroup(ROWS - 1, c, mask);
  return mask;
}

// Baja, sin partirlos, los grupos que tenían apoyo (wasSupported) y lo han perdido
function dropLooseGroups(wasSupported) {
  const visited = supportedMask();
  const groups = [];
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      const cells = collectGroup(r, c, visited);
      if (cells.some(([y, x]) => wasSupported[y][x])) groups.push(cells);
    }

  // un grupo puede apoyarse en otro que aún está cayendo: repetir hasta que nada se mueva
  let moved = true;
  while (moved) {
    moved = false;
    for (const cells of groups) {
      const values = cells.map(([y, x]) => board[y][x]);
      cells.forEach(([y, x]) => { board[y][x] = 0; });
      const canFall = cells.every(([y, x]) => y + 1 < ROWS && !board[y + 1][x]);
      if (canFall) {
        cells.forEach(cell => { cell[0]++; });
        moved = true;
      }
      cells.forEach(([y, x], i) => { board[y][x] = values[i]; });
    }
  }
}

function bombArea(x, y) {
  const cells = [];
  for (let r = Math.max(0, y - 1); r <= Math.min(ROWS - 1, y + 1); r++)
    for (let c = Math.max(0, x - 1); c <= Math.min(COLS - 1, x + 1); c++)
      cells.push([r, c]);
  return cells;
}

function explodeBomb(x, y) {
  let supported = supportedMask();
  const area = bombArea(x, y);
  let destroyed = 0;
  for (const [r, c] of area) {
    if (board[r][c]) destroyed++;
    board[r][c] = 0;
  }
  score += destroyed * BOMB_BLOCK_SCORE * level;
  flash = { cells: area, until: performance.now() + FLASH_MS };

  // cadena: caída de grupos y líneas completadas, hasta que no haya cambios
  do {
    dropLooseGroups(supported);
    supported = supportedMask();
  } while (clearLines(supported));
  updateHUD();
}

function ghostY() {
  let gy = current.y;
  while (!collide(current.shape, current.x, gy + 1)) gy++;
  return gy;
}

function hardDrop() {
  const gy = ghostY();
  score += (gy - current.y) * 2;
  current.y = gy;
  lockPiece();
}

function softDrop() {
  if (!collide(current.shape, current.x, current.y + 1)) {
    current.y++;
    score += 1;
    updateHUD();
  } else {
    lockPiece();
  }
}

function lockPiece() {
  const powerup = findPowerup(current.type);
  if (powerup) {
    powerup.apply(current.x, current.y);
  } else {
    merge();
    clearLines();
  }
  spawn();
}

function spawn() {
  current = next;
  next = pendingPowerups.length ? createPiece(pendingPowerups.shift()) : randomPiece();
  if (collide(current.shape, current.x, current.y)) {
    endGame();
  }
  drawNext();
}

function updateHUD() {
  scoreEl.textContent = score.toLocaleString();
  linesEl.textContent = lines;
  levelEl.textContent = level;
}

function drawBlock(context, x, y, colorIndex, size, alpha) {
  if (!colorIndex) return;
  const color = COLORS[colorIndex];
  context.globalAlpha = alpha ?? 1;
  context.fillStyle = color;
  context.fillRect(x * size + 1, y * size + 1, size - 2, size - 2);
  // highlight
  context.fillStyle = 'rgba(255,255,255,0.12)';
  context.fillRect(x * size + 1, y * size + 1, size - 2, 4);
  const powerup = findPowerup(colorIndex);
  if (powerup) {
    context.fillStyle = '#1a1a25';
    context.font = `${size * 0.7}px system-ui, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(powerup.symbol, (x + 0.5) * size, (y + 0.55) * size);
  }
  context.globalAlpha = 1;
}

function drawGrid() {
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 0.5;
  for (let c = 1; c < COLS; c++) {
    ctx.beginPath();
    ctx.moveTo(c * BLOCK, 0);
    ctx.lineTo(c * BLOCK, ROWS * BLOCK);
    ctx.stroke();
  }
  for (let r = 1; r < ROWS; r++) {
    ctx.beginPath();
    ctx.moveTo(0, r * BLOCK);
    ctx.lineTo(COLS * BLOCK, r * BLOCK);
    ctx.stroke();
  }
}

// Contorno de la zona que afectará el power-up si cae donde indica el fantasma
function drawPowerupArea(powerup, x, y) {
  const cells = powerup.area(x, y);
  const rows = cells.map(([r]) => r), cols = cells.map(([, c]) => c);
  const left = Math.min(...cols), top = Math.min(...rows);
  ctx.strokeStyle = dangerColor;
  ctx.lineWidth = 2;
  ctx.strokeRect(
    left * BLOCK + 1, top * BLOCK + 1,
    (Math.max(...cols) - left + 1) * BLOCK - 2, (Math.max(...rows) - top + 1) * BLOCK - 2,
  );
}

function drawFlash() {
  if (!flash || performance.now() >= flash.until) return;
  ctx.globalAlpha = 0.6;
  ctx.fillStyle = dangerColor;
  for (const [r, c] of flash.cells) ctx.fillRect(c * BLOCK, r * BLOCK, BLOCK, BLOCK);
  ctx.globalAlpha = 1;
}

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawGrid();

  // board
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++)
      drawBlock(ctx, c, r, board[r][c], BLOCK);

  // en Game Over la pieza actual no cabe: dibujarla la superpondría al tablero
  if (gameOver) return;

  // ghost
  const gy = ghostY();
  for (let r = 0; r < current.shape.length; r++)
    for (let c = 0; c < current.shape[r].length; c++)
      if (current.shape[r][c])
        drawBlock(ctx, current.x + c, gy + r, current.shape[r][c], BLOCK, 0.2);

  // current piece
  for (let r = 0; r < current.shape.length; r++)
    for (let c = 0; c < current.shape[r].length; c++)
      drawBlock(ctx, current.x + c, current.y + r, current.shape[r][c], BLOCK);

  const powerup = findPowerup(current.type);
  if (powerup) drawPowerupArea(powerup, current.x, gy);
  drawFlash();
}

function drawNext() {
  const NB = 30;
  nextCtx.clearRect(0, 0, nextCanvas.width, nextCanvas.height);
  const shape = next.shape;
  const offX = Math.floor((4 - shape[0].length) / 2);
  const offY = Math.floor((4 - shape.length) / 2);
  for (let r = 0; r < shape.length; r++)
    for (let c = 0; c < shape[r].length; c++)
      drawBlock(nextCtx, offX + c, offY + r, shape[r][c], NB);
}

function endGame() {
  gameOver = true;
  cancelAnimationFrame(animId);
  draw(); // tablero final, con la última pieza fijada
  overlayTitle.textContent = 'GAME OVER';
  overlayScore.textContent = `Puntuación: ${score.toLocaleString()}`;
  overlay.classList.remove('hidden');
}

function togglePause() {
  if (gameOver) return;
  paused = !paused;
  if (!paused) {
    lastTime = performance.now();
    loop(lastTime);
  } else {
    cancelAnimationFrame(animId);
    overlayTitle.textContent = 'PAUSA';
    overlayScore.textContent = '';
    overlay.classList.remove('hidden');
  }
}

function loop(ts) {
  const dt = ts - lastTime;
  lastTime = ts;
  dropAccum += dt;
  if (dropAccum >= dropInterval) {
    dropAccum = 0;
    if (!collide(current.shape, current.x, current.y + 1)) {
      current.y++;
    } else {
      lockPiece();
    }
  }
  // endGame() pudo ejecutarse dentro de este mismo frame: no programar otro
  if (gameOver) return;
  draw();
  animId = requestAnimationFrame(loop);
}

function init() {
  board = createBoard();
  score = 0;
  lines = 0;
  level = 1;
  paused = false;
  gameOver = false;
  dropInterval = 1000;
  dropAccum = 0;
  lastTime = performance.now();
  linesToPowerup = randomPowerupInterval();
  pendingPowerups = [];
  flash = null;
  next = randomPiece();
  spawn();
  updateHUD();
  overlay.classList.add('hidden');
  cancelAnimationFrame(animId);
  animId = requestAnimationFrame(loop);
}

document.addEventListener('keydown', e => {
  if (e.code === 'KeyP') { togglePause(); return; }
  if (paused || gameOver) return;
  switch (e.code) {
    case 'ArrowLeft':
      if (!collide(current.shape, current.x - 1, current.y)) current.x--;
      break;
    case 'ArrowRight':
      if (!collide(current.shape, current.x + 1, current.y)) current.x++;
      break;
    case 'ArrowDown':
      softDrop();
      break;
    case 'ArrowUp':
    case 'KeyX':
      tryRotate();
      break;
    case 'Space':
      e.preventDefault();
      hardDrop();
      break;
  }
  updateHUD();
});

restartBtn.addEventListener('click', init);

function applyTheme(theme) {
  const isLight = theme === 'light';
  if (isLight) document.documentElement.dataset.theme = 'light';
  else delete document.documentElement.dataset.theme;
  themeToggle.setAttribute('aria-checked', String(isLight));
  themeLabel.textContent = isLight ? 'Modo oscuro' : 'Modo claro';
  gridColor = getComputedStyle(document.documentElement).getPropertyValue('--grid').trim() || gridColor;
  dangerColor = getComputedStyle(document.documentElement).getPropertyValue('--danger').trim() || dangerColor;
  // Repinta para que el cambio se vea también en pausa o Game Over
  if (current) draw();
  if (next) drawNext();
}

themeToggle.addEventListener('click', () => {
  const light = document.documentElement.dataset.theme === 'light';
  applyTheme(light ? 'dark' : 'light');
  themeToggle.blur(); // evita que Espacio vuelva a activar el botón
});

applyTheme('dark');

init();
