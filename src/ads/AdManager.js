// =====================================================
//  広告マネージャー(矢の塔のAdManagerを土台に、動画リワード広告を追加)
//  - ブラウザで遊んでいるときは何もしない(広告はアプリ版のみ)
//  - 今はGoogle公式の「テスト広告ID」を使用。公開直前に本物のIDへ差し替える
// =====================================================
import {
  AdMob,
  BannerAdPosition,
  BannerAdSize,
  RewardAdPluginEvents,
} from '@capacitor-community/admob';

// Google公式のテスト用広告ID(誰でも使ってOK・収益は発生しない)
const TEST_BANNER_ID = 'ca-app-pub-3940256099942544/6300978111';
const TEST_REWARDED_ID = 'ca-app-pub-3940256099942544/5224354917';
const TEST_INTERSTITIAL_ID = 'ca-app-pub-3940256099942544/1033173712';

// 全画面広告(インタースティシャル)は連発すると嫌われるので60秒の間隔を空ける
const INTERSTITIAL_COOLDOWN_MS = 60_000;

// 「スマホアプリとして動いているか?」(ブラウザならfalse)
const isNativePlatform = () => {
  const cap = window.Capacitor;
  return Boolean(cap && cap.isNativePlatform && cap.isNativePlatform());
};

class AdManagerImpl {
  initialized = false;
  lastInterstitialAt = -Infinity;

  // 起動時に1回だけ呼ぶ: AdMob初期化+画面下バナー表示
  async init() {
    if (!isNativePlatform()) return;
    try {
      await AdMob.initialize({
        initializeForTesting: true,
        testingDevices: [],
      });
      await AdMob.showBanner({
        adId: TEST_BANNER_ID,
        adSize: BannerAdSize.BANNER,
        position: BannerAdPosition.BOTTOM_CENTER,
        margin: 0,
        isTesting: true,
      });
      this.initialized = true;
    } catch (e) {
      console.warn('[AdMob] init failed', e);
    }
  }

  // 動画リワード広告(コンティニュー用)
  // 戻り値: true = 続行してよい / false = 途中で閉じられた
  // 方針: 広告が用意できないとき(電波なし等)はtrueにしてプレイヤーを優先する
  async showReward() {
    if (!this.initialized || !isNativePlatform()) return true; // ブラウザでは無料で続行
    try {
      await AdMob.prepareRewardVideoAd({
        adId: TEST_REWARDED_ID,
        isTesting: true,
      });
      return await new Promise((resolve) => {
        let rewarded = false;
        const subscriptions = [];
        const cleanup = () => subscriptions.forEach((s) => s.remove());

        // 最後まで視聴された
        AdMob.addListener(RewardAdPluginEvents.Rewarded, () => {
          rewarded = true;
        }).then((s) => subscriptions.push(s));

        // 広告が閉じられた(視聴済みかどうかはrewardedで判定)
        AdMob.addListener(RewardAdPluginEvents.Dismissed, () => {
          cleanup();
          resolve(rewarded);
        }).then((s) => subscriptions.push(s));

        AdMob.showRewardVideoAd();
      });
    } catch (e) {
      console.warn('[AdMob] reward failed', e);
      return true; // 広告が出せない場合は無料で続行させる
    }
  }

  // 全画面広告(「はじめから」のタイミング用)。60秒間隔の制限つき
  async showInterstitial() {
    if (!this.initialized || !isNativePlatform()) return;
    const now = performance.now();
    if (now - this.lastInterstitialAt < INTERSTITIAL_COOLDOWN_MS) return;
    try {
      await AdMob.prepareInterstitial({
        adId: TEST_INTERSTITIAL_ID,
        isTesting: true,
      });
      await AdMob.showInterstitial();
      this.lastInterstitialAt = now;
    } catch (e) {
      console.warn('[AdMob] interstitial failed', e);
    }
  }
}

export const AdManager = new AdManagerImpl();
