import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game-canvas');
const shell = $('game-shell');
const loadingScreen = $('loading-screen');
const loadingProgress = $('loading-progress');
const loadingDetail = $('loading-detail');

const TABLE = {
  width: 1.525,
  length: 2.740,
  halfWidth: 0.7625,
  halfLength: 1.370,
  top: 0.760,
  netTop: 0.915,
  ballRadius: 0.020,
  nearPaddleZ: 1.550,
  farPaddleZ: -1.550
};
const FIXED_STEP = 1 / 240;
const TRAIL_MAX_POINTS = 18;
const GRAVITY = 9.81;
// Slow the simulation clock without changing the physics ratios.
// 0.30 makes the entire rally simulation run at 30% of real-time speed.
// Ball flight, paddle movement, AI reactions, spin and swing animations all use this clock.
const GAME_TIME_SCALE = 0.30;
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const smooth = (a, b, t) => a + (b - a) * t;
const faNumber = (value) => Math.max(0, value).toLocaleString('fa-IR');

const state = {
  started: false,
  paused: false,
  phase: 'loading',
  time: 0,
  scorePlayer: 0,
  scoreBot: 0,
  rally: 0,
  server: 'player',
  lastHitter: 'player',
  expectedBounceSide: 'bot',
  targetBounces: 0,
  pointPause: 0,
  robotServeDelay: 0,
  playerSwingUntil: 0,
  robotSwingUntil: 0,
  soundOn: true,
  difficulty: 'normal',
  matchOver: false
};

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07111e);
scene.fog = new THREE.Fog(0x07111e, 6.2, 13.5);

const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 45);
const cameraLookTarget = new THREE.Vector3(0, 0.70, -0.04);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: !('ontouchstart' in window) || window.innerWidth > 900,
  alpha: false,
  powerPreference: 'high-performance'
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const ambient = new THREE.HemisphereLight(0xb9d7f0, 0x152334, 1.55);
scene.add(ambient);
const keyLight = new THREE.DirectionalLight(0xe4f6ff, 2.15);
keyLight.position.set(-3.4, 6.7, 4.0);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1536, 1536);
keyLight.shadow.camera.left = -3.2;
keyLight.shadow.camera.right = 3.2;
keyLight.shadow.camera.top = 4.0;
keyLight.shadow.camera.bottom = -3.0;
keyLight.shadow.bias = -0.00015;
keyLight.shadow.normalBias = 0.025;
scene.add(keyLight);
const rimLight = new THREE.PointLight(0x39b6d2, 18, 8, 2);
rimLight.position.set(3.0, 3.0, -1.0);
scene.add(rimLight);
const warmLight = new THREE.PointLight(0xff9a5c, 12, 7, 2);
warmLight.position.set(-3.0, 2.3, 1.0);
scene.add(warmLight);

const mat = (color, roughness = 0.7, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const floorMaterial = mat(0x0b1827, 0.9, 0.12);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), floorMaterial);
floor.rotation.x = -Math.PI / 2;
floor.position.y = -0.018;
floor.receiveShadow = true;
scene.add(floor);

// A quiet arena gives the supplied table and rackets all the visual attention.
const sideWallMaterial = new THREE.MeshStandardMaterial({ color: 0x102338, roughness: 0.72, metalness: 0.18, transparent: true, opacity: 0.78 });
for (const x of [-3.65, 3.65]) {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(0.08, 3.0, 8.5), sideWallMaterial);
  wall.position.set(x, 1.47, 0);
  wall.receiveShadow = true;
  scene.add(wall);
}
const backWall = new THREE.Mesh(new THREE.BoxGeometry(7.3, 3.0, 0.08), sideWallMaterial);
backWall.position.set(0, 1.47, -4.15);
backWall.receiveShadow = true;
scene.add(backWall);

const stageRing = new THREE.Mesh(new THREE.TorusGeometry(2.35, 0.014, 8, 100), new THREE.MeshBasicMaterial({ color: 0x1d526c, transparent: true, opacity: 0.32 }));
stageRing.rotation.x = Math.PI / 2;
stageRing.position.y = 0.008;
stageRing.scale.set(1.0, 0.76, 1.0);
scene.add(stageRing);

const tableLines = new THREE.Group();
const lineMaterial = new THREE.MeshStandardMaterial({ color: 0xe9f3f8, roughness: 0.72, metalness: 0.04 });
function addTableLine(width, height, depth, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), lineMaterial);
  mesh.position.set(x, y, z);
  mesh.receiveShadow = true;
  tableLines.add(mesh);
}
const lineY = TABLE.top + 0.0016;
addTableLine(0.006, 0.002, TABLE.length - 0.008, -0.748, lineY, 0);
addTableLine(0.006, 0.002, TABLE.length - 0.008, 0.748, lineY, 0);
addTableLine(TABLE.width - 0.008, 0.002, 0.006, 0, lineY, -1.366);
addTableLine(TABLE.width - 0.008, 0.002, 0.006, 0, lineY, 1.366);
addTableLine(0.002, 0.002, TABLE.length - 0.02, 0, lineY + 0.0004, 0);
scene.add(tableLines);

let tableModel = null;
let racketTemplate = null;
let playerPaddle = null;
let robotPaddle = null;
let robotBody = null;
let robotArm = null;
let ball = null;
let ballShadow = null;
let ballTrail = null;
let trailPoints = [];
let trailUpdateCounter = 0;
let hitFlash = null;

const ballPosition = new THREE.Vector3(0, 1.15, 1.12);
const ballVelocity = new THREE.Vector3();
const ballSpin = new THREE.Vector3();
const previousBallPosition = new THREE.Vector3();
const playerTarget = new THREE.Vector3(0, 1.13, TABLE.nearPaddleZ);
const robotTarget = new THREE.Vector3(0, 1.08, TABLE.farPaddleZ);
const playerPaddleVelocity = new THREE.Vector3();
const robotPaddleVelocity = new THREE.Vector3();
const previousPlayerPosition = new THREE.Vector3();
const previousRobotPosition = new THREE.Vector3();
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const paddlePlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -TABLE.nearPaddleZ);
const rayPoint = new THREE.Vector3();
const upAxis = new THREE.Vector3(0, 1, 0);
const aimPlane = new THREE.Vector3();

let accumulator = 0;
let lastFrameTime = performance.now();
let audioContext = null;
let pointerOnCanvas = false;
let swingHeld = false;
const swingPointerIds = new Set();
let keyboardSwing = false;
let swingStartedAt = 0;
let swingDelta = new THREE.Vector2();
let lastMappedPointer = new THREE.Vector2();
let currentToastTimeout = 0;
const keys = new Set();

const difficultySettings = {
  easy: { speed: 1.75, reaction: 0.32, error: 0.15, readAhead: 0.18 },
  normal: { speed: 2.65, reaction: 0.19, error: 0.075, readAhead: 0.13 },
  hard: { speed: 3.55, reaction: 0.095, error: 0.025, readAhead: 0.095 }
};

function setLoading(percent, text) {
  loadingProgress.style.width = `${clamp(percent, 0, 100)}%`;
  if (text) loadingDetail.textContent = text;
}

function makeRacket(template, side) {
  const group = new THREE.Group();
  const model = template.clone(true);
  model.traverse((object) => {
    if (object.isMesh) {
      object.castShadow = true;
      object.receiveShadow = true;
      object.frustumCulled = true;
    }
  });
  group.add(model);
  group.position.set(0, side === 'player' ? 1.12 : 1.08, side === 'player' ? TABLE.nearPaddleZ : TABLE.farPaddleZ);
  group.rotation.x = side === 'player' ? -Math.PI / 2 : Math.PI / 2;
  group.userData.side = side;
  scene.add(group);
  return group;
}

function makeRobot() {
  robotBody = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x203c56, roughness: 0.38, metalness: 0.62 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x4de1da, emissive: 0x0d5f66, emissiveIntensity: 1.8, metalness: 0.25, roughness: 0.3 });
  const darkMat = mat(0x0a1725, 0.35, 0.65);
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.48, 0.29), bodyMat);
  torso.position.set(0, 1.48, -1.87);
  torso.castShadow = true;
  torso.receiveShadow = true;
  robotBody.add(torso);
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.11, 0.018), trimMat);
  chest.position.set(0, 1.52, -1.716);
  robotBody.add(chest);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.12, 12), darkMat);
  neck.position.set(0, 1.78, -1.87);
  robotBody.add(neck);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 24, 18), bodyMat);
  head.position.set(0, 1.96, -1.87);
  head.scale.set(1.04, 0.9, 0.92);
  head.castShadow = true;
  robotBody.add(head);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.07, 0.018), darkMat);
  visor.position.set(0, 1.98, -1.706);
  robotBody.add(visor);
  for (const x of [-0.06, 0.06]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 10), new THREE.MeshBasicMaterial({ color: 0x75fff1 }));
    eye.position.set(x, 1.982, -1.692);
    robotBody.add(eye);
  }
  const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.085, 16, 12), darkMat);
  shoulder.position.set(0.26, 1.61, -1.82);
  robotBody.add(shoulder);
  const armGeo = new THREE.CylinderGeometry(0.036, 0.045, 1, 10);
  robotArm = new THREE.Mesh(armGeo, new THREE.MeshStandardMaterial({ color: 0x6d8da5, metalness: 0.74, roughness: 0.32 }));
  robotArm.castShadow = true;
  robotBody.add(robotArm);
  scene.add(robotBody);
}

function makeBall() {
  const ballMat = new THREE.MeshPhysicalMaterial({
    color: 0xff9b4e,
    roughness: 0.27,
    metalness: 0.02,
    clearcoat: 0.75,
    clearcoatRoughness: 0.25
  });
  ball = new THREE.Mesh(new THREE.SphereGeometry(TABLE.ballRadius, 32, 24), ballMat);
  ball.castShadow = true;
  ball.receiveShadow = true;
  scene.add(ball);

  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x020811, transparent: true, opacity: 0.26, depthWrite: false });
  ballShadow = new THREE.Mesh(new THREE.CircleGeometry(0.055, 28), shadowMat);
  ballShadow.rotation.x = -Math.PI / 2;
  ballShadow.position.y = TABLE.top + 0.003;
  scene.add(ballShadow);

  const trailMat = new THREE.LineBasicMaterial({ color: 0xffb16f, transparent: true, opacity: 0.5, depthWrite: false });
  const trailGeo = new THREE.BufferGeometry().setFromPoints([ballPosition.clone(), ballPosition.clone()]);
  ballTrail = new THREE.Line(trailGeo, trailMat);
  ballTrail.frustumCulled = false;
  scene.add(ballTrail);

  hitFlash = new THREE.Mesh(
    new THREE.SphereGeometry(0.055, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xffd18c, transparent: true, opacity: 0, depthWrite: false })
  );
  scene.add(hitFlash);
}

function clearBallTrail() {
  trailPoints.length = 0;
  trailUpdateCounter = 0;
  if (!ballTrail) return;
  const point = ballPosition.clone();
  ballTrail.geometry.setFromPoints([point, point.clone()]);
  ballTrail.visible = false;
}

// Start a completely new trail segment at each physical contact.
function restartBallTrail() {
  clearBallTrail();
  if (!ballTrail) return;
  trailPoints.push(ballPosition.clone());
}

function loadGLB(loader, url, label, progressBase, progressSpan) {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf) => resolve(gltf),
      (event) => {
        if (event.total > 0) {
          const part = event.loaded / event.total;
          setLoading(progressBase + progressSpan * part, `${label} • ${Math.round(part * 100)}٪`);
        }
      },
      reject
    );
  });
}

async function loadModels() {
  const loader = new GLTFLoader();
  setLoading(8, 'بارگذاری میز تنیس');
  const tablePromise = loadGLB(loader, './assets/table.glb', 'مدل میز', 8, 38);
  const racketPromise = loadGLB(loader, './assets/racket.glb', 'مدل راکت', 48, 42);
  const [tableGltf, racketGltf] = await Promise.all([tablePromise, racketPromise]);

  tableModel = tableGltf.scene;
  tableModel.traverse((object) => {
    if (object.isMesh) {
      object.castShadow = true;
      object.receiveShadow = true;
      if (object.material) {
        object.material.side = THREE.DoubleSide;
      }
    }
  });
  scene.add(tableModel);
  racketTemplate = racketGltf.scene;
  playerPaddle = makeRacket(racketTemplate, 'player');
  robotPaddle = makeRacket(racketTemplate, 'bot');
  makeRobot();
  makeBall();
  setLoading(100, 'آماده شروع بازی');
}

function resize() {
  const width = Math.max(1, shell.clientWidth);
  const height = Math.max(1, shell.clientHeight);
  const portrait = height > width;
  camera.aspect = width / height;
  camera.fov = portrait ? 54 : width < 760 ? 43 : 37;
  camera.position.set(0, portrait ? 4.6 : 3.15, portrait ? 6.8 : 4.35);
  cameraLookTarget.set(0, portrait ? 0.78 : 0.70, -0.04);
  camera.lookAt(cameraLookTarget);
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}
window.addEventListener('resize', resize, { passive: true });

function resumeAudio() {
  if (!state.soundOn) return;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  if (!audioContext) audioContext = new AudioContextClass();
  if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
}

function playTone(frequency, duration = 0.075, type = 'sine', volume = 0.035) {
  if (!state.soundOn) return;
  resumeAudio();
  if (!audioContext) return;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, audioContext.currentTime);
  gain.gain.setValueAtTime(volume, audioContext.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + duration);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start();
  oscillator.stop(audioContext.currentTime + duration);
}

function showToast(message, duration = 850) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  window.clearTimeout(currentToastTimeout);
  currentToastTimeout = window.setTimeout(() => toast.classList.remove('show'), duration);
}

function updateScoreboard() {
  $('player-score').textContent = faNumber(state.scorePlayer);
  $('bot-score').textContent = faNumber(state.scoreBot);
  $('rally-number').textContent = faNumber(state.rally);
}

function setStatus(message) {
  $('status-text').textContent = message;
}

function setBall(position, velocity = new THREE.Vector3(), spin = new THREE.Vector3()) {
  ballPosition.copy(position);
  ballVelocity.copy(velocity);
  ballSpin.copy(spin);
  previousBallPosition.copy(position);
  ball.position.copy(position);
}

function prepareServe(server) {
  state.server = server;
  state.lastHitter = server;
  state.expectedBounceSide = server === 'player' ? 'bot' : 'player';
  state.targetBounces = 0;
  state.phase = 'serve';
  state.rally = 0;
  clearBallTrail();
  state.playerSwingUntil = 0;
  state.robotSwingUntil = 0;
  swingHeld = false;
  swingPointerIds.clear();
  keyboardSwing = false;
  swingDelta.set(0, 0);

  if (server === 'player') {
    playerTarget.set(0, 1.14, TABLE.nearPaddleZ);
    setBall(new THREE.Vector3(playerTarget.x, playerTarget.y + 0.035, TABLE.nearPaddleZ - 0.075));
    setStatus('نوبت سرویس شماست');
  } else {
    robotTarget.set(0, 1.08, TABLE.farPaddleZ);
    setBall(new THREE.Vector3(robotTarget.x, robotTarget.y + 0.035, TABLE.farPaddleZ + 0.075));
    state.robotServeDelay = 0.20;
    setStatus('سرویس ربات');
  }
}

function launchServe(side) {
  if (state.phase !== 'serve' || state.server !== side || state.paused) return;
  const direction = side === 'player' ? -1 : 1;
  let swipeX = 0;
  let swipeY = 0;
  if (side === 'player') {
    swipeX = clamp(swingDelta.x * 5, -0.65, 0.65);
    swipeY = clamp(swingDelta.y * 5, -0.65, 0.65);
  }
  const x = side === 'player' ? playerTarget.x : robotTarget.x;
  const y = side === 'player' ? playerTarget.y : robotTarget.y;
  const startZ = side === 'player' ? TABLE.nearPaddleZ - 0.075 : TABLE.farPaddleZ + 0.075;
  const targetBounceZ = side === 'player' ? -1.0 : 1.0;
  const serveSpeed = 7.6;
  const timeToBounce = Math.abs(startZ - targetBounceZ) / serveSpeed;
  const serveVerticalSpeed = (TABLE.top + TABLE.ballRadius - (y + 0.035) + 0.5 * GRAVITY * timeToBounce * timeToBounce) / timeToBounce;
  setBall(
    new THREE.Vector3(x, y + 0.035, startZ),
    new THREE.Vector3(swipeX * 1.5, serveVerticalSpeed + swipeY * 0.28, direction * serveSpeed),
    new THREE.Vector3(swipeY * 12, swipeX * 12, 0)
  );
  state.phase = 'rally';
  state.lastHitter = side;
  state.expectedBounceSide = side === 'player' ? 'bot' : 'player';
  state.targetBounces = 0;
  state.rally = 1;
  updateScoreboard();
  setStatus('توپ در جریان است');
  playTone(440, 0.08, 'triangle', 0.028);
}

function startMatch() {
  state.scorePlayer = 0;
  state.scoreBot = 0;
  state.rally = 0;
  state.started = true;
  state.paused = false;
  state.matchOver = false;
  state.difficulty = $('difficulty-select').value;
  updateScoreboard();
  $('start-modal').classList.add('hidden');
  $('pause-modal').classList.add('hidden');
  $('result-modal').classList.add('hidden');
  $('pause-button').classList.add('visible');
  prepareServe('player');
  showToast('بزن بریم!', 950);
}

function pauseMatch() {
  if (!state.started || state.matchOver || state.phase === 'loading') return;
  state.paused = true;
  $('pause-modal').classList.remove('hidden');
  $('pause-button').classList.remove('visible');
  setStatus('بازی متوقف شد');
}

function resumeMatch() {
  state.paused = false;
  $('pause-modal').classList.add('hidden');
  $('pause-button').classList.add('visible');
  setStatus(state.phase === 'serve' ? 'برای سرویس ضربه بزن' : 'توپ در جریان است');
  lastFrameTime = performance.now();
}

function finishMatch() {
  state.matchOver = true;
  state.phase = 'finished';
  state.paused = true;
  $('final-player-score').textContent = faNumber(state.scorePlayer);
  $('final-bot-score').textContent = faNumber(state.scoreBot);
  const won = state.scorePlayer > state.scoreBot;
  $('result-title').textContent = won ? 'پیروزی!' : 'این بار ربات برد';
  $('result-copy').textContent = won ? 'یک مسابقه فوق‌العاده بود؛ آماده یک رالی دیگر؟' : 'یک بار دیگر امتحان کن؛ این بار زمان ضربه‌ها را دقیق‌تر انتخاب کن.';
  $('result-medal').textContent = won ? '★' : '↻';
  $('result-modal').classList.remove('hidden');
  $('pause-button').classList.remove('visible');
  setStatus(won ? 'مسابقه را بردی' : 'مسابقه تمام شد');
  playTone(won ? 660 : 240, 0.35, 'sine', 0.04);
}

function scorePoint(winner, reason = '') {
  if (state.phase !== 'rally') return;
  if (winner === 'player') state.scorePlayer += 1;
  else state.scoreBot += 1;
  updateScoreboard();
  ballVelocity.set(0, 0, 0);
  ballSpin.set(0, 0, 0);
  state.phase = 'point';
  state.pointPause = 0.36;
  clearBallTrail();
  state.server = state.server === 'player' ? 'bot' : 'player';
  const playerWon = winner === 'player';
  showToast(playerWon ? 'امتیاز برای شما!' : 'امتیاز برای ربات', 650);
  setStatus(reason || (playerWon ? 'امتیاز شما' : 'امتیاز ربات'));
  playTone(playerWon ? 590 : 310, 0.12, 'triangle', 0.04);
  const target = 11;
  const highest = Math.max(state.scorePlayer, state.scoreBot);
  const gap = Math.abs(state.scorePlayer - state.scoreBot);
  if (highest >= target && gap >= 2) {
    state.pointPause = 0.75;
    state.matchOver = true;
  }
}

function pointerToWorld(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(ndc, camera);
  paddlePlane.constant = -TABLE.nearPaddleZ;
  const hit = raycaster.ray.intersectPlane(paddlePlane, rayPoint);
  if (!hit) return null;
  return new THREE.Vector2(
    clamp(rayPoint.x, -0.69, 0.69),
    clamp(rayPoint.y, 0.90, 1.52)
  );
}

function updatePointer(clientX, clientY, fromCanvas = false) {
  const mapped = pointerToWorld(clientX, clientY);
  if (!mapped) return;
  if (fromCanvas) pointerOnCanvas = true;
  playerTarget.x = mapped.x;
  playerTarget.y = mapped.y;
  if (swingHeld && fromCanvas) {
    swingDelta.x += mapped.x - lastMappedPointer.x;
    swingDelta.y += mapped.y - lastMappedPointer.y;
  }
  lastMappedPointer.copy(mapped);
}

function beginPlayerSwing(pointerId = null) {
  if (!state.started || state.paused || state.matchOver) return;
  resumeAudio();
  if (state.phase === 'serve' && state.server === 'player') {
    launchServe('player');
    return;
  }
  if (state.phase !== 'rally') return;
  if (pointerId === null) keyboardSwing = true;
  else swingPointerIds.add(pointerId);
  swingHeld = true;
  swingStartedAt = state.time;
  if (playerPaddle) playerPaddle.userData.swingTime = 0.19;
  state.playerSwingUntil = state.time + 0.22;
  swingDelta.set(0, 0);
  $('hit-button').classList.add('is-held');
}

function endPlayerSwing(event = null) {
  if (event && event.pointerId !== undefined) swingPointerIds.delete(event.pointerId);
  else keyboardSwing = false;
  swingHeld = keyboardSwing || swingPointerIds.size > 0;
  if (!swingHeld) $('hit-button').classList.remove('is-held');
}

canvas.addEventListener('pointermove', (event) => {
  updatePointer(event.clientX, event.clientY, true);
});
canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== undefined && event.button !== 0) return;
  event.preventDefault();
  canvas.setPointerCapture?.(event.pointerId);
  updatePointer(event.clientX, event.clientY, true);
  beginPlayerSwing(event.pointerId);
});
window.addEventListener('pointerup', endPlayerSwing, { passive: true });
window.addEventListener('pointercancel', endPlayerSwing, { passive: true });

const hitButton = $('hit-button');
hitButton.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  hitButton.setPointerCapture?.(event.pointerId);
  beginPlayerSwing(event.pointerId);
});
hitButton.addEventListener('pointerup', endPlayerSwing);
hitButton.addEventListener('pointercancel', endPlayerSwing);
hitButton.addEventListener('lostpointercapture', endPlayerSwing);

window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) event.preventDefault();
  keys.add(key);
  if (key === ' ' && !event.repeat) beginPlayerSwing();
  if (key === 'escape' && state.started && !state.paused) pauseMatch();
});
window.addEventListener('keyup', (event) => {
  keys.delete(event.key.toLowerCase());
  if (event.key === ' ') endPlayerSwing();
});

function playerKeyboardMove(dt) {
  const speed = 1.25;
  let dx = 0;
  let dy = 0;
  if (keys.has('a') || keys.has('arrowleft')) dx -= 1;
  if (keys.has('d') || keys.has('arrowright')) dx += 1;
  if (keys.has('w') || keys.has('arrowup')) dy += 1;
  if (keys.has('s') || keys.has('arrowdown')) dy -= 1;
  if (dx || dy) {
    const mag = Math.hypot(dx, dy) || 1;
    playerTarget.x = clamp(playerTarget.x + (dx / mag) * speed * dt, -0.69, 0.69);
    playerTarget.y = clamp(playerTarget.y + (dy / mag) * speed * dt, 0.90, 1.52);
  }
}

function movePaddle(paddle, target, velocity, previous, dt, maxSpeed = 8) {
  previous.copy(paddle.position);
  const diff = target.clone().sub(paddle.position);
  diff.z = 0;
  const distance = diff.length();
  if (distance > 0) {
    const move = Math.min(distance, maxSpeed * dt);
    paddle.position.addScaledVector(diff, move / distance);
  }
  velocity.copy(paddle.position).sub(previous).multiplyScalar(1 / Math.max(dt, 0.0001));
  velocity.x = clamp(velocity.x, -maxSpeed, maxSpeed);
  velocity.y = clamp(velocity.y, -maxSpeed, maxSpeed);
  const swingTime = Math.max(0, (paddle.userData.swingTime || 0) - dt);
  paddle.userData.swingTime = swingTime;
  const swingProgress = 1 - swingTime / 0.19;
  const swingTilt = swingTime > 0 ? Math.sin(clamp(swingProgress, 0, 1) * Math.PI) * 0.48 : 0;
  paddle.rotation.z = clamp(-velocity.x * 0.035 + swingTilt, -0.52, 0.52);
}

function predictAtPaddlePlane(targetZ) {
  const p = ballPosition.clone();
  const v = ballVelocity.clone();
  const dt = 1 / 120;
  const surfaceY = TABLE.top + TABLE.ballRadius;
  for (let i = 0; i < 150; i += 1) {
    const old = p.clone();
    v.y -= GRAVITY * dt;
    p.addScaledVector(v, dt);
    if (v.y < 0 && old.y >= surfaceY && p.y <= surfaceY && Math.abs(p.x) < TABLE.halfWidth + TABLE.ballRadius && Math.abs(p.z) < TABLE.halfLength + TABLE.ballRadius) {
      p.y = surfaceY;
      v.y = Math.abs(v.y) * 0.88;
      v.x *= 0.985;
      v.z *= 0.985;
    }
    if (old.z > 0 && p.z <= 0 && p.y - TABLE.ballRadius < TABLE.netTop && p.y + TABLE.ballRadius > TABLE.top) {
      v.z *= -0.65;
      p.z = 0.025;
    } else if (old.z < 0 && p.z >= 0 && p.y - TABLE.ballRadius < TABLE.netTop && p.y + TABLE.ballRadius > TABLE.top) {
      v.z *= -0.65;
      p.z = -0.025;
    }
    if ((targetZ < 0 && old.z > targetZ && p.z <= targetZ) || (targetZ > 0 && old.z < targetZ && p.z >= targetZ)) return p;
    if (p.y < 0.04 || Math.abs(p.x) > 2.3) break;
  }
  return ballPosition.clone().addScaledVector(ballVelocity, 0.12);
}

function updateRobotAI(dt) {
  if (state.phase !== 'rally' || ballVelocity.z > -0.2) {
    robotTarget.x = smooth(robotTarget.x, 0, Math.min(1, dt * 1.3));
    robotTarget.y = smooth(robotTarget.y, 1.08, Math.min(1, dt * 1.1));
    return;
  }
  const cfg = difficultySettings[state.difficulty] || difficultySettings.normal;
  const predicted = predictAtPaddlePlane(TABLE.farPaddleZ + 0.028);
  const t = clamp((ballPosition.z - TABLE.farPaddleZ) / Math.max(0.5, -ballVelocity.z), 0, 0.7);
  const reactionFactor = clamp((t - cfg.reaction) / Math.max(0.08, t), 0, 1);
  const noiseX = (Math.random() - 0.5) * cfg.error * 2;
  const noiseY = (Math.random() - 0.5) * cfg.error * 1.2;
  robotTarget.x = clamp(predicted.x + noiseX * reactionFactor, -0.68, 0.68);
  robotTarget.y = clamp(predicted.y + noiseY * reactionFactor, 0.88, 1.45);
  if (t < 0.34) {
    if (state.robotSwingUntil < state.time && robotPaddle) robotPaddle.userData.swingTime = 0.19;
    state.robotSwingUntil = Math.max(state.robotSwingUntil, state.time + 0.07);
  }
}

function flashHit(position) {
  hitFlash.position.copy(position);
  hitFlash.scale.setScalar(0.65);
  hitFlash.material.opacity = 0.48;
  hitFlash.userData.life = 0.16;
}

function hitBall(side, deliberate = true) {
  const isPlayer = side === 'player';
  const paddle = isPlayer ? playerPaddle : robotPaddle;
  const paddleVelocity = isPlayer ? playerPaddleVelocity : robotPaddleVelocity;
  let swipeX = 0;
  let swipeY = 0;
  if (isPlayer && deliberate) {
    swipeX = clamp(swingDelta.x * 5.5, -1.3, 1.3);
    swipeY = clamp(swingDelta.y * 5.5, -1.3, 1.3);
  } else if (!isPlayer) {
    swipeX = clamp(paddleVelocity.x * 0.19, -0.75, 0.75);
    swipeY = clamp(paddleVelocity.y * 0.13, -0.7, 0.7);
  }

  const contact = ballPosition.clone();
  paddle.userData.swingTime = deliberate ? 0.19 : 0.08;
  const forward = isPlayer ? -1 : 1;
  const activeBoost = deliberate ? 1.0 : 0.78;
  const speed = (7.5 + clamp(paddleVelocity.length() * 0.12, 0, 1.8) + (isPlayer ? Math.hypot(swipeX, swipeY) * 0.6 : 0.4)) * activeBoost;
  const targetX = (ballPosition.x - paddle.position.x) * -0.7 + swipeX * 2.15 + paddleVelocity.x * 0.14;
  // Aim for a bounce near the receiver's end line, while keeping net clearance.
  const timeToNet = Math.abs(paddle.position.z) / speed;
  const timeToReceiver = (Math.abs(TABLE.nearPaddleZ) + Math.abs(TABLE.farPaddleZ)) / speed;
  const targetBounceZ = forward < 0 ? -1.0 : 1.0;
  const timeToTargetBounce = Math.abs(paddle.position.z - targetBounceZ) / speed;
  const surfaceHeight = TABLE.top + TABLE.ballRadius;
  const clearanceHeight = TABLE.netTop + TABLE.ballRadius;
  const minVerticalSpeed = (clearanceHeight - ballPosition.y + 0.5 * GRAVITY * timeToNet * timeToNet) / timeToNet;
  const bounceVerticalSpeed = (surfaceHeight - ballPosition.y + 0.5 * GRAVITY * timeToTargetBounce * timeToTargetBounce) / timeToTargetBounce;
  const maxVerticalSpeed = (surfaceHeight - ballPosition.y + 0.5 * GRAVITY * timeToReceiver * timeToReceiver) / timeToReceiver;
  const safeUpper = Math.max(minVerticalSpeed + 0.025, maxVerticalSpeed - 0.025);
  const baseVerticalSpeed = Math.max(bounceVerticalSpeed, minVerticalSpeed + 0.055);
  const targetY = clamp(baseVerticalSpeed + swipeY * 0.28 + paddleVelocity.y * 0.035, minVerticalSpeed - 0.04, safeUpper);
  ballVelocity.set(clamp(targetX, -4.4, 4.4), clamp(targetY, -3.3, 3.3), forward * speed);
  ballSpin.set(swipeY * 31, -swipeX * 34, isPlayer ? 3 : -3);
  if (side === 'player') {
    ballPosition.z = TABLE.nearPaddleZ - 0.028;
    state.playerSwingUntil = 0;
  } else {
    ballPosition.z = TABLE.farPaddleZ + 0.028;
    state.robotSwingUntil = 0;
  }
  state.lastHitter = side;
  state.expectedBounceSide = isPlayer ? 'bot' : 'player';
  state.targetBounces = 0;
  state.phase = 'rally';
  restartBallTrail();
  state.rally = Math.min(99, state.rally + 1);
  updateScoreboard();
  flashHit(contact);
  playTone(isPlayer ? 560 : 395, 0.07, 'triangle', 0.045);
  if (isPlayer) {
    swingDelta.multiplyScalar(0.22);
  }
}

function tryPaddleContact(previous, current, side) {
  const isPlayer = side === 'player';
  const plane = isPlayer ? TABLE.nearPaddleZ - 0.028 : TABLE.farPaddleZ + 0.028;
  const crossed = isPlayer
    ? previous.z < plane && current.z >= plane && ballVelocity.z > 0
    : previous.z > plane && current.z <= plane && ballVelocity.z < 0;
  if (!crossed) return false;
  const paddle = isPlayer ? playerPaddle : robotPaddle;
  const dx = current.x - (paddle.position.x + 0.004);
  const dy = current.y - paddle.position.y;
  const inside = Math.abs(dx) <= 0.088 + TABLE.ballRadius && Math.abs(dy) <= 0.078 + TABLE.ballRadius;
  if (!inside) return false;
  if (state.targetBounces < 1) {
    scorePoint(isPlayer ? 'player' : 'bot', 'توپ پیش از برخورد روی میز به راکت رسید');
    return true;
  }
  if (isPlayer) {
    const deliberate = state.time <= state.playerSwingUntil || swingHeld;
    hitBall('player', deliberate);
  } else {
    hitBall('bot', true);
  }
  return true;
}

function applySpinAndGravity(dt) {
  const magnus = new THREE.Vector3().crossVectors(ballSpin, ballVelocity).multiplyScalar(0.00072);
  ballVelocity.y -= GRAVITY * dt;
  ballVelocity.addScaledVector(magnus, dt);
  ballVelocity.multiplyScalar(Math.max(0, 1 - 0.013 * dt));
  ballSpin.multiplyScalar(Math.max(0, 1 - 1.28 * dt));
}

function bounceOnTable() {
  const surfaceY = TABLE.top + TABLE.ballRadius;
  ballPosition.y = surfaceY;
  ballVelocity.y = Math.abs(ballVelocity.y) * 0.89;
  ballVelocity.x *= 0.985;
  ballVelocity.z *= 0.985;
  ballSpin.x *= 0.78;
  ballSpin.y *= 0.9;
  ballSpin.z *= 0.78;
  restartBallTrail();
  const side = ballPosition.z >= 0 ? 'player' : 'bot';
  if (side === state.expectedBounceSide) {
    state.targetBounces += 1;
    if (state.targetBounces > 1) {
      scorePoint(state.lastHitter, 'دو بار برخورد در یک سمت');
    }
  } else if (side === state.lastHitter) {
    scorePoint(side === 'player' ? 'bot' : 'player', 'توپ به سمت اشتباه برگشت');
  }
  playTone(230 + Math.min(200, Math.abs(ballVelocity.z) * 8), 0.045, 'sine', 0.018);
}

function resolveNet(previous) {
  const crossed = (previous.z < 0 && ballPosition.z >= 0) || (previous.z > 0 && ballPosition.z <= 0);
  if (!crossed) return;
  const overlapsNet = Math.abs(ballPosition.x) <= TABLE.halfWidth + TABLE.ballRadius &&
    ballPosition.y - TABLE.ballRadius < TABLE.netTop &&
    ballPosition.y + TABLE.ballRadius > TABLE.top;
  if (!overlapsNet) return;
  const direction = previous.z < 0 ? 1 : -1;
  ballPosition.z = direction * 0.026;
  ballVelocity.z = -ballVelocity.z * 0.62;
  ballVelocity.x *= 0.78;
  ballVelocity.y = Math.max(0.25, ballVelocity.y * 0.38);
  ballSpin.multiplyScalar(0.65);
  restartBallTrail();
  playTone(145, 0.11, 'triangle', 0.025);
}

function resolveTableEdges(previous) {
  const minX = TABLE.halfWidth;
  const minZ = TABLE.halfLength;
  const low = TABLE.top - 0.055;
  const high = TABLE.top + TABLE.ballRadius;
  let collided = false;
  if (ballPosition.y < high && ballPosition.y > low) {
    if (Math.abs(previous.x) < minX && Math.abs(ballPosition.x) >= minX && Math.abs(ballPosition.z) < minZ) {
      ballPosition.x = Math.sign(ballPosition.x || 1) * (minX + TABLE.ballRadius);
      ballVelocity.x *= -0.48;
      ballVelocity.z *= 0.92;
      collided = true;
    }
    if (Math.abs(previous.z) < minZ && Math.abs(ballPosition.z) >= minZ && Math.abs(ballPosition.x) < minX) {
      ballPosition.z = Math.sign(ballPosition.z || 1) * (minZ + TABLE.ballRadius);
      ballVelocity.z *= -0.48;
      ballVelocity.x *= 0.92;
      collided = true;
    }
  }
  if (collided) restartBallTrail();
}

function physicsStep(dt) {
  if (state.phase !== 'rally') return;
  previousBallPosition.copy(ballPosition);
  applySpinAndGravity(dt);
  ballPosition.addScaledVector(ballVelocity, dt);

  const surfaceY = TABLE.top + TABLE.ballRadius;
  const onTableFootprint = Math.abs(ballPosition.x) <= TABLE.halfWidth + TABLE.ballRadius && Math.abs(ballPosition.z) <= TABLE.halfLength + TABLE.ballRadius;
  if (ballVelocity.y < 0 && previousBallPosition.y >= surfaceY && ballPosition.y <= surfaceY && onTableFootprint) {
    bounceOnTable();
  }
  resolveTableEdges(previousBallPosition);
  resolveNet(previousBallPosition);

  // Continuous plane tests prevent a fast ball from tunnelling through either racket.
  if (tryPaddleContact(previousBallPosition, ballPosition, 'player')) return;
  if (tryPaddleContact(previousBallPosition, ballPosition, 'bot')) return;

  if (ballPosition.y <= TABLE.ballRadius && ballVelocity.y < 0) {
    ballPosition.y = TABLE.ballRadius;
    ballVelocity.y = Math.abs(ballVelocity.y) * 0.28;
    restartBallTrail();
    if (Math.abs(ballPosition.x) > TABLE.halfWidth || Math.abs(ballPosition.z) > TABLE.halfLength) {
      const winner = state.targetBounces > 0 ? state.lastHitter : (state.lastHitter === 'player' ? 'bot' : 'player');
      scorePoint(winner, 'توپ به زمین خورد');
      return;
    }
  }

  if (ballVelocity.z > 0 && ballPosition.z > TABLE.nearPaddleZ + 0.22 && state.lastHitter === 'bot') {
    scorePoint(state.targetBounces > 0 ? 'bot' : 'player', 'توپ از کنار راکت رد شد');
    return;
  }
  if (ballVelocity.z < 0 && ballPosition.z < TABLE.farPaddleZ - 0.22 && state.lastHitter === 'player') {
    scorePoint(state.targetBounces > 0 ? 'player' : 'bot', 'توپ از کنار راکت رد شد');
    return;
  }

  if (Math.abs(ballPosition.x) > 3.45 || Math.abs(ballPosition.z) > 3.95 || ballPosition.y < -0.5) {
    const winner = state.targetBounces > 0 ? state.lastHitter : (state.lastHitter === 'player' ? 'bot' : 'player');
    scorePoint(winner, 'توپ از محدوده خارج شد');
  }
}

function updateVisuals(dt) {
  ball.position.copy(ballPosition);
  const speed = ballVelocity.length();
  if (speed > 0.01) {
    const axis = new THREE.Vector3(ballVelocity.z, 0, -ballVelocity.x).normalize();
    ball.rotateOnWorldAxis(axis, speed * dt / TABLE.ballRadius);
  }

  const above = Math.max(0, ballPosition.y - TABLE.top);
  ballShadow.position.set(ballPosition.x, TABLE.top + 0.002, ballPosition.z);
  const shadowScale = clamp(1.0 - above * 0.58, 0.35, 1);
  ballShadow.scale.set(shadowScale, shadowScale, shadowScale);
  ballShadow.material.opacity = clamp(0.28 - above * 0.12, 0.06, 0.28);
  ballShadow.visible = Math.abs(ballPosition.x) < 2.1 && Math.abs(ballPosition.z) < 2.5;

  if (state.phase === 'rally' && trailPoints.length > 0 && speed > 0.15) {
    trailUpdateCounter += 1;
    if (trailUpdateCounter % 2 === 0) {
      const lastTrailPoint = trailPoints[trailPoints.length - 1];
      if (lastTrailPoint.distanceToSquared(ballPosition) > 0.000004) {
        trailPoints.push(ballPosition.clone());
        if (trailPoints.length > TRAIL_MAX_POINTS) trailPoints.shift();
      }
    }
    if (trailPoints.length >= 2) {
      ballTrail.geometry.setFromPoints(trailPoints);
      ballTrail.visible = speed > 1.0;
    } else {
      ballTrail.visible = false;
    }
  } else {
    ballTrail.visible = false;
  }
  if (hitFlash.userData.life > 0) {
    hitFlash.userData.life -= dt;
    const p = clamp(hitFlash.userData.life / 0.16, 0, 1);
    hitFlash.material.opacity = p * 0.42;
    hitFlash.scale.setScalar(1.35 - p * 0.55);
  } else {
    hitFlash.material.opacity = 0;
  }

  if (robotArm && robotPaddle) {
    const start = new THREE.Vector3(0.25, 1.61, -1.82);
    const end = robotPaddle.position.clone().add(new THREE.Vector3(-0.09, 0, 0));
    const direction = end.clone().sub(start);
    robotArm.position.copy(start).add(end).multiplyScalar(0.5);
    robotArm.quaternion.setFromUnitVectors(upAxis, direction.clone().normalize());
    robotArm.scale.y = Math.max(0.18, direction.length());
  }
}

function updateFrame(delta) {
  if (state.paused) return;
  const realDt = Math.min(delta, 0.04);
  const dt = realDt * GAME_TIME_SCALE;
  state.time += dt;
  playerKeyboardMove(dt);

  if (state.phase === 'point') {
    // Keep the short pause between points unchanged in real time.
    state.pointPause -= realDt;
    if (state.pointPause <= 0) {
      if (state.matchOver) {
        finishMatch();
      } else {
        prepareServe(state.server);
      }
    }
  }

  if (state.phase === 'serve' && state.server === 'bot') {
    // The robot's quick serve delay also remains real-time.
    state.robotServeDelay -= realDt;
    if (state.robotServeDelay <= 0) launchServe('bot');
  }

  if (swingHeld && state.phase === 'rally') state.playerSwingUntil = state.time + 0.075;

  if (state.phase === 'rally') updateRobotAI(dt);

  if (playerPaddle && robotPaddle) {
    movePaddle(playerPaddle, playerTarget, playerPaddleVelocity, previousPlayerPosition, dt, 7.2);
    movePaddle(robotPaddle, robotTarget, robotPaddleVelocity, previousRobotPosition, dt, (difficultySettings[state.difficulty] || difficultySettings.normal).speed);
  }

  if (state.phase === 'rally') {
    accumulator += dt;
    let steps = 0;
    while (accumulator >= FIXED_STEP && steps < 18) {
      physicsStep(FIXED_STEP);
      accumulator -= FIXED_STEP;
      steps += 1;
      if (state.phase !== 'rally') break;
    }
    if (steps >= 18) accumulator = 0;
  } else {
    accumulator = 0;
  }
  updateVisuals(dt);
}

function animate(now) {
  requestAnimationFrame(animate);
  const delta = Math.min((now - lastFrameTime) / 1000, 0.05);
  lastFrameTime = now;
  updateFrame(delta);
  renderer.render(scene, camera);
}

$('start-button').addEventListener('click', startMatch);
$('resume-button').addEventListener('click', resumeMatch);
$('restart-from-pause').addEventListener('click', startMatch);
$('play-again-button').addEventListener('click', startMatch);
$('pause-button').addEventListener('click', pauseMatch);
$('sound-btn').addEventListener('click', () => {
  state.soundOn = !state.soundOn;
  $('sound-btn').querySelector('.sound-icon').textContent = state.soundOn ? '♪' : '×';
  $('sound-btn').setAttribute('aria-label', state.soundOn ? 'خاموش کردن صدا' : 'روشن کردن صدا');
  if (state.soundOn) { resumeAudio(); playTone(510, 0.06); }
});
$('fullscreen-btn').addEventListener('click', async () => {
  try {
    if (!document.fullscreenElement) await shell.requestFullscreen?.();
    else await document.exitFullscreen?.();
  } catch (error) {
    showToast('تمام‌صفحه در این مرورگر در دسترس نیست');
  }
});

async function boot() {
  resize();
  try {
    await loadModels();
    resize();
    loadingScreen.classList.add('done');
    state.phase = 'menu';
    $('start-modal').classList.remove('hidden');
    lastFrameTime = performance.now();
    requestAnimationFrame(animate);
  } catch (error) {
    console.error('Game assets failed to load:', error);
    setLoading(100, 'بارگذاری مدل‌ها ناموفق بود؛ صفحه را دوباره بارگذاری کن.');
    loadingScreen.querySelector('strong').textContent = 'خطا در آماده‌سازی بازی';
  }
}

boot();
