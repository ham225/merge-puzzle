// =====================================================
//  プラネットマージ - ゲーム本体
//  隕石→月→…→太陽 と同じ惑星同士を合体させて育てるパズル
// =====================================================
import Phaser from 'phaser';
import { AdManager } from './ads/AdManager.js';

// --- 惑星の定義(小さい順)。radius=半径(px)、color=本体色 ---
const PLANETS = [
  { name: '隕石',   radius: 17,  color: 0x9e9e9e },
  { name: '月',     radius: 25,  color: 0xe8e0c9 },
  { name: '水星',   radius: 33,  color: 0xb08d57 },
  { name: '火星',   radius: 42,  color: 0xd1603d },
  { name: '金星',   radius: 54,  color: 0xe6b87a },
  { name: '地球',   radius: 66,  color: 0x3d85c6 },
  { name: '海王星', radius: 78,  color: 0x4453c4 },
  { name: '天王星', radius: 92,  color: 0x7fd4d4 },
  { name: '土星',   radius: 108, color: 0xd9b36c },
  { name: '木星',   radius: 126, color: 0xc97b4a },
  { name: '太陽',   radius: 146, color: 0xf6b21b },
];

const GAME_W = 450;          // ゲーム画面の幅
const GAME_H = 800;          // ゲーム画面の高さ
const WALL = 12;             // 左右の壁の厚み
const LINE_Y = 170;          // ゲームオーバー判定ライン(これより上に積み上がるとアウト)
const DROP_Y = 110;          // 惑星を持って待機する高さ
const MAX_DROP_LEVEL = 4;    // 落ちてくるのは隕石〜金星まで(スイカゲームと同じ方式)

let scene;                   // ゲームオーバー画面のボタンから操作するための参照

// =====================================================
//  効果音(Web Audio APIでコード生成 → 音声ファイル不要・0円)
// =====================================================
const AudioFX = {
  ctx: null,
  // ブラウザの決まりで「ユーザーが画面に触れた後」でないと音を出せないため、
  // 最初のタップ時に呼んで準備する
  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  },
  // 基本の「ピッ」を作る部品: 周波数・長さ・波形・音量・(あれば)変化先の周波数
  tone(freq, dur, type = 'sine', vol = 0.15, slideTo = null) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur);
  },
  drop()  { this.tone(300, 0.1, 'triangle', 0.08, 180); },                 // ぽとっ
  merge(level) {                                                           // 合体: 大きいほど高く豪華に
    const base = 330 + level * 55;
    this.tone(base, 0.18, 'sine', 0.16, base * 1.5);
    this.tone(base * 1.5, 0.25, 'triangle', 0.08, base * 2);
  },
  over()  { this.tone(330, 0.6, 'sawtooth', 0.1, 80); },                   // ぶおーん(残念)
};

class MainScene extends Phaser.Scene {
  create() {
    scene = this;
    this.score = 0;
    this.best = Number(localStorage.getItem('mergePuzzleBest') || 0);
    this.isGameOver = false;
    this.canDrop = true;
    this.dangerTimer = 0;    // ラインを超えている時間(ミリ秒)
    this.combo = 0;          // 連鎖合体の回数
    this.lastMergeAt = -9999; // 最後に合体した時刻

    this.makeTextures();
    this.makeBackground();
    this.makeWalls();
    this.makeUI();

    // --- 操作: 指/マウスを動かすと照準が動き、離すと落とす ---
    this.input.on('pointermove', (p) => this.moveDropper(p.x));
    this.input.on('pointerdown', (p) => { AudioFX.ensure(); this.moveDropper(p.x); });
    this.input.on('pointerup',   (p) => this.dropPlanet(p.x));

    // --- 合体判定: 同じレベルの惑星がぶつかったら「予約」だけする ---
    // (物理エンジンの計算中にいきなり消すとフリーズするため、
    //  いったんリストにためて、計算が終わった後のupdate()で実行する)
    this.pendingMerges = [];
    this.matter.world.on('collisionstart', (event) => {
      for (const pair of event.pairs) {
        const a = pair.bodyA.gameObject;
        const b = pair.bodyB.gameObject;
        if (!a || !b || !a.active || !b.active) continue;
        const la = a.getData('level');
        const lb = b.getData('level');
        if (la === undefined || la !== lb) continue;
        if (a.getData('merged') || b.getData('merged')) continue;
        a.setData('merged', true);
        b.setData('merged', true);
        this.pendingMerges.push({ a, b, level: la });
      }
    });

    // 最初の手札と次の手札を決める
    this.currentLevel = this.randomDropLevel();
    this.nextLevel = this.randomDropLevel();
    this.makeDropper();
    this.updateNextPreview();
  }

  // ===== 惑星の画像をコードで描く(画像ファイル不要・0円) =====
  makeTextures() {
    PLANETS.forEach((p, i) => {
      if (this.textures.exists('planet' + i)) return; // 「はじめから」の2回目以降は作成済み
      const r = p.radius;
      const g = this.make.graphics({ x: 0, y: 0, add: false });
      // 本体
      g.fillStyle(p.color, 1);
      g.fillCircle(r, r, r);
      // 左上のハイライト(光が当たっている感じ)
      g.fillStyle(0xffffff, 0.25);
      g.fillCircle(r - r * 0.3, r - r * 0.3, r * 0.55);
      // 右下の影
      g.fillStyle(0x000000, 0.18);
      g.fillCircle(r + r * 0.25, r + r * 0.25, r * 0.7);
      // 輪郭
      g.lineStyle(Math.max(2, r * 0.05), 0x000000, 0.25);
      g.strokeCircle(r, r, r - 1);
      g.generateTexture('planet' + i, r * 2, r * 2);
      g.destroy();
    });
    // 合体エフェクト用のキラキラ(小さな白い丸)
    if (!this.textures.exists('spark')) {
      const g = this.make.graphics({ x: 0, y: 0, add: false });
      g.fillStyle(0xffffff, 1);
      g.fillCircle(5, 5, 5);
      g.generateTexture('spark', 10, 10);
      g.destroy();
    }
  }

  // ===== 背景: 宇宙っぽく星を散らす =====
  makeBackground() {
    const g = this.add.graphics();
    for (let i = 0; i < 80; i++) {
      const x = Phaser.Math.Between(0, GAME_W);
      const y = Phaser.Math.Between(0, GAME_H);
      g.fillStyle(0xffffff, Phaser.Math.FloatBetween(0.1, 0.6));
      g.fillCircle(x, y, Phaser.Math.Between(1, 2));
    }
    // ゲームオーバーライン(点線)
    this.dangerLine = this.add.graphics();
    this.dangerLine.lineStyle(2, 0xff5566, 0.5);
    for (let x = WALL; x < GAME_W - WALL; x += 20) {
      this.dangerLine.lineBetween(x, LINE_Y, x + 10, LINE_Y);
    }
  }

  // ===== 容器(左右の壁と床) =====
  makeWalls() {
    const opt = { isStatic: true, friction: 0.4 };
    this.matter.add.rectangle(WALL / 2, GAME_H / 2, WALL, GAME_H, opt);            // 左壁
    this.matter.add.rectangle(GAME_W - WALL / 2, GAME_H / 2, WALL, GAME_H, opt);   // 右壁
    this.matter.add.rectangle(GAME_W / 2, GAME_H - WALL / 2, GAME_W, WALL, opt);   // 床
    const g = this.add.graphics();
    g.fillStyle(0x2a3354, 1);
    g.fillRect(0, 0, WALL, GAME_H);
    g.fillRect(GAME_W - WALL, 0, WALL, GAME_H);
    g.fillRect(0, GAME_H - WALL, GAME_W, WALL);
  }

  // ===== スコアなどの表示 =====
  makeUI() {
    this.scoreText = this.add.text(20, 16, 'スコア 0', {
      fontSize: '24px', fontStyle: 'bold', color: '#ffffff',
    });
    this.bestText = this.add.text(20, 48, 'ベスト ' + this.best, {
      fontSize: '14px', color: '#ffd34d',
    });
    this.add.text(GAME_W - 20, 16, 'つぎ', {
      fontSize: '14px', color: '#aab2d0',
    }).setOrigin(1, 0);
    this.nextPreview = this.add.image(GAME_W - 42, 62, 'planet0').setScale(0.5);

    // 進化の順番ガイド(画面下): 隕石 › 月 › … › 太陽
    let ex = 26;
    PLANETS.forEach((p, i) => {
      const size = 13 + i * 1.3;
      this.add.image(ex, GAME_H - 32, 'planet' + i)
        .setDisplaySize(size, size).setAlpha(0.85);
      ex += size / 2 + 10;
      if (i < PLANETS.length - 1) {
        this.add.text(ex, GAME_H - 32, '›', { fontSize: '13px', color: '#7c86ad' }).setOrigin(0.5);
        ex += 10 + size / 2;
      }
    });
  }

  // ===== 落とす前の「照準」惑星 =====
  makeDropper() {
    if (this.dropper) this.dropper.destroy();
    this.dropper = this.add.image(GAME_W / 2, DROP_Y, 'planet' + this.currentLevel);
    this.dropper.setAlpha(0.9);
  }

  moveDropper(x) {
    if (this.isGameOver || !this.dropper) return;
    const r = PLANETS[this.currentLevel].radius;
    this.dropper.x = Phaser.Math.Clamp(x, WALL + r, GAME_W - WALL - r);
  }

  // ===== 惑星を落とす =====
  dropPlanet(x) {
    if (this.isGameOver || !this.canDrop) return;
    this.canDrop = false;

    const r = PLANETS[this.currentLevel].radius;
    const px = Phaser.Math.Clamp(x, WALL + r, GAME_W - WALL - r);
    AudioFX.drop();
    this.spawnPlanet(px, DROP_Y, this.currentLevel);
    this.dropper.destroy();
    this.dropper = null;

    // 0.5秒後に次の手札を構える(連打防止)
    this.time.delayedCall(500, () => {
      if (this.isGameOver) return;
      this.currentLevel = this.nextLevel;
      this.nextLevel = this.randomDropLevel();
      this.makeDropper();
      this.updateNextPreview();
      this.canDrop = true;
    });
  }

  // ===== 物理つきの惑星を生成 =====
  spawnPlanet(x, y, level) {
    const p = PLANETS[level];
    const planet = this.matter.add.image(x, y, 'planet' + level);
    planet.setCircle(p.radius);
    planet.setBounce(0.15);
    planet.setFriction(0.3);
    planet.setData('level', level);
    planet.setData('bornAt', this.time.now);
    return planet;
  }

  // ===== 合体処理(update内から呼ばれる) =====
  mergePlanets(a, b, level) {
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    // 消す前に、その惑星の演出(ぽよん)を必ず止める。
    // 演出の途中で惑星を消すとエラーで固まるため。
    this.tweens.killTweensOf(a);
    this.tweens.killTweensOf(b);
    a.destroy();
    b.destroy();

    // --- コンボ判定: 前の合体から1.5秒以内なら連鎖としてカウント ---
    const now = this.time.now;
    this.combo = now - this.lastMergeAt < 1500 ? this.combo + 1 : 1;
    this.lastMergeAt = now;

    // 得点: 大きい惑星ほど高得点 × コンボ倍率
    const points = (level + 1) * (level + 2) * this.combo;
    this.addScore(points);

    // --- 演出: 音 + キラキラ + 得点の浮き上がり表示 ---
    AudioFX.merge(level);
    const nextColor = PLANETS[Math.min(level + 1, PLANETS.length - 1)].color;
    const burst = this.add.particles(mx, my, 'spark', {
      speed: { min: 100, max: 260 },
      lifespan: 450,
      scale: { start: 1.1, end: 0 },
      tint: nextColor,
      emitting: false,
    });
    burst.explode(10 + level * 3);
    this.time.delayedCall(600, () => burst.destroy());

    const label = '+' + points + (this.combo > 1 ? '  ' + this.combo + 'コンボ!' : '');
    const popText = this.add.text(mx, my, label, {
      fontSize: this.combo > 1 ? '24px' : '18px',
      fontStyle: 'bold',
      color: this.combo > 1 ? '#ffd34d' : '#ffffff',
      stroke: '#000000',
      strokeThickness: 4,
    }).setOrigin(0.5).setDepth(100);
    this.tweens.add({
      targets: popText, y: my - 60, alpha: 0, duration: 700,
      onComplete: () => popText.destroy(),
    });

    if (level + 1 < PLANETS.length) {
      const merged = this.spawnPlanet(mx, my, level + 1);
      // 合体の「ぽよん」演出
      merged.setScale(0.5);
      this.tweens.add({ targets: merged, scale: 1, duration: 150, ease: 'Back.Out' });
      // 大きい惑星の誕生は画面を少し揺らして迫力を出す
      if (level + 1 >= 6) this.cameras.main.shake(150, 0.004);
    } else {
      // 太陽どうしが合体 → 大爆発ボーナスで両方消える
      this.addScore(500);
      this.cameras.main.shake(300, 0.01);
    }
  }

  addScore(points) {
    this.score += points;
    this.scoreText.setText('スコア ' + this.score);
    if (this.score > this.best) {
      this.best = this.score;
      this.bestText.setText('ベスト ' + this.best);
      localStorage.setItem('mergePuzzleBest', this.best);
    }
  }

  randomDropLevel() {
    return Phaser.Math.Between(0, MAX_DROP_LEVEL);
  }

  updateNextPreview() {
    this.nextPreview.setTexture('planet' + this.nextLevel);
    // プレビューは大きさをそろえて表示
    this.nextPreview.setDisplaySize(44, 44);
  }

  // ===== 毎フレーム: 合体の実行とゲームオーバー判定 =====
  update(time, delta) {
    // 予約された合体を、物理計算の合間に安全に実行する
    if (this.pendingMerges.length > 0) {
      const merges = this.pendingMerges;
      this.pendingMerges = [];
      for (const m of merges) {
        if (m.a.active && m.b.active) this.mergePlanets(m.a, m.b, m.level);
      }
    }

    if (this.isGameOver) return;

    // 「ラインより上」に「落ち着いた」惑星があるか調べる
    let danger = false;
    for (const obj of this.children.list) {
      if (!obj.getData || obj.getData('level') === undefined || !obj.body) continue;
      const r = PLANETS[obj.getData('level')].radius;
      const settled = time - obj.getData('bornAt') > 1000 && obj.body.speed < 1.5;
      if (settled && obj.y - r < LINE_Y) { danger = true; break; }
    }

    if (danger) {
      this.dangerTimer += delta;
      this.dangerLine.setAlpha(0.5 + 0.5 * Math.sin(time / 100)); // ラインを点滅させて警告
      if (this.dangerTimer > 2000) this.gameOver();               // 2秒間超えたままならアウト
    } else {
      this.dangerTimer = 0;
      this.dangerLine.setAlpha(1);
    }
  }

  gameOver() {
    this.isGameOver = true;
    AudioFX.over();
    document.getElementById('final-score').textContent = this.score;
    document.getElementById('best-score').textContent = 'ベスト: ' + this.best;
    document.getElementById('gameover-overlay').style.display = 'flex';
  }

  // ===== コンティニュー: 上半分の惑星を消して続行(動画広告とセット) =====
  continueGame() {
    for (const obj of [...this.children.list]) {
      if (!obj.getData || obj.getData('level') === undefined || !obj.body) continue;
      if (obj.y < GAME_H * 0.55) {
        this.tweens.killTweensOf(obj); // 演出中でも安全に消せるようにする
        obj.destroy();
      }
    }
    this.isGameOver = false;
    this.dangerTimer = 0;
    this.canDrop = true;
    this.makeDropper();
    document.getElementById('gameover-overlay').style.display = 'none';
  }
}

// ===== ゲーム本体の設定 =====
new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game-container',
  width: GAME_W,
  height: GAME_H,
  backgroundColor: '#0b0e1a',
  scale: {
    mode: Phaser.Scale.FIT,            // 画面サイズに合わせて拡大縮小
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  physics: {
    default: 'matter',
    matter: { gravity: { y: 1.1 } },
  },
  scene: MainScene,
});

// ===== 広告の初期化(アプリ版のみ動作。ブラウザでは何もしない) =====
AdManager.init();

// ===== ゲームオーバー画面のボタン =====
const continueBtn = document.getElementById('btn-continue');
continueBtn.addEventListener('click', async () => {
  // 連打防止: 広告の準備中はボタンを無効化
  continueBtn.disabled = true;
  continueBtn.textContent = '広告を準備中…';
  const ok = await AdManager.showReward(); // ブラウザではすぐtrueが返る
  continueBtn.disabled = false;
  continueBtn.textContent = '📺 動画を見てコンティニュー';
  if (ok) scene.continueGame();
});

document.getElementById('btn-retry').addEventListener('click', () => {
  AdManager.showInterstitial(); // 60秒に1回まで全画面広告(アプリ版のみ)
  document.getElementById('gameover-overlay').style.display = 'none';
  scene.scene.restart();
});
